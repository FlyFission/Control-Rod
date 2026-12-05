import { useEffect, useRef, useState } from "react";
import { type CardTerminalView, api, explain } from "../api/client.js";
import "./card-terminal.css";

/**
 * The card terminal: a live shell in the card's own folder (services/api/src/card-terminals.ts).
 *
 * The shell keeps running when this view closes; opening it again replays what it printed (the last
 * 1 MB). "End terminal" stops the shell and everything it started. Escape stays with the shell (vim,
 * less and the like need it); "Back to the card" leaves.
 */
export function CardTerminal({ packageId }: { packageId: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [term, setTerm] = useState<CardTerminalView | null>(null);
  const [state, setState] = useState<"opening" | "live" | "ended" | "failed">("opening");
  const [note, setNote] = useState<string>("");
  const [attempt, setAttempt] = useState(0);
  const endedByYou = useRef(false);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let disposed = false;
    let source: EventSource | undefined;
    let observer: ResizeObserver | undefined;
    let cleanupTerm: (() => void) | undefined;
    let stopTimers: () => void = () => undefined;
    setState("opening");
    setNote("");
    endedByYou.current = false;
    void (async () => {
      const [{ Terminal }, { FitAddon }] = await Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit")]);
      await import("@xterm/xterm/css/xterm.css");
      if (disposed) return;
      const css = getComputedStyle(document.documentElement);
      const token = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
      const xterm = new Terminal({
        cursorBlink: true,
        fontFamily: token("--mono", "ui-monospace, Menlo, monospace"),
        fontSize: 13,
        scrollback: 5000,
        // Option acts as Meta, as in macOS Terminal with that setting: Alt-based shortcuts work on a
        // Windows-layout keyboard.
        macOptionIsMeta: true,
        theme: {
          background: token("--surface", "#0b111b"),
          foreground: token("--text", "#edf4fc"),
          cursor: token("--accent", "#00f2ff"),
          selectionBackground: "#2a4a6a",
        },
      });
      const fit = new FitAddon();
      xterm.loadAddon(fit);
      xterm.open(el);
      try {
        fit.fit();
      } catch {
        /* not laid out yet */
      }
      cleanupTerm = () => xterm.dispose();

      let opened: CardTerminalView;
      try {
        opened = await api.openTerminal(packageId, { cols: Math.max(xterm.cols, 2), rows: Math.max(xterm.rows, 2) });
      } catch (e) {
        if (disposed) return;
        setState("failed");
        setNote(explain(e, "The terminal could not open."));
        return;
      }
      if (disposed) return;
      setTerm(opened);
      setState("live");
      xterm.focus();

      // Typing goes out in order, a few keystrokes at a time.
      let pending = "";
      let sending: Promise<void> = Promise.resolve();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const flush = () => {
        timer = undefined;
        const data = pending;
        pending = "";
        if (!data) return;
        sending = sending.then(() => api.terminalInput(opened.id, data)).catch((e) => setNote(explain(e, "What you typed did not reach the terminal.")));
      };
      xterm.onData((d) => {
        pending += d;
        timer ??= setTimeout(flush, 8);
      });

      let size = { cols: xterm.cols, rows: xterm.rows };
      let resizeTimer: ReturnType<typeof setTimeout> | undefined;
      observer = new ResizeObserver(() => {
        try {
          fit.fit();
        } catch {
          return;
        }
        if (xterm.cols === size.cols && xterm.rows === size.rows) return;
        size = { cols: xterm.cols, rows: xterm.rows };
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => void api.terminalResize(opened.id, size).catch(() => undefined), 100);
      });
      observer.observe(el);
      stopTimers = () => {
        clearTimeout(timer);
        clearTimeout(resizeTimer);
      };

      // Each connection starts with the whole scrollback, so a reconnect starts from a clean screen.
      let connections = 0;
      source = new EventSource(api.terminalStreamUrl(opened.id));
      source.onopen = () => {
        if (connections++ > 0) xterm.reset();
      };
      source.addEventListener("out", (ev) => {
        const bin = atob((ev as MessageEvent<string>).data);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        xterm.write(bytes);
      });
      source.addEventListener("exit", (ev) => {
        const { code } = JSON.parse((ev as MessageEvent<string>).data) as { code: number | null };
        source?.close();
        setState("ended");
        setNote(endedByYou.current ? ENDED_BY_YOU : code === null ? "The shell ended." : `The shell ended (exit code ${code}).`);
      });
      source.onerror = () => {
        // The terminal was closed elsewhere, or the server stopped: stop asking.
        if (source?.readyState === EventSource.CLOSED) setState((s) => (s === "live" ? "failed" : s));
      };
    })();
    return () => {
      disposed = true;
      stopTimers();
      source?.close();
      observer?.disconnect();
      cleanupTerm?.();
    };
  }, [packageId, attempt]);

  const end = async () => {
    if (!term) return;
    endedByYou.current = true;
    try {
      await api.closeTerminal(term.id);
    } catch (e) {
      endedByYou.current = false;
      setNote(explain(e, "The terminal could not be ended."));
      return;
    }
    setState("ended");
    setNote(ENDED_BY_YOU);
  };

  return (
    <div className="card-terminal">
      <div className="card-terminal-bar small">
        <span className="card-terminal-state" data-state={state}>
          {state === "opening" ? "Opening…" : state === "live" ? "Live" : state === "ended" ? "Ended" : "Not connected"}
        </span>
        {term && (
          <span className="mono muted card-terminal-folder" title={term.folder}>
            {shortFolder(term.folder)}
          </span>
        )}
        <span className="card-terminal-actions">
          {state === "live" ? (
            <button type="button" className="btn ghost small" onClick={() => void end()}>
              End terminal
            </button>
          ) : state !== "opening" ? (
            <button type="button" className="btn small" onClick={() => setAttempt((n) => n + 1)}>
              Start again
            </button>
          ) : null}
        </span>
      </div>
      {note && (
        <p className="small muted card-terminal-note" role="status">
          {note}
        </p>
      )}
      <div ref={host} className="card-terminal-screen" aria-label="Terminal" data-own-escape="" />
    </div>
  );
}

const ENDED_BY_YOU = "Terminal ended. Everything it started has stopped.";

/** The last three parts of a folder path, so the card's own folder name stays readable in a narrow bar. */
export function shortFolder(folder: string): string {
  const parts = folder.split(/[\\/]/).filter(Boolean);
  return parts.length <= 3 ? folder : `…/${parts.slice(-3).join("/")}`;
}
