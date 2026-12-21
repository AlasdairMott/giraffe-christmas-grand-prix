import { giraffeState, rpc } from "@gi-nx/iframe-sdk";
import { useSyncExternalStore } from "react";
import * as THREE from "three";

// What the game reads from Giraffe besides the city model: the drawn roads,
// where the model sits on the map, and when the drawing changes.
//
// Giraffe pushes the project's drawn features ("rawSections") to the iframe
// whenever they change; giraffeState keeps the latest copy.

export type Road = {
  id: string;
  coordinates: [number, number][]; // lng, lat
  radii: number[]; // corner radius at each point, metres; 0 is a sharp corner
  width?: number; // of the carriageway, metres
  shape: string; // the GeoJSON geometry type it came from
};

// the parts of the drawing read here (Giraffe's full types aren't installed)
type DrawnFeature = {
  geometry?: { type?: string; coordinates?: unknown };
  properties?: {
    id?: unknown;
    type?: string;
    usage?: string;
    curves?: ({ r?: number } | null)[]; // one per point
    roadWidth?: number;
  };
};
type Drawing = {
  features?: DrawnFeature[];
  GiraffeProjectApp?: {
    featureCategories?: {
      usage?: Record<string, { join?: { type?: string } } | undefined>;
    };
  };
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
 * The lines of drawn roads. Giraffe draws roads as lines; a multi-line gives
 * each of its lines, and a polygon gives its outline. Marks the current
 * drawing as the one laid out.
 */
export function getRoads(): Road[] {
  const drawing = giraffeState.get("rawSections") as unknown as
    | Drawing
    | undefined;
  usedDrawing = JSON.stringify(drawing);
  setChanged(false);
  // A drawn road usually has no type of its own: its properties say usage
  // "Road", and the project's "Road" usage says type "road".
  const usages = drawing?.GiraffeProjectApp?.featureCategories?.usage ?? {};
  const typeOf = (p: DrawnFeature["properties"]) =>
    p?.type ??
    (p?.usage ? usages[p.usage]?.join?.type : undefined) ??
    (p?.usage === "Road" ? "road" : undefined);
  const features = drawing?.features ?? [];
  const roads = features.flatMap(({ geometry, properties }) => {
    if (typeOf(properties) !== "road" || !geometry || !properties) return [];
    const c = geometry.coordinates as never;
    const lines: [number, number][][] =
      geometry.type === "LineString"
        ? [c]
        : geometry.type === "MultiLineString"
          ? c
          : geometry.type === "Polygon"
            ? [(c as [number, number][][])[0]]
            : [];
    return lines
      .filter((line) => Array.isArray(line) && line.length >= 2)
      .map((coordinates) => ({
        id: String(properties.id),
        coordinates,
        // curves are given per point of a single line
        radii: coordinates.map((_, i) =>
          geometry.type === "LineString" ? (properties.curves?.[i]?.r ?? 0) : 0
        ),
        width: properties.roadWidth,
        shape: String(geometry.type),
      }));
  });
  console.info(
    `roads: ${roads.length} drawn`,
    roads.map((road) => `${road.shape}, ${road.coordinates.length} points`)
  );
  return roads;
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

const EARTH_CIRCUMFERENCE = 40_075_016.686; // metres, round the equator

/**
 * Metres on the ground per game-world unit, near the model's centre. Web
 * Mercator stretches the map by 1 / cos(latitude), so this shrinks away
 * from the equator: about 2.2 in Sydney, 1.6 in London.
 */
export function metresPerUnit(centre: [number, number], scale: number) {
  const latitude = (centre[1] * Math.PI) / 180;
  return (EARTH_CIRCUMFERENCE * Math.cos(latitude)) / (MERCATOR_TO_MODEL * scale);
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
