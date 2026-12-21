import * as THREE from "three";
import { speedScale } from "./engineClass";
import type { Loop } from "./loop";

// Santa's sleigh, the catch-up item, only for a sled far behind (see
// randomItem). Reindeer lift the sled off the road and fly it along the
// track's centreline, over everyone and out of reach of thrown things, then
// set it down further on, still at speed. Racer flies it; Race gives the
// track.

export const SLEIGH_TIME = 4.5; // seconds from take-off to landing
// m/s along the track at 100cc, where boosting is 36; scaled with the
// engine class like the sleds, so it stays faster than a boost
const SLEIGH_SPEED = 45;
export const sleighSpeed = () => SLEIGH_SPEED * speedScale();
// After landing, a boost, so it doesn't slow straight down to top speed
export const SLEIGH_LANDING_BOOST = 0.8; // seconds
const HEIGHT = 2.5; // metres above the road, flying
const LIFT_TIME = 0.6; // seconds rising at the start and settling at the end

let track: Loop | undefined;
/** The race's track, or undefined out of a race. */
export const setSleighTrack = (loop?: Loop) => (track = loop);

/** A flight: how far along the track, how far right of it at take-off, how long. */
export type Flight = { s: number; side: number; time: number };

/** A flight from s along the track, starting where the sled is; none out of a race. */
export function takeOff(s: number, at: THREE.Vector3): Flight | undefined {
  if (!track) return undefined;
  const { position, direction } = track.at(s);
  // right of the track's direction (x, z) is (-z, x); see Loop.placement
  const side = (at.x - position.x) * -direction.z + (at.z - position.z) * direction.x;
  return { s, side, time: 0 };
}

/**
 * Moves a flight on by dt. Where the sled is, which way it faces, its
 * velocity, and the road's height under it; undefined once it's landed.
 */
export function fly(flight: Flight, dt: number) {
  if (!track || flight.time >= SLEIGH_TIME) return undefined;
  flight.time += dt;
  flight.s += sleighSpeed() * dt;
  // rising in and settling out, eased (smoothstep) so neither jolts
  const up = THREE.MathUtils.smoothstep(
    Math.min(flight.time, SLEIGH_TIME - flight.time),
    0,
    LIFT_TIME
  );
  // from where it took off to the centreline, as it rises
  const rise = THREE.MathUtils.smoothstep(flight.time, 0, LIFT_TIME);
  const { position, yaw } = track.placement(flight.s, flight.side * (1 - rise));
  const road = position.y;
  position.y += HEIGHT * up;
  const velocity = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)).multiplyScalar(
    sleighSpeed()
  );
  return { position, yaw, velocity, road };
}
