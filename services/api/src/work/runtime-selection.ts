import type { Json } from "../work-types.js";
import type { RuntimeIdentity } from "../kernel.js";
import { CHECKER_ORDER, RUNNABLE, withFake } from "../runtimes.js";
import { PRACTICE_AUTHOR, PRACTICE_CHECKER } from "../practice.js";
import { localAuthorProvider, mayBeSameRuntime } from "../vendor-families.js";
import { captureTags } from "../workflow.js";

/** Runtime name for a provider, as the daemon names them. */
export function runtimeName(provider: unknown): string {
  const p = String(provider ?? "").toLowerCase();
  if (p === "anthropic" || p === "claude" || p === "claude-code") return "claude";
  if (p === "openai" || p === "codex") return "codex";
  if (p === "agy" || p === "antigravity" || p === "gemini-cli") return "agy";
  if (p === "grok" || p === "xai" || p === "grok-cli") return "grok";
  return p;
}

/**
 * Picks the runtime an author or intake run should use from what the daemon has, honoring a project
 * preference when offered. When the pick is not the person's, it avoids the card's chosen checker
 * (`keepFree`) while another agent can write it, so the author never takes the checker's seat.
 */
export function pickRuntime(have: string[], preferred?: string, keepFree?: string): string | null {
  const pref = preferred ? runtimeName(preferred) : "";
  if (pref && have.includes(pref)) return pref;
  // The practice author is last: the claim offers it only on the practice project, and only it there.
  const order = [...withFake(RUNNABLE), PRACTICE_AUTHOR].filter((r) => have.includes(r));
  const free = keepFree ? runtimeName(keepFree) : "";
  return (free ? order.find((r) => !mayBeSameRuntime(r, free)) : undefined) ?? order[0] ?? null;
}

/**
 * Picks the runtime for a pre-check: never the author's, unless the owner recorded an override.
 * Honors a project checker preference when it is offered and independent of the author's runtime.
 * Nothing falls back to the author's runtime on its own.
 */
export function pickChecker(have: string[], authorRuntime: string, override: boolean, preferred?: string, sameAllowed = false): string | null {
  const pref = preferred ? runtimeName(preferred) : "";
  if (pref && pref !== authorRuntime && have.includes(pref)) return pref;
  // The owner picked the author's own agent to check, under a signed policy: honour it as picked.
  if (pref && pref === authorRuntime && sameAllowed && have.includes(pref)) return pref;
  const other = [...withFake(CHECKER_ORDER), PRACTICE_CHECKER].find((r) => have.includes(r) && r !== authorRuntime);
  if (other) return other;
  return override && have.includes(authorRuntime) ? authorRuntime : null;
}

/** Provider and model that ran a run: the model the runtime reported, else the one asked for. */
export function identityOf(run: Json, trace?: Json): RuntimeIdentity {
  return {
    provider: runtimeName(run?.runtime?.provider),
    model: String(trace?.reported_model || run?.runtime?.model || "default"),
  };
}

/**
 * identityOf for the run that wrote the work. OpenCode can serve any vendor's model, so it has no
 * family of its own; a model on the person's own server is judged by the vendor of its weights. The
 * checker's side never gets this reading.
 */
export function authorIdentityOf(run: Json, trace?: Json): RuntimeIdentity {
  const id = identityOf(run, trace);
  const local = id.provider === "opencode" ? localAuthorProvider(id.model) : undefined;
  return local ? { ...id, provider: local } : id;
}

/** The kernel's rule: the same provider or vendor family may be the same runtime, whatever the models. For the record only. */
export function sharesRuntime(a: RuntimeIdentity, b: RuntimeIdentity): boolean {
  return mayBeSameRuntime(a.provider, b.provider);
}

export type ProjectRuntimePrefs = {
  author?: string;
  checker?: string;
  authorModel?: string;
  checkerModel?: string;
  authorReasoning?: string;
  checkerReasoning?: string;
  laneAgents?: Record<string, string>;
  setup?: boolean;
};

export type CaptureRuntimeTag = {
  ecosystem: string;
  model?: string | undefined;
  reasoning?: string | undefined;
};

