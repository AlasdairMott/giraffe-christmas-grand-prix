import { useTexture } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { CylinderCollider, RigidBody } from "@react-three/rapier";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Cane } from "./layout";
import { TreeInstances } from "./Trees";

// Set decoration: candy canes, lights strung between them, and bunting
// over the road. Built as a Wii-era game would build them: low-poly shapes
// and flat cards, with the detail in small textures to paint over
// (public/decorations/):
//   cane.png    diagonal stripes that tile both ways; wraps round the
//               cane's tube so they spiral up it, a turn every STRIPE_TURN
//   tinsel.png  a strip of tinsel on nothing, repeating along a garland
//   flag.png    a pennant on nothing, near white, tinted per flag
// The cards are cut out by alpha test and write depth, so the post pass
// fogs them by their own distance (see Post); see-through ones would take
// the fog of whatever is behind them, and vanish against the sky.
const CANE_URL = "/decorations/cane.png";
const TINSEL_URL = "/decorations/tinsel.png";
const FLAG_URL = "/decorations/flag.png";

// The cane at scale 1, in metres: a shaft, then a hook bending over to +x
// and a little way down
const SHAFT = 2.4;
const HOOK = 0.4; // radius of the bend
const TAIL = 0.25;
const THICKNESS = 0.11; // radius of the tube
const SIDES = 8;
const STRIPE_TURN = 0.6; // metres along the cane per turn of its stripes

// Garlands of tinsel between neighbouring canes in a row, sagging
// GARLAND_SAG in the middle, with a bulb every BULB_GAP hanging under it.
const GARLAND_SAG = 0.45; // metres
const GARLAND_SEGMENTS = 10;
const TINSEL_WIDTH = 0.3; // metres
const TINSEL_REPEAT = 0.6; // metres along per repeat of the texture
const BULB_GAP = 0.5; // metres
const BULB_SIZE = 0.1; // metres, radius
const BULB_DROP = 0.1; // metres below the tinsel's middle
const BULB_COLOURS = ["#ff2a2a", "#ffc21a", "#22d34a", "#2a7bff"].map(
  (hex) => new THREE.Color(hex)
);
// The bulbs chase: one in every CHASE is lit, the lit ones stepping on
// round the bend (in race order) CHASE_RATE times a second, the rest at
// DIM. Unlit by the sun, and LIT is over 1, so they're the brightest thing
// on screen.
const CHASE = 3;
const CHASE_RATE = 8;
const LIT = 2.2;
const DIM = 0.35;

// Bunting across the road, between two tall canes
const BUNTING_SCALE = 1.9; // of the cane: ~5.5m tall, its hook from ~4.6m
const ROPE_SAG = 0.6; // metres
const ROPE_RADIUS = 0.025; // metres
const FLAG_GAP = 0.8; // metres
const FLAG_WIDTH = 0.6; // metres
const FLAG_HEIGHT = 0.72; // metres
const FLAG_COLOURS = ["#d9262e", "#f4f4f4", "#1f9a4a", "#f2b51d"].map(
  (hex) => new THREE.Color(hex)
);
// The flags swing about the rope, SWAY either way, a wave running along
// the line as each is SWAY_SPREAD behind the one before
const SWAY = 0.3; // rad
const SWAY_RATE = 2.4; // rad/s
const SWAY_SPREAD = 0.7; // rad

const UP = new THREE.Vector3(0, 1, 0);

// The cane's centreline, t along it by length: up the shaft, over the
// hook (half a circle to +x), and down the tail
const SPINE = SHAFT + Math.PI * HOOK + TAIL;
class Spine extends THREE.Curve<THREE.Vector3> {
  constructor() {
    super(); // three's types make Curve's own constructor protected
  }
  getPoint(t: number, target = new THREE.Vector3()) {
    const d = t * SPINE;
    if (d <= SHAFT) return target.set(0, d, 0);
    if (d <= SHAFT + Math.PI * HOOK) {
      const a = Math.PI - (d - SHAFT) / HOOK;
      return target.set(HOOK + HOOK * Math.cos(a), SHAFT + HOOK * Math.sin(a), 0);
    }
    return target.set(2 * HOOK, SHAFT - (d - SHAFT - Math.PI * HOOK), 0);
  }
}

/** A rope from a to b, hanging `sag` lower in the middle: a parabola, near
 * enough a catenary when it's shallow. */
class Sag extends THREE.Curve<THREE.Vector3> {
  a: THREE.Vector3;
  b: THREE.Vector3;
  sag: number;
  constructor(a: THREE.Vector3, b: THREE.Vector3, sag: number) {
    super();
    this.a = a;
    this.b = b;
    this.sag = sag;
  }
  getPoint(t: number, target = new THREE.Vector3()) {
    target.lerpVectors(this.a, this.b, t);
    target.y -= 4 * this.sag * t * (1 - t);
    return target;
  }
}

