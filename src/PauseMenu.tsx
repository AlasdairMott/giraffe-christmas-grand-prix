import { CLASSES, EngineClass, useEngineClass } from "./engineClass";
import { canFullscreen, useIsFullscreen } from "./fullscreen";
import { FILTERS, setGraphics, useGraphics } from "./graphics";
import type { Mode } from "./MainMenu";
import { LAPS, OPPONENTS, useRaceNote } from "./raceState";

export type MenuView = "closed" | "pause" | "help" | "graphics";

const controls = (racing: boolean): [string, string][] => [
  ["W or ↑", "Forward"],
  ["S or ↓", "Brake, then reverse"],
  ["A D or ← →", "Steer"],
  ["E or Shift", "Use your item"],
  ["Space", "Hop; hold while steering to drift"],
  ["R", racing ? "Back on the road" : "Back to start"],
  ["F", "Fullscreen"],
  ["Esc", "Pause"],
  ["H", "This help"],
];

/**
 * Paused in a race or exploring, or the options from the main menu (which
 * has the class and nothing to restart).
 */
export function PauseMenu({
  view,
  setView,
  mode,
  hasCourse,
  racing,
  onReset,
  onMainMenu,
  onClass,
  onFullscreen,
  onReloadCity,
}: {
  view: Exclude<MenuView, "closed">;
  setView: (view: MenuView) => void;
  mode: Mode;
  hasCourse: boolean; // the city has a loop to race
  racing: boolean; // laps of a drawn loop, rather than driving freely
  onReset: () => void;
  onMainMenu: () => void;
  onClass: (engineClass: EngineClass) => void; // in a race, restarts it
  onFullscreen: () => void;
  onReloadCity?: () => void; // undefined while a reload is running
}) {
  const isFullscreen = useIsFullscreen();
  const raceNote = useRaceNote();
  const inMenu = mode === "menu";
  const title = inMenu ? "Options" : "Paused";

  return (
    <div className="menu-backdrop">
      {view === "pause" ? (
        <div className="menu" role="dialog" aria-label={title}>
          <h2>{title}</h2>
          <button className="primary" autoFocus onClick={() => setView("closed")}>
            {inMenu ? "Back" : "Resume"}
          </button>
          {!inMenu && (
            <>
              <button onClick={onReset}>
                {racing ? "Restart race" : "Back to start"}
              </button>
              <button onClick={onMainMenu}>Main menu</button>
              <p>Class</p>
              <ClassChoice onPick={onClass} />
              {racing && (
                <p className="menu-note">
                  Picking another class restarts the race.
                </p>
              )}
            </>
          )}
          <button onClick={onReloadCity} disabled={!onReloadCity}>
            {onReloadCity ? "Reload city from Giraffe" : "Reloading city"}
          </button>
          <button onClick={onFullscreen} disabled={!canFullscreen()}>
            {isFullscreen ? "Exit fullscreen" : "Fullscreen"}
          </button>
          <button onClick={() => setView("graphics")}>Graphics</button>
          <button onClick={() => setView("help")}>Help</button>
          {!canFullscreen() && (
            <p className="menu-note">
              The page this game is shown in doesn't allow fullscreen.
            </p>
          )}
          {/* which loop is raced, or why there isn't one */}
          {raceNote && !(hasCourse && mode === "explore") && (
            <p className="menu-note">{raceNote}</p>
          )}
          <p className="menu-note">{buildStamp()}</p>
        </div>
      ) : view === "graphics" ? (
        <Graphics onBack={() => setView("pause")} />
      ) : (
        <div className="menu" role="dialog" aria-label="Help">
          <h2>Help</h2>
          {hasCourse && mode !== "explore" ? (
            <p>
              Race {LAPS} laps of the road you drew, against {OPPONENTS} other
              sleds. Press forward in the last half second before Go for a
              fast start; any earlier and you stall. Drive through a present to get an item: a boost, a
              snowball, a lump of coal to drop behind you, a snowman to drop
              that bursts when it's hit, spinning out everyone near, a candy cane that
              chases the sled in front, or a cracker that spins out anyone
              close by. Far behind, you might get Santa's sleigh, which flies
              you up the track. You hold one at a time, and the other sleds
              use them too. The red pads on the straights boost you, and so does
              following close behind another sled until the wind streaks
              fill. Hold Space while steering to drift: the sparks go from
              gold to blue, and letting go then boosts you. Off the road and
              in the sea you go slower.
            </p>
          ) : (
            <p>
              Drive around the city and collect the presents. Each one gives
              you an item.{" "}
              {hasCourse
                ? "Go back to the main menu to race laps of the road you drew."
                : `Draw a road in Giraffe that ends where it starts, reload,
                  and you can race laps of it.`}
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

function Graphics({ onBack }: { onBack: () => void }) {
  const { filter, vignette } = useGraphics();
  return (
    <div className="menu" role="dialog" aria-label="Graphics">
      <h2>Graphics</h2>
      <p>Colours</p>
      <div className="menu-choice" role="group" aria-label="Colours">
        {FILTERS.map((option) => (
          <button
            key={option}
            aria-pressed={filter === option}
            onClick={() => setGraphics({ filter: option })}
          >
            {option === "off" ? "All" : option}
          </button>
        ))}
      </div>
      <p className="menu-note">
        16 and 32 colours are dithered, and drawn with bigger pixels: about
        240 and 480 rows.
      </p>
      <button
        aria-pressed={vignette}
        onClick={() => setGraphics({ vignette: !vignette })}
      >
        Vignette: {vignette ? "on" : "off"}
      </button>
      <button className="primary" autoFocus onClick={onBack}>
        Back
      </button>
    </div>
  );
}

// which version is running: the commit and when it was built
function buildStamp() {
  const time = new Date(__BUILD_TIME__).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  return import.meta.env.DEV
    ? `Dev server on ${__BUILD_COMMIT__}, started ${time}`
    : `Build ${__BUILD_COMMIT__}, ${time}`;
}

/** The engine classes side by side, the one chosen pressed (engineClass.ts). */
export function ClassChoice({
  onPick,
}: {
  onPick: (engineClass: EngineClass) => void; // only for another class
}) {
  const chosen = useEngineClass();
  return (
    <div className="menu-choice" role="group" aria-label="Class">
      {CLASSES.map((option) => (
        <button
          key={option}
          aria-pressed={option === chosen}
          onClick={() => option !== chosen && onPick(option)}
        >
          {option}
        </button>
      ))}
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
