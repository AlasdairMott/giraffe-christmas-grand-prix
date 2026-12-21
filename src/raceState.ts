import { useSyncExternalStore } from "react";
import * as THREE from "three";
import type { Placement } from "./layout";
import type { Loop } from "./loop";

// A race is laps of a road drawn as a loop, against computer-driven sleds.
export const LAPS = 3;
export const OPPONENTS = 7; // 8 racers, as in the older kart racers
export const COUNTDOWN = 3; // seconds
// sleds are put this far above the road and fall onto it
export const DROP = 1;
// A step along the track bigger than this in one frame isn't driving: a
// reset, or a cut across the middle of the loop. It doesn't count, so
// cutting across loses the distance cut.
const MAX_STEP = 25;

/** A spot on the course, raised to drop a sled onto. */
export function onCourse(loop: Loop, s: number, right = 0): Placement {
  const placement = loop.placement(s, right);
  placement.position.y += DROP;
  return placement;
}

/**
 * How far a racer has gone. index, s and distance are its nearest point on
 * the loop; total is the distance driven since the start line, counting
 * laps, and negative on the grid behind it.
 */
export type Progress = {
  index: number;
  s: number;
  distance: number; // from the centreline, metres
  total: number;
};

export function startProgress(loop: Loop, p: THREE.Vector3): Progress {
  const near = loop.nearest(p);
  // the grid is behind the line, which is the end of the loop
  const total = near.s > loop.length / 2 ? near.s - loop.length : near.s;
  return { ...near, total };
}

/** Moves progress on to where the racer is now. far: see Loop.nearest. */
export function advance(
  progress: Progress,
  loop: Loop,
  p: THREE.Vector3,
  far: number
) {
  const near = loop.nearest(p, progress.index, far);
  // across the start line, s wraps; the short way round is the real step
  let step = near.s - progress.s;
  if (step > loop.length / 2) step -= loop.length;
  if (step < -loop.length / 2) step += loop.length;
  if (Math.abs(step) <= MAX_STEP) progress.total += step;
  progress.index = near.index;
  progress.s = near.s;
  progress.distance = near.distance;
}

// What the HUD shows. Updated from the race's frame loop, but only
// published when something in it changes.
export type RaceView = {
  on: boolean; // there's a loop to race on; false when driving freely
  // intro: the flyover before a course's first countdown
  phase: "waiting" | "intro" | "countdown" | "racing" | "finished";
  countdown: number; // whole seconds left in the countdown
  go: boolean; // the first second of racing
  lap: number; // 1 to LAPS
  place: number; // 1 is leading
  racers: number;
  time: number; // the player's finishing time, seconds
  // driving the wrong way round, or far off the road for a while
  warning: "" | "wrong-way" | "off-track";
  // at the finish, everyone in place order; empty before. A new array
  // only when the order or a time changes.
  results: Result[];
};

/** One line of the results. */
export type Result = {
  name: string; // "You", or the sled's colour
  color: string;
  player: boolean;
  time?: number; // finishing time, seconds; still racing if not set
};

/** Held on the grid: before the start, and through the flyover and countdown. */
export const onGrid = (phase: RaceView["phase"]) =>
  phase === "waiting" || phase === "intro" || phase === "countdown";

export const NO_RACE: RaceView = {
  on: false,
  phase: "waiting",
  countdown: COUNTDOWN,
  go: false,
  lap: 1,
  place: 1,
  racers: 1,
  time: 0,
  warning: "",
  results: [],
};

let view = NO_RACE;
// a sentence on the race for the pause menu: which loop, or why there isn't one
let note = "";
const listeners = new Set<() => void>();

export function setRaceNote(next: string) {
  if (next === note) return;
  note = next;
  listeners.forEach((listener) => listener());
}

export function setRace(next: RaceView) {
  const keys = Object.keys(next) as (keyof RaceView)[];
  if (keys.every((key) => next[key] === view[key])) return;
  view = next;
  listeners.forEach((listener) => listener());
}

/** The race as it is now, for code that reads it every frame. */
export const getRace = () => view;

export const useRaceNote = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => note
  );

export const useRace = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => view
  );
