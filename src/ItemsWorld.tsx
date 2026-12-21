import { useTexture } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  BANG_TIME,
  bangs,
  BLAST_RADIUS,
  BURST_TIME,
  bursts,
  coal,
  CRACKER_RADIUS,
  snowmen,
  thrown,
  updateItems,
} from "./items";

const MAX_DRAWN = 32; // of each kind of thrown thing, and of coal
const MAX_BANGS = 6;
const CANE_SPIN = 15; // rad/s, flat like a thrown stick

// The snowman: three low-poly balls sharing one painted texture, a cone
// for a carrot nose, and stick arms ending in mittens painted on crossed
// cards, cut out by alpha test like the decorations. Placeholders to paint
// over, in public/snowman/:
//   snow.png    three bands, top to bottom: head, middle, base. Each wraps
//               a whole ball, its top row the ball's top; u = 0.25 is the
//               front. The face and buttons are painted on.
//   arm.png     the shoulder at the left edge, the mitten at the right
//   carrot.png  wrapped round the nose, its tip at the top
const SNOW_URL = "/snowman/snow.png";
const ARM_URL = "/snowman/arm.png";
const CARROT_URL = "/snowman/carrot.png";
const PUFF_URL = "/particles/puff.png";
// metres, ground up: each ball's radius and its centre's height, sunk a
// little into the snow and into the one below
const BALLS: [radius: number, height: number][] = [
  [0.42, 0.36],
  [0.31, 0.92],
  [0.23, 1.33],
];
const BALL_SIDES = 12;
const BALL_ROWS = 8;
const NOSE = { radius: 0.05, length: 0.28 };
const ARM_LENGTH = 0.75; // the card is half as tall
const ARM_RAISE = 0.45; // rad above level, ~25°
const POP_TIME = 0.25; // seconds to pop up when dropped
const MAX_SNOWMEN_DRAWN = 10;
// A burst: RING puffs fly out to BLAST_RADIUS, low, so the reach shows,
// and RISE puffs go up where the snowman stood
const RING = 12;
const RISE = 4;
const MAX_BURSTS = 3;
const PUFF_CARD = 2.4; // card width per metre of a puff's radius, as SnowSpray
const PUFF_BRIGHTNESS = 1.25; // as SnowSpray
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/**
 * Moves the items in the world each frame (items.ts) and draws them:
 * snowballs, candy canes spinning flat, lumps of coal, snowmen and their
 * bursts, and each cracker's bang as a gold ring growing out to its reach.
 */
export function ItemsWorld({ paused }: { paused: boolean }) {
  const snowman = useSnowman();
  const parts = useMemo(() => {
    const instanced = (geometry: THREE.BufferGeometry, material: THREE.Material) => {
      const mesh = new THREE.InstancedMesh(geometry, material, MAX_DRAWN);
      // spread over the world; the one shape's bounds at the origin would hide them
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      return mesh;
    };
    const snowballs = instanced(
      new THREE.SphereGeometry(0.25, 12, 8),
      new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 1 })
    );
    const canes = instanced(
      caneGeometry(),
      new THREE.MeshStandardMaterial({ map: stripes(), roughness: 0.4 })
    );
    const lumps = instanced(
      new THREE.DodecahedronGeometry(0.3),
      new THREE.MeshStandardMaterial({ color: "#1a1a1a", roughness: 0.8 })
    );
    const rings = Array.from({ length: MAX_BANGS }, () => {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.85, 1, 40).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({
          color: "#ffd24a",
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
      );
      ring.visible = false;
      return ring;
    });
    const group = new THREE.Group().add(snowballs, canes, lumps, ...rings);
    return { group, snowballs, canes, lumps, rings };
  }, []);

  useEffect(
    () => () => {
      parts.group.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.geometry.dispose();
          const material = object.material as THREE.MeshStandardMaterial;
          material.map?.dispose();
          material.dispose();
        }
      });
    },
    [parts]
  );

  const matrix = useMemo(() => new THREE.Matrix4(), []);
  const turn = useMemo(() => new THREE.Quaternion(), []);
  const flat = useMemo(
    () => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2),
    []
  );
  const UP = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  const one = useMemo(() => new THREE.Vector3(1, 1, 1), []);
  const squat = useMemo(() => new THREE.Vector3(1, 0.7, 1), []);
  const hidden = useMemo(() => new THREE.Matrix4().makeScale(0, 0, 0), []);

  useFrame(({ camera }, delta) => {
    if (!paused) updateItems(Math.min(delta, 1 / 20));
    snowman.draw(camera);
    const { snowballs, canes, lumps, rings } = parts;

    let balls = 0;
    let caneCount = 0;
    for (const t of thrown) {
      if (t.kind === "snowball" && balls < MAX_DRAWN) {
        snowballs.setMatrixAt(balls++, matrix.makeTranslation(t.position));
      } else if (t.kind === "candy-cane" && caneCount < MAX_DRAWN) {
        turn.setFromAxisAngle(UP, t.age * CANE_SPIN).multiply(flat);
        canes.setMatrixAt(caneCount++, matrix.compose(t.position, turn, one));
      }
    }
    for (let i = balls; i < MAX_DRAWN; i++) snowballs.setMatrixAt(i, hidden);
    for (let i = caneCount; i < MAX_DRAWN; i++) canes.setMatrixAt(i, hidden);

    coal.slice(-MAX_DRAWN).forEach((c, i) => {
      // each lump turned its own way, by where it sits
      turn.setFromAxisAngle(UP, c.position.x * 7.3 + c.position.z * 3.1);
      lumps.setMatrixAt(i, matrix.compose(c.position, turn, squat));
    });
    for (let i = Math.min(coal.length, MAX_DRAWN); i < MAX_DRAWN; i++) {
      lumps.setMatrixAt(i, hidden);
    }

    rings.forEach((ring, i) => {
      const bang = bangs[i];
      ring.visible = bang !== undefined;
      if (!bang) return;
      const k = Math.min(bang.age / BANG_TIME, 1);
      ring.position.copy(bang.position).setY(bang.position.y + 0.1);
      ring.scale.setScalar(THREE.MathUtils.lerp(0.5, CRACKER_RADIUS, k));
      (ring.material as THREE.MeshBasicMaterial).opacity = 1 - k;
    });

    snowballs.instanceMatrix.needsUpdate = true;
    canes.instanceMatrix.needsUpdate = true;
    lumps.instanceMatrix.needsUpdate = true;
  });

  return (
    <>
      <primitive object={parts.group} />
      <primitive object={snowman.group} />
    </>
  );
}

