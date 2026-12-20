import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { SCALE } from "./CityScene";

export const getBuildingTextureUrls = () => {
  const name = "./highrise/highrise";
  const fileExtension = "jpeg";
  const numberOfTextures = 11;
  const textureUrls = [];
  for (let i = 1; i <= numberOfTextures; i++) {
    textureUrls.push(`${name}${i}.${fileExtension}`);
  }
  return textureUrls;
};

export const isMesh = (child: THREE.Object3D): child is THREE.Mesh => {
  return child instanceof THREE.Mesh;
};

export const loader = new GLTFLoader();
const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath("/examples/jsm/libs/draco/");
loader.setDRACOLoader(dracoLoader);

export const formatTexture = (texture: THREE.Texture, size: number) => {
  texture.repeat.set(size, size);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  return texture;
};

type Textures = {
  highrise: THREE.Texture[];
  road: THREE.Texture;
};

// What a mesh is, stored on mesh.userData.surface. Roads get no collider
// (they sit on the floor or the terrain); everything else is solid.
export type Surface = "building" | "road" | "terrain";

// A mesh counts as terrain if it's named that way, or if it isn't flat and
// its footprint covers at least this share of the whole site's footprint.
// No single building covers that much; a terrain heightfield covers ~all of it.
const TERRAIN_FOOTPRINT_SHARE = 0.3;

const SNOW_MATERIAL = new THREE.MeshStandardMaterial({ color: "#f2f5fa" });

/**
 * Sorts the imported meshes into buildings, roads and terrain and gives each
 * a material. Works in the model's own z-up units, so call it before the
 * group is scaled and rotated into the game world.
 */
export function processImportedGeometry(
  group: THREE.Group,
  textures: Textures
) {
  const highRiseMaterials = textures.highrise.map(
    (texture) =>
      new THREE.MeshStandardMaterial({
        map: texture,
      })
  );

  // footprint is x by y here, because the model is z-up
  const footprint = (box: THREE.Box3) =>
    (box.max.x - box.min.x) * (box.max.y - box.min.y);
  const siteFootprint = footprint(new THREE.Box3().setFromObject(group));

  const counts = { building: 0, road: 0, terrain: 0, instanced: 0 };

  group.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      const mesh = child as THREE.Mesh;
      mesh.castShadow = true;
      mesh.receiveShadow = true;

      mesh.geometry.computeBoundingBox();
      mesh.geometry.computeVertexNormals();

      const bbox = mesh.geometry.boundingBox!;
      const height = (bbox.max.z - bbox.min.z) * SCALE;

      if (
        (mesh as THREE.InstancedMesh).isInstancedMesh ||
        mesh instanceof THREE.InstancedMesh ||
        mesh.userData["instanceIxToFeatureMap"] !== undefined ||
        mesh.name.includes("instance")
      ) {
        counts.instanced++;
        return;
      }

      const share =
        footprint(new THREE.Box3().setFromObject(mesh)) / siteFootprint;
      let surface: Surface;
      if (
        /terrain/i.test(mesh.name) ||
        (height > 0.5 && share >= TERRAIN_FOOTPRINT_SHARE)
      ) {
        surface = "terrain";
        mesh.material = SNOW_MATERIAL;
      } else if (height > 0.5) {
        surface = "building";
        if (height < 5) {
          mesh.material = new THREE.MeshStandardMaterial({
            color: "#0f0f0f",
            map: textures.road,
          });
        } else {
          const material =
            highRiseMaterials[
              Math.floor(Math.random() * highRiseMaterials.length)
            ];
          mesh.material = material;
        }
      } else {
        surface = "road";
        mesh.material = new THREE.MeshStandardMaterial({
          color: height < 0.2 ? "#555555" : "#aaaaaa",
          map: textures.road,
        });
      }
      mesh.userData.surface = surface;
      counts[surface]++;
    }
  });

  // one line to check the sorting against what's in the Giraffe project
  console.info("city meshes:", counts);
}
