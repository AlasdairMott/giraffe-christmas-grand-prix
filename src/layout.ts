import * as THREE from "three";
import { Loop } from "./loop";
import { LAPS, OPPONENTS, onCourse } from "./raceState";
import { Top, topSurface } from "./topSurface";
import type { Surface } from "./utils";

// Everything here is in game-world units (y-up, after SCALE), and is worked
// out once when the city loads, by dropping rays straight down onto it.

// yaw turns about y; 0 faces +z
export type Placement = { position: THREE.Vector3; yaw: number };
export type Tree = Placement & { scale: number };
export type Cane = Tree; // a candy cane: a Tree's placing, a different model
export type Ramp = Placement;
// the drawn road the presents follow: its centreline on the ground, start to
// end (for a loop, not repeating the start)
export type Track = { points: THREE.Vector3[]; startLine: Placement };
// a drawn road on the ground plane (x, z), in order, corners already rounded
export type DrawnRoad = { line: THREE.Vector2[]; width?: number };
// a road drawn as a loop, raced in laps from its first point
export type RaceCourse = {
  loop: Loop;
  width: number; // of the road, metres
  grid: Placement[]; // starting spots, front first; the player takes the last
};

export type CityLayout = {
  floorY: number; // height of the snow floor under everything
  waterY?: number; // height of the sea, where the terrain reaches it
  // the city's highest surface at (x, z), no higher than `below`: what the
  // sleds stand on (with the ramps and the floor, in ground.ts)
  surface: (x: number, z: number, below?: number) => Top | undefined;
  spawn: Placement;
  trees: Tree[];
  // candy canes scattered over open snow like the trees, and rows of them
  // along the outside of the race's bends, in race order, with lights
  // strung between neighbours (see Decorations)
  canes: Cane[];
  cornerRows: Cane[][];
  ramps: Ramp[];
  gifts: THREE.Vector3[];
  track?: Track;
  course?: RaceCourse;
  // a sentence on the race: which loop, or why there isn't one
  raceNote: string;
};

// Trees and gifts are placed by spacing, not by count, so a small site and a
// big one look equally full. One candidate spot per square of this size;
// only spots on open snow (trees) or drivable ground (gifts) are kept.
const TREE_SPACING = 15; // metres
const GIFT_SPACING = 20; // metres, over the central half of the site
const RAMP_CHANCE = 0.025; // share of tree spots that get a ramp instead
// Caps, for very large sites: past these, the spacing widens. Every tree is a
// collider and every gift is three meshes and a sensor.
const MAX_TREE_SPOTS = 4000;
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
// In a race presents give items and come back, and each spot is a row
// across the road, a present every GIFT_ROW_GAP, so a sled at the back of
// the pack still finds one. A row about every five seconds at racing speed.
const RACE_GIFT_SPACING = 120;
const GIFT_ROW_GAP = 1.2; // metres: about two sleds wide
const MAX_GIFT_ROW = 4;
// presents weave this far either side of the centreline, over this length
const GIFT_WEAVE = 1.5;
const GIFT_WEAVE_LENGTH = 60;
const TRACK_CLEARANCE = 8; // metres: no trees or ramps this close to the track
// Candy canes, scattered as the trees are, kept CANE_CLEARANCE from them
// and the ramps, and this many times the model's 2.9m tall
const CANE_SPACING = 40; // metres
const MAX_CANE_SPOTS = 1000;
const CANE_CLEARANCE = 4; // metres
const CANE_SCALE = [1.4, 2.1];
// Rows of canes along the outside of the race's bends. A bend is where the
// road turns more than BEND_TURN over BEND_WINDOW; its row runs BEND_LEAD
// past either end, a cane every CORNER_GAP, CORNER_OUT past the road's edge.
const BEND_TURN = 0.5; // rad, ~30°
const BEND_WINDOW = 20; // metres
const BEND_LEAD = 8; // metres
const CORNER_GAP = 7; // metres
const CORNER_OUT = 1.5; // metres
const CORNER_SCALE = 1; // 2.9m tall