/** The snowmen standing and the bursts of those hit, as instanced meshes. */
function useSnowman() {
  const [snow, arm, carrot, puff] = useTexture([
    SNOW_URL,
    ARM_URL,
    CARROT_URL,
    PUFF_URL,
  ]);
  const meshes = useMemo(() => {
    for (const map of [snow, arm, carrot, puff]) {
      map.colorSpace = THREE.SRGBColorSpace;
    }
    snow.wrapS = carrot.wrapS = THREE.RepeatWrapping; // round the seam
    const instanced = (
      geometry: THREE.BufferGeometry,
      material: THREE.Material,
      count: number
    ) => {
      const mesh = new THREE.InstancedMesh(geometry, material, count);
      mesh.frustumCulled = false; // spread over the world
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0;
      return mesh;
    };
    const lit = (map: THREE.Texture, cut = false) =>
      new THREE.MeshStandardMaterial({
        map,
        roughness: 1,
        alphaTest: cut ? 0.5 : 0,
        side: cut ? THREE.DoubleSide : THREE.FrontSide,
      });
    const balls = instanced(ballsGeometry(), lit(snow), MAX_SNOWMEN_DRAWN);
    const nose = instanced(noseGeometry(), lit(carrot), MAX_SNOWMEN_DRAWN);
    const arms = instanced(armsGeometry(), lit(arm, true), MAX_SNOWMEN_DRAWN);
    const puffs = instanced(
      new THREE.PlaneGeometry(PUFF_CARD, PUFF_CARD),
      new THREE.MeshBasicMaterial({
        map: puff,
        alphaTest: 0.5,
        color: new THREE.Color(1, 1, 1).multiplyScalar(PUFF_BRIGHTNESS),
      }),
      MAX_BURSTS * (RING + RISE)
    );
    const group = new THREE.Group().add(balls, nose, arms, puffs);
    return { group, balls, nose, arms, puffs };
  }, [snow, arm, carrot, puff]);

  useEffect(
    () => () => {
      // the textures are drei's, cached and shared, so they stay
      const { balls, nose, arms, puffs } = meshes;
      for (const mesh of [balls, nose, arms, puffs]) {
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
        mesh.dispose();
      }
    },
    [meshes]
  );

  const scratch = useMemo(
    () => ({
      matrix: new THREE.Matrix4(),
      turn: new THREE.Quaternion(),
      view: new THREE.Quaternion(),
      size: new THREE.Vector3(),
      at: new THREE.Vector3(),
      roll: new THREE.Quaternion(),
    }),
    []
  );

  const draw = (camera: THREE.Camera) => {
    const { matrix, turn, view, size, at, roll } = scratch;
    const { balls, nose, arms, puffs } = meshes;
    const standing = snowmen.slice(-MAX_SNOWMEN_DRAWN);
    standing.forEach((man, i) => {
      turn.setFromAxisAngle(UP, man.yaw);
      size.setScalar(popUp(Math.min(man.age / POP_TIME, 1)));
      matrix.compose(man.position, turn, size);
      for (const mesh of [balls, nose, arms]) mesh.setMatrixAt(i, matrix);
    });
    for (const mesh of [balls, nose, arms]) {
      mesh.count = standing.length;
      mesh.instanceMatrix.needsUpdate = true;
    }

    // puffs face the camera, each turned its own way about the view
    camera.getWorldQuaternion(view);
    let n = 0;
    for (const burst of bursts.slice(-MAX_BURSTS)) {
      const k = Math.min(burst.age / BURST_TIME, 1);
      const out = 1 - (1 - k) ** 3; // ease out: fast, then slowing
      for (let j = 0; j < RING + RISE; j++) {
        let radius: number;
        if (j < RING) {
          // out along the ground in an arc, growing, then shrinking away
          const angle = (j / RING) * Math.PI * 2 + burst.position.x;
          at.set(Math.sin(angle), 0, Math.cos(angle))
            .multiplyScalar(BLAST_RADIUS * out)
            .add(burst.position);
          at.y += 0.3 + 1.6 * k * (1 - k);
          radius = 0.5 * (k < 0.6 ? 0.6 + (0.4 * k) / 0.6 : (1 - k) / 0.4);
        } else {
          // up from where the balls were
          const [ball, height] = BALLS[(j - RING) % BALLS.length];
          at.copy(burst.position);
          at.x += Math.sin(j * GOLDEN_ANGLE) * 0.3;
          at.z += Math.cos(j * GOLDEN_ANGLE) * 0.3;
          at.y += height + 1.2 * out;
          radius = (ball + 0.25) * (1 - k);
        }
        roll.setFromAxisAngle(FORWARD, j * GOLDEN_ANGLE);
        turn.multiplyQuaternions(view, roll);
        matrix.compose(at, turn, size.setScalar(radius));
        puffs.setMatrixAt(n++, matrix);
      }
    }
    puffs.count = n;
    puffs.instanceMatrix.needsUpdate = true;
  };

  return { group: meshes.group, draw };
}

