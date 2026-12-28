import { randomBytes, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { EventEmitter } from "node:events";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Ajv2020 } from "ajv/dist/2020.js";
import type { Db, Tx } from "../db/index.js";
import { command } from "../commands/executor.js";

import { admits, hasLaneAuthority } from "../disclosure.js";
import { sessionUser, terminalOwner } from "../auth.js";
import { activeScrams, enterScramGate } from "../scram.js";
import { Refusal } from "../refusal.js";
import { checked, digest, ollama, prepare, prompt, reject, type Message, type Provider } from "./local.js";
import type { TableCell } from "./revision.js";
import type { Citation } from "./evidence.js";

type Actor = { orgId: string; memberId: string; userName: string };
type Frame = { kind: "stage" | "delta" | "source" | "finished"; text: string; citation?: Citation; state?: string };
type Turn = {
  seats?: string[];
  destinations?: string[];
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
export type ChatOptions = {
  model: string;
  challenger?: string;
  provider?: Provider;
  providers?: string[];
  owner?: string;
};
function payload(req: FastifyRequest): Body {
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) reject("Expected a JSON object.");
  return req.body as Body;
}
const param = (req: FastifyRequest, k = "id") => checked((req.params as Body)[k], 128);
function missing(): never {
  throw new Refusal(404, "not-found", "Chat item unavailable.");
}
function denied(): never {
  throw new Refusal(401, "unauthorized", "Sign in to Chat.");
}
function conflict(reason: string): never {
  throw new Refusal(409, "conflict", reason);
}
const view = ({ events, ...turn }: Turn) => turn;

const modelTag = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/:latest$/, "");