// A road whose ends are this close is a loop, and becomes a race course.
const LOOP_GAP = 15; // metres
const MIN_LOOP = 100; // metres; shorter loops can't fit the grid
// The grid: two columns, staggered, behind the start line.
const GRID_FRONT = 4; // metres behind the line to the front row
const GRID_ROW = 5; // metres between rows
const GRID_SPREAD = 2; // metres either side of the centreline, at most
// Road width: measured across the road meshes at this many points.
const WIDTH_SAMPLES = 24;
const WIDTH_STEP = 0.25; // metres
const MAX_HALF_WIDTH = 15; // metres; stop looking past this
const DEFAULT_ROAD_WIDTH = 6; // when the track isn't over road meshes

type Hit = { y: number; surface: Surface | "floor" | "water" };

// Terrain is drawn at its height above sea level, so the sea is at y = 0.
// It's drawn this high, to cover Mapbox's elevation data being out by a
// few metres along the coast. It floods any land lower than this as well,
// roads included.
const SEA_LEVEL = 3; // metres

/**
 * roads: the drawn roads, in game units.
 * metres: metres on the ground per game unit, for distances in raceNote.
 */
export function layoutCity(
  meshes: THREE.Mesh[],
  roads: DrawnRoad[] = [],
  metres = 1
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
  // the sea, if the terrain reaches down to it
  const waterY = terrainY < SEA_LEVEL / metres ? SEA_LEVEL / metres : undefined;

  const top = Math.max(box.max.y, floorY) + 10;

  // what you'd land on if you dropped something from the sky at (x, z)
  const highest = topSurface(meshes, box);
  const probe = (x: number, z: number): Hit => {
    const hit = highest(x, z);
    const ground: Hit =
      hit && hit.y >= floorY ? hit : { y: floorY, surface: "floor" };
    return waterY !== undefined && ground.y < waterY
      ? { y: waterY, surface: "water" }
      : ground;
  };
  // where a sled can start and presents can go
  const isOpen = (hit: Hit) =>
    hit.surface !== "building" && hit.surface !== "water";

  // The race is on the longest loop; with no loop, the presents follow the
  // longest road.
  const measured = roads.map(({ line, width }) => {
    const length = planLength(line);
    const gap = line[0].distanceTo(line[line.length - 1]);
    const closed = line.length > 2 && gap <= LOOP_GAP;
    const loop = closed && length >= MIN_LOOP;
    return { line, width, length, gap, closed, loop };
  });
  type Measured = (typeof measured)[number];
  const longestOf = (list: Measured[]) =>
    list.reduce<Measured | undefined>(
      (best, road) => (!best || road.length > best.length ? road : best),
      undefined
    );
  const longest = longestOf(measured);
  const chosen = longestOf(measured.filter((road) => road.loop)) ?? longest;
  const track =
    chosen && chosen.length > START_LINE_AT
      ? layTrack(chosen.line, probe, chosen.loop)
      : undefined;
  const course =
    track && chosen?.loop ? layCourse(track, probe, chosen.width) : undefined;

  const m = (d: number) => `${Math.round(d * metres)} m`;
  const raceNote = course
    ? `Racing ${LAPS} laps of a ${m(course.loop.length)} loop.`
    : !longest
      ? "No race: there are no roads in the drawing. Draw a road that ends where it starts, then reload the city."
      : !longest.closed
        ? `No race: the longest road's ends are ${m(longest.gap)} apart. Ends within ${m(LOOP_GAP)} count as a loop.`
        : `No race: the loop is ${m(longest.length)} round, and needs to be at least ${m(MIN_LOOP)}.`;
  console.info(raceNote);

  // Spawn: at the back of the grid in a race, at the start of an open road,
  // or else walk out from the project origin on a Vogel (golden-angle)
  // spiral, which spaces points evenly over a disc. Take the first road spot
  // with open ground all round it; failing that, the first open spot of any
  // kind.
  let spawn =
    course?.grid[course.grid.length - 1] ??
    (track && {
      position: track.points[0].clone().setY(track.points[0].y + SPAWN_DROP),
      yaw: yawAlong(track.points, 0),
    });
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

  // Candy canes: scattered like the trees, and along the race's bends
  const placed = [...trees, ...ramps].map(({ position }) => position);
  const clear = (x: number, z: number) =>
    placed.every((p) => (p.x - x) ** 2 + (p.z - z) ** 2 >= CANE_CLEARANCE ** 2);
  const canes: Cane[] = [];
  for (const [x, z] of spots(box, 1, CANE_SPACING, MAX_CANE_SPOTS)) {
    const hit = probe(x, z);
    if (hit.surface !== "terrain" && hit.surface !== "floor") continue;
    if (nearTrack(x, z) || !clear(x, z)) continue;
    canes.push({
      position: new THREE.Vector3(x, hit.y - 0.1, z),
      yaw: Math.random() * Math.PI * 2,
      scale: THREE.MathUtils.randFloat(CANE_SCALE[0], CANE_SCALE[1]),
    });
  }
  const cornerRows = course ? bendRows(course.loop, course.width, probe, clear) : [];

  // Gifts: along the track if there is one, else anywhere you can drive
  // over the central half of the site.
  const giftSpots = track
    ? course
      ? trackGiftSpots(
          track.points,
          RACE_GIFT_SPACING,
          gridLength(),
          giftRow(course.width)
        )
      : trackGiftSpots(track.points, TRACK_GIFT_SPACING, 0)
    : spots(box, 0.5, GIFT_SPACING, MAX_GIFT_SPOTS);
  const gifts: THREE.Vector3[] = [];
  for (const [x, z] of giftSpots) {
    const hit = probe(x, z);
    if (!isOpen(hit)) continue;
    gifts.push(new THREE.Vector3(x, hit.y + GIFT_HEIGHT, z));
  }

  return {
    floorY,
    waterY,
    surface: highest,
    spawn,
    trees,
    canes,
    cornerRows,
    ramps,
    gifts,
    track,
    course,
    raceNote,
  };
}

