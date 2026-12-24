/**
 * Stand-ins for what the tabs of one browser share (lib/sharedStream.ts): the BroadcastChannel and
 * the Web Locks manager. No network and no listening port: a "tab" is one caller in the same test.
 */

type Listener = ((e: MessageEvent) => void) | null;

/** A BroadcastChannel that reaches every other open channel of the same name, never the sender. */
export class FakeChannel {
  static all: FakeChannel[] = [];
  onmessage: Listener = null;
  closed = false;
  /** A tab whose page hangs: nothing sent to it is handled. */
  deaf = false;
  readonly name: string;
  constructor(name: string) {
    this.name = name;
    FakeChannel.all.push(this);
  }
  postMessage(data: unknown) {
    if (this.closed) throw new Error("channel is closed");
    for (const other of FakeChannel.all) {
      if (other !== this && other.name === this.name && !other.closed && !other.deaf) {
        other.onmessage?.({ data: structuredClone(data) } as MessageEvent);
      }
    }
  }
  close() {
    this.closed = true;
  }
}

const abortError = () => Object.assign(new Error("The lock request was aborted"), { name: "AbortError" });

/** One exclusive lock: first come first served, with `steal` and `signal` as the Web Locks API has them. */
export class FakeLocks {
  private held: { stolen: () => void } | undefined;
  private queue: (() => void)[] = [];
  /** Set to make every request fail, as a browser that refuses the lock does. */
  refuse: Error | undefined;

  get isHeld(): boolean {
    return this.held !== undefined;
  }

  request(_name: string, options: { steal?: boolean; signal?: AbortSignal }, callback: () => unknown): Promise<unknown> {
    if (this.refuse) return Promise.reject(this.refuse);
    return new Promise((resolve, reject) => {
      const grant = () => {
        const lock = { stolen: () => reject(abortError()) };
        this.held = lock;
        void Promise.resolve()
          .then(callback)
          .then(resolve, reject)
          .then(() => {
            if (this.held !== lock) return;
            this.held = undefined;
            this.queue.shift()?.();
          });
      };
      if (options.steal) {
        this.held?.stolen();
        grant();
      } else if (!this.held) {
        grant();
      } else {
        this.queue.push(grant);
        options.signal?.addEventListener("abort", () => {
          const at = this.queue.indexOf(grant);
          if (at < 0) return;
          this.queue.splice(at, 1);
          reject(abortError());
        });
      }
    });
  }
}

/** Gives this test one browser's worth of tabs; returns the lock manager and a way to put things back. */
export function installTabs(): { locks: FakeLocks; restore: () => void } {
  const locks = new FakeLocks();
  const before = Object.getOwnPropertyDescriptor(globalThis, "BroadcastChannel");
  FakeChannel.all = [];
  Object.defineProperty(globalThis, "BroadcastChannel", { value: FakeChannel, configurable: true, writable: true });
  Object.defineProperty(navigator, "locks", { value: locks, configurable: true });
  return {
    locks,
    restore: () => {
      if (before) Object.defineProperty(globalThis, "BroadcastChannel", before);
      else delete (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;
      delete (navigator as { locks?: unknown }).locks;
    },
  };
}

/** Lets granted locks and their callbacks run. */
export async function settleTabs(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}
