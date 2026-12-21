import * as THREE from "three";
import type { GroundSurface } from "./ground";

// Sound effects, played with the Web Audio API on the same context as the
// music (three.js keeps one). All but the present are made here from
// oscillators and noise; the present is the bell recording. The music and
// the effects for the player alone play as they are; each sled's own
// sound is placed on it in the world (SledSound).
//
// The context starts suspended until the page has had a click or key press;
// the Start button is one. Sounds asked for before then are silent.

const VOLUME = 1; // all effects
// The bell recording peaks at -20dB and the music at 0dB, so the bell was
// lost under it. This brings its peak to about -4dB.
const BELL_GAIN = 6;
const BOOST_RUSH = 0.5; // the swell as a boost starts...
const BOOST_LEVEL = 0.22; // ...settling to this while it lasts
const BOOST_TOP_SPEED = 36; // m/s, where the wind's pitch stops rising
const MUSIC_LEVEL = 0.3; // about -10dB, under the effects
const MUSIC_GLIDE = 0.6; // seconds a change of the music's speed takes

let output: GainNode | undefined;
function context() {
  const ctx = THREE.AudioContext.getContext();
  if (ctx.state === "suspended") void ctx.resume();
  if (!output) {
    output = ctx.createGain();
    output.gain.value = VOLUME;
    output.connect(ctx.destination);
  }
  return ctx;
}

