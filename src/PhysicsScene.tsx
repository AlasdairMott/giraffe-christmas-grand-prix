import { useKeyboardControls } from "@react-three/drei";
import { Physics, RapierRigidBody } from "@react-three/rapier";
import { useEffect, useRef, useState } from "react";
import { Controls } from "./enums";
import { CityScene } from "./CityScene";
import { CarController } from "./CarController";
import type { CityLayout } from "./layout";
import { onCourse, Progress } from "./raceState";
import { Autopilot, Race } from "./Race";
import { SnowSpray } from "./SnowSpray";
import { Snowfall } from "./Snowfall";
import { ItemsWorld } from "./ItemsWorld";

export const PhysicsScene = ({
  started,
  paused,
  resets,
  cityVersion,
}: {
  started: boolean; // the splash has gone
  paused: boolean;
  resets: number; // each change sends the sled back to the start
  cityVersion: number; // each change reloads the city from Giraffe
}) => {
  const [sub] = useKeyboardControls<Controls>();
  const [isDebug, setIsDebug] = useState(false);
  // the latest city's layout, and how many there have been: a new one
  // starts a new race
  const [city, setCity] = useState<{ layout: CityLayout; id: number }>();
  const playerBody = useRef<RapierRigidBody>(null);
  const playerProgress = useRef<Progress>();
  // set by the race: drives the player's sled after the finish
  const autopilot = useRef<Autopilot>();
  const course = city?.layout.course;

  useEffect(
    () =>
      sub(
        (state) => state.debug,
        (pressed) => {
          if (pressed) {
            setIsDebug(!isDebug);
          }
        }
      ),
    [isDebug, sub]
  );

  // in a race, back on the road where the player left it
  const rescue = () =>
    course && playerProgress.current
      ? onCourse(course.loop, playerProgress.current.s)
      : undefined;

  return (
    <Physics timeStep="vary" debug={isDebug} paused={paused}>
      <CityScene
        onLayout={(layout) =>
          setCity((last) => ({ layout, id: (last?.id ?? 0) + 1 }))
        }
        version={cityVersion}
        round={resets}
      />
      <SnowSpray paused={paused} />
      <Snowfall />
      <ItemsWorld paused={paused} />
      <CarController
        bodyRef={playerBody}
        spawn={city?.layout.spawn}
        paused={paused}
        resets={resets}
        rescue={rescue}
        autopilot={autopilot}
      />
      {course && (
        <Race
          key={city.id}
          course={course}
          playerBody={playerBody}
          playerProgress={playerProgress}
          started={started}
          paused={paused}
          round={resets}
          autopilot={autopilot}
        />
      )}
    </Physics>
  );
};