/** The cane: a tube along the shaft and hook, with a round end. */
function caneGeometry() {
  const tube = new THREE.TubeGeometry(new Spine(), 36, THICKNESS, SIDES, false);
  // TubeGeometry runs u 0 to 1 along it; make that turns of the stripes
  const turns = SPINE / STRIPE_TURN;
  const uv = tube.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * turns);
  const end = new THREE.SphereGeometry(THICKNESS, SIDES, 4).translate(
    2 * HOOK,
    SHAFT - TAIL,
    0
  );
  return mergeGeometries([tube, end]);
}

const CANE = caneGeometry();
const TOP = new THREE.Vector3(HOOK, SHAFT + HOOK, 0); // of the hook

/** The top of a cane's hook in the world, where lights and ropes are tied. */
const caneTop = ({ position, yaw, scale }: Cane) =>
  TOP.clone().multiplyScalar(scale).applyAxisAngle(UP, yaw).add(position);

/**
 * Two strips along each curve, crossed: one upright and one flat, so a
 * garland shows from the side and from above. u runs along in repeats of
 * the texture, v across.
 */
function crossedStrips(curves: THREE.Curve<THREE.Vector3>[], width: number) {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const index: number[] = [];
  for (const curve of curves) {
    const length = curve.getLength();
    const points = curve.getSpacedPoints(GARLAND_SEGMENTS);
    for (const flat of [false, true]) {
      const first = positions.length / 3;
      points.forEach((p, i) => {
        const tangent = curve.getTangentAt(i / GARLAND_SEGMENTS);
        const side = new THREE.Vector3().crossVectors(tangent, UP).normalize();
        const lift = new THREE.Vector3().crossVectors(side, tangent).normalize();
        const across = flat ? side : lift;
        const normal = flat ? lift : side;
        for (const k of [-0.5, 0.5]) {
          positions.push(
            p.x + across.x * width * k,
            p.y + across.y * width * k,
            p.z + across.z * width * k
          );
          normals.push(normal.x, normal.y, normal.z);
          uvs.push(((i / GARLAND_SEGMENTS) * length) / TINSEL_REPEAT, k + 0.5);
        }
        if (i > 0) {
          const a = first + (i - 1) * 2;
          index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
      });
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  return geometry;
}

/** Candy canes, placed as the trees are, each with a collider up its shaft. */
export function Canes({ canes }: { canes: Cane[] }) {
  const map = useTexture(CANE_URL);
  const material = useMemo(() => {
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    // glossy, as boiled sugar is
    return new THREE.MeshStandardMaterial({ map, roughness: 0.35 });
  }, [map]);
  useEffect(() => () => material.dispose(), [material]);
  return (
    <>
      <TreeInstances geometry={CANE} material={material} trees={canes} />
      <RigidBody type="fixed" colliders={false}>
        {canes.map(({ position, scale }, i) => (
          <CylinderCollider
            key={i}
            args={[(SHAFT / 2) * scale, THICKNESS * scale * 1.5]}
            position={[position.x, position.y + (SHAFT / 2) * scale, position.z]}
          />
        ))}
      </RigidBody>
    </>
  );
}

/**
 * Tinsel between neighbouring canes in each row, and chasing bulbs under
 * it. The rows are in race order, so the chase runs the way the race goes.
 */
export function Garlands({ rows }: { rows: Cane[][] }) {
  const map = useTexture(TINSEL_URL);
  const built = useMemo(() => {
    const curves: Sag[] = [];
    const bulbs: { position: THREE.Vector3; k: number }[] = [];
    for (const row of rows) {
      let k = 0; // counted along the row, so the chase carries on past each cane
      for (let i = 1; i < row.length; i++) {
        const curve = new Sag(caneTop(row[i - 1]), caneTop(row[i]), GARLAND_SAG);
        curves.push(curve);
        const n = Math.max(1, Math.round(curve.getLength() / BULB_GAP));
        for (let j = 0; j < n; j++) {
          const position = curve.getPointAt((j + 0.5) / n);
          position.y -= BULB_DROP;
          bulbs.push({ position, k: k++ });
        }
      }
    }
    return {
      tinsel: crossedStrips(curves, TINSEL_WIDTH),
      bulb: new THREE.IcosahedronGeometry(BULB_SIZE, 0),
      bulbs,
    };
  }, [rows]);
  const materials = useMemo(() => {
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = THREE.RepeatWrapping;
    return {
      tinsel: new THREE.MeshStandardMaterial({
        map,
        alphaTest: 0.5,
        side: THREE.DoubleSide,
        roughness: 0.5,
        metalness: 0.3,
      }),
      bulb: new THREE.MeshBasicMaterial(),
    };
  }, [map]);
  useEffect(
    () => () => {
      built.tinsel.dispose();
      built.bulb.dispose();
    },
    [built]
  );
  useEffect(
    () => () => Object.values(materials).forEach((m) => m.dispose()),
    [materials]
  );

  const bulbs = useRef<THREE.InstancedMesh>(null);
  const step = useRef(-1);
  useLayoutEffect(() => {
    const mesh = bulbs.current;
    if (!mesh) return;
    const matrix = new THREE.Matrix4();
    built.bulbs.forEach(({ position }, i) => {
      mesh.setMatrixAt(i, matrix.makeTranslation(position));
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    light(mesh, built.bulbs, 0); // before the first draw, so the material is built with colours
    step.current = 0;
  }, [built]);
  useFrame(({ clock }) => {
    const now = Math.floor(clock.elapsedTime * CHASE_RATE);
    if (bulbs.current && now !== step.current) {
      step.current = now;
      light(bulbs.current, built.bulbs, now);
    }
  });

  return (
    <>
      <mesh geometry={built.tinsel} material={materials.tinsel} castShadow />
      <instancedMesh
        key={built.bulbs.length}
        ref={bulbs}
        args={[built.bulb, materials.bulb, built.bulbs.length]}
      />
    </>
  );
}

// Colours the bulbs for step `now` of the chase
const colour = new THREE.Color();
function light(mesh: THREE.InstancedMesh, bulbs: { k: number }[], now: number) {
  bulbs.forEach(({ k }, i) => {
    const lit = (((k - now) % CHASE) + CHASE) % CHASE === 0;
    colour.copy(BULB_COLOURS[k % BULB_COLOURS.length]).multiplyScalar(lit ? LIT : DIM);
    mesh.setColorAt(i, colour);
  });
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}

// on the ground either side of the road, left and right of the way it runs
export type Span = { left: THREE.Vector3; right: THREE.Vector3 };

// a bunting pole at `at`, its hook leaning over towards `toward`
const pole = (at: THREE.Vector3, toward: THREE.Vector3): Cane => ({
  position: at,
  yaw: Math.atan2(-(toward.z - at.z), toward.x - at.x),
  scale: BUNTING_SCALE,
});

/** Bunting over the road: a rope between two tall canes, hung with flags. */
export function Bunting({ spans }: { spans: Span[] }) {
  const map = useTexture(FLAG_URL);
  const poles = useMemo(
    () => spans.flatMap(({ left, right }) => [pole(left, right), pole(right, left)]),
    [spans]
  );
  const built = useMemo(() => {
    const ropes: THREE.BufferGeometry[] = [];
    const flags: { position: THREE.Vector3; basis: THREE.Matrix4; n: number }[] = [];
    for (let i = 0; i < poles.length; i += 2) {
      const rope = new Sag(caneTop(poles[i]), caneTop(poles[i + 1]), ROPE_SAG);
      ropes.push(new THREE.TubeGeometry(rope, 16, ROPE_RADIUS, 4, false));
      const count = Math.floor(rope.getLength() / FLAG_GAP) - 1;
      for (let n = 0; n < count; n++) {
        const t = (n + 1) / (count + 1);
        // the flag's x along the rope, its y up, facing along the road
        const x = rope.getTangentAt(t);
        const z = new THREE.Vector3().crossVectors(x, UP).normalize();
        const y = new THREE.Vector3().crossVectors(z, x);
        flags.push({
          position: rope.getPointAt(t),
          basis: new THREE.Matrix4().makeBasis(x, y, z),
          n,
        });
      }
    }
    return {
      rope: ropes.length ? mergeGeometries(ropes) : new THREE.BufferGeometry(),
      // hanging from its top edge
      flag: new THREE.PlaneGeometry(FLAG_WIDTH, FLAG_HEIGHT).translate(0, -FLAG_HEIGHT / 2, 0),
      flags,
    };
  }, [poles]);
  const materials = useMemo(() => {
    map.colorSpace = THREE.SRGBColorSpace;
    return {
      rope: new THREE.MeshStandardMaterial({ color: "#4a3426", roughness: 1 }),
      flag: new THREE.MeshStandardMaterial({
        map,
        alphaTest: 0.5,
        side: THREE.DoubleSide,
        roughness: 0.9,
      }),
    };
  }, [map]);
  useEffect(
    () => () => {
      built.rope.dispose();
      built.flag.dispose();
    },
    [built]
  );
  useEffect(
    () => () => Object.values(materials).forEach((m) => m.dispose()),
    [materials]
  );

  const flags = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = flags.current;
    if (!mesh) return;
    built.flags.forEach(({ n }, i) => {
      mesh.setColorAt(i, FLAG_COLOURS[n % FLAG_COLOURS.length]);
    });
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [built]);
  const matrix = useMemo(() => new THREE.Matrix4(), []);
  const swing = useMemo(() => new THREE.Matrix4(), []);
  useFrame(({ clock }) => {
    const mesh = flags.current;
    if (!mesh) return;
    const time = clock.elapsedTime;
    built.flags.forEach(({ position, basis, n }, i) => {
      swing.makeRotationX(SWAY * Math.sin(time * SWAY_RATE - n * SWAY_SPREAD));
      matrix.multiplyMatrices(basis, swing).setPosition(position);
      mesh.setMatrixAt(i, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (!mesh.boundingSphere) mesh.computeBoundingSphere();
  });

  return (
    <>
      <Canes canes={poles} />
      <mesh geometry={built.rope} material={materials.rope} castShadow />
      <instancedMesh
        key={built.flags.length}
        ref={flags}
        args={[built.flag, materials.flag, built.flags.length]}
        castShadow
      />
    </>
  );
}

useTexture.preload([CANE_URL, TINSEL_URL, FLAG_URL]);
