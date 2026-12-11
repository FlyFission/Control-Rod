import type { ChildProcess } from "node:child_process";

/**
 * Keeps the bundled database running under the control plane. When its process ends while the
 * control plane is not stopping (killed, crashed, out of memory), the database is started again in
 * place: the connection pools reconnect by themselves and the records on disk are intact. If it will
 * not start again, `giveUp` runs so the control plane can exit and the launcher can clean up, rather
 * than answer every request with an error while saying it is running.
 */
export interface DatabaseWatch {
  /** The database's current process, or undefined before it has started. */
  child: () => ChildProcess | undefined;
  /** Starts the database again; rejects if it does not come up. */
  restart: () => Promise<void>;
  /** True once the control plane has begun its own stop; an exit then is expected. */
  stopping: () => boolean;
  /** Called with the last error when every attempt to start again failed. */
  giveUp: (error: unknown) => void;
  log?: (line: string) => void;
  attempts?: number;
  waitMs?: number;
}

export function watchDatabase(watch: DatabaseWatch): void {
  const log = watch.log ?? ((line: string) => console.error(line));
  const attempts = watch.attempts ?? 10;
  const waitMs = watch.waitMs ?? 1000;
  const arm = () => {
    const child = watch.child();
    if (!child) return;
    child.once("close", (code: number | null, signal: NodeJS.Signals | null) => {
      if (watch.stopping()) return;
      log(`The database stopped unexpectedly (${signal ?? `code ${code}`}); starting it again.`);
      void again();
    });
  };
  const again = async () => {
    let last: unknown;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      if (watch.stopping()) return;
      // A database killed a moment ago can leave its workers shutting down for a few seconds.
      await new Promise((r) => setTimeout(r, waitMs));
      if (watch.stopping()) return;
      try {
        await watch.restart();
        log("The database is running again.");
        arm();
        return;
      } catch (error) {
        last = error;
      }
    }
    watch.giveUp(last);
  };
  arm();
}
