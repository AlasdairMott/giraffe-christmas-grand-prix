import * as THREE from "three";

// Snow thrown up behind the runners off the road: one pool of puffs for
// every sled, filled by spray() and drawn by SnowSpray. Each puff flies,
// falls, and shrinks to nothing.

export const MAX_PUFFS = 900; // 8 sleds at ~110 each through snow at boost speed
const PER_METRE = 8; // puffs thrown per metre driven through snow
const LIFE = [0.45, 0.8]; // seconds
const SIZE = [0.08, 0.18]; // metres, radius at the start
const GRAVITY = 5; // m/s²: less than a stone's, as snow drifts
const DRAG = 2; // per second, of their speed

type Puff = {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  age: number;
  life: number; // 0 when unused
  size: number;
};

export const puffs: Puff[] = Array.from({ length: MAX_PUFFS }, () => ({
  position: new THREE.Vector3(),
  velocity: new THREE.Vector3(),
  age: 0,
  life: 0,
  size: 0,
}));
let next = 0; // the oldest, reused next (a ring buffer)

const random = (range: number[]) => THREE.MathUtils.randFloat(range[0], range[1]);

/**
 * Throws snow from a sled's two runners for one frame of driving through
 * snow. `owed` carries the fraction of a puff over to the next frame;
 * returns the new one.
 */
export function spray(
  position: THREE.Vector3, // the sled's, at its runners
  heading: THREE.Vector3, // unit, on the ground plane
  velocity: THREE.Vector3,
  distance: number, // driven this frame, metres
  owed: number
) {
  owed += distance * PER_METRE;
  const side = new THREE.Vector3(heading.z, 0, -heading.x);
  while (owed >= 1) {
    owed -= 1;
    const p = puffs[next];
    next = (next + 1) % MAX_PUFFS;
    // from the back of one runner or the other, thrown up and outwards,
    // carried on at a third of the sled's speed
    const outwards = Math.random() < 0.5 ? -1 : 1;
    p.position
      .copy(position)
      .addScaledVector(heading, -0.55)
      .addScaledVector(side, 0.2 * outwards);
    p.position.y += 0.05;
    p.velocity
      .copy(velocity)
      .multiplyScalar(0.35)
      .addScaledVector(side, outwards * random([0.4, 1.6]))
      .addScaledVector(heading, -random([0, 1]));
    p.velocity.y += random([1.2, 2.8]);
    p.age = 0;
    p.life = random(LIFE);
    p.size = random(SIZE);
  }
  return owed;
}

/** Moves the puffs on by dt seconds. */
export function updatePuffs(dt: number) {
  const drag = Math.exp(-DRAG * dt);
  for (const p of puffs) {
    if (p.age >= p.life) continue;
    p.age += dt;
    p.velocity.multiplyScalar(drag);
    p.velocity.y -= GRAVITY * dt;
    p.position.addScaledVector(p.velocity, dt);
  }
}
