import { useEffect, useState, type ReactNode } from "react";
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

export function History({ open, current }: { open: (id: string) => void; current: string }) {
  const [query, setQuery] = useState("");
  const list = useQuery({ queryKey: ["chat", "history"], queryFn: chat.history, retry: false });
  const qc = useQueryClient();
  const chatting = useChat()?.run.view;
  const [removing, setRemoving] = useState("");
  const [issue, setIssue] = useState("");
  async function remove(id: string) {
    const generation = sessionGeneration();
    setIssue("");
    try {
      await chat.remove(id);
      if (!stillCurrent(generation)) return;
      setRemoving("");
      if (chatting?.thread === id || id === current) open("");
      qc.removeQueries({ queryKey: threadKey(id) });
      void qc.invalidateQueries({ queryKey: ["chat", "history"] });
    } catch (error) { if (stillCurrent(generation)) setIssue(explain(error, "Could not delete the conversation.")); }
  }
  const matches = list.data?.threads.filter(t => t.title.toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    <label>Find a conversation<input type="search" value={query} onChange={e => setQuery(e.target.value)} /></label>
    {list.isPending ? "Loading conversations…" : list.isError ?
      <p role="alert">Could not load history. <button className="link" onClick={() => void list.refetch()}>Retry</button></p>
      : matches?.length ? matches.map(t => <div key={t.id} className="chat-saved">
        <button className="chat-row" aria-current={t.id === current ? "true" : undefined} onClick={() => open(t.id)}>{t.title || "Untitled chat"}</button>
        {removing === t.id ? <span className="chat-remove">
          <button className="link danger" onClick={() => void remove(t.id)}>Delete for good</button>
          <button className="link" onClick={() => setRemoving("")}>Keep</button></span> :
          <button className="link" aria-label={"Delete " + (t.title || "untitled chat")} onClick={() => { setIssue(""); setRemoving(t.id); }}>Delete</button>}
      </div>)
      : <p>{query ? "No titles match." : "Your first question starts a conversation."}</p>}
    {issue && <p role="alert">{issue}</p>}
    <details><summary>Connect a terminal</summary><DeviceAccess /></details>
  </>;
}

function DeviceAccess() {
  const [pairing, setPairing] = useState<{ token: string; expiresIn: number }>();
  useEffect(() => {
    if (!pairing) return;
    const timeout = window.setTimeout(() => {
      setPairing(undefined);
      setStatus("The code has expired. A paired terminal stays connected until its grant expires or is revoked.");
    }, pairing.expiresIn * 1000);
    return () => window.clearTimeout(timeout);
  }, [pairing]);
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);
  async function update(grant: boolean) {
    setPending(true);
    setPairing(undefined);
    setStatus("");
    try {
      if (grant) setPairing(await chat.pair());
      else {
        await chat.revoke();
        setStatus("All pairing codes and terminal grants revoked.");
      }
    } catch (error) { setStatus(explain(error, "Could not update access.")); }
    finally { setPending(false); }
  }
  return <>
    <p>In a trusted terminal, enter <code>/pair</code> first. Use this one-time code only at the masked prompt. It expires in two minutes and gives the terminal access to your private chats for up to ten minutes.</p>
    <p>Creating a new code replaces the previous code and grant.</p>
    <button className="btn small" disabled={pending} onClick={() => void update(true)}>Create pairing code</button>{" "}
    <button className="btn small" disabled={pending} onClick={() => void update(false)}>Revoke terminal access</button>
    {pairing && <>
      <label>One-time code<input readOnly type="password" autoComplete="off" value={pairing.token} onFocus={e => e.currentTarget.select()} /></label>
      <button className="link" onClick={async () => {
        try {
          await navigator.clipboard.writeText(pairing.token);
          setStatus("Copied. Clear the clipboard after pairing.");
        } catch {
          setStatus("Clipboard unavailable. Copy the code from the masked field.");
        }
      }}>Copy pairing code</button>
    </>}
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
    if (text.includes("\0") || /[\p{Cc}]/u.test(title)) {
      setIssue("Remove control characters from the source title and any null characters from the text.");
      return;
    }
    if (sources.length && [...sources.map(s => s.title), title.trim()].some(name => /\.tsv$/i.test(name))) {
      setIssue("A TSV lookup uses one table. Remove the other sources first.");
      return;
    }
    change([...sources, { title: title.trim() || "Pasted text", text }]);
    setTitle("");
    setText("");
    setIssue("");
  }
  return <>
    <p>Sending shares the chosen text with this Control Rod server. Up to six matching passages go to the local model. No project scan or public search.</p>
    <p>For a direct lookup without a model, attach one <code>.tsv</code> file with a header and unique keys in the first column. Ask for an exact key and column name.</p>
    <p className="muted">{sources.length} of 6 sources attached for the next question</p>
    {sources.map((s, i) => <details key={i}><summary>{s.title}</summary><p className="chat-plain">{s.text}</p>
      <button className="link" onClick={() => change(sources.filter((_, j) => j !== i))}>Remove</button></details>)}
    {sources.length < 6 && <>
      <label>Read a text file<input type="file" accept="text/*,.md,.tsv,.csv,.json" disabled={busy} onChange={e => void file(e.target.files?.[0])} /></label>
      <label>Source title<input value={title} onChange={e => setTitle(e.target.value)} /></label>
      <label>Paste or review text<textarea rows={7} value={text} onChange={e => setText(e.target.value)} /></label>
      {issue && <p role="alert">{issue}</p>}
      <button className="btn" disabled={busy || !text.trim()} onClick={add}>Attach text</button>{" "}
    </>}
    <button className="btn" onClick={close}>Done</button>
  </>;
}

