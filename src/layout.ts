import * as THREE from "three";
import type { Surface } from "./utils";

// Everything here is in game-world units (y-up, after SCALE), and is worked
// out once when the city loads, by dropping rays straight down onto it.

export type Tree = { position: THREE.Vector3; scale: THREE.Vector3 };
export type Ramp = { position: THREE.Vector3; yaw: number };

export type CityLayout = {
  floorY: number; // height of the snow floor under everything
  spawn: THREE.Vector3;
  trees: Tree[];
  ramps: Ramp[];
  gifts: THREE.Vector3[];
};

const TREE_ATTEMPTS = 250; // random spots tried; only open snow gets a tree
const RAMP_CHANCE = 0.1; // share of those spots that get a ramp instead
const SPAWN_ATTEMPTS = 400;
const SPAWN_SPACING = 2; // metres between spawn candidates
const SPAWN_CLEARANCE = 1.5; // metres of open ground needed around the sled
const SPAWN_DROP = 1; // spawn this far above the surface and fall onto it
// the follow camera starts this far behind the sled (-z); keep it out of walls
const SPAWN_CAMERA_BACK = 5;
const GIFT_HEIGHT = 0.4;

type Hit = { y: number; surface: Surface | "floor" };

export function layoutCity(
  meshes: THREE.Mesh[],
  numberOfGifts: number
): CityLayout {
  // meshes must already have world matrices for the game world
  const box = new THREE.Box3();
  meshes.forEach((mesh) => box.expandByObject(mesh));

  // The floor sits at the bottom of the ground: the lowest terrain point, or
  // the lowest road if there is no terrain. Old code assumed y=0.
  const lowest = (surface: Surface) =>
    meshes
      .filter((m) => m.userData.surface === surface)
      .reduce(
        (y, m) => Math.min(y, new THREE.Box3().setFromObject(m).min.y),
        Infinity
      );
  const terrainY = lowest("terrain");
  const roadY = lowest("road");
  const floorY = isFinite(terrainY) ? terrainY : isFinite(roadY) ? roadY : 0;

  const top = Math.max(box.max.y, floorY) + 10;
  const raycaster = new THREE.Raycaster();
  raycaster.far = top - Math.min(box.min.y, floorY) + 10;
  const origin = new THREE.Vector3();
  const down = new THREE.Vector3(0, -1, 0);

  // what you'd land on if you dropped something from the sky at (x, z)
  const probe = (x: number, z: number): Hit => {
    raycaster.set(origin.set(x, top, z), down);
    const hit = raycaster.intersectObjects(meshes, false)[0];
    if (!hit || hit.point.y < floorY) {
      return { y: floorY, surface: "floor" };
    }
    // instanced meshes aren't classified; treat them as solid obstacles
    return {
      y: hit.point.y,
      surface: (hit.object.userData.surface as Surface) ?? "building",
    };
  };
  const isOpen = (hit: Hit) => hit.surface !== "building";

  // Spawn: walk out from the project origin on a Vogel (golden-angle) spiral,
  // which spaces points evenly over a disc. Take the first road spot with
  // open ground all round it; failing that, the first open spot of any kind.
  let spawn: THREE.Vector3 | undefined;
  let fallback: THREE.Vector3 | undefined;
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < SPAWN_ATTEMPTS && !spawn; i++) {
    const r = SPAWN_SPACING * Math.sqrt(i);
    const x = r * Math.cos(i * goldenAngle);
    const z = r * Math.sin(i * goldenAngle);
    const centre = probe(x, z);
    if (!isOpen(centre)) continue;
    const c = SPAWN_CLEARANCE;
    const clear = [
      [c, 0],
      [-c, 0],
      [0, c],
      [0, -c],
      [0, -SPAWN_CAMERA_BACK],
    ].every(([dx, dz]) => isOpen(probe(x + dx, z + dz)));
    if (!clear) continue;
    const point = new THREE.Vector3(x, centre.y + SPAWN_DROP, z);
    if (centre.surface === "road") spawn = point;
    else fallback ??= point;
  }
  // nowhere open: drop in from above the tallest building
  spawn ??= fallback ?? new THREE.Vector3(0, top, 0);

  // Trees and ramps go on open snow only, never on roads or buildings.
  const trees: Tree[] = [];
  const ramps: Ramp[] = [];
  for (let i = 0; i < TREE_ATTEMPTS; i++) {
    const x = THREE.MathUtils.randFloat(box.min.x, box.max.x);
    const z = THREE.MathUtils.randFloat(box.min.z, box.max.z);
    const hit = probe(x, z);
    if (hit.surface !== "terrain" && hit.surface !== "floor") continue;
    // sink a little so they don't float on a slope
    const position = new THREE.Vector3(x, hit.y - 0.1, z);
    if (Math.random() < RAMP_CHANCE) {
      ramps.push({ position, yaw: Math.random() * Math.PI * 2 });
    } else {
      trees.push({
        position,
        scale: new THREE.Vector3(
          1 + Math.random() * 0.8,
          1 + Math.random() * 0.8,
          1 + Math.random() * 0.8
        ),
      });
    }
  }

  // Gifts: anywhere you can drive, over the central half of the site.
  const gifts: THREE.Vector3[] = [];
  for (let i = 0; i < numberOfGifts * 3 && gifts.length < numberOfGifts; i++) {
    const x = THREE.MathUtils.randFloat(box.min.x, box.max.x) / 2;
    const z = THREE.MathUtils.randFloat(box.min.z, box.max.z) / 2;
    const hit = probe(x, z);
    if (!isOpen(hit)) continue;
    gifts.push(new THREE.Vector3(x, hit.y + GIFT_HEIGHT, z));
  }

  return { floorY, spawn, trees, ramps, gifts };
}
