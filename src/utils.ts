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
  snow: THREE.Texture; // one tile per unit of UV, repeat wrapping
};

// Metres of ground one tile of the snow texture covers, on terrain and floor
export const SNOW_TILE = 12;

// What a mesh is, stored on mesh.userData.surface. Roads get no collider
// (they sit on the floor or the terrain); everything else is solid.
export type Surface = "building" | "road" | "terrain";

// A mesh counts as terrain if it's named that way, or if it isn't flat and
// its footprint covers at least this share of the whole site's footprint.
// No single building covers that much; a terrain heightfield covers ~all of it.
const TERRAIN_FOOTPRINT_SHARE = 0.3;

/**
 * Sorts the imported meshes into buildings, roads and terrain and gives each
 * a material. Works in the model's own z-up units, so call it before the
 * group is scaled and rotated into the game world.
 */
export function processImportedGeometry(
  group: THREE.Group,
  textures: Textures
) {
  const snowMaterial = new THREE.MeshStandardMaterial({ map: textures.snow });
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
        setPlanUvs(mesh.geometry, SCALE / SNOW_TILE);
        mesh.material = snowMaterial;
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

/**
 * Overwrites UVs with the plan position (model x, y, as the model is z-up),
 * so a texture tiles at the same size whatever UVs the model came with.
 */
function setPlanUvs(geometry: THREE.BufferGeometry, tilesPerUnit: number) {
  const position = geometry.getAttribute("position");
  const uv = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i++) {
    uv[i * 2] = position.getX(i) * tilesPerUnit;
    uv[i * 2 + 1] = position.getY(i) * tilesPerUnit;
  }
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
}

export type Trimesh = { vertices: Float32Array; indices: Uint32Array };

/** A mesh's triangles in world space, for a physics collider. */
export function worldTrimesh(mesh: THREE.Mesh): Trimesh {
  mesh.updateWorldMatrix(true, false);
  const position = mesh.geometry.getAttribute("position");
  const vertices = new Float32Array(position.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
    vertices[i * 3] = v.x;
    vertices[i * 3 + 1] = v.y;
    vertices[i * 3 + 2] = v.z;
  }
  const index = mesh.geometry.index;
  const indices = index
    ? Uint32Array.from(index.array)
    : Uint32Array.from({ length: position.count }, (_, i) => i);
  return { vertices, indices };
}
