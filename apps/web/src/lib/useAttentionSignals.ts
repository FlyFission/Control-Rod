import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import type { AttentionItem, InboxView } from "../api/types.js";
import { notificationKey, desktopBridge, newArrivals, notificationText, notifySupport, readNotifyChoice, titleWithCount } from "./attention.js";
import { opensInPanel } from "./inboxGroups.js";
import { sessionGeneration, stillCurrent } from "./session.js";

/** The parts of the shell's Inbox read the signals use. */
export type InboxRead = { data: InboxView | undefined; isSuccess: boolean; isError: boolean; dataUpdatedAt: number };

const COUNT_PREFIX = /^\(\d+\)\s+/;

interface BrowserQuestions {
  scope: string;
  canNavigate: () => boolean;
  stopped: boolean;
  /** Fresh server read. Null means the viewer changed. */
  read: () => Promise<InboxView | null>;
  open: (id: string) => void;
}

/** A click can only select a card. Never follow a URL from the notification. */
function questionCard(item: AttentionItem): string | undefined {
  const q = item.question;
  const id = item.package_id;
  if (item.kind !== "question" || !q || typeof id !== "string" || !id.trim() ||
      !Number.isInteger(item.package_revision) || q.revision !== item.package_revision ||
      q.package_id !== id || typeof q.run_id !== "string" || !q.run_id.trim() ||
      item.href?.to !== "/packages/$id" || item.href.id !== id || item.href.hash !== "question" ||
      item.scram_id || item.waiting_on || !opensInPanel(item)) return undefined;
  return id;
}

function currentQuestion(key: string, view: InboxView): string | undefined {
  if (view.items.some((i) => i.kind === "scram")) return undefined;
  const matches = view.items.filter((i) => notificationKey(i) === key);
  return matches.length === 1 ? questionCard(matches[0]!) : undefined;
}

/** Takes the notification this tab showed off the screen, in the browser or the desktop app. */
function closeShown(shown: RefObject<Notification | null>, keys: RefObject<ReadonlySet<string>>): void {
  if (shown.current) shown.current.onclick = null;
  shown.current?.close();
  shown.current = null;
  keys.current = new Set();
  void desktopBridge()?.closeNotification?.();
}

/**
 * Keeps the tab title's count in step with what waits on the viewer, and, when they turned it on,
 * shows one browser notification for items that arrive while the tab is hidden (pattern AW1, AW2).
 * Inside the Control Rod desktop app, uses the native OS notification bridge instead.
 *
 * The count shows only after a successful read; after a failed refresh the title drops it rather
 * than show a number that may be stale. The first successful read for a person is the baseline, so
 * opening the app never notifies about work that was already waiting. The notification closes itself
 * once a successful read shows that everything it was about has been handled.
 */
export function useAttentionSignals(user: string | undefined, inbox: InboxRead, onOpenInbox: () => void, browser?: BrowserQuestions): void {
  const base = useRef<string | null>(null);
  const seen = useRef<{ user: string | undefined; keys: Set<string> } | null>(null);
  const open = useRef(onOpenInbox);
  open.current = onOpenInbox;
  const questions = useRef(browser);
  questions.current = browser;
  const pending = useRef<(() => void) | undefined>(undefined);
  // The one notification this tab showed, closed again when the person changes or the shell unmounts
  // (sign-out), so nothing stays up for the next person at this browser.
  const shown = useRef<Notification | null>(null);
  // What that notification was about (notificationKey); empty when none is up.
  const shownKeys = useRef<ReadonlySet<string>>(new Set());

  if (base.current === null && typeof document !== "undefined") base.current = document.title.replace(COUNT_PREFIX, "");

  const fresh = inbox.isSuccess && !inbox.isError && inbox.data !== undefined;
  const count = fresh ? inbox.data!.items.length : undefined;

  useEffect(() => {
    document.title = titleWithCount(base.current ?? "", count);
  }, [count]);

  useEffect(
    () => () => {
      if (base.current !== null) document.title = base.current;
    },
    [],
  );

  useEffect(() => {
    const bridge = desktopBridge();
    if (!bridge?.onOpenInbox) return;
    return bridge.onOpenInbox(() => {
      open.current();
    });
  }, []);

  useLayoutEffect(() => () => {
    pending.current?.();
  }, [user, browser?.scope]);
  useLayoutEffect(() => () => {
    seen.current = null;
    closeShown(shown, shownKeys);
  }, [user]);

  useEffect(() => {
    if (!fresh) return;
    const items = inbox.data!.items;
    const keys = new Set(items.map(notificationKey));
    const before = seen.current;
    seen.current = { user, keys };
    if (before === null || before.user !== user) return;
    if (shownKeys.current.size > 0 && ![...shownKeys.current].some((k) => keys.has(k))) {
      pending.current?.();
      closeShown(shown, shownKeys);
    }
    const arrived = newArrivals(before.keys, items);
    if (arrived.length === 0) return;
    if (!readNotifyChoice(user) || notifySupport() !== "granted") return;
    const bridge = desktopBridge();
    const away = bridge
      ? document.visibilityState === "hidden" || (typeof document.hasFocus === "function" && !document.hasFocus())
      : document.visibilityState === "hidden";
    if (!away) return;
    const text = notificationText(arrived);
    if (text === null) return;
    const about = new Set(arrived.map(notificationKey));
    pending.current?.();
    if (bridge?.notify) {
      shownKeys.current = about;
      void bridge.notify({ title: text.title, body: text.body, route: "/inbox" });
      return;
    }
    try {
      if (shown.current) {
        shown.current.onclick = null;
        shown.current.close();
        shown.current = null;
      }
      const n = new window.Notification(text.title, { body: text.body, tag: "cr-inbox" });
      shown.current = n;
      shownKeys.current = about;
      const generation = sessionGeneration();
      const single = arrived.length === 1 ? arrived[0] : undefined;
      const key = single && questionCard(single) ? notificationKey(single) : undefined;
      n.onclick = () => {
        if (shown.current !== n || !user || !stillCurrent(generation)) return;
        n.onclick = null;
        shown.current = null;
        n.close();
        window.focus();
        const target = questions.current;
        if (target && !target.canNavigate()) return;
        if (!key || !target || target.stopped) {
          open.current();
          return;
        }
        // Focus can itself trigger a refetch. A new notice, navigation or sign-out
        // cancels this request, even if the same viewer subsequently comes back.
        const cancel = () => {
          clearTimeout(timer);
          pending.current = undefined;
        };
        const finish = (id?: string) => {
          if (pending.current !== cancel) return;
          cancel();
          const current = questions.current;
          if (!stillCurrent(generation) || !current?.canNavigate()) return;
          if (id && !current.stopped) current.open(id);
          else open.current();
        };
        const timer = setTimeout(() => finish(), 3000);
        pending.current = cancel;
        void target.read().then((view) => {
          if (pending.current !== cancel) return;
          if (view === null) cancel();
          else finish(currentQuestion(key, view));
        }).catch(() => finish());
      };
    } catch {
      // Some browsers only allow notifications from a service worker; the title count still shows.
    }
    // dataUpdatedAt marks each successful read, so every new read is compared with the one before.
  }, [fresh, inbox.data, inbox.dataUpdatedAt, user]);
}
