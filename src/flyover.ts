import { quat, RapierRigidBody, vec3 } from "@react-three/rapier";
import * as THREE from "three";
import type { Placement } from "./layout";
import type { Loop } from "./loop";
import { DROP } from "./raceState";

// The camera when it isn't following the sled: circling the course behind
// the main menu (makeOrbit), flying from there over the grid before a race
// (makeFlyover), and swooping down behind the sled to explore
// (makeApproach). Cinematic and Race run them.

// The flyover: from wherever the camera is, to high over the road ahead of
// the start, looking back at the grid; down past the gate; along the side
// of the grid, low; and round to behind the player's sled.
const AHEAD = 90; // metres along the road the flyover passes over, at most...
const AHEAD_SHARE = 0.3; // ...and at most this share of the loop
const HIGH = 24; // metres up there
// where the follow camera sits and looks with the sled standing still:
// see CarController
const FOLLOW_BACK = 4.5;
const FOLLOW_UP = 1.4;
const FOLLOW_AHEAD = 4;
const FOLLOW_LIFT = 0.6;
// Over this last share of a move, it bends towards where the sled actually
// is: it may have slid from where it was on a sloping road
const SETTLE = 0.4;
// A move's speed: PACE times its height above the sled plus PACE_HEIGHT,
// in m/s, so the ground seems to pass at about the same rate high and low.
// 30 m/s at 18 m up; the flyover without the climb down from the menu takes
// about 7 s.
const PACE = 1.25;
const PACE_HEIGHT = 6;
const PACE_STEPS = 200; // samples along the path, for its timing
// The swoop down to explore: through a point APPROACH_BACK behind the sled
// and APPROACH_UP above it, in APPROACH_TIME seconds
const APPROACH_BACK = 20;
const APPROACH_UP = 8;
const APPROACH_TIME = 2;
// The menu's circle: ORBIT_OUT times as far out as the furthest point of
// the course from its middle, plus ORBIT_MARGIN, at ORBIT_RISE times that
// high, so it looks down at ~37° with the course across about two thirds
// of a 16:10 screen; once round every ORBIT_TIME seconds. Without a
// course, ORBIT_MIN out from the sled.
const ORBIT_OUT = 1.6;
const ORBIT_MARGIN = 30;
const ORBIT_RISE = 0.75;
const ORBIT_TIME = 90;
const ORBIT_MIN = 60;

/** Where a camera is and what it looks at. */
type Pose = { camera: THREE.Vector3; target: THREE.Vector3 };

// Whether a cinematic has the camera; if not, CarController's follow camera
// does, except through the race's flyover (RaceView's "intro" phase)
let held = false;
export const holdCamera = (on: boolean) => {
  held = on;
};
export const cameraHeld = () => held;

/** Where a sled is and which way its nose points, on the ground plane. */
export function placementOf(body: RapierRigidBody): Placement {
  const nose = new THREE.Vector3(0, 0, 1).applyQuaternion(quat(body.rotation()));
  return { position: vec3(body.translation()), yaw: Math.atan2(nose.x, nose.z) };
}

// where the follow camera is and aims with a sled standing still there
function follow({ position, yaw }: Placement): Pose {
  const heading = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
  return {
    camera: position
      .clone()
      .addScaledVector(heading, -FOLLOW_BACK)
      .setY(position.y + FOLLOW_UP),
    target: position
      .clone()
      .addScaledVector(heading, FOLLOW_AHEAD)
      .setY(position.y + FOLLOW_LIFT),
  };
}

// where a camera is now, aiming `distance` ahead
function poseOf(camera: THREE.Camera, distance: number): Pose {
  const direction = camera.getWorldDirection(new THREE.Vector3());
  return {
    camera: camera.position.clone(),
    target: camera.position.clone().addScaledVector(direction, distance),
  };
}

/** A camera move, ending behind the sled. */
export type Move = {
  time: number; // seconds
  /**
   * Puts the camera `share` (0 to 1) of the way through the move, ending
   * behind the sled where it is now.
   */
  place: (camera: THREE.Camera, share: number, sled: Placement) => void;
};

/**
 * Through `keys` to behind the sled where it was. The camera's path and
 * where it looks are two centripetal Catmull-Rom splines through the same
 * keyframes. Along its path the camera keeps to PACE: its timing is
 * integrated over PACE_STEPS samples, then eased in and out (smoothstep)
 * over the whole move. Where it looks keeps step, keyframe for keyframe.
 * time: seconds, or as PACE takes.
 */
