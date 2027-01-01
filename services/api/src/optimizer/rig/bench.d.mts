import type { Client } from "./endpoint.mjs";

export type Sample = {
  ok: boolean;
  error: string | null;
  ttftMs: number | null;
  promptTokens: number | null;
  decodeTps: number | null;
};
export function benchmark(options: {
  post: Client["post"]; model: string; context: number; parallel: number;
  timeoutMs: number; repeats: number; signal?: AbortSignal;
}): Promise<{ failed: number; samples: Sample[] }>;
export function askText(post: Client["post"], model: string, text: string, signal: AbortSignal): Promise<string>;
