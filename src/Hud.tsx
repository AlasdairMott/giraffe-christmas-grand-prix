import { useEffect, useMemo, useRef, useState } from "react";
import { Item, ITEM_NAMES, ITEMS, rouletteLeft, usePlayerItem } from "./items";
import { setEngineClass } from "./engineClass";
import { dots, useMinimapLoop } from "./minimap";
import { ClassChoice } from "./PauseMenu";
import { LAPS, useRace } from "./raceState";
import { playRouletteStop, playRouletteTick } from "./sfx";

/**
 * Top left, the item held (ItemBox). In a race, lap and place bottom left,
 * the countdown, warnings, a map of the loop, and the results at the finish
 * too. Through the flyover, only how to skip it. The lettering is
 * outlined (.outlined in App.css).
 */
export function Hud({
  onRestart,
  onMainMenu,
}: {
  onRestart: () => void;
  onMainMenu: () => void;
}) {
  const race = useRace();
  if (race.on && race.phase === "intro") {
    return <div className="outlined hud-hint">Press any key to skip</div>;
  }
  const finished = race.phase === "finished";
  const count =
    race.phase === "countdown" && race.countdown > 0
      ? String(race.countdown)
      : race.go
        ? "Go"
        : undefined;

  return (
    <>
      {/* at the finish, the results take their place */}
      {!finished && (
        <div className="hud-left">
          <ItemBox />
        </div>
      )}
      {!finished && race.on && (
        <div className="hud-standing">
          <div className="outlined hud-lap">
            Lap {race.lap}/{LAPS}
          </div>
          <div className="hud-place-row">
            {/* keyed, so a new place plays its pop again */}
            <span
              key={race.place}
              className="outlined hud-place"
              style={{ color: PLACE_COLOURS[race.place - 1] }}
            >
              {ordinal(race.place)}
            </span>
            <span className="outlined hud-of">of {race.racers}</span>
          </div>
        </div>
      )}
      {count && (
        <div className="outlined countdown">
          {/* keyed, so each number scales in */}
          <span key={count}>{count}</span>
        </div>
      )}
      {race.warning && (
        <div className="outlined hud-warning" role="alert">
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
            <ClassChoice onPick={setEngineClass} />
            <button className="primary" onClick={onRestart}>
              Race again
            </button>
            <button onClick={onMainMenu}>Main menu</button>
          </div>
        </div>
      )}
    </>
  );
}

// The item icons, painted to match the decorations (public/icons/), loaded
// now so the first spin doesn't wait on them
const ICON_URL = Object.fromEntries(
  ITEMS.map((item) => [item, `/icons/${item}.png`])
) as Record<Item, string>;
ITEMS.forEach((item) => (new Image().src = ICON_URL[item]));
// The roulette: the icons step by in turn, from a random one, ROULETTE_FIRST
// ms apart at first and each gap ROULETTE_SLOW times the last, ~11 steps,
// until the item's ROULETTE_TIME is up (items.ts) and it stops on the item
const ROULETTE_FIRST = 50;
const ROULETTE_SLOW = 1.12;

/**
 * The item held, as an icon in a frame, with its key and name; a dim empty
 * frame with none. A new item spins in first (a roulette), and pops in
 * with a chime when it stops.
 */
function ItemBox() {
  const item = usePlayerItem();
  // while spinning, the icon showing and the step, which keys the slide-in
  const [spin, setSpin] = useState<{ icon: Item; step: number }>();
  const [stops, setStops] = useState(0); // keys the pop
  useEffect(() => {
    if (!item || rouletteLeft() === 0) return;
    const start = Math.floor(Math.random() * ITEMS.length);
    let step = 0;
    let timer: number;
    // the time left is read from the clock each step, not added up from
    // the gaps, so a late timer (a busy frame) can't make the box stop
    // after the item can already be used
    const next = () => {
      const gap = ROULETTE_FIRST * ROULETTE_SLOW ** step;
      const now = rouletteLeft();
      if (gap >= now) {
        timer = window.setTimeout(() => {
          setSpin(undefined);
          setStops((n) => n + 1);
          playRouletteStop();
        }, now);
        return;
      }
      setSpin({ icon: ITEMS[(start + step) % ITEMS.length], step });
      playRouletteTick(step);
      step++;
      timer = window.setTimeout(next, gap);
    };
    next();
    return () => {
      window.clearTimeout(timer);
      setSpin(undefined);
    };
  }, [item]);

  const icon = item && (spin?.icon ?? item);
  const ready = spin ? undefined : item; // the item, once it's stopped
  return (
    <div className="item">
      <div
        className={item ? "item-box" : "item-box item-box-empty"}
        role="img"
        aria-label={ready ? ITEM_NAMES[ready] : item ? "Item spinning" : "No item"}
      >
        {icon && (
          <img
            key={spin ? `spin-${spin.step}` : `stop-${stops}`}
            className={spin ? "item-spin" : "item-stop"}
            src={ICON_URL[icon]}
            alt=""
          />
        )}
      </div>
      {ready && <span className="item-key">E</span>}
      {ready && <div className="outlined item-name">{ITEM_NAMES[ready]}</div>}
    </div>
  );
}

/**
 * The race's loop from above, in white outlined in navy, with a dot for
 * each sled. The map is fixed with +x right and +z down; it doesn't turn
 * with the player. Dots move by setting their attributes each animation
 * frame, not through React.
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
      {/* the loop in white over a wider dark line, its outline */}
      {[MAP_OUTLINE, "white"].map((stroke, i) => (
        <polygon
          key={stroke}
          points={loop.map((p) => `${p.x},${p.z}`).join(" ")}
          fill="none"
          stroke={stroke}
          strokeWidth={i ? 3 : 9}
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      ))}
      {dots.map((dot, i) => (
        <circle
          key={i}
          ref={(el) => (circles.current[i] = el)}
          r={dot.player ? r * 1.5 : r}
          fill={dot.color}
          stroke={dot.player ? "white" : MAP_OUTLINE}
          strokeWidth={dot.player ? 3 : 2}
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </svg>
  );
}

// 1st, 2nd and 3rd in gold, silver and bronze; the rest in white
const PLACE_COLOURS = ["#f2c53d", "#c8d2e0", "#c9824f"];

// the map's margin round the loop, and its dots' radius, as shares of its size
const MAP_PAD = 0.06;
const MAP_DOT = 0.025;
const MAP_OUTLINE = "#141a33"; // the lettering's navy (App.css)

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