/**
 * Rows of canes along the outside of a loop's bends. Every 2m, the road's
 * turn over the BEND_WINDOW around that point; runs of points turning
 * more than BEND_TURN the same way are bends (joined across the start).
 * Each row starts BEND_LEAD before its bend and ends BEND_LEAD after,
 * with a cane every CORNER_GAP, its hook leaning over the road. A cane
 * that would stand on a building, in the sea, near another stretch of the
 * road, or by a tree or ramp is left out, and the row breaks there.
 */
function bendRows(
  loop: Loop,
  width: number,
  probe: (x: number, z: number) => Hit,
  clear: (x: number, z: number) => boolean
): Cane[][] {
  const STEP = 2;
  const yawAt = (s: number) => {
    const { direction } = loop.at(s);
    return Math.atan2(direction.x, direction.z);
  };
  const runs: { start: number; end: number; way: number }[] = [];
  for (let s = 0; s < loop.length; s += STEP) {
    let turn = yawAt(s + BEND_WINDOW / 2) - yawAt(s - BEND_WINDOW / 2);
    turn -= 2 * Math.PI * Math.round(turn / (2 * Math.PI));
    // left (the yaw growing) is +1
    const way = Math.abs(turn) > BEND_TURN ? Math.sign(turn) : 0;
    const last = runs[runs.length - 1];
    if (way && last?.way === way && last.end === s - STEP) last.end = s;
    else if (way) runs.push({ start: s, end: s, way });
  }
  // a bend across the start line: the last run carries on into the first
  const first = runs[0];
  const last = runs[runs.length - 1];
  if (
    runs.length > 1 &&
    first.start === 0 &&
    last.way === first.way &&
    last.end + STEP >= loop.length
  ) {
    last.end = loop.length + first.end;
    runs.shift();
  }

  const out = width / 2 + CORNER_OUT;
  const rows: Cane[][] = [];
  for (const { start, end, way } of runs) {
    let row: Cane[] = [];
    for (let s = start - BEND_LEAD; s <= end + BEND_LEAD; s += CORNER_GAP) {
      // a left turn's outside is on the right
      const { position } = loop.placement(s, -way * out);
      const hit = probe(position.x, position.z);
      const keep =
        (hit.surface === "terrain" || hit.surface === "floor" || hit.surface === "road") &&
        loop.nearest(position).distance > width / 2 + 1 &&
        clear(position.x, position.z);
      if (!keep) {
        if (row.length) rows.push(row);
        row = [];
        continue;
      }
      // the hook (the model's +x) towards the centreline
      const centre = loop.at(s).position;
      row.push({
        position: position.setY(hit.y - 0.05),
        yaw: Math.atan2(-(centre.z - position.z), centre.x - position.x),
        scale: CORNER_SCALE,
      });
    }
    if (row.length) rows.push(row);
  }
  return rows;
}

