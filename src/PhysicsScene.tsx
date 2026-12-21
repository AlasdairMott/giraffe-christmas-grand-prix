import { useKeyboardControls } from "@react-three/drei";
import { Physics } from "@react-three/rapier";
import { useEffect, useState } from "react";
import { Controls } from "./enums";
import { CityScene } from "./CityScene";
import { CarController } from "./CarController";
import type { Placement } from "./layout";

export const PhysicsScene = ({
  paused,
  resets,
  cityVersion,
}: {
  paused: boolean;
  resets: number; // each change sends the sled back to the start
  cityVersion: number; // each change reloads the city from Giraffe
}) => {
  const [sub] = useKeyboardControls<Controls>();
  const [isDebug, setIsDebug] = useState(false);
  const [spawn, setSpawn] = useState<Placement>();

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
    <Physics timeStep="vary" debug={isDebug} paused={paused}>
      <CityScene onSpawn={setSpawn} version={cityVersion} />
      <CarController spawn={spawn} paused={paused} resets={resets} />
    </Physics>
  );
};
