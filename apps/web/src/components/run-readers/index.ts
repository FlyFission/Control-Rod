/**
 * Which reader reads which agent CLI's log. One reader per runtime id (`runtimeName(provider)`), one
 * file per reader. Adding a CLI is: write its reader, add it to READERS (or, if it has no log shape of
 * its own, to GENERIC_RUNTIMES with a reason). run-readers.test.ts fails until every
 * daemon/internal/runner/adapter_<id>.go has one or the other.
 */
import { agyReader } from "./agy.js";
import { claudeReader } from "./claude.js";
import { codexReader } from "./codex.js";
import { genericReader } from "./generic.js";
import { grokReader } from "./grok.js";
import { ompReader } from "./omp.js";
import { opencodeReader } from "./opencode.js";
import type { RunReader } from "./types.js";

export const READERS: Readonly<Record<string, RunReader>> = {
  claude: claudeReader,
  codex: codexReader,
  agy: agyReader,
  grok: grokReader,
  omp: ompReader,
  opencode: opencodeReader,
};

/** Runtimes that deliberately use the generic reader, and why. */
export const GENERIC_RUNTIMES: Readonly<Record<string, string>> = {
  fake: "A test double; its log lines are Claude-shaped or plain text, and the sniffed readers cover both.",
  practice: "The practice runner writes plain text status lines, not a CLI's event JSON.",
};

/** Readers tried, in this order, when the runtime has none of its own or does not recognise a line. opencode delegates to claude and codex, so it is not here. */
const SNIFF: readonly RunReader[] = [claudeReader, codexReader, agyReader, grokReader, ompReader];

/** The readers to try for one line, most likely first; the generic reader comes last and always answers. */
export function readersFor(runtime: string | undefined): RunReader[] {
  const own = runtime ? READERS[runtime] : undefined;
  return [...(own ? [own] : []), ...SNIFF.filter((r) => r !== own), genericReader];
}

export { genericReader };
export type { RunReader } from "./types.js";
