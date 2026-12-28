import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { useActiveProject } from "../lib/projects.js";
import { blank, running, threadKey, useChat, type Draft } from "../features/chat/session.js";
import { chat, type Citation, type Depth, type Turn } from "../features/chat/client.js";
import { Answer, branch, References } from "../features/chat/Transcript.js";
import { Brief, Challenge, History, Panel, Passage, Sources } from "../features/chat/Panels.js";
import "../features/chat/chat.css";

type View = "History" | "Sources" | "Depth" | "About this answer" | "Second opinion" | "Private proposal" | "Source passage";
const depths: Record<Depth, string> = {
  auto: "Choose the lightest suitable response for each question.",
  quick: "One local answer without retrieval.",
  grounded: "Find passages in the text you attach.",
  research: "Compare selected texts. Public search is off.",
  council: "Two local models answer the same question independently, using only the selected passages.",
};

export function Chat() {
  const session = useChat();
  const { threadId = "" } = useParams({ strict: false });
  const project = useActiveProject()?.id ?? "";
  if (session?.loading) return <p role="status">Checking Chat availability…</p>;
  if (!session?.caps?.enabled) return <section><h1>Chat is unavailable</h1><Link to="/">Open the Board</Link></section>;
  const scope = JSON.stringify([project, threadId]);
  return <Conversation key={scope} thread={threadId} scope={scope} />;
}

