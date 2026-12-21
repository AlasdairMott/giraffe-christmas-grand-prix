import { useTexture } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import {
  fireworkFade,
  fireworkPool,
  MAX_FIREWORK_SPARKS,
  updateFireworks,
} from "./fireworks";
import { MAX_PUFFS, MAX_SPARKS, snow, sparkPool, updatePuffs } from "./spray";

// Snow puffs are cards facing the camera, each turned its own way about
// the view (by the golden angle times its index, so neighbours differ), with
// a lumpy puff painted on: public/particles/puff.png. Cut out by alpha
// test, as the decorations are, and unlit, the shading painted in, so a
// puff looks the same from any side.
const PUFF_URL = "/particles/puff.png";
const PUFF_CARD = 2.4; // card width per metre of a puff's radius
// Linear light, over 1 so the puff's lit side comes out as white as
// sunlit snow after tone mapping
const PUFF_BRIGHTNESS = 1.25;
const turns = Array.from({ length: MAX_PUFFS }, (_, i) =>
  new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 0, 1),
    i * Math.PI * (3 - Math.sqrt(5))
  )
);

/**
 * The snow sprayed and the sparks thrown by every sled (spray.ts), and the
 * fireworks at the finish (fireworks.ts), each drawn as one instanced mesh.
 */
export function SnowSpray({ paused }: { paused: boolean }) {
  const puff = useTexture(PUFF_URL);
  const meshes = useMemo(() => {
    const instanced = (
      geometry: THREE.BufferGeometry,
      material: THREE.Material,
      count: number
    ) => {
      const m = new THREE.InstancedMesh(geometry, material, count);
      // the particles are all over; the bounds of the one shape at the
      // origin would hide them
      m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      return m;
    };
    // unlit and not tone mapped, so they read as bright; each spark's own
    // colour, set once now so the material is built with it
    const glowing = (count: number) => {
      const m = instanced(
        new THREE.OctahedronGeometry(1, 0),
        new THREE.MeshBasicMaterial({ toneMapped: false }),
        count
      );
      m.setColorAt(0, new THREE.Color("#ffffff"));
      return m;
    };
    puff.colorSpace = THREE.SRGBColorSpace;
    return {
      snow: instanced(
        new THREE.PlaneGeometry(PUFF_CARD, PUFF_CARD),
        new THREE.MeshBasicMaterial({
          map: puff,
          alphaTest: 0.5,
          color: new THREE.Color(1, 1, 1).multiplyScalar(PUFF_BRIGHTNESS),
        }),
        MAX_PUFFS
      ),
      sparks: glowing(MAX_SPARKS),
      fireworks: glowing(MAX_FIREWORK_SPARKS),
    };
  }, [puff]);
  useEffect(
    () => () => {
      for (const mesh of Object.values(meshes)) {
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
        mesh.dispose();
      }
    },
    [meshes]
  );

  const matrix = useMemo(() => new THREE.Matrix4(), []);
  const view = useMemo(() => new THREE.Quaternion(), []);
  const facing = useMemo(() => new THREE.Quaternion(), []);
  const size = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera }, delta) => {
    camera.getWorldQuaternion(view);
    if (!paused) {
      const dt = Math.min(delta, 1 / 20);
      updatePuffs(dt);
      updateFireworks(dt);
    }
    // each shrinks to nothing as it ages: snow and sparks steadily
    const shrink = (gone: number) => 1 - gone;
    for (const [mesh, { puffs }, colored, fade] of [
      [meshes.snow, snow, false, shrink],
      [meshes.sparks, sparkPool, true, shrink],
      [meshes.fireworks, fireworkPool, true, fireworkFade],
    ] as const) {
      puffs.forEach((p, i) => {
        const scale = p.age < p.life ? p.size * fade(p.age / p.life) : 0;
        if (mesh === meshes.snow) {
          facing.multiplyQuaternions(view, turns[i]);
          matrix.compose(p.position, facing, size.setScalar(scale));
        } else {
          matrix.makeScale(scale, scale, scale).setPosition(p.position);
        }
        mesh.setMatrixAt(i, matrix);
        if (colored) mesh.setColorAt(i, p.color);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (colored) mesh.instanceColor!.needsUpdate = true;
    }
  });

  return (
    <>
      <primitive object={meshes.snow} />
      <primitive object={meshes.sparks} />
      <primitive object={meshes.fireworks} />
    </>
  );
}

useTexture.preload(PUFF_URL);
