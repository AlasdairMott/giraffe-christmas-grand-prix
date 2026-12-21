import * as THREE from "three";
import type { Loop } from "./loop";

// Boost pads: red and white strips on the race loop's longest straights.
// A sled on one gets PAD_BOOST seconds of boost, topped up while it's on it.

export const PAD_BOOST = 1; // seconds
const PADS = 3; // at most, a lap
const PAD_LENGTH = 6; // metres along the road
const PAD_WIDTH = 3; // metres across
// A straight: where the road turns less than STRAIGHT_BEND over the next
// STRAIGHT_LENGTH metres
const STRAIGHT_BEND = 0.17; // rad, ~10°
const STRAIGHT_LENGTH = 40; // metres
const LEAD = 5; // metres into a straight the pad starts
// Kept clear: just past the start line, and the grid behind it
const AFTER_LINE = 20; // metres
const BEFORE_LINE = 40; // metres
// Opponents' lines move onto a pad over this many metres before it, and
// off it over as many after; on it, they keep PAD_MARGIN inside its edges
const PAD_RAMP = 30;
const PAD_MARGIN = 0.6;

export type Pad = {
  s: number; // its middle, along the loop
  right: number; // its middle, metres right of the centreline
  centre: THREE.Vector3; // on the road
  direction: THREE.Vector3; // along the road, flat, unit length
  pitch: number; // rad, of the road along it; up is positive
  width: number;
  length: number;
};

/**
 * Pads for a loop. Every 2m, whether the road ahead is straight; each run
 * of straight samples is a straight as long as the run plus
 * STRAIGHT_LENGTH. The longest straights get a pad LEAD in from their
 * start, at least a quarter of the loop apart, until there are PADS. They
 * alternate between the left and right halves of the road when it's wide
 * enough for two lanes.
 */
export function findPads(loop: Loop, roadWidth: number): Pad[] {
  const STEP = 2;
  const straight = (s: number) => {
    const here = loop.at(s).direction;
    for (let d = 4; d <= STRAIGHT_LENGTH; d += 4) {
      if (here.angleTo(loop.at(s + d).direction) > STRAIGHT_BEND) return false;
    }
    return true;
  };
  const runs: { start: number; length: number }[] = [];
  let start: number | undefined;
  for (let s = AFTER_LINE; s <= loop.length - BEFORE_LINE; s += STEP) {
    if (straight(s)) start ??= s;
    else if (start !== undefined) {
      runs.push({ start, length: s - start + STRAIGHT_LENGTH });
      start = undefined;
    }
  }
  if (start !== undefined) {
    runs.push({ start, length: loop.length - BEFORE_LINE - start + STRAIGHT_LENGTH });
  }

  const apart = (a: number, b: number) => {
    const d = Math.abs(a - b) % loop.length;
    return Math.min(d, loop.length - d);
  };
  const chosen: number[] = [];
  for (const run of runs.sort((a, b) => b.length - a.length)) {
    if (chosen.length >= PADS) break;
    const s = run.start + LEAD + PAD_LENGTH / 2;
    if (s > loop.length - BEFORE_LINE) continue;
    if (chosen.every((c) => apart(c, s) >= loop.length / 4)) chosen.push(s);
  }

  const lanes = roadWidth >= 8;
  const width = lanes ? Math.min(PAD_WIDTH, roadWidth / 2 - 0.5) : Math.min(PAD_WIDTH, roadWidth - 1);
  return chosen
    .sort((a, b) => a - b)
    .map((s, i) => {
      const right = lanes ? (i % 2 === 0 ? 1 : -1) * (roadWidth / 4) : 0;
      const { position: centre, yaw } = loop.placement(s, right);
      const rise =
        loop.at(s + PAD_LENGTH / 2).position.y - loop.at(s - PAD_LENGTH / 2).position.y;
      return {
        s,
        right,
        centre,
        direction: new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)),
        pitch: Math.atan2(rise, PAD_LENGTH),
        width,
        length: PAD_LENGTH,
      };
    });
}

let pads: Pad[] = [];
export const setPads = (next: Pad[]) => (pads = next);

/**
 * Where across the road (metres right of the centreline) an opponent aims
 * at s along the loop, given the line it would take otherwise: near a pad,
 * that line moved into the pad's width, so they spread across it rather
 * than queue down its middle. The share moved is a trapezoid along the
 * loop: rising over PAD_RAMP before the pad, whole from its start until
 * `behind` past its end (the point aimed at is that far ahead of the
 * sled, so the sled itself gets to the end), falling over PAD_RAMP after.
 */
export function padLine(loop: Loop, s: number, own: number, behind: number) {
  for (const pad of pads) {
    const start = pad.s - pad.length / 2;
    // from the pad's start to s, the short way round the loop
    const d = loop.wrap(s - start + loop.length / 2) - loop.length / 2;
    const held = pad.length + behind;
    const share = THREE.MathUtils.clamp(
      Math.min(1 + d / PAD_RAMP, 1 - (d - held) / PAD_RAMP),
      0,
      1
    );
    if (share === 0) continue;
    const room = Math.max(0, pad.width / 2 - PAD_MARGIN);
    const on = pad.right + THREE.MathUtils.clamp(own - pad.right, -room, room);
    return THREE.MathUtils.lerp(own, on, share);
  }
  return own;
}

/** Whether p is on a pad: within its rectangle, and near its height. */
export function onPad(p: THREE.Vector3) {
  return pads.some(({ centre, direction, pitch, width, length }) => {
    const dx = p.x - centre.x;
    const dz = p.z - centre.z;
    const along = dx * direction.x + dz * direction.z;
    const across = dx * direction.z - dz * direction.x;
    const y = centre.y + along * Math.tan(pitch);
    return (
      Math.abs(along) < length / 2 &&
      Math.abs(across) < width / 2 &&
      Math.abs(p.y - y) < 1
    );
  });
}
