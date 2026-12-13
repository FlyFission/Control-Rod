import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { CardTerminals, INPUT_MAX, PROMPT_DIR_ENV, type SpawnFn, type TerminalSink, cardPromptDir, cardPromptEnabled, gitLinkIntact, shellEnv, terminalSize, worktreeGitDir } from "../src/card-terminals.js";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Refusal } from "../src/refusal.js";
import Fastify from "fastify";
import websocket from "@fastify/websocket";
import { serveTerminalSocket, socketOptions } from "../src/terminal-socket.js";

/** A stand-in for `controlrod pty`: records stdin lines, lets the test print and exit. */
class FakeHelper extends EventEmitter {
  stdin = new PassThrough();
  stdout = new PassThrough();
  stderr = new PassThrough();
  lines: string[] = [];
  ended = false;
  /** Set to make the helper ignore the end of its input, as a stuck helper would. */
  stuck = false;
  killed: string[] = [];
  constructor(readonly args: string[], readonly options: { cwd?: string; env?: NodeJS.ProcessEnv }) {
    super();
    let buf = "";
    this.stdin.on("data", (b: Buffer) => {
      buf += b.toString();
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        this.lines.push(buf.slice(0, i));
        buf = buf.slice(i + 1);
      }
    });
    this.stdin.on("finish", () => {
      this.ended = true;
      if (!this.stuck) this.emit("close", 129);
    });
  }
  kill(sig: string) {
    this.killed.push(sig);
    // The real helper ends the shell on SIGTERM; a stuck one only goes on SIGKILL.
    if (sig === "SIGTERM" && this.stuck) return true;
    this.emit("exit", null);
    this.emit("close", null);
    return true;
  }
  print(text: string) {
    this.stdout.write(Buffer.from(text));
  }
}

function hub(opts: { max?: number; scrollback?: number; binary?: string | null; killAfterMs?: number; promptDir?: string | null } = {}) {
  const helpers: FakeHelper[] = [];
  const spawn: SpawnFn = (_cmd, args, options) => {
    const f = new FakeHelper(args, options as { cwd?: string; env?: NodeJS.ProcessEnv });
    helpers.push(f);
    return f as unknown as ChildProcess;
  };
  const t = new CardTerminals({
    spawn,
    binary: () => (opts.binary === undefined ? "/opt/cr/controlrod" : opts.binary),
    env: () => ({ PATH: "/usr/bin" }),
    ...(opts.promptDir !== undefined ? { promptDir: () => opts.promptDir! } : {}),
    ...(opts.max !== undefined ? { max: opts.max } : {}),
    ...(opts.scrollback !== undefined ? { scrollback: opts.scrollback } : {}),
    ...(opts.killAfterMs !== undefined ? { killAfterMs: opts.killAfterMs } : {}),
  });
  return { t, helpers };
}

/** A view that records what it is sent; `full` makes it report a full buffer. */
function recorder(full = false) {
  const got: { out: string[]; exit: (number | null)[]; drains: (() => void)[] } = { out: [], exit: [], drains: [] };
  const sink: TerminalSink = {
    output: (c) => {
      got.out.push(c.toString());
      return !full;
    },
    exit: (code) => void got.exit.push(code),
    onceDrain: (cb) => void got.drains.push(cb),
  };
  return { sink, got };
}

