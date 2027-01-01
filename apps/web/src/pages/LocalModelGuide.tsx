import { useEffect, useRef, useState } from "react";
import { optimize, type Device, type Hardware as ScanHardware, type Request as OptimizeRequest, type Result, type Saved, type Service } from "../api/optimizer.js";
import { ApiError, explain } from "../api/client.js";
import { recommend, type Goal } from "../../../../tools/rig-lab/recommend.mjs";
import "./local-model-guide.css";

type Hardware = Parameters<typeof recommend>[0];
const maxMiB = 16384 * 1024;
const capacity = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0 && n <= maxMiB;

// Use only the fields needed for sizing. The file cannot supply models, commands or addresses.
async function readInventory(file: File): Promise<Hardware> {
  if (file.size > 65536) throw new Error();
  const report = JSON.parse(await file.text());
  const h = report?.hardware;
  if (report?.version !== 1 || !capacity(h?.memoryMiB) ||
      typeof h.platform !== "string" || typeof h.arch !== "string" ||
      !Array.isArray(h.accelerators) || h.accelerators.length > 64) throw new Error();
  const accelerators = h.accelerators.map((card: HardwareCard) => {
    if (!card || typeof card.name !== "string" ||
        (card.vramMiB !== undefined && !capacity(card.vramMiB)) ||
        (card.freeMiB != null && (!Number.isSafeInteger(card.freeMiB) || card.freeMiB < 0 ||
          !card.vramMiB || card.freeMiB > card.vramMiB))) throw new Error();
    return { name: card.name, vramMiB: card.vramMiB, freeMiB: card.freeMiB };
  });
  return { platform: h.platform, arch: h.arch, memoryMiB: h.memoryMiB, accelerators };
}
type HardwareCard = NonNullable<Hardware["accelerators"]>[number];

function manual(kind: string, memory: string, vram: string): Hardware | null {
  const mib = (value: string) => /^\d{1,5}$/.test(value) ? Number(value) * 1024 : 0;
  const memoryMiB = mib(memory);
  if (!capacity(memoryMiB)) return null;
  if (kind === "apple") return { memoryMiB, platform: "darwin", arch: "arm64" };
  if (kind === "cpu") return { memoryMiB };
  if (kind === "nvidia" && capacity(mib(vram)))
    return { memoryMiB, accelerators: [{ name: "NVIDIA GPU", vramMiB: mib(vram) }] };
  return null;
}

// Display known categories and capacities only, never file names or arbitrary text from a report.
function describe(h: Hardware) {
  const gib = (n: number) => Number((n / 1024).toFixed(1)) + " GiB";
  if (h.platform === "darwin" && h.arch === "arm64") return `Apple silicon · ${gib(h.memoryMiB)} unified`;
  const platform = h.platform === "win32" ? "Windows" : h.platform === "linux" ? "Linux" :
    h.platform === "darwin" ? "macOS" : "Other";
  const cards = h.accelerators?.filter(c => c.vramMiB && /^(NVIDIA|Tesla|Quadro) /i.test(c.name)) ?? [];
  const gpu = cards.length === 1 ? `NVIDIA · ${gib(cards[0]!.vramMiB!)} VRAM` :
    cards.length ? `${cards.length} NVIDIA GPUs` : "CPU estimate";
  return `${platform} · ${gib(h.memoryMiB)} RAM · ${gpu}`;
}

function Estimate({hardware, goal}: {hardware: Hardware; goal: Goal}) {
  const pick = recommend(hardware, goal)[0];
  if (!pick) return <p>No model in this catalog fits the estimated memory budget.</p>;
  return (
    <>
      <strong>{pick.name}</strong>
      <p>{pick.engine} · {pick.format} · {pick.context.toLocaleString("en-US")} tokens of context</p>
      <p className="small muted">
        About {(pick.estimatedMiB / 1024).toFixed(1)} of {(pick.budgetMiB / 1024).toFixed(1)} GiB ({pick.placement}) for one session.
        {pick.placement === "host RAM" && " CPU or partial offload may be slow."} Verify speed and context on this device.
      </p>
    </>
  );
}

