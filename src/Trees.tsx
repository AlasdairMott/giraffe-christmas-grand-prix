import { useTexture } from "@react-three/drei";
import { CylinderCollider, RigidBody } from "@react-three/rapier";
import { useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Tree } from "./layout";

// Low-poly snowy pines in a Dr. Seuss style: three droopy cones stacked on
// a bendy trunk, about 300 triangles each. Each cone sits on the one below:
// its base on the lower cone's centreline, TIER_SPACING of the way up. A
// tree curls one way only (+x, which each tree's yaw turns): the cones lean
// more the higher they are, each at least as far as the centreline it sits
// on is pointing, and their tips droop the same way. The shapes are built
// here; the look is in two placeholder textures to paint over:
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
  lean: number; // radians off upright towards +x
  droop: number; // how far the tip bends further towards +x, metres
};

type Variant = {
  trunkBase: number; // bare trunk below the first tier, metres
  tiers: Tier[]; // ground up
};

// Sizes in game metres; the sled is about 1.7m long. Each lean is at least
// the one below plus atan(2 × droop × TIER_SPACING / height) of the one
// below, the way its centreline points where the next cone sits.
const VARIANTS: Variant[] = [
  {
    // a gentle curve
    trunkBase: 0.45,
    tiers: [
      { radius: 1.15, height: 1.7, lean: 0.04, droop: 0.12 },
      { radius: 0.9, height: 1.5, lean: 0.15, droop: 0.2 },
      { radius: 0.62, height: 1.4, lean: 0.35, droop: 0.5 },
    ],
  },
  {
    // a hook
    trunkBase: 0.45,
    tiers: [
      { radius: 1.2, height: 1.6, lean: 0.08, droop: 0.15 },
      { radius: 0.92, height: 1.4, lean: 0.25, droop: 0.3 },
      { radius: 0.6, height: 1.5, lean: 0.55, droop: 0.6 },
    ],
  },
  {
    // tall and thin, its top flopped over
    trunkBase: 0.55,
    tiers: [
      { radius: 0.95, height: 2.0, lean: 0, droop: 0.05 },
      { radius: 0.75, height: 1.8, lean: 0.05, droop: 0.15 },
      { radius: 0.5, height: 1.7, lean: 0.25, droop: 0.8 },
    ],
  },
];

const TIER_SPACING = 0.7; // next tier sits this far up the one below
const TRUNK_TOP = 0.4; // the trunk ends this far up the top tier
const CONE_SIDES = 7;
const CONE_ROWS = 3; // rows along the height, so the droop can curve
const TRUNK_SIDES = 5;
const TRUNK_ROWS = 10;
const TRUNK_RADIUS_BASE = 0.16;
const TRUNK_RADIUS_TOP = 0.05;

const UP = new THREE.Vector3(0, 1, 0);
const FORWARD = new THREE.Vector3(0, 0, 1);

// A tier's centreline, k of the way up from its base: along its leaning
// axis, bent by the droop by the square of k, as its cone is
const centreline = (base: THREE.Vector3, tier: Tier, k: number) =>
  new THREE.Vector3(tier.droop * k * k, tier.height * k, 0)
    .applyAxisAngle(FORWARD, -tier.lean)
    .add(base);

/** Builds one variant as two geometries (leaves, trunk) plus its collider. */
function buildVariant({ trunkBase, tiers }: Variant) {
  const cones: THREE.BufferGeometry[] = [];
  // the trunk runs from the ground through each tier's base
  const spine = [new THREE.Vector3(0, 0, 0)];
  let base = new THREE.Vector3(0, trunkBase, 0);
  for (const tier of tiers) {
    spine.push(base);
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
    cone.rotateZ(-tier.lean); // lean towards +x
    cone.translate(base.x, base.y, base.z);
    cones.push(cone);
    base = centreline(base, tier, TIER_SPACING);
  }
  // ...and ends inside the top one
  const top = tiers[tiers.length - 1];
  spine.push(centreline(spine[spine.length - 1], top, TRUNK_TOP));

  // trunk: a tube along a Catmull-Rom spline through the spine, tapered
  const curve = new THREE.CatmullRomCurve3(spine);
  const trunk = new THREE.TubeGeometry(
    curve,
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
    curve.getPointAt(t, centre);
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
