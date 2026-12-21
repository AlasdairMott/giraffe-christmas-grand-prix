import splash from "/splash.svg";
import { useProgress } from "@react-three/drei";
import { Suspense, cloneElement, useEffect, useState } from "react";
import {
  STEPS,
  Status,
  Step,
  hasFailed,
  isLoaded,
  requestModel,
  useLoading,
} from "./loading";

const LABELS: Record<Step, string> = {
  assets: "Textures and models",
  model: "City model from Giraffe",
  parse: "Reading the city model",
  layout: "Placing trees and presents",
  physics: "Building collision",
};

const MARKS: Record<Status, string> = {
  pending: "○",
  active: "●",
  done: "✓",
  failed: "✕",
};

// re-renders every `interval` ms while interval isn't null
const useNow = (interval: number | null) => {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (interval === null) return;
    const id = setInterval(() => setNow(performance.now()), interval);
    return () => clearInterval(id);
  }, [interval]);
  return now;
};

export default function Intro({ children }: { children: JSX.Element }) {
  const [started, setStarted] = useState(false);
  const loading = useLoading();
  // files through three.js's loading manager: textures, models, HDR, audio
  const files = useProgress();
  const now = useNow(loading.status.model === "active" ? 1000 : null);

  // start the model transfer now, alongside the asset downloads
  useEffect(() => {
    requestModel().catch(() => {}); // failures are shown below
  }, []);

  const loaded = isLoaded(loading);
  const failed = hasFailed(loading);
  // without a city you can still drive around, but only by choice
  const canStart = loaded || (failed && loading.status.assets === "done");

  const detail = (step: Step) => {
    const status = loading.status[step];
    if (step === "assets" && status === "active" && files.total > 0) {
      return `${files.loaded} / ${files.total}`;
    }
    if (step === "model" && status === "active" && loading.modelRequestedAt) {
      return `waiting ${Math.floor((now - loading.modelRequestedAt) / 1000)}s`;
    }
    if (step === "model" && status === "done" && loading.modelBytes) {
      return `${(loading.modelBytes / 1e6).toFixed(1)} MB`;
    }
    return "";
  };

  // finished steps, with the asset step counted file by file
  const assetsShare =
    loading.status.assets === "done"
      ? 1
      : files.total > 0
        ? files.loaded / files.total
        : 0;
  const otherSteps = STEPS.filter(
    (step) => step !== "assets" && loading.status[step] === "done"
  ).length;
  const fraction = (assetsShare + otherSteps) / STEPS.length;

  return (
    <>
      <Suspense fallback={null}>
        {cloneElement(children, { started })}
      </Suspense>
      <div className={`fullscreen bg ${started ? "clicked" : ""}`}>
        <div className="splash-container">
          <div className="splash-body">
            <img src={splash} alt="splash" />
            <div className="loading">
              <div className="loading-bar">
                <div style={{ width: `${fraction * 100}%` }} />
              </div>
              <ol className="loading-steps">
                {STEPS.map((step) => (
                  <li key={step} className={loading.status[step]}>
                    <span>{MARKS[loading.status[step]]}</span>
                    <span>{LABELS[step]}</span>
                    <span className="detail">{detail(step)}</span>
                  </li>
                ))}
              </ol>
              {failed && <p className="loading-error">{loading.error}</p>}
              <button
                className="start-button"
                disabled={!canStart}
                onClick={() => setStarted(true)}
              >
                {loaded ? "Start" : failed ? "Start without the city" : "Loading"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
