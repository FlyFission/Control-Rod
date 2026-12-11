// The card terminal's one live connection (a WebSocket; the route is in app.ts, the page's side in
// apps/web/src/components/terminal-socket.ts).
//
// Server to page: a snapshot of the screen, then what the shell prints, as binary frames; `{"exit": code}`
// when the shell ends, then the socket closes (1000); `{"stopping": true}` first when Control Rod is
// stopping (a restart, an update) and ends every shell. Page to server: `{"i": text}` for typing and
// `{"r": [cols, rows]}` for the screen's size. A refusal (a paste too large, a busy shell) comes back as
// `{"note": words}` and the socket stays open. A terminal that is gone closes the socket with 4404.
import type { WebSocket, WebsocketPluginOptions } from "@fastify/websocket";
import { type CardTerminals, INPUT_MAX, TERMINAL_HIGH_WATER, type TerminalSink, terminalSize } from "./card-terminals.js";
import { Refusal } from "./refusal.js";

export function serveTerminalSocket(terminals: CardTerminals, user: string, id: string, socket: WebSocket): void {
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
      queued += chunk.length;
      socket.send(chunk, { binary: true }, () => {
        queued -= chunk.length;
        if (queued < TERMINAL_HIGH_WATER) release();
      });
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
  socket.on("message", (data: Buffer, binary: boolean) => {
    try {
      if (binary) throw new Refusal(400, "invalid", "The terminal takes typing as text.");
      const msg = JSON.parse(data.toString()) as { i?: unknown; r?: unknown };
      if (msg.i !== undefined) terminals.input(user, id, msg.i);
      else if (Array.isArray(msg.r)) terminals.resize(user, id, terminalSize(msg.r[0], msg.r[1]));
    } catch (e) {
      if (open()) socket.send(JSON.stringify({ note: e instanceof Refusal ? e.message : "The terminal could not read that message." }));
    }
  });
  socket.on("close", () => {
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
