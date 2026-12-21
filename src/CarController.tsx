import {
  OrbitControls,
  PerspectiveCamera,
  useKeyboardControls,
} from "@react-three/drei";
import { RapierRigidBody } from "@react-three/rapier";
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
import { emptyKit, newKit, ROCKET_BOOST, setPlayerItem, Sled } from "./items";
import type { Placement } from "./layout";
import { getRace, onGrid, RaceView } from "./raceState";
import { DriveInput, IDLE, MAX_SPEED, placeAt } from "./driving";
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
 * the first countdown on a course the race flies the camera (flyover.ts).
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
  // how far round the sled the finish camera has swung, radians, and how
  // far above the sled it's looking, metres
  const swing = useRef(0);
  const lookUp = useRef(0);
  const driftSwing = useRef(0); // and how far out of a drift, radians
  const wasReady = useRef(false); // a drift's boost, last frame
  // the camera's position relative to the sled
  const offset = useRef(new THREE.Vector3());
  // the start: the race's phase last frame, how long the throttle's been
  // held through the countdown, and seconds left of a stall
  const lastPhase = useRef<RaceView["phase"]>();
  const held = useRef(0);
  const stall = useRef(0);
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
    // held on the grid until the countdown ends, timing how long the
    // throttle's been held through it
    if (on && onGrid(phase)) {
      held.current = phase === "countdown" && keys.forward ? held.current + dt : 0;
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
    return {
      throttle:
        stall.current > 0 ? 0 : (keys.forward ? 1 : 0) - (keys.back ? 1 : 0),
      steer: (keys.left ? 1 : 0) - (keys.right ? 1 : 0),
      boost: false, // Racer boosts from the sled's items
      jump,
      drift: keys.jump,
      use,
    };
  };

  // follow from behind using heading only, so the camera doesn't roll
  // or pitch when the sled tips over a ramp
  const follow = ({
    position,
    heading,
    jumped,
    landed,
    boosting,
    drift,
    driftReady,
    flying,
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
    // moved further than driving could: a respawn. Cut to it rather than
    // flying the camera there through the buildings.
    const cut =
      !last.current || last.current.distanceTo(position) > CUT_DISTANCE;
    last.current = position;
    const { on, phase } = getRace();
    // the race has the camera
    if (on && phase === "intro") return;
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
    const rate = finished
      ? FINISH_FOLLOW
      : flying
        ? CAMERA_FOLLOW * FLYING_FOLLOW
        : CAMERA_FOLLOW;
    const smoothing = cut ? 1 : 1 - Math.exp(-rate * dt);
    const c = camera.current;
    if (c) {
      // after the finish, swing slowly round from behind, further out
      swing.current = finished ? swing.current + FINISH_SWING * dt : 0;
      const goal = heading
        .clone()
        .applyAxisAngle(UP, swing.current + driftSwing.current)
        .multiplyScalar(finished ? -FINISH_DISTANCE : -5)
        .setY(finished ? FINISH_HEIGHT : 2);
      if (finished) {
        // Smoothed relative to the sled. Smoothing its position instead
        // leaves it speed / FINISH_FOLLOW behind (6m at 18 m/s), which
        // runs it into the sled once it has swung round in front.
        offset.current.lerp(goal, smoothing);
        c.position.copy(position).add(offset.current);
      } else {
        c.position.lerp(goal.add(position), smoothing);
        offset.current.subVectors(c.position, position);
      }
      lookUp.current += ((finished ? FINISH_LOOK_UP : 0) - lookUp.current) * smoothing;
      c.lookAt(position.x, position.y + lookUp.current, position.z);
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
    } else if (orbit.current) {
      orbit.current.target.lerp(position, smoothing);
    }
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

// Camera follow rate, per second (exponential smoothing). It trails about
// speed / CAMERA_FOLLOW behind its 5m offset: 3m more at top speed.
const CAMERA_FOLLOW = 8;
// metres in one frame; boosting covers about 2 in a slow (1/20s) frame
const CUT_DISTANCE = 20;
const UP = new THREE.Vector3(0, 1, 0);

// Field of view, degrees: FOV standing still, up to 9 more at boost speed,
// and BOOST_FOV more while boosting, eased in and out at FOV_RATE per second.
const FOV = 50;
const SPEED_FOV = 6; // per MAX_SPEED
const BOOST_FOV = 12;
const FOV_RATE = 4;

// In Santa's sleigh, at 45 m/s, the camera follows this many times more
// tightly, so it trails ~2m rather than ~6m and the reindeer stay in view
const FLYING_FOLLOW = 2.5;

// Drifting: the camera swings this far (rad, ~14°) to the outside of the
// turn, at this rate per second
const DRIFT_SWING = 0.25;
const DRIFT_SWING_RATE = 3;

// After the finish: further out and higher, swinging round the sled once
// every ~18s, and following more loosely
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
