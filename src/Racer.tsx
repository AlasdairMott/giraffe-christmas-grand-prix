import { Shadow } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import {
  CoefficientCombineRule,
  RapierRigidBody,
  RigidBody,
  RoundCuboidCollider,
  vec3,
} from "@react-three/rapier";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { onPad, PAD_BOOST } from "./boostPads";
import { DriveInput, driveSled, GROUND_SPEED, IDLE } from "./driving";
import { Ground, groundAt, GroundSurface } from "./ground";
import {
  fireItem,
  randomItem,
  setPlayerItem,
  SPIN_TIME,
  sleds,
  Sled as SledItems,
} from "./items";
import type { Placement } from "./layout";
import { Team } from "./Reindeer";
import { listener, SledSound, SOUND_NEAR } from "./sfx";
import { Sled } from "./Sled";
import {
  DRAFT_BOOST,
  DRAFT_DRAIN,
  DRAFT_SPEED,
  DRAFT_TIME,
  drawStreaks,
  inSlipstream,
  makeStreaks,
} from "./slipstream";
import { fly, SLEIGH_LANDING_BOOST, sleighSpeed } from "./sleigh";
import { sparks, spray } from "./spray";

export type RacerFrame = {
  body: RapierRigidBody;
  position: THREE.Vector3;
  heading: THREE.Vector3; // on the ground plane, unit length
  jumped: boolean; // left the ground this frame
  landed: number; // m/s it was falling, if it landed this frame; else 0
  grounded: boolean;
  boosting: boolean;
  drift: number; // the way it's drifting (1 left, -1 right), or 0
  driftReady: boolean; // drifting, and letting go now would boost
  flying: boolean; // in Santa's sleigh
  speed: number; // m/s, on the ground plane
  dt: number;
};

// What a sled's body carries, for presents and collisions to read.
export type RacerData = {
  player: boolean;
  // a present was driven through: whether it was taken (only with no item)
  onPresent?: () => boolean;
};

/**
 * One sled, driven by whatever `input` returns each frame: the keyboard for
 * the player, the race for the others. Handles the ground, driving,
 * drifting, slipstreams, items (spinning out, boosting, using what it
 * holds), the lean and the shadow; onFrame runs after, for the follow
 * camera.
 *
 * The ground comes from a lookup by position (ground.ts), not from physics
 * contacts. On the ground the sled is held exactly on it; in the air,
 * physics flies it and it lands when it reaches the ground again.
 */
