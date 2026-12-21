import { canFullscreen, useIsFullscreen } from "./fullscreen";
import { LAPS, OPPONENTS } from "./raceState";

export type MenuView = "closed" | "pause" | "help";

const controls = (racing: boolean): [string, string][] => [
  ["W or ↑", "Forward"],
  ["S or ↓", "Brake, then reverse"],
  ["A D or ← →", "Steer"],
  ["Shift", "Boost"],
  ["Space", "Jump"],
  ["R", racing ? "Back on the road" : "Back to start"],
  ["F", "Fullscreen"],
  ["Esc", "Pause"],
  ["H", "This help"],
];

export function PauseMenu({
  view,
  setView,
  racing,
  onReset,
  onFullscreen,
  onReloadCity,
}: {
  view: "pause" | "help";
  setView: (view: MenuView) => void;
  racing: boolean; // laps of a drawn loop, rather than driving freely
  onReset: () => void;
  onFullscreen: () => void;
  onReloadCity?: () => void; // undefined while a reload is running
}) {
  const isFullscreen = useIsFullscreen();

  return (
    <div className="menu-backdrop">
      {view === "pause" ? (
        <div className="menu" role="dialog" aria-label="Paused">
          <h2>Paused</h2>
          <button className="primary" autoFocus onClick={() => setView("closed")}>
            Resume
          </button>
          <button onClick={onReset}>
            {racing ? "Restart race" : "Back to start"}
          </button>
          <button onClick={onReloadCity} disabled={!onReloadCity}>
            {onReloadCity ? "Reload city from Giraffe" : "Reloading city"}
          </button>
          <button onClick={onFullscreen} disabled={!canFullscreen()}>
            {isFullscreen ? "Exit fullscreen" : "Fullscreen"}
          </button>
          <button onClick={() => setView("help")}>Help</button>
          {!canFullscreen() && (
            <p className="menu-note">
              The page this game is shown in doesn't allow fullscreen.
            </p>
          )}
        </div>
      ) : (
        <div className="menu" role="dialog" aria-label="Help">
          <h2>Help</h2>
          {racing ? (
            <p>
              Race {LAPS} laps of the road you drew, against {OPPONENTS} other
              sleds. Collect presents on the way.
            </p>
          ) : (
            <p>
              Drive around the city and collect the presents. Draw a road in
              Giraffe that ends where it starts, reload, and you can race laps
              of it.
            </p>
          )}
          <dl className="controls">
            {controls(racing).map(([keys, action]) => (
              <div key={keys}>
                <dt>{keys}</dt>
                <dd>{action}</dd>
              </div>
            ))}
          </dl>
          <button className="primary" autoFocus onClick={() => setView("pause")}>
            Back
          </button>
        </div>
      )}
    </div>
  );
}

export function PauseButton({ onClick }: { onClick: () => void }) {
  return (
    <button className="pause-button" aria-label="Pause" onClick={onClick}>
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
        <rect x="3" y="2" width="3.5" height="12" rx="1" fill="currentColor" />
        <rect x="9.5" y="2" width="3.5" height="12" rx="1" fill="currentColor" />
      </svg>
    </button>
  );
}
