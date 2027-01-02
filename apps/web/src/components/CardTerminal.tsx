import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ApiError, type CardTerminalAction, type CardTerminalView, api, explain } from "../api/client.js";
import { markOf } from "../lib/agentMarks.js";
import { isVisible, liveFallback, usageInterval } from "../lib/live.js";
import { AgentMark } from "./AgentMark.js";
import { RunPane, Switch, readDetail, writeDetail, type RunDetail } from "./CardTerminalRun.js";
import { isLive, pickRun } from "./run-tail.js";
import { AGENT_NAMES, BAR_STEPS, InputTracker, ago, barPieces, contextWords, echoed, liveUsage, modelName, runTokenWords, runWords, usageFor, withoutPrompt } from "./card-terminal-model.js";
import { type TerminalSocket, connectTerminal } from "./terminal-socket.js";
import { CommandMarks, type Finished, finishedWords } from "./terminal-marks.js";
import { allowProgramCopy, drawFast, fileLinks, fontReady, keyHint, nextFontSize, readFontSize, viewKey, writeFontSize } from "./terminal-keys.js";
import { folderFileScreen } from "./FolderFileView.js";
import { usePanelBack, usePanelScreen } from "./PanelScreen.js";
import { AnswerQuestion } from "./AnswerQuestion.js";
import { TerminalAnnunciator } from "./TerminalAnnunciator.js";
import { type Annunciation, SHELVE_MS, ackKey, activeAlarms, annunciate, cardLamp, clock, openFailure, readShelved, writeShelved } from "./terminal-alarms.js";
import "./card-terminal.css";

/**
 * The card terminal: a live shell in the card's own folder (services/api/src/card-terminals.ts).
 *
 * Laid out as a cockpit that looks the same whichever agent the card uses:
 * - a pinned line at the top with the last thing typed (it is often lost in scrollback), hideable;
 * - the terminal itself, drawn with WebGL where it can, with search (Cmd+F), Cmd+K clear, text size
 *   (Cmd+= and Cmd+-), copy on Ctrl+C with a selection, and pressable links (a file:line opens in the
 *   side panel; terminal-keys.ts);
 * - a status bar at the bottom: state, folder, branch and changes, the card's agent and model and
 *   how its run stands, that agent's usage window, and the terminal size.
 * One-press actions type a command into the shell, visibly: the repository's own checks (Checks) and
 * reopening an agent's last session here (Resume). Each agent's own settings and status line run
 * untouched inside its own screen.
 *
 * A switch in the top row chooses what the pane shows: Run, the card's agent at work (CardTerminalRun.tsx),
 * or Shell, the person's own terminal. The shell stays open and keeps its screen while Run is shown; the
 * pinned line, Checks and Resume menus and search belong to the shell and are hidden in Run.
 *
 * The shell keeps running when this view closes; opening it again shows its screen exactly as it stands
 * (the server keeps a copy of the screen and sends a snapshot at this view's size, full-screen programs
 * included). Escape stays with the shell (vim, less and agents need it).
 */
/**
 * `repo` makes it a repository's shell with no card (opened from the Terminals page): Shell only, no Run
 * view, no card alarms; `packageId` is then its key (repoKey).
 */
