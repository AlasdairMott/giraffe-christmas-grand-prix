import {
  OrbitControls,
  PerspectiveCamera,
  Shadow,
  useGLTF,
  useKeyboardControls
} from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import {
  CoefficientCombineRule,
  MeshCollider,
  RapierRigidBody,
  RigidBody,
  quat,
  useRapier,
  vec3,
} from "@react-three/rapier";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { Controls } from "./enums";
import { Sled } from "./Sled";

const DEFAULT_SPAWN = new THREE.Vector3(0, 3, 0);

export function CarController({ spawn }: { spawn?: THREE.Vector3 }) {
  const [sub, get] = useKeyboardControls<Controls>();
  const rigidBody = useRef<RapierRigidBody>(null);
  const camera = useRef<THREE.PerspectiveCamera>(null);
  const orbit = useRef<OrbitControlsImpl>(null);
  const [isOrbit, setIsOrbit] = useState(false);
  const shadow = useRef<THREE.Group>(null);
  const lean = useRef<THREE.Group>(null);
  const giraffe = useRef<THREE.Mesh>(null);
  const giraffeLean = useRef({ angle: 0, velocity: 0 });

  // put the sled at the spawn point, at rest and upright
  const respawn = () => {
    const body = rigidBody.current;
    if (!body) {
      return;
    }
    body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    const point = spawn ?? DEFAULT_SPAWN;
    body.setTranslation(point, true);
    body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
    body.resetForces(true);
    body.resetTorques(true);
    // snap the camera behind (heading is +z after the reset) rather than
    // letting it fly in from wherever it was, through the buildings
    camera.current?.position.set(point.x, point.y + 2, point.z - 5);
  };
  const respawnRef = useRef(respawn);
  respawnRef.current = respawn;

  // The sled is created before the city arrives and would otherwise be left
  // wherever it fell: under terrain or inside a building.
  useEffect(() => {
    if (spawn) {
      respawnRef.current();
    }
  }, [spawn]);

  useEffect(() => {
    // each sub returns an unsubscribe; without them, every re-run of this
    // effect (and StrictMode's double run) stacks another handler
    const unsubscribes = [
      sub(
        (state) => state.reset,
        (pressed) => {
          if (pressed) {
            respawnRef.current();
          }
        }
      ),

      sub(
        (state) => state.jump,
        (pressed) => {
          if (pressed) {
            // jump
            if (!rigidBody.current) {
              return;
            }

            rigidBody.current.applyImpulse({ x: 0, y: 1.1, z: 0 }, true);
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

  const { world, rapier } = useRapier();

  useFrame((_, delta) => {
    const body = rigidBody.current;
    if (!body) {
      return;
    }
    // a long frame (tab switch, loading) would overshoot the upright spring
    const dt = Math.min(delta, 1 / 20);

    const keys = get();
    const input: DriveInput = {
      throttle: (keys.forward ? 1 : 0) - (keys.back ? 1 : 0),
      steer: (keys.left ? 1 : 0) - (keys.right ? 1 : 0),
      boost: keys.shift,
    };

    // one ray down: grounded if it hits just below the runners, and the
    // hit height is where the shadow goes
    const position = vec3(body.translation());
    const ray = new rapier.Ray(
      { x: position.x, y: position.y + 0.25, z: position.z },
      { x: 0, y: -1, z: 0 }
    );
    const hit = world.castRay(
      ray,
      SHADOW_RAY_LENGTH,
      true,
      rapier.QueryFilterFlags.EXCLUDE_SENSORS,
      undefined,
      undefined,
      body
    );
    const grounded =
      hit !== null && hit.timeOfImpact <= 0.25 + GROUND_CLEARANCE;

    const heading = driveSled(body, input, grounded, dt);

    // Lean into turns, by how hard the sled is being pushed sideways.
    // Sideways (centripetal) acceleration = forward speed × yaw rate. tanh
    // eases it towards MAX_LEAN rather than hitting a hard stop.
    const along = vec3(body.linvel()).dot(heading);
    const sideways = along * body.angvel().y;
    const targetLean = -MAX_LEAN * Math.tanh(sideways / LEAN_FULL_ACCEL);
    if (lean.current) {
      lean.current.rotation.z +=
        (targetLean - lean.current.rotation.z) *
        (1 - Math.exp(-LEAN_RESPONSE * dt));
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

    // follow from behind using heading only, so the camera doesn't roll
    // or pitch when the sled tips over a ramp
    const follow = 1 - Math.exp(-CAMERA_FOLLOW * dt);
    if (camera.current) {
      const cameraTargetPosition = position
        .clone()
        .addScaledVector(heading, -5)
        .add(new THREE.Vector3(0, 2, 0));
      camera.current.position.lerp(cameraTargetPosition, follow);
      camera.current.lookAt(position);
    } else if (orbit.current) {
      orbit.current.target.lerp(position, follow);
    }

    // shadow on whatever is below; hidden if nothing is in range
    if (shadow.current) {
      shadow.current.visible = hit !== null;
      if (hit) {
        const groundY = position.y + 0.25 - hit.timeOfImpact;
        shadow.current.position.set(position.x, groundY + 0.01, position.z);
      }
    }
  });

  return (
    <>
      {isOrbit ? (
        <OrbitControls ref={orbit} />
      ) : (
        <>
          <PerspectiveCamera position={[0, 30, 0]} makeDefault ref={camera} />
        </>
      )}

      <RigidBody
        colliders={false}
        restitution={0.2}
        // grip and drag come from driveSled; contact friction would add an
        // unknown extra drag on top, and Min stops the ground's 0.5 averaging in
        friction={0}
        frictionCombineRule={CoefficientCombineRule.Min}
        ref={rigidBody}
        includeInvisible
        density={2.0}
        position={DEFAULT_SPAWN}
        angularDamping={0.9}
        // Continuous collision detection: sweeps the sled's motion between
        // steps. Terrain and buildings are zero-thickness triangle meshes, and
        // a step can be up to 0.5s (the long frame while the city's colliders
        // are built, a tab switch), which is enough to fall or drive through.
        ccd
      >
        {/* visual only: the collider below doesn't lean */}
        <group ref={lean}>
          <Sled scale={0.2} giraffeRef={giraffe} />
        </group>
        <MeshCollider type="hull">
          <CarCollision scale={0.2} visible={false} />
        </MeshCollider>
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

// Handling. Speeds in m/s, rates per second.
const MAX_SPEED = 12;
const BOOST_SPEED = 20; // holding shift
const REVERSE_SPEED = 4;
const ACCEL = 8; // m/s² towards the target speed
const BOOST_ACCEL = 14;
const BRAKE = 18; // m/s² when pressing against the direction of travel
const COAST_DRAG = 0.6; // decay rate with no throttle: speed × e^(-0.6t), ~45% lost per second
const GRIP = 8; // how fast sideways sliding dies away; lower drifts more
const TURN_RATE = 2.4; // rad/s at full steer
const FULL_STEER_SPEED = 3; // below this speed, steering is scaled down...
const MIN_STEER = 0.35; // ...to this fraction, so you can still turn from a stop
const AIR_STEER = 0.5; // fraction of turn rate while airborne
const UPRIGHT_STIFFNESS = 25; // spring pulling pitch and roll back to level
const UPRIGHT_DAMPING = 6;
const GROUND_CLEARANCE = 0.15; // ray length below the runners that still counts as grounded
const CAMERA_FOLLOW = 4.7; // matches the old 0.075 lerp per frame at 60fps
const SHADOW_RAY_LENGTH = 50;

// Lean (visual only). Full lock at 12 m/s is about 29 m/s² sideways.
const MAX_LEAN = 0.4; // rad, ~23°
const LEAN_FULL_ACCEL = 20; // m/s² sideways for ~76% of MAX_LEAN
const LEAN_RESPONSE = 8; // how quickly the sled settles into its lean
const GIRAFFE_EXTRA_LEAN = 0.6; // giraffe leans this much more than the sled
const GIRAFFE_STIFFNESS = 120;
const GIRAFFE_DAMPING = 12; // below critical (~22), so it overshoots a little

const UP = new THREE.Vector3(0, 1, 0);

type DriveInput = {
  throttle: number; // -1 reverse/brake .. 1 forward
  steer: number; // -1 right .. 1 left
  boost: boolean;
};

const moveTowards = (value: number, target: number, maxStep: number) =>
  value + THREE.MathUtils.clamp(target - value, -maxStep, maxStep);

/**
 * Arcade sled model, applied once a frame. Rather than pushing the body with
 * forces, it reads the velocity in the sled's heading frame and edits it:
 * - forward speed accelerates towards a target speed, or coasts down
 * - sideways speed decays exponentially (grip), so the sled goes where it points
 * - yaw rate is set directly from steering, so there is no spin to build up
 * - a damped spring rotates pitch and roll back towards level
 * Vertical velocity is left to physics, so ramps, jumps and gravity still work.
 * Takes plain input so another racer could drive with its own.
 * Returns the heading on the ground plane.
 */
function driveSled(
  body: RapierRigidBody,
  input: DriveInput,
  grounded: boolean,
  dt: number
) {
  const q = quat(body.rotation());
  const heading = new THREE.Vector3(0, 0, 1).applyQuaternion(q).setY(0);
  if (heading.lengthSq() < 1e-4) {
    // nose pointing straight up or down: no heading, leave it to the spring
    heading.set(0, 0, 1);
  }
  heading.normalize();
  const side = new THREE.Vector3().crossVectors(heading, UP);

  const v = vec3(body.linvel());
  let along = v.dot(heading);

  if (grounded) {
    let sideways = v.dot(side);

    if (input.throttle !== 0) {
      const target =
        input.throttle > 0
          ? (input.boost ? BOOST_SPEED : MAX_SPEED) * input.throttle
          : REVERSE_SPEED * input.throttle;
      const braking =
        Math.sign(target) !== Math.sign(along) && Math.abs(along) > 0.1;
      const rate = braking ? BRAKE : input.boost ? BOOST_ACCEL : ACCEL;
      along = moveTowards(along, target, rate * dt);
    } else {
      along *= Math.exp(-COAST_DRAG * dt);
    }
    sideways *= Math.exp(-GRIP * dt);

    body.setLinvel(
      heading
        .clone()
        .multiplyScalar(along)
        .addScaledVector(side, sideways)
        .setY(v.y),
      true
    );
  }

  // steering: reversing flips it, like backing up a car
  const steerScale =
    THREE.MathUtils.clamp(Math.abs(along) / FULL_STEER_SPEED, MIN_STEER, 1) *
    (along < -0.5 ? -1 : 1) *
    (grounded ? 1 : AIR_STEER);
  const yawRate = input.steer * TURN_RATE * steerScale;

  // up × worldUp is the axis that levels the sled, scaled by sin(tilt)
  const tilt = UP.clone().applyQuaternion(q).cross(UP);
  const w = vec3(body.angvel());
  w.x += (tilt.x * UPRIGHT_STIFFNESS - w.x * UPRIGHT_DAMPING) * dt;
  w.z += (tilt.z * UPRIGHT_STIFFNESS - w.z * UPRIGHT_DAMPING) * dt;
  w.y = yawRate;
  body.setAngvel(w, true);

  return heading;
}

function CarCollision(props: JSX.IntrinsicElements["group"]) {
  const { nodes } = useGLTF("/carCollision.glb");
  return (
    <group {...props} dispose={null}>
      <primitive object={nodes.Convex_Hull} />
    </group>
  );
}

useGLTF.preload("/carCollision.glb");
