import { Shadow } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import {
  CoefficientCombineRule,
  RapierRigidBody,
  RigidBody,
  RoundCuboidCollider,
  vec3,
} from "@react-three/rapier";
import { RefObject, useRef } from "react";
import * as THREE from "three";
import { DriveInput, driveSled } from "./driving";
import { groundAt } from "./ground";
import type { Placement } from "./layout";
import { Sled } from "./Sled";

export type RacerFrame = {
  body: RapierRigidBody;
  position: THREE.Vector3;
  heading: THREE.Vector3; // on the ground plane, unit length
  jumped: boolean; // left the ground this frame
  dt: number;
};

/**
 * One sled, driven by whatever `input` returns each frame: the keyboard for
 * the player, the race for the others. Handles the ground, driving, the
 * lean and the shadow; onFrame runs after, for the follow camera.
 *
 * The ground comes from a lookup by position (ground.ts), not from physics
 * contacts. On the ground the sled is held exactly on it; in the air,
 * physics flies it and it lands when it reaches the ground again.
 */
export function Racer({
  bodyRef,
  start,
  paused,
  input,
  onFrame,
  color,
  player = false,
}: {
  bodyRef: RefObject<RapierRigidBody>;
  start: Placement; // where the body is created
  paused: boolean;
  input: (body: RapierRigidBody, dt: number) => DriveInput;
  onFrame?: (frame: RacerFrame) => void;
  color?: string; // the car's paint; the model's red if not given
  player?: boolean; // only the player collects presents
}) {
  const shadow = useRef<THREE.Group>(null);
  const lean = useRef<THREE.Group>(null);
  const giraffe = useRef<THREE.Mesh>(null);
  const giraffeLean = useRef({ angle: 0, velocity: 0 });
  // seconds left in which the ground is ignored, so the jump isn't undone
  // while the sled is still within STICK of where it left
  const jumpLock = useRef(0);
  const grounded = useRef(false);
  // where the sled was last frame
  const last = useRef<THREE.Vector3>();

  useFrame((_, delta) => {
    const body = bodyRef.current;
    if (!body || paused) {
      return;
    }
    // a long frame (tab switch, loading) would overshoot the upright spring
    const dt = Math.min(delta, 1 / 20);

    const position = vec3(body.translation());

    // Run into something too tall to step onto that has no collider of its
    // own (a ramp's back or sides): back to where it was last frame, keeping
    // only the speed along the obstacle, so it slides off.
    const previous = last.current;
    if (
      previous &&
      previous.distanceTo(position) < TELEPORT &&
      inTheWay(position) &&
      !inTheWay(previous)
    ) {
      const away = awayFrom(position, previous);
      const velocity = vec3(body.linvel());
      const into = velocity.x * away.x + velocity.z * away.z;
      if (into < 0) {
        velocity.x -= into * away.x;
        velocity.z -= into * away.z;
        body.setLinvel(velocity, true);
      }
      position.copy(previous);
    }

    // The ground: the highest surface at most STEP_UP above the runners, so
    // a kerb or the foot of a ramp is driven up onto.
    jumpLock.current = Math.max(0, jumpLock.current - dt);
    const under = groundAt(position.x, position.z, position.y + STEP_UP);
    const height = position.y - under.y; // of the runners above it
    grounded.current =
      jumpLock.current === 0 &&
      under.normal.y >= MIN_GROUND_NORMAL_Y &&
      height <= (grounded.current ? STICK : LAND);
    // On the ground the sled rides exactly on it. Sunk into ground that's
    // too steep to drive on, it's lifted out and slides.
    if (grounded.current || height < 0) {
      position.y = under.y;
      if (!grounded.current) {
        const velocity = vec3(body.linvel());
        const into = velocity.dot(under.normal);
        if (into < 0) {
          body.setLinvel(velocity.addScaledVector(under.normal, -into), true);
        }
      }
    }
    body.setTranslation(position, true);
    const ground = grounded.current ? under.normal : null;

    const wanted = input(body, dt);
    // jump only from the ground; a press in the air is dropped, not saved
    const jump = wanted.jump && ground !== null;
    if (jump) {
      jumpLock.current = JUMP_LOCK;
    }
    const heading = driveSled(body, { ...wanted, jump }, ground, dt);

    // Lean into turns, by how hard the sled is being pushed sideways.
    // Sideways (centripetal) acceleration = forward speed × yaw rate. tanh
    // eases it towards MAX_LEAN rather than hitting a hard stop.
    const along = vec3(body.linvel()).dot(heading);
    const sideways = along * body.angvel().y;
    const targetLean = -MAX_LEAN * Math.tanh(sideways / LEAN_FULL_ACCEL);
    if (lean.current) {
      lean.current.rotation.z +=
        (targetLean - lean.current.rotation.z) *
        (1 - Math.exp(-LEAN_RESPONSE * dt));
    }
    // The giraffe leans further, on a damped spring, so it lags and
    // overshoots a little when the turn starts and ends.
    const g = giraffeLean.current;
    g.velocity +=
      ((targetLean * GIRAFFE_EXTRA_LEAN - g.angle) * GIRAFFE_STIFFNESS -
        g.velocity * GIRAFFE_DAMPING) *
      dt;
    g.angle += g.velocity * dt;
    if (giraffe.current) {
      giraffe.current.rotation.z = g.angle;
    }

    // shadow on whatever is below
    shadow.current?.position.set(position.x, under.y + 0.01, position.z);

    last.current = position.clone();
    onFrame?.({ body, position, heading, jumped: jump, dt });
  });

  return (
    <>
      <RigidBody
        colliders={false}
        // grip and drag come from driveSled; friction against a wall or
        // another sled would add an unknown drag on top
        friction={0}
        frictionCombineRule={CoefficientCombineRule.Min}
        // no bounce off walls or other sleds
        restitution={0}
        restitutionCombineRule={CoefficientCombineRule.Min}
        ref={bodyRef}
        includeInvisible
        density={2.0}
        position={start.position}
        rotation={[0, start.yaw, 0]}
        angularDamping={0.9}
        // Continuous collision detection: sweeps the sled's motion between
        // steps. Buildings are zero-thickness triangle meshes, and a step can
        // be up to 0.5s (the long frame while the city's colliders are built,
        // a tab switch), which is enough to drive through one.
        ccd
        userData={{ player }}
      >
        {/* visual only: the collider below doesn't lean */}
        <group ref={lean}>
          <Sled scale={0.2} giraffeRef={giraffe} color={color} />
        </group>
        {/* For walls, trees and the other sleds; the ground is looked up.
            A box with rounded edges, the size of the old hull (0.55 × 0.39 ×
            1.31m, bottom at the runners), so it glances off corners. */}
        <RoundCuboidCollider
          args={[
            0.275 - SLED_ROUNDING,
            0.196 - SLED_ROUNDING,
            0.655 - SLED_ROUNDING,
            SLED_ROUNDING,
          ]}
          position={[0, 0.196, 0]}
        />
      </RigidBody>
      <group ref={shadow} scale={1.3}>
        <Shadow
          color="black"
          colorStop={0}
          opacity={0.3}
          fog={false} // Reacts to fog (default=false)
        />
      </group>
    </>
  );
}

