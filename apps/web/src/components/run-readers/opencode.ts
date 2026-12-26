/**
 * opencode (daemon/internal/runner/adapter_opencode.go). It has no Normalize of its own: the daemon
 * reads its output with the shared normaliser, which understands Claude's and Codex's JSON. This
 * reader does the same, so a line either of those can read is read; anything else is left to the
 * generic reader until opencode's own shape is pinned down.
 */
import { claudeReader } from "./claude.js";
import { codexReader } from "./codex.js";
import type { RunReader } from "./types.js";

export const opencodeReader: RunReader = {
  runtime: "opencode",
  read: (ev, state) => claudeReader.read(ev, state) ?? codexReader.read(ev, state),
  salvage: (line, state) => claudeReader.salvage?.(line, state) ?? codexReader.salvage?.(line, state) ?? null,
};
