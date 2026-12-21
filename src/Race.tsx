import { useFrame, useThree } from "@react-three/fiber";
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
  onGrid,
  OPPONENTS,
  Progress,
  RaceView,
  Result,
  setRace,
  startProgress,
} from "./raceState";
import {
  DriveInput,
  IDLE,
  placeAt,
  topSpeed,
} from "./driving";
import { pace } from "./engineClass";
import { Racer } from "./Racer";
import { findPads, Pad, padLine, setPads } from "./boostPads";
import { Bunting, Span } from "./Decorations";
import {
  around,
  clearItems,
  CRACKER_RADIUS,
  emptyKit,
  Kit,
  newKit,
  RaceSpot,
  ROCKET_BOOST,
  sleds,
} from "./items";
import { setSleighTrack } from "./sleigh";
import { dots, setMinimap } from "./minimap";
import { clearFireworks, launch } from "./fireworks";
import { makeFlyover, Move, placementOf } from "./flyover";
import { groundAt } from "./ground";
import { playCountdown, playFinish, playLap, setMusicRate } from "./sfx";

/** Drives the player's sled for it: on rails after the finish. */
export type Autopilot = (body: RapierRigidBody, dt: number) => DriveInput;

// Opponents' paint, one each, named by it in the results; the player's
// sled keeps the model's red.
const PAINT = [
  { color: "#2f6fdb", name: "Blue" },
  { color: "#1f8a4c", name: "Green" },
  { color: "#e3b512", name: "Yellow" },
  { color: "#7b3fc4", name: "Purple" },
  { color: "#f2f2f2", name: "White" },
  { color: "#262626", name: "Black" },
  { color: "#e8579c", name: "Pink" },
];

// Opponents steer by pure pursuit: aim at a point on the road ahead, further
// ahead the faster they go, and turn towards it. They go over the boost
// pads (see padLine).
const LOOK_AHEAD = 5; // metres...
const LOOK_AHEAD_TIME = 0.35; // ...plus this many seconds at the current speed
const STEER_GAIN = 2.5; // full lock when the target is ~23° off the nose
// They slow for bends: down to this through a right angle or tighter...
const CORNER_SPEED = 12; // m/s
// ...looking for bends this many seconds ahead at the current speed
const BRAKE_TIME = 1;
// Their top speeds, as shares of the player's without boost, come from the
// engine class (pace in engineClass.ts), by place on the grid. Boost comes
// from items and pads, for everyone.
// Opponents' items. A boost waits for a road this straight; a snowball for
// a sled nearly dead ahead, a candy cane for one anywhere in front, coal
// or a snowman for one close behind, a cracker for one close by. Held this long first,
// and used anyway after GIVE_UP.
const BOOST_BEND = 0.25; // rad, ~15°, of turn in the road ahead
const THINK_TIME = 0.5; // s
const GIVE_UP = 10; // s
// The player's sled after the finish, driving itself round
const CRUISE = 0.75; // share of top speed
// Warnings: moving backwards along the road this fast, or this far past its
// edge, for this long
const WRONG_WAY_SPEED = 3; // m/s
const OFF_TRACK = 6; // metres
const WARNING_DELAY = 1; // s
const WEAVE_RATE = 0.4; // rad/s: how slowly each drifts across its lane
// Put back on the road after RESCUE_TIME stuck or far off it.
const STUCK_SPEED = 2; // m/s
const LOST_DISTANCE = 8; // metres past the road's edge
const RESCUE_TIME = 2.5; // s
const GO_TIME = 1; // s that "Go" stays up
const BUNTING_OUT = 1.2; // metres past the road's edge
// The share of opponents that get a rocket start (see CarController)
const ROCKET_CHANCE = 0.3;
// The music on the last lap: a whole tone up, so 12% faster
const LAST_LAP_MUSIC = 2 ** (2 / 12);
// Fireworks when the player finishes: this many rockets, more for a win,
// one every FIREWORK_GAP seconds, launched FIREWORK_AHEAD metres in front
// of the camera and up to FIREWORK_SPREAD either side, so they're seen
// wherever the finish camera has swung round to. Far enough that the
// camera, moving at ~18 m/s, doesn't reach them before they fade.
const FIREWORKS = 5;
const WIN_FIREWORKS = 14;
const FIREWORK_GAP = [0.2, 0.6];
const FIREWORK_AHEAD = [55, 85];
const FIREWORK_SPREAD = 20;

