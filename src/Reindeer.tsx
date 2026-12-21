import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import * as THREE from "three";

// Santa's sleigh's team: two reindeer out in front of a flying sled, on
// gold traces to its nose, galloping on air. Built from simple shapes, in
// the sled's frame (+z forward, metres), hidden until Racer shows them.

const FUR = new THREE.MeshStandardMaterial({ color: "#7a5230", roughness: 0.9 });
const DARK = new THREE.MeshStandardMaterial({ color: "#3b2716", roughness: 0.9 });
const PALE = new THREE.MeshStandardMaterial({ color: "#efe6d2", roughness: 0.8 });
// the runners' gold
const GOLD = new THREE.MeshStandardMaterial({
  color: "#c9a227",
  metalness: 0.6,
  roughness: 0.4,
});

const SIZE = 1.4; // each reindeer, against the sled
const AHEAD = 2; // metres from the sled's middle to each reindeer's
const APART = 0.36; // metres either side of the sled's line
const GALLOP = 13; // rad/s: about two strides a second
const STRIDE = 0.7; // rad each way a leg swings

/** The team. `teamRef` is for Racer to show and hide it. */
export function Team({ teamRef }: { teamRef: React.Ref<THREE.Group> }) {
  return (
    <group ref={teamRef} visible={false}>
      <Reindeer position={[-APART, 0.15, AHEAD]} phase={0} />
      <Reindeer position={[APART, 0.15, AHEAD]} phase={1.3} />
      <Trace to={[-APART, 0.8, AHEAD + 0.2]} />
      <Trace to={[APART, 0.8, AHEAD + 0.2]} />
    </group>
  );
}

// A gold trace from the sled's nose to a reindeer's chest
function Trace({ to }: { to: [number, number, number] }) {
  const { position, quaternion, length } = useMemo(() => {
    const from = new THREE.Vector3(0, 0.3, 0.6);
    const end = new THREE.Vector3(...to);
    const along = end.clone().sub(from);
    return {
      position: from.clone().add(end).multiplyScalar(0.5),
      quaternion: new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 0, 1),
        along.clone().normalize()
      ),
      length: along.length(),
    };
  }, [to]);
  return (
    <mesh position={position} quaternion={quaternion} material={GOLD}>
      <boxGeometry args={[0.02, 0.02, length]} />
    </mesh>
  );
}

function Reindeer({
  position,
  phase,
}: {
  position: [number, number, number];
  phase: number; // so the two don't stride in step
}) {
  // front and back legs, left and right, at the hips
  const legs = useRef<(THREE.Group | null)[]>([]);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime * GALLOP + phase;
    legs.current.forEach((leg, i) => {
      // a gallop: front pair together, back pair together, half a stride apart
      if (leg) leg.rotation.x = STRIDE * Math.sin(t + (i < 2 ? 0 : Math.PI));
    });
  });
  const hips: [number, number, number][] = [
    [-0.08, 0.42, 0.2],
    [0.08, 0.42, 0.2],
    [-0.08, 0.42, -0.2],
    [0.08, 0.42, -0.2],
  ];
  return (
    <group position={position} scale={SIZE}>
      {/* body, along z */}
      <mesh position={[0, 0.48, 0]} rotation-x={Math.PI / 2} material={FUR}>
        <capsuleGeometry args={[0.13, 0.4, 4, 10]} />
      </mesh>
      {/* neck, leaning forward */}
      <mesh position={[0, 0.66, 0.28]} rotation-x={0.6} material={FUR}>
        <cylinderGeometry args={[0.055, 0.07, 0.3, 8]} />
      </mesh>
      {/* head, pointing forward and a little down */}
      <mesh position={[0, 0.8, 0.42]} rotation-x={Math.PI / 2 + 0.3} material={FUR}>
        <capsuleGeometry args={[0.065, 0.12, 4, 8]} />
      </mesh>
      <mesh position={[0, 0.76, 0.53]} material={DARK}>
        <sphereGeometry args={[0.035, 8, 6]} />
      </mesh>
      {/* antlers: a beam up and back each side, with a tine forward */}
      {[-1, 1].map((side) => (
        <group key={side} position={[side * 0.04, 0.88, 0.4]} rotation={[-0.5, 0, side * -0.45]}>
          <mesh position={[0, 0.11, 0]} material={PALE}>
            <cylinderGeometry args={[0.01, 0.015, 0.22, 5]} />
          </mesh>
          <mesh position={[0, 0.12, 0.04]} rotation-x={0.9} material={PALE}>
            <cylinderGeometry args={[0.008, 0.01, 0.1, 5]} />
          </mesh>
        </group>
      ))}
      {/* tail */}
      <mesh position={[0, 0.55, -0.32]} material={PALE}>
        <sphereGeometry args={[0.04, 8, 6]} />
      </mesh>
      {hips.map((hip, i) => (
        <group key={i} position={hip} ref={(leg) => (legs.current[i] = leg)}>
          <mesh position={[0, -0.16, 0]} material={FUR}>
            <cylinderGeometry args={[0.025, 0.03, 0.32, 6]} />
          </mesh>
          <mesh position={[0, -0.34, 0]} material={DARK}>
            <cylinderGeometry args={[0.03, 0.03, 0.05, 6]} />
          </mesh>
        </group>
      ))}
    </group>
  );
}