// The ground, jump timing and the collider. Metres unless noted.
const STEP_UP = 0.5; // ground up to this far above the runners is driven onto
// Held down onto ground up to this far below, so crests and kerbs don't
// launch the sled; a ramp's lip or a drop further than this does.
const STICK = 0.3;
const LAND = 0.02; // in the air, lands this close above the ground (or in it)
const MIN_GROUND_NORMAL_Y = 0.6; // steeper than ~53° is slid down, not driven
const JUMP_LOCK = 0.15; // s; by then the sled is ~0.5m up
const SLED_ROUNDING = 0.12; // radius of the collider's edges
// Ground rising past STEP_UP within this height of the runners is in the way
const BODY_HEIGHT = 2;
const PROBE = 0.5; // how far round to look for which way an obstacle faces
const TELEPORT = 10; // moved further in a frame: placed, not driven

// Whether ground too tall to step onto is in the sled's way at p.
const inTheWay = (p: THREE.Vector3) =>
  groundAt(p.x, p.z, p.y + BODY_HEIGHT).y > p.y + STEP_UP;

// Unit vector on the ground plane pointing away from the obstacle at p,
// down the slope of the heights round it; back towards `from` if they're
// level.
function awayFrom(p: THREE.Vector3, from: THREE.Vector3) {
  const h = (dx: number, dz: number) =>
    groundAt(p.x + dx, p.z + dz, p.y + BODY_HEIGHT).y;
  const away = new THREE.Vector3(h(-PROBE, 0) - h(PROBE, 0), 0, h(0, -PROBE) - h(0, PROBE));
  if (away.lengthSq() < 1e-6) away.subVectors(from, p).setY(0);
  return away.normalize();
}

// Lean (visual only). Full lock at 24 m/s is about 58 m/s² sideways.
const MAX_LEAN = 0.4; // rad, ~23°
const LEAN_FULL_ACCEL = 40; // m/s² sideways for ~76% of MAX_LEAN
const LEAN_RESPONSE = 8; // how quickly the sled settles into its lean
const GIRAFFE_EXTRA_LEAN = 0.6; // giraffe leans this much more than the sled
const GIRAFFE_STIFFNESS = 120;
const GIRAFFE_DAMPING = 12; // below critical (~22), so it overshoots a little
