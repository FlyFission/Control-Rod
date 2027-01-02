import { useState } from "react";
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
      <p className="small muted">{pick.reason}</p>
    </>
  );
}

export function LocalModelGuide() {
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
    <details className="panel local-model-guide">
      <summary>Find a local model</summary>
      <p className="small muted">Estimate what fits each computer separately. Everything stays in this browser. Nothing is installed or saved.</p>
      <details>
        <summary>Import hardware reports</summary>
        <p className="small muted">From the Control Rod source folder on each computer, run</p>
        <code>node tools/rig-lab/run.mjs inventory --save</code>
        <p className="small muted">Find controlrod-hardware.json in your home folder. Select up to eight reports together to compare computers.</p>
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
        <label className="field"><span>Priority</span>
          <select value={goal} onChange={e => setGoal(e.target.value as Goal)}>
            <option value="fast">Fast replies</option>
            <option value="balanced">Balanced</option>
            <option value="context">Long context</option>
          </select>
        </label>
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
      <p className="small">To set up local Chat or check a server over Tailscale, run{" "}
        <code>node tools/rig-lab/run.mjs setup</code> from the Control Rod source folder.</p>
    </details>
  );
}
