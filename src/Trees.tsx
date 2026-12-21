import { useTexture } from "@react-three/drei";
import { CylinderCollider, RigidBody } from "@react-three/rapier";
import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Tree } from "./layout";

// Low-poly snowy pines in a Dr. Seuss style: three droopy cones threaded on
// a bendy trunk, about 300 triangles each. The shapes are built here; the
// look is in two placeholder textures to paint over:
//   public/trees/leaves.png  wraps once around every cone. Left and right
//     edges meet at the seam; the top row is the cone's tip and the bottom
//     row its rim, so snow along the top shows as a cap on each tier.
//   public/trees/bark.png    wraps once around the trunk; bottom row at
//     the ground, top row where the trunk ends inside the top cone.
const LEAVES_URL = "/trees/leaves.png";
const BARK_URL = "/trees/bark.png";

type Tier = {
  radius: number;
  height: number;
  droop: number; // how far the tip bends sideways (+x), metres
  tilt: number; // extra lean off the trunk towards +x, radians
};

type Variant = {
  spine: [number, number, number][]; // trunk centre line, ground up, metres
  trunkBase: number; // bare trunk below the first tier, metres
  tiers: Tier[];
};

// Sizes in game metres; the sled is about 1.7m long.
const VARIANTS: Variant[] = [
  {
    // S-bend
    spine: [
      [0, 0, 0],
      [0.1, 1.3, 0],
      [-0.15, 2.6, 0],
      [0.25, 3.8, 0],
    ],
    trunkBase: 0.45,
    tiers: [
      { radius: 1.15, height: 1.7, droop: 0.2, tilt: 0.1 },
      { radius: 0.9, height: 1.5, droop: -0.25, tilt: -0.15 },
      { radius: 0.62, height: 1.4, droop: 0.55, tilt: 0.25 },
    ],
  },
  {
    // hook: leans further the higher it goes
    spine: [
      [0, 0, 0],
      [0.05, 1.3, 0],
      [0.35, 2.5, 0],
      [0.95, 3.4, 0],
    ],
    trunkBase: 0.45,
    tiers: [
      { radius: 1.2, height: 1.6, droop: 0.15, tilt: 0.05 },
      { radius: 0.92, height: 1.4, droop: 0.3, tilt: 0.15 },
      { radius: 0.6, height: 1.5, droop: 0.6, tilt: 0.25 },
    ],
  },
  {
    // tall and thin, top flopped over
    spine: [
      [0, 0, 0],
      [-0.1, 1.6, 0],
      [0.05, 3.2, 0],
      [0.5, 4.4, 0],
    ],
    trunkBase: 0.55,
    tiers: [
      { radius: 0.95, height: 2.0, droop: 0.1, tilt: -0.05 },
      { radius: 0.75, height: 1.8, droop: 0.2, tilt: 0.1 },
      { radius: 0.5, height: 1.7, droop: 0.8, tilt: 0.3 },
    ],
  },
];

const TIER_SPACING = 0.7; // next tier starts this far up the one below
const CONE_SIDES = 7;
const CONE_ROWS = 3; // rows along the height, so the droop can curve
const TRUNK_SIDES = 5;
const TRUNK_ROWS = 10;
const TRUNK_RADIUS_BASE = 0.16;
const TRUNK_RADIUS_TOP = 0.05;

const UP = new THREE.Vector3(0, 1, 0);

// The first `fraction` of another curve (by arc length), as a curve itself.
class PartialCurve extends THREE.Curve<THREE.Vector3> {
  base: THREE.Curve<THREE.Vector3>;
  fraction: number;
  constructor(base: THREE.Curve<THREE.Vector3>, fraction: number) {
    super();
    this.base = base;
    this.fraction = fraction;
  }
  getPoint(t: number, target = new THREE.Vector3()) {
    return this.base.getPointAt(t * this.fraction, target);
  }
}

