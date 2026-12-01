/**
 * Integrated and planned CLI ecosystems, models, and reasoning effort levels
 * for Author (Originator) and Checker (Verifier) agent assignments.
 */
import registry from "../../../../daemon/internal/runner/models.json";

/** One entry of the daemon's model registry, the one list of models Control Rod will run. */
interface RegisteredModel {
  id: string;
  harness: string;
  deciding: boolean;
}

/**
 * The models the daemon registers for a runnable CLI, deciding models first, after the CLI's own
 * default. Read from daemon/internal/runner/models.json at build time, so the pickers never offer a
 * model the daemon would refuse, and a model added there shows here without a second list.
 */
function registered(harness: string): string[] {
  const own = (registry.models as readonly RegisteredModel[]).filter((m) => m.harness === harness);
  return ["default", ...own.filter((m) => m.deciding).map((m) => m.id), ...own.filter((m) => !m.deciding).map((m) => m.id)];
}

export type CliEcosystemId =
  | "claude"
  | "codex"
  | "agy"
  | "opencode"
  | "grok"
  | "cursor"
  | "copilot"
  | "aider"
  | "cline"
  | "ollama";
export type ReasoningLevel =
  | "default"
  | "off"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "max"
  | "xhigh";

export interface CliEcosystem {
  id: CliEcosystemId;
  label: string;
  cliCommand: string;
  readonly runnable: boolean;
  models: readonly string[];
  reasoningLevels: readonly ReasoningLevel[];
  modelReasoningLevels?: Readonly<Record<string, readonly ReasoningLevel[]>>;
  defaultModel: string;
  defaultReasoning: ReasoningLevel;
  modelDefaultReasoning?: Readonly<Record<string, ReasoningLevel>>;
}

/**
 * The runtimes that can author in a repository checkout. Antigravity and Grok are fenced to the
 * workspace folder, so the dispatcher never gives them checkout authoring (daemon docs).
 */
export const CHECKOUT_AUTHORS: readonly CliEcosystemId[] = ["claude", "codex"];

/**
 * The runtimes Control Rod starts on macOS only: their sandboxes have been checked there alone
 * (daemon adapter_agy.go and adapter_grok.go ConfinementGap). Elsewhere the daemon never starts them.
 */
export const MACOS_ONLY: readonly CliEcosystemId[] = ["agy", "grok"];

/**
 * Whether Control Rod can start this runtime on the platform the daemon reported ("darwin", "linux",
 * "wsl2"). An unknown platform (no daemon report yet) is not gated, so nothing is hidden on a guess.
 */
export function runnableHere(eco: Pick<CliEcosystem, "id" | "runnable">, platform: string | undefined): boolean {
  if (!eco.runnable) return false;
  return !MACOS_ONLY.includes(eco.id) || platform === undefined || platform === "darwin";
}

/** Words after a runtime's name in a picker when it cannot be chosen here, or "" when it can. */
export function unavailableNote(eco: Pick<CliEcosystem, "id" | "runnable">, platform: string | undefined): string {
  if (!eco.runnable) return ": not yet runnable";
  return runnableHere(eco, platform) ? "" : ": macOS only";
}

