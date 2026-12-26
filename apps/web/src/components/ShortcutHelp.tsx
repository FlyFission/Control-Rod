import { useEffect, useRef, useState } from "react";
import { CloseX } from "./CloseX.js";
import { SINGLE_KEYS_EVENT, setSingleKeys, singleKeysOn } from "../lib/singleKeys.js";

export type Shortcut = { keys: string[]; what: string; where: string };

/** Every single-key shortcut the app answers, in one place, so the list cannot drift from a guess. */
export function shortcuts(mac: boolean): Shortcut[] {
  return [
    { keys: [mac ? "⌘" : "Ctrl", "K"], what: "Search places, cards and commands", where: "Anywhere" },
    { keys: ["C"], what: "New work; on the board, add a card in Ready", where: "Anywhere" },
    { keys: ["/"], what: "Go to the prompt and type a task", where: "Board" },
    { keys: ["["], what: "Hide or show the navigation (drag its edge to resize)", where: "Anywhere on a wide screen" },
    { keys: ["`"], what: "Toggle the Control room console", where: "Anywhere" },
    { keys: ["J"], what: "Next card", where: "Board" },
    { keys: ["K"], what: "Previous card", where: "Board" },
    { keys: ["N"], what: "Next card marked Needs you or Blocked", where: "Board" },
    { keys: ["N"], what: "Open the next thing waiting on you", where: "Every other screen" },
    { keys: ["Esc"], what: "Close the open drawer or dialog", where: "Anywhere" },
    { keys: ["Esc"], what: "Leave the prompt, so single-key shortcuts work", where: "Board" },
    { keys: ["?"], what: "Show this list", where: "Anywhere" },
  ];
}

/**
 * The keyboard shortcut list (pattern AW4). `?` opens it from anywhere outside a field. Single-letter
 * shortcuts never fire while typing in a field.
 */
export function ShortcutHelp({ open, mac, onClose }: { open: boolean; mac: boolean; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  const toggle = useRef<HTMLInputElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const [keysOn, setKeysOn] = useState(singleKeysOn);
  // A change made in another tab reaches the key handlers; the open list shows it too.
  useEffect(() => {
    const sync = () => setKeysOn(singleKeysOn());
    window.addEventListener(SINGLE_KEYS_EVENT, sync);
    return () => window.removeEventListener(SINGLE_KEYS_EVENT, sync);
  }, []);

  useEffect(() => {
    if (!open) return;
    setKeysOn(singleKeysOn());
    returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    close.current?.focus();
    return () => returnTo.current?.focus();
  }, [open]);

  if (!open) return null;
  return (
    <div className="palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="palette shortcut-help"
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcut-help-title"
        onKeyDown={(e) => {
          // While the list is open no other shortcut fires behind it, and Escape closes only the list,
          // not a drawer underneath.
          e.stopPropagation();
          if (e.key === "Escape" || (e.key === "?" && singleKeysOn())) {
            e.preventDefault();
            onClose();
          }
          // Two controls inside: Tab moves between them and never leaves the list.
          if (e.key === "Tab") {
            e.preventDefault();
            (document.activeElement === close.current ? toggle.current : close.current)?.focus();
          }
        }}
      >
        <div className="shortcut-help-head">
          <h2 id="shortcut-help-title">Keyboard shortcuts</h2>
          <CloseX buttonRef={close} onClose={onClose} label="Close keyboard shortcuts" />
        </div>
        <table className="shortcut-table">
          <thead>
            <tr>
              <th scope="col">Keys</th>
              <th scope="col">What it does</th>
              <th scope="col">Where</th>
            </tr>
          </thead>
          <tbody>
            {shortcuts(mac).map((s) => (
              <tr key={s.what}>
                <td>
                  {s.keys.map((k, i) => (
                    <span key={k}>
                      {i > 0 && " "}
                      <kbd>{k}</kbd>
                    </span>
                  ))}
                </td>
                <td>{s.what}</td>
                <td className="muted">{s.where}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small">Single-key shortcuts do nothing while you are typing in a field.</p>
        <label className="shortcut-toggle small">
          <input
            ref={toggle}
            type="checkbox"
            checked={keysOn}
            onChange={(e) => {
              setSingleKeys(e.target.checked);
              // Show what the key handlers will read, not what was clicked.
              setKeysOn(singleKeysOn());
            }}
          />{" "}
          Single-key shortcuts (C, J, K, N, [, ?) on this browser. Turn them off if a stray key or speech input moves you around; {mac ? "⌘" : "Ctrl"} K and Esc still work, and the Shortcuts button opens this list.
        </label>
      </div>
    </div>
  );
}
