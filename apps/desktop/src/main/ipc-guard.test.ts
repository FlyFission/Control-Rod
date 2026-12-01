import { describe, expect, it, vi } from "vitest";
import {
  installIpcSenderGuard,
  validateIpcSender,
  type GuardableIpcMain,
  type GuardedWebContents,
} from "./ipc-guard.js";

function makeWebContents(overrides: Partial<GuardedWebContents> = {}): GuardedWebContents {
  return {
    isDestroyed: () => false,
    getURL: () => "http://127.0.0.1:43110/inbox",
    getType: () => "window",
    hostWebContents: null,
    ...overrides,
  };
}

function makeFakeIpcMain() {
  const handleListeners = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
  const onListeners = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();

  const ipc: GuardableIpcMain = {
    handle(channel, listener) {
      handleListeners.set(channel, listener);
    },
    on(channel, listener) {
      onListeners.set(channel, listener);
      return ipc;
    },
  };

  return { ipc, handleListeners, onListeners };
}

describe("validateIpcSender", () => {
  const isAllowedUrl = (url: string) =>
    url.startsWith("http://127.0.0.1:43110/") || url === "file:///app/renderer/loading.html";

  it("accepts the active main window on an allowed origin", () => {
    const active = makeWebContents();
    expect(validateIpcSender(active, { getActiveWebContents: () => active, isAllowedUrl })).toEqual({
      ok: true,
    });
  });

  it("accepts the active main window on loading.html", () => {
    const active = makeWebContents({ getURL: () => "file:///app/renderer/loading.html" });
    expect(validateIpcSender(active, { getActiveWebContents: () => active, isAllowedUrl })).toEqual({
      ok: true,
    });
  });

  it("rejects missing, destroyed, guest/webview, mismatched, or foreign-origin senders", () => {
    const active = makeWebContents();
    const opts = { getActiveWebContents: () => active, isAllowedUrl };

    expect(validateIpcSender(null, opts)).toEqual({ ok: false, reason: "missing-sender" });
    expect(validateIpcSender(makeWebContents({ isDestroyed: () => true }), opts)).toEqual({
      ok: false,
      reason: "sender-destroyed",
    });
    expect(validateIpcSender(makeWebContents({ getType: () => "webview" }), opts)).toEqual({
      ok: false,
      reason: "guest-webview",
    });
    expect(validateIpcSender(makeWebContents({ hostWebContents: active }), opts)).toEqual({
      ok: false,
      reason: "guest-webview",
    });
    expect(validateIpcSender(makeWebContents(), opts)).toEqual({
      ok: false,
      reason: "sender-mismatch",
    });

    const foreignActive = makeWebContents({ getURL: () => "https://evil.example/phish" });
    expect(
      validateIpcSender(foreignActive, { getActiveWebContents: () => foreignActive, isAllowedUrl }),
    ).toEqual({
      ok: false,
      reason: "disallowed-origin",
    });
  });
});

describe("installIpcSenderGuard", () => {
  it("guards ipcMain.handle and rejects unauthorized or guest WebContents before reaching handler logic", () => {
    const { ipc, handleListeners } = makeFakeIpcMain();
    const active = makeWebContents();
    const onRejected = vi.fn();

    const restore = installIpcSenderGuard(ipc, {
      getActiveWebContents: () => active,
      isAllowedUrl: (url) => url.startsWith("http://127.0.0.1:43110/"),
      onRejected,
    });

    const handler = vi.fn((_event: unknown, arg: string) => `ok:${arg}`);
    ipc.handle("cr:test", handler);

    const registered = handleListeners.get("cr:test")!;
    expect(registered({ sender: active }, "hello")).toBe("ok:hello");
    expect(handler).toHaveBeenCalledTimes(1);

    const guest = makeWebContents({ getType: () => "webview" });
    expect(() => registered({ sender: guest }, "nope")).toThrow(/Rejected IPC invoke on "cr:test": guest-webview/);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(onRejected).toHaveBeenCalledWith("cr:test", "guest-webview");

    restore();
  });

  it("guards ipcMain.on and silently drops messages from unauthorized senders", () => {
    const { ipc, onListeners } = makeFakeIpcMain();
    const active = makeWebContents();
    const onRejected = vi.fn();

    installIpcSenderGuard(ipc, {
      getActiveWebContents: () => active,
      isAllowedUrl: (url) => url.startsWith("http://127.0.0.1:43110/"),
      onRejected,
    });

    const listener = vi.fn();
    ipc.on("cr:ping", listener);

    const registered = onListeners.get("cr:ping")!;
    const stranger = makeWebContents();
    registered({ sender: stranger }, "payload");
    expect(listener).not.toHaveBeenCalled();
    expect(onRejected).toHaveBeenCalledWith("cr:ping", "sender-mismatch");

    registered({ sender: active }, "payload");
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
