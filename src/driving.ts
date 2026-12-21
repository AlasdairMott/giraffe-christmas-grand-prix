import { quat, RapierRigidBody, vec3 } from "@react-three/rapier";
import * as THREE from "three";
import { speedScale } from "./engineClass";
import type { GroundSurface } from "./ground";
import type { Placement } from "./layout";

// The arcade driving model every sled uses, player or not.

// Handling. Speeds in m/s, rates per second. The speeds and accelerations
// are 100cc's; the engine class scales them all (engineClass.ts).
export const MAX_SPEED = 24; // ~86 km/h
export const BOOST_SPEED = 36; // holding shift
const REVERSE_SPEED = 6;
// Speeding up: ACCEL from a standstill, falling in a straight line to
// ACCEL_TOP at the speed it's heading for. So speed eases in exponentially
// (dv/dt = 12 - 7v/24): half of MAX_SPEED after 1.2s, all of it after 3s.
const ACCEL = 12; // m/s²
const ACCEL_TOP = 5;
const BOOST_ACCEL = 24; // flat, so a boost kicks
// Slowing to a lower target while still going forwards: a boost running
// out, an opponent easing off for a bend
const EASE_OFF = 16;
const BRAKE = 36; // m/s² when pressing against the direction of travel
const COAST_DRAG = 0.6; // decay rate with no throttle: speed × e^(-0.6t), ~45% lost per second
const GRIP = 8; // how fast sideways sliding dies away; lower drifts more
// Turning at full steer: TURN_RATE up to FULL_STEER_SPEED, falling in a
// straight line to TURN_RATE_TOP at MAX_SPEED and above. Full lock at top
// speed is a ~15m radius rather than 10m; drifting turns tighter. Not
// scaled by the class, so at 200cc's top speed it's ~21m.
const TURN_RATE = 2.4; // rad/s, ~140°/s
const TURN_RATE_TOP = 1.6; // ~90°/s
const FULL_STEER_SPEED = 3; // below this speed, steering is scaled down...
const MIN_STEER = 0.35; // ...to this fraction, so you can still turn from a stop
const AIR_STEER = 0.5; // fraction of turn rate while airborne
const UPRIGHT_STIFFNESS = 25; // spring turning pitch and roll to the slope (level in the air)
const UPRIGHT_DAMPING = 6;
// m/s off the ground: a hop ~0.3m high and ~0.5s long, short so a drift
// (Racer) starts soon after it
const JUMP_SPEED = 2.5;
const SPIN_DRAG = 2.5; // spun out: speed × e^(-2.5t), 8% left after a second

// The share of top speed each kind of ground allows, and how much faster
// coasting slows the sled there. Off the road it's deep snow.
export const GROUND_SPEED: Record<GroundSurface, number> = {
  road: 1,
  ramp: 1,
  building: 1, // roofs
  terrain: 0.55,
  floor: 0.55,
  water: 0.35,
};

const UP = new THREE.Vector3(0, 1, 0);

export type DriveInput = {
  // -1 reverse/brake .. 1 forward; over 1 for an opponent faster than the
  // player's top speed, without boosting
  throttle: number;
  steer: number; // -1 right .. 1 left
  boost: boolean; // set by Racer from the sled's items, not by the driver
  jump: boolean; // pressed this frame; only acted on when on the ground
  // the jump key held: a jump made while steering starts a drift that
  // lasts while it's held (see Racer)
  drift: boolean;
  use: boolean; // use the item held: pressed this frame
  // spun out by an item: turning at this many rad/s, sliding to a stop,
  // whatever the rest says
  spin?: number;
};

/** Top speed without boost, at the engine class chosen. */
export const topSpeed = () => MAX_SPEED * speedScale();

const moveTowards = (value: number, target: number, maxStep: number) =>
  value + THREE.MathUtils.clamp(target - value, -maxStep, maxStep);

/**
 * Arcade sled model, applied once a frame. Rather than pushing the body with
 * forces, it reads the velocity in the sled's heading frame and edits it:
 * - forward speed accelerates towards a target speed, or coasts down
 * - sideways speed decays exponentially (grip), so the sled goes where it points
 * - yaw rate is set directly from steering, so there is no spin to build up
 * - on the ground, these happen in the ground's plane, so the sled follows
 *   slopes; speed into or away from the ground is removed (Racer holds the
 *   sled on it), except a jump's
 * - a damped spring rotates pitch and roll towards the ground's slope, or
 *   level in the air
 * Falling is left to physics, so ramps, jumps and gravity still work.
 * Takes plain input so another racer could drive with its own.
 * Returns the heading on the horizontal plane.
 */
