import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { SCALE } from "./CityScene";
import { ROAD_TILE } from "./roadTexture";

export const getBuildingTextureUrls = () => {
  const name = "./highrise/highrise";
  const fileExtension = "jpeg";
  const numberOfTextures = 11;
  const textureUrls = [];
  for (let i = 1; i <= numberOfTextures; i++) {
    textureUrls.push(`${name}${i}.${fileExtension}`);
  }
  return textureUrls;
};

export const isMesh = (child: THREE.Object3D): child is THREE.Mesh => {
  return child instanceof THREE.Mesh;
};

export const loader = new GLTFLoader();
const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath("/examples/jsm/libs/draco/");
loader.setDRACOLoader(dracoLoader);

export const formatTexture = (texture: THREE.Texture, size: number) => {
  texture.repeat.set(size, size);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  return texture;
};

type Textures = {
  highrise: THREE.Texture[];
  road: THREE.Texture; // dark noise, on low buildings
  asphalt: THREE.Texture; // the road surface, see roadTexture.ts
  snow: THREE.Texture; // one tile per unit of UV, repeat wrapping
};

// Metres of ground one tile of the snow texture covers, on terrain and floor
export const SNOW_TILE = 12;

// What a mesh is, stored on mesh.userData.surface. Roads get no collider
// (they sit on the floor or the terrain); everything else is solid.
export type Surface = "building" | "road" | "terrain";

// A mesh counts as terrain if it's named that way, or if it isn't flat and
// its footprint covers at least this share of the whole site's footprint.
// No single building covers that much; a terrain heightfield covers ~all of it.
const TERRAIN_FOOTPRINT_SHARE = 0.3;

// A mesh taller than KERB is a building, unless it's a sheet draped over
// the ground: a road on a hill climbs with it, so its height overall says
// nothing, but nothing in it stands taller than its kerb (see
// standingHeight). Even then, one that rises more than MAX_ROAD_GRADE for
// its size is a building (a dome, say, whose vertices don't stack).
const KERB = 0.5; // metres
const MAX_ROAD_GRADE = 0.3;
const PLAN_TOLERANCE = 0.01; // metres: vertices this close in plan stack

/**
 * How tall a mesh stands at any one place: the most its vertices at the
 * same plan position (x, y here, as z is up) differ in height, in model
 * units. A building's walls put its eaves over its base, so it's the
 * building's height. A road Giraffe has draped over the terrain has one
 * vertex at each place, or the two of its kerb wall, so it's the kerb's
 * height however far the hill under it rises.
 */
function standingHeight(geometry: THREE.BufferGeometry) {
  const position = geometry.getAttribute("position");
  const cell = PLAN_TOLERANCE / SCALE;
  const range = new Map<string, { low: number; high: number }>();
  let most = 0;
  for (let i = 0; i < position.count; i++) {
    const key = `${Math.round(position.getX(i) / cell)},${Math.round(position.getY(i) / cell)}`;
    const z = position.getZ(i);
    const r = range.get(key);
    if (!r) {
      range.set(key, { low: z, high: z });
      continue;
    }
    r.low = Math.min(r.low, z);
    r.high = Math.max(r.high, z);
    most = Math.max(most, r.high - r.low);
  }
  return most;
}

/**
 * Sorts the imported meshes into buildings, roads and terrain and gives each
 * a material. Works in the model's own z-up units, so call it before the
 * group is scaled and rotated into the game world.
 */
export function processImportedGeometry(
  group: THREE.Group,
  textures: Textures
) {
  const snowMaterial = new THREE.MeshStandardMaterial({ map: textures.snow });
  const highRiseMaterials = textures.highrise.map(
    (texture) =>
      new THREE.MeshStandardMaterial({
        map: texture,
      })
  );

  // footprint is x by y here, because the model is z-up
  const footprint = (box: THREE.Box3) =>
    (box.max.x - box.min.x) * (box.max.y - box.min.y);
  const siteFootprint = footprint(new THREE.Box3().setFromObject(group));

  const counts = {
    building: 0,
    road: 0,
    terrain: 0,
    instanced: 0,
    flipped: 0,
    mirrored: 0,
  };
  const flipped = new Set<THREE.BufferGeometry>();

  group.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      const mesh = child as THREE.Mesh;
      mesh.castShadow = true;
      mesh.receiveShadow = true;

      mesh.geometry.computeBoundingBox();
      mesh.geometry.computeVertexNormals();

      const bbox = mesh.geometry.boundingBox!;
      const height = (bbox.max.z - bbox.min.z) * SCALE;

      if (
        (mesh as THREE.InstancedMesh).isInstancedMesh ||
        mesh instanceof THREE.InstancedMesh ||
        mesh.userData["instanceIxToFeatureMap"] !== undefined ||
        mesh.name.includes("instance")
      ) {
        counts.instanced++;
        return;
      }

      // An inside-out mesh only shows from the wrong side, and its collider
      // only blocks from the wrong side: with FIX_INTERNAL_EDGES, rapier
      // treats a triangle mesh as solid behind its faces, so the sled drops
      // through a terrain whose triangles face down.
      if (!flipped.has(mesh.geometry) && isInsideOut(mesh)) {
        flipWinding(mesh.geometry);
        mesh.geometry.computeVertexNormals();
        flipped.add(mesh.geometry);
      }
      if (mesh.matrix.determinant() < 0) counts.mirrored++;

      const share =
        footprint(new THREE.Box3().setFromObject(mesh)) / siteFootprint;
      const terrain =
        /terrain/i.test(mesh.name) ||
        (height > KERB && share >= TERRAIN_FOOTPRINT_SHARE);
      // only worked out for what might be a road on a slope
      const standing =
        height <= KERB ? height : terrain ? 0 : standingHeight(mesh.geometry) * SCALE;
      const plan =
        Math.hypot(bbox.max.x - bbox.min.x, bbox.max.y - bbox.min.y) * SCALE;
      const road =
        height <= KERB || (standing <= KERB && height <= MAX_ROAD_GRADE * plan);
      let surface: Surface;
      if (terrain) {
        surface = "terrain";
        setPlanUvs(mesh.geometry, SCALE / SNOW_TILE);
        mesh.material = snowMaterial;
      } else if (!road) {
        surface = "building";
        if (height < 5) {
          mesh.material = new THREE.MeshStandardMaterial({
            color: "#0f0f0f",
            map: textures.road,
          });
        } else {
          const material =
            highRiseMaterials[
              Math.floor(Math.random() * highRiseMaterials.length)
            ];
          mesh.material = material;
        }
      } else {
        surface = "road";
        setPlanUvs(mesh.geometry, SCALE / ROAD_TILE);
        mesh.material = new THREE.MeshStandardMaterial({
          // raised roads (kerbed, footpaths) a little lighter
          color: standing < 0.2 ? "#c8c8c8" : "#ffffff",
          map: textures.asphalt,
        });
      }
      mesh.userData.surface = surface;
      counts[surface]++;
    }
  });

  counts.flipped = flipped.size;
  // one line to check the sorting against what's in the Giraffe project
  console.info("city meshes:", counts);
}

