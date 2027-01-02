import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { ApiError, explain } from "../../api/client.js";
import { sessionGeneration, stillCurrent } from "../../lib/session.js";
import { WorkspaceProjectUser } from "../../lib/projects.js";
import { placement, rememberThread, stillSelected, useThreadSpace, type Space, type Origin } from "./threads.js";
import { pictureUrl } from "./attach.js";
import { seatsOf, type Mode } from "./seats.js";
import { readString, writeString } from "../../lib/storage.js";
import type { SeenTask } from "./reviewState.js";
import { checkInterrupted } from "./restoration.js";
import { chat, resumeTurn, stream, type ChatEvent, type Depth, type Picture, type Question, type Source, type Turn } from "./client.js";

/** What the assistants may look into. */
export type About = { id: string; name: string };
/** Without a choice of its own, a question keeps the place the conversation is about. Null means none. */
export type Draft = { about?: About | null; pasted?: boolean; text: string; sources: Source[]; pictures: Picture[]; mode: Mode };
export function blank(): Draft { return { text: "", sources: [], pictures: [], mode: "chat" }; }
const modeOf = (depth: Depth): Mode => depth === "council" || depth === "deep" ? depth : "chat";
export const running = (t: Turn) => t.state === "running" || t.state === "pending";
export const threadKey = (id: string) => ["chat", "thread", id];

// A focus refresh can replace the viewer. Wait for it before sending a saved ID.
export function sessionRefresh(qc: QueryClient) {
  const session = qc.getQueryCache().find({ queryKey: ["session"], exact: true });
  return session?.state.fetchStatus === "fetching" ? session.promise : undefined;
}

// A dropped reply can race the commit. Check the original key twice at most,
// sharing one deadline across session refreshes and reads. Never retry the POST.
async function recoverAttempt(qc: QueryClient, current: () => boolean, thread: string, key: string) {
  const signal = AbortSignal.timeout(5000);
  const expired = new Promise<void>(resolve => {
    signal.addEventListener("abort", () => resolve(), { once: true });
  });
  async function checkSession() {
    const refresh = sessionRefresh(qc);
    if (refresh) await Promise.race([refresh, expired]);
    signal.throwIfAborted();
    if (!current()) throw new Error("Session changed.");
  }
  for (let read = 0; ; ++read) {
    await checkSession();
    let attempt;
    try {
      attempt = await chat.attempt(thread, key, signal);
    } catch (error) {
      if (read || !current() || signal.aborted ||
          error instanceof ApiError && error.status !== 404 && error.status < 500) throw error;
      await new Promise(resolve => setTimeout(resolve, 300));
      continue;
    }
    await checkSession();
    return attempt;
  }
}

interface Run {
  readback?: { consumed: boolean };
  thread: string;
  projectScope: string | undefined;
  draftScope?: string;
  unsavedLink?: boolean;
  turn: Turn;
  status: string;
  stopping: boolean;
  error?: string;
  disconnected?: boolean;
  /** Waiting for evidence of work after a stream break or the end of the last active reply. */
  awaitingEvent?: boolean;
  /** What each assistant is doing right now. */
  steps?: Record<string, string>;
  retryDraft?: Draft;
}

// Only events since this connection's snapshot can confirm a seat is still working.
function activity(r: Run, liveSeats: Set<string>, event: ChatEvent) {
  if (event.kind !== "reply" && event.kind !== "stage" && event.kind !== "look" && event.kind !== "delta") return;
  if (event.seat === undefined) {
    r.awaitingEvent = false;
    r.status = event.kind === "delta" ? "Writing" : event.text;
    return;
  }
  const ended = event.kind === "reply" && event.state !== "running";
  if (ended) liveSeats.delete(event.seat);
  else liveSeats.add(event.seat);
  const pending = r.turn.replies?.filter(reply => reply.state === "running") ?? [];
  const active = pending.filter(reply => liveSeats.has(reply.seat));
  r.awaitingEvent = ended && !active.length;
  if (r.awaitingEvent) r.status = pending.length ? "Reconnecting" : "Waiting for the result";
  else if (active.length) r.status = "Waiting for " + active.map(reply => reply.name).join(", ");
  // A critique can look things up after the original answers have ended.
  else r.status = event.kind === "delta" ? "Writing" : event.text;
}

