import * as THREE from "three";
import { playFirework } from "./sfx";
import { move, oldest, pool, random } from "./spray";

// Fireworks at the finish. Each is a rocket that climbs, trailing gold
// sparks, and bursts into a shell of BURST sparks of one colour. Race
// launches them; SnowSpray moves and draws them with the other particles.

export const MAX_FIREWORK_SPARKS = 900; // ~6 bursts in the air at once
export const fireworkPool = pool(MAX_FIREWORK_SPARKS);

const RISE_SPEED = [13, 15]; // m/s straight up at launch...
const FUSE = [1, 1.3]; // ...bursting after this many seconds, ~10-15m up
const ROCKET_GRAVITY = 5; // m/s², as the rest of the particles
const TRAIL_RATE = 40; // sparks a second
const TRAIL_LIFE = [0.3, 0.6];
const TRAIL_SIZE = [0.05, 0.09];
const TRAIL = new THREE.Color("#ffc23a"); // the drift's gold
const BURST = 90; // sparks in a shell
const BURST_SPEED = [8, 10]; // m/s outwards: a shell ~12m across
const BURST_LIFE = [1.1, 1.6];
const BURST_SIZE = [0.2, 0.3];
// Sparks drift down slower than snow and keep their speed longer, so the
// shell holds its shape for a moment
const GRAVITY = 3;
const DRAG = 1.5;
// red, gold, green and blue; white is lost against the pale sky
const COLORS = ["#ff3030", "#ffc020", "#30e060", "#40a0ff"].map(
  (c) => new THREE.Color(c)
);
/**
 * A spark's size as a share of its own, by the share of its life gone:
 * full for two thirds, then shrinking to nothing, so a shell holds its
 * shape before it fades.
 */
export const fireworkFade = (gone: number) => Math.min(1, 3 * (1 - gone));

type Rocket = {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  fuse: number; // seconds to the burst
  owed: number; // trail sparks due, see spray()
  color: THREE.Color; // of the burst
};
const rockets: Rocket[] = [];

/** Sends a rocket up from `from`, with its whistle and bang. */
export function launch(from: THREE.Vector3) {
  const fuse = random(FUSE);
  rockets.push({
    position: from.clone(),
    velocity: new THREE.Vector3(random([-1, 1]), random(RISE_SPEED), random([-1, 1])),
    fuse,
    owed: 0,
    color: COLORS[Math.floor(Math.random() * COLORS.length)],
  });
  playFirework(fuse);
}

export function clearFireworks() {
  rockets.length = 0;
  fireworkPool.puffs.forEach((p) => (p.life = 0));
}

/** Moves the rockets and sparks on by dt seconds. */
export function updateFireworks(dt: number) {
  for (let i = rockets.length - 1; i >= 0; i--) {
    const r = rockets[i];
    r.velocity.y -= ROCKET_GRAVITY * dt;
    r.position.addScaledVector(r.velocity, dt);
    r.fuse -= dt;
    for (r.owed += TRAIL_RATE * dt; r.owed >= 1; r.owed--) {
      const p = oldest(fireworkPool);
      p.position.copy(r.position);
      p.velocity.set(random([-0.4, 0.4]), random([-1.5, -0.5]), random([-0.4, 0.4]));
      p.life = random(TRAIL_LIFE);
      p.size = random(TRAIL_SIZE);
      p.color.copy(TRAIL);
    }
    if (r.fuse > 0) continue;
    // a shell: directions spread evenly over a sphere (z uniform in -1..1
    // and an angle round it, Archimedes' hat-box theorem)
    for (let k = 0; k < BURST; k++) {
      const z = random([-1, 1]);
      const angle = random([0, 2 * Math.PI]);
      const ring = Math.sqrt(1 - z * z);
      const p = oldest(fireworkPool);
      p.position.copy(r.position);
      p.velocity
        .set(ring * Math.cos(angle), z, ring * Math.sin(angle))
        .multiplyScalar(random(BURST_SPEED))
        .addScaledVector(r.velocity, 0.3);
      p.life = random(BURST_LIFE);
      p.size = random(BURST_SIZE);
      p.color.copy(r.color);
    }
    rockets.splice(i, 1);
  }
  move(fireworkPool, dt, GRAVITY, DRAG);
}