export function CardTerminal({ packageId, page = false, repo }: { packageId: string; page?: boolean; repo?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [term, setTerm] = useState<CardTerminalView | null>(null);
  const [state, setState] = useState<"opening" | "live" | "ended" | "failed" | "refused">("opening");
  const [note, setNote] = useState<string>("");
  // Control Rod's restart ended this shell (the socket's `stopped`, never its `exit`): the restart notice shows.
  const [restarted, setRestarted] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // The server named agent settings git hides in the folder: the person may open it anyway, once.
  const [hiddenAsk, setHiddenAsk] = useState(false);
  // A refusal that may clear once the person acts elsewhere (a folder put back, a terminal closed): Try again.
  const [refusedRetry, setRefusedRetry] = useState(false);
  const openAnyway = useRef(false);
  const [size, setSize] = useState<{ cols: number; rows: number } | null>(null);
  const [last, setLast] = useState<{ text: string; at: number } | null>(null);
  const [pinShown, setPinShown] = useState(() => {
    try {
      return localStorage.getItem(PIN_KEY) !== "hidden";
    } catch {
      return true;
    }
  });
  const [promptOn, setPromptOn] = useState(readPrompt);
  const [barWidth, setBarWidth] = useState(0);
  const [fit, setFit] = useState({ key: "", dropped: 0 });
  // Text measured before the bundled fonts arrive is measured in a fallback font; when they load,
  // the bar measures again from everything, so pieces given up for the fallback come back.
  const [fontsLoaded, setFontsLoaded] = useState(0);
  useEffect(() => {
    const fonts = typeof document === "undefined" ? undefined : document.fonts;
    if (!fonts) return;
    let gone = false;
    const bump = () => {
      if (!gone) setFontsLoaded((n) => n + 1);
    };
    void fonts.ready.then(bump);
    fonts.addEventListener?.("loadingdone", bump);
    return () => {
      gone = true;
      fonts.removeEventListener?.("loadingdone", bump);
    };
  }, []);
  const barRef = useRef<HTMLDivElement>(null);
  const [searching, setSearching] = useState(false);
  const [menu, setMenu] = useState<"run" | "resume" | "more" | null>(null);
  const [, tick] = useState(0);
  const endedByYou = useRef(false);
  const typeRef = useRef<(text: string, run?: boolean) => boolean>(() => false);
  const searchRef = useRef<{ next: (q: string) => void; prev: (q: string) => void; clear: () => void } | null>(null);
  const focusRef = useRef<() => void>(() => undefined);
  const fitRef = useRef<() => void>(() => undefined);
  const focusOnShow = useRef(false);
  // Opens a file:line the shell printed in the side panel, over the terminal (when there is a panel).
  const openScreen = usePanelScreen();
  const openRef = useRef(openScreen);
  openRef.current = openScreen;
  const back = usePanelBack();
  const navigate = useNavigate();
  const [acked, setAcked] = useState<ReadonlySet<string>>(() => new Set());
  const [shelved, setShelved] = useState<Record<string, number>>(() => readShelved());
  const [answering, setAnswering] = useState(false);
  const [lastCmd, setLastCmd] = useState<Finished | null>(null);
  const marksRef = useRef<CommandMarks | null>(null);
  // When a condition was first seen, for those with no time of their own: it keeps its place and its
  // acknowledgement from one look to the next.
  const firstSeen = useRef<Record<string, number>>({});
  const seen = (id: string, on: boolean) => {
    if (!on) delete firstSeen.current[id];
    else firstSeen.current[id] ??= Date.now();
    return firstSeen.current[id];
  };
  const panels = useId();
  const [detail, setDetail] = useState<RunDetail>(readDetail);
  // What the person chose, if they did; else Run while the card's agent is working, else Shell. The
  // default is decided once, when the card's runs are known, so a run starting later never moves
  // someone who is in the shell.
  const [choice, setChoice] = useState<PaneView | null>(null);
  const [auto, setAuto] = useState<PaneView | null>(null);
  const pkg = useQuery({
    queryKey: ["package", packageId],
    queryFn: () => api.packageView(packageId),
    enabled: repo === undefined,
    refetchInterval: (q) => (q.state.data?.runs.some(isLive) && isVisible() ? liveFallback(5000) : false),
  });
  const run = pkg.data ? pickRun(pkg.data.runs) : undefined;
  const settled = pkg.isSuccess || pkg.isError;
  useEffect(() => {
    if (auto !== null) return;
    if (repo !== undefined) return setAuto("shell");
    if (settled) setAuto(pkg.data?.runs.some(isLive) ? "run" : "shell");
    // A slow answer must not hold the shell back for long.
    const t = setTimeout(() => setAuto((a) => a ?? "shell"), 2000);
    return () => clearTimeout(t);
  }, [auto, settled, pkg.data]);
  const pane = choice ?? auto;
  const inShell = pane === "shell";
  // When the terminal opens, focus goes into the view it opened on, so typing lands there and not on
  // the page's shortcuts behind it. The shell takes it once it is live; the Run view as soon as it shows.
  const runPanel = useRef<HTMLDivElement | null>(null);
  const openedFocus = useRef(false);
  useEffect(() => {
    if (openedFocus.current || auto === null || choice !== null) return;
    if (auto === "shell") {
      openedFocus.current = true;
      focusOnShow.current = true;
      return;
    }
    const frame = requestAnimationFrame(() => {
      openedFocus.current = true;
      const el = runPanel.current;
      // Someone who already put focus inside the terminal (a tab, a button) keeps it.
      if (el?.closest(".card-terminal")?.contains(document.activeElement)) return;
      (el?.querySelector<HTMLElement>(".ct-run-scroll") ?? el)?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [auto, choice]);

  const live = state === "live" && term !== null;
  const status = useQuery({
    queryKey: ["terminal-status", term?.id],
    queryFn: () => api.terminalStatus(term!.id),
    enabled: live,
    refetchInterval: 5000,
  });
  const usage = useQuery({ queryKey: ["usage-limits"], queryFn: () => api.usageLimits(), enabled: live, refetchInterval: usageInterval(60_000) });

  // The status bar drops its lower-priority pieces as it narrows (see barPieces).
  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const measure = () => setBarWidth(el.clientWidth);
    measure();
    // Measured on the next frame, not inside the observer's callback: what it changes would otherwise
    // be laid out within the same round of observations (Safari reports that as a resize loop).
    let frame = 0;
    const o = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    });
    o.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      o.disconnect();
    };
  }, []);

  // "4m ago" stays true.
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let disposed = false;
    let socket: TerminalSocket | undefined;
    let observer: ResizeObserver | undefined;
    let cleanupTerm: (() => void) | undefined;
    let stopTimers: () => void = () => undefined;
    setState("opening");
    setNote("");
    setRestarted(false);
    setSearching(false);
    endedByYou.current = false;
    void (async () => {
      const [{ Terminal }, { FitAddon }, { SearchAddon }, { WebLinksAddon }, { Unicode11Addon }] = await Promise.all([
        import("@xterm/xterm"),
        import("@xterm/addon-fit"),
        import("@xterm/addon-search"),
        import("@xterm/addon-web-links"),
        import("@xterm/addon-unicode11"),
      ]);
      await import("@xterm/xterm/css/xterm.css");
      if (disposed) return;
      const css = getComputedStyle(document.documentElement);
      const token = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
      // Measured once the terminal's font has loaded: measured with a stand-in font first, the screen
      // opened at one width and then resized the shell to another a moment later.
      await fontReady(token("--mono", "ui-monospace, Menlo, monospace"), readFontSize());
      if (disposed) return;
      const xterm = new Terminal({
        allowProposedApi: true,
        cursorBlink: true,
        fontFamily: token("--mono", "ui-monospace, Menlo, monospace"),
        fontSize: readFontSize(),
        lineHeight: 1.15,
        scrollback: 10000,
        // A thin ruler at the right edge: failed commands and search matches, where they are in the scrollback.
        overviewRuler: { width: 8 },
        // Option acts as Meta, as in macOS Terminal with that setting: Alt-based shortcuts work on a
        // Windows-layout keyboard.
        macOptionIsMeta: true,
        // Option-click moves the cursor on the prompt; Option-drag selects a block.
        altClickMovesCursor: true,
        theme: {
          background: token("--surface", "#0b111b"),
          foreground: token("--text", "#edf4fc"),
          cursor: token("--accent", "#00f2ff"),
          selectionBackground: "#2a4a6a",
          overviewRulerBorder: token("--line", "#1a2739"),
        },
      });
      const fit = new FitAddon();
      const search = new SearchAddon();
      xterm.loadAddon(fit);
      xterm.loadAddon(search);
      xterm.loadAddon(new WebLinksAddon((_e, uri) => window.open(uri, "_blank", "noopener,noreferrer")));
      const unicode = new Unicode11Addon();
      xterm.loadAddon(unicode);
      xterm.unicode.activeVersion = "11";
      xterm.open(el);
      // Hidden (the Run view is showing) or not yet laid out: there is nothing to measure, and fitting
      // an empty box would shrink the shell to a sliver.
      const measurable = () => el.isConnected && !el.hidden && el.clientWidth >= MIN_FIT_WIDTH && el.clientHeight >= MIN_FIT_HEIGHT;
      try {
        if (measurable()) fit.fit();
      } catch {
        /* not laid out yet */
      }
      cleanupTerm = () => {
        marks.dispose();
        marksRef.current = null;
        xterm.dispose();
      };
      focusRef.current = () => xterm.focus();
      const opts = { decorations: { matchOverviewRuler: "#888", activeMatchColorOverviewRuler: "#00f2ff", matchBackground: "#2a4a6a", activeMatchBackground: "#00727a" } };
      searchRef.current = {
        next: (q) => void search.findNext(q, opts),
        prev: (q) => void search.findPrevious(q, opts),
        clear: () => search.clearDecorations(),
      };
      // Drawn with WebGL where the browser can; xterm's own drawing otherwise (terminal-keys.ts).
      void drawFast(xterm, () => fitRef.current());
      void allowProgramCopy(xterm, (n) => setNote(`A program in this terminal copied ${n} character${n === 1 ? "" : "s"} to your clipboard.`));
      // Each command's exit code and time, jumps between commands, the last output (terminal-marks.ts).
      setLastCmd(null);
      const marks = new CommandMarks(xterm, setLastCmd, Date.now, token("--stuck", "#ff6b6b"));
      marksRef.current = marks;
      // A file:line link opens in the side panel through the card's folder; a repository shell has no card.
      if (repo === undefined) {
        xterm.registerLinkProvider(
          fileLinks(xterm, (path, line) => openRef.current?.(folderFileScreen(packageId, path, line))),
        );
      }
      // The view's own keys (terminal-keys.ts): search, clear, copy and paste, text size. Each is kept
      // from the shell and from the app's own shortcuts. Everything else, Escape and Ctrl keys
      // included, goes to the shell.
      xterm.attachCustomKeyEventHandler((e) => {
        const key = viewKey(e, xterm.hasSelection());
        if (!key) return true;
        e.preventDefault();
        e.stopPropagation();
        if (key === "search") setSearching(true);
        else if (key === "clear") xterm.clear();
        else if (key === "prev-command") marks.previous();
        else if (key === "next-command") marks.next();
        else if (key === "copy") {
          void navigator.clipboard?.writeText(xterm.getSelection()).catch(() => undefined);
          xterm.clearSelection();
        } else if (key === "paste") {
          void navigator.clipboard?.readText().then((t) => t && xterm.paste(t), () => undefined);
        } else {
          const n = nextFontSize(xterm.options.fontSize ?? 13, key);
          xterm.options.fontSize = n;
          writeFontSize(n);
          fitRef.current();
        }
        return false;
      });

      let opened: CardTerminalView;
      try {
        // The person's choice of the card prompt is read now, so it applies to the terminal that starts.
        // Sent only when measured: a running terminal reopened takes the view's size (the server then
        // sends a snapshot of its screen at that size), and a guess would reflow the shell for nothing.
        const sized = measurable() ? { cols: Math.max(xterm.cols, 2), rows: Math.max(xterm.rows, 2) } : {};
        const anyway = openAnyway.current;
        openAnyway.current = false;
        const how = { ...sized, prompt: readPrompt() ? ("on" as const) : ("off" as const) };
        opened = repo === undefined
          ? await api.openTerminal(packageId, { ...how, ...(anyway ? { hidden: "open" as const } : {}) })
          : await api.openRepoTerminal(repo, how);
        setHiddenAsk(false);
      } catch (e) {
        if (disposed) return;
        setHiddenAsk(e instanceof ApiError && e.code === "card-hidden-agent-config");
        // Never opened because it cannot open here (a card with no folder, say): information in grey.
        // Anything else (the network, a server error, a lost session) is raised as a lost shell.
        const how = openFailure(e);
        setRefusedRetry(how.state === "refused" && how.retry);
        setState(how.state);
        setNote(explain(e, "The terminal could not open."));
        return;
      }
      if (disposed) return;
      // Not measured yet (hidden): start at the terminal's own size, so its snapshot lands as drawn.
      if (!measurable() && opened.cols && opened.rows) xterm.resize(opened.cols, opened.rows);
      setTerm(opened);
      setState("live");
      setSize({ cols: xterm.cols, rows: xterm.rows });
      const stored = readLast(opened.id);
      let tracker = new InputTracker();
      setLast(stored);
      xterm.focus();

      // One live connection carries the output here and the typing and size back (terminal-socket.ts).
      // Each connection starts with a snapshot of the whole screen, so a reconnection starts from a clean screen.
      socket = connectTerminal(opened.id, {
        open: (again) => {
          if (again) {
            tracker = new InputTracker();
            xterm.reset();
            marksRef.current?.reset();
          }
          setState((s) => (s === "failed" ? "live" : s));
        },
        output: (bytes) => xterm.write(bytes),
        submitted: (data) => rememberSubmitted(data),
        exit: (code) => {
          setState("ended");
          setNote(endedByYou.current ? ENDED_BY_YOU : code === null ? "The shell ended." : `The shell ended (exit code ${code}).`);
        },
        note: (text) => setNote(text),
        // The terminal was closed elsewhere, or the server stopped and did not come back.
        lost: () => setState((s) => (s === "live" ? "failed" : s)),
        stopped: () => {
          setState("ended");
          setNote("");
          setRestarted(true);
        },
      });
      // The size this view asks for from the start, when it is shown (a hidden screen has no size yet,
      // and its first fit sends one): another view typing here keeps its own size until this one
      // types (card-terminals.ts resizeFrom), and then this one applies.
      if (measurable()) socket.resize(xterm.cols, xterm.rows);
      // The whole logical line through a row: a long command wraps over several rows, above and below.
      const lineAt = (row: number) => {
        const b = xterm.buffer.active;
        let start = row;
        while (start > 0 && b.getLine(start)?.isWrapped) start--;
        let text = "";
        for (let r = start; r === start || b.getLine(r)?.isWrapped; r++) {
          const line = b.getLine(r);
          if (!line) break;
          text += line.translateToString(!b.getLine(r + 1)?.isWrapped);
        }
        return text;
      };
      // What the line held before the person typed on it (the prompt), so a word the prompt itself
      // shows is never taken for echoed input.
      let before = "";
      // A rejected paste or typing during recovery must never reach the last-sent line.
      const rememberSubmitted = (d: string) => {
        const b = xterm.buffer.active;
        const row = b.baseY + b.cursorY;
        if (tracker.empty) before = lineAt(row);
        const prompt = before;
        for (const text of tracker.feed(d, () => withoutPrompt(lineAt(row)))) {
          // Kept only once the line it was typed on shows it, and did not before: a password at a
          // prompt that does not echo never reaches the pinned line. Looked at as Enter is pressed,
          // while the typing still shows there (an agent's input box, or a command that opens vim
          // or less, redraws that line at once), and again a moment later for text sent in one go
          // (Run, a pinned line typed again), whose echo comes after.
          const at = Date.now();
          const pin = () => {
            const v = { text, at };
            setLast(v);
            writeLast(opened.id, v);
          };
          if (echoed(prompt, lineAt(row), text)) pin();
          else
            setTimeout(() => {
              if (!disposed && echoed(prompt, lineAt(row), text)) pin();
            }, 250);
        }
      };
      xterm.onData((data) => socket?.type(data));
      typeRef.current = (text: string, run = true) => {
        const accepted = socket?.type(run ? `${text}\r` : text) ?? false;
        xterm.focus();
        return accepted;
      };

      let current = { cols: xterm.cols, rows: xterm.rows };
      let resizeTimer: ReturnType<typeof setTimeout> | undefined;
      // Sizes the screen to its box and tells the shell, only when the size really changed. Never while
      // the screen is hidden or empty: that would reflow the person's shell for nothing.
      const refit = () => {
        if (!measurable()) return;
        try {
          fit.fit();
        } catch {
          return;
        }
        if (xterm.cols === current.cols && xterm.rows === current.rows) return;
        current = { cols: xterm.cols, rows: xterm.rows };
        setSize(current);
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => socket?.resize(current.cols, current.rows), 100);
      };
      fitRef.current = refit;
      // Fitted on the next frame, as the status bar is measured (above).
      let refitFrame = 0;
      observer = new ResizeObserver(() => {
        cancelAnimationFrame(refitFrame);
        refitFrame = requestAnimationFrame(refit);
      });
      observer.observe(el);
      stopTimers = () => {
        clearTimeout(resizeTimer);
        cancelAnimationFrame(refitFrame);
      };

    })();
    return () => {
      disposed = true;
      stopTimers();
      socket?.close();
      typeRef.current = () => false;
      observer?.disconnect();
      cleanupTerm?.();
      searchRef.current = null;
      fitRef.current = () => undefined;
    };
  }, [packageId, attempt]);

  // Back in the shell, the screen is measured again: it could not be while hidden.
  useEffect(() => {
    if (!inShell) {
      setSearching(false);
      setMenu(null);
      return;
    }
    const frame = requestAnimationFrame(() => {
      fitRef.current();
      if (focusOnShow.current) focusRef.current();
      focusOnShow.current = false;
    });
    return () => cancelAnimationFrame(frame);
  }, [inShell]);

  const choose = (next: PaneView, byPointer: boolean) => {
    // A click on Shell means the person is about to type; arrow keys keep focus on the tabs.
    focusOnShow.current = byPointer && next === "shell";
    setChoice(next);
  };

  const chooseDetail = (d: RunDetail) => {
    setDetail(d);
    writeDetail(d);
  };

  const end = async () => {
    setMenu(null);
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

  const togglePrompt = () => {
    const next = !promptOn;
    setPromptOn(next);
    try {
      localStorage.setItem(PROMPT_KEY, next ? "on" : "off");
    } catch {
      /* storage off */
    }
    setNote(`Card prompt ${next ? "on" : "off"}. It applies to the next terminal: end this one and start again.`);
  };

  const togglePin = () => {
    const next = !pinShown;
    setPinShown(next);
    try {
      localStorage.setItem(PIN_KEY, next ? "shown" : "hidden");
    } catch {
      /* storage off */
    }
  };

  const copyLastOutput = () => {
    const text = marksRef.current?.lastOutput();
    if (text === null || text === undefined) return;
    void navigator.clipboard?.writeText(text).then(
      () => setNote("Copied the last command's output."),
      () => setNote("The output could not be copied."),
    );
  };

  const runAction = (a: CardTerminalAction) => {
    setMenu(null);
    // A command whose files the card changed is typed but not run: it runs the agent's version of it
    // in your own shell, outside the sandbox, so you read what it does first and press Enter yourself.
    if (a.changed) {
      if (!typeRef.current(a.command, false)) return;
      const runs = a.changed.runs ? ` It now runs: ${a.changed.runs}` : "";
      setNote(`This card changed ${a.changed.files.join(", ")}, which decides what ${a.command} runs.${runs} Read it, then press Enter to run it here.`);
      return;
    }
    typeRef.current(a.command);
  };

  const s = status.data;
  const name = (runtime: string) => AGENT_NAMES[runtime] ?? runtime;
  // The agent running in this terminal now (from its own session record) leads; the card's own run
  // follows. Usage is the running agent's own report where it gives one, else the fuel gauge's.
  const liveAgent = s?.live ?? null;
  const ctx = contextWords(liveAgent?.context_used ?? null, liveAgent?.context_limit ?? null);
  const use = liveUsage(liveAgent?.limits) ?? usageFor(liveAgent?.runtime ?? s?.agent?.runtime, usage.data?.providers);
  // The frame takes the colour of the agent this terminal belongs to: the one running in it now, else
  // the card's own. A plain shell, or an agent with no colour of its own (user-named), stays neutral.
  const owner = liveAgent?.runtime ?? s?.agent?.runtime ?? null;
  // The status bar sheds pieces, one more at a time in a fixed order (BAR_STEPS), until the rest fits.
  // The check runs after every change to what it shows or to its width, and starts from everything.
  const fitKey = JSON.stringify([barWidth, fontsLoaded, state, size, s?.git, s?.agent, s?.live?.model, use?.text, term?.folder]);
  const dropped = fit.key === fitKey ? fit.dropped : 0;
  const bar = barPieces(dropped);
  useLayoutEffect(() => {
    const el = barRef.current;
    if (!el) return;
    // Too wide: the bar itself runs over, or a piece that may shrink (the branch, the agent) is already cut.
    const cut = (c: Element) => c.scrollWidth > c.clientWidth + 1;
    const over = cut(el) || Array.from(el.children).some(cut) || Array.from(el.querySelectorAll(".ct-bname")).some(cut);
    if (over && dropped < BAR_STEPS.length) setFit({ key: fitKey, dropped: dropped + 1 });
    else if (fit.key !== fitKey) setFit({ key: fitKey, dropped });
  });
  const cardModel = modelName(s?.agent?.model);
  const cardTokens = runTokenWords(s?.agent?.tokens);
  const tint = owner ? markOf(owner)?.color : undefined;

  // The control strip: who this terminal belongs to, how the card stands, and one primary action.
  const view = pkg.data;
  const lamp = cardLamp(view);
  const who = owner ? name(owner) : repo !== undefined ? (repo.split(/[\\/]/).filter(Boolean).pop() ?? "Terminal") : "Terminal";
  const role = s?.agent && (!liveAgent || liveAgent.runtime === s.agent.runtime) ? (s.agent.role === "pre-check" ? "checker" : s.agent.role === "intake" ? "planner" : "author") : null;
  const raised = activeAlarms({
    view,
    shell: state,
    shellLostAt: seen("shell-lost", state === "failed"),
    usage: use,
    usageSince: seen("usage", !!use && use.level !== "ok"),
    agentName: s?.agent ? name(s.agent.runtime) : "The agent",
  });
  const tiles = annunciate(raised, acked, shelved);
  const topLevel = tiles.find((t) => !t.acknowledged)?.level ?? tiles[0]?.level ?? null;
  const act = (a: Annunciation) => {
    switch (a.action.kind) {
      case "answer":
        setAnswering((v) => !v);
        break;
      case "show-run":
        choose("run", true);
        break;
      case "restart-shell":
        setAttempt((n) => n + 1);
        break;
      case "back-to-card":
        // Over the card in the side panel: back to it. On a page of its own: to the card's page.
        if (back) back();
        else void navigate({ to: "/packages/$id", params: { id: packageId } });
        break;
      case "open-usage":
        void navigate({ to: "/control-room" });
        break;
    }
    setAcked((prev) => new Set(prev).add(ackKey(a)));
  };
  const shelve = (a: Annunciation) => {
    if (a.shelvable === false) return;
    const next = { ...readShelved(), [a.id]: Date.now() + SHELVE_MS };
    writeShelved(next);
    setShelved(next);
  };
  // With a tile raised, the tile owns the action; the strip keeps only its menu.
  const checks = live && s ? s.run : [];
  const primary = inShell && tiles.length === 0 ? checks[0] : undefined;

  return (
    <div
      className="card-terminal"
      data-agent={tint ? owner! : undefined}
      style={tint ? ({ "--ct-tint": tint } as React.CSSProperties) : undefined}
      onKeyDown={(e) => e.key === "Escape" && menu && setMenu(null)}>
      <div className="ct-top small" data-level={topLevel ?? undefined}>
        <span className="ct-who">
          {owner ? <AgentMark id={owner} name={who} size={16} /> : <span className="ct-who-mark mono" aria-hidden="true">›_</span>}
          <span className="ct-who-name">{who}</span>
          {role && <span className="ct-role mono">{role}</span>}
        </span>
        {inShell && searching ? (
          // Search takes the lamp's place in the strip, so it never covers the screen (the end of a long
          // prompt sat under it) and never resizes the terminal under a running program.
          <SearchBar onFind={searchRef} onClose={() => { searchRef.current?.clear(); setSearching(false); focusRef.current(); }} />
        ) : (
          <>
            {lamp && (
              <span className="ct-lamp" data-level={topLevel ?? undefined} title={lamp.since ? `Since ${new Date(lamp.since).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : undefined}>
                <span className="ct-lamp-dot" aria-hidden="true" />
                {lamp.word}
                {lamp.since && <span className="ct-lamp-clock mono">{clock(Date.now() - lamp.since)}</span>}
              </span>
            )}
            <span className="ct-top-fill" />
          </>
        )}
        {repo === undefined && <Switch label="View" kind="tabs" panelId={panels} value={pane} options={PANES} onChange={choose} />}
        {inShell && (
        <span className="ct-actions">
          {primary && (
            <button type="button" className="btn primary small ct-primary" title={primary.changed ? `${primary.command}: this card changed ${primary.changed.files.join(", ")}, so it is typed for you to read, not run` : primary.command} onClick={() => runAction(primary)}>
              {checks.length > 1 ? primary.label : "Run checks"}
            </button>
          )}
          {live && s && s.resume.length > 0 && (
            <Menu label="Resume" open={menu === "resume"} onToggle={() => setMenu(menu === "resume" ? null : "resume")}>
              {s.resume.map((a) => (
                <button key={a.id} type="button" role="menuitem" onClick={() => runAction(a)}>
                  {a.label}
                </button>
              ))}
            </Menu>
          )}
          {state === "live" ? (
            <Menu label="⋯" aria="More" open={menu === "more"} onToggle={() => setMenu(menu === "more" ? null : "more")}>
              {checks.filter((a) => a !== primary).map((a) => (
                <button key={a.id} type="button" role="menuitem" title={a.command} onClick={() => runAction(a)}>
                  {a.label}
                </button>
              ))}
              <button type="button" role="menuitem" onClick={() => { setMenu(null); setSearching(true); }}>
                Search <kbd>{keyHint("F")}</kbd>
              </button>
              {lastCmd && (
                <button type="button" role="menuitem" onClick={() => { setMenu(null); copyLastOutput(); }}>
                  Copy last output
                </button>
              )}
              {!page && (
                <button type="button" role="menuitem" onClick={() => {
                  setMenu(null);
                  if (repo === undefined) void navigate({ to: "/packages/$id/terminal", params: { id: packageId } });
                  else void navigate({ to: "/terminals/repo", search: { path: repo } });
                }}>
                  Open full window
                </button>
              )}
              <button type="button" role="menuitem" onClick={() => { setMenu(null); togglePin(); }}>
                {pinShown ? "Hide the last-sent line" : "Show the last-sent line"}
              </button>
              <button type="button" role="menuitem" title="A short prompt with the card's branch, changes and last exit code. Your own prompt is never replaced. Applies to the next terminal." onClick={() => { setMenu(null); togglePrompt(); }}>
                Card prompt: {promptOn ? "on" : "off"}
              </button>
              <button type="button" role="menuitem" className="danger" onClick={() => void end()}>
                End terminal
              </button>
            </Menu>
          ) : state === "ended" && !restarted ? (
            <button type="button" className="btn small" onClick={() => setAttempt((n) => n + 1)}>
              Start again
            </button>
          ) : state === "refused" && hiddenAsk ? (
            <button type="button" className="btn small" title="Start the terminal with those files left as they are." onClick={() => { openAnyway.current = true; setAttempt((n) => n + 1); }}>
              Open anyway
            </button>
          ) : state === "refused" && refusedRetry ? (
            <button type="button" className="btn small" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </button>
          ) : null}
        </span>
        )}
      </div>
      <TerminalAnnunciator
        items={tiles}
        busy={answering ? "question" : null}
        onAction={act}
        onAcknowledge={(a) => setAcked((prev) => new Set(prev).add(ackKey(a)))}
        onShelve={shelve}
      />
      {answering && view?.question && (
        <div className="ct-answer">
          <p className="small">{view.question.question}</p>
          <AnswerQuestion packageId={packageId} question={view.question} onDone={() => { setAnswering(false); void pkg.refetch(); }} />
        </div>
      )}
      {inShell && pinShown && (
        // Always there while shown, so the first line sent never resizes the terminal under a program.
        <div className="ct-pin-row">
          {last ? (
            <button type="button" className="ct-pin mono" title={`Last thing you sent, ${ago(last.at)}. Click to type it again; Enter runs it.`} onClick={() => typeRef.current(last.text, false)} disabled={!live}>
              <span className="ct-pin-label">Last sent</span>
              <span className="ct-pin-text">{last.text}</span>
              <span className="ct-pin-age muted">{ago(last.at)}</span>
            </button>
          ) : (
            <span className="ct-pin-empty muted">Your last command or prompt stays here.</span>
          )}
        </div>
      )}
      {note && inShell && (
        <p className="small muted card-terminal-note" role="status">
          {note}
        </p>
      )}
      {restarted && (
        // In Run as well as Shell: the restart ended the shell whichever view was showing.
        <p className="small muted card-terminal-note ct-restarted" role="status">
          {STOPPED}
          <button type="button" className="btn small" onClick={() => setAttempt((n) => n + 1)}>
            Start again
          </button>
        </p>
      )}
      <div className="ct-screen-wrap">
        <div
          ref={host}
          className="card-terminal-screen"
          id={`${panels}-shell`}
          role="tabpanel"
          aria-labelledby={`${panels}-tab-shell`}
          aria-label="Terminal"
          hidden={!inShell}
          data-own-escape=""
        />
        {!inShell && (
          <div ref={runPanel} className="ct-panel" id={`${panels}-run`} role="tabpanel" aria-labelledby={`${panels}-tab-run`} tabIndex={-1}>
            {pane === null ? (
              <p className="ct-run-empty small muted">Loading…</p>
            ) : (
              <RunPane packageId={packageId} run={run} detail={detail} onDetail={chooseDetail} />
            )}
          </div>
        )}
      </div>
      <div className="ct-status mono" aria-label="Terminal status" ref={barRef}>
        <span className="ct-seg" data-state={state}>
          <span className="ct-dot" aria-hidden="true" />
          {state === "opening" ? "Opening" : state === "live" ? "Live" : state === "ended" ? "Ended" : state === "refused" ? "Not opened" : "Not connected"}
        </span>
        {term && !s?.git?.branch && bar.folder && (
          <span className="ct-seg ct-folder" title={term.folder}>
            {term.folder.split(/[\\/]/).filter(Boolean).pop() ?? term.folder}
          </span>
        )}
        {s?.git?.branch && (
          <span className="ct-seg ct-branch" title={`${s.git.branch}\n${term?.folder ?? ""}\n${s.git.upstream ? `Tracking ${s.git.upstream}` : "No upstream branch"}`}>
            <span className="ct-bname">⎇ {s.git.branch}</span>
            {s.git.changed > 0 && <span className="ct-changed"> ✱{s.git.changed}</span>}
            {s.git.ahead > 0 && <span> ↑{s.git.ahead}</span>}
            {s.git.behind > 0 && <span> ↓{s.git.behind}</span>}
          </span>
        )}
        {lastCmd && inShell && (() => {
          const w = finishedWords(lastCmd);
          return (
            <span className="ct-seg ct-last" data-level={w.failed ? "full" : undefined} title={`The last command: how it ended and how long it ran. ${keyHint("Up")} and ${keyHint("Down")} jump between commands.`}>
              {w.text}
            </span>
          );
        })()}
        {liveAgent && (
          <span className="ct-seg ct-live" title={`${name(liveAgent.runtime)} is running in this folder (its own session record, updated ${ago(Date.parse(liveAgent.updated_at))})`}>
            <AgentMark id={liveAgent.runtime} name={name(liveAgent.runtime)} size={14} /> {name(liveAgent.runtime)}
            {liveAgent.model && <span className="muted"> · {liveAgent.model}</span>}
            {ctx && (
              <span className="ct-ctx" data-level={ctx.level}>
                {" "}
                · {ctx.text}
              </span>
            )}
          </span>
        )}
        {s?.agent && (
          <span className="ct-seg ct-agent" data-run={s.agent.status} title="The card's agent, its model, and how its latest run stands">
            {liveAgent ? "card: " : <><AgentMark id={s.agent.runtime} name={name(s.agent.runtime)} size={14} /> </>}
            {liveAgent?.runtime === s.agent.runtime ? "" : name(s.agent.runtime)}
            {!liveAgent && cardModel && bar.model && (
              <span className="muted ct-model" title={s.agent.model_source === "reported" || s.agent.model_source === "log" ? "The model the agent reported using" : "The model this run asked for (the agent has not reported one yet)"}> · {cardModel}</span>
            )}
            {!liveAgent && cardTokens && bar.tokens && (
              <span className="muted ct-tok" title={cardTokens.title}> · {cardTokens.text}</span>
            )}
            <span className="muted">
              {liveAgent?.runtime === s.agent.runtime ? "" : " · "}
              {runWords(s.agent.role, s.agent.status, !bar.role)}
            </span>
          </span>
        )}
        {use && bar.usage && (
          <span className="ct-seg" data-level={use.level} title={use.resets ? `Usage window resets at ${use.resets}` : "Usage window"}>
            {use.text}
            {use.resets && bar.resets && <span className="muted"> · resets {use.resets}</span>}
          </span>
        )}
        {size && bar.size && <span className="ct-seg ct-size muted">{size.cols}×{size.rows}</span>}
      </div>
    </div>
  );
}

function Menu({ label, aria, open, onToggle, children }: { label: string; aria?: string; open: boolean; onToggle: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  // A click anywhere else closes it.
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onToggle();
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open, onToggle]);
  return (
    // Escape closes the menu, not the panel.
    <span className="ct-menu" ref={ref} data-own-escape="">
      <button type="button" className="btn ghost small" aria-haspopup="menu" aria-expanded={open} aria-label={aria} onClick={onToggle}>
        {label}
        {aria ? null : " ▾"}
      </button>
      {open && (
        <span className="ct-menu-list" role="menu">
          {children}
        </span>
      )}
    </span>
  );
}

function SearchBar({ onFind, onClose }: { onFind: React.RefObject<{ next: (q: string) => void; prev: (q: string) => void } | null>; onClose: () => void }) {
  const [q, setQ] = useState("");
  return (
    <div className="ct-search small" data-own-escape="">
      <input
        autoFocus
        aria-label="Search the terminal"
        placeholder="Search"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          if (e.target.value) onFind.current?.next(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.shiftKey ? onFind.current?.prev : onFind.current?.next)?.(q);
          if (e.key === "Escape") {
            e.stopPropagation();
            onClose();
          }
        }}
      />
      <button type="button" className="btn ghost small" aria-label="Previous match" onClick={() => onFind.current?.prev(q)}>
        ↑
      </button>
      <button type="button" className="btn ghost small" aria-label="Next match" onClick={() => onFind.current?.next(q)}>
        ↓
      </button>
      <button type="button" className="btn ghost small" aria-label="Close search" onClick={onClose}>
        ✕
      </button>
    </div>
  );
}

/** A screen smaller than this is not a screen: fitting it would send a sliver of a size to the shell. */
const MIN_FIT_WIDTH = 40;
const MIN_FIT_HEIGHT = 20;

type PaneView = "run" | "shell";
const PANES = [
  { id: "run", label: "Run" },
  { id: "shell", label: "Shell" },
] as const;

const ENDED_BY_YOU = "Terminal ended. Everything it started has stopped.";
const STOPPED = "Control Rod stopped, so this shell ended. Start again once it is back.";
const PIN_KEY = "controlrod.terminal.pin";
/** The person's choice of the card prompt, kept in this browser; applied when the next terminal starts. */
const PROMPT_KEY = "controlrod.terminal.prompt";

function readPrompt(): boolean {
  try {
    return localStorage.getItem(PROMPT_KEY) !== "off";
  } catch {
    return true;
  }
}

/**
 * The last line sent in a terminal, kept in this page's memory so reopening the drawer keeps it. Never
 * written to browser storage: a command line can hold a password or token typed as an argument.
 */
const lastSent = new Map<string, { text: string; at: number }>();

function readLast(id: string): { text: string; at: number } | null {
  return lastSent.get(id) ?? null;
}

function writeLast(id: string, v: { text: string; at: number } | null) {
  if (v) lastSent.set(id, v);
  else lastSent.delete(id);
}

/** Clears what earlier versions kept in browser storage. */
try {
  for (let i = sessionStorage.length - 1; i >= 0; i--) {
    const k = sessionStorage.key(i);
    if (k?.startsWith("controlrod.terminal.last.")) sessionStorage.removeItem(k);
  }
} catch {
  /* storage off */
}

/** The last three parts of a folder path, so the card's own folder name stays readable in a narrow bar. */
export function shortFolder(folder: string): string {
  const parts = folder.split(/[\\/]/).filter(Boolean);
  return parts.length <= 3 ? folder : `…/${parts.slice(-3).join("/")}`;
}
