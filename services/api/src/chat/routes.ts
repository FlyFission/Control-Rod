import { randomBytes, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { EventEmitter } from "node:events";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Db, Tx } from "../db/index.js";
import { command } from "../commands/executor.js";

import { sessionUser } from "../auth.js";
import { activeScrams, enterScramGate } from "../scram.js";
import { Refusal } from "../refusal.js";
import { checked, digest, ollama, prepare, prompt, reject, type Message, type Provider } from "./local.js";
import type { TableCell } from "./revision.js";
import type { Citation } from "./evidence.js";

type Actor = { orgId: string; memberId: string; userName: string };
type Frame = { kind: "stage" | "delta" | "source" | "finished"; text: string; citation?: Citation; state?: string };
type Turn = {
  seats?: string[];
  lookup?: boolean;
  challengeOf?: string;
  turnId: string;
  parentTurnId: string | null;
  model: string;
  question: string;
  depth: string;
  reason: string;
  state: string;
  seq: number;
  answer: string;
  citations: Citation[];
  events: Frame[];
};
type Body = Record<string, unknown>;
export type ChatOptions = { model: string; challenger?: string; provider?: Provider };
function payload(req: FastifyRequest): Body {
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) reject("Expected a JSON object.");
  return req.body as Body;
}
const param = (req: FastifyRequest, k = "id") => checked((req.params as Body)[k], 128);
function missing(): never {
  throw new Refusal(404, "missing", "Chat item unavailable.");
}
function denied(): never {
  throw new Refusal(401, "unauthorized", "Sign in to Chat.");
}
function conflict(reason: string): never {
  throw new Refusal(409, "conflict", reason);
}
const view = ({ events, ...turn }: Turn) => turn;

