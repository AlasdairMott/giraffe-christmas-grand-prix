import * as THREE from "three";

// What's thrown up behind the runners: snow off the road, and sparks from a
// drift. Each is one pool of particles for every sled, filled by spray()
// and sparks() and drawn by SnowSpray. Each particle flies, falls, and
// shrinks to nothing. The fireworks (fireworks.ts) use pools like these.

export const MAX_PUFFS = 900; // 8 sleds at ~110 each through snow at boost speed
export const MAX_SPARKS = 300; // 8 sleds at ~35 each
const PER_METRE = 8; // puffs thrown per metre driven through snow
const LIFE = [0.45, 0.8]; // seconds
const SIZE = [0.08, 0.18]; // metres, radius at the start
const SPARK_LIFE = [0.2, 0.35];
const SPARK_SIZE = [0.08, 0.14];
const GRAVITY = 5; // m/s²: less than a stone's, as snow drifts
const DRAG = 2; // per second, of their speed

export type Puff = {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  age: number;
  life: number; // 0 when unused
  size: number;
  color: THREE.Color; // sparks only
};
export type Pool = { puffs: Puff[]; next: number };

export const pool = (size: number): Pool => ({
  puffs: Array.from({ length: size }, () => ({
    position: new THREE.Vector3(),
    velocity: new THREE.Vector3(),
    age: 0,
    life: 0,
    size: 0,
    color: new THREE.Color(),
  })),
  next: 0, // the oldest, reused next (a ring buffer)
});
export const snow = pool(MAX_PUFFS);
export const sparkPool = pool(MAX_SPARKS);

export const random = (range: number[]) => THREE.MathUtils.randFloat(range[0], range[1]);

/** The pool's oldest particle, to be started again. */
export function oldest(from: Pool) {
  const p = from.puffs[from.next];
  from.next = (from.next + 1) % from.puffs.length;
  p.age = 0;
  return p;
}

// The pool's oldest particle, started at the back of one runner or the
// other; and which side that was (±1).
function fromRunner(
  from: Pool,
  position: THREE.Vector3,
  heading: THREE.Vector3,
  side: THREE.Vector3
) {
  const p = oldest(from);
  const outwards = Math.random() < 0.5 ? -1 : 1;
  p.position
    .copy(position)
    .addScaledVector(heading, -0.55)
    .addScaledVector(side, 0.2 * outwards);
  p.position.y += 0.05;
  return { p, outwards };
}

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
    const { p, outwards } = fromRunner(snow, position, heading, side);
    // up and outwards, carried on at a third of the sled's speed
    p.velocity
      .copy(velocity)
      .multiplyScalar(0.35)
      .addScaledVector(side, outwards * random([0.4, 1.6]))
      .addScaledVector(heading, -random([0, 1]));
    p.velocity.y += random([1.2, 2.8]);
    p.life = random(LIFE);
    p.size = random(SIZE);
  }
  return owed;
}

/**
 * Sparks from a drifting sled's runners. `owed` is how many are due, with
 * any fraction carried over from the last frame; returns what's left.
 */
export function sparks(
  position: THREE.Vector3,
  heading: THREE.Vector3, // the way the sled is drawn pointing
  velocity: THREE.Vector3,
  owed: number,
  color: THREE.Color
) {
  const side = new THREE.Vector3(heading.z, 0, -heading.x);
  while (owed >= 1) {
    owed -= 1;
    const { p, outwards } = fromRunner(sparkPool, position, heading, side);
    // fast and low, out of the back and sides
    p.velocity
      .copy(velocity)
      .multiplyScalar(0.6)
      .addScaledVector(side, outwards * random([0.5, 2]))
      .addScaledVector(heading, -random([0.5, 2]));
    p.velocity.y += random([0.8, 2]);
    p.life = random(SPARK_LIFE);
    p.size = random(SPARK_SIZE);
    p.color.copy(color);
  }
  return owed;
}

/** Moves the particles on by dt seconds. */
export function updatePuffs(dt: number) {
  move(snow, dt, GRAVITY, DRAG);
  move(sparkPool, dt, GRAVITY, DRAG);
}

/** Moves one pool's particles on: gravity in m/s², drag per second. */
export function move(from: Pool, dt: number, gravity: number, drag: number) {
  const slowing = Math.exp(-drag * dt);
  for (const p of from.puffs) {
    if (p.age >= p.life) continue;
    p.age += dt;
    p.velocity.multiplyScalar(slowing);
    p.velocity.y -= gravity * dt;
    p.position.addScaledVector(p.velocity, dt);
  }
}
