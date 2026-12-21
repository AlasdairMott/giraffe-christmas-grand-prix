import splash from "/splash.svg";
import { CLASSES, EngineClass, useEngineClass } from "./engineClass";
import { useRaceNote } from "./raceState";

/**
 * menu: the main menu, over the camera circling the course. race: laps
 * against the other sleds. explore: driving round freely, with no laps.
 */
export type Mode = "menu" | "race" | "explore";

/**
 * The logo, a race at each engine class, and Explore. The class raced last
 * has the keyboard focus. Without a loop to race, only Explore, and why
 * there's no race.
 */
export function MainMenu({
  hasCourse,
  onRace,
  onExplore,
}: {
  hasCourse: boolean;
  onRace: (engineClass: EngineClass) => void;
  onExplore: () => void;
}) {
  const chosen = useEngineClass();
  const note = useRaceNote();

  return (
    <div className="title">
      <img className="title-logo" src={splash} alt="Giraffe Grand Prix" />
      <div className="title-menu">
        <div className="title-options">
          {hasCourse && (
            <div className="title-race">
              <div className="outlined title-label">Race</div>
              <div className="title-classes" role="group" aria-label="Race">
                {CLASSES.map((option) => (
                  <button
                    key={option}
                    className="bubble"
                    autoFocus={option === chosen}
                    onClick={() => onRace(option)}
                  >
                    <span className="outlined">{option}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <button className="bubble" autoFocus={!hasCourse} onClick={onExplore}>
            <span className="outlined">Explore</span>
          </button>
        </div>
        {!hasCourse && note && <p className="outlined title-note">{note}</p>}
      </div>
    </div>
  );
}