// The observer lives above the route tree, so switching to Code leaves Stop available.
// No conversation text goes to browser storage or the Code action system.
function useChatRun() {
  const qc = useQueryClient();
  const router = useRouter();
  const { space } = useThreadSpace();
  const selected = useRef(space);
  useLayoutEffect(() => { selected.current = space; }, [space]);
  const [view, setView] = useState<Run>();
  const active = useRef<Run | undefined>(undefined);
  const reader = useRef<AbortController | undefined>(undefined);
  // This session survives navigation, including while chat.create() has no ID.
  // Only the handoff into the same answer's thread may keep automatic speech.
  useEffect(() => router.subscribe("onBeforeNavigate", ({ toLocation }) => {
    const r = active.current;
    if (!r?.readback) return;
    const target = r.thread ? "/chat/" + encodeURIComponent(r.thread) : "/chat";
    if (toLocation.pathname !== target) r.readback.consumed = true;
  }), [router]);
  useEffect(() => () => {
    reader.current?.abort();
    active.current = undefined;
  }, []);

  const paint = (r: Run) => {
    if (active.current === r) setView({ ...r, turn: { ...r.turn } });
  };

  // A refetched snapshot or Stop acknowledgement can finish a turn even if
  // its SSE reader never receives the last frame. Ignore older threads and turns.
  function reconcile(thread: string, saved: Turn) {
    const r = active.current;
    if (!r || r.thread !== thread || !saved.turnId || r.turn.turnId !== saved.turnId ||
        !running(r.turn) || running(saved)) return;
    reader.current?.abort();
    r.turn = saved;
    r.status = saved.reason || "";
    r.stopping = false;
    delete r.disconnected;
    delete r.error;
    paint(r);
    void qc.invalidateQueries({ queryKey: ["chat", "history"] });
  }

  async function stop() {
    const r = active.current;
    if (!r || !running(r.turn) || r.stopping) return;
    r.stopping = true;
    delete r.error;
    paint(r);
    if (r.turn.turnId) await cancel(r);
  }
  async function cancel(r: Run) {
    const generation = sessionGeneration();
    try {
      const { state } = await chat.stop(r.turn.turnId);
      if (!stillCurrent(generation) || active.current !== r || !running(r.turn)) return;
      if (state === "completed" || state === "cancelled" || state === "failed" || state === "interrupted") {
        reconcile(r.thread, { ...r.turn, state });
        void qc.invalidateQueries({ queryKey: threadKey(r.thread) });
      }
    } catch (error) {
      if (stillCurrent(generation) && active.current === r && running(r.turn)) {
        r.stopping = false;
        r.error = explain(error, "Stop was not confirmed. Try again.");
        paint(r);
      }
    }
  }

  async function observe(r: Run, source: "start" | "resume" = "resume") {
    reader.current?.abort();
    const controller = new AbortController();
    reader.current = controller;
    const generation = sessionGeneration();
    const current = () => !controller.signal.aborted && active.current === r && stillCurrent(generation);
    let frame: number | undefined;
    const flush = () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
      if (current()) paint(r);
    };
    delete r.disconnected;
    delete r.error;
    const waiting = r.turn.lookup ? "Looking up the selected row" : "Waiting for " + (r.turn.model || "the answer");
    r.awaitingEvent = source === "resume";
    r.status = r.awaitingEvent ? "Reconnecting" : waiting;
    flush();
    for (let attempt = 0; current(); ++attempt) {
      try {
        // A recovered ID and a previous stream cursor both precede possible replay.
        // Take the saved content and cursor together before accepting new activity.
        let canConfirm = source === "start" && attempt === 0;
        if (!canConfirm) {
          const refresh = sessionRefresh(qc);
          if (refresh) await refresh;
          if (!current()) return;
          const saved = await resumeTurn(r.thread, r.turn, controller.signal);
          if (!current()) return;
          if (saved) {
            if (!running(saved)) {
              reconcile(r.thread, saved);
              void qc.invalidateQueries({ queryKey: threadKey(r.thread) });
              return;
            }
            r.turn = saved;
            delete r.steps;
            canConfirm = true;
            flush();
          }
        }
        // The session may also have started refreshing during the snapshot read.
        const refresh = sessionRefresh(qc);
        if (refresh) await refresh;
        if (!current()) return;
        const liveSeats = new Set<string>();
        await stream(r.turn.turnId, r.turn.seq, controller.signal, event => {
          if (!current()) return;
          const t = r.turn;
          t.seq = event.seq;
          if (event.kind === "reply") {
            const rest = (t.replies ?? []).filter(x => x.seat !== event.seat);
            const known = t.replies?.find(x => x.seat === event.seat);
            const failed = event.state === "failed";
            const next = { ...(known ?? { seat: event.seat, name: event.text, text: "" }), state: event.state, ...(failed ? { reason: event.text } : {}) };
            t.replies = known ? t.replies!.map(x => x === known ? next : x) : [...rest, next];
          }
          if (canConfirm) activity(r, liveSeats, event);
          if (event.kind === "challenge") t.replies = (t.replies ?? []).map(x => x.seat === event.seat ? { ...x, challenge: event.text } : x);
          if (event.kind === "link" && !t.links?.some(l => l.url === event.link.url)) t.links = [...(t.links ?? []), event.link];
          if (event.kind === "look") {
            const name = event.seat === undefined ? undefined : t.replies?.find(x => x.seat === event.seat)?.name;
            t.looked = [...(t.looked ?? []), (name ? name + ": " : "") + event.text];
            if (event.seat !== undefined) r.steps = { ...r.steps, [event.seat]: event.text };
          }
          if (event.kind === "delta" && event.seat !== undefined) {
            t.replies = (t.replies ?? []).map(x => x.seat === event.seat ? { ...x, text: x.text + event.text } : x);
            frame ??= requestAnimationFrame(flush);
            return;
          }
          if (event.kind === "delta") {
            const first = !t.answer;
            t.answer += event.text;
            if (first) flush();
            else frame ??= requestAnimationFrame(flush);
            return;
          }
          if (event.kind === "stage" && event.seat !== undefined) r.steps = { ...r.steps, [event.seat]: event.text };
          if (event.kind === "source" && !t.citations.some(c => c.id === event.citation.id)) t.citations = [...t.citations, event.citation];
          if (event.kind === "finished") {
            t.state = event.state ?? "failed";
            r.status = event.text;
            r.stopping = false;
          }
          flush();
        });
        if (current()) {
          void qc.invalidateQueries({ queryKey: threadKey(r.thread) });
          void qc.invalidateQueries({ queryKey: ["chat", "history"] });
        }
        return;
      } catch (error) {
        if (!current()) return;
        if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
          active.current = undefined;
          setView(undefined);
          qc.removeQueries({ queryKey: threadKey(r.thread) });
          return;
        }
        r.awaitingEvent = true;
        r.disconnected = attempt >= 2;
        r.status = r.disconnected ? "Connection lost · Partial answer" : "Reconnecting";
        flush();
        if (r.disconnected) {
          // The last committed answer may already be available over ordinary HTTP.
          void qc.invalidateQueries({ queryKey: threadKey(r.thread) });
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 500 * (attempt + 1)));
      }
    }
  }

  // A phone drops the stream when the app goes to the background or the network changes, sometimes
  // without an error. Coming back continues the same answer from the last part received.
  const observeRef = useRef(observe);
  observeRef.current = observe;
  useEffect(() => {
    let hiddenAt: number | undefined;
    const again = (always: boolean) => {
      const r = active.current;
      if (r?.turn.turnId && running(r.turn) && (always || r.disconnected)) void observeRef.current(r);
    };
    const onVisible = () => {
      if (document.visibilityState === "hidden") { hiddenAt = Date.now(); return; }
      again(hiddenAt !== undefined && Date.now() - hiddenAt > 5000);
      hiddenAt = undefined;
    };
    const onOnline = () => again(true);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
    };
  }, []);

  // The server keeps every answer going. This screen follows the one being looked at, and only a
  // question still on its way to the server holds it in place.
  const sending = () => !!active.current && running(active.current.turn) && !active.current.turn.turnId;

  function resume(thread: string, turn: Turn) {
    if (sending() || active.current?.turn.turnId === turn.turnId) return;
    const r = { thread, projectScope: space?.scope, turn: { ...turn }, status: "Reconnecting", stopping: false };
    active.current = r;
    void observe(r);
  }

  async function submit(thread: string, question: Question, model: string, about?: About, read = false, location?: Space & { origin: Origin | undefined; draftScope: string; resumeKey: string | undefined; restoreDraft: () => void }) {
    if (sending() || active.current?.thread === thread && running(active.current.turn)) return;
    reader.current?.abort();
    const generation = sessionGeneration();
    const r: Run = {
      thread, projectScope: space?.scope, stopping: false, status: "Sending",
      ...(!thread && location ? { draftScope: location.draftScope } : {}),
      ...(read ? { readback: { consumed: false } } : {}),
      turn: { turnId: "", model, question: question.question, parentTurnId: question.parentTurnId,
        answer: "", depth: question.depth, seq: 0, citations: [], state: "pending",
        files: [
          ...(question.sources ?? []).map(s => ({ id: "", title: s.title, kind: "text" as const, type: "text/plain", size: s.text.length })),
          ...(question.pictures ?? []).map(p => ({ id: "", title: p.title, kind: "image" as const, type: p.type, size: 0, shown: pictureUrl(p) })),
        ],
        ...(about ? { about } : {}),
        ...(question.challengeOf ? { challengeOf: question.challengeOf } : {}),
        ...(question.sources?.some(s => /\.tsv$/i.test(s.title)) ? { lookup: true } : {}) },
    };
    active.current = r;
    const current = () => stillCurrent(generation) && active.current === r;
    // Creation alone submits nothing. Stop must leave this draft in its
    // original scope, even when creation fails or its response is lost.
    function leftWorkspace() {
      return location && (selected.current?.user !== location.user ||
        selected.current.scope !== location.scope || !stillSelected(location));
    }
    function restoreUnsent() {
      location?.restoreDraft();
      active.current = undefined;
      setView(undefined);
    }
    paint(r);
    let recovered = false;
    try {
      const requestKey = crypto.randomUUID();
      if (!thread) {
        const start = router.state.location;
        const { id } = await chat.create();
        if (!current()) return;
        if (r.stopping || leftWorkspace()) return restoreUnsent();
        if (location && !rememberThread(location, id, location.origin)) r.unsavedLink = true;
        r.thread = id;
        // The conversation's own page opens next and must find this answer already on it.
        paint(r);
        if (start.pathname === "/chat" && router.state.location === start) {
          void router.navigate({ to: "/chat/$threadId", params: { threadId: id }, replace: true });
        }
      }
      const { turnId } = await chat.start(r.thread, { ...question, requestKey }).catch(error => {
        if (!current() || error instanceof ApiError && error.status < 500) throw error;
        // Recover the turn without resubmitting. Its ID alone says nothing about current activity.
        recovered = true;
        return recoverAttempt(qc, current, r.thread, requestKey);
      });
      if (!current()) return;
      r.turn.turnId = turnId;
      // A new thread's first snapshot can be empty until the answer finishes.
      if (!thread && location?.resumeKey && (router.state.location.pathname === "/chat/" + r.thread ||
          router.state.location.pathname === "/chat")) writeString(location.resumeKey, r.thread);
      if (r.stopping) void cancel(r);
      void qc.invalidateQueries({ queryKey: ["chat", "history"] });
      void observe(r, recovered ? "resume" : "start");
    } catch (error) {
      if (!current()) return;
      if (!r.thread && (r.stopping || leftWorkspace())) return restoreUnsent();
      r.turn.state = "failed";
      r.stopping = false;
      if (!question.challengeOf) {
        r.retryDraft = { text: question.question, pasted: true, mode: modeOf(question.depth), sources: question.sources ?? [], pictures: question.pictures ?? [], about: about ?? null };
      }
      const refused = !recovered && error instanceof ApiError && error.status === 409;
      r.status = !r.thread || refused ? "Not sent" : "Send not confirmed";
      r.error = !r.thread ? "Could not open the conversation. Choose Retry to restore your draft." :
        recovered ? "Send was not confirmed. Check history before trying again." :
        explain(error, "Send was not confirmed. Check history before trying again.");
      paint(r);
    }
  }

  return {
    view, submit, resume, stop, reconcile,
    reconnect() { if (active.current?.disconnected) void observe(active.current); },
    clear() {
      if (active.current && running(active.current.turn)) return;
      active.current = undefined;
      setView(undefined);
    },
  };
}

