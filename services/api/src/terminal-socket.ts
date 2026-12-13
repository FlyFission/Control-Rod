// The card terminal's one live connection (a WebSocket; the route is in app.ts, the page's side in
// apps/web/src/components/terminal-socket.ts).
//
// Server to page: a snapshot of the screen, then what the shell prints, as binary frames; `{"exit": code}`
// when the shell ends, then the socket closes (1000); `{"stopping": true}` first when Control Rod is
// stopping (a restart, an update) and ends every shell. Page to server: `{"i": text}` for typing,
// `{"r": [cols, rows]}` for the screen's size, and `{"a": text}` for the view's terminal answering the program
// (never counted as typing). A refusal (a paste too large, a busy shell) comes back as
// `{"note": words}` and the socket stays open. A terminal that is gone closes the socket with 4404, and a
// person who is no longer signed in (signed out, suspended, passkey revoked) closes it with 4401.
import type { WebSocket, WebsocketPluginOptions } from "@fastify/websocket";
import { type CardTerminals, INPUT_MAX, TERMINAL_HIGH_WATER, type TerminalSink, type TerminalViewer, terminalSize } from "./card-terminals.js";
import { Refusal } from "./refusal.js";

/** How often an open socket checks that its person is still signed in. */
export const SIGNED_IN_CHECK_MS = 5000;

/** The largest binary frame sent to a view. */
export const FRAME_MAX = 1024 * 1024;

export function serveTerminalSocket(
  terminals: CardTerminals,
  user: string,
  id: string,
  socket: WebSocket,
  stillSignedIn: () => Promise<boolean> = async () => true,
  checkEveryMs = SIGNED_IN_CHECK_MS,
  who: TerminalViewer = "app",
): void {
  // Bytes handed to the socket and not yet written out: past the high-water mark the shell is paused
  // (card-terminals.ts) until they drain, so a view that cannot keep up never grows memory without end.
  let queued = 0;
  let waiting: (() => void)[] = [];
  const release = () => {
    const due = waiting;
    waiting = [];
    for (const cb of due) cb();
  };
  const open = () => socket.readyState === socket.OPEN;
  const sink: TerminalSink = {
    output: (chunk) => {
      if (!open()) return true;
      // In bounded frames, so a long snapshot fits any reader's message limit.
      for (let at = 0; at < chunk.length; at += FRAME_MAX) {
        const part = chunk.subarray(at, at + FRAME_MAX);
        queued += part.length;
        socket.send(part, { binary: true }, () => {
          queued -= part.length;
          if (queued < TERMINAL_HIGH_WATER) release();
        });
      }
      return queued < TERMINAL_HIGH_WATER;
    },
    exit: (code) => {
      if (!open()) return;
      socket.send(JSON.stringify({ exit: code }));
      socket.close(1000, "ended");
    },
    stopping: () => {
      if (open()) socket.send(JSON.stringify({ stopping: true }));
    },
    note: (text) => {
      if (open()) socket.send(JSON.stringify({ note: text }));
    },
    onceDrain: (cb) => {
      if (!open() || queued < TERMINAL_HIGH_WATER) return cb();
      waiting.push(cb);
    },
  };
  let detach: () => void = () => undefined;
  try {
    detach = terminals.attach(user, id, sink);
  } catch {
    socket.close(4404, "gone");
    return;
  }
  const elsewhere = terminals.typingIn(user, id, sink);
  if (elsewhere) sink.note!(`${elsewhere === "room" ? "The terminal room" : "The app"} is typing here and sets the size. Type here to take it over.`);
  // The session was checked when the socket opened; signing out (here or everywhere), a suspension or a
  // revoked passkey ends it later, and the shell must stop taking this socket's typing then too.
  // One check at a time: a check that fails, or does not answer within the interval, counts as signed
  // out (the socket closes; the page connects again and is checked afresh).
  let signedOut = false;
  let checking: number | null = null;
  const signOut = () => {
    if (signedOut) return;
    signedOut = true;
    if (open()) socket.close(4401, "signed-out");
  };
  const check = setInterval(() => {
    if (checking !== null) {
      if (Date.now() - checking >= checkEveryMs) signOut();
      return;
    }
    checking = Date.now();
    void stillSignedIn().then(
      (ok) => {
        checking = null;
        if (!ok) signOut();
      },
      () => {
        checking = null;
        signOut();
      },
    );
  }, checkEveryMs);
  check.unref?.();
  socket.on("message", (data: Buffer, binary: boolean) => {
    if (signedOut) return;
    try {
      if (binary) throw new Refusal(400, "invalid", "The terminal takes typing as text.");
      const msg = JSON.parse(data.toString()) as { i?: unknown; a?: unknown; r?: unknown };
      if (msg.i !== undefined) terminals.inputFrom(user, id, sink, who, msg.i);
      else if (msg.a !== undefined) terminals.answerFrom(user, id, sink, msg.a);
      else if (Array.isArray(msg.r)) terminals.resizeFrom(user, id, sink, terminalSize(msg.r[0], msg.r[1]));
    } catch (e) {
      if (open()) socket.send(JSON.stringify({ note: e instanceof Refusal ? e.message : "The terminal could not read that message." }));
    }
  });
  socket.on("close", () => {
    clearInterval(check);
    detach();
    release();
  });
}

/**
 * The socket plugin's options: room for the largest paste as JSON, and a close that, like the plugin's
 * own, closes every socket and then the socket server, after the card terminals have told their views
 * that Control Rod is stopping, while the sockets are still open to carry it.
 */
export function socketOptions(terminals: CardTerminals): WebsocketPluginOptions {
  return {
    options: { maxPayload: INPUT_MAX * 2 },
    preClose(done) {
      terminals.announceStop();
      for (const client of this.websocketServer.clients) client.close();
      this.websocketServer.close();
      done();
    },
  };
}
