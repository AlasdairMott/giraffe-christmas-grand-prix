import * as THREE from "three";
import type { Placement } from "./layout";
import type { Loop } from "./loop";
import { DROP } from "./raceState";

// The flyover before a course's first countdown: high over the road ahead
// of the start, looking back at the grid; down past the gate; along the
// side of the grid, low; and round to behind the player's sled, where the
// follow camera takes over.
export const FLYOVER_TIME = 7; // seconds
const AHEAD = 90; // metres along the road the flyover starts, at most...
const AHEAD_SHARE = 0.3; // ...and at most this share of the loop
const HIGH = 24; // metres up at the start
// where the follow camera sits and looks with the sled standing still:
// see CarController
const FOLLOW_BACK = 4.5;
const FOLLOW_UP = 1.4;
const FOLLOW_AHEAD = 4;
const FOLLOW_LIFT = 0.6;
// Over this last share of the flyover, it bends towards where the sled
// actually is: it may have slid from its grid spot on a sloping road
const SETTLE = 0.4;

export type Flyover = {
  /**
   * Puts the camera `share` (0 to 1) of the way through the flyover,
   * ending behind the player's sled where it is now.
   */
  place: (camera: THREE.Camera, share: number, sled: Placement) => void;
};

/**
 * The camera's path and where it looks are two centripetal Catmull-Rom
 * splines through the same number of keyframes. The camera moves at an
 * even speed along its path (arc-length parameterisation), eased in and
 * out (smoothstep); where it looks keeps step, keyframe for keyframe.
 */
export function makeFlyover(
  loop: Loop,
  width: number,
  front: Placement, // the front of the grid
  player: Placement // the player's place on it
): Flyover {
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

  // where the follow camera is and aims with a sled standing still there
  const follow = ({ position, yaw }: Placement) => {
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
  };
  // the sled sits DROP below its grid spot once it's fallen onto the road
  const end = follow({
    position: player.position.clone().setY(player.position.y - DROP),
    yaw: player.yaw,
  });

  const keys: [camera: THREE.Vector3, target: THREE.Vector3][] = [
    [at(ahead, 0, HIGH), at(first, 0, 0)],
    [at(ahead * 0.6, 0, HIGH * 0.65), at(first, 0, 0)],
    [at(ahead * 0.25, -edge / 2, HIGH * 0.3), at(first, 0, 0)],
    [at(first + 3, -edge, 3), at(first - 2, 0, 0.3)],
    [at(middle, -edge, 2.5), at(middle - 1, edge / 2, 0.3)],
    [at(last - 3, -edge / 2, 2.5), at(last + 1, 0, 0.3)],
    [end.camera, end.target],
  ];
  const path = new THREE.CatmullRomCurve3(
    keys.map(([camera]) => camera),
    false,
    "centripetal"
  );
  const look = new THREE.CatmullRomCurve3(
    keys.map(([, target]) => target),
    false,
    "centripetal"
  );

  const length = path.getLength();

  return {
    place(camera, share, sled) {
      const x = THREE.MathUtils.clamp(share, 0, 1);
      // t, keyframe for keyframe, at that share of the path's length
      const t = path.getUtoTmapping(0, x * x * (3 - 2 * x) * length);
      const now = follow(sled);
      const settle = THREE.MathUtils.smoothstep(x, 1 - SETTLE, 1);
      camera.position
        .copy(path.getPoint(t))
        .addScaledVector(now.camera.sub(end.camera), settle);
      camera.lookAt(
        look.getPoint(t).addScaledVector(now.target.sub(end.target), settle)
      );
    },
  };
}