// Allowlist sizing fields so future inventory metadata, server IDs and
// destination names cannot ride along in the exported report.
function downloadReport({ platform, arch, memoryMiB, accelerators }: ScanHardware) {
  const hardware = {
    platform, arch, memoryMiB,
    accelerators: accelerators.map(({ name, vramMiB, freeMiB }) => ({
      name: /^(NVIDIA|Tesla|Quadro) /i.test(name) ? "NVIDIA GPU" : "Other GPU",
      vramMiB, freeMiB,
    })),
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify({ version: 1, hardware })], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "controlrod-hardware.json";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

function CompareHardware({ scanned }: { scanned: ScanHardware | undefined }) {
  const [kind, setKind] = useState("");
  const [memory, setMemory] = useState("");
  const [vram, setVram] = useState("");
  const [goal, setGoal] = useState<Goal>("balanced");
  const [reports, setReports] = useState<Hardware[]>([]);
  const [reading, setReading] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const hardware = manual(kind, memory, vram);

  async function load(files: FileList) {
    setInvalid(false);
    setReading(true);
    setReports([]);
    setKind("");
    setMemory("");
    setVram("");
    try {
      if (files.length > 8) throw new Error();
      setReports(await Promise.all(Array.from(files, readInventory)));
    } catch {
      setInvalid(true);
    } finally {
      setReading(false);
    }
  }

  return (
    <details className="model-advanced">
      <summary>Advanced · Compare hardware</summary>
      <p className="small muted">Compare estimates in this browser. Download a report on each computer, then select them together here.</p>
      {scanned ? <button type="button" className="btn small" onClick={() => downloadReport(scanned)}>
        Download this hardware report
      </button> : <p className="small muted">Choose Optimize my setup first to create a report.</p>}
      <details>
        <summary>Import hardware reports</summary>
        <p className="small muted">Choose up to eight Control Rod inventory reports together to compare computers.</p>
        <label className="field"><span>Inventory JSON</span>
          <input type="file" multiple accept=".json,application/json" disabled={reading} onChange={event => {
            const files = event.currentTarget.files;
            if (files?.length) void load(files);
            event.currentTarget.value = "";
          }} />
        </label>
        {invalid && <p role="alert" className="error">No reports loaded. Choose up to eight valid version 1 inventory reports, each up to 64 KiB.</p>}
      </details>
      <div className="model-fields">
        {!reports.length && !reading && (
          <>
            <label className="field"><span>Hardware</span>
              <select value={kind} onChange={e => { setKind(e.target.value); setInvalid(false); }}>
                <option value="">Choose hardware</option>
                <option value="apple">Apple silicon</option>
                <option value="nvidia">NVIDIA GPU</option>
                <option value="cpu">CPU / other</option>
              </select>
            </label>
            <label className="field"><span>Memory (GiB)</span>
              <input inputMode="numeric" placeholder="System RAM" value={memory} maxLength={5} onChange={e => setMemory(e.target.value)} />
            </label>
            {kind === "nvidia" && (
              <label className="field"><span>VRAM (GiB)</span>
                <input inputMode="numeric" placeholder="One GPU" value={vram} maxLength={5} onChange={e => setVram(e.target.value)} />
              </label>
            )}
          </>
        )}
        <Priority goal={goal} setGoal={setGoal} />
        {reports.length > 0 && (
          <button type="button" className="btn small" onClick={() => setReports([])}>Enter manually</button>
        )}
      </div>
      <div role="status" className="model-estimate">
        {reading ? "Reading reports…" : reports.length ? (
          <ol className="model-comparison">
            {reports.map((report, index) => (
              <li key={index}>
                <p className="small">{index + 1} · {describe(report)}</p>
                <Estimate hardware={report} goal={goal} />
              </li>
            ))}
          </ol>
        ) : hardware ? <Estimate hardware={hardware} goal={goal} /> :
          "Choose your hardware and enter memory in whole GiB."}
      </div>
    </details>
  );
}

function Priority({ goal, setGoal }: { goal: Goal; setGoal: (value: Goal) => void }) {
  return (
    <label className="field"><span>Priority</span>
      <select value={goal} onChange={e => setGoal(e.target.value as Goal)}>
        <option value="fast">Fast replies</option>
        <option value="balanced">Balanced</option>
        <option value="context">Long context</option>
      </select>
    </label>
  );
}

// One action at a time. An unmounted or cancelled view must never reuse an
// old response, even if the connection finished just before the abort.
function useOptimizer() {
  const active = useRef<AbortController | null>(null);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  useEffect(() => () => { active.current?.abort(); active.current = null; }, []);

  async function run(request: OptimizeRequest, progress: string, accept: (result: Result) => void) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setError("");
    setPending(progress);
    try {
      const result = await optimize(request, controller.signal);
      if (!controller.signal.aborted) accept(result);
    } catch (e) {
      if (!controller.signal.aborted) {
        setError(e instanceof ApiError ? explain(e, "Check the connection and try again.") :
          "Control Rod couldn’t finish the check. Check the connection and try again.");
      }
    } finally {
      if (active.current === controller && !controller.signal.aborted) {
        active.current = null;
        setPending("");
      }
    }
  }
  function cancel() {
    active.current?.abort();
    active.current = null;
    setPending("");
    setError("");
  }
  return { run, pending, busy: !!pending, error, cancel };
}

