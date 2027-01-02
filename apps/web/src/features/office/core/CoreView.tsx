import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { AgentFigure, AttentionItem, ScramSummary } from "../../../api/types.js";
import { CloseX } from "../../../components/CloseX.js";
import { type BulkResult, runBulk } from "../../../lib/inboxBulk.js";
import { canRunAgain, groupItems, opensInPanel } from "../../../lib/inboxGroups.js";
import { useMode } from "../../../lib/mode.js";
import { useProjects } from "../../../lib/projects.js";
import { ScramLockContext, lockedFor, lockFrom } from "../../../lib/scramLock.js";
import { useMedia } from "../../../lib/useMedia.js";
import { useNextLikeIt } from "../../../lib/useNextLikeIt.js";
import { BoardReviewDrawer } from "../../board/BoardReviewDrawer.js";
import type { Engine } from "./engine.js";
import { type CoreCard, type CoreState, IN_CORE, projectKey, headline, latticeFor, quarters } from "./model.js";
import { type Moment, inPool, lastWords, moment, readings, stateAt } from "./shift.js";
import { type PlantSound, openSound } from "./sound.js";
import { Trace, clock } from "./Trace.js";
import type { usePoolWork } from "./usePoolWork.js";
import "./core.css";

/** How long a replay of the whole shift takes. */
const REPLAY_S = 24;

const STATE_WORDS: Record<CoreState, string> = {
  hold: "Waits on you",
  work: "Running",
  unverified: "Activity unconfirmed",
  check: "Being checked",
  idle: "Waiting on something else",
  changed: "Input changed",
  trip: "Held by a SCRAM",
  stopped: "Stopped",
  fresh: "Up next",
  done: "Done",
};

export function cardWords(card: CoreCard): string {
  if (card.overlap) return "Drill hold. Real hold possible";
  if (card.unconfirmed) return card.drill ? "Drill hold unconfirmed" : "SCRAM hold unconfirmed";
  return card.drill ? "Held by a SCRAM drill" : STATE_WORDS[card.state];
}

function belongsTo(item: AttentionItem, card: CoreCard) {
  return card.isPackage ? item.package_id === card.id && !item.capture_id
    : item.kind === "permission" && item.capture_id === card.id && !item.package_id;
}

const cardsWord = (n: number) => `${n} ${n === 1 ? "card" : "cards"}`;

/**
 * The Plant as a live reactor pool (docs/office-view/plant.md). Every card is a fuel assembly: it
 * glows while an agent works on it, and a control rod stands in it while it waits on the viewer.
 * Settling the card, in the same side panel the rest of the app uses, is what lifts the rod.
 */