const tick = () => new Promise((r) => setImmediate(r));
/** Long enough for the server's screen to read what was printed and a view's snapshot to be sent. */
const settle = () => new Promise((r) => setTimeout(r, 30));
/** Waits until a condition holds (a large snapshot takes the server's screen a moment to read). */
async function until(ok: () => boolean) {
  for (let i = 0; i < 500 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(ok()).toBe(true);
}

const require = createRequire(import.meta.url);
const { Terminal } = require("@xterm/headless") as typeof import("@xterm/headless");
const { SerializeAddon } = require("@xterm/addon-serialize") as typeof import("@xterm/addon-serialize");

/** A browser's screen, standing in for the view: what it shows after reading `bytes`. */
async function shown(bytes: string, cols: number, rows: number) {
  const t = new Terminal({ cols, rows, scrollback: 10000, allowProposedApi: true });
  const ser = new SerializeAddon();
  t.loadAddon(ser);
  await new Promise<void>((r) => t.write(bytes, r));
  const b = t.buffer.active;
  const screen = Array.from({ length: rows }, (_, i) => b.getLine(b.viewportY + i)?.translateToString(true) ?? "");
  const out = { alt: b.type === "alternate", cursor: [b.cursorX, b.cursorY], screen, modes: t.modes, text: ser.serialize() };
  t.dispose();
  return out;
}
const size = { cols: 100, rows: 30 };

describe.skipIf(process.platform === "win32")("card terminals", () => {
  it("starts the daemon's pty helper in the card's folder at the asked size", () => {
    const { t, helpers } = hub();
    const v = t.open("ben", "pkg-1", "/work/.worktrees/app/cr-x", size);
    expect(v).toMatchObject({ package_id: "pkg-1", folder: "/work/.worktrees/app/cr-x", running: true, exit_code: null });
    expect(v.id).toMatch(/^[0-9a-f]{32}$/);
    expect(helpers[0]!.args).toEqual(["pty", "--cwd", "/work/.worktrees/app/cr-x", "--cols", "100", "--rows", "30"]);
    expect(helpers[0]!.options.cwd).toBe("/work/.worktrees/app/cr-x");
  });

  it("reuses the running terminal for the same person and card, and keeps people apart", () => {
    const { t, helpers } = hub();
    const a = t.open("ben", "pkg-1", "/f", size);
    expect(t.open("ben", "pkg-1", "/f", size).id).toBe(a.id);
    const other = t.open("sam", "pkg-1", "/f", size);
    expect(other.id).not.toBe(a.id);
    expect(helpers).toHaveLength(2);
    expect(() => t.view("sam", a.id)).toThrow(Refusal);
    expect(() => t.input("sam", a.id, "ls\n")).toThrow(/No such terminal/);
    expect(() => t.close("sam", a.id)).toThrow(/No such terminal/);
  });

  it("sends typing and resizes to the helper as one JSON message per line", async () => {
    const { t, helpers } = hub();
    const { id } = t.open("ben", "p", "/f", size);
    t.input("ben", id, 'echo "hi"\n');
    t.resize("ben", id, { cols: 120, rows: 40 });
    await tick();
    expect(helpers[0]!.lines.map((l) => JSON.parse(l))).toEqual([{ i: 'echo "hi"\n' }, { r: [120, 40] }]);
  });

  it("refuses input that is not text or is too large", () => {
    const { t } = hub();
    const { id } = t.open("ben", "p", "/f", size);
    expect(() => t.input("ben", id, 42)).toThrow(/as a string/);
    expect(() => t.input("ben", id, "x".repeat(INPUT_MAX + 1))).toThrow(/too large/);
  });

  it("shows a view that opens later the screen as it stands, then what comes next", async () => {
    const { t, helpers } = hub();
    const { id } = t.open("ben", "p", "/f", size);
    helpers[0]!.print("$ ls\r\nREADME.md\r\n$ ");
    await tick();
    const { sink, got } = recorder();
    t.attach("ben", id, sink);
    await settle();
    expect((await shown(got.out.join(""), 100, 30)).screen.slice(0, 3)).toEqual(["$ ls", "README.md", "$ "]);
    helpers[0]!.print("live");
    await tick();
    expect(got.out.at(-1)).toBe("live");
  });

  it("brings back a full-screen program exactly, however much it drew before the view opened", async () => {
    const { t, helpers } = hub();
    const { id } = t.open("ben", "p", "/f", size);
    // An agent's TUI: alternate screen, bracketed paste, application cursor keys, mouse reporting,
    // then several megabytes of redraws (far more than any byte tail would keep).
    let all = "$ claude\r\n\x1b[?1049h\x1b[?2004h\x1b[?1h\x1b[?1000h\x1b[?1006h";
    helpers[0]!.print(all);
    const frame = (n: number) => `\x1b[H\x1b[2J\x1b[1;36m> working ${n}\x1b[0m\r\n${"x".repeat(90)}\r\n\x1b[30;3H`;
    for (let n = 0; n < 30000; n++) {
      helpers[0]!.print(frame(n));
      all += frame(n);
    }
    await settle();
    const { sink, got } = recorder();
    t.attach("ben", id, sink);
    await until(() => got.out.length > 0);
    const replayed = await shown(got.out.join(""), 100, 30);
    const live = await shown(all, 100, 30);
    expect(replayed.alt).toBe(true);
    expect(replayed.screen).toEqual(live.screen);
    expect(replayed.screen[0]).toBe("> working 29999");
    expect(replayed.cursor).toEqual(live.cursor);
    expect(replayed.modes).toMatchObject({ bracketedPasteMode: true, applicationCursorKeysMode: true, mouseTrackingMode: "vt200" });
    expect(got.out.join("").length).toBeLessThan(64 * 1024);
  }, 30_000);

  it("reopened at another size, the shell and the view's snapshot take that size", async () => {
    const { t, helpers } = hub();
    const { id } = t.open("ben", "p", "/f", size);
    helpers[0]!.print(`${"a".repeat(150)}\r\n$ `);
    await settle();
    expect(t.open("ben", "p", "/f", { cols: 60, rows: 20 }).id).toBe(id);
    // Reopened with no size of its own (an older view): the terminal keeps its size.
    t.open("ben", "p", "/f", { cols: 80, rows: 24 }, true, false);
    await tick();
    expect(helpers[0]!.lines.map((l) => JSON.parse(l))).toEqual([{ r: [60, 20] }]);
    const { sink, got } = recorder();
    t.attach("ben", id, sink);
    await settle();
    expect((await shown(got.out.join(""), 60, 20)).screen.slice(0, 3)).toEqual(["a".repeat(60), "a".repeat(60), "a".repeat(30)]);
  });

  it("pauses reading from the shell while a view is full, and resumes when it drains or leaves", async () => {
    const { t, helpers } = hub();
    const { id } = t.open("ben", "p", "/f", size);
    const slow = recorder(true);
    const detach = t.attach("ben", id, slow.sink);
    await settle();
    helpers[0]!.print("a");
    await tick();
    expect(helpers[0]!.stdout.isPaused()).toBe(true);
    expect(slow.got.drains).toHaveLength(1);
    slow.got.drains[0]!();
    expect(helpers[0]!.stdout.isPaused()).toBe(false);
    helpers[0]!.print("b");
    await tick();
    expect(helpers[0]!.stdout.isPaused()).toBe(true);
    detach();
    expect(helpers[0]!.stdout.isPaused()).toBe(false);
  });

  it("tells open views when the shell ends, and a later view gets the ending too", async () => {
    const { t, helpers } = hub();
    const { id } = t.open("ben", "p", "/f", size);
    const live = recorder();
    t.attach("ben", id, live.sink);
    await settle();
    helpers[0]!.print("bye");
    await tick();
    helpers[0]!.emit("close", 3);
    expect(live.got.exit).toEqual([3]);
    expect(t.view("ben", id)).toMatchObject({ running: false, exit_code: 3 });
    const late = recorder();
    t.attach("ben", id, late.sink);
    await settle();
    expect((await shown(late.got.out.join(""), 100, 30)).screen[0]).toBe("bye");
    expect(late.got.exit).toEqual([3]);
    expect(() => t.input("ben", id, "ls\n")).toThrow(/has ended/);
    // A new open replaces the ended one.
    expect(t.open("ben", "p", "/f", size).id).not.toBe(id);
  });

  it("closing a terminal closes the helper's input, which ends the shell and all it started", () => {
    const { t, helpers } = hub();
    const { id } = t.open("ben", "p", "/f", size);
    t.close("ben", id);
    expect(helpers[0]!.stdin.writableEnded).toBe(true);
    expect(() => t.view("ben", id)).toThrow(/No such terminal/);
  });

  it("ends every terminal when the server stops", () => {
    const { t, helpers } = hub();
    t.open("ben", "a", "/f", size);
    t.open("ben", "b", "/g", size);
    t.closeAll();
    expect(helpers.every((h) => h.stdin.writableEnded)).toBe(true);
  });

  it("says so over each open socket when the server closes, before the socket closes", async () => {
    const { t } = hub();
    const { id } = t.open("ben", "a", "/f", size);
    const app = Fastify();
    await app.register(websocket, socketOptions(t));
    app.get("/s", { websocket: true }, (socket) => serveTerminalSocket(t, "ben", id, socket));
    app.addHook("onClose", async () => t.closeAll());
    await app.ready();
    const ws = await app.injectWS("/s");
    const texts: string[] = [];
    ws.on("message", (d: Buffer, binary: boolean) => void (binary || texts.push(d.toString())));
    const closed = new Promise<void>((r) => ws.on("close", () => r()));
    await app.close();
    await closed;
    expect(texts[0]).toBe(JSON.stringify({ stopping: true }));
  });

  it("tells each open view that Control Rod is stopping before it ends the shells", () => {
    const { t } = hub();
    const { id } = t.open("ben", "a", "/f", size);
    let told = 0;
    const { sink } = recorder();
    t.attach("ben", id, { ...sink, stopping: () => void told++ });
    t.closeAll();
    expect(told).toBe(1);
  });

  it("caps how many terminals run at once, counting only running ones", () => {
    const { t, helpers } = hub({ max: 2 });
    t.open("ben", "a", "/f", size);
    t.open("ben", "b", "/f", size);
    expect(() => t.open("ben", "c", "/f", size)).toThrow(/2 terminals are open already/);
    helpers[0]!.emit("close", 0);
    expect(t.open("ben", "c", "/f", size).running).toBe(true);
  });

  it("says plainly when the daemon's program is missing", () => {
    const { t } = hub({ binary: null });
    expect(() => t.open("ben", "a", "/f", size)).toThrow(/controlrod doctor/);
  });

  it("keeps Control Rod's own settings out of the person's shell", () => {
    const env = shellEnv({ PATH: "/bin", HOME: "/h", SHELL: "/bin/zsh", LANG: "en_US.UTF-8", CONTROLROD_HOME: "/h/.controlrod", CONTROLROD_DAEMON_TOKEN: "x", PGPASSWORD: "p", PGHOST: "h", DATABASE_URL: "postgres://x", npm_config_user_agent: "pnpm", INIT_CWD: "/r" });
    expect(env).toEqual({ PATH: "/bin", HOME: "/h", SHELL: "/bin/zsh", LANG: "en_US.UTF-8" });
  });

  it("accepts sizes in range and refuses the rest", () => {
    expect(terminalSize(80, 24)).toEqual({ cols: 80, rows: 24 });
    expect(terminalSize(undefined, undefined, { cols: 80, rows: 24 })).toEqual({ cols: 80, rows: 24 });
    for (const [c, r] of [[1, 24], [80, 1], [1001, 24], [80, 501], [80.5, 24], ["80", 24], [undefined, 24]] as const) {
      expect(() => terminalSize(c, r)).toThrow(Refusal);
    }
  });

  it("a full-screen program narrowed and redrawn comes back as drawn, with no hidden cells or wrap padding", async () => {
    const { t, helpers } = hub();
    const { id } = t.open("ben", "p", "/f", { cols: 10, rows: 4 });
    helpers[0]!.print("\x1b[?1049h\x1b[H0123456789\x1b[2;1Habc");
    await settle();
    t.resize("ben", id, { cols: 6, rows: 4 });
    // The program redraws at the new width: a line that wraps onto the next row.
    const redraw = "\x1b[H\x1b[2J012345X\x1b[2;1Hab";
    helpers[0]!.print(redraw);
    await settle();
    const { sink, got } = recorder();
    t.attach("ben", id, sink);
    await settle();
    expect(got.out.join("")).not.toContain("-");
    const replayed = await shown(got.out.join(""), 6, 4);
    expect(replayed.alt).toBe(true);
    expect(replayed.screen.slice(0, 2)).toEqual(["012345", "ab"]);
  });

  it("holds what the shell prints while a view's snapshot is made, and sends it right after, in order", async () => {
    const { t, helpers } = hub();
    const { id } = t.open("ben", "p", "/f", size);
    helpers[0]!.print("one ");
    await tick();
    const { sink, got } = recorder();
    t.attach("ben", id, sink);
    helpers[0]!.print("two ");
    helpers[0]!.print("three");
    await settle();
    expect((await shown(got.out.join(""), 100, 30)).screen[0]).toBe("one two three");
    expect(got.out.slice(-2)).toEqual(["two ", "three"]);
  });

  it("keeps the lines above the screen, up to the set number", async () => {
    const { t, helpers } = hub({ scrollback: 50 });
    const { id } = t.open("ben", "p", "/f", size);
    for (let i = 0; i < 200; i++) helpers[0]!.print(`line ${i}\r\n`);
    await settle();
    const { sink, got } = recorder();
    t.attach("ben", id, sink);
    await settle();
    const text = got.out.join("");
    expect(text).toContain("line 199");
    // 50 lines above a 30-row screen whose last row is the empty one the cursor sits on.
    expect(text).toContain("line 121\r");
    expect(text).not.toContain("line 120\r");
  });

  it("kills a helper that does not finish after its terminal is ended", async () => {
    const { t, helpers } = hub({ killAfterMs: 20 });
    const { id } = t.open("ben", "p", "/f", size);
    helpers[0]!.stuck = true;
    const { sink, got } = recorder();
    t.attach("ben", id, sink);
    t.close("ben", id);
    await new Promise((r) => setTimeout(r, 60));
    expect(helpers[0]!.killed).toEqual(["SIGTERM", "SIGKILL"]);
    expect(got.exit).toEqual([null]);
  });

  it("refuses typing once a terminal is closed, and leaves a helper that finished alone", async () => {
    const { t, helpers } = hub({ killAfterMs: 20 });
    const { id } = t.open("ben", "p", "/f", size);
    helpers[0]!.stuck = true;
    t.closeAll();
    expect(() => t.input("ben", id, "ls\n")).toThrow(Refusal);
    const b = hub({ killAfterMs: 20 });
    const other = b.t.open("ben", "p", "/f", size);
    b.t.close("ben", other.id);
    await new Promise((r) => setTimeout(r, 60));
    expect(b.helpers[0]!.killed).toEqual(["SIGTERM"]);
  });

  it("reads the helper's last output once it exits, even while a view is full", async () => {
    const { t, helpers } = hub();
    const { id } = t.open("ben", "p", "/f", size);
    const slow = recorder(true);
    t.attach("ben", id, slow.sink);
    await settle();
    helpers[0]!.print("a");
    await tick();
    expect(helpers[0]!.stdout.isPaused()).toBe(true);
    helpers[0]!.emit("exit", 0);
    expect(helpers[0]!.stdout.isPaused()).toBe(false);
  });

  it("hands the pty helper the card prompt's folder, as an environment name the shell filter would drop", () => {
    const { t, helpers } = hub({ promptDir: "/data/terminal-shell" });
    t.open("ben", "a", "/f", size);
    expect(helpers[0]!.options.env).toEqual({ PATH: "/usr/bin", [PROMPT_DIR_ENV]: "/data/terminal-shell" });
    // The filter that builds the shell's environment never lets it (or the server's own switch) through.
    expect(shellEnv({ PATH: "/bin", [PROMPT_DIR_ENV]: "/data/terminal-shell", CONTROLROD_TERMINAL_PROMPT: "off" })).toEqual({ PATH: "/bin" });
  });

  it("starts no card prompt when the person chose off or the server has it off", () => {
    const off = hub({ promptDir: "/data/terminal-shell" });
    off.t.open("ben", "a", "/f", size, false);
    expect(off.helpers[0]!.options.env).toEqual({ PATH: "/usr/bin" });
    const server = hub({ promptDir: null });
    server.t.open("ben", "a", "/f", size, true);
    expect(server.helpers[0]!.options.env).toEqual({ PATH: "/usr/bin" });
  });

  it("reads the server's switch: off in a few spellings, on for anything else", () => {
    for (const v of ["off", "OFF", " off ", "0", "false", "No", "disabled"]) expect(cardPromptEnabled({ CONTROLROD_TERMINAL_PROMPT: v }), v).toBe(false);
    for (const v of [undefined, "", "on", "1", "yes", "banana"]) expect(cardPromptEnabled(v === undefined ? {} : { CONTROLROD_TERMINAL_PROMPT: v }), String(v)).toBe(true);
  });

  it("keeps the card prompt's files in Control Rod's own data folder, wherever that is", () => {
    expect(cardPromptDir({ CONTROLROD_HOME: "/srv/cr" })).toBe("/srv/cr/terminal-shell");
    expect(cardPromptDir({})).toMatch(/\.controlrod\/terminal-shell$/);
  });
});


describe("card folder's link to its Git history", () => {
  it("holds only while .git still leads to the Git folder bound at capture", () => {
    const base = mkdtempSync(join(tmpdir(), "cr-link-"));
    const bound = join(base, "repo", ".git", "worktrees", "card");
    mkdirSync(bound, { recursive: true });
    const card = join(base, "card");
    mkdirSync(card);
    writeFileSync(join(card, ".git"), `gitdir: ${bound}\n`);
    expect(worktreeGitDir(card)).toBe(bound);
    expect(gitLinkIntact(card, bound)).toBe(true);

    // Re-pointed at a Git folder inside the card's own folder.
    writeFileSync(join(card, ".git"), "gitdir: evil.git\n");
    expect(gitLinkIntact(card, bound)).toBe(false);
    // Two lines, a link, or nothing at all.
    writeFileSync(join(card, ".git"), `gitdir: ${bound}\ngitdir: evil.git\n`);
    expect(gitLinkIntact(card, bound)).toBe(false);
    const linked = join(base, "linked");
    mkdirSync(linked);
    symlinkSync(join(card, ".git"), join(linked, ".git"));
    expect(gitLinkIntact(linked, bound)).toBe(false);
    expect(gitLinkIntact(join(base, "none"), bound)).toBe(false);
  });

  // macOS: tmpdir() is under /var, a link to /private/var, and a repos folder may itself be a link.
  // A link above the repository is the system's or the person's, so it must not refuse the card.
  it("holds when a folder above the repository is a link, and still refuses one below it", () => {
    const base = mkdtempSync(join(tmpdir(), "cr-link-up-"));
    mkdirSync(join(base, "real"));
    symlinkSync(join(base, "real"), join(base, "via"));
    const bound = join(base, "via", "repo", ".git", "worktrees", "card");
    mkdirSync(bound, { recursive: true });
    const card = join(base, "via", "card");
    mkdirSync(card);
    writeFileSync(join(card, ".git"), `gitdir: ${bound}\n`);
    expect(gitLinkIntact(card, bound)).toBe(true);
    // The same Git folder named by its real path, as git may write it.
    writeFileSync(join(card, ".git"), `gitdir: ${join(base, "real", "repo", ".git", "worktrees", "card")}\n`);
    expect(gitLinkIntact(card, bound)).toBe(true);
    // A link inside the repository's Git folder that leads to the bound folder is still refused.
    symlinkSync(bound, join(base, "real", "repo", ".git", "worktrees", "alias"));
    writeFileSync(join(card, ".git"), `gitdir: ${join(base, "via", "repo", ".git", "worktrees", "alias")}\n`);
    expect(gitLinkIntact(card, bound)).toBe(false);
    // And a Git folder inside the card's own folder.
    mkdirSync(join(card, "evil.git"));
    writeFileSync(join(card, ".git"), "gitdir: evil.git\n");
    expect(gitLinkIntact(card, bound)).toBe(false);
  });
});
