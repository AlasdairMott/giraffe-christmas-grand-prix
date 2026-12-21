import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { Filter, SKY, useGraphics } from "./graphics";

// Post-processing. The scene renders into a target the size of the canvas,
// then one pass over the screen tone maps it, fogs it, puts the sky behind
// it, darkens the corners, and maps each pixel onto a small palette with
// ordered dithering. With a palette on, App has the canvas draw 240 or 480
// rows and the browser scales them up without smoothing, so this pass runs
// once per big pixel.

const VIGNETTE = 0.45; // how much darker the corners get, 0 to 1

// Picked by hand from colours sampled in frames of a race. Median cut over
// the same frames (ffmpeg palettegen) spent most of 16 colours on snow and
// walls, and had no red for the player's sled and no green for the trees.
const PALETTES: Record<Exclude<Filter, "off">, string[]> = {
  "16": [
    "#080603", // black: giraffes, deep shadow
    "#211c16", // dark brown: walls in shade
    "#293347", // road
    "#4b4b47", // grey: walls, shadows on snow
    "#7d8590", // blue grey: snow in deep shade
    "#b0b7bc", // light grey: snow in shade
    "#e0eaf4", // snow
    SKY, // exactly, so the sky stays one flat colour
    "#7c0005", // dark red: the player's sled in shade
    "#ad494a", // red: the player's sled
    "#ed7991", // light red: the player's sled in sun, the pink sled
    "#513b17", // dark ochre: walls
    "#8a7a50", // ochre: walls, lit windows
    "#d9b23a", // gold: runners, the yellow sled, presents
    "#144336", // pine: trees
    "#3f62b8", // blue: the blue and purple sleds
  ],
  "32": [
    "#080603", // black: giraffes, deep shadow
    "#211c16", // dark brown: walls in shade
    "#3c3d3f", // dark grey
    "#293347", // road
    "#4b4b47", // grey: walls, shadows on snow
    "#686759", // warm grey: walls
    "#53617f", // slate: snow in deep shade
    "#7d8590", // blue grey: snow in shade
    "#b0b7bc", // light grey: snow in shade
    "#c8d2e0", // pale grey: snow, turning away from the sun
    "#e0eaf4", // snow
    "#f7fafd", // white: highlights, the gate's squares
    SKY, // exactly, so the sky stays one flat colour
    "#4a0003", // darkest red: sleds in deep shade
    "#7c0005", // dark red: the player's sled in shade
    "#ad494a", // red: the player's sled
    "#d9303a", // bright red: ramps
    "#ed7991", // light red: the player's sled in sun
    "#9c5a43", // brick: walls
    "#513b17", // dark ochre: walls
    "#6f6944", // olive: walls
    "#8a7a50", // ochre: walls
    "#b5a574", // light ochre: lit windows
    "#d9b23a", // gold: runners, the yellow sled, presents
    "#093425", // dark pine: trees in shade
    "#144336", // pine: trees
    "#245c50", // light pine: trees in sun
    "#2b4a9c", // dark blue: the blue sled in shade
    "#5b86e0", // blue: the blue sled
    "#7b3fc4", // purple: the purple sled
    "#e8579c", // pink: the pink sled
    "#110d06", // near black: dark windows
  ],
};
const MAX_COLOURS = 32; // the shader's palette arrays

export function Post() {
  const { filter, vignette } = useGraphics();
  if (filter === "off" && !vignette) return null;
  return <Pass filter={filter} vignette={vignette} />;
}

