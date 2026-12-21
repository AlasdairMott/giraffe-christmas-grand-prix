import { useSyncExternalStore } from "react";

// The engine class, as in kart racing: 50cc, 100cc, 150cc or 200cc, with
// 100cc the game as it was tuned. A class scales every sled's speeds and
// accelerations, player and opponents alike (driving.ts), so top speed
// still takes the same 3s to reach; it doesn't change how fast a sled
// turns, so a faster class takes bends wider. It also sets how fast the
// opponents are next to the player (Race.tsx). Chosen on the splash, in
// the pause menu and at the finish, and kept in localStorage like the
// graphics options.

export const CLASSES = ["50cc", "100cc", "150cc", "200cc"] as const;
export type EngineClass = (typeof CLASSES)[number];

// every speed and acceleration, as a share of 100cc's
const SPEED: Record<EngineClass, number> = {
  "50cc": 0.8,
  "100cc": 1,
  "150cc": 1.2,
  "200cc": 1.4,
};
// the opponents' top speeds as shares of the player's (without boost),
// from the front of the grid to the back
const PACE: Record<EngineClass, [number, number]> = {
  "50cc": [1, 0.8],
  "100cc": [1.1, 0.9],
  "150cc": [1.15, 0.95],
  "200cc": [1.2, 1],
};

const KEY = "class";
const DEFAULT: EngineClass = "100cc";

let current = load();
const listeners = new Set<() => void>();

function load(): EngineClass {
  try {
    const saved = localStorage.getItem(KEY);
    return CLASSES.find((c) => c === saved) ?? DEFAULT;
  } catch {
    // storage can be blocked in an iframe; the class then resets on reload
    return DEFAULT;
  }
}

export const engineClass = () => current;
export const speedScale = () => SPEED[current];

/** An opponent's top speed as a share of the player's; rank 0 is the front of the grid, 1 the back. */
export const pace = (rank: number) => {
  const [fastest, slowest] = PACE[current];
  return fastest + (slowest - fastest) * rank;
};

export function setEngineClass(next: EngineClass) {
  current = next;
  listeners.forEach((listener) => listener());
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // as in load
  }
}

export const useEngineClass = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current
  );