function Progress({ state, canStop = true }: { state: ReturnType<typeof useOptimizer>; canStop?: boolean }) {
  return (
    <>
      {state.pending && <div className="model-actions">
        <p role="status" className="small">{state.pending}</p>
        {canStop && <button className="btn small" type="button" onClick={state.cancel}>Stop</button>}
      </div>}
      {state.error && <p role="alert" className="small error">{state.error}</p>}
    </>
  );
}

function DeviceQuestion({ device }: { device: Saved }) {
  const request = useOptimizer();
  const [text, setText] = useState("");
  const [reply, setReply] = useState<{ question: string; answer: string } | null>(null);
  const send = () => {
    const question = text.trim();
    if (!question || request.busy) return;
    setReply(null);
    void request.run({ action: "ask", id: device.id, text: question }, "Waiting for " + device.name + "…", res => {
      if (!res.answer) throw new Error();
      setReply({ question, answer: res.answer });
      setText("");
    });
  };
  return (
    <div className="model-question">
      <p className="small muted">{device.remote ? "This question leaves this computer over Tailscale. " : ""}
        Only the text below goes to {device.name}. Each question starts fresh. Verify the server won’t forward it.</p>
      {reply && <div className="model-reply" role="status">
        <p className="small muted">{reply.question}</p>
        <p>{reply.answer}</p>
      </div>}
      <label className="field">
        <span>Question for {device.model}</span>
        <textarea rows={2} maxLength={4000} readOnly={request.busy} value={text}
          onChange={e => setText(e.target.value)} placeholder="Ask one question" />
      </label>
      <button type="button" className="btn primary" disabled={!text.trim() || request.busy} onClick={send}>
        Send to {device.name}
      </button>
      <Progress state={request} />
    </div>
  );
}

function Connections({ saved, onChange }: {saved: Saved[]; onChange: (next: Saved[]) => void}) {
  const [selected, setSelected] = useState("");
  const [removing, setRemoving] = useState("");
  const request = useOptimizer();
  const device = saved.find(s => s.id === selected);
  const remove = () => {
    if (!device || device.id !== removing) return;
    void request.run({ action: "forget", id: device.id }, "Removing connection…", res => {
      if (!res.saved) throw new Error();
      setSelected("");
      setRemoving("");
      onChange(res.saved);
    });
  };

  return (
    <div className="model-connections">
      <div className="model-fields">
        <label className="field"><span>Saved connection</span>
          <select value={device?.id ?? ""} disabled={request.busy} onChange={e => {
            request.cancel();
            setSelected(e.target.value);
            setRemoving("");
          }}>
            <option value="">Choose a model to ask</option>
            {saved.map(s => <option key={s.id} value={s.id}>{s.name} · {s.model}{s.remote ? " · Tailscale" : ""}</option>)}
          </select>
        </label>
        {device && !removing && <button type="button" className="btn small" onClick={() => setRemoving(selected)}>Forget</button>}
      </div>
      {device && (removing === device.id ?
        <div className="model-actions">
          <p>Forget {device.model} on {device.name}?</p>
          <button type="button" className="btn" disabled={request.busy} onClick={() => setRemoving("")}>Keep</button>
          <button type="button" className="btn danger" disabled={request.busy} onClick={remove}>Forget connection</button>
        </div>
        : <DeviceQuestion key={device.id} device={device} />)}
      <Progress state={request} canStop={false} />
    </div>
  );
}

