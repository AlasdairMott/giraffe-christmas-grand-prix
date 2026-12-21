import { Shadow } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import {
  CoefficientCombineRule,
  RapierRigidBody,
  RigidBody,
  RoundCuboidCollider,
  useRapier,
  vec3,
} from "@react-three/rapier";
import { RefObject, useRef } from "react";
import * as THREE from "three";
import { DriveInput, driveSled } from "./driving";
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
 * the player, the race for the others. Handles the ground check, driving,
 * the lean and the shadow; onFrame runs after, for the follow camera.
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
  // while the sled is still within GROUND_CLEARANCE of where it left
  const jumpLock = useRef(0);

  const { world, rapier } = useRapier();

  useFrame((_, delta) => {
    const body = bodyRef.current;
    if (!body || paused) {
      return;
    }
    // a long frame (tab switch, loading) would overshoot the upright spring
    const dt = Math.min(delta, 1 / 20);

    // One ray down. On the ground if it hits just below the runners on
    // something no steeper than MIN_GROUND_NORMAL_Y allows; the hit normal
    // is the slope to drive along, and the hit height is where the shadow goes.
    const position = vec3(body.translation());
    const ray = new rapier.Ray(
      { x: position.x, y: position.y + 0.25, z: position.z },
      { x: 0, y: -1, z: 0 }
    );
    const hit = world.castRayAndGetNormal(
      ray,
      SHADOW_RAY_LENGTH,
      true,
      rapier.QueryFilterFlags.EXCLUDE_SENSORS,
      undefined,
      undefined,
      body
    );
    jumpLock.current = Math.max(0, jumpLock.current - dt);
    const ground =
      hit !== null &&
      hit.timeOfImpact <= 0.25 + GROUND_CLEARANCE &&
      hit.normal.y >= MIN_GROUND_NORMAL_Y &&
      jumpLock.current === 0
        ? new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z)
        : null;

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

    // shadow on whatever is below; hidden if nothing is in range
    if (shadow.current) {
      shadow.current.visible = hit !== null;
      if (hit) {
        const groundY = position.y + 0.25 - hit.timeOfImpact;
        shadow.current.position.set(position.x, groundY + 0.01, position.z);
      }
    }

    onFrame?.({ body, position, heading, jumped: jump, dt });
  });

  return (
    <>
      <RigidBody
        colliders={false}
        // grip and drag come from driveSled; contact friction would add an
        // unknown extra drag on top, and Min stops the ground's 0.5 averaging in
        friction={0}
        frictionCombineRule={CoefficientCombineRule.Min}
        // no bounce off anything: the floor's 0.5 averaged in made every
        // landing a hop
        restitution={0}
        restitutionCombineRule={CoefficientCombineRule.Min}
        ref={bodyRef}
        includeInvisible
        density={2.0}
        position={start.position}
        rotation={[0, start.yaw, 0]}
        angularDamping={0.9}
        // Continuous collision detection: sweeps the sled's motion between
        // steps. Terrain and buildings are zero-thickness triangle meshes, and
        // a step can be up to 0.5s (the long frame while the city's colliders
        // are built, a tab switch), which is enough to fall or drive through.
        ccd
        userData={{ player }}
      >
        {/* visual only: the collider below doesn't lean */}
        <group ref={lean}>
          <Sled scale={0.2} giraffeRef={giraffe} color={color} />
        </group>
        {/* A box with rounded edges, the size of the old hull (0.55 × 0.39 ×
            1.31m, bottom at the runners). Sharp corners caught on every
            seam and kerb; rounded ones ride up over small steps. */}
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

// Ground check, jump timing and the collider.
const GROUND_CLEARANCE = 0.15; // ray length below the runners that still counts as grounded
const MIN_GROUND_NORMAL_Y = 0.6; // steeper than ~53° is a wall, not ground
const JUMP_LOCK = 0.15; // s; by then the sled is ~0.5m up
const SLED_ROUNDING = 0.12; // m, radius of the collider's edges
const SHADOW_RAY_LENGTH = 50;

// Lean (visual only). Full lock at 24 m/s is about 58 m/s² sideways.
const MAX_LEAN = 0.4; // rad, ~23°
const LEAN_FULL_ACCEL = 40; // m/s² sideways for ~76% of MAX_LEAN
const LEAN_RESPONSE = 8; // how quickly the sled settles into its lean
const GIRAFFE_EXTRA_LEAN = 0.6; // giraffe leans this much more than the sled
const GIRAFFE_STIFFNESS = 120;
const GIRAFFE_DAMPING = 12; // below critical (~22), so it overshoots a little