export function Racer({
  sled,
  start,
  paused,
  input,
  onFrame,
  color,
  onHit,
}: {
  sled: SledItems; // its body, and its items
  start: Placement; // where the body is created
  paused: boolean;
  input: (body: RapierRigidBody, dt: number) => DriveInput;
  onFrame?: (frame: RacerFrame) => void;
  color?: string; // the car's paint; the model's red if not given
  // ran into something: how hard (m/s, see onCollisionEnter) and what
  onHit?: (speed: number, kind: "wall" | "sled") => void;
}) {
  const bodyRef = sled.body;
  const { player, kit } = sled;
  const shadow = useRef<THREE.Group>(null);
  const lean = useRef<THREE.Group>(null);
  const giraffe = useRef<THREE.Mesh>(null);
  const giraffeLean = useRef({ angle: 0, velocity: 0 });
  // seconds left in which the ground is ignored, so the jump isn't undone
  // while the sled is still within STICK of where it left
  const jumpLock = useRef(0);
  const grounded = useRef(false);
  // where the sled was last frame
  const last = useRef<THREE.Vector3>();
  const flames = useRef<THREE.Group>(null);
  const team = useRef<THREE.Group>(null); // Santa's sleigh's reindeer
  // where the sled's sound plays from, and the sound
  const speaker = useRef<THREE.Group>(null);
  const sound = useRef<SledSound>();
  const sprayOwed = useRef(0); // see spray()
  const sparksOwed = useRef(0); // see sparks()
  // a drift: which way it turns (1 left, -1 right), and how long it's been
  // on the ground
  const drift = useRef<{ way: number; time: number }>();
  // how far the steering has gone over to a drift's, 0 to 1, and which way
  // that drift turns; it eases back after the drift ends (see DRIFT_IN)
  const driftIn = useRef({ share: 0, way: 0 });
  const streaks = useMemo(makeStreaks, []);
  useEffect(
    () => () => {
      streaks.dispose();
    },
    [streaks]
  );

  // Made in an effect, not during render, so StrictMode's second render
  // doesn't leave a first set of oscillators running.
  useEffect(() => {
    const holder = speaker.current;
    if (!holder) return;
    const made = new SledSound();
    const placed = new THREE.PositionalAudio(listener);
    // full volume within SOUND_NEAR, then falling off with distance
    placed.setRefDistance(SOUND_NEAR);
    made.output.connect(placed.getOutput());
    holder.add(placed);
    sound.current = made;
    return () => {
      made.stop();
      holder.remove(placed);
      sound.current = undefined;
    };
  }, []);

  useEffect(() => sound.current?.setMuted(paused), [paused]);

  // in the world, for thrown things to hit
  useEffect(() => {
    sleds.add(sled);
    return () => {
      sleds.delete(sled);
    };
  }, [sled]);

  const onPresent = () => {
    if (kit.item) return false;
    kit.item = randomItem(sled.race);
    if (player) setPlayerItem(kit.item);
    return true;
  };

  useFrame((state, delta) => {
    const body = bodyRef.current;
    if (!body || paused) {
      return;
    }
    // a long frame (tab switch, loading) would overshoot the upright spring
    const dt = Math.min(delta, 1 / 20);

    const position = vec3(body.translation());

    // In Santa's sleigh: flown along the track (sleigh.ts) whatever the
    // driver says, over the ground and everyone on it, until it lands
    if (kit.flight) {
      const flying = fly(kit.flight, dt);
      if (flying) {
        input(body, dt); // so presses made in the air are used up, not saved
        drift.current = undefined;
        driftIn.current.share = 0;
        grounded.current = false;
        kit.draft = 0;
        body.setTranslation(flying.position, true);
        body.setRotation(new THREE.Quaternion().setFromAxisAngle(UP, flying.yaw), true);
        body.setLinvel(flying.velocity, true);
        body.setAngvel({ x: 0, y: 0, z: 0 }, true);
        if (team.current) team.current.visible = true;
        if (flames.current) flames.current.visible = false;
        lean.current?.rotation.set(0, 0, 0);
        drawStreaks(streaks, 1, state.clock.elapsedTime);
        const heading = flying.velocity.clone().normalize();
        // a trail of gold sparks behind it
        sparksOwed.current = sparks(
          flying.position,
          heading,
          flying.velocity,
          sparksOwed.current + dt * SLEIGH_TRAIL_RATE,
          SPARK_CHARGING
        );
        sound.current?.update({
          speed: sleighSpeed(),
          throttle: 1,
          surface: "road",
          grounded: false,
          drifting: false,
        });
        shadow.current?.position.set(
          flying.position.x,
          flying.road + 0.01,
          flying.position.z
        );
        last.current = flying.position.clone();
        onFrame?.({
          body,
          position: flying.position,
          heading,
          jumped: false,
          landed: 0,
          grounded: false,
          boosting: true,
          drift: 0,
          driftReady: false,
          flying: true,
          speed: sleighSpeed(),
          dt,
        });
        return;
      }
      // Landed: on the ground, so it's held to it (STICK) rather than
      // flying on level off a road that falls away
      kit.flight = undefined;
      grounded.current = true;
      kit.boost = Math.max(kit.boost, SLEIGH_LANDING_BOOST);
      if (team.current) team.current.visible = false;
    }

    // Run into something too tall to step onto that has no collider of its
    // own (a ramp's back or sides): back to where it was last frame, keeping
    // only the speed along the obstacle, so it slides off.
    const previous = last.current;
    if (
      previous &&
      previous.distanceTo(position) < TELEPORT &&
      inTheWay(position) &&
      !inTheWay(previous)
    ) {
      const away = awayFrom(position, previous);
      const velocity = vec3(body.linvel());
      const into = velocity.x * away.x + velocity.z * away.z;
      if (into < 0) {
        velocity.x -= into * away.x;
        velocity.z -= into * away.z;
        body.setLinvel(velocity, true);
      }
      position.copy(previous);
    }

    // The ground: the highest surface at most STEP_UP above the runners, so
    // a kerb or the foot of a ramp is driven up onto; smoothed (see rideOn).
    jumpLock.current = Math.max(0, jumpLock.current - dt);
    const under = rideOn(position.x, position.z, position.y + STEP_UP);
    const height = position.y - under.y; // of the runners above it
    const wasGrounded = grounded.current;
    const falling = -body.linvel().y;
    grounded.current =
      jumpLock.current === 0 &&
      under.normal.y >= MIN_GROUND_NORMAL_Y &&
      height <= (grounded.current ? STICK : LAND);
    // On the ground the sled rides exactly on it. Sunk into ground that's
    // too steep to drive on, it's lifted out and slides.
    if (grounded.current || height < 0) {
      position.y = under.y;
      if (!grounded.current) {
        const velocity = vec3(body.linvel());
        const into = velocity.dot(under.normal);
        if (into < 0) {
          body.setLinvel(velocity.addScaledVector(under.normal, -into), true);
        }
      }
    }
    body.setTranslation(position, true);
    const ground = grounded.current ? under.normal : null;
    const landed = grounded.current && !wasGrounded ? Math.max(0, falling) : 0;

    // A sled that's been hit spins, whatever it's told. Otherwise it may
    // drift, and a pad, an item, a slipstream or the end of a drift boosts
    // it at full throttle.
    let wanted = input(body, dt);
    const was = body.linvel();
    const speedWas = Math.hypot(was.x, was.z);
    let justReady = false; // the drift's boost became ready this frame
    if (kit.spin > 0) {
      kit.spin = Math.max(0, kit.spin - dt);
      drift.current = undefined;
      driftIn.current.share = 0;
      wanted = { ...IDLE, spin: SPIN_RATE };
    } else {
      // Drifting: holding jump while steering drifts that way, whichever
      // came first. While it's held the sled turns harder that way,
      // steering only changing how much. After DRIFT_CHARGE on the ground
      // the boost is ready, and letting go then gives it.
      let d = drift.current;
      if (d && (!wanted.drift || speedWas < DRIFT_MIN_SPEED)) {
        if (d.time >= DRIFT_CHARGE) {
          kit.boost = Math.max(kit.boost, DRIFT_BOOST);
        }
        d = drift.current = undefined;
      }
      if (
        !d &&
        wanted.drift &&
        Math.abs(wanted.steer) > DRIFT_STEER &&
        speedWas >= DRIFT_MIN_SPEED
      ) {
        d = drift.current = { way: Math.sign(wanted.steer), time: 0 };
      }
      if (d && grounded.current) {
        justReady = d.time < DRIFT_CHARGE && d.time + dt >= DRIFT_CHARGE;
        d.time += dt;
      }
      // The steering goes over to the drift's in DRIFT_IN, from wherever
      // it was, and back in DRIFT_OUT once the drift ends
      const over = driftIn.current;
      if (d) over.way = d.way;
      over.share = d
        ? Math.min(1, over.share + dt / DRIFT_IN)
        : Math.max(0, over.share - dt / DRIFT_OUT);
      if (over.share > 0) {
        const into = over.way * wanted.steer; // -1 out of the drift .. 1 into it
        wanted = {
          ...wanted,
          steer: THREE.MathUtils.lerp(
            wanted.steer,
            over.way * (DRIFT_TURN + DRIFT_TURN_RANGE * into),
            over.share
          ),
        };
      }

      if (grounded.current && onPad(position)) {
        kit.boost = Math.max(kit.boost, PAD_BOOST);
      }
      const boost = kit.boost > 0;
      if (boost) kit.boost = Math.max(0, kit.boost - dt);
      wanted = { ...wanted, boost, throttle: boost ? 1 : wanted.throttle };
    }
    // jump only from the ground; a press in the air is dropped, not saved
    const jump = wanted.jump && ground !== null;
    if (jump) {
      jumpLock.current = JUMP_LOCK;
    }
    const grip = GROUND_SPEED[under.surface];
    const heading = driveSled(body, { ...wanted, jump }, ground, dt, grip);
    const boosting = wanted.boost;
    const velocity = vec3(body.linvel());
    const speed = Math.hypot(velocity.x, velocity.z);
    if (wanted.use) fireItem(sled, position, heading, velocity);

    // Slipstream (see slipstream.ts); not while boosting already
    if (
      kit.spin === 0 &&
      kit.boost === 0 &&
      speed >= DRAFT_SPEED &&
      inSlipstream(sled, position, heading)
    ) {
      kit.draft += dt;
      if (kit.draft >= DRAFT_TIME) {
        kit.draft = 0;
        kit.boost = DRAFT_BOOST;
      }
    } else {
      kit.draft = Math.max(0, kit.draft - DRAFT_DRAIN * dt);
    }
    drawStreaks(streaks, kit.draft / DRAFT_TIME, state.clock.elapsedTime);

    sound.current?.update({
      speed,
      throttle: wanted.throttle,
      surface: under.surface,
      grounded: grounded.current,
      drifting: drift.current !== undefined,
    });
    if (grounded.current && SNOW.has(under.surface)) {
      sprayOwed.current = spray(
        position,
        heading,
        velocity,
        speed * dt,
        sprayOwed.current
      );
    }

    // flames out the back while boosting, flickering
    if (flames.current) {
      flames.current.visible = boosting;
      if (boosting) {
        flames.current.scale.set(
          THREE.MathUtils.randFloat(0.85, 1.1),
          THREE.MathUtils.randFloat(0.85, 1.1),
          THREE.MathUtils.randFloat(0.6, 1.25)
        );
      }
    }

    // Lean into turns, by how hard the sled is being pushed sideways.
    // Sideways (centripetal) acceleration = forward speed × yaw rate. tanh
    // eases it towards MAX_LEAN rather than hitting a hard stop.
    const along = vec3(body.linvel()).dot(heading);
    const sideways = along * body.angvel().y;
    const targetLean = -MAX_LEAN * Math.tanh(sideways / LEAN_FULL_ACCEL);
    // Drifting, the sled is drawn turned further into the turn than it's
    // going, so it looks to slide
    const targetYaw = driftIn.current.way * DRIFT_YAW * driftIn.current.share;
    if (lean.current) {
      const settle = 1 - Math.exp(-LEAN_RESPONSE * dt);
      lean.current.rotation.z += (targetLean - lean.current.rotation.z) * settle;
      lean.current.rotation.y += (targetYaw - lean.current.rotation.y) * settle;
    }
    // Sparks off the runners while drifting: gold while it charges, then
    // a burst and a stream of blue once letting go would boost
    const d = drift.current;
    const driftReady = d !== undefined && d.time >= DRIFT_CHARGE;
    if (d && grounded.current) {
      sparksOwed.current = sparks(
        position,
        heading.clone().applyAxisAngle(UP, lean.current?.rotation.y ?? 0),
        velocity,
        sparksOwed.current +
          dt * (driftReady ? SPARK_RATE : SPARK_RATE / 2) +
          (justReady ? SPARK_BURST : 0),
        driftReady ? SPARK_READY : SPARK_CHARGING
      );
    }
    // The giraffe leans further, on a damped spring, so it lags and
    // overshoots a little when the turn starts and ends.
    const g = giraffeLean.current;
    g.velocity +=
      ((targetLean * GIRAFFE_EXTRA_LEAN - g.angle) * GIRAFFE_STIFFNESS -
        g.velocity * GIRAFFE_DAMPING) *
      dt;
    g.angle += g.velocity * dt;
    if (giraffe.current) {
      giraffe.current.rotation.z = g.angle;
    }

    // shadow on whatever is below
    shadow.current?.position.set(position.x, under.y + 0.01, position.z);

    last.current = position.clone();
    onFrame?.({
      body,
      position,
      heading,
      jumped: jump,
      landed,
      grounded: grounded.current,
      boosting,
      drift: d?.way ?? 0,
      driftReady,
      flying: false,
      speed,
      dt,
    });
  });

  return (
    <>
      <RigidBody
        colliders={false}
        // grip and drag come from driveSled; friction against a wall or
        // another sled would add an unknown drag on top
        friction={0}
        frictionCombineRule={CoefficientCombineRule.Min}
        // no bounce off walls or other sleds
        restitution={0}
        restitutionCombineRule={CoefficientCombineRule.Min}
        ref={bodyRef}
        includeInvisible
        density={2.0}
        position={start.position}
        rotation={[0, start.yaw, 0]}
        angularDamping={0.9}
        // Continuous collision detection: sweeps the sled's motion between
        // steps. Buildings are zero-thickness triangle meshes, and a step can
        // be up to 0.5s (the long frame while the city's colliders are built,
        // a tab switch), which is enough to drive through one.
        ccd
        userData={{ player, onPresent } satisfies RacerData}
        onCollisionEnter={({ other, manifold }) => {
          const body = bodyRef.current;
          if (!onHit || !body || other.collider.isSensor()) return;
          // How hard: how fast the two were closing along the contact's
          // normal. The event comes as the shapes first touch, before the
          // solver has changed either velocity.
          const n = manifold.normal();
          const v = body.linvel();
          const w = other.rigidBody?.linvel() ?? { x: 0, y: 0, z: 0 };
          const closing = Math.abs(
            (v.x - w.x) * n.x + (v.y - w.y) * n.y + (v.z - w.z) * n.z
          );
          const data = other.rigidBody?.userData as RacerData | undefined;
          onHit(closing, data?.player !== undefined ? "sled" : "wall");
        }}
      >
        <group ref={speaker} />
        <primitive object={streaks} />
        <Team teamRef={team} />
        {/* visual only: the collider below doesn't lean */}
        <group ref={lean}>
          <Sled scale={0.2} giraffeRef={giraffe} color={color} />
          <group ref={flames} visible={false}>
            <Flame x={-0.13} />
            <Flame x={0.13} />
          </group>
        </group>
        {/* For walls, trees and the other sleds; the ground is looked up.
            A box with rounded edges, the size of the old hull (0.55 × 0.39 ×
            1.31m, bottom at the runners), so it glances off corners. */}
        <RoundCuboidCollider
          args={[
            0.275 - SLED_ROUNDING,
            0.196 - SLED_ROUNDING,
            0.655 - SLED_ROUNDING,
            SLED_ROUNDING,
          ]}
          position={[0, 0.196, 0]}
        />
      </RigidBody>
      <group ref={shadow} scale={1.3}>
        <Shadow
          color="black"
          colorStop={0}
          opacity={0.3}
          fog={false} // Reacts to fog (default=false)
        />
      </group>
    </>
  );
}

