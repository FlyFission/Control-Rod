import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { useInstrumentMotion } from "../design/instruments/useInstrumentMotion.js";
import { MARK_LINES, MARK_NUCLEUS } from "./flyfission-mark.js";
import "./WorkingAtom.css";

/**
 * The path each electron takes: an ellipse fitted to that orbit of the mark, with the time of one lap
 * and where on it the electron starts.
 */
const ORBITS = [
  { x: 478.9, y: 235.5, long: 167.9, flat: 0.319, tilt: -87.9, lap: 3.4, start: 200 },
  { x: 482.7, y: 241.9, long: 166.9, flat: 0.35, tilt: -35.5, lap: 4.1, start: 20 },
  { x: 480, y: 249, long: 172.5, flat: 0.348, tilt: 34, lap: 4.9, start: 190 },
];
/** Below this many pixels the mark's lines are drawn a little heavier, or they thin out to grey. */
const SMALL = 32;

/** How far an electron's light reaches behind its head, and either side of the orbit (the clip trims it to the line). */
const WAKE = (120 * Math.PI) / 180;
const REACH = 30;

/** An even band along the orbit, from the head back to the end of its wake. */
function band(long: number) {
  const at = (radius: number) => `${(radius * Math.cos(WAKE)).toFixed(2)} ${(-radius * Math.sin(WAKE)).toFixed(2)}`;
  const [out, back] = [long + REACH, long - REACH];
  return `M${out} 0A${out} ${out} 0 0 0 ${at(out)}L${at(back)}A${back} ${back} 0 0 1 ${back} 0Z`;
}

/**
 * The FlyFission mark at work: its electrons are light running inside its own lines, and its nucleus
 * glows. The mark itself never moves or changes shape, and standing still it is simply the mark.
 *
 * Shown only while an agent is working: the caller renders it then and removes it when the work waits
 * on a person, stalls or ends. With reduced motion, in a hidden tab or off screen it holds still.
 * Beside words that already say the state, leave `label` out and it is hidden from screen readers.
 */
export function WorkingAtom({ size = 24, label }: { size?: number; label?: string }) {
  const id = useId();
  const self = useRef<SVGSVGElement>(null);
  const motion = useInstrumentMotion();
  const [onScreen, setOnScreen] = useState(false);
  useEffect(() => {
    if (!self.current || typeof IntersectionObserver === "undefined") return;
    const seen = new IntersectionObserver((entries) => setOnScreen(entries.at(-1)!.isIntersecting));
    seen.observe(self.current);
    return () => seen.disconnect();
  }, []);
  const lines = MARK_LINES.map((d) => <path key={d.slice(0, 20)} d={d} />);
  return (
    <svg
      ref={self}
      className="atom"
      width={size}
      height={size}
      viewBox="299 56 358 358"
      data-motion={onScreen ? motion : "still"}
      data-small={size < SMALL || undefined}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      <radialGradient id={`${id}g`}>
        <stop offset="0.2" stopColor="currentColor" stopOpacity="0.6" />
        <stop offset="0.5" stopColor="currentColor" stopOpacity="0.2" />
        <stop offset="1" stopColor="currentColor" stopOpacity="0" />
      </radialGradient>
      <linearGradient id={`${id}w`} gradientUnits="userSpaceOnUse" x1="168" y1="0" x2={168 * Math.cos(WAKE)} y2={-168 * Math.sin(WAKE)}>
        <stop offset="0" stopColor="currentColor" stopOpacity="0" />
        <stop offset="0.07" stopColor="currentColor" />
        <stop offset="0.3" stopColor="currentColor" />
        <stop offset="1" stopColor="currentColor" stopOpacity="0" />
      </linearGradient>
      <clipPath id={`${id}m`}>{lines}</clipPath>
      <g transform="translate(482.5 243.7)">
        <circle className="atom-glow" r="110" fill={`url(#${id}g)`} />
      </g>
      <g className="atom-lines">{lines}</g>
      <ellipse className="atom-nucleus" {...MARK_NUCLEUS} />
      <g className="atom-light" clipPath={`url(#${id}m)`}>
        {ORBITS.map((o) => (
          <g key={o.tilt} transform={`translate(${o.x} ${o.y}) rotate(${o.tilt}) scale(1 ${o.flat})`} style={{ "--lap": `${o.lap}s`, "--start": `${(-o.lap * o.start) / 360}s` } as CSSProperties}>
            <path className="atom-electron" d={band(o.long)} fill={`url(#${id}w)`} />
          </g>
        ))}
      </g>
    </svg>
  );
}