function useSession() {
  // The boot marker only permits a capability probe. The authenticated API still
  // decides which operations are available. Unmarked production pages stay silent.
  const viewer = useContext(WorkspaceProjectUser);
  const [marked] = useState(() => document.head.querySelector('meta[name="controlrod-chat"][content="enabled"]') !== null ||
    (import.meta.env.DEV && import.meta.env.VITE_CONTROLROD_CHAT === "1"));
  const probe = !!viewer && marked;
  const caps = useQuery({
    queryKey: ["chat", "capabilities"], queryFn: chat.capabilities, retry: false,
    enabled: probe, staleTime: 60000,
  });
  // A phone often wakes before its connection does: keep Chat on screen unless access was refused.
  const refused = caps.isError && (!caps.data || caps.error instanceof ApiError && [401, 403].includes(caps.error.status));
  const [memory] = useState(() => ({
    drafts: new Map<string, Draft>(), scroll: new Map<string, number>(), branches: new Map<string, string>(),
    code: { to: "/" as "/", hash: "", search: {} }, chat: "/chat",
    openedTasks: new Map<string, SeenTask>(),
    cardTabs: new Map<string, string>(),
  }));
  return useMemo(() => ({ caps: probe && !refused && caps.data?.enabled === true ? caps.data : undefined, loading: probe && caps.isPending, memory }),
    [probe, refused, caps.data, caps.isPending, memory]);
}
const DestinationContext = createContext<ReturnType<typeof useSession> | null>(null);
const Context = createContext<(ReturnType<typeof useSession> & { run: ReturnType<typeof useChatRun>; setDeleted: (deleted: boolean) => void }) | null>(null);
export const useDestinationMemory = () => useContext(DestinationContext);
export const useChat = () => useContext(Context);

