import { useSyncExternalStore } from "react";

// The player's boost meter, in seconds of boost. Presents fill it; holding
// Shift while driving forwards spends it.
export const BOOST_MAX = 4; // seconds when full
export const PRESENT_BOOST = 1; // seconds each present adds

let charge = 0;
// what the HUD shows: the share of the meter, in 1% steps, so draining it
// re-renders the meter 100 times at most
let shown = 0;
const listeners = new Set<() => void>();

function set(value: number) {
  charge = Math.min(BOOST_MAX, Math.max(0, value));
  const next = Math.ceil((charge / BOOST_MAX) * 100) / 100;
  if (next !== shown) {
    shown = next;
    listeners.forEach((listener) => listener());
  }
}

export const addBoost = (seconds: number) => set(charge + seconds);
export const resetBoost = () => set(0);

/** Spends dt seconds of boost. False, and nothing spent, if the meter is empty. */
export function spendBoost(dt: number) {
  if (charge <= 0) return false;
  set(charge - dt);
  return true;
}

/** The share of the meter that's full, 0 to 1. */
export const useBoost = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => shown
  );