type Opponent = {
  body: RefObject<RapierRigidBody>;
  color: string;
  name: string;
  rank: number; // place on the grid: 0 at the front, 1 at the back
  lane: number; // metres right of the centreline it keeps to
  weave: number; // metres it drifts either side of its lane
  seed: number; // where in the drift it starts
  progress?: Progress;
  finishedAt?: number; // race time, seconds
  trouble: number; // seconds stuck or lost so far
  kit: Kit;
  player: false;
  held: number; // seconds it's held its item
  race?: RaceSpot; // see Sled
};

type Clock = {
  phase: RaceView["phase"];
  intro: number; // seconds into the flyover
  countdown: number; // seconds left
  beeped: number; // the last number of the countdown beeped for
  time: number; // seconds since the start
  playerFinishedAt?: number;
  laps: number; // the most laps the player has finished, for the lap sound
  wrongWay: number; // seconds the player has been going the wrong way
  offTrack: number; // ...and far off the road
  fireworks: number; // rockets still to launch
  nextFirework: number; // seconds to the next
};

const startClock = (): Clock => ({
  phase: "waiting",
  intro: 0,
  countdown: COUNTDOWN,
  beeped: COUNTDOWN + 1,
  time: 0,
  laps: 0,
  wrongWay: 0,
  offTrack: 0,
  fireworks: 0,
  nextFirework: 0,
});

/**
 * Laps of a drawn loop against OPPONENTS computer-driven sleds. Flies the
 * camera from wherever it is over the grid the first time, holds everyone
 * on the grid through a countdown, tracks how far each racer has gone, and
 * publishes the player's lap and place for the HUD. Mounted for a race
 * only; Course is the road's furniture.
 */
