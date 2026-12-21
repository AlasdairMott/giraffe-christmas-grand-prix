import {
  Environment,
  KeyboardControls,
  KeyboardControlsEntry,
  useKeyboardControls,
} from "@react-three/drei";
import { Canvas, useLoader } from "@react-three/fiber";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import "./App.css";
import { PhysicsScene } from "./PhysicsScene";
import Intro from "./Splash";
import { CityReload } from "./CityReload";
import { Controls } from "./enums";
import { toggleFullscreen } from "./fullscreen";
import { CITY_STEPS, setStep, useLoading } from "./loading";
import { MenuView, PauseButton, PauseMenu } from "./PauseMenu";
import { MainMenu, Mode } from "./MainMenu";
import { setEngineClass } from "./engineClass";
import { useRace } from "./raceState";
import { Hud } from "./Hud";
import { FOG_DENSITY, SKY, useCanvasDpr, useGraphics } from "./graphics";
import { Post } from "./Post";
import { playMusic } from "./sfx";
import * as THREE from "three";

export function WrappedApp() {
  const map = useMemo<KeyboardControlsEntry<Controls>[]>(
    () => [
      { name: Controls.forward, keys: ["ArrowUp", "KeyW"] },
      { name: Controls.back, keys: ["ArrowDown", "KeyS"] },
      { name: Controls.left, keys: ["ArrowLeft", "KeyA"] },
      { name: Controls.right, keys: ["ArrowRight", "KeyD"] },
      { name: Controls.jump, keys: ["Space"] },
      { name: Controls.reset, keys: ["KeyR"] },
      { name: Controls.item, keys: ["KeyE", "Shift"] },
      { name: Controls.o, keys: ["KeyO"] },
      { name: Controls.p, keys: ["KeyP"] },
      { name: Controls.h, keys: ["KeyH"] },
      { name: Controls.enter, keys: ["Enter", "NumpadEnter"] },
      { name: Controls.fullscreen, keys: ["KeyF"] },
    ],
    []
  );

  return (
    <KeyboardControls map={map}>
      <Intro>
        <App />
      </Intro>
    </KeyboardControls>
  );
}

// started: Begin has been pressed on the splash
function App({ started = false }: { started?: boolean }) {
  const [sub] = useKeyboardControls<Controls>();
  const [mode, setMode] = useState<Mode>("menu");
  // the pause menu, over any mode
  const [menu, setMenu] = useState<MenuView>("closed");
  const paused = menu !== "closed";
  // whether the city has a loop to race
  const [hasCourse, setHasCourse] = useState(false);
  // bumped to send the sled back to the start
  const [resets, setResets] = useState(0);
  // bumped to load the city again from Giraffe
  const [cityVersion, setCityVersion] = useState(0);
  const loading = useLoading();
  const reloading =
    cityVersion > 0 &&
    CITY_STEPS.some((step) =>
      ["pending", "active"].includes(loading.status[step])
    );
  const racing = useRace().on;
  const { filter } = useGraphics();
  const dpr = useCanvasDpr(filter);
  const restart = () => setResets((n) => n + 1);
  // each mode starts with the sled back on the grid, or at the start
  const play = (next: Mode) => {
    restart();
    setMode(next);
    setMenu("closed");
  };
  const reloadCity = () => {
    setCityVersion((n) => n + 1);
    play("menu");
  };
  // set while our own toggle is leaving fullscreen, so that doesn't pause
  const leavingFullscreen = useRef(false);

  const fullscreen = () => {
    leavingFullscreen.current = document.fullscreenElement !== null;
    toggleFullscreen();
  };
  const fullscreenRef = useRef(fullscreen);
  fullscreenRef.current = fullscreen;

  useEffect(() => {
    if (!started) return;
    const onKeyDown = (event: KeyboardEvent) => {
      // in fullscreen the browser uses Escape to leave it, and the page
      // usually never sees the key; onFullscreenChange pauses instead
      if (event.key === "Escape" && !event.repeat && !document.fullscreenElement) {
        setMenu((view) => (view === "closed" ? "pause" : "closed"));
      }
    };
    const onFullscreenChange = () => {
      if (!document.fullscreenElement && !leavingFullscreen.current) {
        setMenu((view) => (view === "closed" ? "pause" : view));
      }
      leavingFullscreen.current = false;
    };
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("fullscreenchange", onFullscreenChange);
    const unsubscribes = [
      sub(
        (state) => state.help,
        (pressed) => {
          if (pressed) {
            setMenu((view) => (view === "help" ? "closed" : "help"));
          }
        }
      ),
      sub(
        (state) => state.fullscreen,
        (pressed) => {
          if (pressed) {
            fullscreenRef.current();
          }
        }
      ),
    ];
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      unsubscribes.forEach((unsubscribe) => unsubscribe());
    };
  }, [started, sub]);

  return (
    <>
      <Canvas
        shadows
        dpr={dpr}
        camera={{ position: [10, 12, 12], fov: 25 }}
        style={{
          width: "100vw",
          height: "100vh",
          background: SKY,
          // with a palette on, the canvas draws few pixels; keep them square
          imageRendering: filter === "off" ? "auto" : "pixelated",
        }}
      >
        {/* Mixed in after tone mapping, so it fades to exactly the sky;
            Post does the same itself when it's on */}
        <fogExp2 attach="fog" args={[SKY, FOG_DENSITY]} />
        {/* Everything that loads sits in this one boundary, so its
            children mount together once the last file arrives */}
        <Suspense fallback={null}>
          <PhysicsScene
            mode={mode}
            paused={paused}
            resets={resets}
            cityVersion={cityVersion}
            onCourse={setHasCourse}
          />
          <Environment preset="forest" background={false} />
          <Music playing={started} />
          <AssetsLoaded />
        </Suspense>
        <Post />
      </Canvas>
      {started && !paused && (
        <>
          <PauseButton onClick={() => setMenu("pause")} />
          <CityReload version={cityVersion} onReload={reloadCity} />
          {mode === "menu" ? (
            <MainMenu
              hasCourse={hasCourse}
              onRace={(engineClass) => {
                setEngineClass(engineClass);
                play("race");
              }}
              onExplore={() => play("explore")}
            />
          ) : (
            <Hud onRestart={restart} onMainMenu={() => play("menu")} />
          )}
        </>
      )}
      {paused && (
        <PauseMenu
          view={menu}
          setView={setMenu}
          mode={mode}
          hasCourse={hasCourse}
          racing={racing}
          onReset={() => {
            restart();
            setMenu("closed");
          }}
          onMainMenu={() => play("menu")}
          onClass={(engineClass) => {
            setEngineClass(engineClass);
            if (racing) {
              restart();
              setMenu("closed");
            }
          }}
          onFullscreen={fullscreen}
          onReloadCity={reloading ? undefined : reloadCity}
        />
      )}
    </>
  );
}

const MUSIC_URL = "/music.mp3";

// Loads the music with the other assets, so starting doesn't wait on it.
// It plays as it is, not from anywhere in the world.
function Music({ playing }: { playing: boolean }) {
  const buffer = useLoader(THREE.AudioLoader, MUSIC_URL);
  useEffect(() => (playing ? playMusic(buffer) : undefined), [playing, buffer]);
  return null;
}

function AssetsLoaded() {
  useEffect(() => setStep("assets", "done"), []);
  return null;
}

export default WrappedApp;