/**
 * Overwrites UVs with the plan position (model x, y, as the model is z-up),
 * so a texture tiles at the same size whatever UVs the model came with.
 */
function setPlanUvs(geometry: THREE.BufferGeometry, tilesPerUnit: number) {
  const position = geometry.getAttribute("position");
  const uv = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i++) {
    uv[i * 2] = position.getX(i) * tilesPerUnit;
    uv[i * 2 + 1] = position.getY(i) * tilesPerUnit;
  }
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
}

export type Trimesh = { vertices: Float32Array; indices: Uint32Array };

/**
 * A mesh's triangles in world space, for a physics collider. A mirrored
 * transform turns each triangle to face the other way in the world; three.js
 * makes up for that when drawing, so the collider swaps two corners of each
 * triangle to match. Without the swap the edge-fixed trimesh blocks from below
 * only and the sled falls through a mirrored terrain it can see.
 */
export function worldTrimesh(mesh: THREE.Mesh): Trimesh {
  mesh.updateWorldMatrix(true, false);
  const position = mesh.geometry.getAttribute("position");
  const vertices = new Float32Array(position.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
    vertices[i * 3] = v.x;
    vertices[i * 3 + 1] = v.y;
    vertices[i * 3 + 2] = v.z;
  }
  const index = mesh.geometry.index;
  const indices = index
    ? Uint32Array.from(index.array)
    : Uint32Array.from({ length: position.count }, (_, i) => i);
  if (mesh.matrixWorld.determinant() < 0) {
    for (let i = 0; i + 2 < indices.length; i += 3) {
      const b = indices[i + 1];
      indices[i + 1] = indices[i + 2];
      indices[i + 2] = b;
    }
  }
  return { vertices, indices };
}

/**
 * Whether a mesh's triangles face inwards, or down for a terrain sheet.
 * Signed volume: the sum over triangles of (a-p)·((b-p)×(c-p)), six times
 * the volume of the tetrahedron from a point p to the triangle, which is
 * positive when the faces point away from p. With p below the mesh (the
 * model is z-up), that holds for closed buildings, buildings with no floor,
 * and terrain alike.
 *
 * Judged the way three.js draws the mesh: three keeps a mirrored mesh (a
 * transform with a negative determinant) showing the side its triangles face
 * before the mirror, so the mirror's own flip is undone here. Rapier does not
 * do that; worldTrimesh handles the mirror for the collider.
 */
function isInsideOut(mesh: THREE.Mesh) {
  mesh.updateMatrix();
  const position = mesh.geometry.getAttribute("position");
  const index = mesh.geometry.index;
  const count = index ? index.count : position.count;
  const box = mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrix);
  const p = new THREE.Vector3(
    (box.min.x + box.max.x) / 2,
    (box.min.y + box.max.y) / 2,
    box.min.z - (box.max.z - box.min.z) - 1
  );
  const corner = (i: number) =>
    new THREE.Vector3()
      .fromBufferAttribute(position, index ? index.getX(i) : i)
      .applyMatrix4(mesh.matrix)
      .sub(p);
  let volume = 0;
  for (let i = 0; i + 2 < count; i += 3) {
    volume += corner(i).dot(corner(i + 1).cross(corner(i + 2)));
  }
  return volume * Math.sign(mesh.matrix.determinant()) < 0;
}

/** Swaps the 2nd and 3rd corner of every triangle, turning it to face the other way. */
function flipWinding(geometry: THREE.BufferGeometry) {
  if (!geometry.index) {
    const count = geometry.getAttribute("position").count;
    geometry.setIndex(Array.from({ length: count }, (_, i) => i));
  }
  const index = geometry.index!;
  for (let i = 0; i + 2 < index.count; i += 3) {
    const b = index.getX(i + 1);
    index.setX(i + 1, index.getX(i + 2));
    index.setX(i + 2, b);
  }
  index.needsUpdate = true;
}
