import { createInterface } from "node:readline/promises";
import { stackSecret } from "../stack-secrets.js";
import { Writable } from "node:stream";
import type { ChatOptions } from "./routes.js";
import type { Provider } from "./local.js";
import { checkClaude, claudePlan } from "./claude-plan.js";
import { chatGPTPlan, planModels } from "./chatgpt-plan.js";
import { goPlan, isGoModel } from "./go-plan.js";

function refuse(): never {
  throw new Error("Check the selected Chat providers and local owner.");
}
export function selections(list: string, owner: string | undefined) {
  const providers = list.split(",");
  if (
    !owner?.trim() ||
    owner !== owner.trim() ||
    providers.length > 3 ||
    new Set(providers.map((id) => id.split("/")[0])).size !== providers.length ||
    providers.some((id) => id !== "codex" && id !== "claude" && !isGoModel(id))
  )
    refuse();
  return { providers, owner };
}

// Do not read credentials from app requests, CLI token stores or ambient API keys.
// Only an interactive loopback development host can register these transports.
async function question(label: string, secret = false) {
  process.stderr.write(label);
  const input = createInterface({
    input: process.stdin,
    terminal: true,
    historySize: 0,
    output: secret
      ? new Writable({
          write(_chunk, _encoding, callback) {
            callback();
          },
        })
      : process.stderr,
  });
  try {
    return (await input.question("")).trim();
  } finally {
    input.close();
    if (secret) process.stderr.write("\n");
  }
}

export function isEmbeddedProfile() {
  return (
    process.env.CONTROLROD_EXTERNAL_DATABASE !== "1" &&
    ["CONTROLROD_DATABASE_URL", "CONTROLROD_DB_WRITER_URL", "CONTROLROD_DB_READER_URL"].every(
      (name) => !stackSecret(name),
    )
  );
}

export async function subscriptionChat(home: string): Promise<ChatOptions | undefined> {
  const env = process.env;
  if (env.CONTROLROD_CHAT !== "1" || env.CONTROLROD_CHAT_PROVIDERS === undefined) return;
  if (
    !process.stdin.isTTY ||
    !process.stderr.isTTY ||
    !isEmbeddedProfile() ||
    env.CONTROLROD_ORIGIN !== undefined ||
    env.CONTROLROD_CHAT_MODEL !== undefined ||
    env.CONTROLROD_CHAT_CHALLENGER !== undefined
  )
    refuse();
  const { providers, owner } = selections(env.CONTROLROD_CHAT_PROVIDERS, env.CONTROLROD_CHAT_OWNER);
  const registry = new Map<string, Provider>();
  if (providers.includes("claude")) {
    checkClaude(home);
    registry.set("claude", claudePlan(home));
  }
  const go = providers.find(isGoModel);
  if (go) {
    const key = await question(
      "OpenCode Go key for your own coding work (hidden, held in memory). Disable Use balance first > ",
      true,
    );
    if (!key || key.length > 4096 || /[^!-~]/.test(key)) refuse();
    registry.set(go, goPlan(key));
  }
  if (providers.includes("codex")) {
    const { signInWithChatGPT } = await import("./chatgpt-login.js");
    const grant = await signInWithChatGPT(home);
    const models = await planModels(grant);
    if (!models.length) refuse();
    models.forEach((m, i) => process.stderr.write(String(i + 1) + ". " + m.display_name + " (" + m.slug + ")\n"));
    const choice = models[Number(await question("Choose the ChatGPT plan model by number > ")) - 1];
    if (!choice) refuse();
    registry.set("codex", chatGPTPlan(grant, choice.slug));
  }
  return {
    model: providers[0]!,
    ...(providers[1] ? { challenger: providers[1] } : {}),
    providers,
    owner,
    provider(id, messages, signal, threadId) {
      const selected = registry.get(id);
      if (!selected) refuse();
      return selected(id, messages, signal, threadId);
    },
  };
}