export const CLI_ECOSYSTEMS: readonly CliEcosystem[] = [
  {
    id: "claude",
    label: "Claude Code",
    cliCommand: "claude",
    runnable: true,
    models: registered("claude"),
    reasoningLevels: ["default", "low", "medium", "high", "max"],
    modelReasoningLevels: {
      default: ["default", "low", "medium", "high", "max"],
      "claude-sonnet-5-5": ["low", "medium", "high", "max"],
      "claude-sonnet-4-6": ["low", "medium", "high", "max"],
      "claude-sonnet-4-5": ["low", "medium", "high", "max"],
      "claude-opus-4-6": ["low", "medium", "high", "max"],
      "claude-opus-4-5": ["low", "medium", "high", "max"],
      "claude-haiku-4-5": ["off", "low", "medium", "high"],
      sonnet: ["low", "medium", "high", "max"],
      opus: ["low", "medium", "high", "max"],
      haiku: ["off", "low", "medium", "high"],
    },
    defaultModel: "default",
    defaultReasoning: "default",
    modelDefaultReasoning: {
      "claude-sonnet-5-5": "medium",
      "claude-sonnet-4-6": "medium",
      "claude-sonnet-4-5": "medium",
      "claude-opus-4-6": "high",
      "claude-opus-4-5": "high",
      "claude-haiku-4-5": "low",
      sonnet: "medium",
      opus: "high",
      haiku: "low",
    },
  },
  {
    id: "codex",
    label: "Codex CLI",
    cliCommand: "codex",
    runnable: true,
    models: registered("codex"),
    reasoningLevels: ["default", "low", "medium", "high", "xhigh"],
    modelReasoningLevels: {
      default: ["default", "low", "medium", "high", "xhigh"],
      o3: ["low", "medium", "high"],
      "o4-mini": ["low", "medium", "high"],
    },
    defaultModel: "default",
    defaultReasoning: "default",
    modelDefaultReasoning: {
      o3: "medium",
      "o4-mini": "medium",
    },
  },
  {
    id: "agy",
    label: "Antigravity CLI (AGY)",
    cliCommand: "agy",
    runnable: true,
    // Antigravity model ids carry their own effort.
    models: registered("agy"),
    reasoningLevels: ["default"],
    defaultModel: "default",
    defaultReasoning: "default",
  },

  {
    id: "opencode",
    label: "OpenCode",
    cliCommand: "opencode",
    runnable: false,
    models: ["default", "claude-sonnet-4-5", "gpt-5.4", "deepseek-r1"],
    reasoningLevels: ["default", "low", "medium", "high"],
    modelReasoningLevels: {
      default: ["default"],
      "claude-sonnet-4-5": ["low", "medium", "high", "max"],
      "gpt-5.4": ["low", "medium", "high", "xhigh"],
      "deepseek-r1": ["low", "medium", "high"],
    },
    defaultModel: "default",
    defaultReasoning: "default",
    modelDefaultReasoning: {
      "claude-sonnet-4-5": "medium",
      "gpt-5.4": "medium",
      "deepseek-r1": "medium",
    },
  },
  {
    id: "grok",
    label: "Grok CLI",
    cliCommand: "grok",
    runnable: true,
    models: registered("grok"),
    reasoningLevels: ["default"],
    defaultModel: "default",
    defaultReasoning: "default",
  },

  {
    id: "cursor",
    label: "Cursor Agent",
    cliCommand: "cursor-agent",
    runnable: false,
    models: ["auto", "claude-sonnet-4-5", "gpt-5.4"],
    reasoningLevels: ["default", "low", "medium", "high"],
    modelReasoningLevels: {
      auto: ["default"],
      "claude-sonnet-4-5": ["low", "medium", "high", "max"],
      "gpt-5.4": ["low", "medium", "high", "xhigh"],
    },
    defaultModel: "auto",
    defaultReasoning: "default",
    modelDefaultReasoning: {
      "claude-sonnet-4-5": "medium",
      "gpt-5.4": "medium",
    },
  },
  {
    id: "copilot",
    label: "GitHub Copilot CLI",
    cliCommand: "copilot",
    runnable: false,
    models: ["claude-sonnet-4-5", "gpt-5.4", "gemini-2.5-pro"],
    reasoningLevels: ["low", "medium", "high"],
    modelReasoningLevels: {
      "claude-sonnet-4-5": ["low", "medium", "high"],
      "gpt-5.4": ["low", "medium", "high"],
      "gemini-2.5-pro": ["low", "medium", "high"],
    },
    defaultModel: "claude-sonnet-4-5",
    defaultReasoning: "medium",
  },
  {
    id: "aider",
    label: "Aider",
    cliCommand: "aider",
    runnable: false,
    models: ["default", "claude-sonnet-4-5", "deepseek-chat", "o3"],
    reasoningLevels: ["default", "low", "medium", "high"],
    modelReasoningLevels: {
      default: ["default"],
      "claude-sonnet-4-5": ["off", "low", "medium", "high", "max"],
      "deepseek-chat": ["off"],
      o3: ["low", "medium", "high"],
    },
    defaultModel: "default",
    defaultReasoning: "default",
    modelDefaultReasoning: {
      "claude-sonnet-4-5": "medium",
      "deepseek-chat": "off",
      o3: "medium",
    },
  },
  {
    id: "cline",
    label: "Cline CLI",
    cliCommand: "cline",
    runnable: false,
    models: ["default", "claude-sonnet-4-5", "deepseek-r1"],
    reasoningLevels: ["default", "low", "medium", "high"],
    modelReasoningLevels: {
      default: ["default"],
      "claude-sonnet-4-5": ["off", "low", "medium", "high", "max"],
      "deepseek-r1": ["low", "medium", "high"],
    },
    defaultModel: "default",
    defaultReasoning: "default",
    modelDefaultReasoning: {
      "claude-sonnet-4-5": "medium",
      "deepseek-r1": "medium",
    },
  },
  {
    id: "ollama",
    label: "Ollama Local",
    cliCommand: "ollama",
    runnable: false,
    models: ["qwen2.5-coder:32b", "deepseek-r1:32b", "llama3.3:70b"],
    reasoningLevels: ["off", "low", "medium", "high"],
    modelReasoningLevels: {
      "qwen2.5-coder:32b": ["off", "low", "medium", "high"],
      "deepseek-r1:32b": ["low", "medium", "high"],
      "llama3.3:70b": ["off"],
    },
    defaultModel: "qwen2.5-coder:32b",
    defaultReasoning: "off",
    modelDefaultReasoning: {
      "deepseek-r1:32b": "medium",
      "llama3.3:70b": "off",
    },
  },
];