// A boost flame from one exhaust: a pale blue cone with a white core,
// pointing back, drawn additively so it glows over what's behind it.
function Flame({ x }: { x: number }) {
  return (
    <group position={[x, 0.26, -0.68]} rotation-x={-Math.PI / 2}>
      <mesh position-y={FLAME_LENGTH / 2} material={FLAME_OUTER}>
        <coneGeometry args={[0.08, FLAME_LENGTH, 10]} />
      </mesh>
      <mesh position-y={FLAME_LENGTH / 4} material={FLAME_CORE}>
        <coneGeometry args={[0.045, FLAME_LENGTH / 2, 10]} />
      </mesh>
    </group>
  );
}

const FLAME_LENGTH = 0.55;
const flameMaterial = (color: string, opacity: number) =>
  new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
const FLAME_OUTER = flameMaterial("#4fa8ff", 0.8);
const FLAME_CORE = flameMaterial("#ffffff", 0.9);

// What's snow: driving on it throws spray
const SNOW = new Set<GroundSurface>(["terrain", "floor"]);
// one turn while spun out
const SPIN_RATE = (2 * Math.PI) / SPIN_TIME;
const UP = new THREE.Vector3(0, 1, 0);

// Drifting. Turn rates are shares of full steering's.
const DRIFT_STEER = 0.3; // steering at least this much starts one
const DRIFT_MIN_SPEED = 6; // m/s; slower, a drift ends
const DRIFT_TURN = 1.1; // steering neither way...
const DRIFT_TURN_RANGE = 0.3; // ...plus or minus this, steering into or out of it
const DRIFT_IN = 0.3; // seconds for the steering to go over to a drift's...
const DRIFT_OUT = 0.2; // ...and back after
const DRIFT_CHARGE = 1; // seconds on the ground before letting go boosts
const DRIFT_BOOST = 0.8; // seconds of boost
const DRIFT_YAW = 0.35; // rad (~20°) the sled is drawn turned into the drift
const SPARK_RATE = 80; // a second once ready; half as many before
const SPARK_BURST = 20; // as it becomes ready
const SPARK_READY = new THREE.Color("#4fa8ff"); // the boost flame's blue
// gold, as white sparks are lost against the snow
const SPARK_CHARGING = new THREE.Color("#ffc23a");
const SLEIGH_TRAIL_RATE = 40; // gold sparks a second behind Santa's sleigh

