// The card terminal: a live shell in a card's own folder, shown in the card's drawer.
//
// The shell runs on a pseudo-terminal in the daemon binary (`controlrod pty`, daemon/internal/terminal),
// which this module starts and talks to over pipes. It is the person's own login shell, opened by them
// from a signed-in browser session; it is not an agent run, and no agent can open one (the routes take
// neither the daemon's token nor the command line's).
//
// What it keeps, after the onixlabs-studio terminal manager and VS Code's persistent terminals (both
// MIT; ideas only, no code copied):
// - the screen itself: every byte the shell prints is also read into a screen model kept here
//   (@xterm/headless, the same terminal the browser draws with). A view that opens or reopens gets a
//   snapshot of that screen at its size: full-screen programs (an agent's TUI, vim, less), their
//   colours, the cursor and the terminal's modes come back exactly, however long the session ran;
// - backpressure: when a view cannot keep up, reading from the shell pauses until it drains, so a
//   runaway command cannot grow memory without end;
// - one terminal per card and person, reused while it runs;
// - ending: closing a terminal ends everything its shell started (the helper kills the whole session).
import { execFile, spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { randomBytes } from "node:crypto";
import { accessSync, constants as fsConstants, existsSync, lstatSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";
import type { Db } from "./db/index.js";
import { checkInstructionPaths } from "./instruction-firewall.js";
import { requireOwnPackage } from "./person-verification.js";
import { Refusal } from "./refusal.js";
import { resolveWithoutSymlinks } from "./repo-paths.js";
import type { Terminal as Screen } from "@xterm/headless";
import type { SerializeAddon as Serializer } from "@xterm/addon-serialize";

// These packages ship as bundles that Node's ESM loader cannot read names from, so they are required.
const require = createRequire(import.meta.url);
const { Terminal: ScreenModel } = require("@xterm/headless") as typeof import("@xterm/headless");
const { SerializeAddon } = require("@xterm/addon-serialize") as typeof import("@xterm/addon-serialize");
const { Unicode11Addon } = require("@xterm/addon-unicode11") as typeof import("@xterm/addon-unicode11");

/** Lines kept above the screen for replay, per terminal (the browser keeps the same number). */
export const SCROLLBACK_LINES = 10000;
/** Terminals open at once, across every card. */
export const TERMINAL_MAX = 12;
/** Bytes queued for one view before reading from the shell pauses. */
const HIGH_WATER = 256 * 1024;
/** The largest single input message (a paste). */
export const INPUT_MAX = 256 * 1024;
/** Bytes of input waiting for the helper before more is refused. */
const INPUT_QUEUE_MAX = 4 * 1024 * 1024;
/** How long an ended terminal's helper has to finish before it is killed (its own grace is 2 s). */
const KILL_AFTER_MS = 5000;
/** How long after the helper exits its output may take to finish before the terminal is marked ended anyway. */
const CLOSE_AFTER_EXIT_MS = 1000;

export interface TerminalView {
  id: string;
  package_id: string;
  folder: string;
  running: boolean;
  exit_code: number | null;
  /** The terminal's size now: a view that could not measure itself starts at this size. */
  cols: number;
  rows: number;
  /** When the shell started (ISO time). */
  started_at: string;
  /** A card's terminal, or a repository's shell (no card; opened from the Terminals page). */
  kind: "card" | "repo";
}

/** The key a repository's shell is kept under, in place of a card's id. */
export const repoKey = (path: string): string => `repo:${path}`;

/**
 * The folder a repository shell may open in: a repository directly inside one of the person's Repo
 * folders (Setup), as `listed` gives them, reached without a link. Anything else is refused.
 */
export function repoShellFolder(listed: readonly string[], typed: unknown): string {
  const path = typeof typed === "string" ? typed : "";
  if (!path || !listed.includes(path)) {
    throw new Refusal(404, "not-a-listed-repo", "That folder is not a repository in your Repo folders, so a shell will not open there.");
  }
  let real: string;
  try {
    real = resolveWithoutSymlinks(path);
  } catch {
    throw new Refusal(409, "repo-folder-gone", "That repository's folder is no longer there.");
  }
  if (real !== path || !existsSync(path) || !statSync(path).isDirectory()) {
    throw new Refusal(409, "repo-folder-moved", "That repository's folder now leads somewhere else through a link, so a shell will not open there.");
  }
  return path;
}

/** Where a terminal's output goes: one open view (its WebSocket; terminal-socket.ts). */
export interface TerminalSink {
  /** Sends output; false when the view's buffer is full and it will call onDrain when it empties. */
  output(chunk: Buffer): boolean;
  /** The shell ended. */
  exit(code: number | null): void;
  /** Control Rod is stopping (a restart, an update) and is about to end the shell. */
  stopping?(): void;
  /** A short line for the person, such as where the typing went. */
  note?(text: string): void;
  /** Calls back once the view's buffer has drained. */
  onceDrain(cb: () => void): void;
}

export type SpawnFn = (command: string, args: string[], options: SpawnOptions) => ChildProcess;

interface Session {
  id: string;
  owner: string;
  packageId: string;
  folder: string;
  child: ChildProcess;
  /** The terminal's screen as the shell left it, for views that open later. */
  screen: Screen;
  serializer: Serializer;
  sinks: Set<TerminalSink>;
  /** Views waiting for their snapshot: what the shell prints meanwhile is held for them, in order. */
  starting: Map<TerminalSink, Buffer[]>;
  /** Set once the terminal is dropped and its screen freed; its last output is then only drained. */
  gone: boolean;
  blocked: Set<TerminalSink>;
  running: boolean;
  exitCode: number | null;
  startedAt: Date;
  /** Set once the terminal was asked to end: kills the helper if it has not finished in time. */
  killTimer?: NodeJS.Timeout;
  /**
   * The view that types here, and so sets the size: the last one that typed. With the app and the
   * terminal room both open, one types at a time and the other is told where the typing went.
   */
  driver?: { sink: TerminalSink; who: TerminalViewer };
  /** The size each view asked for, applied when it takes the typing. */
  asked: Map<TerminalSink, { cols: number; rows: number }>;
}

/** Where a view is: the app's page, or the terminal room (`controlrod`). */
export type TerminalViewer = "app" | "room";
const viewerWords: Record<TerminalViewer, string> = { app: "the app", room: "the terminal room" };

/** Environment names Control Rod uses for itself, kept out of the person's shell. */
const PRIVATE_ENV = /^(CONTROLROD_|PG[A-Z]*$|DATABASE_URL$|npm_|PNPM_|INIT_CWD$)/;

/** The person's environment for the shell: the server's, without Control Rod's own settings. */
export function shellEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && !PRIVATE_ENV.test(k)) out[k] = v;
  return out;
}