function makeMove(keys: Pose[], sled: Placement, time?: number): Move {
  const end = follow(sled);
  const poses = [...keys, end];
  const path = new THREE.CatmullRomCurve3(
    poses.map(({ camera }) => camera),
    false,
    "centripetal"
  );
  const look = new THREE.CatmullRomCurve3(
    poses.map(({ target }) => target),
    false,
    "centripetal"
  );
  // the path's length is measured in this many pieces (200 by default)
  path.arcLengthDivisions = 1000;
  const length = path.getLength();
  const step = length / PACE_STEPS;
  // cost[i]: PACE times the seconds to i steps along
  const cost = [0];
  for (let i = 1; i <= PACE_STEPS; i++) {
    const { y } = path.getPointAt((i - 0.5) / PACE_STEPS);
    const height = Math.max(0, y - sled.position.y);
    cost.push(cost[i - 1] + step / (height + PACE_HEIGHT));
  }
  const total = cost[PACE_STEPS];

  return {
    time: time ?? total / PACE,
    place(camera, share, now) {
      const x = THREE.MathUtils.clamp(share, 0, 1);
      const wanted = x * x * (3 - 2 * x) * total;
      // the step it's in (binary search), then the share of the way through it
      let lo = 0;
      let hi = PACE_STEPS;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (cost[mid] <= wanted) lo = mid;
        else hi = mid;
      }
      const into = (wanted - cost[lo]) / (cost[hi] - cost[lo] || 1);
      const t = path.getUtoTmapping(0, Math.min(lo + into, PACE_STEPS) * step);
      const live = follow(now);
      const settle = THREE.MathUtils.smoothstep(x, 1 - SETTLE, 1);
      camera.position
        .copy(path.getPoint(t))
        .addScaledVector(live.camera.sub(end.camera), settle);
      camera.lookAt(
        look.getPoint(t).addScaledVector(live.target.sub(end.target), settle)
      );
    },
  };
}

/** The flyover before a course's first countdown: see AHEAD. */
export function makeFlyover(
  loop: Loop,
  width: number,
  front: Placement, // the front of the grid
  player: Placement, // the player's place on it
  from: THREE.Camera // where it starts
): Move {
  const edge = Math.max(0, width / 2 - 1);
  // s back from the start line, negative on the grid (see startProgress)
  const along = (p: THREE.Vector3) => {
    const { s } = loop.nearest(p);
    return s > loop.length / 2 ? s - loop.length : s;
  };
  const first = along(front.position);
  const last = along(player.position);
  const middle = (first + last) / 2;
  const ahead = Math.min(AHEAD, loop.length * AHEAD_SHARE);
  // up metres above the road at s, right of its centreline
  const at = (s: number, right: number, up: number) => {
    const p = loop.placement(s, right).position;
    p.y += up;
    return p;
  };

  const keys: Pose[] = [
    { camera: at(ahead, 0, HIGH), target: at(first, 0, 0) },
    { camera: at(ahead * 0.6, 0, HIGH * 0.65), target: at(first, 0, 0) },
    { camera: at(ahead * 0.25, -edge / 2, HIGH * 0.3), target: at(first, 0, 0) },
    { camera: at(first + 3, -edge, 3), target: at(first - 2, 0, 0.3) },
    { camera: at(middle, -edge, 2.5), target: at(middle - 1, edge / 2, 0.3) },
    { camera: at(last - 3, -edge / 2, 2.5), target: at(last + 1, 0, 0.3) },
  ];
  const start = poseOf(from, from.position.distanceTo(keys[0].target));
  // the sled sits DROP below its grid spot once it's fallen onto the road
  const sled = {
    position: player.position.clone().setY(player.position.y - DROP),
    yaw: player.yaw,
  };
  return makeMove([start, ...keys], sled);
}

/** From wherever the camera is down to behind the sled: see APPROACH_BACK. */
export function makeApproach(from: THREE.Camera, sled: Placement): Move {
  const { position, yaw } = sled;
  const heading = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
  const above = {
    camera: position
      .clone()
      .addScaledVector(heading, -APPROACH_BACK)
      .setY(position.y + APPROACH_UP),
    target: position.clone(),
  };
  const start = poseOf(from, from.position.distanceTo(position));
  return makeMove([start, above], sled, APPROACH_TIME);
}

export type Orbit = {
  /** Puts the camera `time` seconds round the circle. */
  place: (camera: THREE.Camera, time: number) => void;
};

/**
 * The circle behind the main menu, round the middle of the course (the
 * middle of its bounding box), looking at it; starting over the sled.
 */
export function makeOrbit(course: THREE.Vector3[], sled: THREE.Vector3): Orbit {
  const box = new THREE.Box3().setFromPoints(course.length ? course : [sled]);
  const centre = box.getCenter(new THREE.Vector3());
  const furthest = Math.max(
    0,
    ...course.map((p) => Math.hypot(p.x - centre.x, p.z - centre.z))
  );
  const radius = course.length ? ORBIT_OUT * furthest + ORBIT_MARGIN : ORBIT_MIN;
  const height = ORBIT_RISE * radius;
  const start = Math.atan2(sled.x - centre.x, sled.z - centre.z);
  return {
    place(camera, time) {
      const angle = start + (2 * Math.PI * time) / ORBIT_TIME;
      camera.position.set(
        centre.x + radius * Math.sin(angle),
        centre.y + height,
        centre.z + radius * Math.cos(angle)
      );
      camera.lookAt(centre);
    },
  };
}