export function chatRoutes(app: FastifyInstance, db: Db, configured: ChatOptions, schemas: Ajv2020) {
  // Keep the live routes and the qualification probe consistent about implicit tags.
  const options = { ...configured };
  if (!options.challenger?.trim() || modelTag(options.challenger) === modelTag(options.model))
    delete options.challenger;
  const validateStart = schemas.getSchema("ChatStart.json");
  const validateExchange = schemas.getSchema("ChatExchange.json");
  if (!validateStart || !validateExchange) throw new Error("Regenerate the Chat API contract before starting.");
  const { providers, owner } = options;
  if (
    providers &&
    (!owner ||
      !options.provider ||
      providers.length < 1 ||
      providers.length > 4 ||
      providers[0] !== options.model ||
      providers[1] !== options.challenger ||
      new Set(providers.map((id) => id.split("/")[0])).size !== providers.length ||
      providers.some(
        (id) =>
          !/^(codex|claude|opencode-go\/[a-z0-9][a-z0-9._-]{0,79})$/.test(id) ||
          !admits("public", id.startsWith("opencode-go/") ? "opencode" : id),
      ))
  )
    throw new Error("Invalid subscription Chat configuration.");
  const generate = options.provider ?? ollama;
  // Signal only after commit. A wake-up carries no content or authority.
  const commits = new EventEmitter();
  const live = new Map<string, AbortController>();
  // Short-lived device access ends with this API process, parent session or explicit revocation.
  type Device = { org: string; member: string; expires: number; session: string };
  const devices = new Map<string, Device>();
  const pairing = new Map<string, Device>();
  function revoke(member: string) {
    for (const entries of [devices, pairing]) {
      for (const [k, d] of entries) if (d.expires <= Date.now() || d.member === member) entries.delete(k);
    }
  }
  function writeChat<T>(fn: (c: Tx) => Promise<T>) {
    return command(db, "chat.private", fn);
  }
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
    const a = await principal(req, auth ? session : undefined);
    if (auth) {
      const device = devices.get(digest(auth.slice(7)));
      if (device?.member !== a.memberId || device.org !== a.orgId || device.expires <= Date.now()) denied();
    }
    return a;
  }
  async function principal(req: FastifyRequest, parentSession?: string): Promise<Actor> {
    const user = await sessionUser(
      db,
      parentSession === undefined
        ? req
        : Object.assign(Object.create(req) as FastifyRequest, { cookies: { cr_session: parentSession } }),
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
    if (
      providers &&
      (user !== owner ||
        orgId !== "org_local" ||
        (await terminalOwner(db)) !== user ||
        !(await hasLaneAuthority(db, user)))
    )
      denied();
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
    const result = await writeChat((c) =>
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
    await writeChat((c) =>
      c.query(`update chat_turns set payload=payload || jsonb_build_object('state','interrupted',
      'seq',(payload->>'seq')::integer+1,
      'events',(payload->'events') || '[{"kind":"finished","state":"interrupted","text":"Interrupted"}]'::jsonb)
       where payload->>'state'='running'`),
    );
  });
  app.addHook("onClose", async () => {
    for (const ctrl of live.values()) ctrl.abort();
    devices.clear();
    pairing.clear();
  });
  app.get("/capabilities", async (req) => {
    const a = await actor(req);
    return {
      enabled: true,
      model: options.model,
      challenger: options.challenger,
      actor: a.userName,
      org: a.orgId,
      cost: providers ? "subscription" : "local",
      ...(providers ? { providers } : {}),
      challenge: !!options.challenger && options.challenger !== options.model,
    };
  });
  app.post("/devices", async (req) => {
    const a = await actor(req, true);
    if (req.body !== undefined && Object.keys(payload(req)).length) reject("Expected an empty object.");
    const token = randomBytes(32).toString("hex");
    revoke(a.memberId);
    pairing.set(digest(token), {
      session: req.cookies.cr_session!,
      org: a.orgId,
      member: a.memberId,
      expires: Date.now() + 120000,
    });
    return { token, expiresIn: 120 };
  });
  app.post("/devices/exchange", async (req) => {
    const auth = req.headers.authorization;
    if (!auth || !/^Bearer [0-9a-f]{64}$/.test(auth) || req.headers.origin || req.headers.cookie) denied();
    if (!validateExchange(payload(req))) reject("Expected an empty object.");
    const key = digest(auth.slice(7));
    const pending = pairing.get(key);
    if (!pending || pending.expires <= Date.now()) denied();
    const a = await principal(req, pending.session);
    // No await between checking and consuming. New issuance, revocation or a concurrent
    // exchange during validation must win over this stale request.
    if (
      a.memberId !== pending.member ||
      a.orgId !== pending.org ||
      pending.expires <= Date.now() ||
      pairing.get(key) !== pending ||
      !pairing.delete(key)
    )
      denied();
    const token = randomBytes(32).toString("hex");
    devices.set(digest(token), { ...pending, expires: Date.now() + 600000 });
    return { token, expiresIn: 600 };
  });
  app.delete("/devices", async (req) => {
    const a = await actor(req, true);
    revoke(a.memberId);
    return { revoked: true };
  });
  app.post("/threads", async (req) => {
    const a = await actor(req),
      id = randomUUID();
    await writeChat((c) => c.query("insert into chat_threads(org,member,id) values($1,$2,$3)", [...scope(a), id]));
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
    return writeChat(async (c) => {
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

  async function run(
    req: FastifyRequest,
    a: Actor,
    t: Turn,
    messages: Message[],
    ctrl: AbortController,
    threadId: string,
  ) {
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
        text: t.lookup
          ? "Reading selected cells"
          : t.citations.length || t.depth === "grounded" || t.depth === "research"
            ? "Checking selected passages"
            : t.destinations
              ? "Waiting for " + t.model
              : "Waiting for local model",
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
          if (t.seats)
            await emit({
              kind: "stage",
              text: "Council · " + seat + " · " + (t.seats.indexOf(seat) + 1) + " of " + t.seats.length,
            });
          let received = false;
          let buffer = "",
            last = 0;
          for await (const part of generate(seat, structuredClone(messages), ctrl.signal, threadId)) {
            ctrl.signal.throwIfAborted();
            if (/[\u0000\p{Cs}]/u.test(part)) throw new Error("invalid output");
            if (!part || (!received && !part.trim())) continue;
            if (!received && t.seats)
              buffer +=
                (t.answer ? "\n\n" : "") +
                "**" +
                seat +
                (t.destinations ? "** · subscription\n\n" : "** · shared local runtime\n\n");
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
          text:
            t.state === "failed"
              ? t.destinations
                ? "Subscription failed. Check sign-in, model and plan limits. No fallback."
                : "Local inference failed. Check the installed model."
              : "",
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
    if (!validateStart(body)) reject("Invalid Chat request. Check the selected model, depth, message and sources.");
    const { question, key, depth, citations, lookup } = prepare(body);
    // Schema bounds and types are checked above. A selected seat is never consent for external traffic.
    const destinations = body.destinations as string[] | undefined;
    if (providers && !lookup) {
      if (
        body.parentTurnId === undefined ||
        body.seat !== undefined ||
        !destinations ||
        destinations.some((id) => !providers.includes(id)) ||
        new Set(destinations).size !== destinations.length ||
        (depth === "council" ? destinations.length < 2 : destinations.length !== 1)
      )
        reject("Confirm public data, the branch and each subscription destination.");
    } else if (destinations) reject("Local work does not accept external destinations.");
    const chosen = destinations?.[0] ?? (body.seat === "challenger" ? options.challenger : options.model);
    if (body.seat === "challenger" && (!chosen?.trim() || chosen === options.model))
      conflict("The second local model is unavailable.");
    if (!lookup && !options.model.trim()) conflict("Configure an installed local Chat model first.");
    // Canonical field order for equivalent JSON retries across the two clients.
    // Request array order, absent parents and explicit nulls retain their semantics.
    const fingerprint = digest(
      JSON.stringify(body, [
        "question",
        "requestKey",
        "parentTurnId",
        "depth",
        "sources",
        "title",
        "text",
        "challengeOf",
        "seat",
        "destinations",
      ]),
    );
    const result = await writeChat(async (c) => {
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
        model: lookup ? "TSV lookup" : chosen!,
        ...(lookup ? { lookup: true } : {}),
        ...(destinations ? { destinations } : {}),
        question,
        depth,
        reason: lookup
          ? "Recorded table values. No model call."
          : depth === "quick"
            ? "Conversation · no retrieval"
            : depth === "research"
              ? "Compare selected sources · no web"
              : "Selected passages · no web",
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
        t.seats = destinations ?? [options.model, options.challenger];
        t.reason = destinations
          ? "Independent subscription answers. No shared answers or formal review."
          : "Two fresh passes with a shared local runtime. No formal review.";
      } else if (body.challengeOf !== undefined) {
        const basis = past.find((p) => p.turnId === body.challengeOf);
        if (!basis || basis.lookup || basis.seats || basis.state !== "completed" || basis.question !== question)
          conflict("Challenge requires an unchanged question.");
        if (basis.depth !== "quick" && !basis.citations.length) conflict("No model answer to challenge.");
        if (Boolean(basis.destinations) !== Boolean(destinations)) conflict("Choose a basis in this mode.");
        if (
          providers &&
          (!providers.includes(basis.model) ||
            basis.destinations?.length !== 1 ||
            basis.destinations[0] !== basis.model)
        )
          conflict("The original subscription destination has changed.");
        const alternate = destinations
          ? destinations[0]
          : basis.model === options.model
            ? options.challenger
            : basis.model === options.challenger
              ? options.model
              : undefined;
        if (basis.challengeOf || !alternate || alternate === basis.model)
          conflict(destinations ? "Choose a different subscription." : "Choose a separate local model.");
        t.challengeOf = basis.turnId;
        t.model = alternate;
        t.citations = basis.citations;
        t.depth = basis.depth;
        t.reason = basis.parentTurnId
          ? "Fresh check without history. Context differs."
          : "Blind second pass on original question and passages only";
      } else if (depth !== "quick" && !citations.length) {
        delete t.destinations;
        t.model = "Source check";
        t.reason = "No matching passages. No model call.";
      } else if (depth === "quick") {
        let next = parent;
        while (next && history.length < 12) {
          const p = past.find((x) => x.turnId === next);
          if (
            !p ||
            p.state !== "completed" ||
            p.depth !== "quick" ||
            p.model !== t.model ||
            Boolean(p.destinations) !== Boolean(t.destinations) ||
            (t.destinations && (p.destinations?.length !== 1 || p.destinations[0] !== t.model)) ||
            p.challengeOf
          )
            break;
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
      return { turnId: t.turnId, t, messages: prompt(question, t.citations, history, t.depth) };
    });
    if (result.t) {
      const ctrl = new AbortController();
      live.set(result.turnId, ctrl);
      void run(req, a, result.t, result.messages, ctrl, id).catch(() =>
        app.log.error("Failed to persist chat outcome"),
      );
    }
    return reply.code(202).send({ turnId: result.turnId });
  });
  app.get("/turns/:id", async (req) => view(await turn(await actor(req), param(req))));
  app.post("/turns/:id/cancel", async (req) => {
    const a = await actor(req),
      t = await turn(a, param(req));
    const changed = await writeChat((c) =>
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
    const raw = (req.query as Body).after;
    if (raw !== undefined && (typeof raw !== "string" || !/^\d+$/.test(raw))) reject("Invalid cursor.");
    let after = Number(raw ?? 0);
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
    if (Object.keys(b).some((k) => !["title", "body", "turnId"].includes(k))) reject("Unexpected proposal field.");
    const title = checked(b.title, 256),
      body = checked(b.body, 65536),
      turnId = checked(b.turnId, 128);
    return writeChat(async (c) => {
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
    return writeChat(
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
