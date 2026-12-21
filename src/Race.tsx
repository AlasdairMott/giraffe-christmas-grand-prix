import { useFrame } from "@react-three/fiber";
import { quat, RapierRigidBody, vec3 } from "@react-three/rapier";
import {
  createRef,
  MutableRefObject,
  RefObject,
  useEffect,
  useMemo,
  useRef,
} from "react";
import * as THREE from "three";
import type { Placement, RaceCourse } from "./layout";
import {
  advance,
  COUNTDOWN,
  LAPS,
  NO_RACE,
  onCourse,
  OPPONENTS,
  Progress,
  RaceView,
  setRace,
  startProgress,
} from "./raceState";
import {
  BOOST_SPEED,
  DriveInput,
  IDLE,
  MAX_SPEED,
  placeAt,
} from "./driving";
import { Racer } from "./Racer";

// Opponents' paint, one each; the player's sled keeps the model's red.
const COLORS = [
  "#2f6fdb",
  "#1f8a4c",
  "#e3b512",
  "#7b3fc4",
  "#f2f2f2",
  "#262626",
  "#e8579c",
];

// Opponents steer by pure pursuit: aim at a point on the road ahead, further
// ahead the faster they go, and turn towards it.
const LOOK_AHEAD = 5; // metres...
const LOOK_AHEAD_TIME = 0.35; // ...plus this many seconds at the current speed
const STEER_GAIN = 2.5; // full lock when the target is ~23° off the nose
// They slow for bends: down to this through a right angle or tighter...
const CORNER_SPEED = 12; // m/s
// ...looking for bends this many seconds ahead at the current speed
const BRAKE_TIME = 1;
// Top speeds as a share of the player's top speed without boost, from the
// front of the grid to the back. The player's boost comes from presents, so
// collecting them is how to beat the front of the field.
const FASTEST = 1.15;
const SLOWEST = 0.9;
const WEAVE_RATE = 0.4; // rad/s: how slowly each drifts across its lane
// Put back on the road after RESCUE_TIME stuck or far off it.
const STUCK_SPEED = 2; // m/s
const LOST_DISTANCE = 8; // metres past the road's edge
const RESCUE_TIME = 2.5; // s
const GO_TIME = 1; // s that "Go" stays up

type Opponent = {
  body: RefObject<RapierRigidBody>;
  color: string;
  skill: number; // share of MAX_SPEED on a straight
  lane: number; // metres right of the centreline it keeps to
  weave: number; // metres it drifts either side of its lane
  seed: number; // where in the drift it starts
  progress?: Progress;
  finishedAt?: number; // race time, seconds
  trouble: number; // seconds stuck or lost so far
};

type Clock = {
  phase: RaceView["phase"];
  countdown: number; // seconds left
  time: number; // seconds since the start
  playerFinishedAt?: number;
};

/**
 * Laps of a drawn loop against OPPONENTS computer-driven sleds. Holds
 * everyone on the grid through a countdown, tracks how far each racer has
 * gone, and publishes the player's lap and place for the HUD.
 */
