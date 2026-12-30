import { useEffect, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { CloseX } from "../../components/CloseX.js";
import { PanelFullToggle, SidePanel } from "../../components/SidePanel.js";
import { explain } from "../../api/client.js";
import { sessionGeneration, stillCurrent } from "../../lib/session.js";
import { chat, type Citation, type Proposal, type Source, type Turn } from "./client.js";
import { modelName, type Seat } from "./seats.js";
import { threadKey, useChat } from "./session.js";

export function Panel({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  return <SidePanel label={title} onClose={close}>
    <section className="chat-panel" tabIndex={-1}>
      <header><h2>{title}</h2><PanelFullToggle /><CloseX onClose={close} /></header>
      {children}
    </section>
  </SidePanel>;
}

/** The conversations beside the chat, on a screen with room for them. */
export function ChatRail() {
  const navigate = useNavigate();
  const { threadId = "" } = useParams({ strict: false });
  const run = useChat()?.run;
  const go = (id: string) => {
    run?.clear();
    void navigate(id ? { to: "/chat/$threadId", params: { threadId: id } } : { to: "/chat" });
  };
  return <>
    <button type="button" className="places-cta" onClick={() => go("")}><span>+ New chat</span></button>
    <nav aria-label="Conversations" className="chat-rail nav-scroll"><History open={go} current={threadId} rail /></nav>
  </>;
}

export function History({ open, current, rail = false }: { open: (id: string) => void; current: string; rail?: boolean }) {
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
    <label><span className={rail ? "sr-only" : undefined}>Find a conversation</span><input type="search" placeholder={rail ? "Find a conversation" : undefined} value={query} onChange={e => setQuery(e.target.value)} /></label>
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
    {!rail && <details><summary>Connect a terminal</summary><DeviceAccess /></details>}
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
    <p>Attached text goes with your next question, to the assistant shown beside Send. A long text is sent as the passages that match the question.</p>
    <p>To look up a recorded value, attach one <code>.tsv</code> table and ask for a row key and a column. The value comes straight from the table.</p>
    <p className="muted">{sources.length} of 6 attached</p>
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

/** Every assistant, whether it is ready, and the one step it needs. */
export function Assistants({ seats, check, checking }: { seats: Seat[]; check: () => void; checking: boolean }) {
  return <>
    <p>Chat uses the assistants you are already signed in to on the Control Rod computer, on your own plans.</p>
    {seats.map(s => <div className="chat-assistant" key={s.id} data-ready={s.ready}>
      <strong>{s.name}</strong><span>{s.ready ? "Ready" : "Not ready"}</span>
      <p>{s.ready ? [s.by, s.place === "cloud" && s.model ? modelName(s.model) : s.model].filter(Boolean).join(" · ") : s.note}</p>
    </div>)}
    <button className="btn" disabled={checking} onClick={check}>{checking ? "Checking…" : "Check again"}</button>
    <details><summary>Choose models</summary>
      <p>Save this as <code>chat.json</code> in the Control Rod data folder (<code>~/.controlrod</code>) and restart Control Rod. Every line is optional.</p>
      <pre>{`{
  "seats": {
    "claude": { "model": "opus" },
    "gemini": false
  },
  "server": "http://127.0.0.1:8000",
  "model": "a model on that local server"
}`}</pre>
    </details>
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
        setStatus("Brief withdrawn.");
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
    } catch (err) { if (stillCurrent(gen)) setStatus(explain(err, "Could not update the brief.")); }
    finally { setPending(false); }
  }
  return <>
    <p>Write down what this answer led to. The brief stays private to this conversation, and no work starts from it.</p>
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
      <p>Remove secrets before downloading. A local text file remains on this device if you withdraw the brief.</p>
      <pre className="chat-plain">{briefText(title, body)}</pre>
      <button className="btn" disabled={pending} onClick={() => downloadText(briefText(title, body))}>Download text</button>{" "}
      <button className="btn" disabled={pending} onClick={() => setPreview(false)}>Back</button>{" "}
      <button className="btn primary" disabled={pending} onClick={() => void update()}>Save brief</button>
    </> : <>
      <label>Title<input value={title} onChange={e => setTitle(e.target.value)} /></label>
      <label>Brief<textarea rows={10} value={body} placeholder="Objective, scope, acceptance criteria, references, open questions" onChange={e => setBody(e.target.value)} /></label>
      <button className="btn" disabled={pending || !title.trim() || !body.trim()} onClick={() => setPreview(true)}>Preview brief</button>
    </>}
    <p role="status">{status}</p>
  </>;
}
