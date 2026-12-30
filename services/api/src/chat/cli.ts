import { spawn } from "node:child_process";
import { accessSync, constants, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { ChatFailure, type Message } from "./local.js";

/** Where people's assistant programs live. Control Rod may be started without the shell's full PATH. */
function folders(): string[] {
  const home = homedir();
  return [
    ...(process.env.PATH ?? "").split(delimiter),
    join(home, ".local", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
  ].filter((p, i, all) => isAbsolute(p) && all.indexOf(p) === i);
}

export function findProgram(name: string): string | undefined {
  return folders()
    .map((dir) => join(dir, name))
    .find((path) => {
      try {
        accessSync(path, constants.X_OK);
        return true;
      } catch {
        return false;
      }
    });
}

/**
 * What the vendor's program may know: who the person is, so its own sign-in works, and nothing else.
 * API keys are left out on purpose. A seat answers on the plan the person signed in to, never on metered use.
 */
export function programEnv(): NodeJS.ProcessEnv {
  const user = userInfo().username;
  const env: NodeJS.ProcessEnv = { HOME: homedir(), USER: user, LOGNAME: user, PATH: folders().join(delimiter) };
  for (const key of ["TMPDIR", "LANG", "SHELL", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"])
    if (process.env[key]) env[key] = process.env[key];
  return env;
}

export type Run = {
  program: string;
  args: string[];
  name: string;
  signal?: AbortSignal;
  /** Written once, then closed. */
  input?: string;
  /** For a program that is spoken to line by line: receives the way to write, and input stays open. */
  talk?: (send: (message: object) => void) => void;
};

/** An empty private folder for one question, removed afterwards. */
export function workFolder(root: string): { path: string; remove(): void } {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const path = mkdtempSync(join(root, "q-"));
  return { path, remove: () => rmSync(path, { recursive: true, force: true }) };
}

/** Runs a vendor's program and yields each JSON line it prints. Ends the whole process group on stop. */
export async function* jsonLines(run: Run, cwd: string): AsyncGenerator<Record<string, unknown>> {
  run.signal?.throwIfAborted();
  const child = spawn(run.program, run.args, {
    cwd,
    env: programEnv(),
    stdio: ["pipe", "pipe", "pipe"],
    detached: process.platform !== "win32",
  });
  let problem = "";
  const closed = new Promise<number | null>((resolve) => {
    child.once("error", () => resolve(-1));
    child.once("close", resolve);
  });
  // True while anything in the group still runs. A launcher may leave its worker behind.
  const kill = (signal: NodeJS.Signals): boolean => {
    try {
      if (process.platform === "win32" || !child.pid) return child.kill(signal);
      return process.kill(-child.pid, signal);
    } catch {
      return false;
    }
  };
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    if (!kill("SIGTERM")) return void child.stdout.destroy();
    setTimeout(() => {
      kill("SIGKILL");
      child.stdout.destroy();
    }, 1500);
  };
  run.signal?.addEventListener("abort", stop, { once: true });
  child.stdin.on("error", () => undefined);
  if (run.talk) run.talk((message) => void child.stdin.write(JSON.stringify(message) + "\n"));
  else child.stdin.end(run.input ?? "");
  child.stderr.setEncoding("utf8").on("data", (text: string) => {
    problem = (problem + text).slice(-4000);
  });
  let pending = "";
  try {
    for await (const chunk of child.stdout.setEncoding("utf8") as AsyncIterable<string>) {
      pending += chunk;
      if (pending.length > 16_777_216) throw new ChatFailure(`${run.name} sent more than Chat can read.`);
      let end: number;
      while ((end = pending.indexOf("\n")) !== -1) {
        const line = pending.slice(0, end).trim();
        pending = pending.slice(end + 1);
        const value = parsed(line);
        if (value) yield value;
      }
    }
    const last = parsed(pending.trim());
    if (last) yield last;
    const code = await closed;
    run.signal?.throwIfAborted();
    if (code !== 0) throw new ChatFailure(explain(run.name, problem));
  } finally {
    run.signal?.removeEventListener("abort", stop);
    stop();
  }
}

function parsed(line: string): Record<string, unknown> | undefined {
  if (!line.startsWith("{")) return undefined;
  try {
    return JSON.parse(line) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

/** Turns a vendor's own message into one plain next step. The original words are never shown whole. */
export function explain(name: string, detail: string): string {
  if (/usage limit|rate.?limit|quota|limit reached|too many requests|429|resource.?exhausted/i.test(detail))
    return `${name} has reached its plan limit for now. Try again later or ask another assistant.`;
  if (/log ?in|sign ?in|unauthori[sz]ed|401|not authenticated|authentication|expired/i.test(detail))
    return `${name} needs you to sign in again on this computer.`;
  if (/model.*(not (found|supported|available)|does not exist|unknown)|unknown model/i.test(detail))
    return `${name} does not offer the chosen model. Choose another in Chat settings.`;
  if (/network|ENOTFOUND|ECONN|timed? ?out|could not resolve/i.test(detail))
    return `${name} could not reach its service. Check the connection and try again.`;
  return `${name} did not finish. Try again.`;
}

/** Runs a short check, such as a sign-in status, and returns what it printed. */
export async function output(program: string, args: string[], cwd: string, ms = 15_000): Promise<{ code: number | null; text: string }> {
  const child = spawn(program, args, { cwd, env: programEnv(), stdio: ["ignore", "pipe", "pipe"], timeout: ms, killSignal: "SIGKILL" });
  let text = "";
  const add = (part: string) => {
    if (text.length < 1_048_576) text += part;
  };
  child.stdout.setEncoding("utf8").on("data", add);
  child.stderr.setEncoding("utf8").on("data", add);
  const code = await new Promise<number | null>((resolve) => {
    child.once("error", () => resolve(-1));
    child.once("close", resolve);
  });
  return { code, text };
}

/** The conversation as one message, for programs that take a single question. */
export function transcript(messages: Message[]): string {
  const talk = messages.filter((m) => m.role !== "system");
  const last = talk.pop();
  if (!talk.length) return last?.content ?? "";
  return (
    "The conversation so far, for context:\n\n" +
    talk.map((m) => `<${m.role === "user" ? "person" : "assistant"}>\n${m.content}\n</${m.role === "user" ? "person" : "assistant"}>`).join("\n\n") +
    "\n\nThe person now says:\n\n" +
    (last?.content ?? "")
  );
}
export const instructions = (messages: Message[]) =>
  messages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n\n");
