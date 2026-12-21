import * as THREE from "three";
import { around, Sled } from "./items";

// Slipstream: a sled close behind another, in line with it, at racing
// speed, builds a draft (Kit.draft, in seconds). Held for DRAFT_TIME, it
// becomes a boost; out of line, it drains. While it builds, streaks of wind
// run past the sled, more of them and longer as it fills.

export const DRAFT_TIME = 1.5; // seconds behind another to earn the boost
export const DRAFT_BOOST = 1; // seconds of boost it gives
export const DRAFT_DRAIN = 2; // seconds of draft lost a second out of line
export const DRAFT_SPEED = 15; // m/s; both sleds at least this fast
const DRAFT_NEAR = 1.5; // metres ahead, centre to centre...
const DRAFT_FAR = 8; // ...to this far: ~6 sled lengths
const DRAFT_WIDTH = 0.7; // metres either side of the line through it

/** Whether a sled at `position`, facing `heading`, is in another's slipstream. */
export function inSlipstream(
  sled: Sled,
  position: THREE.Vector3,
  heading: THREE.Vector3
) {
  return around(sled, position, heading).some(({ sled: other, distance, angle }) => {
    if (other.kit.flight) return false; // overhead in Santa's sleigh
    const ahead = distance * Math.cos(angle);
    const across = Math.abs(distance * Math.sin(angle));
    if (ahead < DRAFT_NEAR || ahead > DRAFT_FAR || across > DRAFT_WIDTH) {
      return false;
    }
    const v = other.body.current?.linvel();
    return v !== undefined && Math.hypot(v.x, v.z) >= DRAFT_SPEED;
  });
}

// The streaks: thin white lines in the sled's own frame (+z forward),
// running back past its sides and over the top.
const STREAKS = 14;
const STREAK_SPEED = 16; // m/s, past the sled
const STREAK_FRONT = 1.5; // metres ahead of the sled's middle they start...
const STREAK_BACK = -3; // ...and behind it they end
const STREAK_GEOMETRY = new THREE.BoxGeometry(0.025, 0.025, 1);
const STREAK_MATERIAL = new THREE.MeshBasicMaterial({
  color: "#ffffff",
  transparent: true,
  opacity: 0.7,
  depthWrite: false,
  toneMapped: false,
});

// Where each streak runs, round an ellipse about the sled's body from one
// side over the top to the other, spread by the golden ratio so neighbours
// in the list aren't neighbours round the sled.
const LANES = Array.from({ length: STREAKS }, (_, i) => {
  const a = Math.PI * (-0.15 + 1.3 * ((i * 0.618034) % 1));
  return {
    x: 0.75 * Math.cos(a),
    y: 0.45 + 0.6 * Math.sin(a),
    phase: (i * 0.381966) % 1,
  };
});

/** One sled's streaks, to add to its body. */
export function makeStreaks() {
  const mesh = new THREE.InstancedMesh(STREAK_GEOMETRY, STREAK_MATERIAL, STREAKS);
  mesh.frustumCulled = false; // they move with the sled, away from the shape's bounds
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.visible = false;
  return mesh;
}

const matrix = new THREE.Matrix4();
const span = STREAK_FRONT - STREAK_BACK;

/** Shows `level` (0–1) of a draft: none at 0, all of them, longest, at 1. */
export function drawStreaks(mesh: THREE.InstancedMesh, level: number, time: number) {
  mesh.visible = level > 0;
  if (level <= 0) return;
  const shown = Math.ceil(level * STREAKS);
  LANES.forEach((lane, i) => {
    if (i >= shown) {
      mesh.setMatrixAt(i, matrix.makeScale(0, 0, 0));
      return;
    }
    const along = (time * (STREAK_SPEED / span) + lane.phase) % 1;
    // tapering in at the front and out at the back
    const length = (0.4 + 0.8 * level) * Math.sin(Math.PI * along);
    matrix
      .makeScale(1, 1, Math.max(length, 1e-3))
      .setPosition(lane.x, lane.y, STREAK_FRONT - along * span);
    mesh.setMatrixAt(i, matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
}
