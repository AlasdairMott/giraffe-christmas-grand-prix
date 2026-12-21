import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { MAX_PUFFS, MAX_SPARKS, snow, sparkPool, updatePuffs } from "./spray";

/**
 * The snow sprayed and the sparks thrown by every sled (spray.ts), each
 * drawn as one instanced mesh.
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
    const sparks = instanced(
      new THREE.OctahedronGeometry(1, 0),
      // unlit and not tone mapped, so they read as bright
      new THREE.MeshBasicMaterial({ toneMapped: false }),
      MAX_SPARKS
    );
    // each spark's own colour; made now so the material is built with it
    sparks.setColorAt(0, new THREE.Color("#ffffff"));
    return {
      snow: instanced(
        new THREE.IcosahedronGeometry(1, 0),
        // standard, as the snow is: the scene is mostly lit by its
        // environment map, which Lambert ignores
        new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 1 }),
        MAX_PUFFS
      ),
      sparks,
    };
  }, []);
  useEffect(
    () => () => {
      for (const mesh of [meshes.snow, meshes.sparks]) {
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
        mesh.dispose();
      }
    },
    [meshes]
  );

  const matrix = useMemo(() => new THREE.Matrix4(), []);
  useFrame((_, delta) => {
    if (!paused) updatePuffs(Math.min(delta, 1 / 20));
    for (const [mesh, { puffs }] of [
      [meshes.snow, snow],
      [meshes.sparks, sparkPool],
    ] as const) {
      puffs.forEach((p, i) => {
        const scale = p.age < p.life ? p.size * (1 - p.age / p.life) : 0;
        matrix.makeScale(scale, scale, scale).setPosition(p.position);
        mesh.setMatrixAt(i, matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
    sparkPool.puffs.forEach((p, i) => meshes.sparks.setColorAt(i, p.color));
    meshes.sparks.instanceColor!.needsUpdate = true;
  });

  return (
    <>
      <primitive object={meshes.snow} />
      <primitive object={meshes.sparks} />
    </>
  );
}