// The ground, jump timing and the collider. Metres unless noted.
const STEP_UP = 0.5; // ground up to this far above the runners is driven onto
// Held down onto ground up to this far below, so crests and kerbs don't
// launch the sled; a ramp's lip or a drop further than this does.
const STICK = 0.3;
const LAND = 0.02; // in the air, lands this close above the ground (or in it)
const MIN_GROUND_NORMAL_Y = 0.6; // steeper than ~53° is slid down, not driven
const JUMP_LOCK = 0.15; // s; by then the sled is ~0.25m up
const SLED_ROUNDING = 0.12; // radius of the collider's edges
// Ground rising past STEP_UP within this height of the runners is in the way
const BODY_HEIGHT = 2;
const PROBE = 0.5; // how far round to look for which way an obstacle faces
const TELEPORT = 10; // moved further in a frame: placed, not driven

// Riding the ground. The terrain is Giraffe's mesh of the elevation data,
// to within 0.1m, so it has the data's noise: facets a few metres across
// with creases between them. Ridden exactly, each crease is a jolt.
const FOOTPRINT = 1; // metres either side of the middle the ground is averaged over
const SINK = 0.05; // metres the sled can ride below the ground drawn under its middle

/**
 * The ground as a sled rides it: the mean height of five points, under its
 * middle and FOOTPRINT either side along x and z, so it glides across the
 * creases rather than jolting at each. It never sinks more than SINK into
 * the ground drawn under its middle, and bridges dips narrower than the
 * footprint, as runners do. The normal is the slope across the same points
 * (central differences).
 *
 * Exact on and next to a ramp, so a ramp's lip drops away and launches the
 * sled. Buildings beside the sled aren't ground to average with: a point
 * on one counts as the slope under the middle carried on.
 */
