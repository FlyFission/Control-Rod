// Offline, single-session screening. A catalog entry is a sizing hint, never an
// endpoint, download instruction, installed model ID, or capability assertion.
import defaultCatalog from "./catalog.json" with { type: "json" };
const targets = { fast: 4096, balanced: 16384, context: 131072 };

function exact(value, fields) {
  return value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every(k => Object.hasOwn(value, k));
}
const positive = n => Number.isSafeInteger(n) && n > 0;
const repo = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}\/[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/;

function validate(catalog) {
  if (!exact(catalog, ["version", "models"]) || catalog.version !== 1 ||
      !Array.isArray(catalog.models) || catalog.models.length > 512)
    throw new TypeError("Expected a version 1 model catalog with at most 512 entries");
  const names = new Set();
  for (const m of catalog.models) {
    if (!exact(m, ["name","format","weightGB","maxContext","kvKiB","source","architecture"]) ||
        typeof m.name !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9 ._+-]{0,95}$/.test(m.name) ||
        !["MLX", "GGUF"].includes(m.format) ||
        !Number.isFinite(m.weightGB) || m.weightGB <= 0 || m.weightGB > 8192 ||
        !positive(m.maxContext) || m.maxContext > 2 ** 24 ||
        !positive(m.kvKiB) || m.kvKiB > 65536 ||
        typeof m.source !== "string" || !repo.test(m.source) ||
        typeof m.architecture !== "string" || !repo.test(m.architecture) ||
        names.has(m.format + ":" + m.name.toLowerCase()))
      throw new TypeError("Invalid or duplicate catalog entry");
    names.add(m.format + ":" + m.name.toLowerCase());
  }
}

// Never combine memory across adapters or machines. Reserve at least 25% or
// 3 GiB of host RAM and 20% or 1 GiB of dedicated VRAM, respecting observed free.
function budgets({platform, arch, memoryMiB, accelerators}) {
  if (!positive(memoryMiB)) return [];
  const host = Math.floor(Math.min(memoryMiB * 0.75, memoryMiB - 3072));
  if (platform === "darwin" && arch === "arm64") return [["unified", host]];
  let gpu = 0;
  for (const card of Array.isArray(accelerators) ? accelerators : []) {
    const {name, vramMiB, freeMiB} = card ?? {};
    if (!/^(NVIDIA|Tesla|Quadro) /i.test(name) || !positive(vramMiB)) continue;
    const available = freeMiB == null ? vramMiB : positive(freeMiB) ? freeMiB : 0;
    gpu = Math.max(gpu, Math.floor(Math.min(vramMiB * 0.8, vramMiB - 1024, available)));
  }
  // A VRAM fit still needs adequate RAM to load the model. Unknown GPUs
  // (including integrated devices) use a RAM-only estimate.
  return [["GPU", Math.min(host, gpu)], ["host RAM", host]];
}

export function recommend(inventory, goal = "balanced", catalog = defaultCatalog) {
  if (typeof goal !== "string" || !Object.hasOwn(targets, goal)) throw new TypeError("Unknown goal");
  validate(catalog);
  const places = budgets(inventory);
  const picks = [];
  for (const {name, format, weightGB, kvKiB, maxContext, source} of catalog.models) {
    // Round decimal GB up to 1000 MiB. Add workspace and full FP16 KV:
    // KiB/token = 2 (K,V) * 2 bytes * layers * KV heads * head width / 1024.
    // Charging even sliding or linear layers as full attention adds headroom.
    const weights = Math.ceil(weightGB * 1000);
    const base = weights + Math.max(1024, Math.ceil(weights * 0.08));
    let best;
    for (const [placement, budgetMiB] of places) {
      if (format === "MLX" && placement !== "unified") continue;
      let context = targets[goal];
      while (context > maxContext || base + Math.ceil(context * kvKiB / 1024) > budgetMiB) {
        context /= 2;
        if (context < 2048) break;
      }
      if (context < 2048) continue;
      const estimatedMiB = base + Math.ceil(context * kvKiB / 1024);
      const engine = format === "MLX" ? "oMLX" : "llama.cpp";
      const reason = `Estimated ${estimatedMiB} of ${budgetMiB} MiB (${placement}) for one session. ` +
        (placement === "host RAM" ? "CPU or partial offload may be slow. " : "") +
        "Verify speed and context on this device.";
      const candidate = {name, engine, weightGB, format, placement, context, reason, source, estimatedMiB, budgetMiB};
      if (!best || context > best.context) best = candidate;
      if (goal !== "context" || context === Math.min(maxContext, targets.context)) break;
    }
    if (best) picks.push(best);
  }
  // Prefer acceleration unless optimizing context length. Fast prefers
  // smaller files. Balanced uses spare capacity for larger candidates.
  return picks.sort((a, b) =>
    (goal === "context" ? b.context - a.context : 0) ||
    Number(a.placement === "host RAM") - Number(b.placement === "host RAM") ||
    b.context - a.context ||
    (goal === "context" ? a.estimatedMiB - b.estimatedMiB : 0) ||
    (goal === "balanced" ? -1 : 1) * (a.weightGB - b.weightGB) ||
    Number(b.format === "MLX") - Number(a.format === "MLX"));
}