function layTrack(
  road: THREE.Vector2[],
  probe: (x: number, z: number) => Hit,
  loop: boolean
) {
  // a loop: close the gap between the ends, start on a straight, then drop
  // the repeated start
  const line = loop ? startOnStraight([...road, road[0]]) : road;
  let samples = resample(line, TRACK_STEP);
  if (loop) samples = samples.slice(0, -1);
  const hits = samples.map((p) => ({ p, hit: probe(p.x, p.y) }));
  const points = hits.map(({ p, hit }) => new THREE.Vector3(p.x, hit.y, p.y));
  // a loop's start line is its first point; the grid is behind it
  const start = loop
    ? 0
    : Math.min(Math.round(START_LINE_AT / TRACK_STEP), points.length - 1);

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

// width: as drawn, if known; otherwise measured on the road meshes
function layCourse(
  track: Track,
  probe: (x: number, z: number) => Hit,
  drawnWidth?: number
): RaceCourse {
  const loop = new Loop(track.points);
  const width = drawnWidth ?? roadWidth(track.points, probe);
  const spread = Math.min(width / 4, GRID_SPREAD);
  // two columns, the right one half a row further back, like a Formula 1 grid
  const grid = Array.from({ length: OPPONENTS + 1 }, (_, i) => {
    const behind = GRID_FRONT + Math.floor(i / 2) * GRID_ROW + (i % 2) * (GRID_ROW / 2);
    return onCourse(loop, -behind, i % 2 ? spread : -spread);
  });
  console.info(
    `race: ${Math.round(loop.length)}m loop, road ${width.toFixed(1)}m wide`
  );
  return { loop, width, grid };
}

/**
 * The same closed loop, starting partway along its longest drawn segment:
 * far enough along that the grid behind the start line is on that straight
 * too. Drawn loops usually begin at a corner, where racers would come at the
 * line side-on. `loop` ends with its first point.
 */
function startOnStraight(loop: THREE.Vector2[]) {
  let best = 0;
  for (let i = 1; i < loop.length - 1; i++) {
    if (loop[i].distanceTo(loop[i + 1]) > loop[best].distanceTo(loop[best + 1])) {
      best = i;
    }
  }
  const a = loop[best];
  const b = loop[best + 1];
  const length = a.distanceTo(b);
  const along = Math.min(length, Math.max(gridLength() + 2, length / 2));
  const start = a.clone().lerp(b, along / length);
  return [start, ...loop.slice(best + 1, -1), ...loop.slice(0, best + 1), start];
}

// Corners are rounded in steps of this angle, as Giraffe does (turf's
// lineArc with 16 steps)
const ARC_STEP = Math.PI / 16;

/**
 * A polyline's corners rounded the way Giraffe draws a road with curves: at
 * each inner point, a circular arc of radius radii[i] that meets both
 * straight sections at a tangent (a fillet). A corner whose arc wouldn't fit
 * between its neighbours' stays sharp, as in Giraffe's getArcCorner. The
 * ends are left as they are.
 */
export function roundCorners(line: THREE.Vector2[], radii: number[]) {
  const result = [line[0].clone()];
  let used = 0; // how much of the segment behind the last arc took
  for (let i = 1; i < line.length - 1; i++) {
    const corner = line[i];
    const r = radii[i] ?? 0;
    const toPrev = line[i - 1].clone().sub(corner);
    const toNext = line[i + 1].clone().sub(corner);
    const prevLength = toPrev.length();
    const nextLength = toNext.length();
    const inner =
      prevLength > 0 && nextLength > 0
        ? Math.acos(
            THREE.MathUtils.clamp(
              toPrev.dot(toNext) / (prevLength * nextLength),
              -1,
              1
            )
          )
        : Math.PI;
    // from the corner to where the arc meets each straight
    const tangent = r / Math.tan(inner / 2);
    if (
      r <= 0 ||
      inner < 1e-3 ||
      Math.PI - inner < 1e-3 ||
      used + tangent > prevLength ||
      tangent > nextLength
    ) {
      result.push(corner.clone());
      used = 0;
      continue;
    }
    toPrev.divideScalar(prevLength);
    toNext.divideScalar(nextLength);
    const start = corner.clone().addScaledVector(toPrev, tangent);
    const end = corner.clone().addScaledVector(toNext, tangent);
    const centre = corner
      .clone()
      .addScaledVector(toPrev.clone().add(toNext).normalize(), r / Math.sin(inner / 2));
    const from = Math.atan2(start.y - centre.y, start.x - centre.x);
    let sweep = Math.atan2(end.y - centre.y, end.x - centre.x) - from;
    sweep -= 2 * Math.PI * Math.round(sweep / (2 * Math.PI)); // the short way
    const steps = Math.max(1, Math.ceil(Math.abs(sweep) / ARC_STEP));
    for (let k = 0; k <= steps; k++) {
      const angle = from + (sweep * k) / steps;
      result.push(
        new THREE.Vector2(
          centre.x + r * Math.cos(angle),
          centre.y + r * Math.sin(angle)
        )
      );
    }
    used = tangent;
  }
  result.push(line[line.length - 1].clone());
  return result;
}

// how far back the grid reaches from the start line
const gridLength = () =>
  GRID_FRONT + Math.floor(OPPONENTS / 2) * GRID_ROW + GRID_ROW;

/**
 * The road's width from the road meshes: at points along the track, step out
 * to each side until the ground stops being road. The median, so a junction
 * or a gap in the mesh doesn't decide it.
 */
function roadWidth(
  points: THREE.Vector3[],
  probe: (x: number, z: number) => Hit
) {
  const widths: number[] = [];
  const every = Math.max(1, Math.floor(points.length / WIDTH_SAMPLES));
  for (let i = 0; i < points.length - 1; i += every) {
    const { x, z } = points[i];
    if (probe(x, z).surface !== "road") continue;
    const yaw = yawAlong(points, i);
    const reach = (sign: number) => {
      let d = 0;
      while (
        d < MAX_HALF_WIDTH &&
        probe(
          x + Math.cos(yaw) * sign * (d + WIDTH_STEP),
          z - Math.sin(yaw) * sign * (d + WIDTH_STEP)
        ).surface === "road"
      ) {
        d += WIDTH_STEP;
      }
      return d;
    };
    widths.push(reach(1) + reach(-1));
  }
  if (widths.length === 0) return DEFAULT_ROAD_WIDTH;
  widths.sort((a, b) => a - b);
  return Math.max(widths[widths.length >> 1], 2);
}

/**
 * Spots for presents every `every` metres from just past the start line,
 * swinging GIFT_WEAVE either side of the centreline on a sine wave so the
 * line through them weaves; or, given `row` (metres left of the
 * centreline), a row across the road at each. None in the last
 * `keepClear` metres (a race's grid).
 */
function trackGiftSpots(
  points: THREE.Vector3[],
  every: number,
  keepClear: number,
  row?: number[]
): [number, number][] {
  const length = (points.length - 1) * TRACK_STEP;
  const spacing = Math.max(every, length / MAX_GIFT_SPOTS);
  const result: [number, number][] = [];
  for (let d = START_LINE_AT + spacing; d < length - keepClear; d += spacing) {
    const i = Math.round(d / TRACK_STEP);
    const yaw = yawAlong(points, i);
    const sides = row ?? [
      GIFT_WEAVE * Math.sin((2 * Math.PI * d) / GIFT_WEAVE_LENGTH),
    ];
    // (cos yaw, -sin yaw) is square to the heading (sin yaw, cos yaw)
    for (const side of sides) {
      result.push([
        points[i].x + Math.cos(yaw) * side,
        points[i].z - Math.sin(yaw) * side,
      ]);
    }
  }
  return result;
}

// A row of presents GIFT_ROW_GAP apart, centred on the road
function giftRow(width: number) {
  const n = Math.floor(width / GIFT_ROW_GAP);
  const count = THREE.MathUtils.clamp(n, 1, MAX_GIFT_ROW);
  return Array.from(
    { length: count },
    (_, i) => (i - (count - 1) / 2) * GIFT_ROW_GAP
  );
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
