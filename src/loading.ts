import { rpc } from "@gi-nx/iframe-sdk";
import { useSyncExternalStore } from "react";

// What the splash screen shows while the game loads. The steps, in order:
//   assets   textures, models, lighting and music (loaded in parallel with
//            the model request)
//   model    the city model, sent by Giraffe over postMessage
//   parse    reading the model into meshes
//   layout   placing the sled, trees, ramps and presents on it
//   physics  building collision for every building and the terrain
// Each one is pending, active, done or failed. The game can start once
// every step is done.

export type Step = "assets" | "model" | "parse" | "layout" | "physics";
export type Status = "pending" | "active" | "done" | "failed";

export const STEPS: Step[] = ["assets", "model", "parse", "layout", "physics"];

export const LABELS: Record<Step, string> = {
  assets: "Textures and models",
  model: "City model from Giraffe",
  parse: "Reading the city model",
  layout: "Placing trees and presents",
  physics: "Building collision",
};

// the steps that run again when the city is reloaded
export const CITY_STEPS: Step[] = ["model", "parse", "layout", "physics"];

type LoadingState = {
  status: Record<Step, Status>;
  modelRequestedAt?: number; // ms, for the "waiting 4s" counter
  modelBytes?: number;
  error?: string;
};

let state: LoadingState = {
  status: {
    assets: "active",
    model: "pending",
    parse: "pending",
    layout: "pending",
    physics: "pending",
  },
};
const listeners = new Set<() => void>();

const update = (patch: Partial<LoadingState>) => {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
};

export const setStep = (step: Step, status: Status, error?: string) =>
  update({
    status: { ...state.status, [step]: status },
    ...(error ? { error } : {}),
  });

export const useLoading = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state
  );

export const isLoaded = (s: LoadingState) =>
  STEPS.every((step) => s.status[step] === "done");
export const hasFailed = (s: LoadingState) =>
  STEPS.some((step) => s.status[step] === "failed");

// Asks Giraffe for the city model once; later calls share the same request.
// Called as soon as the page mounts so the transfer overlaps asset loading.
// fresh: ask again (the drawing changed), and reset the city steps.
let modelRequest: Promise<string | ArrayBuffer> | undefined;
export const requestModel = (fresh = false) => {
  if (fresh) {
    modelRequest = undefined;
    update({
      status: {
        ...state.status,
        ...Object.fromEntries(CITY_STEPS.map((step) => [step, "pending"])),
      },
      error: undefined,
    });
  }
  modelRequest ??= (async () => {
    update({ modelRequestedAt: performance.now() });
    setStep("model", "active");
    try {
      // glTF JSON (buffers inline as base64) from Giraffe now; binary
      // .glb from older versions and the test page
      const raw = (await rpc.invoke("getGltf")) as string | ArrayBuffer;
      // a JSON glTF is ASCII, so its length is its size in bytes
      update({ modelBytes: typeof raw === "string" ? raw.length : raw.byteLength });
      setStep("model", "done");
      return raw;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      // what the SDK says when nothing on the other end handles the call
      const outsideGiraffe = /not registered/i.test(message);
      setStep(
        "model",
        "failed",
        outsideGiraffe
          ? "Giraffe didn't answer. The city comes from Giraffe, so open this inside a Giraffe project."
          : message
      );
      throw e;
    }
  })();
  return modelRequest;
};

// Resolves after the browser has painted, so a step's label is on screen
// before the next blocking piece of work starts.
export const nextPaint = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => setTimeout(resolve, 0))
  );
