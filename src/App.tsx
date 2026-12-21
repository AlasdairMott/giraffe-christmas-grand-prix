import {
  Environment,
  KeyboardControls,
  KeyboardControlsEntry,
  PositionalAudio,
  useKeyboardControls,
} from "@react-three/drei";
import { Canvas, useLoader } from "@react-three/fiber";
import { Suspense, useEffect, useMemo, useState } from "react";
import "./App.css";
import { PhysicsScene } from "./PhysicsScene";
import Intro from "./Splash";
import { Controls } from "./enums";
import { setStep } from "./loading";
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
      { name: Controls.shift, keys: ["Shift"] },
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

function App({ started = false }: { started?: boolean }) {
  const [sub] = useKeyboardControls<Controls>();
  const [showSplash, setShowSplash] = useState(true);

  useEffect(() => {
    sub(
      (state) => state.help,
      (pressed) => {
        if (pressed) {
          setShowSplash(!showSplash);
        }
      }
    );
    sub(
      (state) => state.fullscreen,
      (pressed) => {
        if (pressed) {
          console.log("fullscreen");
          document.body.requestFullscreen();
        }
      }
    );
  }, [showSplash, sub]);

  return (
    <>
      <Canvas
        shadows
        camera={{ position: [10, 12, 12], fov: 25 }}
        style={{ width: "100vw", height: "100vh", background: "#def5ff" }}
      >
        {/* Everything that loads sits in this one boundary, so its
            children mount together once the last file arrives */}
        <Suspense fallback={null}>
          <PhysicsScene />
          <Environment preset="forest" background={false} />
          <Music playing={started} />
          <AssetsLoaded />
        </Suspense>
      </Canvas>
    </>
  );
}

const MUSIC_URL = "/music.mp3";

// Loads the music with the other assets, so starting doesn't wait on it;
// PositionalAudio then finds it in useLoader's cache.
function Music({ playing }: { playing: boolean }) {
  useLoader(THREE.AudioLoader, MUSIC_URL);
  return playing ? (
    <PositionalAudio autoplay url={MUSIC_URL} distance={100} loop />
  ) : null;
}

function AssetsLoaded() {
  useEffect(() => setStep("assets", "done"), []);
  return null;
}

export default WrappedApp;