// The separate destination selector cannot inherit a regular conversation's
// messages, files, active project, selected assistants or default provider.
function SavedConnections() {
  const request = useOptimizer();
  const [saved, setSaved] = useState<Saved[] | null>(null);
  const refresh = () => void request.run({ action: "saved" }, "Loading saved connections…", res => {
    if (!res.saved) throw new Error();
    setSaved(res.saved);
  });
  useEffect(() => { refresh(); }, []);
  return (
    <>
      {saved && (saved.length ? <Connections saved={saved} onChange={setSaved} /> :
        <p className="small muted">In Setup, choose Optimize my setup to save a model.</p>)}
      <Progress state={request} canStop={false} />
      {request.error && <button className="btn" type="button" onClick={refresh}>Retry</button>}
    </>
  );
}

export function SavedModelChat() {
  const [open, setOpen] = useState(false);
  return (
    <details className="local-model-guide saved-model-chat" onToggle={e => setOpen(e.currentTarget.open)}>
      <summary>Ask a saved model</summary>
      {open && <SavedConnections />}
    </details>
  );
}

function GetStarted({ hardware, goal }: { hardware: Hardware; goal: Goal }) {
  const pick = recommend(hardware, goal).find(candidate => candidate.format === "GGUF");
  return (
    <div className="model-start">
      <strong>No local chat model found</strong>
      <p className="small">Load a model in your existing app and start its local server. Then scan again.</p>
      <details>
        <summary>Set up a model with LM Studio</summary>
        <ol className="small">
          <li>Download LM Studio from lmstudio.ai and open the app.</li>
          <li>In Discover, {pick ? <>search for <b>{pick.source}</b>. Choose {pick.name}</> :
            <>choose a small GGUF chat model</>}. Check its license and size, then download it.</li>
          <li>Load the model. In Developer, turn on Start server on port 1234. Leave network sharing off.</li>
          <li>Return here and choose Scan again.</li>
        </ol>
      </details>
    </div>
  );
}

function TestConnection({ service, onSaved }: { service: Service; onSaved: (saved: Saved[]) => void }) {
  const request = useOptimizer();
  const [model, setModel] = useState(service.models[0] ?? "");
  const [result, setResult] = useState<Result["test"]>();
  const [saving, setSaving] = useState(false);
  const saveActions = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (result) saveActions.current?.scrollIntoView?.({ block: "nearest" });
  }, [result]);
  if (!model) return <p className="small">No chat models found on {service.name}. Load a model there and check again.</p>;

  const test = () => {
    setResult(undefined);
    void request.run({ action: "test", id: service.id, model }, "Checking two sample replies…", res => {
      if (!res.test?.ticket) throw new Error();
      setResult(res.test);
    });
  };
  const save = () => {
    if (!result) return;
    setSaving(true);
    void request.run({ action: "save", ticket: result.ticket }, "Saving connection…", res => {
      if (!res.saved?.some(s => s.remote === service.remote && s.name === service.name && s.model === model))
        throw new Error();
      onSaved(res.saved);
    }).finally(() => setSaving(false));
  };

  return (
    <div className="model-test">
      <label className="field"><span>Available model on {service.name}</span>
        <select disabled={request.busy} value={model} onChange={e => {
          request.cancel();
          setModel(e.target.value);
          setResult(undefined);
        }}>
          {service.models.map(id => <option key={id}>{id}</option>)}
        </select>
      </label>
      {!result ? <>
        <p className="small muted">Send two sample prompts to {service.name}{service.remote ? " over Tailscale" : ""}.
          {" "}Even a local server can forward requests. Verify where it runs before testing.</p>
        <button type="button" className="btn primary" disabled={request.busy} onClick={test}>Test model</button>
      </> : <>
        <div className="model-measured" role="status">
          <strong>Both replies matched</strong>
          <p className="small">{Math.round(result.firstMs).toLocaleString("en-US")} ms to first text
            {" · "}{result.tokensPerSecond == null ? "Speed unavailable" : "≈ " + result.tokensPerSecond.toFixed(1) + " tokens/s on repeat"}
            {result.promptTokens != null && " · " + result.promptTokens.toLocaleString("en-US") + " input tokens"}
          </p>
        </div>
        <p className="small">Save {model} on <b>{service.name}</b> for questions you send directly.
          {" "}Your regular Chat stays the same.</p>
        <div className="model-actions" ref={saveActions}>
          <button type="button" className="btn primary" disabled={request.busy} onClick={save}>Save connection</button>
          <button type="button" className="btn" disabled={request.busy} onClick={test}>Test again</button>
        </div>
      </>}
      <Progress state={request} canStop={!saving} />
    </div>
  );
}

