import { describe, expect, it, vi } from "vitest";
import { eitherSignature } from "./decide.js";
import { TERMINAL_EXPIRED_MESSAGE, TERMINAL_STOPPED_MESSAGE, terminalWaitStore, waitForTerminal } from "./terminalSigning.js";

const answer = { id: "ssh:SHA256:x", response: {} };

describe("waiting for a signature from the terminal", () => {
  it("asks until the terminal has signed, shows the hint meanwhile, and clears it", async () => {
    let n = 0;
    const fetchOne = vi.fn(async () => (++n < 3 ? undefined : { assertion: answer }));
    const p = waitForTerminal("c1", { passkey: true, pollMs: 1, fetchOne });
    expect(terminalWaitStore.get()?.passkey).toBe(true);
    await expect(p).resolves.toEqual(answer);
    expect(fetchOne).toHaveBeenCalledTimes(3);
    expect(fetchOne).toHaveBeenCalledWith("c1");
    expect(terminalWaitStore.get()).toBeNull();
  });

  it("stops when the person presses Stop waiting, and when the prompt runs out", async () => {
    const p = waitForTerminal("c2", { passkey: false, pollMs: 1, fetchOne: async () => undefined });
    terminalWaitStore.get()!.stop();
    await expect(p).rejects.toThrow(TERMINAL_STOPPED_MESSAGE);
    expect(terminalWaitStore.get()).toBeNull();
    await expect(waitForTerminal("c3", { passkey: false, pollMs: 1, patienceMs: 5, fetchOne: async () => undefined })).rejects.toThrow(TERMINAL_EXPIRED_MESSAGE);
  });

  it("keeps asking after a failed request", async () => {
    let n = 0;
    const fetchOne = async () => {
      if (++n === 1) throw new Error("offline");
      return { assertion: answer };
    };
    await expect(waitForTerminal("c4", { passkey: false, pollMs: 1, fetchOne })).resolves.toEqual(answer);
  });
});

describe("passkey or terminal, whichever answers first", () => {
  it("sends the passkey answer and stops the terminal wait", async () => {
    let signal: AbortSignal | undefined;
    const wait = vi.fn((_c: string, o: { passkey: boolean; signal?: AbortSignal }) => {
      signal = o.signal;
      return new Promise<Record<string, unknown>>((_r, reject) => o.signal?.addEventListener("abort", () => reject(new Error("stopped"))));
    });
    const got = await eitherSignature("c", async () => ({ id: "passkey" }), wait as never, () => {});
    expect(got).toEqual({ id: "passkey" });
    expect(signal?.aborted).toBe(true);
    expect(wait.mock.calls[0]![1].passkey).toBe(true);
  });

  it("sends the terminal answer and closes the passkey window", async () => {
    const cancel = vi.fn();
    const got = await eitherSignature("c", () => new Promise(() => {}), (async () => answer) as never, cancel);
    expect(got).toEqual(answer);
    expect(cancel).toHaveBeenCalled();
  });

  it("keeps waiting for the terminal after the passkey window is closed", async () => {
    let release!: (a: Record<string, unknown>) => void;
    const terminal = new Promise<Record<string, unknown>>((r) => (release = r));
    const p = eitherSignature("c", async () => Promise.reject(new Error("cancelled")), (() => terminal) as never, () => {});
    await new Promise((r) => setTimeout(r, 5));
    release(answer);
    await expect(p).resolves.toEqual(answer);
  });

  it("when neither answers, says why the passkey window failed", async () => {
    const stuck = new Error("Your browser's passkey window did not answer in time");
    const p = eitherSignature("c", async () => Promise.reject(stuck), (async () => {
      await new Promise((r) => setTimeout(r, 5));
      throw new Error("Stopped waiting");
    }) as never, () => {});
    await expect(p).rejects.toBe(stuck);
  });

  it("with no passkey here (the desktop window), waits for the terminal alone", async () => {
    const wait = vi.fn(async (_c: string, o: { passkey: boolean }) => ({ passkey: o.passkey }));
    await expect(eitherSignature("c", null, wait as never)).resolves.toEqual({ passkey: false });
  });
});
