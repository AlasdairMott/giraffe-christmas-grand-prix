import { LAPS, useRace } from "./raceState";

/** Lap and place top left; the countdown; the result at the finish. */
export function RaceHud({ onRestart }: { onRestart: () => void }) {
  const race = useRace();
  if (!race.on) return null;

  return (
    <>
      <div className="hud-race">
        <div>
          Lap {race.lap}/{LAPS}
        </div>
        <div>
          {ordinal(race.place)} of {race.racers}
        </div>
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
