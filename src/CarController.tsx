import {
  OrbitControls,
  PerspectiveCamera,
  useKeyboardControls,
} from "@react-three/drei";
import { RapierRigidBody } from "@react-three/rapier";
import { RefObject, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { resetBoost, spendBoost } from "./boost";
import { Controls } from "./enums";
import type { Placement } from "./layout";
import { getRace } from "./raceState";
import { DriveInput, IDLE, placeAt } from "./driving";
import { Racer, RacerFrame } from "./Racer";
import { playJump, setBoostSound } from "./sfx";

const DEFAULT_SPAWN: Placement = { position: new THREE.Vector3(0, 3, 0), yaw: 0 };

/** The player's sled: keyboard in, follow camera out. */
export function CarController({
  bodyRef,
  spawn,
  paused = false,
  resets = 0,
  rescue,
}: {
  bodyRef: RefObject<RapierRigidBody>;
  spawn?: Placement;
  paused?: boolean;
  resets?: number; // each change sends the sled back to the start
  // in a race, R puts the sled back on the road where it left it, not at the start
  rescue?: () => Placement | undefined;
}) {
  const [sub, get] = useKeyboardControls<Controls>();
  const camera = useRef<THREE.PerspectiveCamera>(null);
  const orbit = useRef<OrbitControlsImpl>(null);
  const [isOrbit, setIsOrbit] = useState(false);
  // set by the jump key, used (or dropped) on the next frame
  const jumpPressed = useRef(false);
  // where the sled was last frame, to tell a respawn from driving
  const last = useRef<THREE.Vector3>();

  const respawn = (placement = spawn ?? DEFAULT_SPAWN) => {
    if (bodyRef.current) {
      placeAt(bodyRef.current, placement);
    }
  };
  const respawnRef = useRef(respawn);
  respawnRef.current = respawn;
  const rescueRef = useRef(rescue);
  rescueRef.current = rescue;

  // The sled is created before the city arrives and would otherwise be left
  // wherever it fell: under terrain or inside a building.
  // A new city or a restart also empties the boost meter. R doesn't.
  useEffect(() => {
    if (spawn) {
      respawnRef.current();
      resetBoost();
    }
  }, [spawn]);

  useEffect(() => {
    if (resets > 0) {
      respawnRef.current();
      resetBoost();
    }
  }, [resets]);

  // A jump pressed during the pause shouldn't fire on resume. The boost
  // sound is stopped by input() each frame, which doesn't run while paused.
  useEffect(() => {
    jumpPressed.current = false;
    if (paused) setBoostSound(false);
  }, [paused]);

  useEffect(() => () => setBoostSound(false), []);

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
    jumpPressed.current = false;
    // held on the grid until the countdown ends
    const { on, phase } = getRace();
    if (on && (phase === "waiting" || phase === "countdown")) {
      setBoostSound(false);
      return IDLE;
    }
    const keys = get();
    const wanted: DriveInput = {
      throttle: (keys.forward ? 1 : 0) - (keys.back ? 1 : 0),
      steer: (keys.left ? 1 : 0) - (keys.right ? 1 : 0),
      boost: keys.shift,
      jump,
    };
    // Shift spends the meter, only while driving forwards and while it lasts
    const boost = wanted.boost && wanted.throttle > 0 && spendBoost(dt);
    const velocity = body.linvel();
    setBoostSound(boost, Math.hypot(velocity.x, velocity.z));
    return { ...wanted, boost };
  };

  // follow from behind using heading only, so the camera doesn't roll
  // or pitch when the sled tips over a ramp
  const follow = ({ position, heading, jumped, dt }: RacerFrame) => {
    if (jumped) playJump();
    // moved further than driving could: a respawn. Cut to it rather than
    // flying the camera there through the buildings.
    const cut =
      !last.current || last.current.distanceTo(position) > CUT_DISTANCE;
    last.current = position;
    const smoothing = cut ? 1 : 1 - Math.exp(-CAMERA_FOLLOW * dt);
    if (camera.current) {
      const behind = position
        .clone()
        .addScaledVector(heading, -5)
        .add(new THREE.Vector3(0, 2, 0));
      camera.current.position.lerp(behind, smoothing);
      camera.current.lookAt(position);
    } else if (orbit.current) {
      orbit.current.target.lerp(position, smoothing);
    }
  };

  return (
    <>
      {isOrbit ? (
        <OrbitControls ref={orbit} />
      ) : (
        <PerspectiveCamera position={[0, 30, 0]} makeDefault ref={camera} />
      )}
      <Racer
        bodyRef={bodyRef}
        start={DEFAULT_SPAWN}
        paused={paused}
        input={input}
        onFrame={follow}
        player
      />
    </>
  );
}

// Camera follow rate, per second (exponential smoothing). It trails about
// speed / CAMERA_FOLLOW behind its 5m offset: 3m more at top speed.
const CAMERA_FOLLOW = 8;
// metres in one frame; boosting covers about 2 in a slow (1/20s) frame
const CUT_DISTANCE = 20;
