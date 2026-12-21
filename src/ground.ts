import * as THREE from "three";
import { Top, topSurface } from "./topSurface";

// The ground the sleds drive on: the city's terrain, roads and roofs, the
// ramps, and the snow floor under everything. Looked up by plan position
// (x, z) rather than found through physics contacts, so a sled rides on the
// surface that's drawn: roads, which have no collider, hold it up, and the
// seams between terrain triangles can't bump it. Physics still handles
// walls, trees, the other sleds, and flight.

export type Ground = { y: number; normal: THREE.Vector3 };
type Lookup = (x: number, z: number, below?: number) => Top | undefined;

let city: Lookup | undefined;
let ramps: Lookup | undefined;
let floorY = 0;

/**
 * Called with each new city. `surface` is the city's lookup from its
 * layout; the ramps are meshes placed where they're drawn.
 */
export function setGround(surface: Lookup, rampMeshes: THREE.Mesh[], floor: number) {
  city = surface;
  const box = new THREE.Box3();
  rampMeshes.forEach((mesh) => box.expandByObject(mesh));
  ramps = rampMeshes.length > 0 ? topSurface(rampMeshes, box) : undefined;
  floorY = floor;
}

/**
 * The highest surface at (x, z) no higher than `below`; the floor if there's
 * nothing else, even when the floor is above `below`, so nothing is ever
 * left under it.
 */
export function groundAt(x: number, z: number, below = Infinity): Ground {
  let best: Ground = { y: floorY, normal: new THREE.Vector3(0, 1, 0) };
  for (const lookup of [city, ramps]) {
    const top = lookup?.(x, z, below);
    if (top && top.y > best.y) best = top;
  }
  return best;
}