/** Builds one variant as two geometries (leaves, trunk) plus its collider. */
function buildVariant({ spine, trunkBase, tiers }: Variant) {
  // Catmull-Rom spline through the spine points; tiers sit along it by
  // arc length, carrying on straight past the end if they run over
  const curve = new THREE.CatmullRomCurve3(
    spine.map(([x, y, z]) => new THREE.Vector3(x, y, z))
  );
  const length = curve.getLength();
  const along = (s: number) => {
    const t = Math.min(s / length, 1);
    const tangent = curve.getTangentAt(t);
    const point = curve
      .getPointAt(t)
      .addScaledVector(tangent, Math.max(0, s - length));
    return { point, tangent };
  };

  const cones: THREE.BufferGeometry[] = [];
  let s = trunkBase;
  for (const tier of tiers) {
    const cone = new THREE.ConeGeometry(
      tier.radius,
      tier.height,
      CONE_SIDES,
      CONE_ROWS
    ).translate(0, tier.height / 2, 0); // base on the origin
    // droop: bend sideways by the square of the height, so the tip curls
    const position = cone.attributes.position;
    for (let i = 0; i < position.count; i++) {
      const k = position.getY(i) / tier.height;
      position.setX(i, position.getX(i) + tier.droop * k * k);
    }
    // The underside cap comes after the side's vertices. three.js maps it
    // onto the middle of the texture, which is snow; pin it to the dark
    // rim row instead so the underside reads as shade.
    const uv = cone.attributes.uv;
    for (let i = (CONE_SIDES + 1) * (CONE_ROWS + 1); i < uv.count; i++) {
      uv.setY(i, 0.02);
    }
    const { point, tangent } = along(s);
    cone.rotateZ(-tier.tilt); // lean towards +x
    cone.applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(UP, tangent)
    );
    cone.translate(point.x, point.y, point.z);
    cones.push(cone);
    s += tier.height * TIER_SPACING;
  }

  // trunk: a tube along the spine that stops inside the top tier
  const top = tiers[tiers.length - 1];
  const trunkEnd = Math.min(
    (s - top.height * TIER_SPACING + top.height * 0.4) / length,
    1
  );
  const trunkCurve = new PartialCurve(curve, trunkEnd);
  const trunk = new THREE.TubeGeometry(
    trunkCurve,
    TRUNK_ROWS,
    1, // unit radius, tapered below
    TRUNK_SIDES,
    false
  );
  const position = trunk.attributes.position;
  const uv = trunk.attributes.uv;
  const centre = new THREE.Vector3();
  const v = new THREE.Vector3();
  for (let i = 0; i <= TRUNK_ROWS; i++) {
    const t = i / TRUNK_ROWS;
    trunkCurve.getPointAt(t, centre);
    const radius = THREE.MathUtils.lerp(TRUNK_RADIUS_BASE, TRUNK_RADIUS_TOP, t);
    for (let j = 0; j <= TRUNK_SIDES; j++) {
      const index = i * (TRUNK_SIDES + 1) + j;
      v.fromBufferAttribute(position, index).sub(centre).multiplyScalar(radius);
      position.setXYZ(index, centre.x + v.x, centre.y + v.y, centre.z + v.z);
      // TubeGeometry runs u along the length; swap so the image's
      // up is up the trunk, the same as the leaves
      uv.setXY(index, j / TRUNK_SIDES, t);
    }
  }

  return {
    leaves: mergeGeometries(cones),
    trunk,
    // a cylinder round the bottom tier, which is all the sled can reach
    collider: {
      radius: tiers[0].radius * 0.65,
      halfHeight: (trunkBase + tiers[0].height) / 2,
    },
  };
}

const BUILT = VARIANTS.map(buildVariant);

export const Trees = ({ trees }: { trees: Tree[] }) => {
  const [leavesMap, barkMap] = useTexture([LEAVES_URL, BARK_URL]);

  const materials = useMemo(() => {
    for (const map of [leavesMap, barkMap]) {
      map.colorSpace = THREE.SRGBColorSpace;
      map.wrapS = THREE.RepeatWrapping; // the seam where u wraps round
    }
    return {
      leaves: new THREE.MeshStandardMaterial({ map: leavesMap, roughness: 1 }),
      bark: new THREE.MeshStandardMaterial({ map: barkMap, roughness: 1 }),
    };
  }, [leavesMap, barkMap]);

  // deal the trees out to the variants in turn; placement is already random
  const byVariant = useMemo(
    () => BUILT.map((_, v) => trees.filter((_, i) => i % BUILT.length === v)),
    [trees]
  );

  return (
    <>
      {BUILT.map((variant, v) => (
        <group key={v}>
          <TreeInstances
            geometry={variant.leaves}
            material={materials.leaves}
            trees={byVariant[v]}
          />
          <TreeInstances
            geometry={variant.trunk}
            material={materials.bark}
            trees={byVariant[v]}
          />
        </group>
      ))}
      {/* one fixed body holding every tree's collider */}
      <RigidBody type="fixed" colliders={false}>
        {trees.map((tree, i) => {
          const { radius, halfHeight } = BUILT[i % BUILT.length].collider;
          return (
            <CylinderCollider
              key={i}
              args={[halfHeight * tree.scale, radius * tree.scale]}
              position={[
                tree.position.x,
                tree.position.y + halfHeight * tree.scale,
                tree.position.z,
              ]}
            />
          );
        })}
      </RigidBody>
    </>
  );
};

export const TreeInstances = ({
  geometry,
  material,
  trees,
}: {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  trees: Tree[];
}) => {
  const mesh = useRef<THREE.InstancedMesh>(null);

  useLayoutEffect(() => {
    const instances = mesh.current;
    if (!instances) return;
    const matrix = new THREE.Matrix4();
    const rotation = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    trees.forEach((tree, i) => {
      rotation.setFromAxisAngle(UP, tree.yaw);
      scale.setScalar(tree.scale);
      matrix.compose(tree.position, rotation, scale);
      instances.setMatrixAt(i, matrix);
    });
    instances.instanceMatrix.needsUpdate = true;
    // the bounds have to cover every instance, or the lot gets culled
    instances.computeBoundingSphere();
  }, [trees]);

  return (
    <instancedMesh
      ref={mesh}
      args={[geometry, material, trees.length]}
      castShadow
      receiveShadow
    />
  );
};

useTexture.preload([LEAVES_URL, BARK_URL]);
