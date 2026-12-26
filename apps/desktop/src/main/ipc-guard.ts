// Global IPC sender validation guard for the desktop main process.
// Pure and dependency-injectable so unit tests can verify rejection paths
// without launching Electron.

export interface GuardedWebContents {
  isDestroyed(): boolean;
  getURL(): string;
  getType?: () => string;
  hostWebContents?: unknown;
}

export interface GuardedIpcEvent {
  sender?: GuardedWebContents | null;
}

export interface IpcGuardOptions {
  /** Returns the currently active application window's WebContents, or null if none exists. */
  getActiveWebContents: () => GuardedWebContents | null;
  /** Returns true only for the local Control Rod origin or the packaged loading.html URL. */
  isAllowedUrl: (url: string) => boolean;
  /** Optional hook called whenever an IPC invocation is rejected. */
  onRejected?: (channel: string, reason: string) => void;
}

export type IpcSenderCheckResult =
  | { ok: true }
  | { ok: false; reason: string };

export interface GuardableIpcMain {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handle: (channel: string, listener: (event: any, ...args: any[]) => any) => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  on: (channel: string, listener: (event: any, ...args: any[]) => any) => unknown;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  handleOnce?: (channel: string, listener: (event: any, ...args: any[]) => any) => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  once?: (channel: string, listener: (event: any, ...args: any[]) => any) => unknown;
}

/**
 * Validate that an IPC sender is the active, non-destroyed, non-guest
 * main application WebContents currently loaded on an allowed origin.
 */
export function validateIpcSender(
  sender: GuardedWebContents | null | undefined,
  options: Pick<IpcGuardOptions, "getActiveWebContents" | "isAllowedUrl">,
): IpcSenderCheckResult {
  if (!sender) {
    return { ok: false, reason: "missing-sender" };
  }
  if (sender.isDestroyed()) {
    return { ok: false, reason: "sender-destroyed" };
  }
  if (sender.hostWebContents != null || sender.getType?.() === "webview") {
    return { ok: false, reason: "guest-webview" };
  }

  const active = options.getActiveWebContents();
  if (!active || active.isDestroyed()) {
    return { ok: false, reason: "no-active-window" };
  }
  if (sender !== active) {
    return { ok: false, reason: "sender-mismatch" };
  }

  const url = sender.getURL();
  if (!options.isAllowedUrl(url)) {
    return { ok: false, reason: "disallowed-origin" };
  }

  return { ok: true };
}

/**
 * Wrap `ipc.handle`, `ipc.handleOnce`, `ipc.on`, and `ipc.once` so every
 * registered handler checks `validateIpcSender` before executing.
 *
 * Returns a cleanup function that restores the original methods.
 */
export function installIpcSenderGuard(
  ipc: GuardableIpcMain,
  options: IpcGuardOptions,
): () => void {
  const originalHandle = ipc.handle.bind(ipc);
  const originalOn = ipc.on.bind(ipc);
  const originalHandleOnce = ipc.handleOnce?.bind(ipc);
  const originalOnce = ipc.once?.bind(ipc);

  const wrapInvokeListener = (
    channel: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    listener: (event: any, ...args: any[]) => any,
  ) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (event: GuardedIpcEvent, ...args: any[]) => {
      const check = validateIpcSender(event?.sender, options);
      if (!check.ok) {
        options.onRejected?.(channel, check.reason);
        throw new Error(`Rejected IPC invoke on "${channel}": ${check.reason}`);
      }
      return listener(event, ...args);
    };
  };

  const wrapSendListener = (
    channel: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    listener: (event: any, ...args: any[]) => any,
  ) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (event: GuardedIpcEvent, ...args: any[]) => {
      const check = validateIpcSender(event?.sender, options);
      if (!check.ok) {
        options.onRejected?.(channel, check.reason);
        return undefined;
      }
      return listener(event, ...args);
    };
  };

  ipc.handle = (channel, listener) => {
    originalHandle(channel, wrapInvokeListener(channel, listener));
  };

  ipc.on = (channel, listener) => {
    return originalOn(channel, wrapSendListener(channel, listener));
  };

  if (originalHandleOnce) {
    ipc.handleOnce = (channel, listener) => {
      originalHandleOnce(channel, wrapInvokeListener(channel, listener));
    };
  }

  if (originalOnce) {
    ipc.once = (channel, listener) => {
      return originalOnce(channel, wrapSendListener(channel, listener));
    };
  }

  return () => {
    ipc.handle = originalHandle;
    ipc.on = originalOn;
    if (originalHandleOnce) {
      ipc.handleOnce = originalHandleOnce;
    }
    if (originalOnce) {
      ipc.once = originalOnce;
    }
  };
}