const UP = new THREE.Vector3(0, 1, 0);
const FORWARD = new THREE.Vector3(0, 0, 1);

// Easing out past 1 and back (easeOutBack), so a snowman pops up
function popUp(k: number) {
  const c = 1.7;
  return 1 + (c + 1) * (k - 1) ** 3 + c * (k - 1) ** 2;
}

// The three balls, each mapped onto its own band of snow.png
function ballsGeometry() {
  return mergeGeometries(
    BALLS.map(([radius, height], i) => {
      const ball = new THREE.SphereGeometry(radius, BALL_SIDES, BALL_ROWS);
      const band = BALLS.length - 1 - i; // the head's band is the top one
      const uv = ball.attributes.uv;
      for (let v = 0; v < uv.count; v++) {
        uv.setY(v, 1 - (band + 1) / BALLS.length + uv.getY(v) / BALLS.length);
      }
      return ball.translate(0, height, 0);
    })
  );
}

// A carrot pointing out of the front (+z) of the head
function noseGeometry() {
  const [radius, height] = BALLS[BALLS.length - 1];
  return new THREE.ConeGeometry(NOSE.radius, NOSE.length, 6)
    .rotateX(Math.PI / 2)
    .translate(0, height - 0.02, radius - 0.03 + NOSE.length / 2);
}

// Both arms out from the middle ball's sides and raised: each two cards
// crossed along its length (upright and flat), so it's seen from any side
function armsGeometry() {
  const [radius, height] = BALLS[1];
  const arm = () => {
    const card = new THREE.PlaneGeometry(ARM_LENGTH, ARM_LENGTH / 2).translate(
      ARM_LENGTH / 2, // the shoulder, the texture's left edge, at the origin
      0,
      0
    );
    return mergeGeometries([card, card.clone().rotateX(Math.PI / 2)]).rotateZ(
      ARM_RAISE
    );
  };
  const shoulder = radius * 0.8;
  return mergeGeometries([
    arm().translate(shoulder, height + 0.05, 0),
    arm()
      .rotateY(Math.PI)
      .translate(-shoulder, height + 0.05, 0),
  ]);
}

useTexture.preload([SNOW_URL, ARM_URL, CARROT_URL, PUFF_URL]);

// A candy cane: a tube up a straight stem and round a half-circle hook,
// centred on itself.
function caneGeometry() {
  const points: THREE.Vector3[] = [];
  for (let y = -0.35; y < 0.15; y += 0.05) points.push(new THREE.Vector3(0, y, 0));
  const R = 0.12;
  for (let a = 0; a <= Math.PI; a += Math.PI / 8) {
    points.push(new THREE.Vector3(R - R * Math.cos(a), 0.15 + R * Math.sin(a), 0));
  }
  const geometry = new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3(points),
    32,
    0.045,
    8
  );
  return geometry.center();
}

// Red and white diagonal stripes, wrapped along the tube
function stripes() {
  const canvas = document.createElement("canvas");
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, 32, 32);
  ctx.fillStyle = "#d42a2a";
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(16, 0);
  ctx.lineTo(32, 32);
  ctx.lineTo(16, 32);
  ctx.closePath();
  ctx.fill();
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(8, 1);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
