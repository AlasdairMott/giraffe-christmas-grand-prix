import * as THREE from "three";
import { topSurface } from "./topSurface";
import type { Surface } from "./utils";

// Everything here is in game-world units (y-up, after SCALE), and is worked
// out once when the city loads, by dropping rays straight down onto it.

// yaw turns about y; 0 faces +z
export type Placement = { position: THREE.Vector3; yaw: number };
export type Tree = Placement & { scale: number };
export type Ramp = Placement;
// the drawn road the race follows: its centreline on the ground, start to end
export type Track = { points: THREE.Vector3[]; startLine: Placement };

export type CityLayout = {
  floorY: number; // height of the snow floor under everything
  spawn: Placement;
  trees: Tree[];
  ramps: Ramp[];
  gifts: THREE.Vector3[];
  track?: Track;
};

// Trees and gifts are placed by spacing, not by count, so a small site and a
// big one look equally full. One candidate spot per square of this size;
// only spots on open snow (trees) or drivable ground (gifts) are kept.
const TREE_SPACING = 30; // metres
const GIFT_SPACING = 20; // metres, over the central half of the site
const RAMP_CHANCE = 0.1; // share of tree spots that get a ramp instead
// Caps, for very large sites: past these, the spacing widens. Every tree is a
// collider and every gift is three meshes and a sensor.
const MAX_TREE_SPOTS = 2000;
const MAX_GIFT_SPOTS = 300;
const SPAWN_ATTEMPTS = 400;
const SPAWN_SPACING = 2; // metres between spawn candidates
const SPAWN_CLEARANCE = 1.5; // metres of open ground needed around the sled
const SPAWN_DROP = 1; // spawn this far above the surface and fall onto it
// the follow camera starts this far behind the sled (-z); keep it out of walls
const SPAWN_CAMERA_BACK = 5;
const GIFT_HEIGHT = 0.4;

// With a road, the longest one becomes the track: the sled starts at its
// first point, behind the start line, and the presents run along it.
const TRACK_STEP = 2; // metres between track points
const START_LINE_AT = 8; // metres along the track
const TRACK_GIFT_SPACING = 12; // metres along the track between presents
// presents weave this far either side of the centreline, over this length
const GIFT_WEAVE = 1.5;
const GIFT_WEAVE_LENGTH = 60;
const TRACK_CLEARANCE = 8; // metres: no trees or ramps this close to the track

type Hit = { y: number; surface: Surface | "floor" };

/**
 * roads: each drawn road as points on the ground plane (x, z), in order.
 */
export function layoutCity(
  meshes: THREE.Mesh[],
  roads: THREE.Vector2[][] = []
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

  // what you'd land on if you dropped something from the sky at (x, z)
  const highest = topSurface(meshes, box);
  const probe = (x: number, z: number): Hit => {
    const hit = highest(x, z);
    return hit && hit.y >= floorY ? hit : { y: floorY, surface: "floor" };
  };
  const isOpen = (hit: Hit) => hit.surface !== "building";

  const longest = roads.reduce<THREE.Vector2[] | undefined>(
    (best, road) =>
      !best || planLength(road) > planLength(best) ? road : best,
    undefined
  );
  const track = longest && planLength(longest) > START_LINE_AT
    ? layTrack(longest, probe)
    : undefined;

  // Spawn: walk out from the project origin on a Vogel (golden-angle) spiral,
  // which spaces points evenly over a disc. Take the first road spot with
  // open ground all round it; failing that, the first open spot of any kind.
  let spawn = track && {
    position: track.points[0].clone().setY(track.points[0].y + SPAWN_DROP),
    yaw: yawAlong(track.points, 0),
  };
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
    if (centre.surface === "road") spawn = { position: point, yaw: 0 };
    else fallback ??= point;
  }
  // nowhere open: drop in from above the tallest building
  spawn ??= { position: fallback ?? new THREE.Vector3(0, top, 0), yaw: 0 };

  // whether (x, z) is within TRACK_CLEARANCE of the track, on the ground plane
  const nearTrack = (x: number, z: number) =>
    track?.points.some(
      (p) => (p.x - x) ** 2 + (p.z - z) ** 2 < TRACK_CLEARANCE ** 2
    ) ?? false;

  // Trees and ramps go on open snow only, never on roads or buildings.
  const trees: Tree[] = [];
  const ramps: Ramp[] = [];
  for (const [x, z] of spots(box, 1, TREE_SPACING, MAX_TREE_SPOTS)) {
    const hit = probe(x, z);
    if (hit.surface !== "terrain" && hit.surface !== "floor") continue;
    if (nearTrack(x, z)) continue;
    // sink a little so they don't float on a slope
    const position = new THREE.Vector3(x, hit.y - 0.1, z);
    if (Math.random() < RAMP_CHANCE) {
      ramps.push({ position, yaw: Math.random() * Math.PI * 2 });
    } else {
      trees.push({
        position,
        yaw: Math.random() * Math.PI * 2,
        scale: THREE.MathUtils.randFloat(0.8, 1.3),
      });
    }
  }

  // Gifts: along the track if there is one, else anywhere you can drive
  // over the central half of the site.
  const giftSpots = track
    ? trackGiftSpots(track.points)
    : spots(box, 0.5, GIFT_SPACING, MAX_GIFT_SPOTS);
  const gifts: THREE.Vector3[] = [];
  for (const [x, z] of giftSpots) {
    const hit = probe(x, z);
    if (!isOpen(hit)) continue;
    gifts.push(new THREE.Vector3(x, hit.y + GIFT_HEIGHT, z));
  }

  return { floorY, spawn, trees, ramps, gifts, track };
}

