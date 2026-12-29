import { existsSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { ollama } from "./local.js";
import { localServer, openAiLocal } from "./openai-local.js";
import type { ChatOptions } from "./routes.js";

/**
 * Chat is on unless it is switched off. Choices live in chat.json in Control Rod's data folder, so they
 * hold however Control Rod is started; a CONTROLROD_CHAT* variable wins over the file:
 *
 *   { "model": "qwen3:8b", "challenger": "gemma3:12b", "server": "http://127.0.0.1:8000", "enabled": true }
 */
export function chatSettings(home: string, env: NodeJS.ProcessEnv): ChatOptions | undefined {
  const file = join(home, "chat.json");
  let saved: Record<string, unknown> = {};
  if (existsSync(file)) {
    try {
      const value: unknown = JSON.parse(readFileSync(file, "utf8"));
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("not an object");
      saved = value as Record<string, unknown>;
    } catch (error) {
      // A typing mistake here must not keep Control Rod from starting.
      console.error(`Chat ignored ${file}: ${(error as Error).message}`);
    }
  }
  const off = env.CONTROLROD_CHAT?.trim().toLowerCase();
  if (off ? ["0", "off", "false", "no"].includes(off) : saved.enabled === false) return undefined;
  const pick = (name: string, key: string) => (env[name] ?? (typeof saved[key] === "string" ? (saved[key] as string) : "")).trim();
  let server = pick("CONTROLROD_CHAT_LOCAL_URL", "server");
  if (server) {
    try {
      localServer(server);
    } catch (error) {
      console.error(`Chat ignored its model server: ${(error as Error).message}`);
      server = "";
    }
  }
  return {
    model: pick("CONTROLROD_CHAT_MODEL", "model"),
    challenger: pick("CONTROLROD_CHAT_CHALLENGER", "challenger"),
    provider: server ? openAiLocal(server) : ollama,
    detect: () => firstModel(server),
  };
}

/** The first model the server lists (Ollama lists the newest first), or "" when there is none. */
export async function firstModel(server: string, ollamaPort = 11434): Promise<string> {
  const at = server ? localServer(server) : { port: ollamaPort, path: "" };
  const body = await new Promise<string>((resolve, reject) => {
    const req = request(
      { hostname: "127.0.0.1", port: at.port, path: at.path + (server ? "/v1/models" : "/api/tags"), agent: false, timeout: 1500 },
      (response) => {
        let text = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => {
          text += chunk;
          if (text.length > 1_048_576) req.destroy(new Error("oversized list"));
        });
        response.on("end", () => resolve(response.statusCode === 200 ? text : "{}"));
        response.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.end();
  });
  const list = JSON.parse(body) as { data?: { id?: unknown }[]; models?: { name?: unknown; remote_host?: unknown }[] };
  const names = server
    ? list.data?.map((m) => m.id)
    : list.models?.filter((m) => !m.remote_host && !/cloud|embed/i.test(String(m.name))).map((m) => m.name);
  return names?.find((n): n is string => typeof n === "string" && !/embed/i.test(n)) ?? "";
}