export function CoreView({
  floor,
  scrams,
  scramWarning,
  checkingScrams,
  refreshing,
  work,
  floorNotice,
  now,
  presenting,
  setPresenting,
  onList,
  onFail,
}: {
  floor: { figures: readonly AgentFigure[]; hidden: number; needs_me: number; inbox_items: number } | undefined;
  checkingScrams: boolean;
  refreshing: boolean;
  scramWarning: string | undefined;
  scrams: readonly ScramSummary[];
  work: ReturnType<typeof usePoolWork>;
  floorNotice: string | undefined;
  now: number;
  /** The big screen: only work anyone may see, and no controls. */
  presenting: boolean;
  setPresenting: (on: boolean) => void;
  onList: () => void;
  /** The picture could not start or was lost: the flat drawing takes over. */
  onFail: () => void;
}) {
  const { cards, items, shift, cardWarning, inboxFailed, historyFailed } = work;
  // A fresh public reading keeps the picture visible while the destination
  // query catches up. Actions, audio and replay still wait for that query.
  const uncertain = scramWarning !== undefined;
  const unknown = uncertain && !refreshing;
  const byId = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards]);
  const packageItems = useMemo(() => items?.filter((i) =>
    i.package_id && !i.capture_id && byId.get(i.package_id)?.isPackage !== false), [items, byId]);
  const groups = useMemo(() => groupItems(packageItems ?? []), [packageItems]);
  const run = useNextLikeIt(packageItems, groups);
  const mode = useMode();
  const projects = useProjects();
  const projectName = (key: string) => {
    const matches = projects.filter((p) => projectKey(p.id) === key);
    return matches.length === 1 ? matches[0]!.name : key;
  };
  const lock = useContext(ScramLockContext);

  const everywhere = scrams.filter((s) => s.scram.scope === "organization");
  const alarm = everywhere.some((s) => s.scram.drill !== true);
  const organizationLock = everywhere.length > 0;
  const projectStop = scrams.some(({ scram }) => scram.scope === "project" && !scram.drill);
  const drill = scrams.some(({ scram }) => scram.drill);
  const names = useMemo(() => quarters(cards), [cards]);
  const lattice = useMemo(() => {
    const live = cards.filter((c) => IN_CORE.has(c.state)).length;
    return latticeFor(Math.max(live, ...(shift ? readings(shift, now, 60).map((r) => r.inCore) : [])));
  }, [cards, shift, now]);

  const [playback, setReplay] = useState<{ at: number; playing: boolean }>();
  const holdActive = scrams.length > 0 || lock.organization || lock.projects.size > 0 || cards.some((c) => c.state === "trip");
  const replayReason = uncertain ? "Replay unavailable until SCRAM status is known."
    : holdActive ? "Replay unavailable during a hold or drill."
    : historyFailed ? "Replay unavailable while history is stale."
    : shift?.first === undefined ? "No recorded state to replay for current cards." : undefined;
  const replayBlocked = replayReason !== undefined;
  const replay = shift && !replayBlocked && playback && playback.at >= shift.from ? playback : undefined;
  useEffect(() => {
    if (playback && !replay) setReplay(undefined);
  }, [playback, replay]);
  const [seen, setSeen] = useState<Moment>();
  const [project, setProject] = useState<string>();
  const [pointed, setPointed] = useState<string>();
  const [request, setRequest] = useState<string>();
  const closeRequest = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (request) closeRequest.current?.focus();
  }, [request]);
  const dismissRequest = () => {
    setRequest(undefined);
    canvas.current?.focus();
  };
  const [asking, setAsking] = useState<AttentionItem[]>();
  const [bulk, setBulk] = useState<string>();
  const [pending, setPending] = useState(false);
  const [soundFailed, setSoundFailed] = useState(false);
  const nextButton = useRef<HTMLButtonElement>(null);
  const bulkButton = useRef<HTMLButtonElement>(null);
  const [sound, setSound] = useState<PlantSound>();
  const [ready, setReady] = useState(false);
  const phone = useMedia("(max-width: 640px)");
  const reduced = useMedia("(prefers-reduced-motion: reduce)");
  const canvasKey = `${presenting}-${reduced}`;
  const soundRef = useRef<PlantSound>(undefined);
  soundRef.current = sound;
  useEffect(() => () => sound?.close(), [sound]);
  useEffect(() => { if (uncertain) setSound(undefined); }, [uncertain]);

  const root = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const tipLabel = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (pointed && canvas.current?.matches(":focus-visible")) tipLabel.current?.scrollIntoView?.({ block: "nearest" });
  }, [pointed]);
  const engine = useRef<Engine>(undefined);
  // Give the initial readings a paint before shader compilation can block the main thread.
  // After startup, a failed refresh must keep the last known holds on screen.
  const [started, setStarted] = useState<string>();
  const pendingRead = !floor || work.loading || checkingScrams;
  useEffect(() => {
    if (started === canvasKey || pendingRead) return;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setStarted(canvasKey));
    });
    return () => cancelAnimationFrame(frame);
  }, [started, pendingRead, canvasKey]);

  const focus = run.openId ?? request;
  const currentLock = lockFrom(scrams);
  const projectLock = lock.projects.size > 0 || currentLock.projects.size > 0;
  const blocked = (id: string | undefined) => {
    if (uncertain || presenting) return true;
    const card = id ? byId.get(id) : undefined;
    if (!card?.project) return card?.state === "trip" || lock.organization || currentLock.organization || projectLock;
    return card.state === "trip" || lockedFor(lock, card.project).locked || lockedFor(currentLock, card.project).locked;
  };
  // Figures prioritize the viewer's item over running work. Accepted
  // packages no longer emit package items, even if totals still match.
  const conflictingCards = new Set<string>();
  if (!presenting && !inboxFailed) {
    for (const item of items ?? []) {
      const card = byId.get(item.package_id ?? item.capture_id ?? "");
      if (card && (card.state === "work" || card.state === "check" || card.state === "done") &&
          item.kind !== "scram" && belongsTo(item, card)) {
        conflictingCards.add(card.id);
      }
    }
  }
  // A restart can restore running work while the drawer remains locked.
  // Use the drawer guard for eligibility. Only the explanation needs scope.
  const liveTip = (card: CoreCard) => {
    const state = conflictingCards.has(card.id)
      ? (card.state === "done" ? "Status" : "Activity") + " unconfirmed. Inbox and plant disagree"
      : cardWords(card);
    if (presenting || !blocked(card.id)) return state;
    if (uncertain) return state + ". Cannot open until SCRAM status is confirmed";
    if (card.state === "trip") return state;
    const prefix = state + ". Cannot open during ";
    const project = scrams.filter(({ scram }) => card.project && scram.scope === "project" && projectKey(scram.project_id) === card.project);
    if (alarm) return prefix + "an organization SCRAM";
    if (organizationLock) return prefix + (project.some(({ scram }) => !scram.drill)
      ? "a project SCRAM and an organization drill" : "an organization SCRAM drill");
    if (lock.organization) return prefix + (lock.drill ? "an organization SCRAM drill" : "an organization SCRAM");
    if (!card.project) return prefix + "a project SCRAM because the project is unknown";
    const drillOnly = project.length ? project.every(({ scram }) => scram.drill) : lock.drill;
    return prefix + (drillOnly ? "a project SCRAM drill" : "a project SCRAM");
  };
  const held = (item: AttentionItem) => inboxFailed || blocked(item.package_id) ||
    (item.package_id !== undefined && byId.get(item.package_id)?.isPackage === false);
  const drawerBlocked = focus !== undefined && (blocked(focus) || (run.openId !== null && byId.get(focus)?.isPackage === false));
  useEffect(() => {
    if (drawerBlocked) {
      run.close();
      setRequest(undefined);
      canvas.current?.focus();
    }
  }, [drawerBlocked, run.close]);
  const waitingFirst = packageItems?.find((i) => opensInPanel(i) && !held(i));
  const restoreNext = useRef(false);
  useEffect(() => {
    if (!focus && restoreNext.current) {
      restoreNext.current = false;
      (nextButton.current ?? canvas.current)?.focus();
    }
  }, [focus]);
  // Keep the first available Inbox item in the label row until the viewer selects another card.
  const hiddenScene = unknown && !holdActive;
  const labelled = hiddenScene ? undefined : pointed ?? (focus || replay || presenting || organizationLock || phone ? undefined : waitingFirst?.package_id);

  const scene = { cards, shift, now, lattice, names, replay, project, focus, presenting, alarm, uncertain };
  const latest = useRef(scene);
  latest.current = scene;
  const redraw = useRef(true);
  const dirty = useRef(true);
  useEffect(() => {
    dirty.current = true;
  }, [cards, shift, lattice, names, replay]);

  useEffect(() => {
    redraw.current = true;
  }, [project, focus, labelled, phone, alarm, presenting, seen]);
  const fail = useRef(onFail);
  fail.current = onFail;
  useEffect(() => {
    const el = canvas.current;
    if (!el || started !== canvasKey) return;
    setReady(false);
    let stopped = false;
    let frame = 0;
    let stop = () => {};
    void import("./engine.js")
      .then(({ createEngine }) => {
        if (stopped) return;
        const e = createEngine(el, {
          reduced,
          knock: (kind) => soundRef.current?.knock(kind),
          onLost: () => fail.current(),
          onBadge: () => { redraw.current = true; },
        });
        engine.current = e;
        stop = () => {
          engine.current = undefined;
          e.dispose();
        };
        const fit = () => {
          redraw.current = true;
          if (el.clientWidth && el.clientHeight) e.resize(el.clientWidth, el.clientHeight);
        };
        fit();
        const size = new ResizeObserver(fit);
        const dispose = stop;
        stop = () => {
          size.disconnect();
          dispose();
        };
        size.observe(el);
        let held: ReadonlyMap<string, number> = new Map();
        let last = performance.now();
        let time = 0;
        let painted = false;
        let shown = 0;
        let was: { live: boolean; lattice: unknown } = { live: true, lattice: undefined };
        const tick = (ms: number) => {
          if (stopped || document.hidden) return;
          frame = requestAnimationFrame(tick);
          const s = latest.current;
          if (reduced && !dirty.current && !redraw.current && !s.replay?.playing) return;
          const gap = ms - last;
          // Full rate only while something moves; a calm pool needs half, and reduced motion hardly any.
          const every = reduced ? 240 : e.moving() || dragging.current || s.replay ? 0 : 30;
          if (gap < every && !redraw.current && !dirty.current) return;
          redraw.current = false;
          last = ms;
          const dt = reduced ? 0.05 : Math.max(0, Math.min(0.05, gap / 1000));
          time += dt;
          if (s.replay?.playing) {
            const at = s.replay.at + (Math.min(gap / 1000, 0.5) * (s.now - (s.shift?.from ?? s.now))) / REPLAY_S;
            // Kept in the ref every frame; React hears of it a few times a second.
            const next = at >= s.now ? undefined : { at, playing: true };
            latest.current = { ...s, replay: next };
            dirty.current = true;
            if (!next || ms - shown > 120) {
              shown = ms;
              setReplay(next);
            }
          }
          const v = latest.current;
          const live = v.replay === undefined;
          if (v.lattice !== was.lattice) {
            e.setLattice(v.lattice);
            held = new Map();
            was = { ...was, lattice: v.lattice };
          }
          if (dirty.current) {
            dirty.current = false;
            const m = moment(v.cards, v.shift, v.replay?.at, v.now, v.lattice, held, v.names);
            held = m.held;
            e.sync(m.states);
            if (live || shown === ms || !v.replay?.playing) setSeen(m);
            soundRef.current?.hum(v.uncertain ? 0 : m.counts.work + m.counts.check);
          }
          e.view.instant = live !== was.live;
          was = { ...was, live };
          Object.assign(e.view, { live, focus: v.focus, project: v.project, big: v.presenting, alarm: v.alarm });
          e.update(dt, time);
          e.render();
          if (!painted) {
            painted = true;
            setReady(true);
          }
          if (!reduced && gap > 0) e.pace(gap);
        };
        const visibility = () => {
          cancelAnimationFrame(frame);
          if (!document.hidden) {
            last = performance.now();
            redraw.current = true;
            frame = requestAnimationFrame(tick);
          }
        };
        document.addEventListener("visibilitychange", visibility);
        const release = stop;
        stop = () => {
          document.removeEventListener("visibilitychange", visibility);
          release();
        };
        visibility();
        dirty.current = true;
      })
      .catch(() => {
        if (!stopped) fail.current();
      });
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      stop();
    };
  }, [canvasKey, reduced, started]);

  /* ---------- opening a card ---------- */
  const goLive = useCallback(() => {
    setReplay(undefined);
    setPointed(undefined);
  }, []);
  const openCard = (id: string) => {
    if (blocked(id)) {
      if (!presenting && !replay) setPointed(id);
      return;
    }
    setBulk(undefined);
    goLive();
    setAsking(undefined);
    const card = byId.get(id);
    if (card?.isPackage === false) {
      run.close();
      setRequest(id);
    } else {
      setRequest(undefined);
      run.open(id);
    }
  };

  /* ---------- pointer and keys on the pool ---------- */
  const dragging = useRef<{ x: number; y: number; az: number; el: number; moved: boolean }>(undefined);
  const pick = (e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    return engine.current?.pick(e.clientX - r.left, e.clientY - r.top);
  };
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      const cam = engine.current?.cam;
      const view = root.current;
      if (!cam || !view || e.ctrlKey || e.metaKey || (!e.altKey && view.scrollHeight > view.clientHeight)) return;
      redraw.current = true;
      e.preventDefault();
      cam.zoom = Math.max(0.55, Math.min(1.3, cam.zoom * Math.exp(e.deltaY * 0.0009)));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [canvasKey]);
  const steps = useMemo(() => {
    const order: CoreState[] = ["hold", "changed", "stopped", "trip", "unverified", "work", "check", "idle", "fresh", "done"];
    const rank = (id: string, live: CoreState) => {
      const history = replay && shift?.steps.get(id);
      const state = history && replay ? stateAt(history, replay.at)[1] : live;
      return state === "unknown" || state === "absent" ? order.length : order.indexOf(state);
    };
    return cards.filter((c) => inPool(c, shift, now, replay?.at)).sort((a, b) => rank(a.id, a.state) - rank(b.id, b.state));
  }, [cards, shift, now, replay]);
  const onKey = (e: React.KeyboardEvent) => {
    if (presenting || hiddenScene) return;
    const cam = engine.current?.cam;
    if (cam && !e.ctrlKey && !e.metaKey && ["+", "=", "-", "0"].includes(e.key)) {
      e.preventDefault();
      cam.zoom = e.key === "0" ? 1 : Math.max(0.55, Math.min(1.3, cam.zoom + (e.key === "-" ? 0.1 : -0.1)));
      redraw.current = true;
      return;
    }
    const by = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (e.key === "Escape") {
      setPointed(undefined);
      return;
    }
    if (by && steps.length > 0) {
      e.preventDefault();
      const at = steps.findIndex((c) => c.id === pointed);
      setPointed(steps[at < 0 ? (by > 0 ? 0 : steps.length - 1) : (at + by + steps.length) % steps.length]!.id);
    } else if ((e.key === "Enter" || e.key === " ") && pointed && steps.some((c) => c.id === pointed)) {
      e.preventDefault();
      openCard(pointed);
    }
  };

  /* ---------- the big screen ---------- */
  const bigScreen = () => {
    run.close();
    setRequest(undefined);
    setProject(undefined);
    setBulk(undefined);
    setAsking(undefined);
    setSound(undefined);
    goLive();
    setSeen(undefined);
    setPresenting(true);
    void root.current?.requestFullscreen?.().catch(() => undefined);
  };
  const leave = useCallback(() => {
    setSeen(undefined);
    setPresenting(false);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  }, [setPresenting]);
  useEffect(() => {
    if (!presenting) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector("dialog[open], .palette")) leave();
    };
    const change = () => !document.fullscreenElement && leave();
    window.addEventListener("keydown", key);
    document.addEventListener("fullscreenchange", change);
    return () => {
      window.removeEventListener("keydown", key);
      document.removeEventListener("fullscreenchange", change);
    };
  }, [presenting, leave]);

  /* ---------- one press for cards stopped by the same thing ---------- */
  const qc = useQueryClient();
  const alike = groups.map((g) => g.items.filter((i) => canRunAgain(i) && !held(i))).find((g) => g.length > 1);
  const confirming = asking && !presenting && !organizationLock && !replay && alike && alike.length === asking.length &&
    alike.every((item, n) => item.package_id === asking[n]?.package_id && item.package_revision === asking[n]?.package_revision && item.kind === asking[n]?.kind);
  useEffect(() => {
    if (asking && !confirming) setAsking(undefined);
  }, [asking, confirming]);
  useEffect(() => {
    if (pending || !bulk) return;
    const timer = setTimeout(() => setBulk(undefined), 6000);
    return () => clearTimeout(timer);
  }, [bulk, pending]);
  const cancel = () => {
    setAsking(undefined);
    requestAnimationFrame(() => bulkButton.current?.focus());
  };
  const stopped = lockedFor(lock, null).why ?? lockedFor(currentLock, null).why;
  // runBulk checks this lock after each asynchronous package read. A failure,
  // hold or unmount cancels the rest of this confirmation, even after recovery.
  const pendingGuard = useRef<{ items: AttentionItem[]; cancelled: boolean } | undefined>(undefined);
  useLayoutEffect(() => {
    const guard = pendingGuard.current;
    if (guard && guard.items.some(held)) guard.cancelled = true;
  });
  useLayoutEffect(() => () => {
    if (pendingGuard.current) pendingGuard.current.cancelled = true;
  }, []);
  const runAgain = async (these: AttentionItem[]) => {
    if (pending || !confirming || stopped) return;
    setBulk(undefined);
    setPending(true);
    setAsking(undefined);
    run.close();
    try {
      const guard = { items: these, cancelled: false };
      pendingGuard.current = guard;
      const result: BulkResult = await runBulk("run-again", these, {
        get organization() { return guard.cancelled || lock.organization || currentLock.organization; },
        projects: new Set([...lock.projects, ...currentLock.projects]),
      }, (n) => setBulk(`Queuing ${n} of ${these.length}`));
      if (guard.cancelled) {
        setBulk(`${cardsWord(result.done)} queued. Check the current status before trying again.`);
        return;
      }
      setBulk([result.done ? `${cardsWord(result.done)} queued again.` : "", result.left.length ? `${cardsWord(result.left.length)} left as ${result.left.length === 1 ? "it was" : "they were"}: ${result.left[0]!.why}` : ""].filter(Boolean).join(" "));
    } finally {
      pendingGuard.current = undefined;
      await Promise.all(["packages", "package", "actions", "office", "office-figures", "inbox", "active-runs"].map((key) => qc.invalidateQueries({ queryKey: [key] })));
      setPending(false);
    }
  };

  /* ---------- words ---------- */
  let words: { title: string; sub: string };
  if (replay && shift) {
    const last = lastWords(shift, cards, replay.at, (now - shift.from) / 24);
    words = { title: clock(replay.at), sub: steps.length ? last ?? "Only recorded cards are shown." : "No recorded state at this time." };
  } else if (scrams.length) {
    const title = alarm ? drill ? "Organization SCRAM and drill." : "Organization SCRAM."
      : projectStop && organizationLock ? "Project SCRAM and organization drill."
      : projectStop ? drill ? "Project SCRAM and drill." : "Project SCRAM."
      : organizationLock ? "Organization SCRAM drill." : "Project SCRAM drill.";
    const pendingStop = scrams.some(({ stopped }) => !stopped || !Number.isFinite(Date.parse(stopped.at)) ||
      !Number.isFinite(stopped.runs) || !Number.isFinite(stopped.ms_to_stop));
    const running = cards.filter((c) => c.state === "work" || c.state === "check").length;
    const summary = pendingStop ? "Stopping work. Awaiting confirmation." : "Stop recorded for the original runs.";
    words = {
      title: uncertain ? `Last known: ${title}` : title,
      sub: uncertain ? "" : running ? `${summary} ${cardsWord(running)} shown running.` : summary,
    };
  } else if (unknown) words = { title: "Current holds unknown", sub: "" };
  else if (cards.some((c) => c.state === "trip")) words = { title: "Quarantine reported", sub: "Check SCRAM status." };
  else if (!floor) words = { title: "Reading the plant", sub: "" };
  else {
    const holds = cards.filter((c) => c.state === "hold");
    const incomplete = presenting || floor.hidden > 0 || cardWarning || floorNotice || inboxFailed || !items;
    const mismatch = !presenting && items && (items.length !== floor.inbox_items || floor.needs_me > items.length ||
      holds.some((card) => !items.some((item) => belongsTo(item, card))));
    words = headline(cards, items, now);
    if (conflictingCards.size && items) {
      const running = cards.filter((c) => c.state === "work" || c.state === "check").length;
      words = { title: `The plant shows ${cardsWord(running)} running. The Inbox shows ${items.length} ${items.length === 1 ? "item" : "items"}.`, sub: "" };
    } else if (incomplete || mismatch) {
      const running = cards.filter((c) => c.state === "work" || c.state === "check").length;
      words = { title: `${cardsWord(running)} shown running. ${holds.length} shown waiting on you.`, sub: "" };
    }
    if (inboxFailed) words.sub = "Inbox unavailable. Showing the last known cards.";
    else if (mismatch || conflictingCards.size) words.sub = "The Inbox and the plant disagree. Check the Inbox.";
    else if (!presenting && !items) words.sub = work.signedOut ? "Sign in to see your Inbox." : "Checking the Inbox.";
    const other = items?.filter((item) => {
      const card = byId.get(item.package_id ?? item.capture_id ?? "");
      return !card || !belongsTo(item, card);
    }).length;
    if (other) words.sub = [words.sub, other === 1 ? "1 Inbox item has no card." : `${other} Inbox items have no card.`].filter(Boolean).join(" ");
    if (!incomplete && !mismatch && !historyFailed && shift && !cards.some((c) => inPool(c, shift, now)) && !items.length) words.sub = "Add a card on the Board and it drops in here.";
  }
  const counts = hiddenScene ? undefined : seen?.counts;
  const candidate = labelled && byId.get(labelled);
  const tip = candidate && inPool(candidate, shift, now, replay?.at) ? candidate : undefined;
  const history = tip && replay && shift?.steps.get(tip.id);
  const recorded = history && replay && stateAt(history, replay.at)[1];
  const tipState = !replay ? tip?.state : recorded && recorded !== "absent" && recorded !== "unknown" ? recorded : undefined;
  const tipWords = tip && !replay ? liveTip(tip)
    : tipState === "hold" ? "Needed attention" : tipState === "idle" ? "Waiting" : tipState && STATE_WORDS[tipState];
  const asked = request ? byId.get(request) : undefined;

  return (
    <section ref={root} className="core-view" aria-labelledby="office-title" data-unknown={unknown ? "" : undefined} data-known-hold={holdActive ? "" : undefined} data-big={presenting ? "" : undefined} data-alarm={alarm ? "" : undefined} data-project-stop={projectStop && !alarm ? "" : undefined} data-drill={drill && !alarm && !projectStop ? "" : undefined}>
      <h1 id="office-title" className="sr-only">
        Plant
      </h1>
      <canvas
        key={canvasKey}
        ref={canvas}
        className="core-canvas"
        data-pointing={pointed ? "" : undefined}
        tabIndex={presenting || hiddenScene ? -1 : 0}
        role={presenting ? "img" : "application"}
        aria-label={hiddenScene ? "Reactor pool, rod positions unknown" : presenting ? "Reactor pool, internal work only" : "Reactor pool, one fuel assembly for each card. Arrow keys move between cards and Enter opens available cards. Plus and minus zoom, zero resets zoom. The List button shows the same cards as text."}
        onKeyDown={onKey}
        onBlur={() => setPointed(undefined)}
        onPointerDown={(e) => {
          // A tap sends a compatibility mousedown after pointerup. Keep it
          // from taking focus back from the intake panel's close button.
          if (e.pointerType === "touch" && !presenting) {
            const id = pick(e);
            if (id && byId.get(id)?.isPackage === false && !blocked(id)) e.preventDefault();
          }
          e.currentTarget.setPointerCapture(e.pointerId);
          const cam = engine.current?.cam;
          if (cam) dragging.current = { x: e.clientX, y: e.clientY, az: cam.uAz, el: cam.uEl, moved: false };
        }}
        onPointerMove={(e) => {
          const d = dragging.current;
          const cam = engine.current?.cam;
          if (d && cam) {
            const dx = e.clientX - d.x;
            const dy = e.clientY - d.y;
            if (Math.hypot(dx, dy) > 6) d.moved = true;
            if (d.moved) {
              redraw.current = true;
              cam.uAz = Math.max(-0.8, Math.min(0.8, d.az - dx * 0.004));
              cam.uEl = Math.max(-0.28, Math.min(0.6, d.el + dy * 0.003));
            }
          } else if (e.pointerType === "mouse" && !presenting) setPointed(pick(e));
        }}
        onPointerUp={(e) => {
          const d = dragging.current;
          dragging.current = undefined;
          if (!d || d.moved || presenting) return;
          const id = pick(e);
          if (id) openCard(id);
          else setRequest(undefined);
        }}
        onPointerCancel={() => (dragging.current = undefined)}
        onPointerLeave={(e) => { if (e.pointerType !== "touch" && !e.currentTarget.matches(":focus-visible")) setPointed(undefined); }}
      />
      {unknown && <div className="core-unknown" aria-hidden="true">
        <span>{holdActive ? "Last known holds only" : "Rod positions unknown"}</span>
      </div>}
      {(!ready || started !== canvasKey) && <p className="core-loading">Filling the pool</p>}

      <div className="core-tags">
        {counts && !focus && (
          <>
            {counts.fresh > 0 && (
              <p className="core-tag">
                Up next <span>{counts.fresh}</span>
              </p>
            )}
            {counts.done > 0 && (
              <p className="core-tag">
                Done this shift <span>{counts.done}</span>
              </p>
            )}
            {counts.stopped > 0 && (
              <p className="core-tag">
                Stopped <span>{counts.stopped}</span>
              </p>
            )}
            {counts.changed > 0 && <p className="core-tag core-changed">Input changed <span>{counts.changed}</span></p>}
            {!presenting && !phone &&
              names.map((p) => (
                <button key={p} type="button" className="core-tag core-project" aria-pressed={project === p} onClick={() => setProject((was) => (was === p ? undefined : p))}>
                  {projectName(p)}
                </button>
              ))}
          </>
        )}
        {tip && tipState && (
          <p ref={tipLabel} className="core-tag core-tip" data-state={tipState} data-drill={tip.drill ? "" : undefined}>
            <b>{tip.title}</b>
            <span>{tipWords}</span>
          </p>
        )}
      </div>
      <p className="sr-only" role="status">
        {pointed && tip && tipWords ? `${tip.title}. ${tipWords}.` : ""}
      </p>

      <header className="core-head">
        <div className="core-say">
          <h2 aria-live={replay?.playing ? "off" : "polite"}>{words.title}</h2>
          {scramWarning && <p role={checkingScrams || refreshing ? "status" : "alert"}>{scramWarning}</p>}
          {floor && floor.hidden > 0 && <p>Some work is hidden.</p>}
          {historyFailed && <p>Shift history unavailable. Recent completions may be missing.</p>}
          {words.sub && <p>{words.sub}</p>}
          {!replay && scrams.length > 0 && conflictingCards.size > 0 && <p>The Inbox and the plant disagree. Check the Inbox.</p>}
          {!replay && cards.some((c) => c.state === "unverified") && <p>Some activity could not be confirmed.</p>}
          {floorNotice && !replay && <p role="status">{floorNotice}</p>}
          {cardWarning && !replay && <p role="status">{cardWarning}</p>}
          {seen !== undefined && seen.more > 0 && <p>{seen.more} more in the list.</p>}
          {replay ? (
            <button type="button" className="core-go" onClick={goLive}>
              Back to now
            </button>
          ) : asking && confirming ? (
            <div key="confirmation" className="core-ask" role="group" aria-label="Confirm" onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel(); } }}>
              <p>Run {cardsWord(asking.length)} again? Each run uses your agents' time and limits.</p>
              <button type="button" className="core-go" disabled={stopped !== undefined} onClick={() => void runAgain(asking)}>
                Yes, run {asking.length} again
              </button>
              <button type="button" autoFocus onClick={cancel}>
                Cancel
              </button>
            </div>
          ) : (
            !presenting &&
            !uncertain &&
            !organizationLock &&
            !run.openId && (
              <div className="core-ask">
                {alike && (
                  <button type="button" className="core-go" ref={bulkButton} disabled={stopped !== undefined || pending} title={stopped} onClick={() => { setBulk(undefined); setAsking(alike); }}>
                    Run all {alike.length} again
                  </button>
                )}
                {waitingFirst ? (
                  <button type="button" className={alike ? undefined : "core-go"} ref={nextButton} onClick={() => { restoreNext.current = true; openCard(waitingFirst.package_id!); }}>
                    {alike ? "One by one" : byId.get(waitingFirst.package_id!)?.state === "done" ? "Review card" : "Take the next one"}
                  </button>
                ) : (
                  items !== undefined &&
                  items.length > 0 && (
                    <Link to="/inbox" className="core-go">
                      Open the Inbox
                    </Link>
                  )
                )}
              </div>
            )
          )}
          <p role="status">
            {!presenting && (bulk ?? (run.movedOn ? `Next: ${run.movedOn.title}. ${run.movedOn.left === 1 ? "It is the last of these." : `${run.movedOn.left} left like it.`}` : ""))}
          </p>
        </div>
        {presenting ? (
          <button type="button" className="core-leave" onClick={leave}>
            Leave big screen
          </button>
        ) : (
          <div className="core-tools">
            <button type="button" onClick={onList}>
              List
            </button>
            <button type="button" aria-pressed={sound !== undefined} disabled={soundFailed || uncertain} onClick={() => {
              try {
                const next = sound ? undefined : openSound();
                next?.hum((counts?.work ?? 0) + (counts?.check ?? 0));
                setSound(next);
              } catch {
                setSoundFailed(true);
              }
            }}>
              {soundFailed ? "No audio" : "Sound"}
            </button>
            <button type="button" onClick={bigScreen} title="Full screen for a wall or a meeting. Shows internal work only, with no controls.">
              Big screen
            </button>
          </div>
        )}
      </header>

      {asked && !drawerBlocked && (
        <aside className="core-panel" tabIndex={0} aria-label={asked.title} onKeyDown={(e) => {
          if (e.key === "Escape" && !e.defaultPrevented) {
            e.preventDefault();
            dismissRequest();
          }
        }}>
          <CloseX buttonRef={closeRequest} onClose={dismissRequest} />
          <h2>{asked.title}</h2>
          <p>{asked.cause}</p>
          <Link to="/packages" hash="captures-title">Browse recent requests</Link>
        </aside>
      )}

      {!presenting && shift && (
        <footer className="core-strip">
          <button
            type="button"
            aria-describedby="shift-note"
            disabled={replayBlocked}
            onClick={() => {
              if (replayBlocked) return;
              run.close();
              setRequest(undefined);
              setBulk(undefined);
              setReplay((r) => (r ? { ...r, playing: !r.playing } : { at: shift.first ?? shift.from, playing: true }));
            }}
          >
            {replay?.playing ? "Pause" : replay ? "Play" : "Replay the shift"}
          </button>
          <Trace disabled={replayBlocked} shift={shift} now={now} at={replay?.at} onSeek={(at) => !replayBlocked && setReplay(at >= now ? undefined : { at, playing: false })} />
          <p id="shift-note">{replayReason ?? "Current cards only, up to 12 h. Gaps are unknown."}</p>
        </footer>
      )}

      {run.openId !== null && !drawerBlocked && <BoardReviewDrawer packageId={run.openId} mode={mode} autoFocus onClose={run.close} />}
    </section>
  );
}
