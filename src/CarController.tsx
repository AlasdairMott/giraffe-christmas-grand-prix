import {
  OrbitControls,
  PerspectiveCamera,
  useKeyboardControls,
} from "@react-three/drei";
import { RapierRigidBody, useRapier } from "@react-three/rapier";
import {
  MutableRefObject,
  RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import * as THREE from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { Controls } from "./enums";
import {
  emptyKit,
  newKit,
  ROCKET_BOOST,
  rouletteLeft,
  setPlayerItem,
  Sled,
} from "./items";
import type { Placement } from "./layout";
import { getRace, onGrid, RaceView } from "./raceState";
import { DriveInput, IDLE, MAX_SPEED, placeAt } from "./driving";
import { cameraHeld } from "./flyover";
import { groundAt } from "./ground";
import type { Autopilot } from "./Race";
import { Racer, RacerFrame } from "./Racer";
import {
  listener,
  playDriftReady,
  playEmpty,
  playHit,
  playJump,
  playStall,
  setBoostSound,
} from "./sfx";

const DEFAULT_SPAWN: Placement = { position: new THREE.Vector3(0, 3, 0), yaw: 0 };

/**
 * The player's sled: keyboard in, follow camera out. After the finish the
 * race's autopilot drives instead and the camera circles the sled. Before
 * a race's first countdown the race flies the camera, and behind the main
 * menu and into Explore, Cinematic does; the sled is held still meanwhile
 * (flyover.ts).
 */
export function CarController({
  bodyRef,
  spawn,
  paused = false,
  resets = 0,
  rescue,
  autopilot,
}: {
  bodyRef: RefObject<RapierRigidBody>;
  spawn?: Placement;
  paused?: boolean;
  resets?: number; // each change sends the sled back to the start
  // in a race, R puts the sled back on the road where it left it, not at the start
  rescue?: () => Placement | undefined;
  autopilot?: MutableRefObject<Autopilot | undefined>;
}) {
  const [sub, get] = useKeyboardControls<Controls>();
  const camera = useRef<THREE.PerspectiveCamera>(null);
  const { world, rapier } = useRapier();
  const orbit = useRef<OrbitControlsImpl>(null);
  const [isOrbit, setIsOrbit] = useState(false);
  // set by the jump and item keys, used (or dropped) on the next frame
  const jumpPressed = useRef(false);
  const usePressed = useRef(false);
  const sled = useMemo<Sled>(
    () => ({ body: bodyRef, kit: newKit(), player: true }),
    [bodyRef]
  );
  // where the sled was last frame, to tell a respawn from driving
  const last = useRef<THREE.Vector3>();
  const lastHit = useRef(0); // performance.now() of the last hit sound
  // how far round the sled the finish camera has swung, radians
  const swing = useRef(0);
  const driftSwing = useRef(0); // and how far out of a drift, radians
  const wasReady = useRef(false); // a drift's boost, last frame
  // The follow camera, each part eased towards where it should be (see
  // follow): which way it looks from and which way it aims (yaw,
  // radians); how far back and how high above the height it follows;
  // how far ahead and above the sled it aims; how far into a turn; its
  // tilt; and how far back the buildings let it go
  const rig = useRef({
    yaw: 0,
    aimYaw: 0,
    back: 0,
    up: 0,
    base: 0,
    ahead: 0,
    lift: 0,
    turn: 0,
    roll: 0,
    reach: Infinity,
  });
  const wasIntro = useRef(false); // the race had the camera last frame
  // the start: the race's phase last frame, how long the throttle's been
  // held through the countdown, and seconds left of a stall
  const lastPhase = useRef<RaceView["phase"]>();
  const held = useRef(0);
  const stall = useRef(0);
  const steer = useRef(0); // eased from the keys (see STEER_IN)
  // camera shake: trauma, 0 to 1, and the time the shake's noise is at
  const trauma = useRef(0);
  const shakeTime = useRef(0);
  const wasSpinning = useRef(false);

  const addTrauma = (amount: number) =>
    (trauma.current = Math.min(1, trauma.current + amount));

  const respawn = (placement = spawn ?? DEFAULT_SPAWN) => {
    if (bodyRef.current) {
      placeAt(bodyRef.current, placement);
    }
  };
  const respawnRef = useRef(respawn);
  respawnRef.current = respawn;
  const rescueRef = useRef(rescue);
  rescueRef.current = rescue;

  // A new city or a restart also empties the item slot. R doesn't.
  const clearKit = () => {
    emptyKit(sled.kit);
    setPlayerItem(undefined);
  };
  const clearKitRef = useRef(clearKit);
  clearKitRef.current = clearKit;

  // The sled is created before the city arrives and would otherwise be left
  // wherever it fell: under terrain or inside a building.
  useEffect(() => {
    if (spawn) {
      respawnRef.current();
      clearKitRef.current();
    }
  }, [spawn]);

  useEffect(() => {
    if (resets > 0) {
      respawnRef.current();
      clearKitRef.current();
    }
  }, [resets]);

  // Keys pressed during the pause shouldn't fire on resume. The boost
  // sound is set by follow() each frame, which doesn't run while paused.
  useEffect(() => {
    jumpPressed.current = false;
    usePressed.current = false;
    if (paused) setBoostSound(false);
  }, [paused]);

  useEffect(() => () => setBoostSound(false), []);

  // the sleds are heard from the follow camera
  useEffect(() => {
    const c = camera.current;
    if (!c) return;
    c.add(listener);
    return () => {
      c.remove(listener);
    };
  }, [isOrbit]);

  useEffect(() => {
    // each sub returns an unsubscribe; without them, every re-run of this
    // effect (and StrictMode's double run) stacks another handler
    const unsubscribes = [
      sub(
        (state) => state.reset,
        (pressed) => {
          if (pressed) {
            respawnRef.current(rescueRef.current?.());
          }
        }
      ),

      sub(
        (state) => state.jump,
        (pressed) => {
          if (pressed) {
            jumpPressed.current = true;
          }
        }
      ),

      sub(
        (state) => state.item,
        (pressed) => {
          if (pressed) {
            usePressed.current = true;
          }
        }
      ),

      sub(
        (state) => state.orbit,
        (pressed) => {
          if (pressed) {
            setIsOrbit(!isOrbit);
          }
        }
      ),
    ];
    return () => unsubscribes.forEach((unsubscribe) => unsubscribe());
  }, [isOrbit, sub]);

  const input = (body: RapierRigidBody, dt: number): DriveInput => {
    const jump = jumpPressed.current;
    const use = usePressed.current;
    jumpPressed.current = false;
    usePressed.current = false;
    const keys = get();
    const { on, phase } = getRace();
    const was = lastPhase.current;
    lastPhase.current = phase;
    // held while a cinematic has the camera, and on the grid until the
    // countdown ends, timing how long the throttle's been held through it
    if (cameraHeld() || (on && onGrid(phase))) {
      held.current =
        on && phase === "countdown" && keys.forward ? held.current + dt : 0;
      steer.current = 0;
      return IDLE;
    }
    // Go: a rocket start if the throttle went down within ROCKET_WINDOW of
    // it, a stall if it's been held longer
    if (was === "countdown" && held.current > 0) {
      if (held.current <= ROCKET_WINDOW) {
        sled.kit.boost = Math.max(sled.kit.boost, ROCKET_BOOST);
      } else {
        stall.current = STALL_TIME;
        playStall();
      }
    }
    held.current = 0;
    stall.current = Math.max(0, stall.current - dt);
    // after the finish, the race drives
    if (on && phase === "finished" && autopilot?.current) {
      return autopilot.current(body, dt);
    }
    if (use && !sled.kit.item) playEmpty();
    // The keys are on or off, so the steering eases: out from straight at
    // STEER_IN, back to it at STEER_OUT, letting go or on the way across
    // to the other side
    const wanted = (keys.left ? 1 : 0) - (keys.right ? 1 : 0);
    const s = steer.current;
    const out = s === 0 || s * wanted > 0;
    steer.current =
      s +
      THREE.MathUtils.clamp(
        (out ? wanted : 0) - s,
        -dt / (out ? STEER_IN : STEER_OUT),
        dt / (out ? STEER_IN : STEER_OUT)
      );
    return {
      throttle:
        stall.current > 0 ? 0 : (keys.forward ? 1 : 0) - (keys.back ? 1 : 0),
      steer: steer.current,
      boost: false, // Racer boosts from the sled's items
      jump,
      drift: keys.jump,
      // not while a new item's still spinning in the HUD
      use: use && rouletteLeft() === 0,
    };
  };

  /**
   * The follow camera, a rig round the sled rather than a point chased
   * through the world: which way it looks from, how far back and how high
   * are each eased on their own, so a hairpin doesn't bring it in close.
   * It uses the sled's heading on the ground plane only, so it doesn't
   * pitch or roll as the sled tips over a ramp; it tilts a little into
   * turns instead.
   */
  const follow = ({
    body,
    position,
    heading,
    jumped,
    landed,
    grounded,
    boosting,
    drift,
    driftReady,
    speed,
    dt,
  }: RacerFrame) => {
    if (jumped) playJump();
    if (driftReady && !wasReady.current) playDriftReady();
    wasReady.current = driftReady;
    // drifting, swing out to the outside of the turn to show the slide
    driftSwing.current +=
      (drift * DRIFT_SWING - driftSwing.current) *
      (1 - Math.exp(-DRIFT_SWING_RATE * dt));
    setBoostSound(boosting, speed);
    const { on, phase } = getRace();
    // the race or a cinematic has the camera
    if (cameraHeld() || (on && phase === "intro")) {
      wasIntro.current = true;
      last.current = position;
      return;
    }
    // Moved further than driving could: a respawn. Cut to it rather than
    // flying the camera there through the buildings. The same after the
    // flyover or the swoop, which end where the camera would be.
    const cut =
      !last.current ||
      last.current.distanceTo(position) > CUT_DISTANCE ||
      wasIntro.current;
    wasIntro.current = false;
    last.current = position;
    const finished = on && phase === "finished";

    // Camera shake, after Squirrel Eiserloh's trauma model ("Juicing Your
    // Cameras With Math", GDC 2016): knocks add trauma, which wears off
    // steadily, and the shake is trauma squared, so small knocks barely
    // show and big ones show a lot
    const spinning = sled.kit.spin > 0;
    if (spinning && !wasSpinning.current) addTrauma(SPIN_TRAUMA);
    wasSpinning.current = spinning;
    if (landed > LAND_MIN) {
      addTrauma(LAND_TRAUMA * Math.min((landed - LAND_MIN) / LAND_RANGE, 1));
    }
    trauma.current = Math.max(0, trauma.current - TRAUMA_DECAY * dt);

    const c = camera.current;
    if (!c) {
      const smoothing = cut ? 1 : 1 - Math.exp(-CAMERA_FOLLOW * dt);
      orbit.current?.target.lerp(position, smoothing);
      return;
    }
    // eased towards `to` at `rate` per second (exponential smoothing); a
    // cut goes straight there
    const ease = (from: number, to: number, rate: number) =>
      cut ? to : from + (to - from) * (1 - Math.exp(-rate * dt));
    const easeAngle = (from: number, to: number, rate: number) =>
      ease(from, from + wrapAngle(to - from), rate);
    const r = rig.current;

    // Which way the sled is going: along its velocity when it's moving
    // forwards, so a slide or a spin-out doesn't swing the camera round;
    // along its nose when it's stopped or reversing
    const v = body.linvel();
    const along = v.x * heading.x + v.z * heading.z;
    const travel =
      speed > TRAVEL_SPEED && (along > 0 || spinning)
        ? Math.atan2(v.x, v.z)
        : Math.atan2(heading.x, heading.z);
    // after the finish, swing slowly round from behind, further out
    swing.current = finished ? swing.current + FINISH_SWING * dt : 0;
    r.yaw = easeAngle(
      r.yaw,
      travel + swing.current + driftSwing.current,
      finished ? FINISH_FOLLOW : YAW_FOLLOW
    );
    r.aimYaw = easeAngle(r.aimYaw, travel, AIM_FOLLOW);
    // further back the faster it goes, so a boost pulls away from it
    r.back = ease(
      r.back,
      finished
        ? FINISH_DISTANCE
        : CAMERA_BACK + SPEED_BACK * Math.min(speed / MAX_SPEED, 1.5),
      BACK_FOLLOW
    );
    r.up = ease(r.up, finished ? FINISH_HEIGHT : CAMERA_UP, FINISH_FOLLOW);
    r.ahead = ease(r.ahead, finished ? 0 : LOOK_AHEAD, FINISH_FOLLOW);
    r.lift = ease(r.lift, finished ? FINISH_LOOK_UP : LOOK_LIFT, FINISH_FOLLOW);
    // the height it follows: closely on the ground, loosely in the air, so
    // a jump is seen to rise
    r.base = ease(r.base, position.y, grounded ? CAMERA_FOLLOW : AIR_FOLLOW);
    // turning: aim into the turn, and tilt into it as the sled leans
    const turning = spinning || finished ? 0 : body.angvel().y;
    r.turn = ease(
      r.turn,
      THREE.MathUtils.clamp(turning * LOOK_TURN, -LOOK_TURN_MAX, LOOK_TURN_MAX),
      TURN_FOLLOW
    );
    r.roll = ease(
      r.roll,
      CAMERA_ROLL * Math.tanh((along * turning) / ROLL_FULL),
      TURN_FOLLOW
    );

    // Behind the sled, unless a building's in the way: then in front of
    // it, at once, easing back out once it's passed
    const back = new THREE.Vector3(-Math.sin(r.yaw), 0, -Math.cos(r.yaw));
    const pivot = new THREE.Vector3(position.x, r.base + r.up, position.z);
    const hit = world.castRay(
      new rapier.Ray(pivot, back),
      r.back,
      true,
      rapier.QueryFilterFlags.EXCLUDE_SENSORS,
      undefined,
      undefined,
      undefined,
      // buildings are the only colliders without a body
      (collider) => collider.parent() === null
    );
    const free = hit ? Math.max(MIN_BACK, hit.timeOfImpact - WALL_GAP) : r.back;
    // eased out towards REACH_MARGIN past where it's free to go, so it
    // gets there, and then stays clear of the camera's own pulling back
    r.reach =
      cut || free < r.reach ? free : ease(r.reach, free + REACH_MARGIN, REACH_FOLLOW);
    const distance = Math.min(r.back, r.reach);
    c.position.copy(pivot).addScaledVector(back, distance);
    // brought in, it rises to look down over the sled rather than into
    // it, and aims nearer, so the sled stays in view
    c.position.y += WALL_LIFT * (r.back - distance);
    const near = distance / r.back;
    // ...and above the ground: the hill behind, over a crest
    const ground =
      groundAt(c.position.x, c.position.z, c.position.y + GROUND_LOOK).y +
      GROUND_GAP;
    c.position.y = Math.max(c.position.y, ground);

    // aiming ahead of the sled, and into a turn (left of (x, z) is (z, -x))
    const ahead = new THREE.Vector3(Math.sin(r.aimYaw), 0, Math.cos(r.aimYaw));
    c.lookAt(
      position.x + (ahead.x * r.ahead + ahead.z * r.turn) * near,
      r.base + r.lift * near,
      position.z + (ahead.z * r.ahead - ahead.x * r.turn) * near
    );
    c.rotateZ(r.roll);
    const shake = trauma.current ** 2;
    if (shake > 0) {
      shakeTime.current += dt;
      const t = shakeTime.current * SHAKE_RATE;
      c.rotateX(SHAKE_PITCH * shake * wobble(t, 0));
      c.rotateY(SHAKE_YAW * shake * wobble(t, 1));
      c.rotateZ(SHAKE_ROLL * shake * wobble(t, 2));
    }

    // wider the faster it goes, and wider still while boosting
    const fov = finished
      ? FOV
      : FOV +
        SPEED_FOV * Math.min(speed / MAX_SPEED, 1.5) +
        (boosting ? BOOST_FOV : 0);
    c.fov += (fov - c.fov) * (1 - Math.exp(-FOV_RATE * dt));
    c.updateProjectionMatrix();
  };

  return (
    <>
      {isOrbit ? (
        <OrbitControls ref={orbit} />
      ) : (
        <PerspectiveCamera
          position={[0, 30, 0]}
          fov={FOV}
          makeDefault
          ref={camera}
        />
      )}
      <Racer
        sled={sled}
        start={DEFAULT_SPAWN}
        paused={paused}
        input={input}
        onFrame={follow}
        onHit={(speed, kind) => {
          const now = performance.now();
          if (speed < HIT_MIN || now - lastHit.current < HIT_GAP) return;
          lastHit.current = now;
          const strength = Math.min(speed / HIT_FULL, 1);
          playHit(strength, kind);
          addTrauma(HIT_TRAUMA * strength);
        }}
      />
    </>
  );
}

// The follow camera. It sits CAMERA_BACK behind the sled and CAMERA_UP
// above its runners, further back the faster it goes (SPEED_BACK more at
// MAX_SPEED), and aims LOOK_AHEAD in front and LOOK_LIFT up: about 5°
// down, with the sled in the lower third of the screen and the road ahead
// above it. Rates are per second (exponential smoothing).
const CAMERA_BACK = 4.5;
const SPEED_BACK = 1;
const CAMERA_UP = 1.4;
const LOOK_AHEAD = 4;
const LOOK_LIFT = 0.6;
const CAMERA_FOLLOW = 8; // the height it follows, on the ground...
const AIR_FOLLOW = 3; // ...and in the air, lagging so a jump is seen to rise
// Turning round behind the sled: at full lock (~2.4 rad/s) it lags ~14°,
// so the sled is seen turning
const YAW_FOLLOW = 10;
const AIM_FOLLOW = 12; // where it aims
const BACK_FOLLOW = 3; // pulling back as the sled speeds up
const TRAVEL_SPEED = 3; // m/s; slower, it follows the nose, not the velocity
// Turning, it aims LOOK_TURN metres into the turn per rad/s, up to
// LOOK_TURN_MAX, and tilts into it by up to CAMERA_ROLL (rad, ~2.6°), most
// of the way at ROLL_FULL m/s² sideways, as the sled leans (see Racer)
const LOOK_TURN = 1;
const LOOK_TURN_MAX = 1.5;
const CAMERA_ROLL = 0.045;
const ROLL_FULL = 40;
const TURN_FOLLOW = 4;
// A building between the sled and the camera brings it in to WALL_GAP in
// front of the wall, but no nearer the sled than MIN_BACK, rising
// WALL_LIFT for each metre it's brought in; it eases back out at
// REACH_FOLLOW (see follow)
const WALL_GAP = 0.3;
const MIN_BACK = 1.5;
const WALL_LIFT = 0.25;
const REACH_FOLLOW = 2;
const REACH_MARGIN = 1;
// The camera stays GROUND_GAP above any ground up to GROUND_LOOK above it
const GROUND_GAP = 0.4;
const GROUND_LOOK = 3;
// metres in one frame; boosting covers about 2 in a slow (1/20s) frame
const CUT_DISTANCE = 20;

// Field of view, degrees: FOV standing still, up to 9 more at boost speed,
// and BOOST_FOV more while boosting, eased in and out at FOV_RATE per second.
const FOV = 50;
const SPEED_FOV = 6; // per MAX_SPEED
const BOOST_FOV = 12;
const FOV_RATE = 4;

// Drifting: the camera swings this far (rad, ~10°) to the outside of the
// turn, at this rate per second
const DRIFT_SWING = 0.18;
const DRIFT_SWING_RATE = 3;

// After the finish: further out and higher, swinging round the sled once
// every ~18s, and following more loosely. The rest of the rig eases to and
// from these at FINISH_FOLLOW too.
const FINISH_DISTANCE = 6.5;
const FINISH_HEIGHT = 1.6;
const FINISH_SWING = 0.35; // rad/s
const FINISH_FOLLOW = 3;
// ...and looking at a point this far above the sled, level, so the sled
// sits low and the fireworks (see Race) show in the sky above it
const FINISH_LOOK_UP = 1.5;

// Hit sounds: hitting something at HIT_MIN m/s or more (head on) is heard,
// at full volume from HIT_FULL; at most one every HIT_GAP ms, as a scrape
// along a wall is a run of contacts
const HIT_MIN = 2;
const HIT_FULL = 15;
const HIT_GAP = 120;

// The start. The throttle pressed within ROCKET_WINDOW seconds of Go, and
// held, boosts for ROCKET_BOOST; held down any longer, it stalls for
// STALL_TIME.
const ROCKET_WINDOW = 0.5;
const STALL_TIME = 0.5;

// Steering from the keys: seconds from straight to full lock, and from
// full lock back to straight. A 0.1s tap at top speed turns ~2° rather
// than ~13°.
const STEER_IN = 0.25;
const STEER_OUT = 0.1;

// Camera shake. Trauma added by a hit at HIT_FULL, by being spun out, and
// by landing at LAND_MIN + LAND_RANGE m/s or faster; less for a softer
// landing, none below LAND_MIN (a hop lands at ~2.5, dropping onto the
// grid at ~4.4). A full shake (trauma 1) wears off in 1 / TRAUMA_DECAY s.
const HIT_TRAUMA = 0.6;
const SPIN_TRAUMA = 0.5;
const LAND_TRAUMA = 0.6;
const LAND_MIN = 5;
const LAND_RANGE = 7;
const TRAUMA_DECAY = 1.2; // per second
// At full trauma: radians each way, and how fast it wobbles
const SHAKE_PITCH = 0.06;
const SHAKE_YAW = 0.06;
const SHAKE_ROLL = 0.1;
const SHAKE_RATE = 25; // rad/s, of the slowest of the noise's sines

// Smooth noise, about -1 to 1: three sines at unrelated rates summed, at a
// different phase for each axis
const wobble = (t: number, axis: number) =>
  (Math.sin(t + axis * 1.7) +
    0.6 * Math.sin(2.13 * t + axis * 4.1) +
    0.3 * Math.sin(3.71 * t + axis * 2.3)) /
  1.9;

const wrapAngle = (a: number) =>
  a - 2 * Math.PI * Math.floor((a + Math.PI) / (2 * Math.PI));