export function Race({
  course,
  playerBody,
  playerProgress,
  paused,
  round,
  autopilot,
  flash,
}: {
  course: RaceCourse;
  playerBody: RefObject<RapierRigidBody>;
  // the player's progress, kept here; read for the player's reset
  playerProgress: MutableRefObject<Progress | undefined>;
  paused: boolean;
  round: number; // each change restarts the race
  autopilot: MutableRefObject<Autopilot | undefined>; // set here
  flash: MutableRefObject<number>; // set to 1 as the player finishes a lap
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
        ...PAINT[i % PAINT.length],
        rank: i / Math.max(1, OPPONENTS - 1),
        lane: (((i % 3) - 1) * edge) / 2,
        weave: edge / 3,
        seed: Math.random() * Math.PI * 2,
        trouble: 0,
        kit: newKit(),
        player: false as const,
        held: 0,
      })),
    [edge]
  );
  const clock = useRef<Clock>(startClock());
  // the player's sled, as drive() sees it once it's driving itself
  const pilot = useMemo<Opponent>(
    () => ({
      body: playerBody,
      color: "",
      name: "",
      rank: 0, // not used: it drives at CRUISE
      lane: 0,
      weave: 0,
      seed: 0,
      trouble: 0,
      kit: newKit(), // not used: the player's own is used
      player: false,
      held: 0,
    }),
    [playerBody]
  );
  const camera = useThree((state) => state.camera);
  // The flyover plays once, before the first countdown (each race from the
  // menu is a new Race), from where the camera is then; a restart goes
  // straight to the countdown.
  const flyover = useRef<Move>();
  const skip = useRef(false); // any key or click, to skip the flyover
  useEffect(() => {
    const press = (event: Event) => {
      // Escape pauses, and the flyover waits for it
      if (!(event instanceof KeyboardEvent && event.key === "Escape")) {
        skip.current = true;
      }
    };
    window.addEventListener("keydown", press);
    window.addEventListener("pointerdown", press);
    return () => {
      window.removeEventListener("keydown", press);
      window.removeEventListener("pointerdown", press);
    };
  }, []);
  // the results, kept while nobody's place or time changes (see RaceView)
  const results = useRef<{ key: string; rows: Result[] }>({ key: "", rows: [] });

  // (Re)start: everyone back to the grid. The player is sent there by the
  // same `round` change, through CarController's resets.
  useEffect(() => {
    clock.current = startClock();
    playerProgress.current = undefined;
    clearItems();
    clearFireworks();
    setMusicRate(1);
    opponents.forEach((o, i) => {
      o.progress = undefined;
      o.finishedAt = undefined;
      o.trouble = 0;
      emptyKit(o.kit);
      o.held = 0;
      if (o.body.current) placeAt(o.body.current, grid[i]);
    });
  }, [round, opponents, grid, playerProgress]);

  useEffect(
    () => () => {
      setRace(NO_RACE);
      clearFireworks();
      setMusicRate(1);
      clearItems();
      // out of a race, items come at middling odds
      sleds.forEach((sled) => (sled.race = undefined));
    },
    []
  );

  useEffect(() => {
    setSleighTrack(loop);
    return () => {
      setSleighTrack(undefined);
    };
  }, [loop]);

  // the map: the loop, and a dot for each sled, the player's drawn last (on top)
  useEffect(() => {
    setMinimap(
      loop.points.map(({ x, z }) => ({ x, z })),
      [
        ...opponents.map((o) => ({ x: 0, z: 0, color: o.color, player: false })),
        { x: 0, z: 0, color: PLAYER_COLOR, player: true },
      ]
    );
    return () => setMinimap([], []);
  }, [loop, opponents]);

  useFrame((_, delta) => {
    const body = playerBody.current;
    if (paused || !body) return;
    // physics steps at most 0.5s at once too
    const dt = Math.min(delta, 0.5);
    const c = clock.current;

    if (c.phase === "waiting") {
      c.phase = flyover.current ? "countdown" : "intro";
      flyover.current ??= makeFlyover(
        loop,
        width,
        grid[0],
        grid[grid.length - 1],
        camera
      );
      skip.current = false;
    }
    if (c.phase === "intro" && flyover.current) {
      const { time, place } = flyover.current;
      c.intro += dt;
      const done = skip.current || c.intro >= time;
      place(camera, done ? 1 : c.intro / time, placementOf(body));
      if (done) c.phase = "countdown";
    } else if (c.phase === "countdown") {
      c.countdown -= dt;
      // a beep as each number shows, and a higher one for Go
      const showing = Math.ceil(c.countdown);
      if (showing > 0 && showing < c.beeped) {
        c.beeped = showing;
        playCountdown(false);
      }
      if (c.countdown <= 0) {
        c.phase = "racing";
        c.time = 0;
        playCountdown(true);
        opponents.forEach((o) => {
          if (Math.random() < ROCKET_CHANCE) o.kit.boost = ROCKET_BOOST;
        });
      }
    } else {
      c.time += dt;
    }
    const racing = c.phase === "racing" || c.phase === "finished";
    const distance = LAPS * loop.length;

    const position = vec3(body.translation());
    playerProgress.current ??= startProgress(loop, position);
    const player = playerProgress.current;
    const lap = Math.floor(player.total / loop.length);
    advance(player, loop, position, far);
    const laps = Math.floor(player.total / loop.length);
    if (laps > lap) flash.current = 1;
    if (racing && c.playerFinishedAt === undefined && player.total >= distance) {
      c.playerFinishedAt = c.time;
      c.phase = "finished";
      playFinish();
      const won = opponents.every((o) => o.finishedAt === undefined);
      c.fireworks = won ? WIN_FIREWORKS : FIREWORKS;
    } else if (c.phase === "racing" && laps > c.laps) {
      // a lap done, the first time it's done (not again after reversing
      // back over the line)
      c.laps = laps;
      const last = laps === LAPS - 1;
      playLap(last);
      if (last) setMusicRate(LAST_LAP_MUSIC);
    }
    c.nextFirework -= dt;
    if (c.fireworks > 0 && c.nextFirework <= 0) {
      c.fireworks--;
      c.nextFirework = THREE.MathUtils.randFloat(FIREWORK_GAP[0], FIREWORK_GAP[1]);
      const forward = camera.getWorldDirection(new THREE.Vector3()).setY(0).normalize();
      const from = camera.position
        .clone()
        .addScaledVector(
          forward,
          THREE.MathUtils.randFloat(FIREWORK_AHEAD[0], FIREWORK_AHEAD[1])
        )
        .addScaledVector(
          new THREE.Vector3(-forward.z, 0, forward.x),
          THREE.MathUtils.randFloatSpread(2 * FIREWORK_SPREAD)
        );
      // from the ground, not a roof: the highest surface below the camera
      from.y = groundAt(from.x, from.z, camera.position.y).y;
      launch(from);
    }

    // going the wrong way round, or far off the road, for a while
    const velocity = vec3(body.linvel());
    const backwards = -velocity.dot(loop.at(player.s).direction);
    c.wrongWay = c.phase === "racing" && backwards > WRONG_WAY_SPEED ? c.wrongWay + dt : 0;
    c.offTrack =
      c.phase === "racing" && player.distance > width / 2 + OFF_TRACK
        ? c.offTrack + dt
        : 0;

    opponents.forEach((o, i) => {
      const b = o.body.current;
      if (!b) return;
      const p = vec3(b.translation());
      if (dots[i]) {
        dots[i].x = p.x;
        dots[i].z = p.z;
      }
      if (o.progress) advance(o.progress, loop, p, far);
      else o.progress = startProgress(loop, p);
      if (racing && o.finishedAt === undefined && o.progress.total >= distance) {
        o.finishedAt = c.time;
      }
    });
    const me = dots[opponents.length];
    if (me) {
      me.x = position.x;
      me.z = position.z;
    }

    // where each sled is in the race, for its items (see RaceSpot);
    // finishers by how far they've gone, like everyone else
    const totals = [player.total, ...opponents.map((o) => o.progress?.total ?? 0)];
    const leader = Math.max(...totals);
    const spot = (progress?: Progress): RaceSpot | undefined =>
      progress && {
        rank: totals.filter((t) => t > progress.total).length / (totals.length - 1),
        behind: leader - progress.total,
        s: progress.s,
      };
    opponents.forEach((o) => (o.race = spot(o.progress)));
    for (const sled of sleds) {
      if (sled.body === playerBody) sled.race = spot(player);
    }

    // place: finishers in the order they finished, then everyone else by
    // how far they've gone
    const mine = c.playerFinishedAt;
    const ahead = (o: Opponent) =>
      o.finishedAt !== undefined
        ? mine === undefined || o.finishedAt < mine
        : mine === undefined && (o.progress?.total ?? -Infinity) > player.total;

    // At the finish, everyone in the same order: finishers by time, then
    // the rest by how far they've gone
    if (c.phase === "finished") {
      const rows = [
        { name: "You", color: PLAYER_COLOR, player: true, time: mine, total: player.total },
        ...opponents.map((o) => ({
          name: o.name,
          color: o.color,
          player: false,
          time: o.finishedAt,
          total: o.progress?.total ?? -Infinity,
        })),
      ].sort(
        // unfinished minus unfinished is NaN, which falls through to total
        (a, b) => (a.time ?? Infinity) - (b.time ?? Infinity) || b.total - a.total
      );
      const key = rows.map((r) => `${r.name} ${r.time}`).join();
      if (key !== results.current.key) {
        results.current = { key, rows: rows.map(({ total: _, ...row }) => row) };
      }
    } else if (results.current.rows.length) {
      results.current = { key: "", rows: [] };
    }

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
      results: results.current.rows,
      warning:
        c.offTrack > WARNING_DELAY
          ? "off-track"
          : c.wrongWay > WARNING_DELAY
            ? "wrong-way"
            : "",
    });
  });

  // skill: its top speed on a straight, as a share of the player's
  const drive = (
    o: Opponent,
    body: RapierRigidBody,
    dt: number,
    skill: number
  ): DriveInput => {
    const c = clock.current;
    if (onGrid(c.phase) || !o.progress) return IDLE;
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
    // its lane, drifting across it, and over onto a boost pad ahead
    const right = THREE.MathUtils.clamp(
      padLine(
        loop,
        s + lookAhead,
        o.lane + o.weave * Math.sin(c.time * WEAVE_RATE + o.seed),
        lookAhead
      ),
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
    const top = topSpeed();
    const wanted = THREE.MathUtils.lerp(
      top * skill,
      CORNER_SPEED,
      Math.min(bend / (Math.PI / 2), 1)
    );
    return {
      throttle: wanted / top,
      steer,
      boost: false, // Racer boosts from the sled's items
      jump: false,
      drift: false,
      use: decide(o, position, nose.setY(0).normalize(), bend, dt),
    };
  };

  // whether an opponent uses its item now (see BOOST_BEND)
  const decide = (
    o: Opponent,
    position: THREE.Vector3,
    heading: THREE.Vector3,
    bend: number,
    dt: number
  ) => {
    if (!o.kit.item) {
      o.held = 0;
      return false;
    }
    o.held += dt;
    if (o.held < THINK_TIME) return false;
    const others = around(o, position, heading);
    const near = (range: number, bearing: (angle: number) => boolean) =>
      others.some((s) => s.distance < range && bearing(Math.abs(s.angle)));
    const giveUp = o.held > GIVE_UP;
    switch (o.kit.item) {
      case "boost":
        return bend < BOOST_BEND;
      case "snowball":
        return near(40, (a) => a < 0.12) || giveUp; // within ~7°
      case "candy-cane":
        return near(60, (a) => a < 1) || giveUp;
      case "coal":
      case "snowman":
        return near(15, (a) => a > 2.6) || giveUp; // within ~30° of behind
      case "cracker":
        return near(CRACKER_RADIUS - 1, () => true) || giveUp;
      case "sleigh":
        return true;
    }
  };

  // after the finish, the player's sled cruises round on its own
  useEffect(() => {
    autopilot.current = (body, dt) => {
      pilot.progress = playerProgress.current;
      return drive(pilot, body, dt, CRUISE);
    };
    return () => (autopilot.current = undefined);
  });

  return (
    <>
      {opponents.map((o, i) => (
        <Racer
          key={i}
          sled={o}
          start={grid[i]}
          paused={paused}
          color={o.color}
          input={(body, dt) => drive(o, body, dt, pace(o.rank))}
        />
      ))}
    </>
  );
}