// two seconds of white noise, shared by every sound that needs it
let noise: AudioBuffer | undefined;
function noiseBuffer(ctx: AudioContext) {
  if (!noise) {
    noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  return noise;
}

// A gain that rises to `peak` in `attack` seconds, then falls away
// exponentially to silence over `decay` more.
function envelope(
  ctx: AudioContext,
  t: number,
  peak: number,
  attack: number,
  decay: number
) {
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(peak, t + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  return gain;
}

// One oscillator, its pitch sliding from `from` to `to` Hz, through an
// envelope.
function tone(
  ctx: AudioContext,
  t: number,
  type: OscillatorType,
  from: number,
  to: number,
  peak: number,
  attack: number,
  decay: number
) {
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(from, t);
  osc.frequency.exponentialRampToValueAtTime(to, t + attack + decay);
  osc.connect(envelope(ctx, t, peak, attack, decay)).connect(output!);
  osc.start(t);
  osc.stop(t + attack + decay + 0.05);
}

// A burst of noise through one filter, through an envelope.
function burst(
  ctx: AudioContext,
  t: number,
  filter: BiquadFilterType,
  frequency: number,
  peak: number,
  attack: number,
  decay: number
) {
  const source = ctx.createBufferSource();
  source.buffer = noiseBuffer(ctx);
  const shape = ctx.createBiquadFilter();
  shape.type = filter;
  shape.frequency.value = frequency;
  source.connect(shape).connect(envelope(ctx, t, peak, attack, decay)).connect(output!);
  source.start(t, Math.random());
  source.stop(t + attack + decay + 0.05);
}

// A struck bell: the note and its strongest overtone, 2.76 times as high
// (a bar's first partial), dying away.
function chime(ctx: AudioContext, t: number, frequency: number, peak: number) {
  tone(ctx, t, "sine", frequency, frequency, peak, 0.004, 0.7);
  tone(ctx, t, "sine", frequency * 2.76, frequency * 2.76, peak * 0.3, 0.004, 0.25);
}

/** Crossing the line: two notes up, three for the last lap. */
export function playLap(lastLap: boolean) {
  const ctx = context();
  const t = ctx.currentTime;
  const notes = lastLap ? [880, 1109, 1319] : [659, 880]; // A C# E; E A
  notes.forEach((f, i) => chime(ctx, t + i * 0.12, f, 0.35));
}

/** The finish: a rising arpeggio, the top note held. */
export function playFinish() {
  const ctx = context();
  const t = ctx.currentTime;
  [523, 659, 784, 1047].forEach((f, i) => {
    const last = i === 3;
    tone(ctx, t + i * 0.13, "triangle", f, f, 0.35, 0.01, last ? 1.2 : 0.25);
    chime(ctx, t + i * 0.13, f, 0.15);
  });
}

/**
 * Hitting something, `strength` 0 to 1. A wall or tree is a low thump and
 * a thud of snow; another sled is a higher, hollow knock.
 */
export function playHit(strength: number, kind: "wall" | "sled") {
  const ctx = context();
  const t = ctx.currentTime;
  const peak = 0.15 + 0.6 * strength;
  if (kind === "wall") {
    tone(ctx, t, "sine", 130, 45, peak, 0.004, 0.18);
    burst(ctx, t, "lowpass", 700, peak * 0.7, 0.002, 0.12);
  } else {
    tone(ctx, t, "sine", 320, 190, peak * 0.8, 0.002, 0.12);
    burst(ctx, t, "bandpass", 1800, peak * 0.5, 0.001, 0.05);
  }
}

/** A drift's boost ready to let go: two quick notes, up. */
export function playDriftReady() {
  const ctx = context();
  const t = ctx.currentTime;
  tone(ctx, t, "sine", 1320, 1320, 0.15, 0.003, 0.08);
  tone(ctx, t + 0.07, "sine", 1760, 1760, 0.15, 0.003, 0.14);
}

/**
 * Sleigh bells for `seconds`: a shake every ~0.12s, each a few short high
 * sine notes at unrelated pitches (bells' overtones aren't harmonic) over a
 * tick of high noise.
 */
export function playSleighBells(level: number, seconds: number) {
  if (level < 0.03) return;
  const ctx = context();
  const t0 = ctx.currentTime;
  for (let t = 0; t < seconds; t += 0.12 + Math.random() * 0.03) {
    const fade = Math.min(1, (seconds - t) / 0.5); // dying away at the end
    for (let k = 0; k < 3; k++) {
      const f = 2600 + Math.random() * 2800;
      tone(ctx, t0 + t + k * 0.012, "sine", f, f, 0.06 * level * fade, 0.002, 0.09);
    }
    burst(ctx, t0 + t, "highpass", 6000, 0.05 * level * fade, 0.001, 0.04);
  }
}

/** A stalled start: the engine coughing three times. */
export function playStall() {
  const ctx = context();
  const t = ctx.currentTime;
  for (let i = 0; i < 3; i++) {
    tone(ctx, t + i * 0.14, "sawtooth", 90, 55, 0.25, 0.005, 0.1);
    burst(ctx, t + i * 0.14, "lowpass", 400, 0.2, 0.003, 0.08);
  }
}

/**
 * A firework: a whistle rising for the `rise` seconds it climbs, then a
 * boom under a crack, and a crackle as the sparks spread. The same
 * loudness wherever it is: they're meant to be heard over the race.
 */
export function playFirework(rise: number) {
  const ctx = context();
  const t = ctx.currentTime;
  tone(ctx, t, "sine", 900, 2200, 0.05, rise * 0.9, rise * 0.1);
  const bang = t + rise;
  burst(ctx, bang, "lowpass", 500, 0.5, 0.004, 0.6);
  burst(ctx, bang, "highpass", 2500, 0.25, 0.002, 0.15);
  for (let i = 0; i < 8; i++) {
    burst(ctx, bang + 0.25 + Math.random() * 0.8, "highpass", 4000, 0.08, 0.001, 0.03);
  }
}

/** The item box's roulette: a click per icon, each a little lower as it slows. */
export function playRouletteTick(step: number) {
  const ctx = context();
  const t = ctx.currentTime;
  const f = 1400 * 0.96 ** step;
  tone(ctx, t, "square", f, f, 0.05, 0.002, 0.03);
}

/** The roulette stopping on an item: two chimes up a fifth. */
export function playRouletteStop() {
  const ctx = context();
  const t = ctx.currentTime;
  chime(ctx, t, 1047, 0.3); // C6
  chime(ctx, t + 0.08, 1568, 0.3); // G6
}

/** Using an item with none: a dull click, falling. */
export function playEmpty() {
  const ctx = context();
  const t = ctx.currentTime;
  tone(ctx, t, "square", 180, 90, 0.12, 0.003, 0.09);
}

// Items. Each takes a level, 0 to 1, from levelAt: how loud it is where it
// happens, heard from the camera.

/**
 * How loud something at p is, heard from the camera: 1 within SOUND_NEAR,
 * then falling with distance as the sleds' own sounds do.
 */
export function levelAt(p: { x: number; y: number; z: number }) {
  const ear = listener.getWorldPosition(new THREE.Vector3());
  const distance = ear.distanceTo(new THREE.Vector3(p.x, p.y, p.z));
  return Math.min(1, SOUND_NEAR / Math.max(distance, 1e-3));
}

/** A throw: a quick whoosh (band-passed noise) and a rising pluck. */
export function playThrow(level: number) {
  if (level < 0.03) return;
  const ctx = context();
  const t = ctx.currentTime;
  burst(ctx, t, "bandpass", 1400, 0.35 * level, 0.02, 0.14);
  tone(ctx, t, "triangle", 330, 660, 0.2 * level, 0.005, 0.1);
}

/** Coal dropped: a low thud. */
export function playDrop(level: number) {
  if (level < 0.03) return;
  const ctx = context();
  const t = ctx.currentTime;
  tone(ctx, t, "sine", 140, 55, 0.5 * level, 0.004, 0.16);
  burst(ctx, t, "lowpass", 500, 0.25 * level, 0.002, 0.08);
}

/** A cracker: a sharp crack over a low boom. */
export function playCracker(level: number) {
  if (level < 0.03) return;
  const ctx = context();
  const t = ctx.currentTime;
  burst(ctx, t, "highpass", 1500, 0.8 * level, 0.002, 0.22);
  tone(ctx, t, "square", 220, 50, 0.3 * level, 0.002, 0.18);
  burst(ctx, t, "lowpass", 300, 0.6 * level, 0.005, 0.45);
}

/** A snowman bursting: a deep, soft whump, and snow scattering after it. */
export function playSnowmanBurst(level: number) {
  if (level < 0.03) return;
  const ctx = context();
  const t = ctx.currentTime;
  tone(ctx, t, "sine", 110, 38, 0.7 * level, 0.004, 0.32);
  burst(ctx, t, "lowpass", 600, 0.7 * level, 0.006, 0.35);
  burst(ctx, t + 0.04, "bandpass", 2500, 0.25 * level, 0.02, 0.5);
}

/** Spun out: a falling, wobbling whistle and a scrape of snow. */
export function playSpin(level: number) {
  if (level < 0.03) return;
  const ctx = context();
  const t = ctx.currentTime;
  for (let i = 0; i < 3; i++) {
    const f = 700 - i * 160;
    tone(ctx, t + i * 0.16, "triangle", f, f * 0.7, 0.25 * level, 0.01, 0.16);
  }
  burst(ctx, t, "lowpass", 900, 0.3 * level, 0.02, 0.6);
}

/** A hop: a quick rising tone over a puff of snow (low-passed noise). */
export function playJump() {
  const ctx = context();
  const t = ctx.currentTime;

  const tone = ctx.createOscillator();
  tone.type = "triangle";
  tone.frequency.setValueAtTime(220, t);
  tone.frequency.exponentialRampToValueAtTime(660, t + 0.12);
  tone.connect(envelope(ctx, t, 0.5, 0.005, 0.22)).connect(output!);
  tone.start(t);
  tone.stop(t + 0.25);

  const puff = ctx.createBufferSource();
  puff.buffer = noiseBuffer(ctx);
  const lowpass = ctx.createBiquadFilter();
  lowpass.type = "lowpass";
  lowpass.frequency.value = 1200;
  puff
    .connect(lowpass)
    .connect(envelope(ctx, t, 0.3, 0.003, 0.12))
    .connect(output!);
  puff.start(t, Math.random());
  puff.stop(t + 0.15);
}

// The present: the bell, loaded and decoded once.
let bell: AudioBuffer | undefined;
fetch("/bell.mp3")
  .then((response) => response.arrayBuffer())
  .then((data) => THREE.AudioContext.getContext().decodeAudioData(data))
  .then((buffer) => (bell = buffer))
  .catch(() => {}); // no bell: pickups are silent, nothing else breaks

let lastBell: { source: AudioBufferSourceNode; gain: GainNode } | undefined;

export function playPresent() {
  const ctx = context();
  if (!bell) return;
  const t = ctx.currentTime;
  // the bell rings for 4s; cut the last one short so a run of pickups
  // doesn't pile up into a wash
  if (lastBell) {
    lastBell.gain.gain.setTargetAtTime(0, t, 0.03);
    lastBell.source.stop(t + 0.2);
  }
  const source = ctx.createBufferSource();
  source.buffer = bell;
  const gain = ctx.createGain();
  gain.gain.value = BELL_GAIN;
  source.connect(gain).connect(output!);
  source.start(t);
  lastBell = { source, gain };
}

// The boost: rushing wind (noise through a band-pass filter whose pitch
// rises with speed) over a low rumble (a sawtooth through a low-pass), held
// for as long as the boost lasts.
let boost:
  | {
      sources: AudioScheduledSourceNode[];
      wind: BiquadFilterNode;
      gain: GainNode;
    }
  | undefined;

/** Call every frame: on while boosting, at the sled's speed in m/s. */
export function setBoostSound(on: boolean, speed = 0) {
  if (!on && !boost) return;
  const ctx = context();
  const t = ctx.currentTime;

  if (on && !boost) {
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(BOOST_RUSH, t + 0.05);
    gain.gain.exponentialRampToValueAtTime(BOOST_LEVEL, t + 0.4);
    gain.connect(output!);

    const noiseSource = ctx.createBufferSource();
    noiseSource.buffer = noiseBuffer(ctx);
    noiseSource.loop = true;
    const wind = ctx.createBiquadFilter();
    wind.type = "bandpass";
    wind.Q.value = 1.2;
    wind.frequency.value = 500;
    noiseSource.connect(wind).connect(gain);

    const rumble = ctx.createOscillator();
    rumble.type = "sawtooth";
    rumble.frequency.value = 55;
    const lowpass = ctx.createBiquadFilter();
    lowpass.type = "lowpass";
    lowpass.frequency.value = 300;
    const rumbleGain = ctx.createGain();
    rumbleGain.gain.value = 0.5;
    rumble.connect(lowpass).connect(rumbleGain).connect(gain);

    noiseSource.start(t, Math.random());
    rumble.start(t);
    boost = { sources: [noiseSource, rumble], wind, gain };

    // ignition: a thump and a hiss as it catches
    tone(ctx, t, "sine", 110, 40, 0.6, 0.005, 0.3);
    burst(ctx, t, "highpass", 3000, 0.25, 0.01, 0.35);
  }

  if (boost && on) {
    const share = Math.min(speed / BOOST_TOP_SPEED, 1);
    boost.wind.frequency.setTargetAtTime(500 + 1500 * share, t, 0.1);
  }

  if (boost && !on) {
    const { sources, gain } = boost;
    gain.gain.cancelScheduledValues(t);
    gain.gain.setValueAtTime(Math.max(gain.gain.value, 0.0001), t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
    sources.forEach((source) => source.stop(t + 0.3));
    boost = undefined;
  }
}

let music: AudioBufferSourceNode | undefined;
let musicRate = 1;

/** Loops the music until the returned function is called. */
export function playMusic(buffer: AudioBuffer) {
  const ctx = context();
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  source.playbackRate.value = musicRate;
  const gain = ctx.createGain();
  gain.gain.value = MUSIC_LEVEL;
  source.connect(gain).connect(ctx.destination);
  source.start();
  music = source;
  return () => {
    const t = ctx.currentTime;
    gain.gain.setTargetAtTime(0, t, 0.1);
    source.stop(t + 0.5);
    if (music === source) music = undefined;
  };
}

/**
 * The music's speed, 1 as recorded. Its pitch goes up with it, as a tape
 * played faster. Glides there over MUSIC_GLIDE seconds.
 */
export function setMusicRate(rate: number) {
  if (rate === musicRate) return;
  musicRate = rate;
  if (!music) return;
  const t = context().currentTime;
  const speed = music.playbackRate;
  speed.cancelScheduledValues(t);
  speed.setValueAtTime(speed.value, t);
  speed.linearRampToValueAtTime(rate, t + MUSIC_GLIDE);
}

/** The countdown: a short low beep for 3, 2 and 1, a long high one for Go. */
export function playCountdown(go: boolean) {
  const ctx = context();
  const t = ctx.currentTime;
  const f = go ? 1047 : 523; // C6, C5
  tone(ctx, t, "square", f, f, 0.12, 0.005, go ? 0.7 : 0.2);
}

/**
 * Hears the sleds' sounds from the camera; CarController puts it on its
 * camera. Made with the context, which stays silent until the Start button.
 */
export const listener = new THREE.AudioListener();
// metres: a sound in the world is at full volume this close, then halves
// with each doubling of the distance past it (the inverse distance model)
export const SOUND_NEAR = 5;

// Runners: the band of noise they make on each surface, Hz at top speed.
// A scrape on the road, a lower crunch through snow, a wash through water.
const RUNNER_PITCH: Record<GroundSurface, number> = {
  road: 2400,
  ramp: 2400,
  building: 2400,
  terrain: 900,
  floor: 900,
  water: 450,
};
const RUNNER_LEVEL = 0.4; // at top speed
const ENGINE_LEVEL = 0.2; // at full throttle
const ENGINE_IDLE = 0.35; // share of ENGINE_LEVEL with no throttle
const SLED_TOP_SPEED = 24; // m/s; the same as MAX_SPEED in driving.ts
const SCRAPE_LEVEL = 0.3; // drifting at top speed
const SCRAPE_PITCH = 2600; // Hz

export type SledState = {
  speed: number; // m/s on the ground plane
  throttle: number; // -1 to 1
  surface: GroundSurface;
  grounded: boolean;
  drifting: boolean;
};

/**
 * One sled's sound: runners on the ground (looping noise through a
 * band-pass, louder and higher the faster it goes, its band set by what
 * it's on) over an engine (a sawtooth through a low-pass, its pitch rising
 * with speed, opening up with throttle). The runners go quiet in the air.
 * Drifting, they scrape too: the same noise through a narrow band, higher.
 * Connect `output` to where it should play from.
 */
export class SledSound {
  readonly output: GainNode;
  private runners: BiquadFilterNode;
  private runnersGain: GainNode;
  private scrapeGain: GainNode;
  private engine: OscillatorNode;
  private engineFilter: BiquadFilterNode;
  private engineGain: GainNode;
  private noise: AudioBufferSourceNode;

  constructor() {
    const ctx = context();
    this.output = ctx.createGain();

    this.noise = ctx.createBufferSource();
    this.noise.buffer = noiseBuffer(ctx);
    this.noise.loop = true;
    this.runners = ctx.createBiquadFilter();
    this.runners.type = "bandpass";
    this.runners.Q.value = 0.8;
    this.runnersGain = ctx.createGain();
    this.runnersGain.gain.value = 0;
    this.noise.connect(this.runners).connect(this.runnersGain).connect(this.output);
    const scrape = ctx.createBiquadFilter();
    scrape.type = "bandpass";
    scrape.frequency.value = SCRAPE_PITCH;
    scrape.Q.value = 4;
    this.scrapeGain = ctx.createGain();
    this.scrapeGain.gain.value = 0;
    this.noise.connect(scrape).connect(this.scrapeGain).connect(this.output);

    this.engine = ctx.createOscillator();
    this.engine.type = "sawtooth";
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = "lowpass";
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engine.connect(this.engineFilter).connect(this.engineGain).connect(this.output);

    // each starts at a different point in the noise, so sleds don't phase
    this.noise.start(ctx.currentTime, Math.random() * 2);
    this.engine.start();
  }

  /** Call every frame. */
  update({ speed, throttle, surface, grounded, drifting }: SledState) {
    const ctx = context();
    const t = ctx.currentTime;
    const share = Math.min(speed / SLED_TOP_SPEED, 1.5);
    const glide = 0.04; // s, so changes don't click
    this.runnersGain.gain.setTargetAtTime(
      grounded ? RUNNER_LEVEL * share : 0,
      t,
      glide
    );
    this.runners.frequency.setTargetAtTime(
      RUNNER_PITCH[surface] * (0.5 + 0.5 * share),
      t,
      glide
    );
    this.scrapeGain.gain.setTargetAtTime(
      grounded && drifting ? SCRAPE_LEVEL * Math.min(share, 1) : 0,
      t,
      glide
    );
    const push = Math.max(0, throttle);
    this.engine.frequency.setTargetAtTime(40 + 2.5 * speed, t, glide);
    this.engineFilter.frequency.setTargetAtTime(200 + 600 * push, t, glide);
    this.engineGain.gain.setTargetAtTime(
      ENGINE_LEVEL * (ENGINE_IDLE + (1 - ENGINE_IDLE) * push),
      t,
      glide
    );
  }

  /** Silent while paused. */
  setMuted(muted: boolean) {
    this.output.gain.setTargetAtTime(muted ? 0 : 1, context().currentTime, 0.05);
  }

  stop() {
    this.noise.stop();
    this.engine.stop();
    this.output.disconnect();
  }
}