export function ChatSession({ children }: { children: ReactNode }) {
  const value = useSession();
  const run = useChatRun();
  const [deleted, setDeleted] = useState(false);
  // Avoid repainting the entire workspace and Code views for each answer fragment.
  return <DestinationContext.Provider value={value}>
    <Context.Provider value={{ ...value, run, setDeleted }}>{children}</Context.Provider>
    {value.caps && <span className="sr-only" role="status">{deleted && "Chat deleted."}</span>}
  </DestinationContext.Provider>;
}

export function Destinations({ onChat }: { onChat: boolean }) {
  const session = useChat();
  if (!session?.caps?.enabled) return null;
  const { memory, run } = session;
  const live = run.view && running(run.view.turn) ? run.view : undefined;
  const target = live?.thread ? "/chat/" + encodeURIComponent(live.thread) : memory.chat;
  return <nav aria-label="Destination" className="destinations">
    <Link to={target as "/chat"} aria-current={onChat ? "page" : undefined}>Chat</Link>
    <Link {...memory.code} aria-current={!onChat ? "page" : undefined}>Code</Link>
    {!onChat && live && <span role="status">Chat · {live.stopping ? "Stopping" : live.status}{" "}
      <button className="link" disabled={live.stopping} onClick={() => void run.stop()}>Stop</button>
    </span>}
  </nav>;
}

