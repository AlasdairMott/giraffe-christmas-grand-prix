import type { RapierRigidBody } from "@react-three/rapier";
import { RefObject, useSyncExternalStore } from "react";
import * as THREE from "three";
import { groundAt } from "./ground";
import {
  levelAt,
  playCracker,
  playDrop,
  playSleighBells,
  playSnowmanBurst,
  playSpin,
  playThrow,
} from "./sfx";
import { Flight, SLEIGH_TIME, takeOff } from "./sleigh";

// Items: what a present gives a sled, one at a time, and what happens when
// it's used. Thrown things, dropped coal and snowmen live here, moved by
// updateItems() each frame and drawn by ItemsWorld. Hits are found by
// distance to each sled, not by physics.

export type Item =
  | "boost"
  | "snowball"
  | "coal"
  | "snowman"
  | "candy-cane"
  | "cracker"
  | "sleigh";
export const ITEMS: Item[] = [
  "boost",
  "snowball",
  "coal",
  "snowman",
  "candy-cane",
  "cracker",
  "sleigh",
];
export const ITEM_NAMES: Record<Item, string> = {
  boost: "Boost",
  snowball: "Snowball",
  coal: "Lump of coal",
  snowman: "Snowman",
  "candy-cane": "Candy cane",
  cracker: "Christmas cracker",
  sleigh: "Santa's sleigh",
};

// The odds of each item, by place. Weights for the leader and for last;
// between, mixed by how far down the order the sled is. The leader mostly
// gets things to defend with, the back things to catch up with.
const ODDS: Record<Exclude<Item, "sleigh">, [leader: number, last: number]> = {
  coal: [4, 1],
  snowman: [2, 1],
  snowball: [3, 2],
  cracker: [1, 2],
  "candy-cane": [1, 3],
  boost: [1, 4],
};
// Santa's sleigh comes only to a sled at least FAR_BEHIND the leader,
// whatever its place: last but close doesn't need it. In last place far
// behind, it's one pick in four. Its flight gains ~95m on a leader at top
// speed, so it brings a sled near the front without passing everyone.
const FAR_BEHIND = 120; // metres
const SLEIGH_WEIGHT = 4;

/** Where a sled is in a race, as Race works it out each frame. */
export type RaceSpot = {
  rank: number; // how far down the order: 0 leading, 1 last
  behind: number; // metres behind the leader
  s: number; // along the track (see Loop)
};

/**
 * A random item for a sled where `race` says it is (midway, and never the
 * sleigh, out of a race). Roulette-wheel selection: each item's chance is
 * its share of the total weight.
 */
export function randomItem(race?: RaceSpot) {
  const rank = race?.rank ?? 0.5;
  const far = (race?.behind ?? 0) >= FAR_BEHIND;
  const weights = ITEMS.map((item) =>
    item === "sleigh"
      ? far
        ? SLEIGH_WEIGHT
        : 0
      : THREE.MathUtils.lerp(ODDS[item][0], ODDS[item][1], rank)
  );
  let pick = Math.random() * weights.reduce((sum, w) => sum + w, 0);
  for (let i = 0; i < ITEMS.length; i++) {
    pick -= weights[i];
    if (pick < 0) return ITEMS[i];
  }
  return ITEMS[ITEMS.length - 1]; // rounding
}

export const ITEM_BOOST = 2; // seconds of boost from the item
// seconds of boost from a rocket start: the throttle pressed just before Go
export const ROCKET_BOOST = 1;
export const SPIN_TIME = 1; // seconds a hit sled spins: one turn
export const CRACKER_RADIUS = 5; // metres

/**
 * One sled's items: what it holds, how long its boost and spin have left,
 * how long it's been in another's slipstream (see slipstream.ts), and its
 * flight in Santa's sleigh, if it's flying.
 */
export type Kit = {
  item?: Item;
  boost: number;
  spin: number;
  draft: number;
  flight?: Flight;
};
export const newKit = (): Kit => ({ boost: 0, spin: 0, draft: 0 });
/** Empties a kit in place: sleds keep the same kit object throughout. */
export function emptyKit(kit: Kit) {
  kit.item = undefined;
  kit.boost = 0;
  kit.spin = 0;
  kit.draft = 0;
  kit.flight = undefined;
}

/** A sled as the items see it. Racer adds each to `sleds` while it exists. */
export type Sled = {
  body: RefObject<RapierRigidBody>;
  kit: Kit;
  player: boolean;
  race?: RaceSpot; // set by Race while racing
};
export const sleds = new Set<Sled>();

const position = (sled: Sled) => {
  const p = sled.body.current?.translation();
  return p ? new THREE.Vector3(p.x, p.y, p.z) : undefined;
};

