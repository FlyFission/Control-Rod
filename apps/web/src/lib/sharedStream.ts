/**
 * One live event stream for every tab of this browser and origin (issue #446). Each tab used to
 * hold its own stream, and HTTP/1.1 allows six connections per host, so a seventh tab hung.
 *
 * The tab that holds the Web Lock is the leader: it alone opens the stream and relays every frame
 * to the other tabs over a BroadcastChannel. The browser releases the lock when the leader closes
 * or crashes, and the next tab in the queue becomes leader. A leader that still holds the lock but
 * no longer answers (a hung page) is found by asking: a tab that has heard nothing for
 * LEADER_QUIET_MS pings, and takes the lock if no answer comes within LEADER_REPLY_MS. A new leader
 * opens its stream after the last event id it saw, so the server replays what the handover missed.
 *
 * Without BroadcastChannel or Web Locks a tab opens its own stream, as before.
 */

/** Names both the Web Lock that elects the leader and the BroadcastChannel it relays on. */
export const SHARED_STREAM_NAME = "cr:live-stream";
/** A tab that hears nothing from the leader for this long asks whether it is still there. The server's heartbeat, relayed, comes about every 10 s. */
export const LEADER_QUIET_MS = 20_000;
/** How long the leader has to answer before the asking tab takes over. */
export const LEADER_REPLY_MS = 5_000;

type FrameHandler = (msg: MessageEvent<string>) => void;

type TabMessage =
  | { kind: "frame"; type: string; data?: string; lastEventId?: string }
  | { kind: "ping" | "pong" | "reconnect" };

export interface SharedStreamOptions {
  /** The stream's address, read at every open so a takeover or reconnect resumes after the last event this tab saw. */
  url: () => string;
  /** The last event id this tab saw; the leader gives it to a tab that asks, so a new tab holds a cursor at once. */
  cursor: () => string | undefined;
  /** What to do with each named frame, whether it came from this tab's stream or was relayed by the leader. */
  handlers: Readonly<Record<string, FrameHandler>>;
  /** Ask whichever tab holds the stream to open a fresh one (the Reconnect control). */
  reopen: boolean;
}

export interface SharedStream {
  /** Closes the stream if this tab holds it and tells the other tabs it dropped. Does nothing in a tab that follows. */
  drop: () => void;
  /**
   * Opens a fresh stream if this tab holds it. A tab that follows leaves that to the tab that leads,
   * unless `ask` is set: then it asks the leader once, as the Reconnect control does.
   */
  redial: (ask?: boolean) => void;
  /** Leaves: closes this tab's stream and channel and gives up the lock, so another tab can lead. */
  close: () => void;
}

/** Joins the browser's shared event stream, leading it if no other tab does. */
export function openSharedStream(opts: SharedStreamOptions): SharedStream {
  let source: EventSource | undefined;
  let channel: BroadcastChannel | undefined;
  let release: (() => void) | undefined;
  let watch: ReturnType<typeof setTimeout> | undefined;
  let leading = false;
  let waiting = false;
  let closed = false;
  const leave = new AbortController();

  const connect = () => {
    source?.close();
    const mine = new EventSource(opts.url());
    source = mine;
    for (const [type, handle] of Object.entries(opts.handlers)) {
      mine.addEventListener(type, ((msg: MessageEvent<string>) => {
        channel?.postMessage({ kind: "frame", type, data: msg.data, lastEventId: msg.lastEventId } satisfies TabMessage);
        handle(msg);
      }) as EventListener);
    }
  };

  const watchLeader = () => {
    clearTimeout(watch);
    watch = setTimeout(() => {
      // Arm the reply deadline before asking: an answer that arrives at once re-arms the quiet timer
      // (watchLeader), and must not be overwritten by a deadline set after it.
      watch = setTimeout(() => requestLead(true), LEADER_REPLY_MS);
      channel?.postMessage({ kind: "ping" } satisfies TabMessage);
    }, LEADER_QUIET_MS);
  };

  const lead = () => {
    if (closed) return undefined;
    leading = true;
    clearTimeout(watch);
    connect();
    // The lock is held until this resolves (close) or another tab steals it.
    return new Promise<void>((resolve) => (release = resolve));
  };

  // A plain request waits its turn behind the leader. A stealing request takes the lock from a
  // leader that stopped answering; if several tabs steal at once, the last one keeps it and the
  // others are told (AbortError) and follow again.
  const requestLead = (steal: boolean) => {
    if (!steal) {
      if (waiting) return;
      waiting = true;
    }
    let lost = false;
    navigator.locks
      .request(SHARED_STREAM_NAME, steal ? { steal: true } : { signal: leave.signal }, () => {
        if (!steal) waiting = false;
        return lost ? undefined : lead();
      })
      .catch((err: unknown) => {
        lost = true;
        if (closed) return;
        if ((err as { name?: string } | undefined)?.name === "AbortError") {
          // Another tab took the lock: stop leading and follow it.
          leading = false;
          release = undefined;
          source?.close();
          source = undefined;
          requestLead(false);
          watchLeader();
          return;
        }
        // The browser refused the lock (for example a page without storage access): own stream, as before.
        clearTimeout(watch);
        channel?.close();
        channel = undefined;
        connect();
      });
  };

  const onTabMessage = (e: MessageEvent<TabMessage>) => {
    const m = e.data;
    if (leading) {
      if (m.kind === "reconnect") connect();
      if (m.kind !== "ping") return;
      // An open stream answers as a checkpoint at the leader's cursor, so the asking tab reads live
      // and can resume from there. readyState 1 is OPEN.
      const answer: TabMessage =
        source?.readyState === 1 ? { kind: "frame", type: "checkpoint", lastEventId: opts.cursor() ?? "" } : { kind: "pong" };
      channel?.postMessage(answer);
      return;
    }
    // Only the leader sends frames and pongs; pings and reconnects come from other followers.
    if (m.kind !== "frame" && m.kind !== "pong") return;
    watchLeader();
    if (m.kind === "frame" && Object.hasOwn(opts.handlers, m.type)) {
      opts.handlers[m.type]?.({ data: m.data, lastEventId: m.lastEventId ?? "" } as MessageEvent<string>);
    }
  };

  if (typeof BroadcastChannel !== "undefined" && typeof navigator !== "undefined" && navigator.locks !== undefined) {
    try {
      channel = new BroadcastChannel(SHARED_STREAM_NAME);
    } catch {
      // Blocked (for example a sandboxed page): own stream below.
    }
  }
  if (channel) {
    channel.onmessage = onTabMessage;
    requestLead(false);
    channel.postMessage({ kind: opts.reopen ? "reconnect" : "ping" } satisfies TabMessage);
    watchLeader();
  } else {
    connect();
  }

  return {
    drop: () => {
      if (!source) return;
      source.close();
      source = undefined;
      channel?.postMessage({ kind: "frame", type: "error" } satisfies TabMessage);
    },
    redial: (ask = false) => {
      if (closed) return;
      if (leading || !channel) connect();
      else if (ask) channel.postMessage({ kind: "reconnect" } satisfies TabMessage);
    },
    close: () => {
      closed = true;
      clearTimeout(watch);
      leave.abort();
      source?.close();
      release?.();
      channel?.close();
    },
  };
}
