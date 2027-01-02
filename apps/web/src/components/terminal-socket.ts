/**
 * The card terminal's one live connection: a WebSocket that carries the shell's output to the screen
 * (binary frames) and what the person types and the screen's size back (small JSON text frames).
 *
 * One socket per terminal, rather than an event stream for output beside a request per few keystrokes:
 * a browser allows only six HTTP connections to a host, shared by every tab, and each open event stream
 * holds one. With a few tabs and terminals open, typing used to wait behind everything else.
 * WebSockets do not draw from that pool, and the input needs no round trip of its own.
 *
 * When the connection drops before the shell ended (the computer slept, the server restarted), it is
 * tried again a few times. Each connection begins with a snapshot of the whole screen (the server keeps
 * one), so the view is reset when it reconnects and nothing is drawn twice.
 */

export interface TerminalSocketEvents {
  /** Connected; `again` is true when this is a reconnection (the view should reset before the snapshot). */
  open(again: boolean): void;
  output(bytes: Uint8Array): void;
  /** A person's input submitted to this socket. The shell has not acknowledged it. */
  submitted?(data: string): void;
  /** The shell ended. No reconnection follows. */
  exit(code: number | null): void;
  /** Something the server refused (a paste too large, a busy shell), in words for the person. */
  note(text: string): void;
  /** The connection could not be made again. */
  lost(): void;
  /** Control Rod is stopping (a restart, an update) and ends the shell. No reconnection follows. */
  stopped(): void;
}

export interface TerminalSocket {
  /**
   * True when submitted or held for first open. A reconnect never replays input. The screen's own
   * answers to the program (a cursor report, focus in or out) go as answers, which never take the
   * typing from another view.
   */
  type(data: string): boolean;
  /** Tells the shell the screen's size (only the latest size is kept while connecting). */
  resize(cols: number, rows: number): void;
  close(): void;
}

/** The most one paste may carry, as the server takes it (card-terminals.ts INPUT_MAX). */
export const TYPE_MAX = 256 * 1024;

/** Said when a paste is over TYPE_MAX: in the server's own words for the same refusal. */
export const TOO_LARGE = "That paste is too large for the terminal. Paste it in parts.";

// Limit both paste volume and per-keystroke overhead. A delayed open after sleep must not
// release stale commands, even when the browser suspended the deadline timer.
const INITIAL_FRAMES = 256;
const INITIAL_WAIT_MS = 10_000;
const NOT_SENT = "Terminal input was not sent. Check the prompt after connecting and type it again.";
const UNCERTAIN = "The connection failed while sending input. Check the shell before typing again.";

const bytes = (s: string) => new TextEncoder().encode(s).length;

/**
 * True for what the screen sends by itself in answer to the program, never typed: cursor position and
 * device reports, focus in and out, and OSC colour answers.
 */