function Pass({ filter, vignette }: { filter: Filter; vignette: boolean }) {
  const pixelated = filter !== "off";
  // Half floats keep the light linear and over 1 until it's tone mapped.
  // Smoothed with 4× MSAA, or hard edged as the old consoles drew.
  const target = useMemo(
    () =>
      new THREE.WebGLRenderTarget(1, 1, {
        type: THREE.HalfFloatType,
        samples: pixelated ? 0 : 4,
        // for the fog
        depthTexture: new THREE.DepthTexture(1, 1),
      }),
    [pixelated]
  );
  useEffect(
    () => () => {
      target.depthTexture?.dispose();
      target.dispose();
    },
    [target]
  );

  const pass = useMemo(() => {
    const vectors = () =>
      Array.from({ length: MAX_COLOURS }, () => new THREE.Vector3());
    const material = new THREE.ShaderMaterial({
      uniforms: {
        image: { value: null },
        depth: { value: null },
        near: { value: 0.1 },
        far: { value: 1000 },
        fogDensity: { value: 0 },
        sky: { value: srgb(SKY) },
        vignette: { value: 0 },
        count: { value: 0 },
        palette: { value: vectors() },
        paletteLab: { value: vectors() },
      },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      depthTest: false,
      depthWrite: false,
      toneMapped: false, // the shader does it, before the palette
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
    quad.frustumCulled = false;
    return { scene: new THREE.Scene().add(quad), camera: new THREE.Camera(), quad };
  }, []);
  useEffect(
    () => () => {
      pass.quad.geometry.dispose();
      pass.quad.material.dispose();
    },
    [pass]
  );

  useEffect(() => {
    const uniforms = pass.quad.material.uniforms;
    const colours = filter === "off" ? [] : PALETTES[filter];
    colours.forEach((hex, i) => {
      uniforms.palette.value[i].copy(srgb(hex));
      uniforms.paletteLab.value[i].copy(oklab(hex));
    });
    uniforms.count.value = colours.length;
    uniforms.vignette.value = vignette ? VIGNETTE : 0;
  }, [pass, filter, vignette]);

  const size = useMemo(() => new THREE.Vector2(), []);
  // priority 1: R3F stops drawing the frame itself and leaves it to this
  useFrame(({ gl, scene, camera }) => {
    gl.getDrawingBufferSize(size);
    if (target.width !== size.x || target.height !== size.y) {
      target.setSize(size.x, size.y);
    }
    // Three mixes fog in after tone mapping when it draws to the screen,
    // but it doesn't tone map into a target, so its fog would be tone
    // mapped here and come out greyer than the sky. This pass fogs from
    // the depth instead, after tone mapping, the same way.
    const fog = scene.fog;
    scene.fog = null;
    gl.setRenderTarget(target);
    gl.render(scene, camera);
    gl.setRenderTarget(null);
    scene.fog = fog;
    const uniforms = pass.quad.material.uniforms;
    uniforms.image.value = target.texture;
    uniforms.depth.value = target.depthTexture;
    uniforms.fogDensity.value = fog instanceof THREE.FogExp2 ? fog.density : 0;
    if (camera instanceof THREE.PerspectiveCamera) {
      uniforms.near.value = camera.near;
      uniforms.far.value = camera.far;
    }
    gl.render(pass.scene, pass.camera);
  }, 1);

  return null;
}

// display colour, 0 to 1 a channel
function srgb(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  return new THREE.Vector3(r, g, b);
}

// Oklab (Björn Ottosson, 2020): distances in it follow how different two
// colours look. Same as oklab() in the shader.
function oklab(hex: string) {
  const [r, g, b] = srgb(hex)
    .toArray()
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return new THREE.Vector3(
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  );
}

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const FRAGMENT = /* glsl */ `
uniform sampler2D image; // the scene in linear light, alpha where drawn
uniform sampler2D depth;
uniform float near; // the camera's
uniform float far;
uniform float fogDensity; // three's FogExp2, 0 for none
uniform vec3 sky; // display colour behind the scene
uniform float vignette;
uniform int count; // palette size, 0 for none
uniform vec3 palette[${MAX_COLOURS}]; // display colours
uniform vec3 paletteLab[${MAX_COLOURS}]; // the same in Oklab
varying vec2 vUv;

// three's tone mapping functions; ACES Filmic is R3F's default
#include <tonemapping_pars_fragment>
// perspectiveDepthToViewZ
#include <packing>

vec3 oklab(vec3 linear) {
  vec3 lms = mat3(
    0.4122214708, 0.2119034982, 0.0883024619,
    0.5363325363, 0.6806995451, 0.2817188376,
    0.0514459929, 0.1073969566, 0.6299787005) * linear;
  return mat3(
    0.2104542553, 1.9779984951, 0.0259040371,
    0.7936177850, -2.4285922050, 0.7827717662,
    -0.0040720468, 0.4505937099, -0.8086757660) * pow(lms, vec3(1.0 / 3.0));
}

// How much a mix of two far-apart colours costs, per squared Oklab
// distance between them. Higher keeps mixes to near neighbours and leaves
// more flat areas; lower lets distant colours speckle.
const float SPREAD_COST = 0.05;

// 4×4 Bayer matrix: an order to switch pixels on in, spread evenly
const float BAYER[16] = float[16](
  0.0, 8.0, 2.0, 10.0,
  12.0, 4.0, 14.0, 6.0,
  3.0, 11.0, 1.0, 9.0,
  15.0, 7.0, 13.0, 5.0);

void main() {
  vec4 texel = texture2D(image, vUv);
  // where something see-through was drawn over nothing, the colour is
  // premultiplied by its alpha; show it as the canvas would over the sky
  vec3 colour = texel.a > 0.0 ? texel.rgb / texel.a : vec3(0.0);
  colour = sRGBTransferOETF(vec4(ACESFilmicToneMapping(colour), 1.0)).rgb;
  // as three's fog_fragment: by distance along the view, towards the sky
  float distance = -perspectiveDepthToViewZ(texture2D(depth, vUv).x, near, far);
  float fog = 1.0 - exp(-fogDensity * fogDensity * distance * distance);
  colour = mix(colour, sky, fog);
  colour = mix(sky, colour, texel.a);

  // 0 in the middle, 1 in a corner
  float corner = length(vUv - 0.5) * 1.41421356;
  colour *= 1.0 - vignette * smoothstep(0.4, 1.0, corner);

  if (count > 0) {
    // Ordered dithering with any palette. Take the nearest colour, then the
    // partner whose mix with it comes closest to the pixel, plus a cost for
    // how far apart the two are (after Yliluoma's ordered dithering), so a
    // grey mixes with the next grey and isn't sprinkled with a distant blue.
    // The Bayer threshold then picks one of the two by the partner's share.
    // An exact palette colour stays flat.
    vec3 lab = oklab(sRGBTransferEOTF(vec4(colour, 1.0)).rgb);
    int near = 0;
    float best = 1e9;
    for (int i = 0; i < ${MAX_COLOURS}; i++) {
      if (i >= count) break;
      vec3 d = lab - paletteLab[i];
      if (dot(d, d) < best) {
        best = dot(d, d);
        near = i;
      }
    }
    int partner = near;
    float share = 0.0; // of the partner in the mix, 0 to 0.5
    vec3 from = paletteLab[near];
    for (int i = 0; i < ${MAX_COLOURS}; i++) {
      if (i >= count) break;
      vec3 along = paletteLab[i] - from;
      float t = clamp(dot(lab - from, along) / max(dot(along, along), 1e-8), 0.0, 1.0);
      vec3 miss = lab - from - t * along;
      float cost = dot(miss, miss) + SPREAD_COST * dot(along, along);
      if (cost < best) {
        best = cost;
        partner = i;
        share = t;
      }
    }
    ivec2 cell = ivec2(gl_FragCoord.xy) % 4;
    float threshold = (BAYER[cell.x + cell.y * 4] + 0.5) / 16.0;
    colour = share > threshold ? palette[partner] : palette[near];
  }
  gl_FragColor = vec4(colour, 1.0);
}`;
