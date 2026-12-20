import { Plane, useTexture } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { CuboidCollider, RigidBody } from "@react-three/rapier";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import {
  formatTexture,
  getBuildingTextureUrls,
  isMesh,
  loader,
  processImportedGeometry,
} from "./utils";
import { rpc } from "@gi-nx/iframe-sdk";

export const SCALE = 15;

export const CityScene = () => {
  const [gltfData, setGltfData] = useState<THREE.Mesh[]>(); // State to hold GLB data
  const [bboxScene, setBboxScene] = useState<THREE.Box3>();

  const textures = {
    highrise: useTexture(getBuildingTextureUrls()).map((t) =>
      formatTexture(t, 1.0)
    ),
    road: formatTexture(useTexture(["./road.jpg"])[0], 1),
    snow: formatTexture(useTexture(["./snow.jpg"])[0], 100),
  };

  useEffect(() => {
    rpc.invoke("getGltf").then((raw) => {
      loader.parse(raw, "", (gltf) => {
        const meshes: THREE.Mesh[] = [];
        gltf.scene.traverse((child) => {
          if (isMesh(child)) {
            meshes.push(child);
          }
        });

        const group = new THREE.Group();
        group.add(...meshes);

        processImportedGeometry(group, textures);

        setGltfData(meshes);

        const sceneBox = new THREE.Box3().setFromObject(group);

        setBboxScene(sceneBox);
      });
    });
  }, []);

  return (
    <>
      {gltfData && (
        <>
          <group scale={SCALE} rotation={[-Math.PI / 2, 0, 0]}>
            {gltfData.map((mesh, index) => {
              if (mesh.userData.isRoad === true) {
                return (
                  <primitive
                    key={index}
                    object={mesh}
                    castShadow
                    receiveShadow
                  />
                );
              } else {
                return (
                  <RigidBody
                    key={index}
                    type="fixed"
                    colliders="trimesh"
                    // friction={1.0}
                  >
                    <primitive object={mesh} castShadow receiveShadow />
                  </RigidBody>
                );
              }
            })}
          </group>
        </>
      )}
      <RigidBody type="fixed" colliders={false}>
        {/* A 20m-deep slab with its top at y=0, not a hull of the flat plane.
            Physics steps by frame time (up to 0.5s at once), so on a slow frame
            the falling sled moves metres in one step and passes straight
            through a zero-thickness floor. */}
        <CuboidCollider
          args={[500, 10, 500]}
          position={[0, -10, 0]}
          friction={0.5}
          restitution={0.5}
        />
        <Plane
          position={[0, 0, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          castShadow={false}
          receiveShadow={false}
          args={[1000, 1000]}
        >
          <meshStandardMaterial
            color="#ffffff"
            polygonOffset
            polygonOffsetFactor={10}
            map={textures.snow}
          />
        </Plane>
      </RigidBody>
      {/* <RigidBody>
        
      </RigidBody> */}
      {bboxScene && <Gifts numberOfGifts={200} bboxScene={bboxScene} />}
    </>
  );
};

type Gift = {
  color: string;
  location: THREE.Vector3;
  index: number;
  rotation: number;
};

const bellSound = new Audio("/bell.mp3");
// bellSound.volume = 1.0;

const Gifts = ({
  numberOfGifts,
  bboxScene,
}: {
  numberOfGifts: number;
  bboxScene: THREE.Box3;
}) => {
  const [giftLocations, setGiftLocations] = useState<Gift[]>([]);
  const [collected, setCollected] = useState<CollectedGift[]>([]);
  // const bellSoundRef = useRef<THREE.PositionalAudio>(null);

  useEffect(() => {
    const locations: Gift[] = [];

    const getRandomVector = () => {
      const x =
        (THREE.MathUtils.randFloat(bboxScene.min.x, bboxScene.max.x) * SCALE) /
        2;
      const z =
        (THREE.MathUtils.randFloat(bboxScene.min.z, bboxScene.max.z) * SCALE) /
        2;
      return new THREE.Vector3(x, 0.4, z);
    };

    for (let i = 0; i < numberOfGifts; i++) {
      locations.push({
        color: getRandomColor(),
        location: getRandomVector(),
        index: i,
        rotation: Math.random() * Math.PI * 2,
      });
    }
    setGiftLocations(locations);
  }, [bboxScene, numberOfGifts]);

  // for each location render a mesh and a collider
  return (
    <>
      {giftLocations.map((gift) => {
        return (
          <group key={gift.index} position={gift.location}>
            {/* <PositionalAudio ref={bellSoundRef} url="/bell.mp3" /> */}
            <CuboidCollider
              sensor
              onIntersectionEnter={({ other }) => {
                // console.log(`entered gift ${gift.index}`);
                // bellSoundRef.current?.play();

                // if bellSOund is already playing, stop it and play again
                bellSound.pause();
                bellSound.currentTime = 0;
                bellSound.play();

                setGiftLocations((giftLocations) =>
                  giftLocations.filter((g) => g.index !== gift.index)
                );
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
          if (p.position.y < 0.01) {
            p.position.y = 0.01;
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