export function concreteModel(m: unknown): string | undefined {
  if (typeof m !== "string") return undefined;
  const trimmed = m.trim();
  return trimmed && trimmed !== "default" && trimmed !== "any" ? trimmed : undefined;
}

/**
 * Expands a family shorthand (sonnet, opus, haiku, codex) to its registered ID in
 * daemon/internal/runner/models.json. Only shorthands are here. A real model name, such as o3 or
 * gpt-5.4, is a different model and passes through unchanged, so a person never gets another model
 * than the one they named.
 */
const MODEL_ALIASES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  claude: {
    sonnet: "claude-sonnet-4-6",
    "claude-sonnet": "claude-sonnet-4-6",
    opus: "claude-opus-4-6",
    "claude-opus": "claude-opus-4-6",
    haiku: "claude-haiku-4-5",
    "claude-haiku": "claude-haiku-4-5",
  },
  codex: {
    codex: "gpt-5-codex",
  },
};

export function normalizeRunModel(runtime: string, model: string | undefined): string | undefined {
  const m = concreteModel(model);
  if (!m) return undefined;
  return MODEL_ALIASES[runtime]?.[m.toLowerCase()] ?? m;
}

/**
 * Parses `[author:<eco>/<model>@<reasoning>]` and `[checker:<eco>/<model>@<reasoning>]` from the
 * capture's header line only (top-level tags, as `captureTags` reads them), so prose or pasted text
 * below the header never picks a runtime or model. Two different tags for one role are none.
 */
export function parseCaptureRuntimeTags(text: string | null | undefined): {
  author?: CaptureRuntimeTag;
  checker?: CaptureRuntimeTag;
} {
  const tags = captureTags(text) ?? [];
  const out: { author?: CaptureRuntimeTag; checker?: CaptureRuntimeTag } = {};
  for (const role of ["author", "checker"] as const) {
    const values = [...new Set(tags.filter((t) => t.key === role).map((t) => t.value))];
    if (values.length !== 1) continue;
    const match = /^([a-z0-9-]+)\/([^\s\]]+)$/i.exec(values[0]!);
    if (!match) continue;
    const raw = match[2]!;
    const at = raw.lastIndexOf("@");
    const rawModel = at > 0 ? raw.slice(0, at) : raw;
    const reasoning = at > 0 ? raw.slice(at + 1).toLowerCase() : undefined;
    out[role] = {
      ecosystem: match[1]!.toLowerCase(),
      model: concreteModel(rawModel),
      reasoning,
    };
  }
  return out;
}

export function resolveRunModel(
  runtime: string,
  capTag?: CaptureRuntimeTag,
  projEco?: string,
  projModel?: string,
): string | undefined {
  // A matching capture tag may deliberately leave the choice to the runtime.
  if (capTag && runtimeName(capTag.ecosystem) === runtime) {
    return normalizeRunModel(runtime, capTag.model);
  }
  if (!projEco || runtimeName(projEco) === runtime) {
    return normalizeRunModel(runtime, projModel);
  }
  return undefined;
}

/** The reasoning efforts a job may carry (spec/api.tsp ReasoningEffort). "default" and "off" are none. */
const REASONING_EFFORTS = new Set(["minimal", "low", "medium", "high", "xhigh", "max"]);

/**
 * The reasoning effort for a run, picked the way its model is: a capture tag for the runtime that
 * runs it, else the project's pick when the project's agent is that runtime. Undefined leaves the
 * agent CLI on its own default; the daemon passes it only to a CLI with a flag for it.
 */
export function resolveRunEffort(runtime: string, capTag?: CaptureRuntimeTag, projEco?: string, projReasoning?: string): string | undefined {
  const pick = (r: string | undefined) => {
    const v = r?.trim().toLowerCase();
    return v && REASONING_EFFORTS.has(v) ? v : undefined;
  };
  if (capTag && runtimeName(capTag.ecosystem) === runtime) return pick(capTag.reasoning);
  if (!projEco || runtimeName(projEco) === runtime) return pick(projReasoning);
  return undefined;
}