function DevicePicker({ services, onSaved }: { services: Service[]; onSaved: (saved: Saved[]) => void }) {
  const request = useOptimizer();
  const [peers, setPeers] = useState<Device[] | null>(null);
  const [selected, setSelected] = useState<Service | undefined>(services[0]);
  const findPeers = () => {
    setSelected(undefined);
    setPeers([]);
    void request.run({ action: "peers" }, "Looking for your Tailscale devices…", res => {
      if (!res.peers) throw new Error();
      setPeers(res.peers);
    });
  };
  const checkPeer = (peer: Device) => {
    setSelected(undefined);
    void request.run({ action: "models", id: peer.id }, "Checking " + peer.name + "…", res => {
      const service = res.services?.[0];
      if (!service?.remote || service.id !== peer.id || service.name !== peer.name) throw new Error();
      setSelected(service);
    });
  };
  return (
    <div className="model-devices">
      {peers ? <>
        <div className="model-actions">
          <strong>Tailscale devices</strong>
          <button className="btn small" type="button" onClick={() => {
            request.cancel();
            setPeers(null);
            setSelected(services[0]);
          }}>Back to this computer</button>
        </div>
        {peers.length > 0 ? <>
          <p className="small muted">Choose one device you control to request its model list over HTTPS.
            Tests and questions for that device leave this computer.</p>
          <div className="model-actions">
            {peers.map(peer => <button key={peer.id} type="button" className="btn" aria-pressed={selected?.name === peer.name}
              disabled={request.busy} onClick={() => checkPeer(peer)}>Check {peer.name}</button>)}
          </div>
        </> : !request.busy && !request.error &&
          <p className="small">No eligible devices found. Check that both computers are online with MagicDNS and the same Tailscale account.</p>}
        <Progress state={request} />
      </> : services.length > 1 && (
        <label className="field"><span>Local server</span>
          <select value={selected?.id} onChange={e => setSelected(services.find(s => s.id === e.target.value))}>
            {services.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
      )}
      {selected && <TestConnection key={selected.id} service={selected} onSaved={onSaved} />}
      {!peers && <div>
        <button type="button" className="btn small" onClick={findPeers}>Find my Tailscale devices</button>
        <p className="small muted">Requires a trusted server on your other device with Tailscale HTTPS on port 443 and <code>/v1/models</code>.</p>
      </div>}
    </div>
  );
}

export function LocalModelGuide() {
  const request = useOptimizer();
  const [scan, setScan] = useState<{ hardware: ScanHardware; services: Service[] } | null>(null);
  const [goal, setGoal] = useState<Goal>("balanced");
  const [saved, setSaved] = useState<Saved[]>([]);
  const [justSaved, setJustSaved] = useState(false);

  const discover = () => {
    setScan(null);
    setJustSaved(false);
    setSaved([]);
    void request.run({ action: "scan" }, "Checking hardware and local model servers…", res => {
      if (!res.hardware || !res.services || !res.saved) throw new Error();
      setScan({ hardware: res.hardware, services: res.services.filter(s => !s.remote && s.models.length > 0) });
      setSaved(res.saved);
    });
  };

  return (
    <section aria-label="Local models" className="panel local-model-guide">
      <div className="model-actions">
        <div>
          <h2>Local models</h2>
          <p className="small muted">
            {scan ? describe(scan.hardware) : "Check the computer running Control Rod and find a model that fits."}
          </p>
        </div>
        <button className={scan ? "btn small" : "btn primary"} type="button" disabled={request.busy} onClick={discover}>
          {scan ? "Scan again" : "Optimize my setup"}
        </button>
      </div>
      <Progress state={request} />
      {scan && !justSaved && <>
        <div className="model-estimate model-recommendation">
          <div>
            <p className="small muted">Estimated fit for this computer</p>
            <Estimate hardware={scan.hardware} goal={goal} />
          </div>
          <Priority goal={goal} setGoal={setGoal} />
        </div>
        {!scan.services.length && <GetStarted hardware={scan.hardware} goal={goal} />}
        <DevicePicker services={scan.services} onSaved={list => { setSaved(list); setJustSaved(true); }} />
      </>}
      {saved.length > 0 && <>
        {justSaved && <p role="status">Connection saved. Choose a model below or in Assistants.</p>}
        <Connections key={justSaved ? "saved" : "found"} saved={saved} onChange={list => {
          setSaved(list);
          setJustSaved(false);
        }} />
      </>}
      <CompareHardware scanned={scan?.hardware} />
    </section>
  );
}
