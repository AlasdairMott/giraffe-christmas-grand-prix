import { useFrame, useThree } from "@react-three/fiber";
import { RapierRigidBody } from "@react-three/rapier";
import { RefObject, useMemo, useRef } from "react";
import * as THREE from "three";
import {
  holdCamera,
  makeApproach,
  makeOrbit,
  Move,
  placementOf,
} from "./flyover";
import { FOG_DENSITY } from "./graphics";
import type { Placement, RaceCourse } from "./layout";
import type { Mode } from "./MainMenu";
import { getRace } from "./raceState";

// the follow camera's field of view with the sled standing still: see
// CarController
const FOV = 50;
// Fog is thinner up high, so the course can be seen from the menu's circle:
// above FOG_HEIGHT metres over the sled its density falls with the square
// root of the height. The follow camera never gets that high.
const FOG_HEIGHT = 20;

/**
 * Has the camera when the sled's camera doesn't: circling the course
 * behind the main menu; into a race until the race's flyover takes it from
 * there; and swooping down behind the sled to explore. The sled is held
 * still meanwhile (see CarController). Must come after CarController, so
 * it moves the camera after the follow camera has, in the same frame.
 */
export function Cinematic({
  mode,
  paused,
  course,
  spawn,
  sled,
}: {
  mode: Mode;
  paused: boolean;
  course?: RaceCourse;
  spawn?: Placement;
  sled: RefObject<RapierRigidBody>;
}) {
  const camera = useThree((state) => state.camera);
  const scene = useThree((state) => state.scene);
  const orbit = useMemo(
    () =>
      makeOrbit(
        course?.loop.points ?? [],
        spawn?.position ?? new THREE.Vector3()
      ),
    [course, spawn]
  );
  const orbitTime = useRef(0);
  // what it's doing for the mode, reset when the mode changes
  const was = useRef<Mode>();
  const approach = useRef<{ move: Move; time: number }>();

  useFrame((_, delta) => {
    const body = sled.current;
    if (scene.fog instanceof THREE.FogExp2) {
      const height = camera.position.y - (body?.translation().y ?? 0);
      scene.fog.density =
        FOG_DENSITY * Math.sqrt(FOG_HEIGHT / Math.max(height, FOG_HEIGHT));
    }
    if (paused) return;
    const dt = Math.min(delta, 0.5);
    if (mode !== was.current) {
      was.current = mode;
      approach.current = undefined;
      holdCamera(true);
    }

    if (mode === "menu") {
      orbitTime.current += dt;
      orbit.place(camera, orbitTime.current);
      setFov(camera);
    } else if (mode === "race") {
      // the race starts its flyover from here, in its first frame
      if (getRace().phase !== "waiting") holdCamera(false);
    } else if (body) {
      approach.current ??= {
        move: makeApproach(camera, placementOf(body)),
        time: 0,
      };
      const swoop = approach.current;
      if (swoop.time < swoop.move.time) {
        swoop.time += dt;
        swoop.move.place(camera, swoop.time / swoop.move.time, placementOf(body));
        setFov(camera);
        if (swoop.time >= swoop.move.time) holdCamera(false);
      }
    } else {
      holdCamera(false);
    }
  });

  return null;
}

function setFov(camera: THREE.Camera) {
  if (camera instanceof THREE.PerspectiveCamera && camera.fov !== FOV) {
    camera.fov = FOV;
    camera.updateProjectionMatrix();
  }
}
