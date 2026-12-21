import * as THREE from "three";

// Sound effects, played with the Web Audio API on the same context as the
// music (three.js keeps one). All but the present are made here from
// oscillators and noise; the present is the bell recording.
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

/** Shift with an empty meter: a dull click, falling. */
export function playBoostEmpty() {
  const ctx = context();
  const t = ctx.currentTime;
  tone(ctx, t, "square", 180, 90, 0.12, 0.003, 0.09);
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