function rideOn(x: number, z: number, below: number): Ground {
  const middle = groundAt(x, z, below);
  if (middle.surface === "ramp") return middle;
  const n = middle.normal;
  let ramp = false;
  const at = (dx: number, dz: number) => {
    // a slope up to 45° from the middle still counts as ground
    const g = groundAt(x + dx, z + dz, below + FOOTPRINT);
    if (g.surface === "ramp") ramp = true;
    return g.surface === "building" && middle.surface !== "building"
      ? middle.y - (n.x * dx + n.z * dz) / n.y
      : g.y;
  };
  const east = at(FOOTPRINT, 0);
  const west = at(-FOOTPRINT, 0);
  const south = at(0, FOOTPRINT);
  const north = at(0, -FOOTPRINT);
  if (ramp) return middle;
  const mean = (middle.y + east + west + south + north) / 5;
  return {
    y: Math.max(mean, middle.y - SINK),
    normal: new THREE.Vector3(
      -(east - west) / (2 * FOOTPRINT),
      1,
      -(south - north) / (2 * FOOTPRINT)
    ).normalize(),
    surface: middle.surface,
  };
}

// Whether ground too tall to step onto is in the sled's way at p.
const inTheWay = (p: THREE.Vector3) =>
  groundAt(p.x, p.z, p.y + BODY_HEIGHT).y > p.y + STEP_UP;

// Unit vector on the ground plane pointing away from the obstacle at p,
// down the slope of the heights round it; back towards `from` if they're
// level.
function awayFrom(p: THREE.Vector3, from: THREE.Vector3) {
  const h = (dx: number, dz: number) =>
    groundAt(p.x + dx, p.z + dz, p.y + BODY_HEIGHT).y;
  const away = new THREE.Vector3(h(-PROBE, 0) - h(PROBE, 0), 0, h(0, -PROBE) - h(0, PROBE));
  if (away.lengthSq() < 1e-6) away.subVectors(from, p).setY(0);
  return away.normalize();
}

// Lean (visual only). Full lock at 24 m/s is about 38 m/s² sideways.
const MAX_LEAN = 0.4; // rad, ~23°
const LEAN_FULL_ACCEL = 40; // m/s² sideways for ~76% of MAX_LEAN
const LEAN_RESPONSE = 8; // how quickly the sled settles into its lean
const GIRAFFE_EXTRA_LEAN = 0.6; // giraffe leans this much more than the sled
const GIRAFFE_STIFFNESS = 120;
const GIRAFFE_DAMPING = 12; // below critical (~22), so it overshoots a little
