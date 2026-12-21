import * as THREE from "three";
import type { Placement } from "./layout";

// segments either side of a racer's last one that nearest() searches: 40m
const WINDOW = 20;

/**
 * A closed track: the centreline of a road that ends where it starts, as
 * points a couple of metres apart. Distance along it, s, starts at the first
 * point (the start line) and wraps round at `length`. Distances are measured
 * on the ground plane (x, z); heights are carried along.
 */
export class Loop {
  readonly points: THREE.Vector3[];
  readonly along: number[] = []; // s at each point
  readonly length: number;

  constructor(points: THREE.Vector3[]) {
    this.points = points;
    let s = 0;
    points.forEach((p, i) => {
      this.along.push(s);
      const next = points[(i + 1) % points.length];
      s += Math.hypot(next.x - p.x, next.z - p.z);
    });
    this.length = s;
  }

  wrap(s: number) {
    return ((s % this.length) + this.length) % this.length;
  }

  /** The centreline point at s, and which way the track runs there (flat, unit length). */
  at(s: number) {
    s = this.wrap(s);
    // binary search for the last point at or before s
    let lo = 0;
    let hi = this.points.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.along[mid] <= s) lo = mid;
      else hi = mid - 1;
    }
    const a = this.points[lo];
    const b = this.points[(lo + 1) % this.points.length];
    const end = lo + 1 < this.points.length ? this.along[lo + 1] : this.length;
    const span = end - this.along[lo];
    const t = span > 0 ? (s - this.along[lo]) / span : 0;
    const direction = new THREE.Vector3(b.x - a.x, 0, b.z - a.z).normalize();
    return { position: a.clone().lerp(b, t), direction };
  }

  /** Facing along the track at s, `right` metres right of the centreline. */
  placement(s: number, right = 0): Placement {
    const { position, direction } = this.at(s);
    // right of a flat heading (x, z), seen from above with y up: (-z, x)
    position.x -= direction.z * right;
    position.z += direction.x * right;
    return { position, yaw: Math.atan2(direction.x, direction.z) };
  }

  /**
   * The nearest centreline point to p, on the ground plane. With a hint (the
   * segment this racer was nearest last frame) only the WINDOW segments either
   * side are searched, so where the road passes close to itself a racer stays
   * on its own stretch. If p is further than `far` from all of those, every
   * segment is searched.
   */
  nearest(p: THREE.Vector3, hint?: number, far = Infinity) {
    const n = this.points.length;
    const search = (from: number, count: number) => {
      let best = { index: 0, s: 0, distance: Infinity };
      for (let k = 0; k < count; k++) {
        const i = (((from + k) % n) + n) % n;
        const a = this.points[i];
        const b = this.points[(i + 1) % n];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const lengthSq = dx * dx + dz * dz;
        const t =
          lengthSq > 0
            ? THREE.MathUtils.clamp(
                ((p.x - a.x) * dx + (p.z - a.z) * dz) / lengthSq,
                0,
                1
              )
            : 0;
        const distance = Math.hypot(a.x + dx * t - p.x, a.z + dz * t - p.z);
        if (distance < best.distance) {
          best = {
            index: i,
            s: this.wrap(this.along[i] + t * Math.sqrt(lengthSq)),
            distance,
          };
        }
      }
      return best;
    };
    if (hint !== undefined) {
      const local = search(hint - WINDOW, 2 * WINDOW + 1);
      if (local.distance <= far) return local;
    }
    return search(0, n);
  }
}
