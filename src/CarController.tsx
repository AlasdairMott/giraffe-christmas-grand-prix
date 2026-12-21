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
import { emptyKit, newKit, setPlayerItem, Sled } from "./items";
import type { Placement } from "./layout";
import { getRace } from "./raceState";
import { DriveInput, IDLE, MAX_SPEED, placeAt } from "./driving";
import type { Autopilot } from "./Race";
import { Racer, RacerFrame } from "./Racer";
import {
  listener,
  playDriftReady,
  playEmpty,
  playHit,
  playJump,
  setBoostSound,
} from "./sfx";

const DEFAULT_SPAWN: Placement = { position: new THREE.Vector3(0, 3, 0), yaw: 0 };

/**
 * The player's sled: keyboard in, follow camera out. After the finish the
 * race's autopilot drives instead and the camera circles the sled.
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
  // how far round the sled the finish camera has swung, radians
  const swing = useRef(0);
  const driftSwing = useRef(0); // and how far out of a drift, radians
  const wasReady = useRef(false); // a drift's boost, last frame
  // the camera's position relative to the sled
  const offset = useRef(new THREE.Vector3());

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
    // held on the grid until the countdown ends
    const { on, phase } = getRace();
    if (on && (phase === "waiting" || phase === "countdown")) {
      return IDLE;
    }
    // after the finish, the race drives
    if (on && phase === "finished" && autopilot?.current) {
      return autopilot.current(body, dt);
    }
    if (use && !sled.kit.item) playEmpty();
    const keys = get();
    return {
      throttle: (keys.forward ? 1 : 0) - (keys.back ? 1 : 0),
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
    const finished = on && phase === "finished";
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
      c.lookAt(position);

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
          playHit(Math.min(speed / HIT_FULL, 1), kind);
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

// Hit sounds: hitting something at HIT_MIN m/s or more (head on) is heard,
// at full volume from HIT_FULL; at most one every HIT_GAP ms, as a scrape
// along a wall is a run of contacts
const HIT_MIN = 2;
const HIT_FULL = 15;
const HIT_GAP = 120;