export function isTerminalAnswer(data: string): boolean {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: terminal reports are escape sequences
  return /^(?:\x1b\[\??\d+(?:;\d+)*R|\x1b\[[?>=]?[\d;]*c|\x1b\[[IO]|\x1b\[\??[\d;]*\$y|\x1b\][\d;]*[^\x07\x1b]*(?:\x07|\x1b\\)|\x1bP[^\x1b]*\x1b\\)+$/.test(data);
}

/** Delays before each reconnection attempt. */
export const RECONNECT_MS = [250, 500, 1000, 2000, 4000] as const;

/** The socket's address for a terminal, on the page's own host. */
export function terminalSocketUrl(id: string, location: Pick<Location, "protocol" | "host"> = window.location): string {
  const scheme = location.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${location.host}/terminals/${encodeURIComponent(id)}/socket`;
}

export function connectTerminal(id: string, on: TerminalSocketEvents, make: (url: string) => WebSocket = (u) => new WebSocket(u)): TerminalSocket {
  let ws: WebSocket | undefined;
  let phase: "opening" | "live" | "recovering" | "ended" = "opening";
  let attempt = 0;
  let connections = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let size: [number, number] | undefined;
  let pending: string[] = [];
  let pendingBytes = 0;
  let expires = 0;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let warned = false;

  const clearPending = () => {
    clearTimeout(deadline);
    pending = [];
    pendingBytes = 0;
    expires = 0;
  };
  const finish = () => {
    phase = "ended";
    clearTimeout(timer);
    clearPending();
  };
  // Losing part of a command could let a later Enter run its prefix. Reject the entire
  // unsent batch and block further input until the connection opens.
  const refuse = (message = NOT_SENT) => {
    if (phase === "ended") return false;
    phase = "recovering";
    clearPending();
    if (!warned) {
      warned = true;
      on.note(message);
    }
    return false;
  };

  const send = (socket: WebSocket, msg: object): boolean => {
    if (ws !== socket || phase !== "live" || socket.readyState !== WebSocket.OPEN) return false;
    try {
      socket.send(JSON.stringify(msg));
      return true;
    } catch {
      socket.close();
      return false;
    }
  };
  const submit = (socket: WebSocket, data: string) => {
    const answer = isTerminalAnswer(data);
    if (!send(socket, answer ? { a: data } : { i: data })) return refuse(UNCERTAIN);
    if (!answer) on.submitted?.(data);
    return true;
  };

  const connect = () => {
    if (phase === "ended") return;
    const socket = make(terminalSocketUrl(id));
    ws = socket;
    socket.binaryType = "arraybuffer";
    socket.onopen = () => {
      if (ws !== socket || phase === "ended" || phase === "live") return;
      if (pending.length && Date.now() >= expires) refuse();
      if (ws !== socket) return;
      const batch = pending;
      clearPending();
      phase = "live";
      warned = false;
      attempt = 0;
      on.open(connections++ > 0);
      if (size && !send(socket, { r: size })) {
        if (batch.length) refuse();
        return;
      }
      for (const data of batch) {
        if (!submit(socket, data)) break;
      }
    };
    socket.onmessage = (ev: MessageEvent) => {
      if (ws !== socket || phase === "ended") return;
      // Binary frames are the shell's output (binaryType is arraybuffer); text frames are messages.
      if (typeof ev.data !== "string") return on.output(new Uint8Array(ev.data as ArrayBuffer));
      let msg: { exit?: number | null; note?: string; stopping?: boolean };
      try {
        msg = JSON.parse(String(ev.data)) as typeof msg;
      } catch {
        return;
      }
      if (!msg || typeof msg !== "object") return;
      if (msg.stopping === true) {
        // The server's own end of this shell follows; the restart is the news, not the exit code.
        finish();
        on.stopped();
      } else if ("exit" in msg) {
        finish();
        on.exit(msg.exit ?? null);
      } else if (typeof msg.note === "string") on.note(msg.note);
    };
    socket.onclose = (ev: CloseEvent) => {
      if (ws !== socket || phase === "ended") return;
      ws = undefined;
      phase = "recovering";
      if (pending.length) refuse();
      // The server says the terminal is gone (closed elsewhere, or never this person's): no retry.
      if (ev.code === 4404 || attempt >= RECONNECT_MS.length) {
        finish();
        return on.lost();
      }
      timer = setTimeout(connect, RECONNECT_MS[attempt++]);
    };
  };
  connect();

  return {
    type(data) {
      if (phase === "ended") return false;
      if (phase === "recovering" || (phase === "live" && ws?.readyState !== WebSocket.OPEN)) {
        // Focus and cursor reports are not lost keystrokes.
        return isTerminalAnswer(data) ? false : refuse();
      }
      // Keep both the raw paste limit and the server's larger frame limit after JSON escaping.
      if (data.length > TYPE_MAX || (data.length > TYPE_MAX / 4 &&
        (bytes(data) > TYPE_MAX || bytes(JSON.stringify({ i: data })) > TYPE_MAX * 2))) {
        if (phase === "opening") return refuse();
        on.note(TOO_LARGE);
        return false;
      }
      if (phase === "live" && ws) return submit(ws, data);
      if (!pending.length) {
        expires = Date.now() + INITIAL_WAIT_MS;
        deadline = setTimeout(() => {
          if (phase === "opening") refuse();
        }, INITIAL_WAIT_MS);
      }
      pendingBytes += bytes(data);
      if (pendingBytes > TYPE_MAX || pending.length >= INITIAL_FRAMES || Date.now() >= expires) return refuse();
      pending.push(data);
      return true;
    },
    resize(cols, rows) {
      size = [cols, rows];
      if (ws) send(ws, { r: size });
    },
    close() {
      finish();
      ws?.close(1000);
      ws = undefined;
    },
  };
}
