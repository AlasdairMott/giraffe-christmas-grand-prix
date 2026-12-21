import { useEffect, useState, useSyncExternalStore } from "react";

// Graphics options from the pause menu. They're kept in localStorage, so
// they last between visits where the page allows storage.

export type Filter = "off" | "32" | "16";
export type Graphics = {
  filter: Filter; // "off", or the number of colours in the palette
  vignette: boolean;
};

export const FILTERS: Filter[] = ["off", "32", "16"];
// About this many rows of pixels with each palette: 240 as on the PS1,
// 480 as on the PS2
export const FILTER_LINES = { "32": 480, "16": 240 };
// What the canvas sits on, showing through wherever nothing is drawn
export const SKY = "#def5ff";
// Distance fog, towards the sky's colour: exponential squared (three's
// FogExp2), so ~15% at 100 units, half at ~210, and the far edge of the
// snow floor (500 out) gone.
export const FOG_DENSITY = 0.004;

const KEY = "graphics";
const DEFAULT: Graphics = { filter: "off", vignette: false };

let graphics = load();
const listeners = new Set<() => void>();

function load(): Graphics {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return {
      filter: FILTERS.includes(saved.filter) ? saved.filter : DEFAULT.filter,
      vignette: saved.vignette === true,
    };
  } catch {
    // storage can be blocked in an iframe; the options then reset on reload
    return DEFAULT;
  }
}

export function setGraphics(change: Partial<Graphics>) {
  graphics = { ...graphics, ...change };
  listeners.forEach((listener) => listener());
  try {
    localStorage.setItem(KEY, JSON.stringify(graphics));
  } catch {
    // as in load
  }
}

export const useGraphics = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => graphics
  );

// the canvas fills the window, so this is its height in screen pixels
const screenHeight = () => window.innerHeight * window.devicePixelRatio;

/**
 * The canvas's pixel ratio. With a palette on, the canvas draws about
 * FILTER_LINES rows, each a whole number of screen pixels tall, and the
 * browser scales it up without smoothing; otherwise R3F's usual 1 to 2.
 */
export function useCanvasDpr(filter: Filter): number | [number, number] {
  const [height, setHeight] = useState(screenHeight);
  useEffect(() => {
    const onResize = () => setHeight(screenHeight());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  if (filter === "off") return [1, 2];
  const pixel = Math.max(1, Math.round(height / FILTER_LINES[filter]));
  return window.devicePixelRatio / pixel;
}
