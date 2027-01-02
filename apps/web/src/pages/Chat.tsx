import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useMatch, useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import { RetryAnswer } from "../features/chat/RetryAnswer.js";
import { ContinueWork, TaskShortcut, useResumeKey } from "../features/chat/Workspace.js";
import { useMedia } from "../lib/useMedia.js";
import { ApiError } from "../api/client.js";
import { useOpenNewWork } from "../lib/newWork.js";
import { useActionLock } from "../lib/scramLock.js";
import { OriginLink, useRequestFocus } from "../features/chat/ProjectThreads.js";
import { draftScope, isOrigin, placement, useThreadSpace, type Origin } from "../features/chat/threads.js";
import { blank, running, sessionRefresh, threadKey, useChat, type About, type Draft } from "../features/chat/session.js";
import { chat, type Citation, type Turn, type TurnFile } from "../features/chat/client.js";
import { again as fetchAgain, attach, without, type Attached } from "../features/chat/attach.js";
import { Chips, Files, FileView } from "../features/chat/Attachments.js";
import { useVoice } from "../features/chat/Voice.js";
import { ModelDefaults } from "../features/chat/ModelDefaults.js";
import { ComposerMenus } from "../features/chat/ComposerMenus.js";
import { Links, ResearchNotes, SeatAnswers } from "../features/chat/Council.js";
import { atWork } from "../features/chat/working.js";
import { WorkingAtom } from "../components/WorkingAtom.js";
import { cannotTake, chosen, destination, isPrivate, loadChoice, MODES, names, saveChoice, seatsOf, sizeOf, type Mode } from "../features/chat/seats.js";
import { Answer, branch, CopyAnswer, Looked, References } from "../features/chat/Transcript.js";
import { Assistants, Brief, History, Panel, Passage, Sources } from "../features/chat/Panels.js";
import { CodePage, Status } from "../features/chat/Work.js";
import "../features/chat/chat.css";

type View = "Model defaults" | "Assistants" | "History" | "Attached text" | "Attachment" | "Brief" | "Source passage" | "Status" | "Code";
const WORK: About = { id: "work", name: "My work" };
const NEXT = "What needs me now, and what should I look at first?";
/** A longer paste, such as a log, is attached instead of filling the message box. */
const LONG_PASTE = 4000;
/** What is asked when files are sent without a word. */
const JUST_FILES = "What matters in this?";
const STARTERS: { mode: Mode; text: string }[] = [
  { mode: "chat", text: "Explain how a heat exchanger pinch point limits recovery" },
  { mode: "council", text: "Should a two-person firm run its own email server?" },
  { mode: "deep", text: "What changed in ASME NQA-1 between the 2019 and 2022 editions?" },
];
// Back and Forward restore a copy of history state. Remember the viewer by
// entry, replacing the record when a new visit reuses that history slot.
const visitOwners = new Map<number, { key: string | undefined; user: string }>();

function questionLabel(question: string) {
  const text = question.trim();
  if (!text) return "Question";
  if (text.length <= 120) return text;
  for (const { index } of new Intl.Segmenter().segment(text)) {
    if (index >= 120) return text.slice(0, index).trimEnd() + "…";
  }
  return text;
}

export function Chat() {
  const session = useChat();
  const { pathname, params } = useMatch({ strict: false });
  const threadId = "threadId" in params ? params.threadId : "";
  const { space } = useThreadSpace();
  // The destination can arrive before the old match releases its params.
  // Never assign that thread to the incoming visit or mount its query.
  const visit = useRouterState({
    select: s => s.status === "pending" && s.location.pathname !== pathname ? undefined : s.location.state,
  });
  const side = visit?.sideChat;
  const entry = visit && visitOwners.get(visit.__TSR_index);
  const owner = entry && entry.key === visit?.__TSR_key ? entry.user : undefined;
  useLayoutEffect(() => {
    if (visit && threadId && space && !owner) {
      visitOwners.set(visit.__TSR_index, { key: visit.__TSR_key, user: space.user });
    }
  }, [threadId, space, owner, visit]);
  const pending = !threadId && space && isOrigin(side) && side.user === space.user && side.scope === space.scope ? side : undefined;
  const saved = threadId && space ? placement(space, threadId) : undefined;
  const resumeKey = useResumeKey(threadId);
  if (!visit) return null;
  if (session?.loading) return <p role="status">Checking Chat availability…</p>;
  if (!session?.caps?.enabled) return <section><h1>Chat is unavailable</h1><Link to="/">Open the Board</Link></section>;
  if (threadId && (!space || (owner && owner !== space.user) || (saved && saved.scope !== space.scope))) {
    return <section><h1>Chat unavailable in this workspace</h1><Link to="/chat">New chat</Link></section>;
  }
  const scope = draftScope(space, threadId, pending);
  return <Conversation key={scope} pathname={pathname} tabOnly={!!saved?.tabOnly}
    origin={pending ?? saved?.origin} thread={threadId} scope={scope} resumeKey={resumeKey} />;
}