export function Race({
  course,
  playerBody,
  playerProgress,
  started,
  paused,
  round,
}: {
  course: RaceCourse;
  playerBody: RefObject<RapierRigidBody>;
  // the player's progress, kept here; read for the player's reset
  playerProgress: MutableRefObject<Progress | undefined>;
  started: boolean; // the countdown waits for the splash to go
  paused: boolean;
  round: number; // each change restarts the race
}) {
  const { loop, grid, width } = course;
  // how far right or left of the centreline a sled stays fully on the road
  const edge = Math.max(0, width / 2 - 1);
  // further than this from its stretch of road, a racer is searched for
  // along the whole loop (see Loop.nearest)
  const far = width / 2 + 10;

  const opponents = useMemo<Opponent[]>(
    () =>
      Array.from({ length: OPPONENTS }, (_, i) => ({
        body: createRef<RapierRigidBody>(),
        color: COLORS[i % COLORS.length],
        skill: FASTEST - ((FASTEST - SLOWEST) * i) / Math.max(1, OPPONENTS - 1),
        lane: (((i % 3) - 1) * edge) / 2,
        weave: edge / 3,
        seed: Math.random() * Math.PI * 2,
        trouble: 0,
      })),
    [edge]
  );
  const clock = useRef<Clock>({
    phase: "waiting",
    countdown: COUNTDOWN,
    time: 0,
  });
  // 1 when the player crosses the line, fading to 0; lights up the gate
  const flash = useRef(0);
  const gate = useMemo(() => loop.placement(0), [loop]);

  // (Re)start: everyone back to the grid. The player is sent there by the
  // same `round` change, through CarController's resets.
  useEffect(() => {
    clock.current = { phase: "waiting", countdown: COUNTDOWN, time: 0 };
    playerProgress.current = undefined;
    opponents.forEach((o, i) => {
      o.progress = undefined;
      o.finishedAt = undefined;
      o.trouble = 0;
      if (o.body.current) placeAt(o.body.current, grid[i]);
    });
  }, [round, opponents, grid, playerProgress]);

  useEffect(() => () => setRace(NO_RACE), []);

  useFrame((_, delta) => {
    const body = playerBody.current;
    if (paused || !body) return;
    // physics steps at most 0.5s at once too
    const dt = Math.min(delta, 0.5);
    const c = clock.current;

    if (c.phase === "waiting" && started) {
      c.phase = "countdown";
    }
    if (c.phase === "countdown") {
      c.countdown -= dt;
      if (c.countdown <= 0) {
        c.phase = "racing";
        c.time = 0;
      }
    } else if (c.phase !== "waiting") {
      c.time += dt;
    }
    const racing = c.phase === "racing" || c.phase === "finished";
    const distance = LAPS * loop.length;

    const position = vec3(body.translation());
    playerProgress.current ??= startProgress(loop, position);
    const player = playerProgress.current;
    const lap = Math.floor(player.total / loop.length);
    advance(player, loop, position, far);
    if (Math.floor(player.total / loop.length) > lap) {
      flash.current = 1;
    }
    if (racing && c.playerFinishedAt === undefined && player.total >= distance) {
      c.playerFinishedAt = c.time;
      c.phase = "finished";
    }

    for (const o of opponents) {
      const b = o.body.current;
      if (!b) continue;
      const p = vec3(b.translation());
      if (o.progress) advance(o.progress, loop, p, far);
      else o.progress = startProgress(loop, p);
      if (racing && o.finishedAt === undefined && o.progress.total >= distance) {
        o.finishedAt = c.time;
      }
    }

    // place: finishers in the order they finished, then everyone else by
    // how far they've gone
    const mine = c.playerFinishedAt;
    const ahead = (o: Opponent) =>
      o.finishedAt !== undefined
        ? mine === undefined || o.finishedAt < mine
        : mine === undefined && (o.progress?.total ?? -Infinity) > player.total;

    setRace({
      on: true,
      phase: c.phase,
      countdown: Math.ceil(c.countdown),
      go: c.phase === "racing" && c.time < GO_TIME,
      lap: THREE.MathUtils.clamp(
        Math.floor(player.total / loop.length) + 1,
        1,
        LAPS
      ),
      place: 1 + opponents.filter(ahead).length,
      racers: OPPONENTS + 1,
      time: mine ?? 0,
    });
  });

  const drive = (o: Opponent, body: RapierRigidBody, dt: number): DriveInput => {
    const c = clock.current;
    if (c.phase === "waiting" || c.phase === "countdown" || !o.progress) {
      return IDLE;
    }
    const position = vec3(body.translation());
    const velocity = vec3(body.linvel());
    const speed = Math.hypot(velocity.x, velocity.z);
    const { s } = o.progress;

    // stuck against something, or far off the road: back on the road where
    // it left it
    const lost = o.progress.distance > width / 2 + LOST_DISTANCE;
    o.trouble = speed < STUCK_SPEED || lost ? o.trouble + dt : 0;
    if (o.trouble > RESCUE_TIME) {
      o.trouble = 0;
      placeAt(body, onCourse(loop, s, o.lane));
      return IDLE;
    }

    const lookAhead = LOOK_AHEAD + speed * LOOK_AHEAD_TIME;
    const right = THREE.MathUtils.clamp(
      o.lane + o.weave * Math.sin(c.time * WEAVE_RATE + o.seed),
      -edge,
      edge
    );
    const target = loop.placement(s + lookAhead, right).position;
    const nose = new THREE.Vector3(0, 0, 1).applyQuaternion(
      quat(body.rotation())
    );
    const off = wrapAngle(
      Math.atan2(target.x - position.x, target.z - position.z) -
        Math.atan2(nose.x, nose.z)
    );
    // steer +1 is left, which turns towards larger yaw
    const steer = THREE.MathUtils.clamp(off * STEER_GAIN, -1, 1);

    // the sharpest the road turns, from here to as far as it can brake in
    const here = loop.at(s).direction;
    let bend = 0;
    for (let d = 4; d <= lookAhead + speed * BRAKE_TIME; d += 4) {
      bend = Math.max(bend, here.angleTo(loop.at(s + d).direction));
    }
    const wanted = THREE.MathUtils.lerp(
      MAX_SPEED * o.skill,
      CORNER_SPEED,
      Math.min(bend / (Math.PI / 2), 1)
    );
    const boost = wanted > MAX_SPEED;
    return {
      throttle: wanted / (boost ? BOOST_SPEED : MAX_SPEED),
      steer,
      boost,
      jump: false,
    };
  };

  return (
    <>
      {opponents.map((o, i) => (
        <Racer
          key={i}
          bodyRef={o.body}
          start={grid[i]}
          paused={paused}
          color={o.color}
          input={(body, dt) => drive(o, body, dt)}
        />
      ))}
      <FinishGate placement={gate} width={width} flash={flash} />
    </>
  );
}

