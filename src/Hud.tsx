import { BOOST_MAX, PRESENT_BOOST, useBoost } from "./boost";
import { LAPS, useRace } from "./raceState";

/**
 * Top left: lap and place in a race, and the boost meter. In a race, the
 * countdown and the result at the finish too.
 */
export function Hud({ onRestart }: { onRestart: () => void }) {
  const race = useRace();

  return (
    <>
      <div className="hud-left">
        {race.on && (
          <div className="hud-panel">
            <div>
              Lap {race.lap}/{LAPS}
            </div>
            <div>
              {ordinal(race.place)} of {race.racers}
            </div>
          </div>
        )}
        <BoostMeter />
      </div>
      {race.phase === "countdown" && race.countdown > 0 && (
        <div className="countdown">{race.countdown}</div>
      )}
      {race.go && <div className="countdown">Go</div>}
      {race.phase === "finished" && (
        <div className="race-result">
          <div className="menu" role="status">
            <p>
              You finished {ordinal(race.place)} of {race.racers} in{" "}
              {formatTime(race.time)}.
            </p>
            <button className="primary" onClick={onRestart}>
              Race again
            </button>
          </div>
        </div>
      )}
    </>
  );
}

function BoostMeter() {
  const full = useBoost();
  return (
    <div className="hud-panel hud-boost">
      Boost
      <div
        className="boost-bar"
        // a mark for each present's worth
        style={{ "--chunk": `${(PRESENT_BOOST / BOOST_MAX) * 100}%` } as React.CSSProperties}
      >
        <div style={{ width: `${full * 100}%` }} />
      </div>
    </div>
  );
}

function ordinal(n: number) {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}

// m:ss.s
function formatTime(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const rest = (seconds - minutes * 60).toFixed(1).padStart(4, "0");
  return `${minutes}:${rest}`;
}
