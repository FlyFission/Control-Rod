import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * The one vendor-family table: the "families" object in daemon/internal/runner/models.json. The
 * daemon's checker-independence check reads the same file, and the API passes the table to the
 * kernel with every pre-check, so all three judge independence from one list (change record
 * kernel-boundary). OpenCode is absent on purpose: it can serve any vendor's model, so the
 * runtime alone does not name a family. A blank family is left out.
 */
let cache: Readonly<Record<string, string>> | undefined;
let localCache: ReadonlyMap<string, string> | undefined;

/** One object of the registry, name to family. A blank family is left out. */
function table(key: "families" | "local_families"): Record<string, string> {
  const path = fileURLToPath(new URL("../../../daemon/internal/runner/models.json", import.meta.url));
  const raw = (JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>)[key];
  const out: Record<string, string> = {};
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [name, family] of Object.entries(raw)) {
      if (typeof family === "string" && family.trim()) out[name] = family;
    }
  }
  return out;
}

export function vendorFamilies(): Readonly<Record<string, string>> {
  cache ??= Object.freeze({
    ...table("families"),
    // A local model line, as localAuthorProvider names it.
    ...Object.fromEntries([...localLines()].map(([line, family]) => [`local-${line}`, family])),
  });
  return cache;
}

function localLines(): ReadonlyMap<string, string> {
  localCache ??= new Map(Object.entries(table("local_families")));
  return localCache;
}

/** Words that say a model is, or was taught by, a hosted one: its family is then not its name's. */
const HOSTED = new Set(["claude", "opus", "sonnet", "haiku", "anthropic", "gpt", "chatgpt", "codex", "gemini", "grok", "xai", "distill", "distilled"]);

/**
 * The provider name an author run on a local model is judged under ("local-qwen"), or undefined when
 * the model is not local or its name does not say one vendor's open weights plainly (change record
 * local-model-seat). Undefined leaves the run under "opencode", which has no family, so its check
 * needs the owner's signed policy, as before. This is for authors only: a local model never counts
 * as the independent check.
 */
export function localAuthorProvider(model: unknown): string | undefined {
  if (typeof model !== "string" || !model.startsWith("local/")) return undefined;
  const words = model.slice("local/".length).toLowerCase().replaceAll("gpt-oss", "gptoss").split(/[^a-z]+/);
  if (words.some((w) => HOSTED.has(w))) return undefined;
  const lines = [...localLines()].filter(([line]) => words.includes(line.replace("-", "")));
  return lines.length && new Set(lines.map(([, family]) => family)).size === 1 ? `local-${lines[0]![0]}` : undefined;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The family the table names for a provider, compared trimmed and without case, as the kernel
 * does. Undefined when it names none, a blank one or two different ones.
 */
export function familyOf(provider: string, families: Readonly<Record<string, string>> = vendorFamilies()): string | undefined {
  let found: string | undefined;
  for (const [key, value] of Object.entries(families)) {
    if (!same(key, provider)) continue;
    const family = value.trim();
    if (!family || (found !== undefined && !same(found, family))) return undefined;
    found = family;
  }
  return found;
}

/**
 * The kernel's rule (transition.rs `RuntimeIdentity::may_be_same`): one provider, one family, or
 * a provider without a known family may be the same runtime. The kernel decides; the API uses
 * this to describe the record and to look for the owner's signed policy before it asks.
 */
export function mayBeSameRuntime(a: string, b: string, families: Readonly<Record<string, string>> = vendorFamilies()): boolean {
  if (same(a, b)) return true;
  const fa = familyOf(a, families);
  const fb = familyOf(b, families);
  return fa === undefined || fb === undefined || same(fa, fb);
}