const wrapAngle = (a: number) =>
  a - 2 * Math.PI * Math.floor((a + Math.PI) / (2 * Math.PI));

const GATE_HEIGHT = 4; // metres
const GATE_SQUARE = 0.8; // metres, as on the line painted on the road
const FLASH_FADE = 3; // per second

/**
 * A see-through curtain standing across the road at the start line, which
 * the sleds drive through. No collider.
 */
function FinishGate({
  placement,
  width,
  flash,
}: {
  placement: Placement;
  width: number;
  flash: MutableRefObject<number>;
}) {
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          time: { value: 0 },
          flash: { value: 0 },
          cells: {
            value: new THREE.Vector2(
              Math.max(2, Math.round(width / GATE_SQUARE)),
              GATE_HEIGHT / GATE_SQUARE
            ),
          },
        },
        vertexShader: GATE_VERTEX,
        fragmentShader: GATE_FRAGMENT,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    [width]
  );
  useEffect(() => () => material.dispose(), [material]);

  useFrame((_, delta) => {
    flash.current *= Math.exp(-FLASH_FADE * delta);
    material.uniforms.time.value += delta;
    material.uniforms.flash.value = flash.current;
  });

  const { x, y, z } = placement.position;
  return (
    <mesh
      position={[x, y + GATE_HEIGHT / 2, z]}
      rotation-y={placement.yaw}
      material={material}
    >
      <planeGeometry args={[width, GATE_HEIGHT]} />
    </mesh>
  );
}

const GATE_VERTEX = /* glsl */ `
varying vec2 vUv;
varying float vDepth;
void main() {
  vUv = uv;
  vec4 view = modelViewMatrix * vec4(position, 1.0);
  vDepth = -view.z;
  gl_Position = projectionMatrix * view;
}`;

// Chequers drifting slowly upwards, most solid at the road and clear by the
// top, with a white strip down each side for posts. flash (1 to 0) whitens
// the curtain for a moment as the player crosses. It fades out within a few
// metres of the camera, so driving through doesn't grey out the screen.
const GATE_FRAGMENT = /* glsl */ `
uniform float time;
uniform float flash;
uniform vec2 cells;
varying vec2 vUv;
varying float vDepth;
void main() {
  vec2 cell = floor(vec2(vUv.x * cells.x, vUv.y * cells.y - time * 0.5));
  float light = mod(cell.x + cell.y, 2.0);
  float post = smoothstep(0.03, 0.0, min(vUv.x, 1.0 - vUv.x));
  vec3 colour = mix(vec3(0.01), vec3(1.0), max(light, post));
  colour = mix(colour, vec3(1.0), 0.7 * flash);
  float fade = pow(1.0 - vUv.y, 1.5);
  float alpha = (0.3 + 0.4 * flash) * fade + 0.6 * post;
  alpha *= smoothstep(2.0, 8.0, vDepth);
  gl_FragColor = vec4(colour, min(alpha, 1.0));
  #include <colorspace_fragment>
}`;
