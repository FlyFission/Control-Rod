/** What every reader produces and how readers plug in. See docs/daemon.md, "Adding an agent CLI to the Run view". */

export type EntryKind =
  | "text" // what the agent said
  | "thinking" // its reasoning, where the CLI reports it
  | "tool_call" // a tool call with its whole input
  | "tool_result" // that tool's output, with ok or failed
  | "file_change" // files the agent changed
  | "user" // text sent to the agent (the prompt, or a note back to it)
  | "usage" // token counts and the run's closing report, shown muted
  | "notice" // a start or a step marker, shown muted
  | "error"
  | "unknown" // valid JSON of a kind this does not read; one muted line, the JSON behind a button
  | "raw"; // a line that is not a recognised event, shown exactly as logged

export interface TranscriptEntry {
  /** Stable across polls even when the server drops the oldest lines: a hash of the line, its repeat number, and which entry of it. */
  key: string;
  /** Zero-based index of the log line this came from. */
  line: number;
  kind: EntryKind;
  /** The body, in full. */
  text: string;
  /** A short heading: the tool and its target. */
  title?: string | undefined;
  /** Links a tool result to its call. */
  callId?: string | undefined;
  /** For a tool result: true succeeded, false failed, undefined not reported. */
  ok?: boolean | undefined;
  /** For a tool call with an id: whether a result with that id is in the log. */
  answered?: boolean | undefined;
  /** For a tool result with an id: its call is not in the log (the log was trimmed). */
  orphan?: boolean | undefined;
  /** The tool's name, on a call and on the result that answers it. */
  tool?: string | undefined;
  /** The body is a diff: lines starting "+ " or "- " (an edit) or "+", "-", "@@" (a patch). Only set by the model, from the tool, never guessed from the text. */
  diff?: boolean | undefined;
  /** A short fact beside the result, such as "exit code 2". */
  detail?: string | undefined;
  /** The server cuts a log line at a size limit (SERVER_LINE_LIMIT); a cut line is cut mid-JSON. */
  clipped?: boolean | undefined;
  /** For a clipped entry: the size the line was cut at, in words ("256 KB"). Set by the model, not the readers. */
  cutAt?: string | undefined;
  /** The generic reader worked this entry out from field names it recognised; the view says so and offers `raw`. */
  guessed?: boolean | undefined;
  /** The log line as formatted JSON (or, for a cut line, as far as it goes), kept so the view can show it behind a button. Set on a guessed entry and on the muted lines a reader summarises. */
  raw?: string | undefined;
  /** The title with the whole path, when the title shows it relative to the run's folder. */
  fullTitle?: string | undefined;
  /** The shell wrapper a command was unwrapped from, such as "/bin/zsh -lc"; `original` is the whole string as logged. */
  via?: string | undefined;
  original?: string | undefined;
  /** A muted line that belongs in the next entry of this kind if one follows (a thinking estimate before its thinking); kept as it is when none does. */
  foldsInto?: EntryKind | undefined;
}

export type Rec = Record<string, unknown>;
export type Draft = Omit<TranscriptEntry, "key" | "line">;

/** Per-run memory a reader may keep between lines (Antigravity streams one step as many deltas). */
export interface ReaderState {
  deltas: Map<number, Draft>;
  fresh?: { index: number; draft: Draft } | undefined;
  /** Entries a later line of the same item updates in place, by the CLI's item id (Codex's started and completed). */
  items: Map<string, Draft>;
  freshItem?: { id: string; draft: Draft } | undefined;
  /** The run's working folder, once a line says what it is (Claude's init `cwd`). */
  cwd?: string | undefined;
}

export interface RunReader {
  /** The runtime id this reader is for: what `runtimeName(provider)` gives, and the suffix of daemon/internal/runner/adapter_<id>.go. */
  runtime: string;
  /** Read one parsed log line. An array is the entries (an empty one means "mine, nothing to show"); "merged" means it grew an earlier entry; null means "not my shape", and the next reader tries. */
  read(ev: Rec, state: ReaderState): Draft[] | "merged" | null;
  /** Optional: read what is plainly there in a JSON line the server cut at its limit. Null when this reader cannot tell. */
  salvage?(line: string, state: ReaderState): Draft[] | null;
}
