import * as THREE from "three";
import { Top, topSurface } from "./topSurface";
import type { Surface } from "./utils";

// The ground the sleds drive on: the city's terrain, roads and roofs, the
// ramps, the sea where the terrain reaches it, and the snow floor under
// everything. Looked up by plan position (x, z) rather than found through
// physics contacts, so a sled rides on the surface that's drawn: roads,
// which have no collider, hold it up, and the seams between terrain
// triangles can't bump it. Physics still handles walls, trees, the other
// sleds, and flight.

export type GroundSurface = Surface | "ramp" | "water" | "floor";
export type Ground = {
  y: number;
  normal: THREE.Vector3;
  surface: GroundSurface;
};
type Lookup = (x: number, z: number, below?: number) => Top | undefined;

let city: Lookup | undefined;
let ramps: Lookup | undefined;
let floorY = 0;
let waterY: number | undefined;

/**
 * Called with each new city. `surface` is the city's lookup from its
 * layout; the ramps are meshes placed where they're drawn; `water` is the
 * sea's height, if the terrain reaches it.
 */
export function setGround(
  surface: Lookup,
  rampMeshes: THREE.Mesh[],
  floor: number,
  water?: number
) {
  city = surface;
  const box = new THREE.Box3();
  rampMeshes.forEach((mesh) => box.expandByObject(mesh));
  ramps = rampMeshes.length > 0 ? topSurface(rampMeshes, box) : undefined;
  floorY = floor;
  waterY = water;
}

/**
 * The highest surface at (x, z) no higher than `below`. The floor and the
 * sea count whatever `below` is, so nothing is ever left under them.
 */
export function groundAt(x: number, z: number, below = Infinity): Ground {
  let best: Ground = { y: floorY, normal: up(), surface: "floor" };
  if (waterY !== undefined && waterY > best.y) {
    best = { y: waterY, normal: up(), surface: "water" };
  }
  const top = city?.(x, z, below);
  if (top && top.y > best.y) best = top;
  const ramp = ramps?.(x, z, below);
  if (ramp && ramp.y > best.y) best = { ...ramp, surface: "ramp" };
  return best;
}

const up = () => new THREE.Vector3(0, 1, 0);
