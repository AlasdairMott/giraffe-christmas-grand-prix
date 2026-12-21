import type { RapierRigidBody } from "@react-three/rapier";
import { RefObject, useSyncExternalStore } from "react";
import * as THREE from "three";
import { groundAt } from "./ground";
import { levelAt, playCracker, playDrop, playSpin, playThrow } from "./sfx";

// Items: what a present gives a sled, one at a time, and what happens when
// it's used. Thrown things and dropped coal live here, moved by
// updateItems() each frame and drawn by ItemsWorld. Hits are found by
// distance to each sled, not by physics.

export type Item = "boost" | "snowball" | "coal" | "candy-cane" | "cracker";
const ITEMS: Item[] = ["boost", "snowball", "coal", "candy-cane", "cracker"];
export const ITEM_NAMES: Record<Item, string> = {
  boost: "Boost",
  snowball: "Snowball",
  coal: "Lump of coal",
  "candy-cane": "Candy cane",
  cracker: "Christmas cracker",
};
export const randomItem = () => ITEMS[Math.floor(Math.random() * ITEMS.length)];

export const ITEM_BOOST = 2; // seconds of boost from the item
export const SPIN_TIME = 1; // seconds a hit sled spins: one turn
export const CRACKER_RADIUS = 5; // metres

/** One sled's items: what it holds, and how long its boost and spin have left. */
export type Kit = { item?: Item; boost: number; spin: number };
export const newKit = (): Kit => ({ boost: 0, spin: 0 });
/** Empties a kit in place: sleds keep the same kit object throughout. */
export function emptyKit(kit: Kit) {
  kit.item = undefined;
  kit.boost = 0;
  kit.spin = 0;
}

/** A sled as the items see it. Racer adds each to `sleds` while it exists. */
export type Sled = {
  body: RefObject<RapierRigidBody>;
  kit: Kit;
  player: boolean;
};
export const sleds = new Set<Sled>();

const position = (sled: Sled) => {
  const p = sled.body.current?.translation();
  return p ? new THREE.Vector3(p.x, p.y, p.z) : undefined;
};

/** Spins a sled out, unless it's spinning already. */
export function spinOut(sled: Sled) {
  if (sled.kit.spin > 0) return;
  sled.kit.spin = SPIN_TIME;
  sled.kit.boost = 0;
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

// A cracker's bang: drawn as a ring growing out to CRACKER_RADIUS.
type Bang = { position: THREE.Vector3; age: number };
export const BANG_TIME = 0.35; // seconds

export const thrown: Thrown[] = [];
export const coal: Coal[] = [];
export const bangs: Bang[] = [];

export function clearItems() {
  thrown.length = 0;
  coal.length = 0;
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
  } else if (item === "coal") {
    const behind = at.clone().addScaledVector(heading, -1.6);
    behind.y = groundAt(behind.x, behind.z, at.y + CLIMB).y;
    coal.push({ position: behind, owner: sled, age: 0 });
    if (coal.length > MAX_COAL) coal.shift();
    playDrop(level);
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

  for (let i = bangs.length - 1; i >= 0; i--) {
    bangs[i].age += dt;
    if (bangs[i].age > BANG_TIME) bangs.splice(i, 1);
  }
}

// Spins out the first sled within `radius` of p (its owner only after
// OWN_GRACE). Whether it hit one.
function hitsSled(p: THREE.Vector3, owner: Sled, age: number, radius: number) {
  for (const sled of sleds) {
    if (sled === owner && age < OWN_GRACE) continue;
    const q = position(sled);
    if (!q) continue;
    if (Math.hypot(q.x - p.x, q.z - p.z) < radius && Math.abs(q.y - p.y) < 1.5) {
      spinOut(sled);
      return true;
    }
  }
  return false;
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

// What the player holds, for the HUD.
let playerItem: Item | undefined;
const listeners = new Set<() => void>();

export function setPlayerItem(item: Item | undefined) {
  if (item === playerItem) return;
  playerItem = item;
  listeners.forEach((listener) => listener());
}

export const usePlayerItem = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => playerItem
  );