function Conversation({ thread, scope, resumeKey, origin, tabOnly, pathname }: {
  thread: string; scope: string; resumeKey: string | undefined; origin: Origin | undefined;
  tabOnly: boolean; pathname: string;
}) {
  const { caps, run, memory } = useChat()!;
  const navigate = useNavigate();
  const openWork = useOpenNewWork();
  const workLock = useActionLock();
  const { space, project } = useThreadSpace();
  const qc = useQueryClient();
  const router = useRouter();
  const [checking, setChecking] = useState(false);
  async function check() {
    setChecking(true);
    await qc.refetchQueries({ queryKey: ["chat", "capabilities"] });
    setChecking(false);
  }
  const input = useRef<HTMLTextAreaElement>(null);
  const touch = useMedia("(pointer: coarse)");
  const [saved, setSaved] = useState(loadChoice);
  // Who is asked in this chat instead, because the usual ones cannot take what is attached. The usual choice stays saved.
  // "usual" is the person's own pick after that, which wins from then on.
  const [instead, setInstead] = useState<{ mode: Mode; ids: string[] } | "usual">();
  // A new answer, a council or a report is read from its start. A saved chat opens where it ended.
  const follow = useRef<"end" | "question">("end");
  const feed = useRef<HTMLDivElement>(null);
  const [panel, show] = useState<View | null>(null);
  const [citation, setCitation] = useState<Citation>();
  const [target, setTarget] = useState<Turn>();
  const [leaf, setLeaf] = useState(memory.branches.get(scope));
  const [edit, setEdit] = useState<Turn>();
  const [file, setFile] = useState<TurnFile>();
  const [place, setPlace] = useState<{ turn: string; path: string; line: number }>();
  const [searchAgain, setSearchAgain] = useState(false);
  const [reading, setReading] = useState(false);
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const [jump, setJump] = useState(false);
  const [notice, setNotice] = useState("");
  const [, repaintDraft] = useReducer((n: number) => n + 1, 0);
  const snapshot = useQuery({
    queryKey: threadKey(thread), enabled: !!thread, retry: false,
    queryFn: async ({ signal }) => {
      // Focus can refresh the session and this snapshot together. Session
      // changes cancel the old viewer's queries before any thread read.
      const refresh = sessionRefresh(qc);
      if (refresh) await refresh;
      signal.throwIfAborted();
      // A new entry for the same thread can share this in-flight query.
      const latest = router.latestLocation;
      const owner = visitOwners.get(latest.state.__TSR_index);
      if (latest.pathname !== pathname ||
          (owner && owner.key === latest.state.__TSR_key && owner.user !== space?.user)) {
        throw new DOMException("Chat changed", "AbortError");
      }
      return chat.read(thread);
    },
    staleTime: 0, refetchOnWindowFocus: true,
  });
  const active = run.view && run.view.thread === thread &&
    (thread || !run.view.draftScope || run.view.draftScope === scope) ? run.view : undefined;
  // Another conversation may still be answering. That holds nothing up here, except while its question is being sent.
  const elsewhere = run.view && !active && running(run.view.turn) ? run.view : undefined;
  const otherPlacement = space && elsewhere?.thread ? placement(space, elsewhere.thread) : undefined;
  const otherVisible = atWork(elsewhere) && elsewhere?.projectScope === space?.scope &&
    (!otherPlacement || otherPlacement.scope === space?.scope);
  const busy = active ? running(active.turn) : !!elsewhere && !elsewhere.turn.turnId;
  // A failed refresh keeps the saved conversation on screen, unless access to it was refused.
  const lost = snapshot.isError && (!snapshot.data ||
    snapshot.error instanceof ApiError && [401, 403, 404].includes(snapshot.error.status));
  const unavailable = !!thread && (lost || (!!snapshot.data && snapshot.data.id !== thread));
  const turns: Turn[] = unavailable ? [] : snapshot.data?.turns ?? [];
  const last = turns.at(-1);
  const persisted = active && turns.find(t => t.turnId === active.turn.turnId && !running(t));
  const preview = active && !persisted ? active : undefined;
  const all = preview ? [...turns.filter(t => t.turnId !== preview.turn.turnId), preview.turn] : turns;
  const displayed = branch(all, preview ? preview.turn.turnId : leaf);
  const versions = new Map<string | null, Turn[]>();
  for (const turn of all) {
    const group = versions.get(turn.parentTurnId) ?? [];
    group.push(turn);
    versions.set(turn.parentTurnId, group);
  }
  const head = displayed.at(-1);
  const followUp = head?.turnId ? versions.get(head.turnId)?.at(-1) : undefined;
  // The default head and an explicit selection of that same answer own one draft.
  // Keep the previous draft on its branch during a blind check, even on refusal.
  const draftKey = scope + (head?.turnId || (preview?.turn.challengeOf ? leaf || last?.turnId : leaf) || "");
  // Only migration can retarget an unfinished read. Switching versions must
  // neither move the files to the other answer nor switch back on completion.
  const readTarget = useRef<string | undefined>(undefined);
  const visibleKey = useRef(draftKey);
  // A person may start typing before the first thread snapshot or turn acknowledgement.
  // Move that provisional draft once, never between two known answer IDs.
  useLayoutEffect(() => {
    visibleKey.current = draftKey;
    if (unavailable || draftKey === scope || !head?.turnId) return;
    const early = memory.drafts.get(scope);
    if (early && !memory.drafts.has(draftKey)) {
      if (readTarget.current === scope) readTarget.current = draftKey;
      memory.drafts.set(draftKey, early);
      memory.drafts.delete(scope);
      repaintDraft();
    }
  }, [draftKey, scope, memory, head?.turnId, unavailable]);
  const draft = memory.drafts.get(draftKey) ?? blank();
  const newSideChat = !!origin && !thread && !displayed.length;
  const sending = !!run.view && running(run.view.turn) && !run.view.turn.turnId;
  const waiting = !!thread && snapshot.isPending && !active;
  const seats = seatsOf(caps);
  const table = draft.sources.length === 1 && /\.tsv$/i.test(draft.sources[0]!.title);
  const mode: Mode = table ? "chat" : draft.mode;
  // What was attached earlier goes along with a follow-up, as far as it went to a cloud assistant at all.
  const before = displayed.filter(t => !isPrivate(t, seats)).flatMap(t => t.files ?? []);
  const own = useMemo(() => sizeOf(table ? [] : draft.sources.map(s => s.text)), [table, draft.sources]);
  const written = before.reduce((n, f) => n + (f.kind === "text" ? f.size : 0), 0);
  const carried = { pictures: draft.pictures.length + before.filter(f => f.kind === "image").length, size: { text: own.text + written, bytes: own.bytes + written } };
  const lacks = (who: typeof seats) => mode === "deep" ? undefined : cannotTake(mode, who, seats, carried.pictures, carried.size);
  // A follow-up stays with those who answered when the usual ones cannot take what this chat is about.
  const answered = seats.filter(s => s.ready && (head?.seats ? head.seats.includes(s.id) : head?.model === s.name));
  const stay = !instead && before.length > 0 && answered.length > 0 && (mode === "council") === (head?.depth === "council") &&
    lacks(chosen(mode, saved, seats)) && !lacks(answered) ? { mode, ids: answered.map(s => s.id) } : undefined;
  const once = instead === "usual" ? undefined : instead ?? stay;
  const choice = once ? { ...saved, [once.mode]: once.mode === "chat" ? once.ids[0] : once.ids } : saved;
  const choose = (next: typeof choice) => {
    if (once && next[once.mode] === choice[once.mode]) next = { ...next, [once.mode]: saved[once.mode] };
    else setInstead("usual");
    saveChoice(next);
    setSaved(next);
    setNotice("");
  };
  const asked = chosen(mode, choice, seats);
  const refused = cannotTake(mode, asked, seats, draft.pictures.length, own);
  const partly = !refused && before.length ? lacks(asked) : undefined;
  const offer = refused ?? partly;
  const filesOnly = !table && !draft.text.trim() && draft.sources.length + draft.pictures.length > 0;
  // A follow-up keeps looking into the same place until another one, or none, is picked.
  const kept = head?.about ? { id: head.about.id, name: head.about.name } : null;
  const about = caps?.enabled && caps.work && mode !== "deep" && !table ? draft.about === undefined ? kept : draft.about : null;
  // Once this chat has read the person's work, searching the web again is their press, not a default.
  const read = displayed.some(t => t.about);
  const search = choice.web && (!read || searchAgain);
  const web = mode !== "deep" && !about && search && asked.some(s => s.web);
  const enough = table || asked.length >= (mode === "council" ? 2 : 1);
  const voice = useVoice(scope, active, !unavailable && !waiting,
    words => update({ ...draft, text: [draft.text.trimEnd(), words].filter(Boolean).join(" "), pasted: true }),
    () => input.current?.focus());
  const [readReplies, setReadReplies] = useState(() => !!active?.readback && !active.readback.consumed);
  const missing = mode === "council" ? saved.council?.flatMap((id, i) => {
    const seat = seats.find(s => s.id === id);
    return seat?.ready ? [] : [seat?.name ?? `Saved assistant ${i + 1}`];
  }) ?? [] : [];
  const reduced = missing.length > 0 && enough;
  const sendOnce = useRef<HTMLButtonElement>(null);
  const [savedScroll] = useState(() => memory.scroll.get(scope));
  const restored = useRef(false);

  useEffect(() => {
    if (persisted && active && running(active.turn)) run.reconcile(thread, persisted);
    else if (!busy && !active && last?.turnId && running(last)) run.resume(thread, last);
  }, [active, busy, last, persisted, run, thread]);
  // On acceptance follow the new sibling. An unsaved rejection stays on the old version.
  useEffect(() => {
    if (!active?.turn.challengeOf || !active.turn.turnId || unavailable || leaf === active.turn.turnId) return;
    memory.branches.set(scope, active.turn.turnId);
    setLeaf(active.turn.turnId);
  }, [active, leaf, memory, scope, unavailable]);
  useLayoutEffect(() => {
    if (waiting || !feed.current || !displayed.length) return;
    const el = feed.current;
    if (!restored.current) {
      restored.current = true;
      if (active || head?.depth === "council" || head?.depth === "deep") follow.current = "question";
      if (savedScroll !== undefined) {
        el.scrollTop = savedScroll;
        setJump(el.scrollHeight - el.clientHeight - el.scrollTop > 64);
        return;
      }
    }
    const settle = () => {
      const last = el.querySelector<HTMLElement>(".chat-turn:last-of-type");
      const start = last ? last.offsetTop - el.offsetTop : Infinity;
      el.scrollTop = follow.current === "question" ? Math.min(start, el.scrollHeight) : el.scrollHeight;
    };
    if (!jump) settle();
    // The keyboard opening on a phone shortens the feed: someone reading the end stays at the end.
    if (jump || typeof ResizeObserver === "undefined") return;
    // A resize can arrive before React commits the scroll handler's hold.
    // Let the reader's movement win over the initial observer notification.
    let settledAt = el.scrollTop;
    const ro = new ResizeObserver(() => {
      if (el.scrollTop < Math.min(settledAt, el.scrollHeight - el.clientHeight) - 1) return;
      settle();
      settledAt = el.scrollTop;
    });
    ro.observe(el);
    // Formatting lands a moment after the words do, and can make the answer taller.
    for (const child of el.children) ro.observe(child);
    return () => ro.disconnect();
  }, [waiting, displayed.length, head?.turnId, head?.answer, head?.state, head?.citations.length, head?.replies, savedScroll, jump, leaf]);

  useRequestFocus({ thread, feed, displayed, turns, preview: !!preview, ready: snapshot.isSuccess && !snapshot.isFetching,
    setLeaf, setNotice, setJump });

  function hasDraft(d?: Draft) {
    return d && (d.text.length > 0 || d.sources.length > 0 || d.pictures.length > 0 || d.about !== undefined || d.mode !== "chat");
  }
  function update(d: Draft) {
    // A terminal can append new answers while this draft is being composed.
    if (hasDraft(d) && head?.turnId && !preview) {
      memory.branches.set(scope, head.turnId);
      setLeaf(head.turnId);
    }
    memory.drafts.set(draftKey, d);
    repaintDraft();
    setNotice("");
  }
  // Files dropped anywhere in the window are for this question. Outside the page a browser would open them instead.
  const drop = useRef<(files: File[]) => void>(() => undefined);
  useEffect(() => { drop.current = files => void bring(files); });
  useEffect(() => {
    const carries = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
    const over = (e: DragEvent) => { if (carries(e)) { e.preventDefault(); setOver(true); } };
    const leave = (e: DragEvent) => { if (!e.relatedTarget) setOver(false); };
    const take = (e: DragEvent) => {
      if (!carries(e)) return;
      e.preventDefault();
      setOver(false);
      drop.current([...e.dataTransfer!.files]);
    };
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", take);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", take);
    };
  }, []);
  /** Adds to whatever is in the draft once reading ends, so typing can go on meanwhile. */
  async function bring(files: File[]) {
    if (!files.length || reading || readTarget.current) return;
    readTarget.current = draftKey;
    // Give a files-only draft a place in the provisional migration too.
    if (!memory.drafts.has(draftKey)) memory.drafts.set(draftKey, draft);
    setReading(true);
    setNotice(files.length === 1 ? "Reading " + (files[0]!.name || "the file") + "…" : "Reading " + files.length + " files…");
    const { next, problems } = await attach(files, draft);
    settle(next, problems.join(" "), draft);
  }
  function settle(attached: Attached, problem: string, before?: Attached) {
    const key = readTarget.current ?? draftKey;
    readTarget.current = undefined;
    const now = memory.drafts.get(key) ?? blank();
    // attach appends to its starting snapshot. Keep removals and PDF page edits
    // made during the read by taking only the newly appended files from it.
    const next = {
      ...now,
      sources: before ? [...now.sources, ...attached.sources.slice(before.sources.length)] : attached.sources,
      pictures: before ? [...now.pictures, ...attached.pictures.slice(before.pictures.length)] : attached.pictures,
    };
    if (visibleKey.current === key && draftKey === key) update(next);
    else {
      memory.drafts.set(key, next);
      repaintDraft();
    }
    setReading(false);
    setNotice(visibleKey.current === key ? problem : "");
  }
  function select(id: string) {
    if (busy) return;
    show(null);
    run.clear();
    memory.branches.set(scope, id);
    setLeaf(id);
    setEdit(undefined);
    setJump(false);
  }
  function openThread(id: string) {
    voice.stop();
    show(null);
    if (!busy) run.clear();
    if (id) void navigate({ to: "/chat/$threadId", params: { threadId: id } });
    else {
      if (!thread && !origin) update(blank());
      setEdit(undefined);
      void navigate({ to: "/chat" });
    }
    input.current?.focus();
  }
  function inspect(t: Turn, view: View) { setTarget(t); show(view); }
  function send(reducedConfirmed = false) {
    if (voice.listening) return;
    voice.stop();
    const q = draft.text.trim() || (filesOnly ? JUST_FILES : "");
    if (!q) return;
    if (!draft.pasted && q.startsWith("/")) {
      const cmd = q.toLowerCase();
      const rest = { ...draft, text: "" };
      const modes: Record<string, Mode> = { "/chat": "chat", "/council": "council", "/research": "deep" };
      if (modes[cmd]) return update({ ...rest, mode: modes[cmd] });
      if (["/code", "/new", "/history", "/threads", "/sources", "/brief", "/stop", "/model"].includes(cmd)) {
        update(rest);
        if (cmd === "/code") void navigate(memory.code);
        else if (cmd === "/new") openThread("");
        else if (cmd === "/history" || cmd === "/threads") show("History");
        else if (cmd === "/sources") show("Attached text");
        else if (cmd === "/model") show("Assistants");
        else if (cmd === "/stop") void run.stop();
        else if (head?.state === "completed") inspect(head, "Brief");
        else setNotice("Finish an answer before writing a brief.");
        return;
      }
    }
    if (busy || waiting || reading) return;
    if (refused) return;
    if (!enough) {
      if (mode === "chat" && choice.chat && seats.some(s => s.ready)) setNotice("Your saved assistant is unavailable. Choose another assistant beside Send.");
      else if (mode === "council" && seats.filter(s => s.ready).length > 1) setNotice("Choose at least two assistants for Council.");
      else if (mode === "deep" && seats.some(s => s.ready && s.web)) setNotice("Choose at least one assistant for Deep research.");
      else show("Assistants");
      return;
    }
    // Enter moves focus to the explicit one-time action. Never remember consent across drafts.
    if (reduced && !reducedConfirmed) {
      sendOnce.current?.focus();
      return;
    }
    if (mode === "council" && (reducedConfirmed !== reduced || qc.getQueryData(["chat", "capabilities"]) !== caps)) {
      setNotice("Assistants changed. Check who is ready before sending.");
      return;
    }
    if (new TextEncoder().encode(q).length > 8192) {
      setNotice("Shorten the question to 8 KiB of text or attach it instead.");
      return;
    }
    const cleared = blank();
    void run.submit(thread, {
      question: q, parentTurnId: edit ? edit.parentTurnId : head?.turnId || null,
      depth: mode === "chat" ? "auto" : mode,
      ...(caps?.seats && !table ? { seats: asked.map(s => s.id) } : {}),
      ...(web ? { web: true } : {}),
      ...(mode === "council" && choice.challenge ? { challenge: true } : {}),
      ...(draft.sources.length ? { sources: draft.sources } : {}),
      ...(draft.pictures.length ? { pictures: draft.pictures } : {}),
      ...(about ? { about: about.id } : {}),
    }, table ? "Table lookup" : asked.map(s => s.name).join(", "), about ?? undefined, voice.open && readReplies && voice.supported,
      space ? { ...space, origin, draftScope: scope, resumeKey, restoreDraft() {
        // A newer edit, including an intentional clear, wins over recovery.
        if (memory.drafts.get(draftKey) === cleared) memory.drafts.set(draftKey, draft);
      } } : undefined);
    update(cleared);
    memory.branches.delete(scope);
    follow.current = "question";
    setLeaf(undefined);
    setEdit(undefined);
    show(null);
    setJump(false);
    input.current?.focus();
  }

  /** Puts a question back in the composer, as a new version of the same turn. */
  function again(t: Turn, as?: Mode) {
    const live = preview?.turn === t ? preview.retryDraft : undefined;
    const before: Mode = t.depth === "council" || t.depth === "deep" ? t.depth : "chat";
    update({ ...(live ?? { ...draft, text: t.question, pasted: true, sources: [], pictures: [], about: t.about ? { id: t.about.id, name: t.about.name } : null }), mode: as ?? before });
    setEdit(t);
    input.current?.focus();
    // The question goes again with everything it had. What cannot be fetched is said, never left out quietly.
    const saved = live ? [] : t.files?.filter(f => f.id) ?? [];
    if (!saved.length) return;
    setReading(true);
    void fetchAgain(saved).then(got => settle(got, ""), () => settle({ sources: [], pictures: [] }, "The attachments could not be loaded. Attach them again."));
  }

  const stopButton = <button type="button" className="btn" disabled={run.view?.stopping} onClick={() => void run.stop()}>{run.view?.stopping ? "Stopping…" : elsewhere ? "Stop other chat" : "Stop"}</button>;
  if (unavailable) return <section><h1>Conversation unavailable</h1>
    {busy && <p>{active ? "Answer in progress" : "Another chat is active"} {stopButton}</p>}
    <button className="btn" onClick={() => void snapshot.refetch()}>Retry</button>{" "}
    <button className="btn" onClick={() => openThread("")}>New chat</button></section>;

  return <section className="chat-page" aria-label="Conversation" data-panel={panel ? "" : undefined}>
    <header className="chat-toolbar">
      <h1>{displayed[0]?.question || "New chat"}</h1>
      {caps?.enabled && caps.work && <button className="btn small chat-status-open" onClick={() => show("Status")}>Status</button>}
      <button className="btn small chat-history" onClick={() => show("History")}>History</button>
      <button className="btn small" disabled={busy && !thread} onClick={() => openThread("")}>+ New chat</button>
    </header>
    <div className="chat-feed" ref={feed} tabIndex={0} aria-label="Messages" role="region"
      onScroll={e => {
        if (!displayed.length) return;
        const el = e.currentTarget;
        const gap = el.scrollHeight - el.clientHeight - el.scrollTop;
        const up = el.scrollTop < (memory.scroll.get(scope) ?? 0) - 1;
        memory.scroll.set(scope, el.scrollTop);
        // The smallest scroll up holds still. Reaching the end again follows the answer.
        if (gap <= 8) setJump(false);
        else if (up || gap > 64) setJump(true);
      }}>
      {waiting ? <p role="status">Opening conversation…</p> : newSideChat ?
        <div className="chat-empty thread-intro">
          <h2>New side chat</h2>
          <p id="side-chat-context">The assistant won’t see the original messages or files. This browser saves a link back after you send if storage is available. Drafts stay when you switch chats. Reloading clears them.</p>
        </div> :
        !displayed.length ?
        <div className="chat-empty"><ContinueWork open={openThread} ready={seats.some(s => s.ready)}><h2>What would you like to know?</h2>
          {seats.some(s => s.ready) ? <div className="chat-starters">
            {STARTERS.filter(s => s.mode === "chat" || chosen(s.mode, choice, seats).length >= (s.mode === "council" ? 2 : 1)).map(s =>
              <button key={s.mode} type="button" onClick={() => { update({ ...draft, text: s.text, mode: s.mode }); input.current?.focus(); }}>
                <small>{MODES[s.mode].name}</small>{s.text}</button>)}
            {caps?.enabled && caps.work && <button type="button" onClick={() => { update({ ...draft, text: NEXT, mode: "chat", about: WORK }); input.current?.focus(); }}>
              <small>My work</small>{NEXT}</button>}
          </div> : <p>No assistant is ready yet. <button className="link" onClick={() => show("Assistants")}>Set up assistants</button></p>}
        </ContinueWork></div> :
        displayed.map(t => {
          const live = preview?.turn === t ? preview : undefined;
          const siblings = versions.get(t.parentTurnId)!;
          const complete = t.state === "completed";
          const council = t.depth === "council";
          const kind = council ? "Council" : t.depth === "deep" ? "Deep research" : "";
          const openPlace = t.about?.commit && t.turnId ? (path: string, line: number) => { setPlace({ turn: t.turnId, path, line }); show("Code"); } : undefined;
          const sideDraft = hasDraft(memory.drafts.get(draftScope(space, "", { thread, turn: t.turnId })));
          return <article className="chat-turn" aria-label={questionLabel(t.question)} tabIndex={-1} key={t.turnId || "pending"}>
            <header className="chat-author">You
              {siblings.length > 1 && <select aria-label="Answer version" value={t.turnId} disabled={busy} onChange={e => select(e.target.value)}>
                {siblings.map((v, i) => <option key={v.turnId} value={v.turnId}>Version {i + 1} · {v.model}</option>)}
              </select>}
            </header>
            <p className="chat-plain chat-question">{t.question}</p>
            {t.about && <p className="chat-about">Looking into {t.about.name}{t.about.commit && " · " + (t.about.branch ? t.about.branch + " at " : "") + t.about.commit.slice(0, 8)}</p>}
            <Files files={t.files} open={f => { setFile(f); show("Attachment"); }} />
            <header className="chat-author"><span>{kind ? kind + " · " + t.model : t.model || "Assistant"}</span></header>
            <Answer text={t.answer} openPlace={openPlace} />
            {!complete && <p className="chat-state" role="status">{atWork(live) && <WorkingAtom size={24} />}{live?.stopping ? "Stopping…" : t.state === "cancelled" ? "Stopped" :
              t.state === "interrupted" ? "Interrupted" : t.state === "failed" ? live?.status || t.reason || "Failed" : live?.status || "Waiting for the answer"}{t.answer && !running(t) && " · Partial answer"}</p>}
            {live?.error && <p role="alert">{live.error}</p>}
            {t.state === "failed" && !live?.error && !t.lookup && <button className="link" onClick={() => show("Assistants")}>Check assistants</button>}
            {live?.disconnected && <button className="btn" onClick={run.reconnect}>Reconnect</button>}
            <References citations={t.citations} open={c => { setCitation(c); show("Source passage"); }} />
            {council ? <SeatAnswers turn={t} steps={live?.steps} openPlace={openPlace} /> : <ResearchNotes turn={t} steps={live?.steps} />}
            <Looked turn={t} />
            <Links links={t.links} />
            {complete && !t.lookup && <small className="chat-basis">
              {t.citations.length ? "Selected passages included. " : ""}
              {t.links?.length ? "Links can include pages the assistant did not open." :
                t.web ? "Web enabled. No links returned." : "No web search requested."}
            </small>}
            {t === head && !preview && !edit && !busy && !elsewhere && !voice.listening && !reading && !t.files?.length && !t.about && !hasDraft(draft) && <RetryAnswer turn={t} thread={thread} onStart={() => {
              memory.branches.delete(scope);
              setLeaf(undefined);
              follow.current = "question";
            }} />}
            {!running(t) && <footer className="chat-actions">
              {space && resumeKey && t.turnId && <button type="button" className="link" disabled={reading || voice.listening || sending}
                onClick={() => void navigate({ to: "/chat", state: { sideChat: { ...space, thread, turn: t.turnId } } })}>{sideDraft ? "Resume side draft" : "Start side chat"}</button>}
              {t.answer && <CopyAnswer text={t.answer} />}
              {complete && t.answer && voice.supported && <button className="link" type="button"
                onClick={() => voice.speak(t.answer)}>Listen</button>}
              {t !== head && hasDraft(memory.drafts.get(scope + t.turnId)) &&
                <button className="link" disabled={busy} onClick={() => select(t.turnId)}>Resume draft</button>}
              {t === head && followUp && <button className="link" disabled={busy} onClick={() => select(followUp.turnId)}>Show follow-up</button>}
              <button className="link" disabled={busy || reading} onClick={() => again(t)}>{complete ? "Edit or retry" : "Retry"}</button>
              {complete && !kind && !t.lookup && chosen("council", choice, seats).length > 1 &&
                <button className="link" disabled={busy || reading} onClick={() => again(t, "council")}>Ask the council</button>}
              {complete && !live && !t.lookup && resumeKey && openWork &&
                <button type="button" className="btn small chat-transfer" disabled={reading || workLock.locked} title={workLock.why}
                  onClick={() => openWork({
                    project_id: project?.id, repo: "", folder: "", objective: t.question,
                    fromChat: {
                      scope: resumeKey, thread, answer: t.answer, private: isPrivate(t, seats),
                      briefs: (snapshot.data?.proposals ?? [])
                        .filter(p => p.turnId === t.turnId && p.state === "held")
                        .map(({ title, body }) => ({ title, body })),
                    },
                  })}>Open in Code <span aria-hidden="true">→</span></button>}
              {complete && <button className="link" onClick={() => inspect(t, "Brief")}>Write a brief</button>}
            </footer>}
          </article>;
        })}
    </div>
    <div className="chat-bottom">
      {active?.unsavedLink && <p role="status">Could not save the link in this browser. Sent messages stay in Chat.</p>}
      {tabOnly && <p role="status">{origin ? "Link back saved only in this tab." : "Project shortcut saved only in this tab."}</p>}
      {origin && <OriginLink origin={origin} open={openThread} />}
      {thread && snapshot.isSuccess && turns.length > 0 && <TaskShortcut thread={thread} resumeKey={resumeKey} />}
      {jump && busy && <button className="btn small chat-jump" onClick={() => { follow.current = "end"; setJump(false); }}>Jump to latest ↓</button>}
      {!busy && missing.length > 0 && <p role="status" id="council-availability">
        {missing.join(", ")} unavailable. {enough ? `Ask just ${names(asked)} this time?` :
          "Choose at least two ready assistants or reconnect."}{" "}
        <button type="button" className="link" onClick={() => show("Assistants")}>Check assistants</button>
      </p>}
      {edit && <p>New version of this question <button className="link" onClick={() => { setEdit(undefined); update(blank()); }}>Cancel edit</button></p>}
      {notice && <p role="status">{notice}</p>}
      {offer && <p role="status">{partly ? names(asked) + " will not get everything attached earlier in this chat." : offer.why}{" "}
        {!!offer.instead.length && <button type="button" className="btn small" onClick={() => { setInstead({ mode, ids: offer.instead.map(s => s.id) }); input.current?.focus(); }}>Ask {names(offer.instead)}</button>}{" "}
        {refused && !!draft.pictures.length && !!draft.sources.length && !cannotTake(mode, asked, seats, 0, own) && <button type="button" className="btn small" onClick={() => { update({ ...draft, ...without(draft, draft.pictures) }); input.current?.focus(); }}>Send the text only</button>}</p>}
      {table && <p className="small">Table lookup · Name one row key in your question.</p>}
      {otherVisible && elsewhere?.thread && <p><Link to={"/chat/" + elsewhere.thread as "/chat"}>Another chat is still being answered</Link></p>}
      {voice.controls}
      {voice.open && voice.supported && <label className="chat-auto-read">
        <input type="checkbox" checked={readReplies} onChange={e => { voice.stop(); if (!e.target.checked) voice.disable(); setReadReplies(e.target.checked); }} />
        Read new replies aloud in this chat
      </label>}
      <input ref={picker} type="file" multiple hidden aria-label="Choose files" onChange={e => {
        const files = [...(e.target.files ?? [])];
        e.target.value = "";
        void bring(files);
      }} />
      <form className={over ? "chat-compose chat-over" : "chat-compose"} onSubmit={e => { e.preventDefault(); send(); }}>
        <Chips attached={draft} open={() => show("Attached text")} remove={next => update({ ...draft, ...next })} />
        <textarea aria-label="Message" aria-describedby={newSideChat ? "side-chat-context" : undefined}
          placeholder={filesOnly ? "Ask about this, or press Send for what matters in it" : mode === "council" ? "Ask the council…" : mode === "deep" ? "What should be researched?" : "Ask anything…"} rows={2} ref={input} autoFocus value={draft.text}
          onPaste={e => {
            const files = [...e.clipboardData.files];
            const text = e.clipboardData.getData("text/plain");
            // Word and Excel put a picture of the text beside the text. The text is what was meant.
            if (files.length && !text.trim()) {
              e.preventDefault();
              void bring(files);
            } else if (text.length > LONG_PASTE) {
              e.preventDefault();
              void bring([new File([text], "Pasted text " + (draft.sources.length + 1) + ".txt", { type: "text/plain" })]);
            } else update({ ...draft, pasted: true });
          }}
          onDrop={() => update({ ...draft, pasted: true })}
          onChange={e => { if (voice.listening) voice.stop(); update({ ...draft, text: e.target.value, pasted: !!e.target.value && !!draft.pasted }); }}
          onKeyDown={e => {
            // A touch keyboard has no Shift+Enter: there Return starts a new line and the button sends.
            if (e.key === "Enter" && !e.shiftKey && !touch && !e.nativeEvent.isComposing && e.keyCode !== 229) {
              e.preventDefault();
              if (!e.repeat) send();
            }
          }} />
        <div className="chat-controls">
          <ComposerMenus draft={{ ...draft, mode }} update={update} attach={() => picker.current?.click()} focus={() => input.current?.focus()}
            defaults={() => show("Model defaults")} setup={() => show("Assistants")} seats={seats} choice={choice} choose={choose} table={table}
            web={search} setWeb={on => { if (read) setSearchAgain(on); if (!read || on) choose({ ...choice, web: on }); }}
            about={about} look={caps?.enabled && caps.work ? next => { update({ ...draft, about: next }); input.current?.focus(); } : undefined} />
          {voice.trigger}
          {busy ? stopButton : reduced ?
            <button key={JSON.stringify(asked.map(s => s.id))} ref={sendOnce} type="button" className="btn primary"
              aria-describedby="council-availability" disabled={voice.listening || reading || !!refused || !(draft.text.trim() || filesOnly) || waiting}
              onKeyDown={e => { if (e.key === "Enter" && e.repeat) e.preventDefault(); }}
              onClick={() => send(true)}>Send to {asked.length} once</button> :
            <button type="submit" className="btn primary" disabled={voice.listening || reading || !!refused || !(draft.text.trim() || filesOnly) || ((busy || waiting) && !draft.text.trim().startsWith("/"))}>Send ↑</button>}
        </div>
      </form>
      <div className="chat-hint">
        {/* The answer above says who is being asked. This line is about the next question. */}
        <span>{voice.open && !busy && "Text · "}{busy ? "\u00a0" : table ? "Looks up the table, no assistant" : destination(mode, asked, web, displayed.some(t => t.answer && isPrivate(t, seats)), about?.name, own.text)}</span>
      </div>
    </div>

    {panel && <Panel key={panel} title={panel} close={() => show(null)}>
      {panel === "Model defaults" && <ModelDefaults seats={seats} saved={saved} close={() => show(null)}
        save={next => {
          setInstead("usual");
          saveChoice(next);
          setSaved(next);
          setNotice("");
          show(null);
        }} />}
      {panel === "Assistants" && <Assistants seats={seats} checking={checking} check={() => void check()} />}
      {panel === "History" && <History open={openThread} current={thread} />}
      {panel === "Status" && <Status ask={() => { show(null); update({ ...draft, text: draft.text || NEXT, mode: "chat", about: WORK }); input.current?.focus(); }} />}
      {panel === "Code" && place && <CodePage {...place} />}
      {panel === "Attachment" && file && <FileView file={file} />}
      {panel === "Attached text" && <Sources choose={() => picker.current?.click()} sources={draft.sources} change={sources => update({ ...draft, sources })} close={() => show(null)} />}
      {panel === "Source passage" && citation && <Passage citation={citation} />}
      {panel === "Brief" && target && <Brief key={target.turnId} turn={target} thread={thread} proposals={snapshot.data?.proposals ?? []} />}
    </Panel>}
  </section>;
}
