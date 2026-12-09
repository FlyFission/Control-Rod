/**
 * A recorded Claude Code run as the daemon normalises it, built from what the owner saw in the card
 * terminal: a usage event after almost every assistant block (often the same one twice), tool ticks
 * that repeat, refused commands with odd labels, and the agent's own sentences between them.
 * Plain data with no imports, so unit tests and the browser spec share it.
 */
export interface FixtureEvent {
  seq: number;
  event: Record<string, unknown>;
}

export interface FixtureOptions {
  /** Where the clock starts, as epoch milliseconds. */
  start?: number;
  /** Repeat the whole working section this many times (a few hundred events). */
  rounds?: number;
  /** Add the closing events: the run's own cumulative usage and the exit. */
  finished?: boolean;
}

export function sampleRun(opts: FixtureOptions = {}): FixtureEvent[] {
  const start = opts.start ?? Date.parse("2026-12-08T14:00:00Z");
  const out: FixtureEvent[] = [];
  let seq = 0;
  let call = 0;
  let clock = start;
  let cached = 94_000;
  const push = (event: Record<string, unknown>, gapSec = 3) => {
    clock += gapSec * 1000;
    out.push({ seq: ++seq, event: { at: new Date(clock).toISOString(), ...event } });
  };
  const usage = (output: number, twice = false) => {
    cached += 211;
    for (let i = 0; i < (twice ? 2 : 1); i++) push({ kind: "usage", input_tokens: 2, output_tokens: output, cached_tokens: cached }, 0);
  };
  const say = (text: string) => {
    usage(6);
    push({ kind: "message", text });
  };
  const tool = (name: string, summary: string, ok = true, error?: string) => {
    const id = `toolu_${++call}`;
    usage(8, call % 3 === 0);
    push({ kind: "tool_start", tool: name, summary, call_id: id });
    push({ kind: "tool_end", tool: name, call_id: id, ok, ...(error ? { text: error } : {}) });
  };
  const refused = (summary: string) => {
    tool("Bash", summary, false);
    push({ kind: "permission_request", tool: "Bash", summary }, 0);
  };
  const rounds = opts.rounds ?? 1;
  tool("Glob", "Search files");
  tool("Read", "Read: adapter_test.go");
  say("Writing a reproducer against the unmodified code first, to record the pre-fix failures for the evidence report.");
  tool("Grep", "Search files");
  tool("Bash", "Run: mkdir");
  refused("Run: cat");
  refused("Run: .");
  refused("Run: null");
  refused("Run: GOTELEMETRYoff");
  say("Shell env-var prefixes are blocked by the permission checker, so I am adding a small Node wrapper under `out/work/` that sets the sandbox-safe Go and Git environment and runs the command.");
  tool("Edit", "Edit: run.mjs");
  tool("Bash", "Run: node");
  say("Clean tree. Now the pre-fix reproducer test.");
  tool("Edit", "Edit: zz_opencode_repro_test.go");
  tool("Edit", "Edit: zz_opencode_repro_test.go");
  tool("Bash", "Run: node", false, "exit status 1: --- FAIL: TestReproducer (0.00s) adapter_test.go:41: want 3 events, got 2");
  tool("Bash", "Run: node", false, "exit status 1");
  for (let r = 0; r < rounds; r++) {
    tool("Grep", "Search files");
    tool("Bash", "Run: go");
    for (let i = 0; i < 4; i++) tool("Glob", "Search files");
    say(r === 0 ? "Two of the five cases now fail as expected. Moving on to the fix in the adapter." : `Pass ${r + 1}: checking the adapter again after the last change.`);
    tool("Read", `Read: adapter_${r}.go`);
    tool("Edit", `Edit: adapter_${r}.go`);
    for (let i = 0; i < 8; i++) tool("Bash", "Run: node");
    tool("Bash", "Run: mod", false, "go: updates to go.mod needed");
    refused("Run: null");
  }
  say("Web: 1604 of 1604 tests pass. Now desktop, scripts and API tests.");
  tool("Bash", "Run: node");
  if (opts.finished) {
    push({ kind: "usage", input_tokens: 412, output_tokens: 61_300, cached_tokens: 1_140_000, cumulative: true }, 1);
    push({ kind: "exit", text: "exited" }, 1);
  } else {
    push({ kind: "tool_start", tool: "Bash", summary: "Run: node", call_id: `toolu_${++call}` });
  }
  return out;
}
