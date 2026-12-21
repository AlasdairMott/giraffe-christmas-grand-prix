import { useTexture } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { RapierRigidBody } from "@react-three/rapier";
import { RefObject, useEffect, useMemo } from "react";
import * as THREE from "three";

// Snow falling round the camera: FLAKES point sprites in a box that moves
// with the camera. A flake leaving one side of the box comes back in at the
// other (each axis wrapped modulo the box's size), so there's always the
// same snow round you, and at speed it streams past. The flake is a card
// cut out by alpha test, as in Decorations, so it's fogged by its own
// distance. Its texture is public/particles/flake.png.
//
// It comes in as the camera comes down to the sled, by drawing more of the
// flakes: none SNOW_NONE metres or more above it (the menu's circle and the
// top of the flyover, where the camera moves fast enough that the flakes
// would stream past), all from SNOW_FULL down, where the follow camera
// always is; eased between (smoothstep). A cut-out flake can't fade itself.
const FLAKE_URL = "/particles/flake.png";
const FLAKES = 4000;
const BOX = new THREE.Vector3(30, 16, 30); // metres
const BOX_LIFT = 3; // metres: the box's middle above the camera
const FALL = [0.9, 1.6]; // m/s, each flake its own
const WIND = new THREE.Vector3(0.6, 0, 0.25); // m/s
// Each flake flutters round a little circle as it falls
const FLUTTER = 0.25; // metres
const FLUTTER_RATE = [0.8, 1.6]; // rad/s
const FLAKE_SIZE = 0.14; // metres across
// Linear light. Over 1, so after tone mapping the flakes are about as
// white as sunlit snow.
const FLAKE_BRIGHTNESS = 1.3;
const SNOW_FULL = 6; // metres
const SNOW_NONE = 30; // metres

export function Snowfall({ sled }: { sled: RefObject<RapierRigidBody> }) {
  const map = useTexture(FLAKE_URL);
  const snow = useMemo(() => {
    const random = (range: number[]) => THREE.MathUtils.randFloat(range[0], range[1]);
    const at = new Float32Array(FLAKES * 3); // where each is, wrapped
    const fall = new Float32Array(FLAKES);
    const rate = new Float32Array(FLAKES);
    const phase = new Float32Array(FLAKES);
    for (let i = 0; i < FLAKES; i++) {
      at[i * 3] = (Math.random() - 0.5) * BOX.x;
      at[i * 3 + 1] = (Math.random() - 0.5) * BOX.y;
      at[i * 3 + 2] = (Math.random() - 0.5) * BOX.z;
      fall[i] = random(FALL);
      rate[i] = random(FLUTTER_RATE);
      phase[i] = Math.random() * Math.PI * 2;
    }
    const geometry = new THREE.BufferGeometry();
    const drawn = new THREE.BufferAttribute(new Float32Array(FLAKES * 3), 3);
    drawn.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute("position", drawn);
    map.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.PointsMaterial({
      map,
      size: FLAKE_SIZE,
      alphaTest: 0.5,
      color: new THREE.Color(1, 1, 1).multiplyScalar(FLAKE_BRIGHTNESS),
    });
    const points = new THREE.Points(geometry, material);
    // the flakes follow the camera; bounds worked out at the start would hide them
    points.frustumCulled = false;
    return { points, at, fall, rate, phase, drawn };
  }, [map]);
  useEffect(
    () => () => {
      snow.points.geometry.dispose();
      (snow.points.material as THREE.Material).dispose();
    },
    [snow]
  );

  useFrame(({ camera, clock }, delta) => {
    const dt = Math.min(delta, 1 / 20);
    const time = clock.elapsedTime;
    const { at, fall, rate, phase, drawn } = snow;
    const cx = camera.position.x;
    const cy = camera.position.y + BOX_LIFT;
    const cz = camera.position.z;
    // a in the box's span round c, modulo its size
    const wrap = (a: number, c: number, size: number) =>
      c + ((((a - c + size / 2) % size) + size) % size) - size / 2;
    const out = drawn.array as Float32Array;
    for (let i = 0; i < FLAKES; i++) {
      const j = i * 3;
      const x = (at[j] = wrap(at[j] + WIND.x * dt, cx, BOX.x));
      const y = (at[j + 1] = wrap(at[j + 1] - fall[i] * dt, cy, BOX.y));
      const z = (at[j + 2] = wrap(at[j + 2] + WIND.z * dt, cz, BOX.z));
      const a = time * rate[i] + phase[i];
      out[j] = x + FLUTTER * Math.cos(a);
      out[j + 1] = y;
      out[j + 2] = z + FLUTTER * Math.sin(a);
    }
    drawn.needsUpdate = true;
    const height = camera.position.y - (sled.current?.translation().y ?? 0);
    const share = 1 - THREE.MathUtils.smoothstep(height, SNOW_FULL, SNOW_NONE);
    snow.points.geometry.setDrawRange(0, Math.round(share * FLAKES));
  });

  return <primitive object={snow.points} />;
}

useTexture.preload(FLAKE_URL);