/** Spins a sled out, unless it's spinning already, or flying. */
export function spinOut(sled: Sled) {
  if (sled.kit.spin > 0 || sled.kit.flight) return;
  sled.kit.spin = SPIN_TIME;
  sled.kit.boost = 0;
  sled.kit.draft = 0;
  const p = position(sled);
  if (p) playSpin(levelAt(p));
}

/**
 * The other sleds: how far each is on the ground plane, and its bearing
 * from `heading` in radians (0 dead ahead, ±π behind; positive to the
 * left).
 */
export function around(sled: Sled, from: THREE.Vector3, heading: THREE.Vector3) {
  const out: { sled: Sled; distance: number; angle: number }[] = [];
  for (const other of sleds) {
    const p = other === sled ? undefined : position(other);
    if (!p) continue;
    const dx = p.x - from.x;
    const dz = p.z - from.z;
    const angle = Math.atan2(dx, dz) - Math.atan2(heading.x, heading.z);
    out.push({
      sled: other,
      distance: Math.hypot(dx, dz),
      angle: Math.atan2(Math.sin(angle), Math.cos(angle)),
    });
  }
  return out;
}

// Thrown: snowballs fly straight; candy canes turn towards the nearest sled
// in front of them. Both skim the ground THROWN_HEIGHT up, ride up anything
// lower than CLIMB, and break on anything taller.
type Thrown = {
  kind: "snowball" | "candy-cane";
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  owner: Sled;
  age: number;
};
const THROW_SPEED = 25; // m/s faster than the thrower is going
const THROWN_HEIGHT = 0.5; // metres
const CLIMB = 1.5; // metres
const THROWN_LIFE = 4; // seconds
const HOMING_RANGE = 70; // metres
const HOMING_CONE = 1.2; // rad either side of its way: ~70°
const HOMING_TURN = 2.5; // rad/s
const HIT_RADIUS = 1.1; // metres, centre to centre on the ground plane
const OWN_GRACE = 0.5; // seconds before its own thrower can be hit

// Coal sits where it was dropped until someone drives into it.
type Coal = { position: THREE.Vector3; owner: Sled; age: number };
const COAL_RADIUS = 1; // metres
const MAX_COAL = 20; // the oldest goes when there are more

// A snowman stands where it was dropped, facing back the way the sled came,
// until someone drives into it; then it bursts, spinning out every sled
// within BLAST_RADIUS, which is about the road's width.
type Snowman = {
  position: THREE.Vector3;
  yaw: number;
  owner: Sled;
  age: number;
};
const SNOWMAN_RADIUS = 1.2; // metres: its base, and half a sled
export const BLAST_RADIUS = 4; // metres
const MAX_SNOWMEN = 10; // the oldest goes when there are more
// A burst: drawn as puffs of snow flying out to BLAST_RADIUS
type Burst = { position: THREE.Vector3; age: number };
export const BURST_TIME = 0.6; // seconds

// A cracker's bang: drawn as a ring growing out to CRACKER_RADIUS.
type Bang = { position: THREE.Vector3; age: number };
export const BANG_TIME = 0.35; // seconds

export const thrown: Thrown[] = [];
export const coal: Coal[] = [];
export const snowmen: Snowman[] = [];
export const bursts: Burst[] = [];
export const bangs: Bang[] = [];

export function clearItems() {
  thrown.length = 0;
  coal.length = 0;
  snowmen.length = 0;
  bursts.length = 0;
  bangs.length = 0;
}

/** Uses the sled's item, if it holds one. */
export function fireItem(
  sled: Sled,
  at: THREE.Vector3,
  heading: THREE.Vector3,
  velocity: THREE.Vector3
) {
  const item = sled.kit.item;
  if (!item) return;
  sled.kit.item = undefined;
  if (sled.player) setPlayerItem(undefined);
  const level = levelAt(at);

  if (item === "boost") {
    sled.kit.boost = ITEM_BOOST;
  } else if (item === "snowball" || item === "candy-cane") {
    const speed = Math.max(0, velocity.dot(heading)) + THROW_SPEED;
    thrown.push({
      kind: item,
      position: at.clone().addScaledVector(heading, 1.2),
      velocity: heading.clone().setY(0).normalize().multiplyScalar(speed),
      owner: sled,
      age: 0,
    });
    playThrow(level);
  } else if (item === "coal" || item === "snowman") {
    const behind = at.clone().addScaledVector(heading, -1.6);
    behind.y = groundAt(behind.x, behind.z, at.y + CLIMB).y;
    if (item === "coal") {
      coal.push({ position: behind, owner: sled, age: 0 });
      if (coal.length > MAX_COAL) coal.shift();
    } else {
      // facing back, towards whoever's following
      const yaw = Math.atan2(-heading.x, -heading.z);
      snowmen.push({ position: behind, yaw, owner: sled, age: 0 });
      if (snowmen.length > MAX_SNOWMEN) snowmen.shift();
    }
    playDrop(level);
  } else if (item === "sleigh") {
    // out of a race there's no track to fly along: a boost instead
    const flight = sled.race && takeOff(sled.race.s, at);
    if (flight) {
      sled.kit.flight = flight;
      sled.kit.boost = 0;
      playSleighBells(level, SLEIGH_TIME);
    } else {
      sled.kit.boost = ITEM_BOOST;
    }
  } else if (item === "cracker") {
    for (const other of around(sled, at, heading)) {
      if (other.distance < CRACKER_RADIUS) spinOut(other.sled);
    }
    bangs.push({ position: at.clone(), age: 0 });
    playCracker(level);
  }
}

