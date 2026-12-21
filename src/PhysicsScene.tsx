import { useKeyboardControls } from "@react-three/drei";
import { Physics, RapierRigidBody } from "@react-three/rapier";
import { useEffect, useRef, useState } from "react";
import { Controls } from "./enums";
import { CityScene } from "./CityScene";
import { CarController } from "./CarController";
import type { CityLayout } from "./layout";
import { onCourse, Progress } from "./raceState";
import { Autopilot, Course, Race } from "./Race";
import { SnowSpray } from "./SnowSpray";
import { Snowfall } from "./Snowfall";
import { ItemsWorld } from "./ItemsWorld";
import { Cinematic } from "./Cinematic";
import { clearItems } from "./items";
import type { Mode } from "./MainMenu";

export const PhysicsScene = ({
  mode,
  paused,
  resets,
  cityVersion,
  onCourse: onHasCourse,
}: {
  mode: Mode;
  paused: boolean;
  resets: number; // each change sends the sled back to the start
  cityVersion: number; // each change reloads the city from Giraffe
  onCourse: (has: boolean) => void; // whether the city has a loop to race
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
  // 1 as the player finishes a lap, fading to 0: see FinishGate
  const flash = useRef(0);
  const course = city?.layout.course;

  useEffect(() => onHasCourse(course !== undefined), [course, onHasCourse]);
  // items left lying from the last race or drive
  useEffect(() => {
    clearItems();
  }, [mode]);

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
    course && mode === "race" && playerProgress.current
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
      <Snowfall sled={playerBody} />
      <ItemsWorld paused={paused} />
      <CarController
        bodyRef={playerBody}
        spawn={city?.layout.spawn}
        paused={paused}
        resets={resets}
        rescue={rescue}
        autopilot={autopilot}
      />
      <Cinematic
        mode={mode}
        paused={paused}
        course={course}
        spawn={city?.layout.spawn}
        sled={playerBody}
      />
      {course && <Course key={`course ${city.id}`} course={course} flash={flash} />}
      {course && mode === "race" && (
        <Race
          key={`race ${city.id}`}
          course={course}
          playerBody={playerBody}
          playerProgress={playerProgress}
          paused={paused}
          round={resets}
          autopilot={autopilot}
          flash={flash}
        />
      )}
    </Physics>
  );
};