export function Passage({ citation: c, showVersion = false }: { citation: Citation; showVersion?: boolean }) {
  const cell = "row" in c ? c : undefined;
  const version = <>
      <p>Revision <code>{c.revision}</code></p>
      {c.revision !== c.digest && <p>Source SHA-256 <code>{c.digest}</code></p>}
      <p>Excerpt SHA-256 <code>{c.excerptDigest}</code></p>
  </>;
  return <article>
    <h3>{c.title}</h3>
    {c.historical && <p>Historical record · Check the relevant revision before relying on it.</p>}
    {cell && <p>{cell.keyHeader} · {cell.rowKey}<br />{cell.header} · Row {cell.row}, column {cell.column}</p>}
    <p className="muted">{c.authority ?? "Attached text"} · {c.locator} · {c.date ?? "Undated"}</p>
    <blockquote className="chat-plain"><mark>{c.quote}</mark></blockquote>
    <p>{cell ? "This value comes directly from the recorded cell. No model or unit conversion was used." :
      "This passage locates the words used as context. It does not verify the answer."}</p>
    {showVersion ? version : <details><summary tabIndex={0}>Source version</summary>{version}</details>}
  </article>;
}

export function Challenge({ turn, confirm, disabled }: { turn: Turn; confirm: () => void; disabled: boolean }) {
  const caps = useChat()?.caps;
  const challenger = turn.model === caps?.challenger ? caps.model : caps?.challenger;
  return <>
    <p>{challenger ?? "A second local model"} receives the original question and these passages without prior answers or chat history. Both models use the same local runtime. This is not a formal review and cannot approve work.</p>
    <h3>Question</h3><p className="chat-plain">{turn.question}</p>
    {turn.citations.map((c, i) => <Passage key={i} citation={c} />)}
    <button className="btn primary" disabled={disabled} onClick={confirm}>Request second opinion</button>
  </>;
}

/** An export is an inert local file, restricted to the text this person just previewed. */
export function briefText(title: string, body: string) {
  return [title, "", body].join("\n");
}

function downloadText(text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "control-rod-brief.txt";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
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
        if (result.state === "withdrawn") {
          setStatus("This version was withdrawn. Edit the brief to save a new version.");
          setPreview(false);
          return;
        }
        setSaved({ ...result, title, body, turnId: turn.turnId });
        setStatus("Saved privately. No work has started.");
        setPreview(false);
        setTitle("");
        setBody("");
      }
      await qc.invalidateQueries({ queryKey: threadKey(thread) });
    } catch (err) { if (stillCurrent(gen)) setStatus(explain(err, "Could not update the proposal.")); }
    finally { setPending(false); }
  }
  return <>
    <p>Private to this conversation. Only the title and brief below are submitted with the answer reference. A hold cannot run, sign or create work.</p>
    {versions.map(p => <details key={p.id}><summary>{p.title} · {p.state}</summary><p className="chat-plain">{p.body}</p>
      {p.state === "held" && <>
        <button className="btn small" disabled={pending || !!(title || body)} onClick={() => {
          setTitle(p.title);
          setBody(p.body);
          setStatus("Editing a copy. Saved versions stay unchanged.");
          setPreview(false);
        }}>Edit a copy</button>{" "}
        <button className="btn small" disabled={pending} onClick={() => void update(p.id)}>Withdraw</button>
      </>}
    </details>)}
    <details><summary>Reference answer</summary><p className="chat-plain">{turn.answer}</p></details>
    {preview ? <>
      <h3>Review the exact text</h3>
      <p>Remove secrets before downloading. A local text file remains on this device if you withdraw the proposal.</p>
      <pre className="chat-plain">{briefText(title, body)}</pre>
      <button className="btn" disabled={pending} onClick={() => downloadText(briefText(title, body))}>Download text</button>{" "}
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
