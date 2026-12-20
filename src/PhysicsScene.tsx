import { useKeyboardControls } from "@react-three/drei";
import { Physics } from "@react-three/rapier";
import { useEffect, useState } from "react";
import { Controls } from "./enums";
import { CityScene } from "./CityScene";
import { CarController } from "./CarController";
import * as THREE from "three";

export const PhysicsScene = () => {
  const [sub] = useKeyboardControls<Controls>();
  const [isDebug, setIsDebug] = useState(false);
  const [spawn, setSpawn] = useState<THREE.Vector3>();

  useEffect(() => {
    sub(
      (state) => state.debug,
      (pressed) => {
        if (pressed) {
          setIsDebug(!isDebug);
        }
      }
    );
  }, [isDebug, sub]);

  return (
    <Physics timeStep="vary" debug={isDebug}>
      <CityScene onSpawn={setSpawn} />
      <CarController spawn={spawn} />
    </Physics>
  );
};