export function useDestinations(path: string) {
  const session = useDestinationMemory();
  const location = useRouterState({ select: s => s.location });
  const launch = path === "/" && !location.hash && Object.keys(location.search).length === 1 &&
    String(location.search["launch" as keyof typeof location.search]) === "1";
  const navigate = useNavigate();
  const onChat = /^\/chat(?:\/|$)/.test(path);
  const enabled = session?.caps?.enabled === true;
  const router = useRouter();
  const { resume: key, space } = useThreadSpace();
  const ready = seatsOf(session?.caps).some(seat => seat.ready);
  const settled = !!session && !session.loading;
  if (session) {
    if (onChat) session.memory.chat = path;
    else if ((path === "/" && !launch) || path.startsWith("/packages/")) {
      session.memory.code = { to: path as "/", hash: location.hash, search: location.search };
    }
  }
  useEffect(() => {
    if (!launch || !settled) return;
    // The launch marker opens Chat even during provider setup. Explicit Code routes stay put.
    const reloaded = (performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined)?.type === "reload";
    if (!enabled || reloaded) {
      void navigate({ to: "/", replace: true });
      return;
    }
    // A thread filed under another project would open to a refusal here.
    const saved = key && space && placement(space, readString(key) ?? "");
    if (!ready || !key || saved && saved.scope !== space?.scope) {
      void navigate({ to: "/chat", replace: true });
      return;
    }
    const generation = sessionGeneration();
    return checkInterrupted(key, thread => {
      if (!stillCurrent(generation) || router.latestLocation.href !== location.href) return;
      if (thread) void navigate({ to: "/chat/$threadId", params: { threadId: thread }, replace: true });
      else void navigate({ to: "/chat", replace: true });
    });
  }, [settled, enabled, ready, launch, key, space, location, router, navigate]);
  return { enabled, onChat, launching: launch && (enabled || session?.loading) };
}
