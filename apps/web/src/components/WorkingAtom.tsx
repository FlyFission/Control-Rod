import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { useInstrumentMotion } from "../design/instruments/useInstrumentMotion.js";
import "./WorkingAtom.css";

/*
 * The atom from the FlyFission mark, redrawn: three orbits at the mark's own tilts and flatness (an
 * ellipse fitted to each orbit of its outline) around a solid nucleus. In the box -100 to 100.
 */
const REACH = 84;
const FLAT = 0.34;
/** Each orbit's tilt, the time of one lap, and where its electron rests (and starts) on it. */
const ORBITS = [
  { tilt: -88, lap: 3.4, rest: 342 },
  { tilt: -35.5, lap: 4.1, rest: 152 },
  { tilt: 34, lap: 4.9, rest: 318 },
];
/** Below this many pixels the lines and dots are drawn heavier, or they blur together. */
const SMALL = 32;

/** An electron's wake: a wedge along the orbit that narrows to nothing `turn` degrees behind it. */
function wake(half: number, turn: number) {
  const a = (turn * Math.PI) / 180;
  const arc = `A${REACH} ${REACH} 0 0`;
  return `M${REACH + half} 0${arc} 0 ${(REACH * Math.cos(a)).toFixed(2)} ${(-REACH * Math.sin(a)).toFixed(2)}${arc} 1 ${REACH - half} 0Z`;
}

/**
 * Shown only while an agent is working: the caller renders it then and removes it when the work waits
 * on a person, stalls or ends. With reduced motion, in a hidden tab or off screen it holds still.
 * Beside words that already say the state, leave `label` out and it is hidden from screen readers.
 */
export function WorkingAtom({ size = 24, label }: { size?: number; label?: string }) {
  const glow = useId();
  const self = useRef<SVGSVGElement>(null);
  const motion = useInstrumentMotion();
  const [onScreen, setOnScreen] = useState(true);
  useEffect(() => {
    if (!self.current || typeof IntersectionObserver === "undefined") return;
    const seen = new IntersectionObserver((entries) => setOnScreen(entries.at(-1)!.isIntersecting));
    seen.observe(self.current);
    return () => seen.disconnect();
  }, []);
  const small = size < SMALL;
  const dot = small ? 13 : 8.5;
  return (
    <svg
      ref={self}
      className="atom"
      width={size}
      height={size}
      viewBox="-100 -100 200 200"
      data-motion={onScreen ? motion : "still"}
      data-small={small || undefined}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      <radialGradient id={glow}>
        <stop offset="0.2" stopColor="currentColor" stopOpacity="0.7" />
        <stop offset="0.5" stopColor="currentColor" stopOpacity="0.25" />
        <stop offset="1" stopColor="currentColor" stopOpacity="0" />
      </radialGradient>
      <circle className="atom-glow" r={66} fill={`url(#${glow})`} />
      {ORBITS.map((o) => (
        <ellipse key={o.tilt} className="atom-orbit" rx={REACH} ry={REACH * FLAT} transform={`rotate(${o.tilt})`} />
      ))}
      <circle r={small ? 19 : 16} fill="currentColor" />
      {/* Each electron turns on a circle that its orbit flattens; turning back keeps the dot round. */}
      {ORBITS.map((o) => (
        <g key={o.tilt} transform={`rotate(${o.tilt}) scale(1 ${FLAT})`} style={{ "--lap": `${o.lap}s`, "--rest": `${o.rest}deg`, "--start": `${(-o.lap * o.rest) / 360}s` } as CSSProperties}>
          <g className="atom-electron">
            <path className="atom-wake" d={wake(dot, small ? 48 : 62)} />
            <g transform={`translate(${REACH} 0)`}>
              <g className="atom-upright">
                <circle className="atom-dot" r={dot} transform={`scale(1 ${1 / FLAT})`} />
              </g>
            </g>
          </g>
        </g>
      ))}
    </svg>
  );
}
