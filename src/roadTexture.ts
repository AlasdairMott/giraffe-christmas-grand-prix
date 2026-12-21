import * as THREE from "three";

// Asphalt with patches of slush, drawn once into a canvas. It tiles: the
// noise lattices wrap at the texture's edge.

const SIZE = 256; // pixels square

const ASPHALT = [92, 94, 100]; // sRGB, a little blue
const SLUSH = [206, 212, 222];
const BLOTCH = 14; // ± of the asphalt's light and dark patches
const GRAIN = 14; // ± per pixel
// slush where the low-frequency noise is above this, fading in over FADE
const SLUSH_FROM = 0.6;
const FADE = 0.08;
const GRIT = 0.012; // share of pixels that are pale specks of grit and salt

/** The road surface, for UVs in plan (see ROAD_TILE). */
export function makeRoadTexture() {
  const random = mulberry32(7);
  const blotches = fractalNoise(random, [4, 8, 16, 32]);
  const slush = fractalNoise(random, [3, 6, 12]);

  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext("2d")!;
  const image = ctx.createImageData(SIZE, SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE;
      const v = y / SIZE;
      const shade = (blotches(u, v) - 0.5) * 2 * BLOTCH;
      const grain = (random() - 0.5) * 2 * GRAIN;
      const wet = THREE.MathUtils.smoothstep(
        slush(u, v),
        SLUSH_FROM,
        SLUSH_FROM + FADE
      );
      const grit = random() < GRIT ? 60 : 0;
      for (let c = 0; c < 3; c++) {
        const asphalt = ASPHALT[c] + shade + grit;
        image.data[(y * SIZE + x) * 4 + c] =
          asphalt + (SLUSH[c] - asphalt) * wet * 0.85 + grain;
      }
      image.data[(y * SIZE + x) * 4 + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  // seen at a low angle, like the snow
  texture.anisotropy = 8;
  return texture;
}

// Metres of road one tile of the texture covers
export const ROAD_TILE = 8;

/**
 * Value noise summed over octaves, 0 to 1, tiling over u, v in 0..1: each
 * octave is a lattice of random values `cells` across that wraps at the
 * edge, smoothly interpolated (smoothstep) between lattice points. Each
 * octave has half the weight of the one before.
 */
function fractalNoise(random: () => number, octaves: number[]) {
  const layers = octaves.map((cells) => ({
    cells,
    values: Array.from({ length: cells * cells }, random),
  }));
  const total = layers.reduce((sum, _, i) => sum + 0.5 ** i, 0);
  return (u: number, v: number) => {
    let sum = 0;
    layers.forEach(({ cells, values }, i) => {
      const x = u * cells;
      const y = v * cells;
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const at = (i: number, j: number) =>
        values[(j % cells) * cells + (i % cells)];
      const sx = THREE.MathUtils.smoothstep(x - x0, 0, 1);
      const sy = THREE.MathUtils.smoothstep(y - y0, 0, 1);
      const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
      const bottom =
        at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
      sum += (top + (bottom - top) * sy) * 0.5 ** i;
    });
    return sum / total;
  };
}

// Mulberry32: a small seeded random number generator, so the road looks
// the same on every load.
function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
