import { useSyncExternalStore } from "react";

// What the minimap shows: the race's loop, set once per race, and where
// each sled is, written every frame by the race and read every frame by the
// map (so neither re-renders React per frame).

export type Dot = { x: number; z: number; color: string; player: boolean };

let loop: { x: number; z: number }[] = [];
const listeners = new Set<() => void>();

/** The sleds, in a fixed order for the race; positions updated in place. */
export const dots: Dot[] = [];

export function setMinimap(points: { x: number; z: number }[], sleds: Dot[]) {
  loop = points;
  dots.splice(0, dots.length, ...sleds);
  listeners.forEach((listener) => listener());
}

/** The loop's points on the ground plane; empty with no race. */
export const useMinimapLoop = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => loop
  );
