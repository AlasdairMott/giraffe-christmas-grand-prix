import { useDrawingChanged } from "./giraffe";
import { CITY_STEPS, LABELS, useLoading } from "./loading";

/**
 * Top right, beside the pause button: offers a reload when the drawing in
 * Giraffe has changed, then shows how the reload is going.
 * version: how many reloads have been asked for (0 before the first).
 */
export function CityReload({
  version,
  onReload,
}: {
  version: number;
  onReload: () => void;
}) {
  const loading = useLoading();
  const changed = useDrawingChanged();
  const failed = CITY_STEPS.some((step) => loading.status[step] === "failed");
  const next = CITY_STEPS.find((step) => loading.status[step] !== "done");

  if (version > 0 && failed) {
    return (
      <div className="hud-status">
        Reload failed: {loading.error}
        <button onClick={onReload}>Try again</button>
      </div>
    );
  }
  if (version > 0 && next) {
    return <div className="hud-status">Reloading: {LABELS[next]}</div>;
  }
  if (changed) {
    return (
      <button className="hud-reload" onClick={onReload}>
        Reload city
      </button>
    );
  }
  return null;
}
