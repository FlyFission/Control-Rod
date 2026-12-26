import { spawn, type ChildProcess } from "node:child_process";
import { describe, expect, it } from "vitest";
import { watchDatabase } from "../src/pg-watch.js";

const sleeper = () => spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
const until = async (check: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
};

// #439: the database killed under a running control plane left it answering 500 while saying it ran.
describe("watchDatabase", () => {
  it("starts the database again when its process is killed, and keeps watching", async () => {
    let child: ChildProcess | undefined = sleeper();
    let restarts = 0;
    const lines: string[] = [];
    watchDatabase({
      child: () => child,
      restart: async () => {
        restarts++;
        child = sleeper();
      },
      stopping: () => false,
      giveUp: () => {
        throw new Error("should not give up");
      },
      log: (l) => lines.push(l),
      waitMs: 10,
    });
    child!.kill("SIGKILL");
    await until(() => restarts === 1 && lines.includes("The database is running again."));
    expect(lines[0]).toContain("SIGKILL");
    // A second death is caught too.
    child!.kill("SIGKILL");
    await until(() => restarts === 2);
    child!.kill("SIGKILL");
  });

  it("does nothing when the control plane is stopping", async () => {
    const child = sleeper();
    let restarts = 0;
    watchDatabase({ child: () => child, restart: async () => void restarts++, stopping: () => true, giveUp: () => undefined, log: () => undefined, waitMs: 10 });
    child.kill("SIGINT");
    await new Promise((r) => child.once("close", r));
    await new Promise((r) => setTimeout(r, 100));
    expect(restarts).toBe(0);
  });

  it("gives up after the attempts so the launcher can clean up", async () => {
    const child = sleeper();
    let given: unknown;
    let tries = 0;
    watchDatabase({
      child: () => child,
      restart: async () => {
        tries++;
        throw new Error("lock file exists");
      },
      stopping: () => false,
      giveUp: (e) => (given = e),
      log: () => undefined,
      attempts: 3,
      waitMs: 10,
    });
    child.kill("SIGKILL");
    await until(() => given !== undefined);
    expect(tries).toBe(3);
    expect(String(given)).toContain("lock file exists");
  });
});