export interface AgentRuntimeSelection {
  ecosystem: CliEcosystemId;
  model: string;
  reasoning: ReasoningLevel;
}

const SAFE_MODEL_RE = /^[a-zA-Z0-9._:/@-]{1,100}$/;

/** Checks whether a model slug/alias is syntactically safe to pass to a CLI. */
export function isValidModelName(model: string): boolean {
  return SAFE_MODEL_RE.test(model);
}

/**
 * Merges live CLI-discovered models from the daemon probe with the ecosystem's fallback list,
 * keeping "default" first when present and deduplicating while preserving order.
 */
export function modelsForEcosystem(
  ecosystemId: CliEcosystemId,
  liveModels?: readonly string[],
): string[] {
  const eco = ecosystemById(ecosystemId);
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (m: string) => {
    const trimmed = m.trim();
    if (!isValidModelName(trimmed) || seen.has(trimmed)) return;
    seen.add(trimmed);
    out.push(trimmed);
  };
  if (eco.defaultModel === "default" || liveModels?.includes("default")) {
    add("default");
  }
  if (liveModels && liveModels.length > 0) {
    for (const m of liveModels) add(m);
  } else {
    for (const m of eco.models) add(m);
  }
  return out.length > 0 ? out : [eco.defaultModel];
}

export function formatModelLabel(model: string): string {
  return model === "default" ? "CLI default (latest)" : model;
}

export function ecosystemById(id: CliEcosystemId): CliEcosystem {
  return CLI_ECOSYSTEMS.find((c) => c.id === id) ?? CLI_ECOSYSTEMS[0]!;
}

/** Match the project board's lane choice while preserving custom settings for the same CLI. */
export function laneRuntimeSelection(base: AgentRuntimeSelection, laneEcosystem?: string): AgentRuntimeSelection {
  const override = CLI_ECOSYSTEMS.find((entry) => entry.id === laneEcosystem && entry.runnable);
  if (!override || override.id === base.ecosystem) return base;
  return { ecosystem: override.id, model: override.defaultModel, reasoning: override.defaultReasoning };
}

/** Valid reasoning levels for a given CLI ecosystem and model pair. */
export function reasoningLevelsFor(
  ecosystemId: CliEcosystemId,
  model: string,
): readonly ReasoningLevel[] {
  const eco = ecosystemById(ecosystemId);
  return eco.modelReasoningLevels?.[model] ?? eco.reasoningLevels;
}

/** Keep preferred reasoning if supported by (ecosystem, model), otherwise pick the pair's default. */
export function resolveReasoningForModel(
  ecosystemId: CliEcosystemId,
  model: string,
  preferred?: ReasoningLevel,
): ReasoningLevel {
  const levels = reasoningLevelsFor(ecosystemId, model);
  if (preferred && levels.includes(preferred)) {
    return preferred;
  }
  const eco = ecosystemById(ecosystemId);
  const modelDefault = eco.modelDefaultReasoning?.[model];
  if (modelDefault && levels.includes(modelDefault)) {
    return modelDefault;
  }
  if (levels.includes(eco.defaultReasoning)) {
    return eco.defaultReasoning;
  }
  return levels[0] ?? "medium";
}

export function defaultAuthorSelection(): AgentRuntimeSelection {
  const claude = ecosystemById("claude");
  return {
    ecosystem: claude.id,
    model: claude.defaultModel,
    reasoning: claude.defaultReasoning,
  };
}

export function defaultCheckerSelection(): AgentRuntimeSelection {
  const codex = ecosystemById("codex");
  return {
    ecosystem: codex.id,
    model: codex.defaultModel,
    reasoning: codex.defaultReasoning,
  };
}

/** Preliminary UI check: distinct ecosystems selected (baselines and overrides are enforced at run time). */
export function isIndependentCustody(author: AgentRuntimeSelection, checker: AgentRuntimeSelection): boolean {
  return author.ecosystem !== checker.ecosystem;
}
