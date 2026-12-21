import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import {
  BANG_TIME,
  bangs,
  coal,
  CRACKER_RADIUS,
  thrown,
  updateItems,
} from "./items";

const MAX_DRAWN = 32; // of each kind of thrown thing, and of coal
const MAX_BANGS = 6;
const CANE_SPIN = 15; // rad/s, flat like a thrown stick

/**
 * Moves the items in the world each frame (items.ts) and draws them:
 * snowballs, candy canes spinning flat, lumps of coal, and each cracker's
 * bang as a gold ring growing out to its reach.
 */
export function ItemsWorld({ paused }: { paused: boolean }) {
  const parts = useMemo(() => {
    const instanced = (geometry: THREE.BufferGeometry, material: THREE.Material) => {
      const mesh = new THREE.InstancedMesh(geometry, material, MAX_DRAWN);
      // spread over the world; the one shape's bounds at the origin would hide them
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      return mesh;
    };
    const snowballs = instanced(
      new THREE.SphereGeometry(0.25, 12, 8),
      new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 1 })
    );
    const canes = instanced(
      caneGeometry(),
      new THREE.MeshStandardMaterial({ map: stripes(), roughness: 0.4 })
    );
    const lumps = instanced(
      new THREE.DodecahedronGeometry(0.3),
      new THREE.MeshStandardMaterial({ color: "#1a1a1a", roughness: 0.8 })
    );
    const rings = Array.from({ length: MAX_BANGS }, () => {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.85, 1, 40).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({
          color: "#ffd24a",
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
      );
      ring.visible = false;
      return ring;
    });
    const group = new THREE.Group().add(snowballs, canes, lumps, ...rings);
    return { group, snowballs, canes, lumps, rings };
  }, []);

  useEffect(
    () => () => {
      parts.group.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.geometry.dispose();
          const material = object.material as THREE.MeshStandardMaterial;
          material.map?.dispose();
          material.dispose();
        }
      });
    },
    [parts]
  );

  const matrix = useMemo(() => new THREE.Matrix4(), []);
  const turn = useMemo(() => new THREE.Quaternion(), []);
  const flat = useMemo(
    () => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2),
    []
  );
  const UP = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  const one = useMemo(() => new THREE.Vector3(1, 1, 1), []);
  const squat = useMemo(() => new THREE.Vector3(1, 0.7, 1), []);
  const hidden = useMemo(() => new THREE.Matrix4().makeScale(0, 0, 0), []);

  useFrame((_, delta) => {
    if (!paused) updateItems(Math.min(delta, 1 / 20));
    const { snowballs, canes, lumps, rings } = parts;

    let balls = 0;
    let caneCount = 0;
    for (const t of thrown) {
      if (t.kind === "snowball" && balls < MAX_DRAWN) {
        snowballs.setMatrixAt(balls++, matrix.makeTranslation(t.position));
      } else if (t.kind === "candy-cane" && caneCount < MAX_DRAWN) {
        turn.setFromAxisAngle(UP, t.age * CANE_SPIN).multiply(flat);
        canes.setMatrixAt(caneCount++, matrix.compose(t.position, turn, one));
      }
    }
    for (let i = balls; i < MAX_DRAWN; i++) snowballs.setMatrixAt(i, hidden);
    for (let i = caneCount; i < MAX_DRAWN; i++) canes.setMatrixAt(i, hidden);

    coal.slice(-MAX_DRAWN).forEach((c, i) => {
      // each lump turned its own way, by where it sits
      turn.setFromAxisAngle(UP, c.position.x * 7.3 + c.position.z * 3.1);
      lumps.setMatrixAt(i, matrix.compose(c.position, turn, squat));
    });
    for (let i = Math.min(coal.length, MAX_DRAWN); i < MAX_DRAWN; i++) {
      lumps.setMatrixAt(i, hidden);
    }

    rings.forEach((ring, i) => {
      const bang = bangs[i];
      ring.visible = bang !== undefined;
      if (!bang) return;
      const k = Math.min(bang.age / BANG_TIME, 1);
      ring.position.copy(bang.position).setY(bang.position.y + 0.1);
      ring.scale.setScalar(THREE.MathUtils.lerp(0.5, CRACKER_RADIUS, k));
      (ring.material as THREE.MeshBasicMaterial).opacity = 1 - k;
    });

    snowballs.instanceMatrix.needsUpdate = true;
    canes.instanceMatrix.needsUpdate = true;
    lumps.instanceMatrix.needsUpdate = true;
  });

  return <primitive object={parts.group} />;
}

// A candy cane: a tube up a straight stem and round a half-circle hook,
// centred on itself.
function caneGeometry() {
  const points: THREE.Vector3[] = [];
  for (let y = -0.35; y < 0.15; y += 0.05) points.push(new THREE.Vector3(0, y, 0));
  const R = 0.12;
  for (let a = 0; a <= Math.PI; a += Math.PI / 8) {
    points.push(new THREE.Vector3(R - R * Math.cos(a), 0.15 + R * Math.sin(a), 0));
  }
  const geometry = new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3(points),
    32,
    0.045,
    8
  );
  return geometry.center();
}

// Red and white diagonal stripes, wrapped along the tube
function stripes() {
  const canvas = document.createElement("canvas");
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, 32, 32);
  ctx.fillStyle = "#d42a2a";
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(16, 0);
  ctx.lineTo(32, 32);
  ctx.lineTo(16, 32);
  ctx.closePath();
  ctx.fill();
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(8, 1);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
