import { spawn, spawnSync } from "node:child_process";
import { join } from "node:path";
import type { Provider } from "./local.js";

function environment() {
  return { HOME: process.env.HOME, PATH: process.env.PATH };
}
function refused(): never {
  throw new Error("Claude Code unavailable");
}
export function checkClaude(home: string) {
  const result = spawnSync(join(home, "chat-provider"), ["--check", "claude"], {
    cwd: home,
    env: environment(),
    stdio: "ignore",
    timeout: 15000,
    killSignal: "SIGKILL",
  });
  if (result.status !== 0) refused();
}
export function claudePlan(home: string): Provider {
  return async function* (id, messages, signal) {
    if (id !== "claude") refused();
    signal.throwIfAborted();
    const child = spawn(join(home, "chat-provider"), ["claude"], {
      cwd: home,
      env: environment(),
      stdio: ["pipe", "pipe", "ignore"],
      detached: true,
    });
    const exit = new Promise<boolean>((resolve) => {
      child.on("error", () => resolve(false));
      child.once("close", (code) => resolve(code === 0));
    });
    let stopping = false;
    const stop = () => {
      if (stopping || !child.pid || child.exitCode !== null || child.signalCode !== null) return;
      stopping = true;
      const group = -child.pid;
      try {
        process.kill(group, "SIGTERM");
      } catch {
        child.kill();
      }
      const force = setTimeout(() => {
        try {
          process.kill(group, "SIGKILL");
        } catch {
          /* already exited */
        }
      }, 1500);
      force.unref();
      void exit.then(() => clearTimeout(force));
    };
    signal.addEventListener("abort", stop, { once: true });
    child.stdin.on("error", stop);
    child.stdin.end(JSON.stringify({ messages }) + "\n");
    let pending = "",
      size = 0,
      done = false;
    const decoder = new TextDecoder("utf-8", { fatal: true });
    try {
      for await (const chunk of child.stdout) {
        signal.throwIfAborted();
        size += chunk.length;
        if (size > 2 ** 20) refused();
        pending += decoder.decode(chunk, { stream: true });
        let end;
        while ((end = pending.indexOf("\n")) !== -1) {
          signal.throwIfAborted();
          if (done) refused();
          const event = JSON.parse(pending.slice(0, end));
          pending = pending.slice(end + 1);
          if (Object.keys(event).length !== 1) refused();
          if (event.done === true) done = true;
          else if (typeof event.text === "string") yield event.text;
          else refused();
        }
      }
      if (pending + decoder.decode() || !done || !(await exit)) refused();
    } finally {
      signal.removeEventListener("abort", stop);
      stop();
      await exit;
    }
  };
}
