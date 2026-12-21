import { useEffect, useMemo, useRef } from "react";
import { BOOST_MAX, PRESENT_BOOST, useBoost } from "./boost";
import { dots, useMinimapLoop } from "./minimap";
import { LAPS, useRace } from "./raceState";

/**
 * Top left: lap and place in a race, and the boost meter. In a race, the
 * countdown, warnings, a map of the loop, and the result at the finish too.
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
      {race.warning && (
        <div className="hud-warning" role="alert">
          {race.warning === "wrong-way"
            ? "Wrong way"
            : "Off the track: press R to get back on"}
        </div>
      )}
      {race.on && <Minimap />}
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
