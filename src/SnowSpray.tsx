import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { MAX_PUFFS, puffs, updatePuffs } from "./spray";

/** The snow sprayed by every sled (spray.ts), drawn as one instanced mesh. */
export function SnowSpray({ paused }: { paused: boolean }) {
  const mesh = useMemo(() => {
    const m = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(1, 0),
      // standard, as the snow is: the scene is mostly lit by its
      // environment map, which Lambert ignores
      new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 1 }),
      MAX_PUFFS
    );
    // the puffs are all over; the bounds of the one shape at the origin
    // would hide them
    m.frustumCulled = false;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    return m;
  }, []);
  useEffect(
    () => () => {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      mesh.dispose();
    },
    [mesh]
  );

  const matrix = useMemo(() => new THREE.Matrix4(), []);
  useFrame((_, delta) => {
    if (!paused) updatePuffs(Math.min(delta, 1 / 20));
    puffs.forEach((p, i) => {
      const scale = p.age < p.life ? p.size * (1 - p.age / p.life) : 0;
      matrix.makeScale(scale, scale, scale).setPosition(p.position);
      mesh.setMatrixAt(i, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  });

  return <primitive object={mesh} />;
}