/**
 * The environment name the pty helper reads to learn where to keep the card prompt's shim files
 * (daemon/internal/terminal PromptDirEnv). It is added after shellEnv, which would drop it, and the
 * helper removes it before the shell starts, so it never reaches the person's shell.
 */
export const PROMPT_DIR_ENV = "CONTROLROD_PTY_CARD_PROMPT_DIR";

/**
 * Whether the server offers the card prompt: on unless CONTROLROD_TERMINAL_PROMPT is off (also "0", "false",
 * "no", "disabled"; any case). An unreadable value means on: the setting only ever turns the prompt off.
 */
export function cardPromptEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return !/^(off|0|false|no|disabled?)$/i.test((env.CONTROLROD_TERMINAL_PROMPT ?? "").trim());
}

/** Where the card prompt's shim files live: Control Rod's own data folder, never the person's dotfiles. */
export function cardPromptDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.CONTROLROD_HOME || join(homedir(), ".controlrod"), "terminal-shell");
}

/** Finds the daemon binary: CONTROLROD_DAEMON_BIN, or `controlrod` on PATH (the launcher puts the daemon's folder first). */
export function daemonBinary(env: NodeJS.ProcessEnv = process.env): string | null {
  const set = env.CONTROLROD_DAEMON_BIN;
  if (set && isAbsolute(set) && isProgram(set)) return set;
  const name = process.platform === "win32" ? "controlrod.exe" : "controlrod";
  // Only absolute PATH entries count, so a relative entry (such as ".") never picks a program out of
  // whatever folder the server happens to run in.
  for (const dir of (env.PATH ?? "").split(delimiter)) {
    if (!dir || !isAbsolute(dir)) continue;
    const p = join(dir, name);
    if (isProgram(p)) return p;
  }
  return null;
}

