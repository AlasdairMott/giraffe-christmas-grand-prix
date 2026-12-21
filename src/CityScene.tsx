import { Plane, useTexture } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { CuboidCollider, useRapier } from "@react-three/rapier";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import {
  formatTexture,
  getBuildingTextureUrls,
  isMesh,
  loader,
  processImportedGeometry,
  SNOW_TILE,
  Trimesh,
  worldTrimesh,
} from "./utils";
import {
  getModelCentre,
  getRoads,
  metresPerUnit,
  toGamePlan,
} from "./giraffe";
import { setRaceNote } from "./raceState";
import { setGround } from "./ground";
import { nextPaint, requestModel, setStep, Step } from "./loading";
import { CityLayout, layoutCity, Placement, roundCorners } from "./layout";
import type { RacerData } from "./Racer";
import { makeRoadTexture } from "./roadTexture";
import { playPresent } from "./sfx";
import { Trees } from "./Trees";
import { Canes, Garlands } from "./Decorations";

export const SCALE = 15;
// Giraffe models are z-up; the game is y-up
const CITY_ROTATION = new THREE.Euler(-Math.PI / 2, 0, 0);
const FLOOR_SIZE = 1000;
const WATER_COLOR = "#2f6c8c"; // grey-blue, a winter sea

export const CityScene = ({
  onLayout,
  version,
  round,
}: {
  // where the sled starts and the race course, once the city has loaded
  onLayout: (layout: CityLayout) => void;
  // bumped to load the city again from Giraffe; the old city stays until
  // the new one is ready
  version: number;
  // bumped on each restart, which puts the presents back
  round: number;
}) => {
  const [city, setCity] = useState<{
    meshes: THREE.Mesh[];
    layout: CityLayout;
    colliders: Trimesh[];
  }>();

  const textures = {
    highrise: useTexture(getBuildingTextureUrls()).map((t) =>
      formatTexture(t, 1.0)
    ),
    road: formatTexture(useTexture(["./road.jpg"])[0], 1),
    asphalt: useMemo(makeRoadTexture, []),
    snow: formatTexture(useTexture(["./ground/snow.png"])[0], 1),
  };
  textures.snow.colorSpace = THREE.SRGBColorSpace;
  // the ground is seen at a low angle; without this it blurs to flat white
  // a few metres out
  textures.snow.anisotropy = 8;
  // same image, tiled across the floor plane's 0..1 UVs
  const floorSnow = useMemo(() => {
    const texture = textures.snow.clone();
    texture.repeat.setScalar(FLOOR_SIZE / SNOW_TILE);
    return texture;
  }, [textures.snow]);

  useEffect(() => {
    // StrictMode runs this effect twice in dev; the first run stops at its
    // next await and the second carries on (the model request is shared)
    let cancelled = false;
    (async () => {
      // where the model sits on the map, to place drawn roads on it
      const centreRequest = getModelCentre();
      const raw = await requestModel(version > 0).catch(() => undefined);
      if (cancelled || !raw) return; // a failed request is shown by the splash

      let step: Step = "parse";
      try {
        setStep("parse", "active");
        await nextPaint();
        const gltf = await loader.parseAsync(raw, "");
        if (cancelled) return;
        const meshes: THREE.Mesh[] = [];
        gltf.scene.traverse((child) => {
          if (isMesh(child)) {
            meshes.push(child);
          }
        });
        const group = new THREE.Group();
        group.add(...meshes);
        processImportedGeometry(group, textures);
        setStep("parse", "done");

        step = "layout";
        setStep("layout", "active");
        await nextPaint();
        if (cancelled) return;
        // Move into the game world to lay things out on top of the city.
        // The JSX group below applies the same transform when React
        // re-parents the meshes into it.
        group.scale.setScalar(SCALE);
        group.rotation.copy(CITY_ROTATION);
        group.updateMatrixWorld(true);
        const centre = await centreRequest;
        if (cancelled) return;
        // read even without a centre: it marks this drawing as laid out
        const roads = getRoads();
        const metres = centre ? metresPerUnit(centre, SCALE) : 1;
        const layout = layoutCity(
          meshes,
          centre
            ? roads.map((road) => ({
                line: roundCorners(
                  road.coordinates.map((lngLat) =>
                    toGamePlan(lngLat, centre, SCALE)
                  ),
                  road.radii.map((r) => r / metres)
                ),
                width: road.width ? road.width / metres : undefined,
              }))
            : [],
          metres
        );
        setRaceNote(
          centre || roads.length === 0
            ? layout.raceNote
            : "No race: Giraffe didn't send the project's origin, so the drawn roads can't be placed on the city model."
        );
        setStep("layout", "done");

        // the colliders are created when React mounts the city below; the
        // effect after this one marks the step done
        step = "physics";
        setStep("physics", "active");
        await nextPaint();
        if (cancelled) return;
        // buildings are walls to physics; the ground is looked up instead
        const colliders = meshes
          .filter((mesh) => mesh.userData.surface === "building")
          .map(worldTrimesh);
        setGround(
          layout.surface,
          layout.ramps.map(rampMesh),
          layout.floorY,
          layout.waterY
        );
        setCity({ meshes, layout, colliders });
        onLayout(layout);
      } catch (e) {
        setStep(step, "failed", e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [version]);

  // free the previous city's GPU buffers once a reload has replaced it
  useEffect(() => {
    if (!city) return;
    return () =>
      city.meshes.forEach((mesh) => {
        mesh.geometry.dispose();
        [mesh.material].flat().forEach((material) => material.dispose());
      });
  }, [city]);

  // Runs after CityColliders has created the colliders (children's effects
  // run first); one more frame for the physics world to include them.
  useEffect(() => {
    if (city) {
      requestAnimationFrame(() => setStep("physics", "done"));
    }
  }, [city]);

  // the scattered canes and the rows along the bends, drawn as one lot
  const canes = useMemo(
    () => (city ? [...city.layout.canes, ...city.layout.cornerRows.flat()] : []),
    [city]
  );

  const floorY = city?.layout.floorY ?? 0;
  const waterY = city?.layout.waterY;

  return (
    <>
      {city && (
        <>
          <group scale={SCALE} rotation={CITY_ROTATION}>
            {city.meshes.map((mesh, index) => (
              <primitive key={index} object={mesh} castShadow receiveShadow />
            ))}
          </group>
          <CityColliders shapes={city.colliders} />
          <Trees trees={city.layout.trees} />
          <Canes canes={canes} />
          <Garlands rows={city.layout.cornerRows} />
          <Ramps ramps={city.layout.ramps} />
          <Gifts
            key={round}
            points={city.layout.gifts}
            respawn={city.layout.course ? PRESENT_RESPAWN : undefined}
          />
          {city.layout.track && (
            <StartLine
              placement={city.layout.track.startLine}
              width={city.layout.course?.width ?? START_LINE_WIDTH}
            />
          )}
        </>
      )}
      {/* no collider: the floor is the ground's fallback (ground.ts) */}
      <Plane
          position={[0, floorY, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          castShadow={false}
          receiveShadow={false}
          args={[FLOOR_SIZE, FLOOR_SIZE]}
        >
        <meshStandardMaterial
          polygonOffset
          polygonOffsetFactor={10}
          map={floorSnow}
        />
      </Plane>
      {/* the sea: a flat plane the coast's terrain rises out of */}
      {waterY !== undefined && (
        <Plane
          position={[0, waterY, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          args={[FLOOR_SIZE, FLOOR_SIZE]}
        >
          <meshStandardMaterial color={WATER_COLOR} roughness={0.2} />
        </Plane>
      )}
    </>
  );
};

/**
 * Fixed triangle-mesh colliders for buildings, as walls. Terrain and roads
 * get none: the sleds stand on the ground lookup (ground.ts). Nor do
 * instanced meshes: the auto collider used their base geometry at the
 * origin, not each instance, which left an invisible obstacle where nothing
 * is drawn.
 *
 * FIX_INTERNAL_EDGES: a body sliding across a triangle mesh can catch on the
 * edges shared between triangles, as if each were a tiny step, and get
 * knocked up or back. The flag makes rapier check each contact against the
 * neighbouring triangles' normals and drop the ones from those edges.
 * @react-three/rapier's trimesh args don't take flags, so this uses the
 * rapier world directly.
 */
function CityColliders({ shapes }: { shapes: Trimesh[] }) {
  const { world, rapier } = useRapier();
  useEffect(() => {
    const colliders = shapes.map(({ vertices, indices }) =>
      world.createCollider(
        rapier.ColliderDesc.trimesh(
          vertices,
          indices,
          rapier.TriMeshFlags.FIX_INTERNAL_EDGES
        )
      )
    );
    return () =>
      colliders.forEach((collider) => {
        // the world may have been freed already, if Physics unmounted first
        if (world.getCollider(collider.handle)) {
          world.removeCollider(collider, false);
        }
      });
  }, [world, rapier, shapes]);
  return null;
}

// A chequered strip across the track, laid on the ground.
const START_LINE_WIDTH = 8; // metres across the track
const START_LINE_DEPTH = 1.6;
const START_LINE_TEXTURE = (() => {
  // 10 × 2 squares of 0.8m
  const columns = 10;
  const rows = 2;
  const data = new Uint8Array(columns * rows * 4);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      const shade = (x + y) % 2 === 0 ? 245 : 25;
      data.set([shade, shade, shade, 255], (y * columns + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, columns, rows);
  texture.magFilter = THREE.NearestFilter;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
})();

// width: across the track; the squares stay 0.8m, repeating to fill it
const StartLine = ({
  placement,
  width,
}: {
  placement: Placement;
  width: number;
}) => {
  const texture = useMemo(() => {
    const t = START_LINE_TEXTURE.clone();
    t.wrapS = THREE.RepeatWrapping;
    t.repeat.x = width / START_LINE_WIDTH;
    t.needsUpdate = true;
    return t;
  }, [width]);
  return (
    <group position={placement.position} rotation-y={placement.yaw}>
      <mesh rotation-x={-Math.PI / 2} position-y={0.03} receiveShadow>
        <planeGeometry args={[width, START_LINE_DEPTH]} />
        <meshStandardMaterial
          map={texture}
          polygonOffset
          polygonOffsetFactor={-4}
        />
      </mesh>
    </group>
  );
};

// Sizes in game-world metres; the sled is about 1.7m long.
const RAMP_WIDTH = 4;
const RAMP_LENGTH = 5;
const RAMP_HEIGHT = 1.5;
const RAMP_GEOMETRY = createWedge(RAMP_WIDTH, RAMP_LENGTH, RAMP_HEIGHT);
const RAMP_MATERIAL = new THREE.MeshStandardMaterial({ color: "#ff0000" });

// A right-angled wedge rising along +x, centred on the origin at its base.
function createWedge(width: number, length: number, height: number) {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(length, 0);
  shape.lineTo(length, height);
  shape.lineTo(0, 0);
  return new THREE.ExtrudeGeometry(shape, {
    steps: 1,
    depth: width,
    bevelEnabled: false,
  }).translate(-length / 2, 0, -width / 2);
}

// No colliders: the ramps are part of the ground lookup (ground.ts), and a
// sled that runs into the back or sides is turned away there (Racer).
const Ramps = ({ ramps }: { ramps: CityLayout["ramps"] }) => (
  <>
    {ramps.map((ramp, i) => (
      <mesh
        key={i}
        geometry={RAMP_GEOMETRY}
        material={RAMP_MATERIAL}
        position={ramp.position}
        rotation={[0, ramp.yaw, 0]}
        castShadow
        receiveShadow
      />
    ))}
  </>
);

// a ramp as an unrendered mesh in the world, for the ground lookup
function rampMesh({ position, yaw }: CityLayout["ramps"][number]) {
  const mesh = new THREE.Mesh(RAMP_GEOMETRY);
  mesh.position.copy(position);
  mesh.rotation.y = yaw;
  mesh.updateMatrixWorld(true);
  return mesh;
}

type Gift = {
  color: string;
  location: THREE.Vector3;
  index: number;
  rotation: number;
};

// In a race, a present comes back this many seconds after it's taken, so
// the sleds behind find presents too.
const PRESENT_RESPAWN = 4;

const Gifts = ({
  points,
  respawn,
}: {
  points: THREE.Vector3[];
  respawn?: number; // seconds until a taken present comes back; never if unset
}) => {
  const [giftLocations, setGiftLocations] = useState<Gift[]>([]);
  const [collected, setCollected] = useState<CollectedGift[]>([]);
  const timers = useRef(new Set<number>());
  // presents collected and not yet back
  const taken = useRef(new Set<number>());
  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach((id) => clearTimeout(id));
  }, []);

  useEffect(() => {
    setGiftLocations(
      points.map((location, i) => ({
        color: getRandomColor(),
        location,
        index: i,
        rotation: Math.random() * Math.PI * 2,
      }))
    );
  }, [points]);

  // for each location render a mesh and a collider
  return (
    <>
      {giftLocations.map((gift) => {
        return (
          <group key={gift.index} position={gift.location}>
            <CuboidCollider
              sensor
              onIntersectionEnter={({ other }) => {
                // Any sled with no item collects it, and gets one. A sled
                // that has one drives through and leaves it.
                const owner = other.rigidBody?.userData as
                  | RacerData
                  | undefined;
                if (owner?.player === undefined) return;
                // two sleds can reach it in the same step
                if (taken.current.has(gift.index)) return;
                if (!owner.onPresent?.()) return;
                taken.current.add(gift.index);
                if (owner.player) playPresent();
                setGiftLocations((giftLocations) =>
                  giftLocations.filter((g) => g.index !== gift.index)
                );
                if (respawn !== undefined) {
                  // counts paused time too
                  const id = window.setTimeout(() => {
                    timers.current.delete(id);
                    taken.current.delete(gift.index);
                    setGiftLocations((giftLocations) =>
                      giftLocations.some((g) => g.index === gift.index)
                        ? giftLocations
                        : [...giftLocations, gift]
                    );
                  }, respawn * 1000);
                  timers.current.add(id);
                }
                setCollected((collected) =>
                  collected.some((c) => c.gift.index === gift.index)
                    ? collected
                    : [...collected, { gift, sled: other.rigidBodyObject }]
                );
              }}
              args={[0.5, 0.5, 0.5]}
            />
            <Gift color={gift.color} size={0.4} rotation={gift.rotation} />
          </group>
        );
      })}
      {collected.map(({ gift, sled }) => (
        <Collection
          key={gift.index}
          gift={gift}
          sled={sled}
          onDone={() =>
            setCollected((collected) =>
              collected.filter((c) => c.gift.index !== gift.index)
            )
          }
        />
      ))}
    </>
  );
};

type CollectedGift = {
  gift: Gift;
  // the object that picked the gift up; the gift flies into it
  sled?: THREE.Object3D;
};

// Timeline, in seconds after pickup:
//   0 → POP_TIME            gift jumps up, swells and spins fast
//   POP_TIME → FLY_END      gift flies into the sled and shrinks to nothing
//   0 → CONFETTI_LIFE       confetti bursts from the pickup point and lands on the snow
const POP_TIME = 0.22;
const FLY_END = 0.55;
const POP_HEIGHT = 1.0;
const POP_SCALE = 1.6;
const CONFETTI_COUNT = 48;
const CONFETTI_LIFE = 1.6;
const CONFETTI_FADE = 0.4; // last part of the life where pieces shrink away
const GRAVITY = 9.8;

const easeOutBack = (t: number) => {
  const c = 1.70158;
  return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2);
};

const Collection = ({
  gift,
  sled,
  onDone,
}: {
  gift: Gift;
  sled?: THREE.Object3D;
  onDone: () => void;
}) => {
  const giftGroup = useRef<THREE.Group>(null);
  const confetti = useRef<THREE.InstancedMesh>(null);
  const elapsed = useRef(0);
  const done = useRef(false);

  // one-off random launch for each confetti piece, in world space
  const pieces = useMemo(() => {
    const ribbon = new THREE.Color("white");
    const box = new THREE.Color(gift.color);
    return Array.from({ length: CONFETTI_COUNT }, (_, i) => {
      const angle = Math.random() * Math.PI * 2;
      const outward = THREE.MathUtils.randFloat(1.5, 3.5);
      return {
        position: gift.location.clone(),
        velocity: new THREE.Vector3(
          Math.cos(angle) * outward,
          THREE.MathUtils.randFloat(3, 6),
          Math.sin(angle) * outward
        ),
        rotation: new THREE.Euler(
          Math.random() * Math.PI,
          Math.random() * Math.PI,
          Math.random() * Math.PI
        ),
        spin: new THREE.Vector3(
          THREE.MathUtils.randFloatSpread(20),
          THREE.MathUtils.randFloatSpread(20),
          THREE.MathUtils.randFloatSpread(20)
        ),
        landed: false,
        color: i % 3 === 0 ? ribbon : box,
      };
    });
  }, [gift]);

  useLayoutEffect(() => {
    const mesh = confetti.current;
    if (!mesh) return;
    pieces.forEach((p, i) => mesh.setColorAt(i, p.color));
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [pieces]);

  const dummy = useMemo(() => new THREE.Object3D(), []);
  const sledPosition = useMemo(() => new THREE.Vector3(), []);
  const top = useMemo(
    () => gift.location.clone().setY(gift.location.y + POP_HEIGHT),
    [gift]
  );
  // gifts float 0.4m over whatever they were placed on; confetti lands there
  const groundY = gift.location.y - 0.4 + 0.01;

  useFrame((_, delta) => {
    // clamp so a dropped frame doesn't teleport everything
    const dt = Math.min(delta, 1 / 30);
    elapsed.current += dt;
    const t = elapsed.current;

    // gift: pop, then fly into the sled
    const g = giftGroup.current;
    if (g) {
      if (t < POP_TIME) {
        const k = t / POP_TIME;
        g.position.lerpVectors(gift.location, top, 1 - (1 - k) * (1 - k));
        g.scale.setScalar(1 + (POP_SCALE - 1) * easeOutBack(k));
      } else if (t < FLY_END) {
        const k = (t - POP_TIME) / (FLY_END - POP_TIME);
        if (sled) {
          sled.getWorldPosition(sledPosition);
          sledPosition.y += 0.3;
        } else {
          sledPosition.copy(top);
        }
        // ease-in: lingers at the top, then snaps into the sled
        g.position.lerpVectors(top, sledPosition, k * k);
        g.scale.setScalar(POP_SCALE * (1 - k * k));
      } else {
        g.visible = false;
      }
      g.rotation.y += dt * 20 * Math.max(0, 1 - t / FLY_END);
    }

    // confetti: ballistic, settles flat on the snow, shrinks out at the end
    const mesh = confetti.current;
    if (mesh) {
      const fade = THREE.MathUtils.clamp(
        (CONFETTI_LIFE - t) / CONFETTI_FADE,
        0,
        1
      );
      pieces.forEach((p, i) => {
        if (!p.landed) {
          // air drag so pieces flutter down rather than drop like stones
          p.velocity.multiplyScalar(1 - 1.5 * dt);
          p.velocity.y -= GRAVITY * dt;
          p.position.addScaledVector(p.velocity, dt);
          p.rotation.x += p.spin.x * dt;
          p.rotation.y += p.spin.y * dt;
          p.rotation.z += p.spin.z * dt;
          if (p.position.y < groundY) {
            p.position.y = groundY;
            p.rotation.set(-Math.PI / 2, 0, p.rotation.z);
            p.landed = true;
          }
        }
        dummy.position.copy(p.position);
        dummy.rotation.copy(p.rotation);
        dummy.scale.setScalar(fade);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
    }

    if (t > CONFETTI_LIFE && !done.current) {
      done.current = true;
      onDone();
    }
  });

  return (
    <>
      <group ref={giftGroup} position={gift.location}>
        <Gift color={gift.color} size={0.4} rotation={gift.rotation} />
      </group>
      <instancedMesh
        ref={confetti}
        args={[undefined, undefined, CONFETTI_COUNT]}
        // instances are placed in world space, far from the mesh's own origin
        frustumCulled={false}
      >
        <planeGeometry args={[0.09, 0.05]} />
        <meshStandardMaterial side={THREE.DoubleSide} />
      </instancedMesh>
    </>
  );
};

const Gift = ({
  color,
  size,
  rotation,
}: {
  color: string;
  size: number;
  rotation: number;
}) => {
  const box = useRef<THREE.Mesh>(null);
  //@ts-expect-error state is never read
  useFrame((state, delta) => {
    if (box.current) {
      box.current.rotation.y += delta;
    }
  });

  const ribbonLength = size + 0.01;
  const ribbonWidth = size * 0.2;

  return (
    <mesh ref={box} rotation={[0, rotation, 0.5]}>
      <boxGeometry args={[size, size, size]} />
      <meshStandardMaterial color={color} />
      <mesh>
        <boxGeometry args={[ribbonLength, ribbonWidth, ribbonLength]} />
        <meshStandardMaterial color={"white"} />
      </mesh>
      <mesh>
        <boxGeometry args={[ribbonWidth, ribbonLength, ribbonLength]} />
        <meshStandardMaterial color={"white"} />
      </mesh>
    </mesh>
  );
};

const getRandomColor = () => {
  const r = Math.floor(Math.random() * 255);
  const b = Math.floor(Math.random() * 255);
  const g = Math.floor(Math.random() * 255);
  return `rgb(${r},${g},${b})`;
};