function Conversation({ thread, scope }: { thread: string; scope: string }) {
  const { caps, run, memory } = useChat()!;
  const navigate = useNavigate();
  const input = useRef<HTMLTextAreaElement>(null);
  const feed = useRef<HTMLDivElement>(null);
  const [panel, show] = useState<View | null>(null);
  const [citation, setCitation] = useState<Citation>();
  const [target, setTarget] = useState<Turn>();
  const [leaf, setLeaf] = useState(memory.branches.get(scope));
  const [edit, setEdit] = useState<Turn>();
  const [jump, setJump] = useState(false);
  const [notice, setNotice] = useState("");
  const [draft, setDraft] = useState<Draft>(() => memory.drafts.get(scope + (leaf ?? "")) ?? blank());
  const snapshot = useQuery({
    queryKey: threadKey(thread), queryFn: () => chat.read(thread), enabled: !!thread, retry: false,
    staleTime: 0, refetchOnWindowFocus: true,
  });
  const active = run.view && run.view.thread === thread ? run.view : undefined;
  const busy = !!run.view && running(run.view.turn);
  const turns = snapshot.data?.turns ?? [];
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
  const waiting = !!thread && snapshot.isPending && !active;
  const model = caps?.model;
  const ready = !!model && !busy && !waiting;
  const savedScroll = memory.scroll.get(scope);
  const restored = useRef(false);

  useEffect(() => {
    if (!busy && !active && last && running(last)) run.resume(thread, last);
  }, [active, busy, last, run, thread]);
  useLayoutEffect(() => {
    if (waiting || !feed.current) return;
    const el = feed.current;
    if (!restored.current) {
      restored.current = true;
      if (savedScroll !== undefined) {
        el.scrollTop = savedScroll;
        setJump(el.scrollHeight - el.clientHeight - el.scrollTop > 64);
        return;
      }
    }
    if (!jump) el.scrollTop = el.scrollHeight;
  }, [waiting, head?.answer, head?.state, head?.citations.length, savedScroll, jump, leaf]);

  function update(d: Draft) {
    memory.drafts.set(scope + (leaf ?? ""), d);
    setDraft(d);
    setNotice("");
  }
  function choose(id: string) {
    if (busy) return;
    run.clear();
    memory.branches.set(scope, id);
    setLeaf(id);
    setDraft(memory.drafts.get(scope + id) ?? blank());
    setEdit(undefined);
    setJump(false);
  }
  function openThread(id: string) {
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
  function send(challenge?: Turn) {
    const q = challenge?.question ?? draft.text.trim();
    if (!q) return;
    if (!challenge && !draft.pasted && q.startsWith("/")) {
      const cmd = q.toLowerCase();
      if (cmd === "/code") {
        update({ ...draft, text: "" });
        void navigate(memory.code);
        return;
      }
      if (cmd === "/stop") { void run.stop(); update({ ...draft, text: "" }); return; }
      if (cmd === "/threads" || cmd === "/why" || cmd === "/depth" || cmd === "/research" || cmd === "/challenge" || cmd === "/council" || cmd === "/chat") {
        update({ ...draft, text: "", depth: cmd === "/research" ? "research" : draft.depth });
        if (cmd === "/challenge") {
          if (caps?.challenge && head?.state === "completed" && head.depth !== "council" && !head.challengeOf) inspect(head, "Second opinion");
          else setNotice("A completed answer and a second local model are required.");
        } else if (cmd === "/why") {
          if (head) inspect(head, "About this answer");
          else show("Depth");
        } else if (cmd !== "/chat") show(cmd === "/threads" ? "History" : cmd === "/research" ? "Sources" : "Depth");
        return;
      }
    }
    if (!ready) return;
    if (!challenge && draft.depth === "quick" && draft.sources.length) {
      setNotice("Quick skips retrieval. Choose Auto or Grounded to send attached text.");
      return;
    }
    if (!challenge && ["research", "grounded"].includes(draft.depth) && !draft.sources.length) {
      show("Sources");
      return;
    }
    const parentTurnId = challenge ? challenge.parentTurnId : edit ? edit.parentTurnId : head?.turnId || null;
    void run.submit(thread, {
      question: q, parentTurnId,
      depth: challenge ? "auto" : draft.depth,
      ...(challenge ? { challengeOf: challenge.turnId } : draft.sources.length ? { sources: draft.sources } : {}),
    }, challenge ? caps?.challenger ?? "Second model" : model);
    if (!challenge) update(blank());
    memory.branches.delete(scope);
    setLeaf(undefined);
    setEdit(undefined);
    show(null);
    setJump(false);
    input.current?.focus();
  }

  if (thread && snapshot.isError && !busy) return <section><h1>Conversation unavailable</h1>
    <button className="btn" onClick={() => void snapshot.refetch()}>Retry</button>{" "}
    <button className="btn" onClick={() => openThread("")}>New chat</button></section>;

  return <section className="chat-page" aria-label="Conversation">
    <header className="chat-toolbar">
      <h1>{displayed[0]?.question || "New conversation"}</h1>
      <button className="btn small" onClick={() => show("History")}>History</button>
      <button className="btn small" disabled={busy && !thread} onClick={() => openThread("")}>+ New chat</button>
    </header>
    <div className="chat-feed" ref={feed} tabIndex={0} aria-label="Messages" role="region"
      onScroll={e => {
        const el = e.currentTarget;
        memory.scroll.set(scope, el.scrollTop);
        setJump(el.scrollHeight - el.clientHeight - el.scrollTop > 64);
      }}>
      {waiting ? <p role="status">Opening conversation…</p> : !displayed.length ?
        <div className="chat-empty"><h2>What would you like to know?</h2><p>Ask a question, or attach text to check a passage.</p></div> :
        displayed.map(t => {
          const live = preview?.turn === t ? preview : undefined;
          const siblings = versions.get(t.parentTurnId)!;
          const complete = t.state === "completed";
          const original = t.challengeOf ? turns.find(v => v.turnId === t.challengeOf) : undefined;
          return <article className="chat-turn" key={t.turnId || "pending"}>
            <header className="chat-author">You
              {siblings.length > 1 && <select aria-label="Answer version" value={t.turnId} disabled={busy} onChange={e => choose(e.target.value)}>
                {siblings.map((v, i) => <option key={v.turnId} value={v.turnId}>Version {i + 1} · {v.model}</option>)}
              </select>}
            </header>
            <p className="chat-plain chat-question">{t.question}</p>
            <header className="chat-author">{t.model || "Assistant"}
              <button className="link" onClick={() => inspect(t, "About this answer")}>{t.depth} · Why?</button>
            </header>
            <Answer text={t.answer} complete={complete} />
            {!complete && <p className="chat-state" role="status">{live?.stopping ? "Stopping…" : t.state === "cancelled" ? "Stopped" :
              t.state === "interrupted" ? "Interrupted" : t.state === "failed" ? "Failed" : live?.status || "Waiting for the model"}{t.answer && !running(t) && " · Partial answer"}</p>}
            {live?.error && <p role="alert">{live.error}</p>}
            {live?.disconnected && <button className="btn" onClick={run.reconnect}>Reconnect</button>}
            <References citations={t.citations} open={c => { setCitation(c); show("Source passage"); }} />
            {original && <details><summary>Compare with {original.model}</summary>
              <Answer text={original.answer} complete={original.state === "completed"} /></details>}
            {!running(t) && <footer className="chat-actions">
              <button className="link" disabled={busy} onClick={() => {
                update({ ...draft, text: t.question, pasted: true }); setEdit(t); input.current?.focus();
              }}>{complete ? "Edit or retry" : "Retry"}</button>
              {complete && caps?.challenge && t.depth !== "council" && !t.challengeOf && <button className="link" disabled={busy} onClick={() => inspect(t, "Second opinion")}>Get a second opinion</button>}
              {complete && <button className="link" onClick={() => inspect(t, "Private proposal")}>Private proposal</button>}
            </footer>}
          </article>;
        })}
    </div>
    <div className="chat-bottom">
      {jump && <button className="btn small chat-jump" onClick={() => setJump(false)}>Jump to latest ↓</button>}
      {edit && <p>New version · Reattach any sources for this answer. <button className="link" onClick={() => { setEdit(undefined); update(blank()); }}>Cancel edit</button></p>}
      {draft.depth === "council" && <p>Two local passes · {model} and {caps?.challenger} · Same provider, no history or synthesis</p>}
      {notice && <p role="status">{notice}</p>}
      {!model && <p>No local model configured. <Link to="/setup">Open Setup</Link></p>}
      {busy && !active && <p><Link to={"/chat/" + run.view!.thread as "/chat"}>Another chat is active</Link></p>}
      <form className="chat-compose" onSubmit={e => { e.preventDefault(); send(); }}>
        <textarea aria-label="Message" placeholder="Ask Control Rod…" rows={2} ref={input} autoFocus value={draft.text}
          onPaste={() => update({ ...draft, pasted: true })}
          onDrop={() => update({ ...draft, pasted: true })}
          onChange={e => update({ ...draft, text: e.target.value, pasted: !!e.target.value && !!draft.pasted })}
          onKeyDown={e => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
              e.preventDefault();
              if (!e.repeat) send();
            }
          }} />
        <div className="chat-controls">
          <button type="button" className="link" onClick={() => show("Sources")}>+ Sources{draft.sources.length ? " (" + draft.sources.length + ")" : ""}</button>
          <button type="button" className="link" onClick={() => show("Depth")}>{draft.depth[0]!.toUpperCase() + draft.depth.slice(1)} ▾</button>
          {model && <span title={model}>Local · {model}</span>}
          {busy ? <button type="button" className="btn" disabled={run.view?.stopping} onClick={() => void run.stop()}>{run.view?.stopping ? "Stopping…" : "Stop"}</button> :
            <button type="submit" className="btn primary" disabled={!draft.text.trim() || (!ready && !draft.text.trim().startsWith("/"))}>Send ↑</button>}
        </div>
      </form>
      <div className="chat-hint"><kbd>/code</kbd> switch to Code <kbd>/threads</kbd> history</div>
    </div>

    {panel && <Panel key={panel} title={panel} close={() => show(null)}>
      {panel === "History" && <History open={openThread} />}
      {panel === "Sources" && <Sources sources={draft.sources} change={sources => update({ ...draft, sources })} close={() => show(null)} />}
      {panel === "Depth" && <>
        <p>For the next message only. Engineering mode stays the same.</p>
        {(Object.keys(depths) as Depth[]).map(d => <button className="chat-row" disabled={d === "council" && !caps?.challenge} key={d} aria-pressed={draft.depth === d}
          onClick={() => { update({ ...draft, depth: d }); show(null); }}>
          <strong>{d}</strong>{depths[d]}
          {d === "council" && <span>{caps?.challenge ? " " + model + " and " + (caps.challenger || "second model") + " run in sequence on the same local provider. No synthesis." : " A second local model is required."}</span>}</button>)}
      </>}
      {panel === "Source passage" && citation && <Passage citation={citation} />}
      {panel === "About this answer" && target && <>
        <h3>Local · {target.model}</h3><p>{target.depth} · {target.reason ?? depths[target.depth]}</p>
        <p>{target.citations.length} passages · Public search off · No Code actions</p>
      </>}
      {panel === "Second opinion" && target && <Challenge turn={target} disabled={!ready} confirm={() => send(target)} />}
      {panel === "Private proposal" && target && <Brief turn={target} thread={thread} proposals={snapshot.data?.proposals ?? []} />}
    </Panel>}
  </section>;
}
