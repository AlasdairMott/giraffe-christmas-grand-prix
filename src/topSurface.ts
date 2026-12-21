import * as THREE from "three";
import type { Surface } from "./utils";

export type Top = {
  y: number;
  surface: Surface;
  normal: THREE.Vector3; // of the triangle, facing up
};

// Aim for about this many cells along the site's longer side.
const CELLS_ACROSS = 256;
const MIN_CELL = 2; // metres
// Giraffe drapes a road 0.1m above the elevation data, but sends the
// terrain as its own simplified mesh, within 0.1m of the data: so the
// terrain pokes through the road in patches. Terrain this little above a
// road there counts as the road.
const ROAD_UNDER = 0.2; // metres

/**
 * Answers "what is the highest surface at (x, z)?", optionally "...no higher
 * than `below`?". The layout drops things from the sky with it, and the
 * sleds stand on it (see ground.ts).
 *
 * A uniform grid over the plan (x, z). Each triangle, in world space, is
 * listed in every cell its plan bounding box touches (stored flat, as
 * offsets into one array). A query tests only its own cell's triangles,
 * with a barycentric point-in-triangle test, and keeps the highest.
 *
 * three.js's Raycaster tests every triangle of every mesh whose bounding
 * sphere the ray passes; a terrain's sphere covers the whole site, so each
 * ray cost a pass over the whole terrain. It also skips triangles facing
 * away. This ignores facing, and never hits walls (vertical triangles have
 * no area in plan), which is fine for rays straight down.
 *
 * Instanced meshes are included, one copy per instance, as buildings.
 */
export function topSurface(meshes: THREE.Mesh[], box: THREE.Box3) {
  // Pass 1: count triangles, to size the arrays.
  let total = 0;
  for (const mesh of meshes) {
    const g = mesh.geometry;
    const triangles = (g.index ? g.index.count : g.getAttribute("position").count) / 3;
    total += Math.floor(triangles) * instanceCount(mesh);
  }

  // Pass 2: world-space corners (9 floats a triangle) and each one's surface.
  const corners = new Float32Array(total * 9);
  const surfaces: Surface[] = [];
  const matrix = new THREE.Matrix4();
  const instance = new THREE.Matrix4();
  const v = new THREE.Vector3();
  let t = 0;
  for (const mesh of meshes) {
    const g = mesh.geometry;
    const position = g.getAttribute("position");
    const index = g.index;
    const count = index ? index.count : position.count;
    const surface: Surface = mesh.userData.surface ?? "building";
    for (let k = 0; k < instanceCount(mesh); k++) {
      matrix.copy(mesh.matrixWorld);
      if (mesh instanceof THREE.InstancedMesh) {
        mesh.getMatrixAt(k, instance);
        matrix.multiply(instance);
      }
      for (let i = 0; i + 2 < count; i += 3, t++) {
        for (let c = 0; c < 3; c++) {
          const vi = index ? index.getX(i + c) : i + c;
          v.fromBufferAttribute(position, vi).applyMatrix4(matrix);
          corners[t * 9 + c * 3] = v.x;
          corners[t * 9 + c * 3 + 1] = v.y;
          corners[t * 9 + c * 3 + 2] = v.z;
        }
        surfaces[t] = surface;
      }
    }
  }

  const cell = Math.max(
    MIN_CELL,
    Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / CELLS_ACROSS
  );
  const nx = Math.max(1, Math.ceil((box.max.x - box.min.x) / cell));
  const nz = Math.max(1, Math.ceil((box.max.z - box.min.z) / cell));
  const column = (x: number) =>
    THREE.MathUtils.clamp(Math.floor((x - box.min.x) / cell), 0, nx - 1);
  const row = (z: number) =>
    THREE.MathUtils.clamp(Math.floor((z - box.min.z) / cell), 0, nz - 1);

  // the cells a triangle's plan bounding box covers
  const forEachCell = (t: number, visit: (cellIndex: number) => void) => {
    const o = t * 9;
    const x0 = column(Math.min(corners[o], corners[o + 3], corners[o + 6]));
    const x1 = column(Math.max(corners[o], corners[o + 3], corners[o + 6]));
    const z0 = row(Math.min(corners[o + 2], corners[o + 5], corners[o + 8]));
    const z1 = row(Math.max(corners[o + 2], corners[o + 5], corners[o + 8]));
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        visit(z * nx + x);
      }
    }
  };

  // Each cell's triangles sit together in one array: cell i's are
  // members[start[i]] up to members[start[i + 1]].
  const start = new Uint32Array(nx * nz + 1);
  for (let t = 0; t < total; t++) {
    forEachCell(t, (i) => start[i + 1]++);
  }
  for (let i = 0; i < nx * nz; i++) {
    start[i + 1] += start[i];
  }
  const members = new Uint32Array(start[nx * nz]);
  const filled = start.slice(0, nx * nz);
  for (let t = 0; t < total; t++) {
    forEachCell(t, (i) => (members[filled[i]++] = t));
  }

  return (x: number, z: number, below = Infinity): Top | undefined => {
    if (x < box.min.x || x > box.max.x || z < box.min.z || z > box.max.z) {
      return undefined;
    }
    const i = row(z) * nx + column(x);
    let bestY = -Infinity;
    let best = -1; // the triangle
    let roadY = -Infinity; // the highest road
    for (let m = start[i]; m < start[i + 1]; m++) {
      const t = members[m];
      const o = t * 9;
      const ax = corners[o], ay = corners[o + 1], az = corners[o + 2];
      const bx = corners[o + 3], by = corners[o + 4], bz = corners[o + 5];
      const cx = corners[o + 6], cy = corners[o + 7], cz = corners[o + 8];
      const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(d) < 1e-9) continue; // vertical: no area in plan
      const wa = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d;
      const wb = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d;
      const wc = 1 - wa - wb;
      if (wa < 0 || wb < 0 || wc < 0) continue;
      const y = wa * ay + wb * by + wc * cy;
      if (y > below) continue;
      if (y > bestY) {
        bestY = y;
        best = t;
      }
      if (surfaces[t] === "road") roadY = Math.max(roadY, y);
    }
    if (best < 0) return undefined;
    const surface =
      surfaces[best] === "terrain" && roadY >= bestY - ROAD_UNDER
        ? "road"
        : surfaces[best];
    // (b - a) × (c - a), turned to face up: facing is ignored above
    const o = best * 9;
    const e1 = new THREE.Vector3(
      corners[o + 3] - corners[o],
      corners[o + 4] - corners[o + 1],
      corners[o + 5] - corners[o + 2]
    );
    const e2 = new THREE.Vector3(
      corners[o + 6] - corners[o],
      corners[o + 7] - corners[o + 1],
      corners[o + 8] - corners[o + 2]
    );
    const normal = e1.cross(e2).normalize();
    if (normal.y < 0) normal.negate();
    return { y: bestY, surface, normal };
  };
}

const instanceCount = (mesh: THREE.Mesh) =>
  mesh instanceof THREE.InstancedMesh ? mesh.count : 1;