/** A regular file this process may run. */
function isProgram(p: string): boolean {
  try {
    if (!statSync(p).isFile()) return false;
    accessSync(p, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Parses a terminal size, or refuses it. */
export function terminalSize(cols: unknown, rows: unknown, fallback?: { cols: number; rows: number }): { cols: number; rows: number } {
  if (cols === undefined && rows === undefined && fallback) return fallback;
  const ok = (n: unknown, max: number): n is number => typeof n === "number" && Number.isInteger(n) && n >= 2 && n <= max;
  if (!ok(cols, 1000) || !ok(rows, 500)) throw new Refusal(400, "invalid", "The terminal size must be whole columns (2 to 1000) and rows (2 to 500).");
  return { cols, rows };
}

/**
 * The card's own folder: the worktree bound to its capture, when it still exists. Cards that were not
 * made on a repository have none.
 */
export async function cardFolder(db: Db, orgId: string, packageId: string): Promise<string> {
  await requireOwnPackage(db, orgId, packageId);
  const r = await db.query<{ path: string | null }>(
    `select c.body->'checkout'->>'path' as path
       from packages p join captures c on c.id = p.capture_id
      where p.id = $1 order by p.revision desc limit 1`,
    [packageId],
  );
  const path = r.rows[0]?.path;
  if (!path) throw new Refusal(409, "no-card-folder", "This card has no folder of its own, so there is nowhere to open a terminal. Cards made on a repository get one.");
  const gone = () => new Refusal(409, "card-folder-gone", "This card's folder is no longer there. It may have been removed after the work was accepted.");
  let real: string;
  try {
    real = resolveWithoutSymlinks(path);
  } catch {
    throw gone();
  }
  if (!existsSync(path) || !statSync(path).isDirectory()) throw gone();
  // The folder is there, but reached through a link: the terminal would open somewhere else.
  if (real !== path) throw new Refusal(409, "card-folder-moved", "This card's folder now leads somewhere else through a link, so the terminal will not open there.");
  return path;
}

/**
 * The Git folder a card folder's `.git` entry leads to now: the folder named by a `gitdir:` file, or the
 * `.git` folder itself. Null for anything else (missing, a link, an unreadable or odd file).
 */
export function worktreeGitDir(folder: string): string | null {
  const entry = join(folder, ".git");
  try {
    const st = lstatSync(entry);
    if (st.isDirectory()) return entry;
    if (!st.isFile() || st.size > 4096) return null;
    const m = /^gitdir: ([^\r\n]+)\r?\n?$/.exec(readFileSync(entry, "utf8"));
    return m?.[1] ? resolve(folder, m[1]) : null;
  } catch {
    return null;
  }
}

/**
 * Whether the card folder's `.git` entry still leads to the Git folder bound at capture. An agent that
 * can write its folder could point `.git` at a Git folder of its own, whose config names commands
 * (a clean filter, say) that git runs for anyone who runs `git status` there, outside the agent's sandbox.
 */
export function gitLinkIntact(folder: string, boundGitDir: string): boolean {
  const now = worktreeGitDir(folder);
  if (!now) return false;
  // Links are refused only below the repository's Git folder (two levels above a worktree's Git
  // folder, which the agent cannot write). Above it a link is the system's or the person's own:
  // macOS keeps temporary folders under /var -> /private/var, and a repos folder may be a link.
  const ceiling = dirname(dirname(resolve(boundGitDir)));
  try {
    return resolveWithoutSymlinks(now, ceiling) === resolveWithoutSymlinks(boundGitDir, ceiling);
  } catch {
    return false;
  }
}

/** The Git folder bound to the card's capture, or null when the capture names none. */
export async function boundGitDir(db: Db, packageId: string): Promise<string | null> {
  const r = await db.query<{ git_dir: string | null }>(
    `select c.body->'checkout'->>'git_dir' as git_dir
       from packages p join captures c on c.id = p.capture_id
      where p.id = $1 order by p.revision desc limit 1`,
    [packageId],
  );
  return r.rows[0]?.git_dir ?? null;
}

/** Refuses a card folder whose `.git` entry no longer leads to the Git folder bound at capture. */
export async function requireGitLink(db: Db, packageId: string, folder: string): Promise<void> {
  const gitDir = await boundGitDir(db, packageId);
  if (gitDir && !gitLinkIntact(folder, gitDir)) {
    throw new Refusal(409, "card-git-changed", "This card's folder no longer leads to its own Git history (its .git entry was changed), so the terminal will not open there.");
  }
}

/**
 * The environment for git run by Control Rod in a card folder: the person's own, with git's
 * GIT_DIR-style settings dropped, no system config, no optional locks and no password prompt.
 */
export function cardGitEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const clean = Object.fromEntries(Object.entries(env).filter(([k]) => !/^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|CONFIG.*)$/.test(k)));
  return { ...clean, GIT_OPTIONAL_LOCKS: "0", GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" };
}

const HIDDEN_SHOWN = 8;

/**
 * Agent settings, hooks and instruction files in the card folder that git ignores (for example
 * `.claude/settings.local.json` or `CLAUDE.local.md`). An ignored file is never in the card's changes, so
 * nobody reviewed it, yet an agent the person starts in the card's terminal loads it. Git runs through
 * the Git folder bound at capture, as `gitStatus` does. Null when the list could not be read.
 */
export async function hiddenAgentConfig(folder: string, gitDir: string, env: NodeJS.ProcessEnv = process.env): Promise<string[] | null> {
  try {
    const { stdout } = await promisify(execFile)(
      "git",
      ["--git-dir", gitDir, "--work-tree", folder, "--no-optional-locks", "-c", "core.fsmonitor=false", "ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"],
      { cwd: folder, timeout: 5000, maxBuffer: 4 * 1024 * 1024, env: cardGitEnv(env) },
    );
    const paths = stdout.split("\0").filter(Boolean);
    return checkInstructionPaths(paths).holdings.map((h) => h.path);
  } catch {
    return null;
  }
}

/**
 * Refuses to start a terminal in a card folder that holds agent settings git ignores, until the person
 * has seen their names and chosen to open it anyway (`anyway`).
 */
export async function requireNoHiddenAgentConfig(db: Db, packageId: string, folder: string, anyway: boolean): Promise<void> {
  if (anyway) return;
  const gitDir = await boundGitDir(db, packageId);
  if (!gitDir) return;
  const hidden = await hiddenAgentConfig(folder, gitDir);
  if (hidden === null) {
    throw new Refusal(409, "card-hidden-agent-config", "Control Rod could not list the files git ignores in this card's folder, so it cannot say whether agent settings are hidden there.");
  }
  if (!hidden.length) return;
  const named = hidden.slice(0, HIDDEN_SHOWN).join(", ") + (hidden.length > HIDDEN_SHOWN ? ` and ${hidden.length - HIDDEN_SHOWN} more` : "");
  throw new Refusal(409, "card-hidden-agent-config", `This card's folder has agent settings that git ignores, so they were never in the card's changes: ${named}. An agent you start in this terminal would load them.`);
}

export class CardTerminals {
  /** Views already told that Control Rod is stopping. */
  private readonly told = new WeakSet<TerminalSink>();
  private sessions = new Map<string, Session>();
  private readonly spawn: SpawnFn;
  private readonly binary: () => string | null;
  private readonly env: () => NodeJS.ProcessEnv;
  /** The folder for the card prompt's files, or null when the server has the prompt off. */
  private readonly promptDir: () => string | null;
  private readonly max: number;
  /** Lines kept above each screen. */
  private readonly scrollback: number;
  private readonly killAfterMs: number;

  constructor(opts: { spawn?: SpawnFn; binary?: () => string | null; env?: () => NodeJS.ProcessEnv; promptDir?: () => string | null; max?: number; scrollback?: number; killAfterMs?: number } = {}) {
    this.spawn = opts.spawn ?? nodeSpawn;
    this.binary = opts.binary ?? (() => daemonBinary());
    this.env = opts.env ?? (() => shellEnv(process.env));
    this.promptDir = opts.promptDir ?? (() => (cardPromptEnabled() ? cardPromptDir() : null));
    this.max = opts.max ?? TERMINAL_MAX;
    this.scrollback = opts.scrollback ?? SCROLLBACK_LINES;
    this.killAfterMs = opts.killAfterMs ?? KILL_AFTER_MS;
  }

  /**
   * Opens the card's terminal, or returns the one already running for this person and card. `prompt` is
   * the person's choice of the card prompt (default on); it applies only to a terminal that starts now, and
   * only when the server has the prompt on too. `sized` says the view asked for `size` (not a default):
   * a running terminal it reopens takes that size.
   */
  open(owner: string, packageId: string, folder: string, size: { cols: number; rows: number }, prompt = true, sized = true): TerminalView {
    for (const s of this.sessions.values()) {
      if (s.owner === owner && s.packageId === packageId && s.running && s.folder === folder) {
        // Reopened at another size (the panel is wider now): the shell and its screen take the new
        // size before the view's snapshot is made, so the snapshot fits the view.
        // While a view types here its size holds; every view sends its own size when its socket opens.
        if (sized && !s.driver) this.resizeSession(s, size);
        return view(s);
      }
    }
    // Ended terminals are kept only so a view can read how they ended; a new one replaces them.
    for (const [id, s] of this.sessions) if (s.owner === owner && s.packageId === packageId && !s.running) this.forget(id, s);
    if ([...this.sessions.values()].filter((s) => s.running).length >= this.max) {
      throw new Refusal(409, "too-many-terminals", `${this.max} terminals are open already. Close one you no longer need, then try again.`);
    }
    if (process.platform === "win32") throw new Refusal(409, "terminal-unsupported", "The card terminal runs on macOS and Linux for now.");
    const bin = this.binary();
    if (!bin) throw new Refusal(409, "daemon-missing", "The run daemon's program was not found, so a terminal cannot start. Run controlrod doctor.");
    const promptDir = prompt ? this.promptDir() : null;
    const child = this.spawn(bin, ["pty", "--cwd", folder, "--cols", String(size.cols), "--rows", String(size.rows)], {
      cwd: folder,
      env: promptDir ? { ...this.env(), [PROMPT_DIR_ENV]: promptDir } : this.env(),
      stdio: ["pipe", "pipe", "pipe"],
    });
    const screen = new ScreenModel({ cols: size.cols, rows: size.rows, scrollback: this.scrollback, allowProposedApi: true });
    const serializer = new SerializeAddon();
    // Activated on a view of the screen, not loaded on it: see clampedLines.
    // The addon's types name the browser terminal; it reads only what the headless one has too.
    serializer.activate(clampedLines(screen) as unknown as Parameters<Serializer["activate"]>[0]);
    // Character widths as the browser counts them (CardTerminal.tsx loads the same addon), so lines wrap alike.
    screen.loadAddon(new Unicode11Addon());
    screen.unicode.activeVersion = "11";
    const s: Session = {
      id: randomBytes(16).toString("hex"),
      owner,
      packageId,
      folder,
      child,
      screen,
      serializer,
      sinks: new Set(),
      starting: new Map(),
      gone: false,
      blocked: new Set(),
      asked: new Map(),
      running: true,
      exitCode: null,
      startedAt: new Date(),
    };
    this.sessions.set(s.id, s);
    child.stdout?.on("data", (chunk: Buffer) => this.output(s, chunk));
    // The helper's own complaints (a folder it could not open) are shown in the terminal itself.
    child.stderr?.on("data", (chunk: Buffer) => this.output(s, chunk));
    child.stdin?.on("error", () => undefined);
    const ended = (code: number | null) => {
      clearTimeout(s.killTimer);
      if (!s.running) return;
      s.running = false;
      s.exitCode = code;
      for (const sink of s.sinks) sink.exit(code);
      s.sinks.clear();
      s.blocked.clear();
      // Views still waiting for their snapshot get the ending right after it (see attach).
    };
    // "close" comes after the helper's output has all been read, so the ending is never shown before the last line.
    child.on("close", (code) => ended(code));
    // A paused stream never ends, so once the helper has exited its last output is read whether or
    // not a view keeps up; and if the output still does not finish, the terminal ends anyway.
    child.on("exit", (code) => {
      s.blocked.clear();
      child.stdout?.resume();
      setTimeout(() => ended(code), CLOSE_AFTER_EXIT_MS).unref();
    });
    child.on("error", (err) => {
      this.output(s, Buffer.from(`\r\nThe terminal could not start: ${err.message}\r\n`));
      ended(null);
    });
    return view(s);
  }

  /** The terminal, if it is this person's. */
  private own(owner: string, id: string): Session {
    const s = this.sessions.get(id);
    if (!s || s.owner !== owner) throw new Refusal(404, "not-found", "No such terminal. It may have been closed.");
    return s;
  }

  /** The person's newest terminal on the card, running or ended, or null. */
  find(owner: string, packageId: string): TerminalView | null {
    let found: Session | undefined;
    for (const s of this.sessions.values()) if (s.owner === owner && s.packageId === packageId && (!found || s.running)) found = s;
    return found ? view(found) : null;
  }

  /** Every terminal this person has, running first, then newest first. */
  list(owner: string): TerminalView[] {
    return [...this.sessions.values()]
      .filter((s) => s.owner === owner)
      .sort((a, b) => Number(b.running) - Number(a.running) || b.startedAt.getTime() - a.startedAt.getTime())
      .map(view);
  }

  view(owner: string, id: string): TerminalView {
    return view(this.own(owner, id));
  }

  /** The pty helper's process id while the terminal runs (the shell and all it starts are below it). */
  helperPid(owner: string, id: string): number | null {
    const s = this.own(owner, id);
    return s.running ? (s.child.pid ?? null) : null;
  }

  input(owner: string, id: string, data: unknown): void {
    this.write(this.checked(this.own(owner, id), data), data as string);
  }

  /** The typing is text, small enough, and the shell is taking it; refused otherwise. */
  private checked(s: Session, data: unknown): Session {
    if (typeof data !== "string") throw new Refusal(400, "invalid", "Send the typed text as a string.");
    if (Buffer.byteLength(data) > INPUT_MAX) throw new Refusal(413, "too-large", "That paste is too large for the terminal. Paste it in parts.");
    if (!s.running || s.killTimer) throw new Refusal(409, "terminal-ended", "This terminal has ended. Open a new one.");
    // The helper is not taking input as fast as it comes (the shell is busy and not reading).
    if ((s.child.stdin?.writableLength ?? 0) > INPUT_QUEUE_MAX) throw new Refusal(409, "terminal-busy", "The terminal is not taking input yet. Wait for the running command, then try again.");
    return s;
  }

  private write(s: Session, data: string): void {
    s.child.stdin?.write(`${JSON.stringify({ i: data })}\n`);
  }

  resize(owner: string, id: string, size: { cols: number; rows: number }): void {
    this.resizeSession(this.own(owner, id), size);
  }

  /**
   * Typing from one view: that view takes the typing (and its size applies), and the view that had
   * it is told where it went. Only the person's own views reach here (terminal-socket.ts).
   */
  inputFrom(owner: string, id: string, sink: TerminalSink, who: TerminalViewer, data: unknown): void {
    // Checked first, so typing that is refused (or empty) never takes the typing or the size.
    const s = this.checked(this.own(owner, id), data);
    if (data === "") return;
    if (s.driver?.sink !== sink) {
      const before = s.driver;
      s.driver = { sink, who };
      if (before && before.who !== who) before.sink.note?.(`Typing moved to ${viewerWords[who]}. Type here to take it back.`);
      const size = s.asked.get(sink);
      if (size) this.resizeSession(s, size);
    }
    this.write(s, data as string);
  }

  /**
   * A view's terminal answering the program (a cursor report and the like), not typing: it never takes
   * the typing, and only one view answers, so the program gets one answer, not one per view: the view
   * that types, or while none does, the view that has been open longest.
   */
  answerFrom(owner: string, id: string, sink: TerminalSink, data: unknown): void {
    const s = this.checked(this.own(owner, id), data);
    const responder = s.driver?.sink ?? s.sinks.values().next().value;
    if (responder === sink) this.write(s, data as string);
  }

  /** A view's size: applied while that view types here, or while no view does; kept for later otherwise. */
  resizeFrom(owner: string, id: string, sink: TerminalSink, size: { cols: number; rows: number }): void {
    const s = this.own(owner, id);
    s.asked.set(sink, size);
    if (!s.driver || s.driver.sink === sink) this.resizeSession(s, size);
  }

  /** Who types here now, if another view does. */
  typingIn(owner: string, id: string, sink: TerminalSink): TerminalViewer | null {
    const d = this.own(owner, id).driver;
    return d && d.sink !== sink ? d.who : null;
  }

  private resizeSession(s: Session, size: { cols: number; rows: number }) {
    if (!s.running || s.killTimer) return;
    if (size.cols === s.screen.cols && size.rows === s.screen.rows) return;
    s.screen.resize(size.cols, size.rows);
    s.child.stdin?.write(`${JSON.stringify({ r: [size.cols, size.rows] })}\n`);
  }

  /** Closes the terminal: the helper hangs up the shell and ends everything it started. */
  close(owner: string, id: string): void {
    const s = this.own(owner, id);
    this.end(s);
    this.forget(id, s);
  }

  /**
   * Shows the terminal in one more view: a snapshot of its screen first (with the lines above it, the
   * cursor and the terminal's modes), then what comes next. The snapshot is made once the screen has
   * read everything printed so far; output that comes meanwhile is held and sent right after it.
   */
  attach(owner: string, id: string, sink: TerminalSink): () => void {
    const s = this.own(owner, id);
    const held: Buffer[] = [];
    s.starting.set(sink, held);
    let left = false;
    // An empty write's callback runs once every earlier write has been read into the screen.
    s.screen.write("", () => {
      if (left || !s.starting.has(sink)) return;
      s.starting.delete(sink);
      const snapshot = s.serializer.serialize({ scrollback: this.scrollback });
      if (snapshot) sink.output(Buffer.from(snapshot));
      for (const chunk of held) sink.output(chunk);
      if (!s.running) return sink.exit(s.exitCode);
      s.sinks.add(sink);
    });
    return () => {
      left = true;
      s.starting.delete(sink);
      s.sinks.delete(sink);
      s.asked.delete(sink);
      if (s.driver?.sink === sink) delete s.driver;
      if (s.blocked.delete(sink) && s.blocked.size === 0) s.child.stdout?.resume();
    };
  }

  /** Ends every terminal (the server is stopping). */
  /**
   * Tells every open view that Control Rod is stopping, so the shell's end reads as the restart it is.
   * Called before the server closes its WebSockets (app.ts, the socket plugin's preClose), and again by
   * closeAll for any view that was not told yet.
   */
  announceStop(): void {
    for (const s of this.sessions.values()) {
      for (const sink of [...s.sinks, ...s.starting.keys()]) {
        if (this.told.has(sink)) continue;
        this.told.add(sink);
        sink.stopping?.();
      }
    }
  }

  closeAll(): void {
    this.announceStop();
    for (const [id, s] of this.sessions) {
      this.end(s);
      this.forget(id, s);
    }
  }

  /** Drops a terminal from the list and frees its screen. */
  private forget(id: string, s: Session) {
    this.sessions.delete(id);
    s.gone = true;
    // Views still waiting for a snapshot get none now, but still hear how the shell ends.
    for (const sink of s.starting.keys()) if (s.running) s.sinks.add(sink);
    s.starting.clear();
    s.screen.dispose();
  }

  /**
   * Ends a terminal: SIGTERM (and closing its input) makes the helper hang up the shell and end
   * everything the shell started. Output keeps being read so the helper is never stuck writing it, and a helper that
   * has not finished in time is killed.
   */
  private end(s: Session) {
    if (!s.running || s.killTimer) return;
    // SIGTERM ends it even while the shell is not reading and the helper's input is backed up.
    s.child.kill("SIGTERM");
    s.child.stdin?.end();
    s.blocked.clear();
    s.child.stdout?.resume();
    s.killTimer = setTimeout(() => {
      if (s.running) s.child.kill("SIGKILL");
    }, this.killAfterMs);
    s.killTimer.unref();
  }

  private output(s: Session, chunk: Buffer) {
    if (s.gone) return;
    s.screen.write(chunk);
    for (const held of s.starting.values()) held.push(chunk);
    for (const sink of s.sinks) {
      if (sink.output(chunk) || s.blocked.has(sink)) continue;
      s.blocked.add(sink);
      s.child.stdout?.pause();
      sink.onceDrain(() => {
        if (s.blocked.delete(sink) && s.blocked.size === 0) s.child.stdout?.resume();
      });
    }
  }
}

/**
 * The screen as the snapshot reads it, with no line longer than the screen is wide. After the screen
 * narrows, xterm keeps each line's old length (the full-screen buffer is not reflowed), and the
 * serialize addon (0.14.0) walks a line's length rather than the width, so it would write the hidden
 * cells and pad the wrap with "-" characters. Each line here reports the width instead.
 */
export function clampedLines(screen: Screen): Screen {
  const pass = (t: object, p: string | symbol) => {
    const v = Reflect.get(t, p, t) as unknown;
    return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
  };
  const line = (l: object | undefined) => l && new Proxy(l, { get: (t, p) => (p === "length" ? Math.min((t as { length: number }).length, screen.cols) : pass(t, p)) });
  const buffer = (b: object) => new Proxy(b, { get: (t, p) => (p === "getLine" ? (y: number) => line((t as { getLine(y: number): object | undefined }).getLine(y)) : pass(t, p)) });
  const buffers = (n: object) => new Proxy(n, { get: (t, p) => (p === "active" || p === "normal" || p === "alternate" ? buffer(Reflect.get(t, p, t) as object) : pass(t, p)) });
  return new Proxy(screen, { get: (t, p) => (p === "buffer" ? buffers(t.buffer) : pass(t, p)) });
}

function view(s: Session): TerminalView {
  const kind = s.packageId.startsWith("repo:") ? "repo" : "card";
  return { id: s.id, package_id: s.packageId, folder: s.folder, running: s.running, exit_code: s.exitCode, cols: s.screen.cols, rows: s.screen.rows, started_at: s.startedAt.toISOString(), kind };
}

/** Bytes a view may have queued before the shell is paused for it. */
export const TERMINAL_HIGH_WATER = HIGH_WATER;
