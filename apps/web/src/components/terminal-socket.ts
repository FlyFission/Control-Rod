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
   * Sends what the person typed (sent as soon as the connection is open, in order). The screen's own
   * answers to the program (a cursor report, focus in or out) go as answers, which never take the
   * typing from another view.
   */
  type(data: string): void;
  /** Tells the shell the screen's size (only the latest size is kept while connecting). */
  resize(cols: number, rows: number): void;
  close(): void;
}

/** The most one paste may carry, as the server takes it (card-terminals.ts INPUT_MAX). */
export const TYPE_MAX = 256 * 1024;

/** Said when a paste is over TYPE_MAX: in the server's own words for the same refusal. */
export const TOO_LARGE = "That paste is too large for the terminal. Paste it in parts.";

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
  let closed = false;
  let ended = false;
  let attempt = 0;
  let connections = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let typed: string[] = [];
  let size: [number, number] | undefined;

  const send = (msg: object) => {
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  };

  const connect = () => {
    const socket = make(terminalSocketUrl(id));
    ws = socket;
    socket.binaryType = "arraybuffer";
    socket.onopen = () => {
      attempt = 0;
      on.open(connections++ > 0);
      if (size) send({ r: size });
      for (const data of typed) send(isTerminalAnswer(data) ? { a: data } : { i: data });
      typed = [];
    };
    socket.onmessage = (ev: MessageEvent) => {
      // Binary frames are the shell's output (binaryType is arraybuffer); text frames are messages.
      if (typeof ev.data !== "string") return on.output(new Uint8Array(ev.data as ArrayBuffer));
      let msg: { exit?: number | null; note?: string; stopping?: boolean };
      try {
        msg = JSON.parse(String(ev.data)) as typeof msg;
      } catch {
        return;
      }
      if (msg.stopping === true) {
        // The server's own end of this shell follows; the restart is the news, not the exit code.
        if (!ended) on.stopped();
        ended = true;
      } else if ("exit" in msg) {
        if (ended) return;
        ended = true;
        on.exit(msg.exit ?? null);
      } else if (typeof msg.note === "string") on.note(msg.note);
    };
    socket.onclose = (ev: CloseEvent) => {
      if (ws !== socket || closed || ended) return;
      // The server says the terminal is gone (closed elsewhere, or never this person's): no retry.
      if (ev.code === 4404 || attempt >= RECONNECT_MS.length) return on.lost();
      timer = setTimeout(connect, RECONNECT_MS[attempt++]);
    };
  };
  connect();

  return {
    type(data) {
      // A frame over the server's limit closes the socket with nothing said, so a paste that large
      // is refused here, in words, and never sent. (The frame may hold twice TYPE_MAX: escaping.)
      if (data.length > TYPE_MAX / 4 && (bytes(data) > TYPE_MAX || bytes(JSON.stringify({ i: data })) > TYPE_MAX * 2)) {
        return on.note(TOO_LARGE);
      }
      if (ws?.readyState === WebSocket.OPEN) send(isTerminalAnswer(data) ? { a: data } : { i: data });
      else typed.push(data);
    },
    resize(cols, rows) {
      size = [cols, rows];
      send({ r: size });
    },
    close() {
      closed = true;
      clearTimeout(timer);
      ws?.close(1000);
    },
  };
}