export function chatRoutes(app: FastifyInstance, db: Db, options: ChatOptions) {
  const generate = options.provider ?? ollama;
  // Signal only after commit. A wake-up carries no content or authority.
  const commits = new EventEmitter();
  const live = new Map<string, AbortController>();
  // Short-lived device access ends with this API process, parent session or explicit revocation.
  const devices = new Map<string, { org: string; member: string; expires: number; session: string }>();
  const write = <T>(fn: (c: Tx) => Promise<T>) => command(db, "chat.private", fn);
  async function actor(req: FastifyRequest, browser = false): Promise<Actor> {
    let session = req.cookies.cr_session;
    const auth = req.headers.authorization;
    if (auth !== undefined) {
      if (browser || req.headers.origin || req.headers.cookie || !auth.startsWith("Bearer ")) denied();
      const device = devices.get(digest(auth.slice(7)));
      if (!device || device.expires <= Date.now()) denied();
      session = device.session;
    }
    if (!session) denied();
    const user = await sessionUser(
      db,
      auth ? Object.assign(Object.create(req) as FastifyRequest, { cookies: { cr_session: session } }) : req,
    );
    if (!user) denied();
    const rows = (
      await db.query(
        "select m.id,m.org_id,m.body->>'status' as status from members m join organizations o on o.id=m.org_id where m.user_name=$1 and o.body->>'status'='active'",
        [user],
      )
    ).rows;
    if (rows.length !== 1 || rows[0].status !== "active") denied();
    const { id: memberId, org_id: orgId } = rows[0];
    if (auth) {
      const device = devices.get(digest(auth.slice(7)));
      if (device?.member !== memberId || device?.org !== orgId) denied();
    }
    return { memberId, orgId, userName: user };
  }
  const scope = (a: Actor) => [a.orgId, a.memberId];
  async function thread(q: Db | Tx, a: Actor, id: string, lock = false) {
    if (
      !(
        await q.query(
          "select id from chat_threads where org=$1 and member=$2 and id=$3" + (lock ? " for update" : ""),
          [...scope(a), id],
        )
      ).rowCount
    )
      missing();
  }
  async function turn(a: Actor, id: string) {
    const row = (
      await db.query<{ payload: Turn }>("select payload from chat_turns where org=$1 and member=$2 and id=$3", [
        ...scope(a),
        id,
      ])
    ).rows[0];
    if (!row) missing();
    return row.payload;
  }
  async function stopped(q: Db | Tx, a: Actor) {
    return (await activeScrams(q)).some((s) => s.org_id === a.orgId);
  }
  async function same(req: FastifyRequest, a: Actor) {
    const current = await actor(req);
    return current.memberId === a.memberId && current.orgId === a.orgId;
  }
  async function save(a: Actor, t: Turn) {
    const result = await write((c) =>
      c.query("update chat_turns set payload=$4 where org=$1 and member=$2 and id=$3 and payload->>'state'='running'", [
        ...scope(a),
        t.turnId,
        t,
      ]),
    );
    if (!result.rowCount && t.state === "running") throw new Error("turn already stopped");
  }
  app.addHook("onSend", async (_req, reply) => {
    reply.header("cache-control", "private, no-store");
  });
  app.addHook("onReady", async () => {
    // The pilot supports one local control plane. Never resubmit an interrupted paid or local run.
    await write((c) =>
      c.query(`update chat_turns set payload=payload || jsonb_build_object('state','interrupted',
      'seq',(payload->>'seq')::integer+1,
      'events',(payload->'events') || '[{"kind":"finished","state":"interrupted","text":"Interrupted"}]'::jsonb)
       where payload->>'state'='running'`),
    );
  });
  app.addHook("onClose", async () => {
    for (const ctrl of live.values()) ctrl.abort();
    devices.clear();
  });
  app.get("/capabilities", async (req) => {
    const a = await actor(req);
    return {
      enabled: true,
      model: options.model,
      challenger: options.challenger,
      actor: a.userName,
      org: a.orgId,
      cost: "local",
      challenge: !!options.challenger && options.challenger !== options.model,
    };
  });
  app.post("/devices", async (req) => {
    const a = await actor(req, true);
    const token = randomBytes(32).toString("hex");
    for (const [k, d] of devices) if (d.expires <= Date.now() || d.member === a.memberId) devices.delete(k);
    devices.set(digest(token), {
      session: req.cookies.cr_session!,
      org: a.orgId,
      member: a.memberId,
      expires: Date.now() + 600000,
    });
    return { token, expiresIn: 600 };
  });
  app.delete("/devices", async (req) => {
    const a = await actor(req, true);
    for (const [k, d] of devices) if (d.member === a.memberId) devices.delete(k);
    return { revoked: true };
  });
  app.post("/threads", async (req) => {
    const a = await actor(req),
      id = randomUUID();
    await write((c) => c.query("insert into chat_threads(org,member,id) values($1,$2,$3)", [...scope(a), id]));
    return { id };
  });
  app.get("/threads", async (req) => {
    const a = await actor(req);
    return {
      threads: (
        await db.query(
          "select id,title from chat_threads where org=$1 and member=$2 order by touched desc limit 100",
          scope(a),
        )
      ).rows,
    };
  });
  app.delete("/threads/:id", async (req) => {
    const a = await actor(req),
      id = param(req);
    return write(async (c) => {
      await thread(c, a, id, true);
      if ((await c.query("select id from chat_turns where thread=$1 and payload->>'state'='running'", [id])).rowCount)
        conflict("Stop the active turn first.");
      await c.query("delete from chat_threads where org=$1 and member=$2 and id=$3", [...scope(a), id]);
      return { deleted: true };
    });
  });
  app.get("/threads/:id", async (req) => {
    const a = await actor(req),
      id = param(req);
    await thread(db, a, id);
    const turns = (
      await db.query(
        "select payload-'events' as item from chat_turns where org=$1 and member=$2 and thread=$3 order by created",
        [...scope(a), id],
      )
    ).rows.map((r) => r.item);
    const proposals = (
      await db.query('select id,title,body,turn_id as "turnId",state from chat_holds where thread=$1', [id])
    ).rows;
    return { id, turns, proposals };
  });
  app.get("/threads/:id/attempts/:key", async (req) => {
    const a = await actor(req);
    const row = (
      await db.query("select id from chat_turns where org=$1 and member=$2 and thread=$3 and request_key=$4", [
        ...scope(a),
        param(req),
        param(req, "key"),
      ])
    ).rows[0];
    return { turnId: row?.id ?? missing() };
  });

  async function run(req: FastifyRequest, a: Actor, t: Turn, messages: Message[], ctrl: AbortController) {
    const emit = async (e: Frame) => {
      if (e.kind !== "finished") ctrl.signal.throwIfAborted();
      if (e.kind === "delta") t.answer += e.text;
      t.events.push(e);
      t.seq = t.events.length;
      await save(a, t);
      commits.emit(t.turnId);
    };
    const timer = setTimeout(() => ctrl.abort(), 120000);
    let checking = false;
    const check = async () => {
      if (!(await same(req, a)) || (await stopped(db, a))) ctrl.abort();
      ctrl.signal.throwIfAborted();
    };
    const poll = setInterval(() => {
      if (checking) return;
      checking = true;
      void check()
        .catch(() => ctrl.abort())
        .finally(() => {
          checking = false;
        });
    }, 250);
    try {
      await check();
      await emit({
        kind: "stage",
        text: t.depth === "quick" ? "Waiting for local model" : "Checking selected passages",
      });
      for (const citation of t.citations) await emit({ kind: "source", text: citation.title, citation });
      if (t.lookup) {
        for (const [i, c] of (t.citations as TableCell[]).entries()) {
          await emit({
            kind: "delta",
            text: (i ? "\n" : "") + "    " + c.rowKey + " · " + c.header + " = " + c.quote + " [" + (i + 1) + "]",
          });
        }
      } else if ((t.depth === "research" || t.depth === "grounded") && !t.citations.length) {
        await emit({
          kind: "delta",
          text: "I couldn't locate support in the selected text. Choose another passage or refine the question.",
        });
      } else {
        await check();
        for (const seat of t.seats ?? [t.model]) {
          await check();
          let received = false;
          let buffer = "",
            last = 0;
          for await (const part of generate(seat, structuredClone(messages), ctrl.signal)) {
            ctrl.signal.throwIfAborted();
            if (/[\u0000\p{Cs}]/u.test(part)) throw new Error("invalid output");
            if (!part) continue;
            if (!received && t.seats)
              buffer += (t.answer ? "\n\n" : "") + "**" + seat + "** · shared local runtime\n\n";
            received = true;
            buffer += part;
            if (t.answer.length + buffer.length > 65536 || t.seq > 4096) throw new Error("limit");
            if (Date.now() - last >= 30 || buffer.length >= 512) {
              await emit({ kind: "delta", text: buffer });
              buffer = "";
              last = Date.now();
            }
          }
          if (buffer) await emit({ kind: "delta", text: buffer });
          if (!received) throw new Error("missing seat");
        }
      }
      await check();
      t.state = t.answer.trim() ? "completed" : "failed";
    } catch {
      t.state = ctrl.signal.aborted ? "cancelled" : "failed";
    } finally {
      clearInterval(poll);
      clearTimeout(timer);
      try {
        await emit({
          kind: "finished",
          state: t.state,
          text: t.state === "failed" ? "Local inference failed. Check the installed model." : "",
        });
      } finally {
        live.delete(t.turnId);
      }
    }
  }
  app.post("/threads/:id/turns", async (req, reply) => {
    const a = await actor(req),
      id = param(req),
      body = payload(req);
    const { question, key, depth, citations, lookup } = prepare(body);
    if (!lookup && !options.model.trim()) conflict("Configure an installed local Chat model first.");
    const fingerprint = digest(JSON.stringify(body));
    const result = await write(async (c) => {
      await enterScramGate(c);
      await thread(c, a, id, true);
      const old = (await c.query("select id,fingerprint from chat_turns where thread=$1 and request_key=$2", [id, key]))
        .rows[0];
      if (old) {
        if (old.fingerprint !== fingerprint) conflict("Request key used with different inputs.");
        return { turnId: old.id as string };
      }
      await c.query("select pg_advisory_xact_lock(hashtext($1))", ["chat:" + a.orgId]);
      if (await stopped(c, a)) conflict("SCRAM is active.");
      const active = (
        await c.query("select member,thread from chat_turns where org=$1 and payload->>'state'='running'", [a.orgId])
      ).rows;
      if (
        active.some((r) => r.thread === id) ||
        active.length >= 4 ||
        active.filter((r) => r.member === a.memberId).length >= 2
      )
        conflict("Wait for an active turn or stop it.");
      const past = (
        await c.query<{ p: Turn }>(
          "select payload-'events' as p from chat_turns where thread=$1 order by created desc limit 201",
          [id],
        )
      ).rows.map((r) => r.p);
      if (past.length >= 200) conflict("Start a new thread.");
      const parent = body.parentTurnId === null ? null : (body.parentTurnId ?? past[0]?.turnId ?? null);
      if (parent !== null && !past.some((p) => p.turnId === parent)) missing();
      const t: Turn = {
        turnId: randomUUID(),
        parentTurnId: parent as string | null,
        model: lookup ? "TSV lookup" : options.model,
        ...(lookup ? { lookup: true } : {}),
        question,
        depth,
        reason: lookup
          ? "Recorded table values. No model call."
          : depth === "quick"
            ? "Conversation"
            : "Selected text only",
        state: "running",
        seq: 0,
        answer: "",
        citations,
        events: [],
      };
      const history: Message[] = [];
      if (depth === "council") {
        if (body.challengeOf || !options.challenger || options.challenger === options.model || !options.model)
          conflict("Two separate installed models are required.");
        if (Array.isArray(body.sources) && body.sources.length && !citations.length)
          reject("No relevant passages for the panel.");
        t.seats = [options.model, options.challenger];
        t.reason = "Two fresh passes with a shared local runtime. No formal review.";
      } else if (body.challengeOf !== undefined) {
        const basis = past.find((p) => p.turnId === body.challengeOf);
        if (!basis || basis.lookup || basis.seats || basis.state !== "completed" || basis.question !== question)
          conflict("Challenge requires an unchanged question.");
        if (!options.challenger || options.challenger === basis.model) conflict("Choose a separate local model.");
        t.challengeOf = basis.turnId;
        t.model = options.challenger;
        t.citations = basis.citations;
        t.depth = basis.depth;
        t.reason = basis.parentTurnId
          ? "Fresh check without history. Context differs."
          : "Blind second pass on original question and passages only";
      } else if (depth === "quick") {
        let next = parent;
        while (next && history.length < 12) {
          const p = past.find((x) => x.turnId === next);
          if (!p || p.state !== "completed" || p.depth !== "quick" || p.challengeOf) break;
          history.unshift(
            { role: "user", content: p.question },
            { role: "assistant", content: p.answer.slice(0, 4096) },
          );
          next = p.parentTurnId;
        }
      }
      await c.query(
        "insert into chat_turns(org,member,thread,id,request_key,fingerprint,payload) values($1,$2,$3,$4,$5,$6,$7)",
        [...scope(a), id, t.turnId, key, fingerprint, t],
      );
      await c.query(
        "update chat_threads set touched=now(),title=case when title='New chat' then left($2,80) else title end where id=$1",
        [id, question],
      );
      return { turnId: t.turnId, t, messages: prompt(question, t.citations, history) };
    });
    if (result.t) {
      const ctrl = new AbortController();
      live.set(result.turnId, ctrl);
      void run(req, a, result.t, result.messages, ctrl).catch(() => app.log.error("Failed to persist chat outcome"));
    }
    return reply.code(202).send({ turnId: result.turnId });
  });
  app.get("/turns/:id", async (req) => view(await turn(await actor(req), param(req))));
  app.post("/turns/:id/cancel", async (req) => {
    const a = await actor(req),
      t = await turn(a, param(req));
    const changed = await write((c) =>
      c.query(
        `update chat_turns set payload=payload || jsonb_build_object(
      'state','cancelled','seq',(payload->>'seq')::integer+1,
      'events',(payload->'events') || '[{"kind":"finished","state":"cancelled","text":"Cancelled"}]'::jsonb)
      where org=$1 and member=$2 and id=$3 and payload->>'state'='running'`,
        [...scope(a), t.turnId],
      ),
    );
    if (changed.rowCount) {
      live.get(t.turnId)?.abort();
      commits.emit(t.turnId);
    }
    return { state: (await turn(a, t.turnId)).state };
  });
  app.get("/turns/:id/events", async (req, reply) => {
    const a = await actor(req),
      id = param(req);
    let after = Number((req.query as Body).after ?? 0);
    let t = await turn(a, id);
    if (!Number.isSafeInteger(after) || after < 0 || after > t.seq) reject("Invalid cursor.");
    async function* frames() {
      let dirty = true;
      let resume: (() => void) | undefined;
      const wake = () => {
        dirty = true;
        resume?.();
      };
      // Subscribe before fetching the first snapshot to avoid losing a fast first delta.
      commits.on(id, wake);
      reply.raw.once("close", wake);
      try {
        while (!reply.raw.destroyed) {
          dirty = false;
          if (!(await same(req, a))) return;
          t = await turn(a, id);
          for (const event of t.events.slice(after)) {
            if (!(await same(req, a))) return;
            yield "data: " + JSON.stringify({ ...event, turnId: id, seq: ++after }) + "\n\n";
          }
          if (t.state !== "running") return;
          if (!dirty && !reply.raw.destroyed) {
            // Periodically recheck identity and durable state even on a stalled socket.
            await new Promise<void>((resolve) => {
              const timer = setTimeout(resolve, 750);
              resume = () => {
                clearTimeout(timer);
                resolve();
              };
            });
            resume = undefined;
          }
        }
      } finally {
        commits.off(id, wake);
        reply.raw.off("close", wake);
      }
    }
    return reply.type("text/event-stream").header("x-accel-buffering", "no").send(Readable.from(frames()));
  });
  app.post("/briefs/:id/proposals", async (req) => {
    const a = await actor(req),
      id = param(req),
      b = payload(req);
    const title = checked(b.title, 256),
      body = checked(b.body, 65536),
      turnId = checked(b.turnId, 128);
    return write(async (c) => {
      await thread(c, a, id, true);
      if (
        !(
          await c.query("select id from chat_turns where thread=$1 and id=$2 and payload->>'state'='completed'", [
            id,
            turnId,
          ])
        ).rowCount
      )
        missing();
      return (
        await c.query(
          `insert into chat_holds(id,thread,turn_id,title,body,digest,state) values($1,$2,$3,$4,$5,$6,'held')
        on conflict(thread,digest) do update set digest=excluded.digest returning id,state`,
          [randomUUID(), id, turnId, title, body, digest(JSON.stringify([turnId, title, body]))],
        )
      ).rows[0];
    });
  });
  app.post("/proposals/:id/withdraw", async (req) => {
    const a = await actor(req);
    return write(
      async (c) =>
        (
          await c.query(
            `update chat_holds set state='withdrawn' where id=$3 and thread in
       (select id from chat_threads where org=$1 and member=$2) returning id,state`,
            [...scope(a), param(req)],
          )
        ).rows[0] ?? missing(),
    );
  });
}
