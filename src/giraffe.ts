import { giraffeState, rpc } from "@gi-nx/iframe-sdk";
import { useSyncExternalStore } from "react";
import * as THREE from "three";

// What the game reads from Giraffe besides the city model: the drawn roads,
// where the model sits on the map, and when the drawing changes.
//
// Giraffe pushes the project's drawn features ("rawSections") to the iframe
// whenever they change; giraffeState keeps the latest copy.

export type Road = { id: string; coordinates: [number, number][] }; // lng, lat

// the parts of a drawn feature read here (Giraffe's full types aren't installed)
type DrawnFeature = {
  geometry?: { type?: string; coordinates?: unknown };
  properties?: { type?: string; id?: unknown };
};

// The JSON of the drawn features the current city was laid out from, and
// whether Giraffe's drawing has moved on from it since.
let usedDrawing: string | undefined;
let changed = false;
const changeListeners = new Set<() => void>();
const setChanged = (value: boolean) => {
  if (value !== changed) {
    changed = value;
    changeListeners.forEach((listener) => listener());
  }
};

giraffeState.addListener(["rawSections"], () => {
  // before the first layout there's nothing to be out of date
  if (usedDrawing !== undefined) {
    setChanged(JSON.stringify(giraffeState.get("rawSections")) !== usedDrawing);
  }
});

/** Whether the drawing in Giraffe differs from the one the city was laid out from. */
export const useDrawingChanged = () =>
  useSyncExternalStore(
    (listener) => {
      changeListeners.add(listener);
      return () => changeListeners.delete(listener);
    },
    () => changed
  );

/**
 * Drawn features of type "road" with a line geometry. Marks the current
 * drawing as the one laid out.
 */
export function getRoads(): Road[] {
  const drawing = giraffeState.get("rawSections");
  usedDrawing = JSON.stringify(drawing);
  setChanged(false);
  const features = (drawing?.features ?? []) as DrawnFeature[];
  return features.flatMap(({ geometry, properties }) => {
    if (properties?.type !== "road" || geometry?.type !== "LineString") {
      return [];
    }
    const coordinates = geometry.coordinates as [number, number][];
    return coordinates.length >= 2
      ? [{ id: String(properties?.id), coordinates }]
      : [];
  });
}

// Giraffe's answer can take a moment; past this, play on without a track
const CENTRE_TIMEOUT = 5000;

/**
 * The lng/lat the city model is centred on. Undefined outside Giraffe, or
 * if it doesn't answer in time.
 */
export async function getModelCentre(): Promise<[number, number] | undefined> {
  const timeout = new Promise<undefined>((resolve) =>
    setTimeout(() => resolve(undefined), CENTRE_TIMEOUT)
  );
  const answer = rpc
    .invoke("getSceneTransform")
    .then((raw: unknown) => {
      // sent as a JSON string or as an object, depending on the version
      const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
      const centre = (parsed as { centerLngLat?: unknown })?.centerLngLat;
      return Array.isArray(centre) && centre.length === 2
        ? (centre as [number, number])
        : undefined;
    })
    .catch(() => undefined);
  return Promise.race([answer, timeout]);
}

/**
 * Model units per unit of Web Mercator (the 0..1 square of the whole map).
 * Giraffe's 3D scene uses mapbox's three.js scale, so one model unit is
 * about 39m × cos(latitude) on the ground.
 */
const MERCATOR_TO_MODEL = 2000 * 512;

const mercatorX = (lng: number) => (180 + lng) / 360;
const mercatorY = (lat: number) =>
  (180 -
    (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))) /
  360;

/**
 * A lng/lat as a point on the game's ground plane (x east, z south), for a
 * city model centred on `centre` and scaled by `scale`. The model is z-up
 * with y north; the game turns it y-up, so north becomes -z.
 */
export function toGamePlan(
  [lng, lat]: [number, number],
  centre: [number, number],
  scale: number
) {
  const east = (mercatorX(lng) - mercatorX(centre[0])) * MERCATOR_TO_MODEL;
  const north = -(mercatorY(lat) - mercatorY(centre[1])) * MERCATOR_TO_MODEL;
  return new THREE.Vector2(east * scale, -north * scale);
}