/**
 * The road's furniture, raced on or not: the gate at the start line, the
 * boost pads, and bunting over them.
 */
export function Course({
  course,
  flash,
}: {
  course: RaceCourse;
  flash: MutableRefObject<number>; // see FinishGate
}) {
  const { loop, width } = course;
  const gate = useMemo(() => loop.placement(0), [loop]);
  const pads = useMemo(() => findPads(loop, width), [loop, width]);
  // bunting over the start line and each pad, on a pole BUNTING_OUT past
  // either edge of the road
  const bunting = useMemo(
    () =>
      [0, ...pads.map((pad) => pad.s)].map((s): Span => {
        const side = (right: number) => {
          const { position } = loop.placement(s, right);
          return position.setY(groundAt(position.x, position.z, position.y + 2).y);
        };
        const out = width / 2 + BUNTING_OUT;
        return { left: side(-out), right: side(out) };
      }),
    [loop, pads, width]
  );
  useEffect(() => {
    setPads(pads);
    return () => {
      setPads([]);
    };
  }, [pads]);

  return (
    <>
      <FinishGate placement={gate} width={width} flash={flash} />
      <BoostPads pads={pads} />
      <Bunting spans={bunting} />
    </>
  );
}

const PAD_LIFT = 0.04; // metres above the road
const PAD_SCROLL = 1.5; // chevrons a second

