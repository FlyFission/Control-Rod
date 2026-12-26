import { describe, expect, it, vi } from "vitest";
import { shouldNotify } from "./notify-policy.js";
import { DesktopNotifier, type NativeNotificationHandle, type NotificationFactory } from "./notifications.js";

function makeFakeFactory(supported = true) {
  const created: Array<{
    options: { title: string; body: string; silent?: boolean };
    show: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
    click: () => void;
  }> = [];

  const factory: NotificationFactory = {
    isSupported: () => supported,
    create: (options) => {
      let onClick: (() => void) | undefined;
      const show = vi.fn();
      const close = vi.fn();
      const handle: NativeNotificationHandle = {
        show,
        close,
        on: (_event, listener) => {
          onClick = listener;
        },
      };
      created.push({
        options,
        show,
        close,
        click: () => onClick?.(),
      });
      return handle;
    },
  };

  return { factory, created };
}

describe("shouldNotify", () => {
  it("suppresses only when the window is focused and activeKey matches eventKey", () => {
    expect(shouldNotify({ windowFocused: true, activeKey: "WP-1", eventKey: "WP-1" })).toBe(false);
  });

  it("notifies when the window is unfocused even if keys match", () => {
    expect(shouldNotify({ windowFocused: false, activeKey: "WP-1", eventKey: "WP-1" })).toBe(true);
    expect(shouldNotify({ windowFocused: false, activeKey: "WP-1", eventKey: "WP-2" })).toBe(true);
    expect(shouldNotify({ windowFocused: false })).toBe(true);
  });

  it("notifies when focused on a different workspace/package or when either key is missing", () => {
    expect(shouldNotify({ windowFocused: true, activeKey: "WP-1", eventKey: "WP-2" })).toBe(true);
    expect(shouldNotify({ windowFocused: true, activeKey: undefined, eventKey: "WP-1" })).toBe(true);
    expect(shouldNotify({ windowFocused: true, activeKey: "WP-1", eventKey: undefined })).toBe(true);
    expect(shouldNotify({ windowFocused: true })).toBe(true);
  });
});

describe("DesktopNotifier keyed notifications and retract", () => {
  it("dismisses only the matching keyed notification on retract", () => {
    const { factory, created } = makeFakeFactory(true);
    const onActivate = vi.fn();
    const notifier = new DesktopNotifier(factory, onActivate);

    expect(notifier.notify({ title: "Needs you: Accept", body: "Open Control Rod.", key: "accept-WP-1" })).toBe(true);
    expect(notifier.notify({ title: "Needs you: Dispute", body: "Open Control Rod.", key: "dispute-WP-2" })).toBe(true);
    expect(created).toHaveLength(2);

    // Retracting an unknown key is a clean no-op.
    expect(notifier.retract("unknown-key")).toBe(false);
    expect(created[0]!.close).not.toHaveBeenCalled();
    expect(created[1]!.close).not.toHaveBeenCalled();

    // Retracting one key closes only its notification.
    expect(notifier.retract("accept-WP-1")).toBe(true);
    expect(created[0]!.close).toHaveBeenCalledOnce();
    expect(created[1]!.close).not.toHaveBeenCalled();

    // Re-retracting the same key is idempotent.
    expect(notifier.retract("accept-WP-1")).toBe(false);
    expect(created[0]!.close).toHaveBeenCalledOnce();

    // close() dismisses any remaining keyed notifications.
    notifier.close();
    expect(created[1]!.close).toHaveBeenCalledOnce();
  });

  it("replaces an existing notification with the same key and closes it on click", () => {
    const { factory, created } = makeFakeFactory(true);
    const onActivate = vi.fn();
    const notifier = new DesktopNotifier(factory, onActivate);

    expect(notifier.notify({ title: "First", body: "Body 1", key: "k1", route: "/inbox" })).toBe(true);
    expect(notifier.notify({ title: "Updated", body: "Body 2", key: "k1", route: "/packages/WP-1" })).toBe(true);
    expect(created[0]!.close).toHaveBeenCalledOnce();
    expect(created[1]!.show).toHaveBeenCalledOnce();

    created[1]!.click();
    expect(onActivate).toHaveBeenCalledWith("/packages/WP-1");
    expect(created[1]!.close).toHaveBeenCalledOnce();
    expect(notifier.retract("k1")).toBe(false);
  });
});
