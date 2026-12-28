import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CloseX } from "../../components/CloseX.js";
import { PanelFullToggle, SidePanel } from "../../components/SidePanel.js";
import { explain } from "../../api/client.js";
import { sessionGeneration, stillCurrent } from "../../lib/session.js";
import { chat, type Citation, type Proposal, type Source, type Turn } from "./client.js";
import { threadKey, useChat } from "./session.js";

export function Panel({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  return <SidePanel label={title} onClose={close}>
    <section className="chat-panel" tabIndex={-1}>
      <header><h2>{title}</h2><PanelFullToggle /><CloseX onClose={close} /></header>
      {children}
    </section>
  </SidePanel>;
}

export function History({ open }: { open: (id: string) => void }) {
  const [query, setQuery] = useState("");
  const list = useQuery({ queryKey: ["chat", "history"], queryFn: chat.history, retry: false });
  const matches = list.data?.threads.filter(t => t.title.toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    <label>Find a conversation<input type="search" value={query} onChange={e => setQuery(e.target.value)} /></label>
    {list.isPending ? "Loading conversations…" : list.isError ?
      <p role="alert">Could not load history. <button className="link" onClick={() => void list.refetch()}>Retry</button></p>
      : matches?.length ? matches.map(t => <button key={t.id} className="chat-row" onClick={() => open(t.id)}>{t.title || "Untitled chat"}</button>)
      : <p>{query ? "No titles match." : "Your first question starts a conversation."}</p>}
    <details><summary>Connect a terminal</summary><DeviceAccess /></details>
  </>;
}

function DeviceAccess() {
  const [token, setToken] = useState("");
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);
  async function update(grant: boolean) {
    setPending(true);
    setToken("");
    setStatus("");
    try {
      if (grant) setToken((await chat.pair()).token);
      else {
        await chat.revoke();
        setStatus("Terminal access revoked.");
      }
    } catch (error) { setStatus(explain(error, "Could not update access.")); }
    finally { setPending(false); }
  }
  return <>
    <p>A token grants access to your private chats for 10 minutes. Use it only in a trusted terminal. Keep it out of command history.</p>
    <button className="btn small" disabled={pending} onClick={() => void update(true)}>Create token</button>{" "}
    <button className="btn small" disabled={pending} onClick={() => void update(false)}>Revoke all terminal tokens</button>
    {token && <label>Private token<input readOnly type="password" autoComplete="off" value={token} onFocus={e => e.currentTarget.select()} /></label>}
    {token && <button className="link" onClick={() => void navigator.clipboard.writeText(token).then(() => setStatus("Copied. Clear the clipboard after use."), () => setStatus("Clipboard unavailable."))}>Copy token</button>}
    <p role="status">{status}</p>
  </>;
}

export function Sources({ sources, change, close }: { sources: Source[]; change: (s: Source[]) => void; close: () => void }) {
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [issue, setIssue] = useState("");
  const [busy, setBusy] = useState(false);
  async function file(f: File | undefined) {
    if (!f) return;
    setBusy(true);
    try {
      if (f.size > 32768) throw new Error();
      const content = new TextDecoder("utf-8", { fatal: true }).decode(await f.arrayBuffer());
      if (!content.trim() || content.includes("\0")) throw new Error();
      setText(content);
      setTitle(f.name);
      setIssue("");
    } catch { setIssue("Choose a nonempty UTF-8 text file of at most 32 KiB."); }
    finally { setBusy(false); }
  }
  function add() {
    const bytes = (s: string) => new TextEncoder().encode(s).length;
    if (bytes(text) > 32768 || bytes(title) > 512) {
      setIssue("Use up to 32 KiB of text and 512 bytes for the title.");
      return;
    }
    change([...sources, { title: title.trim() || "Pasted text", text }]);
    setTitle("");
    setText("");
    setIssue("");
  }
  return <>
    <p>Attach up to six texts for the next question. Sending shares them with this Control Rod server. Selected passages go to the local model. No project scan or public search.</p>
    {sources.map((s, i) => <details key={i}><summary>{s.title}</summary><p className="chat-plain">{s.text}</p>
      <button className="link" onClick={() => change(sources.filter((_, j) => j !== i))}>Remove</button></details>)}
    {sources.length < 6 && <>
      <label>Read a text file<input type="file" accept="text/*,.md,.csv,.json" disabled={busy} onChange={e => void file(e.target.files?.[0])} /></label>
      <label>Source title<input value={title} onChange={e => setTitle(e.target.value)} /></label>
      <label>Paste or review text<textarea rows={7} value={text} onChange={e => setText(e.target.value)} /></label>
      {issue && <p role="alert">{issue}</p>}
      <button className="btn" disabled={busy || !text.trim()} onClick={add}>Attach text</button>{" "}
    </>}
    <button className="btn" onClick={close}>Done</button>
  </>;
}

export function Passage({ citation: c }: { citation: Citation }) {
  return <article>
    <h3>{c.title}</h3>
    <p className="muted">{c.authority ?? "Attached text"} · {c.locator} · {c.date ?? "Undated"}</p>
    <blockquote className="chat-plain"><mark>{c.quote}</mark></blockquote>
    <p>This passage locates the words used as context. It does not verify the answer.</p>
    <details><summary>Source version</summary>
      <p>Revision <code>{c.revision}</code></p><p>SHA-256 <code>{c.digest}</code></p>
    </details>
  </article>;
}

export function Challenge({ turn, confirm, disabled }: { turn: Turn; confirm: () => void; disabled: boolean }) {
  const challenger = useChat()?.caps?.challenger;
  return <>
    <p>{challenger ?? "A second local model"} receives the original question and these passages without prior answers or chat history. Both models use the same local provider. No Code action or approval follows.</p>
    <h3>Question</h3><p className="chat-plain">{turn.question}</p>
    {turn.citations.map((c, i) => <Passage key={i} citation={c} />)}
    <button className="btn primary" disabled={disabled} onClick={confirm}>Ask for an independent check</button>
  </>;
}

export function Brief({ turn, thread, proposals }: { turn: Turn; thread: string; proposals: Proposal[] }) {
  const qc = useQueryClient();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState("");
  const [preview, setPreview] = useState(false);
  const [saved, setSaved] = useState<Proposal>();
  const versions = proposals.filter(p => p.turnId === turn.turnId);
  if (saved && !versions.some(p => p.id === saved.id)) versions.push(saved);
  async function update(id?: string) {
    const gen = sessionGeneration();
    setPending(true);
    try {
      if (id) {
        await chat.withdraw(id);
        if (!stillCurrent(gen)) return;
        if (saved?.id === id) setSaved({ ...saved, state: "withdrawn" });
        setStatus("Proposal withdrawn.");
      } else {
        const result = await chat.hold(thread, turn.turnId, title, body);
        if (!stillCurrent(gen)) return;
        setSaved({ ...result, title, body, turnId: turn.turnId });
        setStatus("Saved privately. No work has started.");
        setPreview(false);
        setTitle("");
        setBody("");
      }
      await qc.invalidateQueries({ queryKey: threadKey(thread) });
    } catch (err) { setStatus(explain(err, "Could not update the proposal.")); }
    finally { setPending(false); }
  }
  return <>
    <p>Private to this conversation. Only the title and brief below are submitted with the answer reference. A hold cannot run, sign or create work.</p>
    {versions.map(p => <details key={p.id}><summary>{p.title} · {p.state}</summary><p className="chat-plain">{p.body}</p>
      {p.state === "held" && <button className="btn small" disabled={pending} onClick={() => void update(p.id)}>Withdraw</button>}
    </details>)}
    <details><summary>Reference answer</summary><p className="chat-plain">{turn.answer}</p></details>
    {preview ? <>
      <h3>{title}</h3><p className="chat-plain">{body}</p>
      <button className="btn" disabled={pending} onClick={() => setPreview(false)}>Back</button>{" "}
      <button className="btn primary" disabled={pending} onClick={() => void update()}>Save held proposal</button>
    </> : <>
      <label>Title<input value={title} onChange={e => setTitle(e.target.value)} /></label>
      <label>Brief<textarea rows={10} value={body} placeholder="Objective, scope, acceptance criteria, references, open questions" onChange={e => setBody(e.target.value)} /></label>
      <button className="btn" disabled={pending || !title.trim() || !body.trim()} onClick={() => setPreview(true)}>Preview proposal</button>
    </>}
    <p role="status">{status}</p>
  </>;
}