export function driveSled(
  body: RapierRigidBody,
  input: DriveInput,
  ground: THREE.Vector3 | null, // the ground's normal, or null in the air
  dt: number,
  grip = 1 // the ground's share of top speed, from GROUND_SPEED
) {
  const q = quat(body.rotation());
  const heading = new THREE.Vector3(0, 0, 1).applyQuaternion(q).setY(0);
  if (heading.lengthSq() < 1e-4) {
    // nose pointing straight up or down: no heading, leave it to the spring
    heading.set(0, 0, 1);
  }
  heading.normalize();
  const up = ground ?? UP;
  const forward = heading
    .clone()
    .addScaledVector(up, -heading.dot(up))
    .normalize();
  const side = new THREE.Vector3().crossVectors(forward, up);

  const v = vec3(body.linvel());
  let along = v.dot(forward);

  if (ground) {
    let sideways = v.dot(side);
    const away = input.jump ? JUMP_SPEED : 0;

    if (input.spin) {
      // no grip: it slides on the way it was going while it turns
      along *= Math.exp(-SPIN_DRAG * dt);
      sideways *= Math.exp(-SPIN_DRAG * dt);
    } else if (input.throttle !== 0) {
      const scale = speedScale(); // the engine class
      const target =
        grip *
        scale *
        (input.throttle > 0
          ? (input.boost ? BOOST_SPEED : MAX_SPEED) * input.throttle
          : REVERSE_SPEED * input.throttle);
      const braking =
        Math.sign(target) !== Math.sign(along) && Math.abs(along) > 0.1;
      const easing = !braking && Math.abs(along) > Math.abs(target);
      const rate = braking
        ? BRAKE
        : easing
          ? EASE_OFF
          : input.boost
            ? BOOST_ACCEL
            : THREE.MathUtils.lerp(ACCEL, ACCEL_TOP, Math.abs(along / target));
      along = moveTowards(along, target, rate * scale * dt);
    } else {
      along *= Math.exp((-COAST_DRAG / grip) * dt);
    }
    if (!input.spin) sideways *= Math.exp(-GRIP * dt);

    body.setLinvel(
      forward
        .clone()
        .multiplyScalar(along)
        .addScaledVector(side, sideways)
        .addScaledVector(up, away),
      true
    );
  }

  // steering: reversing flips it, like backing up a car
  const turnRate = THREE.MathUtils.lerp(
    TURN_RATE,
    TURN_RATE_TOP,
    THREE.MathUtils.clamp(
      (Math.abs(along) - FULL_STEER_SPEED) / (MAX_SPEED - FULL_STEER_SPEED),
      0,
      1
    )
  );
  const steerScale =
    THREE.MathUtils.clamp(Math.abs(along) / FULL_STEER_SPEED, MIN_STEER, 1) *
    (along < -0.5 ? -1 : 1) *
    (ground ? 1 : AIR_STEER);
  const yawRate = input.spin ?? input.steer * turnRate * steerScale;

  // sledUp × up is the axis that turns the sled onto the slope, scaled by
  // sin(angle between them)
  const tilt = UP.clone().applyQuaternion(q).cross(up);
  const w = vec3(body.angvel());
  w.x += (tilt.x * UPRIGHT_STIFFNESS - w.x * UPRIGHT_DAMPING) * dt;
  w.z += (tilt.z * UPRIGHT_STIFFNESS - w.z * UPRIGHT_DAMPING) * dt;
  w.y = yawRate;
  body.setAngvel(w, true);

  return heading;
}

export const IDLE: DriveInput = {
  throttle: 0,
  steer: 0,
  boost: false,
  jump: false,
  drift: false,
  use: false,
};

/** Puts a sled at a placement, at rest and upright, facing its way. */
export function placeAt(body: RapierRigidBody, { position, yaw }: Placement) {
  body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  body.setLinvel({ x: 0, y: 0, z: 0 }, true);
  body.setTranslation(position, true);
  body.setRotation(new THREE.Quaternion().setFromAxisAngle(UP, yaw), true);
  body.resetForces(true);
  body.resetTorques(true);
}