/** Moves thrown things on by dt seconds, and spins out whoever they hit. */
export function updateItems(dt: number) {
  for (let i = thrown.length - 1; i >= 0; i--) {
    const t = thrown[i];
    t.age += dt;
    if (t.kind === "candy-cane") steer(t, dt);
    t.position.addScaledVector(t.velocity, dt);
    const { x, z } = t.position;
    const top = groundAt(x, z).y;
    const gone =
      t.age > THROWN_LIFE ||
      top > t.position.y + CLIMB || // a wall
      hitsSled(t.position, t.owner, t.age, HIT_RADIUS);
    if (gone) {
      thrown.splice(i, 1);
      continue;
    }
    t.position.y = groundAt(x, z, t.position.y + CLIMB).y + THROWN_HEIGHT;
  }

  for (let i = coal.length - 1; i >= 0; i--) {
    const c = coal[i];
    c.age += dt;
    if (hitsSled(c.position, c.owner, c.age, COAL_RADIUS)) coal.splice(i, 1);
  }

  for (let i = snowmen.length - 1; i >= 0; i--) {
    const man = snowmen[i];
    man.age += dt;
    const hit = within(man.position, man.owner, man.age, SNOWMAN_RADIUS);
    if (!hit.length) continue;
    snowmen.splice(i, 1);
    within(man.position, man.owner, man.age, BLAST_RADIUS).forEach(spinOut);
    bursts.push({ position: man.position.clone(), age: 0 });
    playSnowmanBurst(levelAt(man.position));
  }

  for (let i = bursts.length - 1; i >= 0; i--) {
    bursts[i].age += dt;
    if (bursts[i].age > BURST_TIME) bursts.splice(i, 1);
  }

  for (let i = bangs.length - 1; i >= 0; i--) {
    bangs[i].age += dt;
    if (bangs[i].age > BANG_TIME) bangs.splice(i, 1);
  }
}

// The sleds within `radius` of p on the ground plane and about level with
// it; its owner only after OWN_GRACE, so a dropper isn't caught by what it
// just dropped
function within(p: THREE.Vector3, owner: Sled, age: number, radius: number) {
  const found: Sled[] = [];
  for (const sled of sleds) {
    if (sled === owner && age < OWN_GRACE) continue;
    const q = position(sled);
    if (!q) continue;
    if (Math.hypot(q.x - p.x, q.z - p.z) < radius && Math.abs(q.y - p.y) < 1.5) {
      found.push(sled);
    }
  }
  return found;
}

// Spins out the first sled within `radius` of p. Whether it hit one.
function hitsSled(p: THREE.Vector3, owner: Sled, age: number, radius: number) {
  const [sled] = within(p, owner, age, radius);
  if (sled) spinOut(sled);
  return sled !== undefined;
}

// Turns a candy cane towards the nearest sled within HOMING_CONE of its
// way, by at most HOMING_TURN a second.
function steer(t: Thrown, dt: number) {
  const way = t.velocity.clone().normalize();
  let target: { distance: number; angle: number } | undefined;
  for (const other of around(t.owner, t.position, way)) {
    if (other.distance > HOMING_RANGE || Math.abs(other.angle) > HOMING_CONE) continue;
    if (!target || other.distance < target.distance) target = other;
  }
  if (!target) return;
  const turn = THREE.MathUtils.clamp(target.angle, -HOMING_TURN * dt, HOMING_TURN * dt);
  t.velocity.applyAxisAngle(UP, turn);
}
const UP = new THREE.Vector3(0, 1, 0);

// What the player holds, for the HUD. A new item spins in the HUD's item
// box for ROULETTE_TIME first, and can't be used until it stops.
export const ROULETTE_TIME = 1; // seconds
let playerItem: Item | undefined;
let rollingUntil = 0; // when the spin stops, by performance.now()
const listeners = new Set<() => void>();

export function setPlayerItem(item: Item | undefined) {
  if (item === playerItem) return;
  if (item && !playerItem) rollingUntil = performance.now() + ROULETTE_TIME * 1000;
  playerItem = item;
  listeners.forEach((listener) => listener());
}

/** Milliseconds until the player's new item stops spinning; 0 once it has. */
export const rouletteLeft = () =>
  playerItem ? Math.max(0, rollingUntil - performance.now()) : 0;

export const usePlayerItem = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => playerItem
  );
