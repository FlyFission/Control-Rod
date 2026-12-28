import { useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { useActiveProject } from "../lib/projects.js";
import { blank, running, threadKey, useChat, type Draft } from "../features/chat/session.js";
import { chat, providerNames, providerPool, type Citation, type Question, type Turn } from "../features/chat/client.js";
import { ComposerMenus, depths, openMenu } from "../features/chat/ComposerMenus.js";
import { Comparison, modelTag, originalFor } from "../features/chat/Comparison.js";
import { Answer, branch, References } from "../features/chat/Transcript.js";
import { Brief, Challenge, History, Panel, Passage, Sources } from "../features/chat/Panels.js";
import { SubscriptionReview } from "../features/chat/SubscriptionReview.js";
import "../features/chat/chat.css";

type View = "Review subscription send" | "Compare answers" | "Local model setup" | "History" | "Sources" | "About this answer" | "Second opinion" | "Private proposal" | "Source passage";
export function Chat() {
  const session = useChat();
  const { threadId = "" } = useParams({ strict: false });
  const project = useActiveProject()?.id ?? "";
  if (session?.loading) return <p role="status">Checking Chat availability…</p>;
  if (!session?.caps?.enabled) return <section><h1>Chat is unavailable</h1><Link to="/">Open the Board</Link></section>;
  const { actor, org, cost, model, challenger, challenge, providers } = session.caps;
  const scope = JSON.stringify([org, actor, project, threadId, cost]);
  // A refreshed provider list must dismiss an old confirmation, even while docked.
  const binding = JSON.stringify([scope, model, challenger, challenge, providers]);
  return <Conversation key={binding} thread={threadId} scope={scope} />;
}

function Conversation({ thread, scope }: { thread: string; scope: string }) {
  const { caps, run, memory } = useChat()!;
  const navigate = useNavigate();
  const input = useRef<HTMLTextAreaElement>(null);
  const depthMenu = useRef<HTMLDetailsElement>(null);
  const modelMenu = useRef<HTMLDetailsElement>(null);
  const feed = useRef<HTMLDivElement>(null);
  const [panel, show] = useState<View | null>(null);
  const [review, setReview] = useState<{ request: Question; snapshot: Turn[] | undefined }>();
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
  const busy = !!run.view && running(run.view.turn);
  const unavailable = !!thread && (snapshot.isError || (!!snapshot.data && snapshot.data.id !== thread));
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
  const providers = providerPool(caps);
  const selected = providers ? draft.destinations?.filter(id => providers.includes(id)) ??
    providers.slice(0, draft.depth === "council" ? 2 : 1) : [];
  const installed = providers ? providers[0] ?? "" : caps?.model.trim() ?? "";
  const second = installed && caps?.challenge && caps.challenger && modelTag(caps.challenger) !== modelTag(installed) ? caps.challenger : undefined;
  const table = draft.sources.length === 1 && /\.tsv$/i.test(draft.sources[0]!.title);
  const alternate = !providers && draft.seat === "challenger" && !!second && !table && draft.depth !== "council";
  const model = table ? "TSV lookup" : alternate ? second : installed;
  const ready = !busy && !waiting && !!model;
  const challengeable = (t: Turn | undefined) =>
    !!second && t?.state === "completed" && turns.includes(t) && t.depth !== "council" &&
    (t.depth === "quick" || t.citations.length > 0) && !t.challengeOf && !t.lookup && !t.seats &&
    (providers ? t.destinations?.length === 1 && t.destinations[0] === t.model && providers.includes(t.model) :
      !t.destinations && [installed, second].includes(t.model));
  const otherModel = (t: Turn) => t.model === second ? installed : second;
  const savedScroll = memory.scroll.get(scope);
  const restored = useRef(false);

  useEffect(() => {
    if (persisted && active && running(active.turn)) run.reconcile(thread, persisted);
    else if (!busy && !active && last && running(last)) run.resume(thread, last);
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
      if (savedScroll !== undefined) {
        el.scrollTop = savedScroll;
        setJump(el.scrollHeight - el.clientHeight - el.scrollTop > 64);
        return;
      }
    }
    if (!jump) el.scrollTop = el.scrollHeight;
  }, [waiting, head?.answer, head?.state, head?.citations.length, savedScroll, jump, leaf]);

  function hasDraft(d?: Draft) {
    return d && (d.text.length > 0 || d.sources.length > 0 || d.depth !== "auto" || d.seat !== "primary" || !!d.destinations);
  }
  function update(d: Draft) {
    if (panel === "Review subscription send") show(null);
    // A terminal can append new answers while this draft is being composed.
    if (hasDraft(d) && head?.turnId && !preview) {
      memory.branches.set(scope, head.turnId);
      setLeaf(head.turnId);
    }
    memory.drafts.set(draftKey, d);
    repaintDraft();
    setNotice("");
  }
  function choose(id: string) {
    if (busy) return;
    show(null);
    run.clear();
    memory.branches.set(scope, id);
    setLeaf(id);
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
  const currentTarget = target && turns.includes(target) && turns.filter(t => t.turnId === target.turnId).length === 1;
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
      if (cmd === "/sources" || cmd === "/brief" || cmd === "/export") {
        update({ ...draft, text: "" });
        if (cmd === "/sources") show("Sources");
        else if (head?.state === "completed") inspect(head, "Private proposal");
        else setNotice("Finish an answer before drafting a brief.");
        return;
      }
      if (cmd === "/stop") { void run.stop(); update({ ...draft, text: "" }); return; }
      if (["/threads", "/why", "/depth", "/research", "/challenge", "/council", "/chat", "/model"].includes(cmd)) {
        update({ ...draft, text: "", depth: cmd === "/research" ? "research" : draft.depth,
          ...(cmd === "/research" && providers && draft.depth === "council" ? { destinations: providers.slice(0, 1) } : {}) });
        if (cmd === "/challenge") {
          if (head && challengeable(head)) inspect(head, "Second opinion");
          else setNotice(providers ? "Choose a completed subscription answer with a different provider available." :
            "A completed answer and a second local model are required.");
        } else if (cmd === "/why") {
          if (head) inspect(head, "About this answer");
          else openMenu(depthMenu);
        } else if (cmd === "/threads") show("History");
        else if (cmd === "/research") show("Sources");
        else if (cmd === "/model") openMenu(modelMenu);
        else if (cmd !== "/chat") openMenu(depthMenu);
        return;
      }
    }
    if (!ready) {
      if (!providers && !model) show("Local model setup");
      return;
    }
    if (new TextEncoder().encode(q).length > 8192) {
      setNotice("Shorten the question to 8 KiB of text or attach it as a source.");
      return;
    }
    if (!challenge && draft.depth === "council" && (table || !second)) {
      setNotice(table ? "Choose Auto for a direct TSV lookup." : providers ? "Council needs two providers." : "Council needs two different installed local models.");
      return;
    }
    if (!challenge && draft.depth === "quick" && draft.sources.length) {
      setNotice("Quick skips retrieval. Choose Auto or Grounded to send attached text.");
      return;
    }
    if (!challenge && ["research", "grounded"].includes(draft.depth) && !draft.sources.length) {
      show("Sources");
      return;
    }
    const parentTurnId = challenge ? challenge.parentTurnId : edit ? edit.parentTurnId : head?.turnId || null;
    const question: Question = {
      question: q, parentTurnId,
      depth: challenge || table ? "auto" : draft.depth,
      ...(!challenge && alternate ? { seat: "challenger" as const } : {}),
      ...(challenge ? { challengeOf: challenge.turnId } : draft.sources.length ? { sources: draft.sources } : {}),
    };
    if (providers && !table) {
      if (draft.depth === "council" ? selected.length < 2 || selected.length > 4 : selected.length !== 1) {
        openMenu(modelMenu);
        return;
      }
      // Never infer that history is empty while the preceding turn is still being saved.
      if (parentTurnId && !turns.some(t => t.turnId === parentTurnId && !running(t))) {
        setNotice("Wait for the previous answer to be saved, then review again.");
        return;
      }
      setReview({ request: { ...question, destinations: selected }, snapshot: snapshot.data?.turns });
      show("Review subscription send");
      return;
    }
    submit(question, challenge ? otherModel(challenge) ?? "Second model" : model);
  }
  function confirmSubscription(question: Question) {
    const ids = question.destinations;
    if (!providers || !ready || !ids?.length || !ids.every(id => providers.includes(id)) ||
        new Set(ids).size !== ids.length || (question.depth === "council") !== (ids.length > 1)) return;
    submit(question, ids[0]!);
  }
  function submit(question: Question, label: string) {
    const challenge = question.challengeOf;
    setReview(undefined);
    void run.submit(thread, question, label);
    if (challenge && head?.turnId) memory.branches.set(scope, head.turnId);
    else {
      update(blank());
      memory.branches.delete(scope);
    }
    setLeaf(challenge ? head?.turnId : undefined);
    setEdit(undefined);
    show(null);
    setJump(false);
    input.current?.focus();
  }

  const stopButton = <button type="button" className="btn" disabled={run.view?.stopping} onClick={() => void run.stop()}>{run.view?.stopping ? "Stopping…" : "Stop"}</button>;
  if (unavailable) return <section><h1>Conversation unavailable</h1>
    {busy && <p>{active ? "Answer in progress" : "Another chat is active"} {stopButton}</p>}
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
          const compare = t.challengeOf && !running(t) && !live;
          const original = compare && snapshot.data?.id === thread ? originalFor(turns, t) : undefined;
          return <article className="chat-turn" key={t.turnId || "pending"}>
            <header className="chat-author">You
              {siblings.length > 1 && <select aria-label="Answer version" value={t.turnId} disabled={busy} onChange={e => choose(e.target.value)}>
                {siblings.map((v, i) => <option key={v.turnId} value={v.turnId}>Version {i + 1} · {v.destinations ? providerNames(v.destinations) : v.model}</option>)}
              </select>}
            </header>
            <p className="chat-plain chat-question">{t.question}</p>
            <header className="chat-author">{t.destinations ? "Subscription · " + providerNames(t.destinations) : t.model || "Assistant"}
              <button className="link" onClick={() => inspect(t, "About this answer")}>{t.depth} · Why?</button>
            </header>
            <Answer text={t.answer} complete={complete} />
            {!complete && <p className="chat-state" role="status">{live?.stopping ? "Stopping…" : t.state === "cancelled" ? "Stopped" :
              t.state === "interrupted" ? "Interrupted" : t.state === "failed" ? "Failed" : live?.status || "Waiting for the model"}{t.answer && !running(t) && " · Partial answer"}</p>}
            {live?.error && <p role="alert">{live.error}</p>}
            {t.state === "failed" && !live?.error && t.destinations && <p>Check provider sign-in and plan limits. No automatic fallback.</p>}
            {t.state === "failed" && !live?.error && !t.lookup && !t.destinations && !providers && <button className="link" onClick={() => show("Local model setup")}>Check local model setup</button>}
            {live?.disconnected && <button className="btn" onClick={run.reconnect}>Reconnect</button>}
            <References citations={t.citations} open={c => { setCitation(c); show("Source passage"); }} />
            {compare && !original && <p className="chat-state">Comparison unavailable. The original question and passages could not be matched.</p>}
            {!running(t) && <footer className="chat-actions">
              {t !== head && hasDraft(memory.drafts.get(scope + t.turnId)) &&
                <button className="link" disabled={busy} onClick={() => choose(t.turnId)}>Resume draft</button>}
              {t === head && followUp && <button className="link" disabled={busy} onClick={() => choose(followUp.turnId)}>Show follow-up</button>}
              {original && <button className="link" onClick={() => inspect(t, "Compare answers")}>Compare answers</button>}
              {t.challengeOf && live && !t.turnId && <button className="link" disabled={busy} onClick={() => {
                run.clear();
                void snapshot.refetch();
              }}>Return to saved answer</button>}
              {t.challengeOf && !complete ?
                original && challengeable(original) && <button className="link" disabled={busy} onClick={() => inspect(original, "Second opinion")}>Retry second opinion</button> :
                <button className="link" disabled={busy} onClick={() => {
                  const retry = providers && t.destinations ? { depth: t.depth, destinations: t.destinations } : {};
                  update(live?.retryDraft ?? { ...draft, text: t.question, pasted: true, ...retry });
                  setEdit(t);
                  input.current?.focus();
                }}>{complete ? "Edit or retry" : "Retry"}</button>}
              {challengeable(t) && <button className="link" disabled={busy} onClick={() => inspect(t, "Second opinion")}>Second opinion</button>}
              {complete && <button className="link" onClick={() => inspect(t, "Private proposal")}>Private proposal</button>}
            </footer>}
          </article>;
        })}
    </div>
    <div className="chat-bottom">
      {jump && <button className="btn small chat-jump" onClick={() => setJump(false)}>Jump to latest ↓</button>}
      {edit && <p>New version · {draft.sources.length ? "Check the selected sources." : "Reattach any sources for this answer."} <button className="link" onClick={() => { setEdit(undefined); update(blank()); }}>Cancel edit</button></p>}
      {draft.depth === "council" && !table && providers && <p className="small">Council · {selected.length < 2 ? "Choose at least two providers" : providerNames(selected)} · No formal review</p>}
      {draft.depth === "council" && !table && !providers && <p className="small">Two local passes · {installed} and {second} · Same runtime, no history or formal review</p>}
      {notice && <p role="status">{notice}</p>}
      {providers && !installed && !table && <p>No subscription provider configured. You can still attach a TSV table.</p>}
      {!providers && !installed && !table && <p>No local model configured. <button className="link" onClick={() => show("Local model setup")}>Set up a model</button> or attach a TSV table.</p>}
      {table && <p className="small">Direct table lookup · Include one exact row key in your question.</p>}
      {busy && !active && <p><Link to={"/chat/" + run.view!.thread as "/chat"}>Another chat is active</Link></p>}
      {!!draft.sources.length && <button type="button" className="link chat-scope" onClick={() => show("Sources")}>
        {draft.sources.map(s => s.title).join(" · ")}
      </button>}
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
          <ComposerMenus draft={draft} update={update} attach={() => show("Sources")} focus={() => input.current?.focus()}
            setup={() => show("Local model setup")} primary={installed} second={second} providers={providers} selected={selected}
            table={table} depthMenu={depthMenu} modelMenu={modelMenu} />
          {busy ? stopButton :
            <button type="submit" className="btn primary" disabled={!draft.text.trim() || (!ready && !draft.text.trim().startsWith("/"))}>{providers && !table ? "Review" : "Send ↑"}</button>}
        </div>
      </form>
      <div className="chat-hint">
        <span>{table ? "Direct lookup" : draft.sources.length ? "Selected text only" : "No sources"} · No public search</span>
        <span><kbd>/code</kbd> Code <kbd>/threads</kbd> history</span>
      </div>
    </div>

    {panel && <Panel key={panel} title={panel} close={() => show(null)}>
      {panel === "Review subscription send" && review && providers && (review.snapshot === snapshot.data?.turns ?
        <SubscriptionReview question={review.request} providers={providers} turns={turns} disabled={!ready}
          cancel={() => show(null)} confirm={confirmSubscription} /> :
        <p role="alert">Conversation changed. Close this panel and review again.</p>)}
      {panel === "Local model setup" && <>
        <p>Chat uses the Ollama service on the Control Rod server. No weights are downloaded by this app.</p>
        <ol>
          <li>Check that Ollama is running locally on the server. Use <code>ollama list</code> there to find an installed local model tag.</li>
          <li>Set <code>CONTROLROD_CHAT_MODEL</code> to that exact tag in the server environment. Keep <code>CONTROLROD_CHAT=1</code> enabled.</li>
          <li>Restart the server when no work is running, then reload Chat. Copy unsent text somewhere safe before reloading.</li>
        </ol>
        <p>For a second opinion, set <code>CONTROLROD_CHAT_CHALLENGER</code> to a different local tag.</p>
        <button className="btn" onClick={() => show("Sources")}>Attach a TSV without a model</button>
      </>}
      {panel === "Compare answers" && target && <Comparison turns={snapshot.data?.id === thread ? turns : []} id={target.turnId} />}
      {panel === "History" && <History open={openThread} />}
      {panel === "Sources" && <Sources sources={draft.sources} change={sources => {
        const lookup = sources.some(s => /\.tsv$/i.test(s.title));
        update({ ...draft, sources, depth: lookup || (sources.length && draft.depth === "quick") ? "auto" : draft.depth,
          seat: lookup ? "primary" : draft.seat, ...(lookup && providers ? { destinations: providers.slice(0, 1) } : {}) });
      }} close={() => show(null)} />}
      {panel === "Source passage" && citation && <Passage citation={citation} />}
      {panel === "About this answer" && target && <>
        <h3>{target.destinations ? "Subscription · " + providerNames(target.destinations) : "Local · " + target.model}</h3>
        <p>{target.depth} · {target.reason ?? (target.destinations && target.depth === "council" ?
          "Separate answers without chat history or formal review." : depths[target.depth])}</p>
        <p>{target.citations.length} passages · Public search off · No Code actions</p>
      </>}
      {panel === "Second opinion" && target && (currentTarget ?
        providers ? <SubscriptionReview key={target.turnId} original={target} turns={turns}
          question={{ question: target.question, parentTurnId: target.parentTurnId, challengeOf: target.turnId, depth: "auto" }}
          providers={providers.filter(id => id !== target.model)} disabled={!ready || !challengeable(target)}
          cancel={() => show(null)} confirm={confirmSubscription} /> :
        <Challenge turn={target} disabled={!ready || !challengeable(target)} confirm={() => send(target)} /> :
        <p role="alert">The saved answer changed. Reopen it before requesting another opinion.</p>)}
      {panel === "Private proposal" && target && <Brief key={target.turnId} turn={target} thread={thread} proposals={snapshot.data?.proposals ?? []} />}
    </Panel>}
  </section>;
}