/** The boost pads: red with white chevrons running forwards along them. */
function BoostPads({ pads }: { pads: Pad[] }) {
  const texture = useMemo(chevrons, []);
  useEffect(() => () => texture.dispose(), [texture]);
  // texture v runs backwards along the pad (see chevrons), so this moves
  // them forwards
  useFrame((_, delta) => {
    texture.offset.y = (texture.offset.y + PAD_SCROLL * delta) % 1;
  });
  return (
    <>
      {pads.map(({ centre, direction, pitch, width, length }, i) => (
        <group
          key={i}
          position={[centre.x, centre.y + PAD_LIFT, centre.z]}
          // yaw along the road, then nose up by its pitch
          rotation={[-pitch, Math.atan2(direction.x, direction.z), 0, "YXZ"]}
        >
          <mesh rotation-x={-Math.PI / 2}>
            <planeGeometry args={[width, length]} />
            <meshBasicMaterial
              map={texture}
              polygonOffset
              polygonOffsetFactor={-2}
            />
          </mesh>
        </group>
      ))}
    </>
  );
}

// One white chevron on red, pointing down the canvas. Laid flat, the
// canvas's bottom faces forward. Two to a pad.
function chevrons() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#d42a2a";
  ctx.fillRect(0, 0, 64, 64);
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 12;
  ctx.beginPath();
  ctx.moveTo(6, 14);
  ctx.lineTo(32, 44);
  ctx.lineTo(58, 14);
  ctx.stroke();
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(1, 2);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

// the player's dot on the map: the sled model's own red
const PLAYER_COLOR = "#e0303a";

const wrapAngle = (a: number) =>
  a - 2 * Math.PI * Math.floor((a + Math.PI) / (2 * Math.PI));

const GATE_HEIGHT = 4; // metres
const GATE_SQUARE = 0.8; // metres, as on the line painted on the road
const FLASH_FADE = 3; // per second

/**
 * A see-through curtain standing across the road at the start line, which
 * the sleds drive through. No collider. flash: 1 when the player crosses
 * the line in a race, fading to 0 here; lights it up.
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
