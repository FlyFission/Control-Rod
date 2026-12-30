import { useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { RetryAnswer } from "../features/chat/RetryAnswer.js";
import { ContinueWork, TaskShortcut, useResumeKey } from "../features/chat/Workspace.js";
import { useMedia } from "../lib/useMedia.js";
import { ApiError } from "../api/client.js";
import { useActiveProject } from "../lib/projects.js";
import { blank, running, threadKey, useChat, type Draft } from "../features/chat/session.js";
import { chat, type Citation, type Turn } from "../features/chat/client.js";
import { useVoice } from "../features/chat/Voice.js";
import { ComposerMenus } from "../features/chat/ComposerMenus.js";
import { Links, ResearchNotes, SeatAnswers } from "../features/chat/Council.js";
import { chosen, destination, isPrivate, loadChoice, MODES, names, saveChoice, seatsOf, type Mode } from "../features/chat/seats.js";
import { Answer, branch, CopyAnswer, References } from "../features/chat/Transcript.js";
import { Assistants, Brief, History, Panel, Passage, Sources } from "../features/chat/Panels.js";
import "../features/chat/chat.css";

type View = "Assistants" | "History" | "Attach text" | "Brief" | "Source passage";
const STARTERS: { mode: Mode; text: string }[] = [
  { mode: "chat", text: "Explain how a heat exchanger pinch point limits recovery" },
  { mode: "council", text: "Should a two-person firm run its own email server?" },
  { mode: "deep", text: "What changed in ASME NQA-1 between the 2019 and 2022 editions?" },
];
export function Chat() {
  const session = useChat();
  const { threadId = "" } = useParams({ strict: false });
  const project = useActiveProject()?.id ?? "";
  const resumeKey = useResumeKey(threadId);
  if (session?.loading) return <p role="status">Checking Chat availability…</p>;
  if (!session?.caps?.enabled) return <section><h1>Chat is unavailable</h1><Link to="/">Open the Board</Link></section>;
  const scope = JSON.stringify([project, threadId]);
  return <Conversation key={scope} thread={threadId} scope={scope} resumeKey={resumeKey} />;
}

function Conversation({ thread, scope, resumeKey }: { thread: string; scope: string; resumeKey: string | undefined }) {
  const { caps, run, memory } = useChat()!;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [checking, setChecking] = useState(false);
  async function check() {
    setChecking(true);
    await qc.refetchQueries({ queryKey: ["chat", "capabilities"] });
    setChecking(false);
  }
  const input = useRef<HTMLTextAreaElement>(null);
  const touch = useMedia("(pointer: coarse)");
  const [choice, setChoice] = useState(loadChoice);
  const choose = (next: typeof choice) => { saveChoice(next); setChoice(next); setNotice(""); };
  // A new answer, a council or a report is read from its start. A saved chat opens where it ended.
  const follow = useRef<"end" | "question">("end");
  const feed = useRef<HTMLDivElement>(null);
  const [panel, show] = useState<View | null>(null);
  const [citation, setCitation] = useState<Citation>();
  const [target, setTarget] = useState<Turn>();
  const [leaf, setLeaf] = useState(memory.branches.get(scope));
  const [edit, setEdit] = useState<Turn>();
  const [jump, setJump] = useState(false);
  const [notice, setNotice] = useState("");
  const [, repaintDraft] = useReducer((n: number) => n + 1, 0);
  const snapshot = useQuery({
    queryKey: threadKey(thread), queryFn: () => chat.read(thread), enabled: !!thread, retry: false,
    staleTime: 0, refetchOnWindowFocus: true,
  });
  const active = run.view && run.view.thread === thread ? run.view : undefined;
  // Another conversation may still be answering. That holds nothing up here, except while its question is being sent.
  const elsewhere = run.view && !active && running(run.view.turn) ? run.view : undefined;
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
  // A person may start typing before the first thread snapshot or turn acknowledgement.
  // Move that provisional draft once, never between two known answer IDs.
  useLayoutEffect(() => {
    if (unavailable || draftKey === scope || !head?.turnId) return;
    const early = memory.drafts.get(scope);
    if (early && !memory.drafts.has(draftKey)) {
      memory.drafts.set(draftKey, early);
      memory.drafts.delete(scope);
      repaintDraft();
    }
  }, [draftKey, scope, memory, head?.turnId, unavailable]);
  const draft = memory.drafts.get(draftKey) ?? blank();
  const waiting = !!thread && snapshot.isPending && !active;
  const seats = seatsOf(caps);
  const table = draft.sources.length === 1 && /\.tsv$/i.test(draft.sources[0]!.title);
  const mode: Mode = table ? "chat" : draft.mode;
  const asked = chosen(mode, choice, seats);
  const web = mode !== "deep" && choice.web && asked.some(s => s.web);
  const enough = table || asked.length >= (mode === "council" ? 2 : 1);
  const voice = useVoice(scope, active, !unavailable && !waiting,
    words => update({ ...draft, text: [draft.text.trimEnd(), words].filter(Boolean).join(" "), pasted: true }),
    () => input.current?.focus());
  const [readReplies, setReadReplies] = useState(() => !!active?.readback && !active.readback.consumed);
  const missing = mode === "council" ? choice.council?.flatMap((id, i) => {
    const seat = seats.find(s => s.id === id);
    return seat?.ready ? [] : [seat?.name ?? `Saved assistant ${i + 1}`];
  }) ?? [] : [];
  const reduced = missing.length > 0 && enough;
  const sendOnce = useRef<HTMLButtonElement>(null);
  const savedScroll = memory.scroll.get(scope);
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
    if (waiting || !feed.current) return;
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
    const ro = new ResizeObserver(settle);
    ro.observe(el);
    // Formatting lands a moment after the words do, and can make the answer taller.
    for (const child of el.children) ro.observe(child);
    return () => ro.disconnect();
  }, [waiting, head?.turnId, head?.answer, head?.state, head?.citations.length, head?.replies, savedScroll, jump, leaf]);

  function hasDraft(d?: Draft) {
    return d && (d.text.length > 0 || d.sources.length > 0 || d.mode !== "chat");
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
      if (!thread) update(blank());
      setEdit(undefined);
      void navigate({ to: "/chat" });
    }
    input.current?.focus();
  }
  function inspect(t: Turn, view: View) { setTarget(t); show(view); }
  function send(once = false) {
    if (voice.listening) return;
    voice.stop();
    const q = draft.text.trim();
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
        else if (cmd === "/sources") show("Attach text");
        else if (cmd === "/model") show("Assistants");
        else if (cmd === "/stop") void run.stop();
        else if (head?.state === "completed") inspect(head, "Brief");
        else setNotice("Finish an answer before writing a brief.");
        return;
      }
    }
    if (busy || waiting) return;
    if (!enough) {
      if (mode === "chat" && choice.chat && seats.some(s => s.ready)) setNotice("Your saved assistant is unavailable. Choose another assistant beside Send.");
      else if (mode === "council" && seats.filter(s => s.ready).length > 1) setNotice("Choose at least two assistants for Council.");
      else if (mode === "deep" && seats.some(s => s.ready && s.web)) setNotice("Choose at least one assistant for Deep research.");
      else show("Assistants");
      return;
    }
    // Enter moves focus to the explicit one-time action. Never remember consent across drafts.
    if (reduced && !once) {
      sendOnce.current?.focus();
      return;
    }
    if (mode === "council" && (once !== reduced || qc.getQueryData(["chat", "capabilities"]) !== caps)) {
      setNotice("Assistants changed. Check who is ready before sending.");
      return;
    }
    if (new TextEncoder().encode(q).length > 8192) {
      setNotice("Shorten the question to 8 KiB of text or attach it instead.");
      return;
    }
    void run.submit(thread, {
      question: q, parentTurnId: edit ? edit.parentTurnId : head?.turnId || null,
      depth: mode === "chat" ? "auto" : mode,
      ...(caps?.seats && !table ? { seats: asked.map(s => s.id) } : {}),
      ...(web ? { web: true } : {}),
      ...(mode === "council" && choice.challenge ? { challenge: true } : {}),
      ...(draft.sources.length ? { sources: draft.sources } : {}),
    }, table ? "Table lookup" : asked.map(s => s.name).join(", "), voice.open && readReplies && voice.supported);
    update(blank());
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
    update({ ...(live ?? { ...draft, text: t.question, pasted: true }), mode: as ?? before });
    setEdit(t);
    input.current?.focus();
  }

  const stopButton = <button type="button" className="btn" disabled={run.view?.stopping} onClick={() => void run.stop()}>{run.view?.stopping ? "Stopping…" : "Stop"}</button>;
  if (unavailable) return <section><h1>Conversation unavailable</h1>
    {busy && <p>{active ? "Answer in progress" : "Another chat is active"} {stopButton}</p>}
    <button className="btn" onClick={() => void snapshot.refetch()}>Retry</button>{" "}
    <button className="btn" onClick={() => openThread("")}>New chat</button></section>;

  return <section className="chat-page" aria-label="Conversation">
    <header className="chat-toolbar">
      <h1>{displayed[0]?.question || "New chat"}</h1>
      <button className="btn small chat-history" onClick={() => show("History")}>History</button>
      <button className="btn small" disabled={busy && !thread} onClick={() => openThread("")}>+ New chat</button>
    </header>
    <div className="chat-feed" ref={feed} tabIndex={0} aria-label="Messages" role="region"
      onScroll={e => {
        const el = e.currentTarget;
        const gap = el.scrollHeight - el.clientHeight - el.scrollTop;
        const up = el.scrollTop < (memory.scroll.get(scope) ?? 0) - 1;
        memory.scroll.set(scope, el.scrollTop);
        // The smallest scroll up holds still. Reaching the end again follows the answer.
        if (gap <= 8) setJump(false);
        else if (up || gap > 64) setJump(true);
      }}>
      {waiting ? <p role="status">Opening conversation…</p> : !displayed.length ?
        <div className="chat-empty"><ContinueWork open={openThread}><h2>What would you like to know?</h2>
          {seats.some(s => s.ready) ? <div className="chat-starters">
            {STARTERS.filter(s => s.mode === "chat" || chosen(s.mode, choice, seats).length >= (s.mode === "council" ? 2 : 1)).map(s =>
              <button key={s.mode} type="button" onClick={() => { update({ ...draft, text: s.text, mode: s.mode }); input.current?.focus(); }}>
                <small>{MODES[s.mode].name}</small>{s.text}</button>)}
          </div> : <p>No assistant is ready yet. <button className="link" onClick={() => show("Assistants")}>Set up assistants</button></p>}
        </ContinueWork></div> :
        displayed.map(t => {
          const live = preview?.turn === t ? preview : undefined;
          const siblings = versions.get(t.parentTurnId)!;
          const complete = t.state === "completed";
          const council = t.depth === "council";
          const kind = council ? "Council" : t.depth === "deep" ? "Deep research" : "";
          return <article className="chat-turn" key={t.turnId || "pending"}>
            <header className="chat-author">You
              {siblings.length > 1 && <select aria-label="Answer version" value={t.turnId} disabled={busy} onChange={e => select(e.target.value)}>
                {siblings.map((v, i) => <option key={v.turnId} value={v.turnId}>Version {i + 1} · {v.model}</option>)}
              </select>}
            </header>
            <p className="chat-plain chat-question">{t.question}</p>
            <header className="chat-author"><span>{kind ? kind + " · " + t.model : t.model || "Assistant"}</span></header>
            <Answer text={t.answer} />
            {!complete && <p className="chat-state" role="status">{live?.stopping ? "Stopping…" : t.state === "cancelled" ? "Stopped" :
              t.state === "interrupted" ? "Interrupted" : t.state === "failed" ? live?.status || t.reason || "Failed" : live?.status || "Waiting for the answer"}{t.answer && !running(t) && " · Partial answer"}</p>}
            {live?.error && <p role="alert">{live.error}</p>}
            {t.state === "failed" && !live?.error && !t.lookup && <button className="link" onClick={() => show("Assistants")}>Check assistants</button>}
            {live?.disconnected && <button className="btn" onClick={run.reconnect}>Reconnect</button>}
            <References citations={t.citations} open={c => { setCitation(c); show("Source passage"); }} />
            {council ? <SeatAnswers turn={t} steps={live?.steps} /> : <ResearchNotes turn={t} steps={live?.steps} />}
            <Links links={t.links} />
            {complete && !t.lookup && <small className="chat-basis">
              {t.citations.length ? "Selected passages included. " : ""}
              {t.links?.length ? "Links can include pages the assistant did not open." :
                t.web ? "Web enabled. No links returned." : "No web search requested."}
            </small>}
            {t === head && !preview && !edit && !busy && !elsewhere && !hasDraft(draft) && <RetryAnswer turn={t} thread={thread} onStart={() => {
              memory.branches.delete(scope);
              setLeaf(undefined);
              follow.current = "question";
            }} />}
            {!running(t) && <footer className="chat-actions">
              {t.answer && <CopyAnswer text={t.answer} />}
              {complete && t.answer && voice.supported && <button className="link" type="button"
                onClick={() => voice.speak(t.answer)}>Listen</button>}
              {t !== head && hasDraft(memory.drafts.get(scope + t.turnId)) &&
                <button className="link" disabled={busy} onClick={() => select(t.turnId)}>Resume draft</button>}
              {t === head && followUp && <button className="link" disabled={busy} onClick={() => select(followUp.turnId)}>Show follow-up</button>}
              <button className="link" disabled={busy} onClick={() => again(t)}>{complete ? "Edit or retry" : "Retry"}</button>
              {complete && !kind && !t.lookup && chosen("council", choice, seats).length > 1 &&
                <button className="link" disabled={busy} onClick={() => again(t, "council")}>Ask the council</button>}
              {complete && <button className="link" onClick={() => inspect(t, "Brief")}>Write a brief</button>}
            </footer>}
          </article>;
        })}
    </div>
    <div className="chat-bottom">
      {thread && snapshot.isSuccess && turns.length > 0 && <TaskShortcut thread={thread} resumeKey={resumeKey} />}
      {jump && busy && <button className="btn small chat-jump" onClick={() => { follow.current = "end"; setJump(false); }}>Jump to latest ↓</button>}
      {!busy && missing.length > 0 && <p role="status" id="council-availability">
        {missing.join(", ")} unavailable. {enough ? `Ask just ${names(asked)} this time?` :
          "Choose at least two ready assistants or reconnect."}{" "}
        <button type="button" className="link" onClick={() => show("Assistants")}>Check assistants</button>
      </p>}
      {edit && <p>New version · {draft.sources.length ? "Check the attached text." : "Attach any text again for this answer."} <button className="link" onClick={() => { setEdit(undefined); update(blank()); }}>Cancel edit</button></p>}
      {notice && <p role="status">{notice}</p>}
      {table && <p className="small">Table lookup · Name one row key in your question.</p>}
      {elsewhere && <p><Link to={"/chat/" + elsewhere.thread as "/chat"}>Another chat is still being answered</Link></p>}
      {!!draft.sources.length && <button type="button" className="link chat-scope" onClick={() => show("Attach text")}>
        {draft.sources.map(s => s.title).join(" · ")}
      </button>}
      {voice.controls}
      {voice.open && voice.supported && <label className="chat-auto-read">
        <input type="checkbox" checked={readReplies} onChange={e => { voice.stop(); if (!e.target.checked) voice.disable(); setReadReplies(e.target.checked); }} />
        Read new replies aloud in this chat
      </label>}
      <form className="chat-compose" onSubmit={e => { e.preventDefault(); send(); }}>
        <textarea aria-label="Message" placeholder={mode === "council" ? "Ask the council…" : mode === "deep" ? "What should be researched?" : "Ask anything…"} rows={2} ref={input} autoFocus value={draft.text}
          onPaste={() => update({ ...draft, pasted: true })}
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
          <ComposerMenus draft={{ ...draft, mode }} update={update} attach={() => show("Attach text")} focus={() => input.current?.focus()}
            setup={() => show("Assistants")} seats={seats} choice={choice} choose={choose} table={table} />
          {voice.trigger}
          {busy ? stopButton : reduced ?
            <button key={JSON.stringify(asked.map(s => s.id))} ref={sendOnce} type="button" className="btn primary"
              aria-describedby="council-availability" disabled={voice.listening || !draft.text.trim() || waiting}
              onKeyDown={e => { if (e.key === "Enter" && e.repeat) e.preventDefault(); }}
              onClick={() => send(true)}>Send to {asked.length} once</button> :
            <button type="submit" className="btn primary" disabled={voice.listening || !draft.text.trim() || ((busy || waiting) && !draft.text.trim().startsWith("/"))}>Send ↑</button>}
        </div>
      </form>
      <div className="chat-hint">
        {/* The answer above says who is being asked. This line is about the next question. */}
        <span>{voice.open && !busy && "Text · "}{busy ? "\u00a0" : table ? "Looks up the table, no assistant" : destination(mode, asked, web, displayed.some(t => t.answer && isPrivate(t, seats)))}</span>
      </div>
    </div>

    {panel && <Panel key={panel} title={panel} close={() => show(null)}>
      {panel === "Assistants" && <Assistants seats={seats} checking={checking} check={() => void check()} />}
      {panel === "History" && <History open={openThread} current={thread} />}
      {panel === "Attach text" && <Sources sources={draft.sources} change={sources => update({ ...draft, sources })} close={() => show(null)} />}
      {panel === "Source passage" && citation && <Passage citation={citation} />}
      {panel === "Brief" && target && <Brief key={target.turnId} turn={target} thread={thread} proposals={snapshot.data?.proposals ?? []} />}
    </Panel>}
  </section>;
}
