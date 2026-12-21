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

/**
 * The snow sprayed and the sparks thrown by every sled (spray.ts), and the
 * fireworks at the finish (fireworks.ts), each drawn as one instanced mesh.
 */
export function SnowSpray({ paused }: { paused: boolean }) {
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
    return {
      snow: instanced(
        new THREE.IcosahedronGeometry(1, 0),
        // standard, as the snow is: the scene is mostly lit by its
        // environment map, which Lambert ignores
        new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 1 }),
        MAX_PUFFS
      ),
      sparks: glowing(MAX_SPARKS),
      fireworks: glowing(MAX_FIREWORK_SPARKS),
    };
  }, []);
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
  useFrame((_, delta) => {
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
        matrix.makeScale(scale, scale, scale).setPosition(p.position);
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