function layTrack(road: THREE.Vector2[], probe: (x: number, z: number) => Hit) {
  const hits = resample(road, TRACK_STEP).map((p) => ({ p, hit: probe(p.x, p.y) }));
  const points = hits.map(({ p, hit }) => new THREE.Vector3(p.x, hit.y, p.y));
  const start = Math.min(Math.round(START_LINE_AT / TRACK_STEP), points.length - 1);

  // A check on the lng/lat conversion: a drawn road should lie on the road
  // meshes Giraffe put in the model.
  const onRoad = hits.filter(({ hit }) => hit.surface === "road").length / hits.length;
  console.info(
    `track: ${Math.round(planLength(road))}m, ${Math.round(onRoad * 100)}% over road meshes`
  );
  if (onRoad < 0.5) {
    console.warn(
      "track: most of the drawn road isn't over a road mesh. Either Giraffe didn't put this road in the 3D model, or the lng/lat to model conversion in giraffe.ts is off."
    );
  }

  return {
    points,
    startLine: { position: points[start], yaw: yawAlong(points, start) },
  };
}

/**
 * Spots for presents every TRACK_GIFT_SPACING metres from just past the
 * start line, swinging GIFT_WEAVE either side of the centreline on a sine
 * wave so the line through them weaves.
 */
function trackGiftSpots(points: THREE.Vector3[]): [number, number][] {
  const length = (points.length - 1) * TRACK_STEP;
  const spacing = Math.max(TRACK_GIFT_SPACING, length / MAX_GIFT_SPOTS);
  const result: [number, number][] = [];
  for (let d = START_LINE_AT + spacing; d < length; d += spacing) {
    const i = Math.round(d / TRACK_STEP);
    const yaw = yawAlong(points, i);
    const side = GIFT_WEAVE * Math.sin((2 * Math.PI * d) / GIFT_WEAVE_LENGTH);
    // (cos yaw, -sin yaw) is square to the heading (sin yaw, cos yaw)
    result.push([
      points[i].x + Math.cos(yaw) * side,
      points[i].z - Math.sin(yaw) * side,
    ]);
  }
  return result;
}

// the direction of travel at points[i], as a yaw
function yawAlong(points: THREE.Vector3[], i: number) {
  const a = points[Math.min(i, points.length - 2)];
  const b = points[Math.min(i, points.length - 2) + 1];
  return Math.atan2(b.x - a.x, b.z - a.z);
}

const planLength = (line: THREE.Vector2[]) =>
  line.reduce((sum, p, i) => (i ? sum + p.distanceTo(line[i - 1]) : 0), 0);

/** Points every `step` along a polyline, keeping its first and last point. */
function resample(line: THREE.Vector2[], step: number) {
  const result = [line[0].clone()];
  let carry = 0; // distance walked since the last point placed
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const length = a.distanceTo(b);
    if (length < 1e-9) continue;
    let d = step - carry;
    for (; d <= length; d += step) {
      result.push(a.clone().lerp(b, d / length));
    }
    carry = length - (d - step);
  }
  if (result[result.length - 1].distanceTo(line[line.length - 1]) > 1e-6) {
    result.push(line[line.length - 1].clone());
  }
  return result;
}

/**
 * Stratified (jittered grid) sampling: one random spot inside each square of
 * a grid laid over the middle `share` of the site. The number of spots
 * follows the area, and they spread evenly without the clumps and gaps of
 * plain random points. If that would be more than `max` spots, the squares
 * grow to fit.
 */
function spots(box: THREE.Box3, share: number, spacing: number, max: number) {
  const centre = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3()).multiplyScalar(share);
  const minX = centre.x - size.x / 2;
  const minZ = centre.z - size.z / 2;
  const step = Math.max(spacing, Math.sqrt((size.x * size.z) / max));
  const result: [number, number][] = [];
  for (let x = minX; x < minX + size.x; x += step) {
    for (let z = minZ; z < minZ + size.z; z += step) {
      result.push([x + Math.random() * step, z + Math.random() * step]);
    }
  }
  return result;
}
