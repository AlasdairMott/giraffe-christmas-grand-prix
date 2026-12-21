import { useEffect, useMemo, useRef } from "react";
import { ITEM_NAMES, usePlayerItem } from "./items";
import { dots, useMinimapLoop } from "./minimap";
import { LAPS, useRace } from "./raceState";

/**
 * Top left: lap and place in a race, and the item held. In a race, the
 * countdown, warnings, a map of the loop, and the results at the finish
 * too. Through the flyover, only how to skip it.
 */
export function Hud({ onRestart }: { onRestart: () => void }) {
  const race = useRace();
  if (race.on && race.phase === "intro") {
    return <div className="hud-hint">Press any key to skip</div>;
  }
  const finished = race.phase === "finished";

  return (
    <>
      {/* at the finish, the results take their place */}
      {!finished && (
        <div className="hud-left">
          {race.on && (
            <div className="hud-panel">
              <div>
                Lap {race.lap}/{LAPS}
              </div>
              <div>
                {/* keyed, so a new place plays its pop again */}
                <span key={race.place} className="hud-place">
                  {ordinal(race.place)}
                </span>{" "}
                of {race.racers}
              </div>
            </div>
          )}
          <ItemSlot />
        </div>
      )}
      {race.phase === "countdown" && race.countdown > 0 && (
        <div className="countdown">{race.countdown}</div>
      )}
      {race.go && <div className="countdown">Go</div>}
      {race.warning && (
        <div className="hud-warning" role="alert">
          {race.warning === "wrong-way"
            ? "Wrong way"
            : "Off the track: press R to get back on"}
        </div>
      )}
      {race.on && <Minimap />}
      {finished && (
        <div className="race-result">
          <div className="menu" role="status">
            <p>
              You finished {ordinal(race.place)} of {race.racers} in{" "}
              {formatTime(race.time)}.
            </p>
            <table className="results">
              <tbody>
                {race.results.map((row, i) => (
                  <tr key={row.name} className={row.player ? "results-you" : undefined}>
                    <td>{ordinal(i + 1)}</td>
                    <td>
                      <span className="swatch" style={{ background: row.color }} />
                      {row.name}
                    </td>
                    <td>{row.time === undefined ? "–" : formatTime(row.time)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button className="primary" onClick={onRestart}>
              Race again
            </button>
          </div>
        </div>
      )}
    </>
  );
}

function ItemSlot() {
  const item = usePlayerItem();
  return (
    <div className="hud-panel">
      {item ? `${ITEM_NAMES[item]} (E)` : <span className="hud-empty">No item</span>}
    </div>
  );
}

/**
 * The race's loop from above, in white, with a dot for each sled. The map
 * is fixed with +x right and +z down; it doesn't turn with the player.
 * Dots move by setting their attributes each animation frame, not through
 * React.
 */
function Minimap() {
  const loop = useMinimapLoop();
  const circles = useRef<(SVGCircleElement | null)[]>([]);
  const box = useMemo(() => {
    const xs = loop.map((p) => p.x);
    const zs = loop.map((p) => p.z);
    const x = Math.min(...xs);
    const z = Math.min(...zs);
    const size = Math.max(Math.max(...xs) - x, Math.max(...zs) - z, 1);
    const pad = size * MAP_PAD;
    return { x: x - pad, z: z - pad, size: size + pad * 2 };
  }, [loop]);

  useEffect(() => {
    let frame = requestAnimationFrame(function draw() {
      dots.forEach((dot, i) => {
        circles.current[i]?.setAttribute("cx", String(dot.x));
        circles.current[i]?.setAttribute("cy", String(dot.z));
      });
      frame = requestAnimationFrame(draw);
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  if (loop.length < 2) return null;
  const r = box.size * MAP_DOT;
  return (
    <svg
      className="minimap"
      viewBox={`${box.x} ${box.z} ${box.size} ${box.size}`}
      aria-hidden
    >
      <polygon
        points={loop.map((p) => `${p.x},${p.z}`).join(" ")}
        fill="none"
        stroke="white"
        strokeWidth={3}
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
      {dots.map((dot, i) => (
        <circle
          key={i}
          ref={(el) => (circles.current[i] = el)}
          r={dot.player ? r * 1.5 : r}
          fill={dot.color}
          stroke={dot.player ? "white" : "rgba(0, 0, 0, 0.6)"}
          strokeWidth={dot.player ? 2 : 1}
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </svg>
  );
}

// the map's margin round the loop, and its dots' radius, as shares of its size
const MAP_PAD = 0.06;
const MAP_DOT = 0.025;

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
