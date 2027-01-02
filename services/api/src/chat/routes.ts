import { randomBytes, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { EventEmitter } from "node:events";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Ajv2020 } from "ajv/dist/2020.js";
import type { Db, Tx } from "../db/index.js";
import { command } from "../commands/executor.js";

import { sessionUser, terminalOwner } from "../auth.js";
import { activeScrams, enterScramGate } from "../scram.js";
import { Refusal } from "../refusal.js";
import { ChatFailure, checked, digest, ollama, prepare, prompt, reject, seatPrompt, type Message, type Provider } from "./local.js";
import { asking, keep, LOCAL_TEXT_ROOM, MAX_FILES, pictures, recall, TEXT_ROOM, textFile, TURN_BODY_LIMIT, type Attachment, type FileRef } from "./files.js";
import { council, listen, research, unopened, type Reply, type Step } from "./panel.js";
import { linksIn, modelTag, publicPage, samePage, type Link, type Seat, type Status } from "./seats.js";
import { atDesk, type Desk } from "./desk.js";
import { citedPage, NotFound, openRepo, type Repo, type SourceRead } from "./repo.js";
import { readRunEnd, statusText, workStatus, type WorkSource } from "./work-status.js";
import type { TableCell } from "./revision.js";
import type { Citation } from "./evidence.js";

type Actor = { orgId: string; memberId: string; userName: string };
type Frame = Step | { kind: "source"; text: string; citation: Citation } | { kind: "finished"; text: string; state: string };
type Turn = {
  /** Internal only. Legacy turns and local lookups are private by default. */
  sharedWithCloud?: true;
  seats?: string[];
  web?: true;
  replies?: Reply[];
  links?: Link[];
  files?: FileRef[];
  /** What the person let the assistants look things up in, at the version they all read. */
  about?: { id: string; name: string; branch?: string; commit?: string };
  /** Every look-up made for this answer, in plain words. */
  looked?: string[];
  /** Resolved Git sources for citations, omitted from both public turn projections. */
  sourceReads?: SourceRead[];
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
  detect?: () => Promise<string>;
  /** Everyone at the table, the default first. Without it Chat has the local pair above. */
  seats?: Seat[];
  /** Where Chat reads what is running and which repositories there are. */
  work?: WorkSource;
};
/** How long Chat waits: for the first words (a large model may be loading), between words, and in all. */
const FIRST_WORDS_MS = 180_000;
const NEXT_WORDS_MS = 60_000;
const WHOLE_ANSWER_MS = 720_000;
/** A council or a research report asks several seats, some of them more than once. */
const WHOLE_PANEL_MS = 2_700_000;
/** How long a seat's readiness is trusted. A sign-in made meanwhile shows up at the next look. */
const STATUS_MS = 60_000;
/** How much of the conversation goes along with a question, in characters. */
const HISTORY_CHARS = 24_000;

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
const view = ({ events, sharedWithCloud, sourceReads, ...turn }: Turn) => turn;

/** The whole visible conversation, newest first, as far as it fits. A stopped or failed answer counts
 * with the words it has, so "continue" works. A cloud assistant gets the cloud part of it: private turns
 * are left out, and no cloud answer was ever built on one. */
function earlier(past: Turn[], from: string | null, cloud = false): Turn[] {
  const history: Turn[] = [];
  let next = from;
  let room = HISTORY_CHARS;
  while (next) {
    const p = past.find((x) => x.turnId === next);
    if (!p || p.state === "running") break;
    if (cloud && !p.sharedWithCloud) {
      next = p.parentTurnId;
      continue;
    }
    const answer = p.answer.trim();
    room -= p.question.length + answer.length;
    if (room < 0 && history.length) break;
    if (answer)
      history.unshift({ ...p, answer: answer.length > HISTORY_CHARS ? answer.slice(-HISTORY_CHARS) : answer });
    next = p.parentTurnId;
  }
  return history;
}

export function chatRoutes(app: FastifyInstance, db: Db, configured: ChatOptions, schemas: Ajv2020) {
  // Keep the live routes and the qualification probe consistent about implicit tags.
  const options = { ...configured };
  if (!options.challenger?.trim() || modelTag(options.challenger) === modelTag(options.model))
    delete options.challenger;
  const validateStart = schemas.getSchema("ChatStart.json");
  const validateExchange = schemas.getSchema("ChatExchange.json");
  const validatePlace = schemas.getSchema("ChatFiling.json");
  if (!validateStart || !validateExchange || !validatePlace) throw new Error("Regenerate the Chat API contract before starting.");
  const generate = options.provider ?? ollama;
  const table = options.seats ?? [];
  if (new Set(table.map((s) => s.id)).size !== table.length) throw new Error("Each Chat seat needs its own ID.");
  const known = new Map<string, { at: number; status: Promise<Status> }>();
  function status(seat: Seat): Promise<Status> {
    const seen = known.get(seat.id);
    if (seen && Date.now() - seen.at < STATUS_MS) return seen.status;
    const fresh = seat.status().catch((): Status => ({ ready: false, note: `${seat.name} could not be checked.` }));
    known.set(seat.id, { at: Date.now(), status: fresh });
    // A seat that is not ready is looked at again soon, so signing in is enough.
    void fresh.then((s) => {
      if (!s.ready) known.set(seat.id, { at: Date.now() - STATUS_MS + 5_000, status: fresh });
    });
    return fresh;
  }
  /** Cloud seats run under the owner's own plan, so only the owner may use them. */
  async function seatsFor(a: Actor): Promise<Seat[]> {
    if (!table.some((s) => s.place === "cloud")) return table;
    return (await terminalOwner(db)) === a.userName ? table : table.filter((s) => s.place === "local");
  }
  async function readySeats(a: Actor): Promise<Seat[]> {
    const seats = await seatsFor(a);
    const ready = await Promise.all(seats.map(status));
    return seats.filter((_, i) => ready[i]!.ready);
  }
  /** Exactly the seats that were asked for, in order. A seat that is missing or signed out is never swapped. */
  async function chooseSeats(a: Actor, body: Body, depth: string): Promise<Seat[]> {
    const allowed = await seatsFor(a);
    const ready = await readySeats(a);
    // The terminal knows the first two that are ready as its own model and the other one.
    const pair = ready.slice(0, 2);
    // A stale client must not turn a formerly local request into a subscription call.
    if (!body.seats && ready.some((s) => s.place === "cloud"))
      conflict("Choose assistants by name. Update or refresh Chat before sending.");
    if (body.challengeOf !== undefined) {
      if (body.web || body.challenge) conflict("A second opinion takes no web or panel options.");
      const basis = await turn(a, checked(body.challengeOf, 128));
      const other = pair.some((s) => s.name === basis.model) ? pair.find((s) => s.name !== basis.model) : undefined;
      if (!other) conflict("A second opinion needs another assistant that is ready.");
      const requested = body.seats as string[] | undefined;
      if (requested && (requested.length !== 1 || requested[0] !== other.id))
        conflict("The second assistant changed. Refresh and confirm the recipient again.");
      if (other.place === "cloud" && !basis.sharedWithCloud)
        conflict("This answer was private. Start a new question to share text with a cloud assistant.");
      return [other];
    }
    if (body.seat !== undefined) {
      if (body.seats) conflict("Choose assistants one way.");
      return [pair[body.seat === "challenger" ? 1 : 0] ?? conflict("That assistant is not ready.")];
    }
    const wanted = body.seats as string[] | undefined;
    let seats: Seat[];
    if (wanted) {
      seats = wanted.map((id) => {
        const seat = allowed.find((s) => s.id === id) ?? conflict("That assistant is not available here.");
        if (!ready.includes(seat)) conflict(`${seat.name} is not ready. Open Settings in Chat to see what it needs.`);
        return seat;
      });
    } else {
      seats = depth === "council" || depth === "deep" ? ready.slice(0, 4) : ready.slice(0, 1);
    }
    if (!seats.length) conflict("No assistant is ready yet. Sign in to one, or start a local model.");
    if (depth === "council") {
      if (seats.length < 2) conflict("Council needs at least two assistants that are ready.");
    } else if (depth === "deep") {
      if (!seats.some((s) => s.web)) conflict("Deep research needs an assistant that can search the web.");
    } else {
      if (seats.length > 1) conflict("Choose Council to ask more than one assistant.");
      if (body.web && !seats[0]!.web) conflict(`${seats[0]!.name} cannot search the web. Choose another assistant or turn web search off.`);
    }
    if (body.challenge && depth !== "council") conflict("The second round belongs to Council.");
    if (Array.isArray(body.pictures) && body.pictures.length) {
      if (depth === "deep") conflict("Deep research reads text only. Ask about the picture in Chat or Council first.");
      const blind = seats.filter((s) => !s.pictures);
      if (blind.length) conflict(`${blind.map((s) => s.name).join(" and ")} cannot see pictures here. Choose another assistant or remove the picture.`);
    }
    return seats;
  }
  /** Control Rod's own record, and the git repositories in the owner's Repo folders. Paths stay on the server. */
  const WORK = "work";
  const placeId = (path: string) => "repo-" + digest(path).slice(0, 24);
  /** What is running and what is in a repository belong to the person this computer is set up for. */
  async function own(a: Actor): Promise<WorkSource> {
    if (!options.work || (await terminalOwner(db)) !== a.userName) throw new Refusal(403, "forbidden", "Only the owner of this computer can look into its work from Chat.");
    return options.work;
  }
  async function pickedRepo(a: Actor, id: string) {
    const repos = (await (await own(a)).repos(a.orgId)).filter((r) => r.kind === "git");
    return repos.find((r) => placeId(r.path) === id) ?? conflict("That repository is no longer in your Repo folders. Choose another.");
  }
  /** Opens what was picked, at the version everyone asked will read. */
  async function deskFor(a: Actor, id: string): Promise<{ desk: Desk; about: NonNullable<Turn["about"]> }> {
    const source = await own(a);
    const picked = id === WORK ? undefined : await pickedRepo(a, id);
    const status = async () => ({ did: "Checked what is running", text: statusText(await workStatus(db, source, a, picked)) });
    const shared = { status, readRunEnd: (run: string) => readRunEnd(db, a.orgId, run) };
    if (!picked)
      return { desk: { ...shared, about: "The person's work in Control Rod is open: the cards agents work on, their runs, and open pull requests." }, about: { id, name: "My work" } };
    const repo: Repo = await openRepo(picked.name, picked.path, picked.folder_path).catch((error: unknown) =>
      conflict(error instanceof NotFound ? error.message : `${picked.name} could not be read just now.`));
    const at = `${repo.branch ? `branch ${repo.branch}, ` : ""}commit ${repo.commit.slice(0, 12)}`;
    return {
      desk: { ...shared, repo, sourceReads: [], about: `The repository ${repo.name}${repo.github ? ` (GitHub ${repo.github})` : ""} is open for reading at ${at}.` },
      about: { id, name: repo.name, commit: repo.commit, ...(repo.branch ? { branch: repo.branch } : {}) },
    };
  }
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
    if (table.length) {
      const seats = await seatsFor(a);
      const states = await Promise.all(seats.map(status));
      const ready = seats.filter((_, i) => states[i]!.ready);
      return {
        enabled: true,
        model: ready[0]?.name ?? "",
        ...(ready[1] ? { challenger: ready[1].name } : {}),
        actor: a.userName,
        org: a.orgId,
        cost: ready.some((s) => s.place === "cloud") ? "subscription" : "local",
        challenge: ready.length > 1,
        ...(options.work && (await terminalOwner(db)) === a.userName ? { work: true } : {}),
        seats: seats.map((s, i) => ({ id: s.id, name: s.name, by: s.by, place: s.place, web: s.web, ...(s.pictures ? { pictures: true } : {}), ...(s.room ? { room: s.room } : {}), ...states[i]! })),
      };
    }
    // No model was named: use one that is installed. Asked again until there is one, so that
    // starting the model server is enough.
    if (!options.model.trim() && options.detect) options.model = await options.detect().catch(() => "");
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
          "select id,title,place from chat_threads t where org=$1 and member=$2 and exists(select 1 from chat_turns where thread=t.id) order by touched desc limit 100",
          scope(a),
        )
      ).rows.map(({ place, ...t }) => (place ? { ...t, place } : t)),
    };
  });
  app.put("/threads/:id/place", async (req) => {
    const a = await actor(req),
      id = param(req),
      place = payload(req);
    if (!validatePlace(place)) reject("Name the mode, and the project and request if there are any.");
    const { project, origin } = place as { project?: string; origin?: { thread: string; turn: string } };
    return writeChat(async (c) => {
      await thread(c, a, id, true);
      const { rows } = await c.query("select place from chat_threads where id=$1", [id]);
      if (rows[0].place) return rows[0].place;
      if (project && !(await c.query("select id from projects where id=$1 and org_id=$2", [project, a.orgId])).rowCount) missing();
      if (origin) {
        if (origin.thread === id) reject("A chat cannot be its own side chat.");
        const asked = await c.query("select id from chat_turns where org=$1 and member=$2 and thread=$3 and id=$4", [
          ...scope(a), origin.thread, origin.turn,
        ]);
        if (!asked.rowCount) missing();
      }
      await c.query("update chat_threads set place=$2 where id=$1", [id, place]);
      return place;
    });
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
        "select payload-'events'-'sharedWithCloud'-'sourceReads' as item from chat_turns where org=$1 and member=$2 and thread=$3 order by created",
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
    panel?: { seats: Seat[]; asks: Message; history: Message[]; challenge: boolean },
  ) {
    const moved = new Set<string>();
    // A document sent whole or a picture. Without one, a question about a text needs a passage that matches.
    const given = !!panel && (!!panel.asks.images || panel.asks.content !== t.question);
    // Several seats write at once. One line at a time keeps the record in order.
    let line: Promise<void> = Promise.resolve();
    const emit = (e: Frame) => {
      const next = line.then(() => write(e));
      line = next.catch(() => undefined);
      return next;
    };
    const write = async (e: Frame) => {
      if (e.kind !== "finished") ctrl.signal.throwIfAborted();
      if (e.kind === "link") {
        if (!publicPage(e.link.url) || e.link.url.length > 2048) return;
        t.links ??= [];
        const page = samePage(e.link.url);
        if (t.links.length >= 200 || moved.has(page) || t.links.some((l) => samePage(l.url) === page)) return;
        t.links.push(e.link);
      }
      if (e.kind === "look") {
        t.looked ??= [];
        const name = e.seat === undefined ? "" : t.replies?.find((r) => r.seat === e.seat)?.name;
        if (t.looked.length < 400) t.looked.push((name ? `${name}: ` : "") + e.text);
      }
      if (e.kind === "delta" || e.kind === "challenge") {
        const reply = e.seat === undefined ? undefined : t.replies?.find((r) => r.seat === e.seat);
        if (e.kind === "challenge") {
          if (reply) reply.challenge = e.text;
        } else if (reply) reply.text += e.text;
        else t.answer += e.text;
      }
      t.events.push(e);
      t.seq = t.events.length;
      await save(a, t);
      commits.emit(t.turnId);
    };
    let timer: NodeJS.Timeout | undefined;
    const within = (ms: number, message: string) => {
      clearTimeout(timer);
      timer = setTimeout(() => ctrl.abort(new ChatFailure(message)), ms);
    };
    const deadline = setTimeout(
      () => ctrl.abort(new ChatFailure("The answer took too long and was stopped. Ask it to continue.")),
      t.replies ? WHOLE_PANEL_MS : WHOLE_ANSWER_MS,
    );
    let failure = panel ? "The answer failed. Try again." : "Local inference failed. Check the installed model.";
    let checking = false;
    let misses = 0;
    const check = async () => {
      if (!(await same(req, a)) || (await stopped(db, a))) ctrl.abort();
      ctrl.signal.throwIfAborted();
    };
    const poll = setInterval(() => {
      if (checking) return;
      checking = true;
      void check()
        .then(() => {
          misses = 0;
        })
        // A brief database pause does not end an answer. Five seconds without a check does.
        .catch((error: unknown) => {
          // Signed out, revoked or stopped: end at once.
          if (error instanceof Refusal || ctrl.signal.aborted) ctrl.abort();
          else if (++misses >= 20) ctrl.abort(new ChatFailure("Control Rod could not reach its database. Retry."));
        })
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
            : panel
              ? "Waiting for " + panel.seats.map((s) => s.name).join(", ")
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
      } else if ((t.depth === "research" || t.depth === "grounded") && !t.citations.length && !given) {
        await emit({
          kind: "delta",
          text: "I couldn't locate support in the selected text. Choose another passage or refine the question.",
        });
      } else if (panel) {
        await check();
        const at = { signal: ctrl.signal, emit, replies: t.replies ?? [], moved };
        if (t.depth === "council")
          await council(at, panel.seats, {
            question: panel.asks,
            messages,
            citations: t.citations,
            web: !!t.web,
            challenge: panel.challenge,
          });
        else if (t.depth === "deep")
          await research(at, panel.seats, { question: panel.asks.content, history: panel.history, citations: t.citations });
        else {
          const found = new Set<string>();
          const answer = await listen(panel.seats[0]!, messages, !!t.web, ctrl.signal, {
            text: (text) => emit({ kind: "delta", text }),
            stage: (text) => emit({ kind: "stage", text }),
            link: (link) => emit({ kind: "link", text: link.title, link }),
            moved: (url) => void moved.add(samePage(url)),
            looked: (text, links) => {
              for (const l of links) found.add(samePage(l.url));
              return emit({ kind: "look", text });
            },
          });
          const note = unopened(panel.seats[0]!, !!t.web, answer, found);
          if (note) await emit({ kind: "delta", text: note });
        }
        // Sources are the pages reported by the seat, and any it linked in its answer.
        if (t.web || t.depth === "deep")
          for (const link of linksIn([t.answer, ...(t.replies ?? []).flatMap((r) => [r.text, r.challenge ?? ""])].join("\n")))
            await emit({ kind: "link", text: link.title, link });
        // One seat may have listed a page before another found that it leads elsewhere.
        if (t.links) t.links = t.links.filter((l) => !moved.has(samePage(l.url)));
      } else {
        await check();
        for (const seat of t.seats ?? [t.model]) {
          await check();
          if (t.seats)
            await emit({ kind: "stage", text: "Council · " + seat + " · " + (t.seats.indexOf(seat) + 1) + " of 2" });
          let received = false;
          within(FIRST_WORDS_MS, "The model did not start answering in three minutes. Check the model server, then retry.");
          let buffer = "",
            last = 0;
          for await (const part of generate(seat, structuredClone(messages), ctrl.signal)) {
            ctrl.signal.throwIfAborted();
            within(NEXT_WORDS_MS, "The model stopped partway through. Retry, or ask it to continue.");
            if (/[\u0000\p{Cs}]/u.test(part)) throw new Error("invalid output");
            if (!part || (!received && !part.trim())) continue;
            if (!received && t.seats)
              buffer += (t.answer ? "\n\n" : "") + "**" + seat + "** · shared local runtime\n\n";
            received = true;
            buffer += part;
            if (t.answer.length + buffer.length > 65536 || t.seq > 4096) throw new Error("limit");
            // Every part is saved with the whole answer, so a long answer is saved less often.
            if (Date.now() - last >= (t.seq < 300 ? 30 : t.seq < 1000 ? 100 : 250) || buffer.length >= 512) {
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
    } catch (error) {
      const cause: unknown = ctrl.signal.aborted ? ctrl.signal.reason : error;
      if (cause instanceof ChatFailure) failure = cause.message;
      t.state = ctrl.signal.aborted && !(cause instanceof ChatFailure) ? "cancelled" : "failed";
      if (t.state === "failed") {
        t.reason = failure;
        app.log.warn({ turn: t.turnId, model: t.model, cause: (cause as Error)?.message }, "Chat answer failed");
      }
    } finally {
      clearInterval(poll);
      clearTimeout(timer);
      clearTimeout(deadline);
      try {
        await emit({
          kind: "finished",
          state: t.state,
          text: t.state === "failed" ? failure : "",
        });
      } finally {
        live.delete(t.turnId);
      }
    }
  }
  app.post("/threads/:id/turns", { bodyLimit: TURN_BODY_LIMIT, onRequest: async (req) => void (await actor(req)) }, async (req, reply) => {
    const a = await actor(req),
      id = param(req),
      body = payload(req);
    if (!validateStart(body)) reject("Invalid Chat request. Check the selected model, depth, message and sources.");
    const { question, key, depth, citations: found, sources, long, lookup } = prepare(body, table.length > 0);
    const seen = pictures(body.pictures);
    if (seen.length && body.challengeOf !== undefined) reject("Challenge cannot add new evidence.");
    if (seen.length && !table.length) conflict("The local model reads text only.");
    const seats = table.length && !lookup ? await chooseSeats(a, body, depth) : undefined;
    if (!table.length && (body.seats !== undefined || body.web || body.challenge || depth === "deep"))
      conflict("Set up a seat for this first.");
    if (body.about !== undefined && (!seats || body.challengeOf !== undefined || depth === "deep")) conflict("Repositories and work status are for Chat and Council.");
    // What is read here may hold instructions someone else wrote. Without the web there is nowhere for it to be sent.
    if (body.about !== undefined && body.web) conflict("Turn web search off to look into your work or a repository.");
    // Assistants with room read a long text whole. A model on this computer gets the passages that match.
    const roomy = !!seats?.every((s) => s.place === "cloud");
    const documents: Attachment[] = roomy && long ? sources.map(textFile) : [];
    const citations = documents.length ? [] : found;
    // The assistant that takes the least sets the limit, so nobody answers from half a document.
    const least = seats?.reduce((a, b) => ((b.room ?? TEXT_ROOM) < (a.room ?? TEXT_ROOM) ? b : a));
    const most = least?.room ?? TEXT_ROOM;
    const carried = documents.length ? sources.reduce((n, s) => n + (least?.room ? Buffer.byteLength(s.text) : s.text.length), 0) : 0;
    if (carried > most) conflict(`${least!.name} reads about ${Math.round(most / 2000)} pages at a time. Choose another assistant or attach fewer pages.`);
    const attached = lookup ? [] : [...sources.map(textFile), ...seen];
    const chosen = seats ? seats.map((s) => s.name).join(", ") : body.seat === "challenger" ? options.challenger : options.model;
    if (!seats && body.seat === "challenger" && (!chosen?.trim() || chosen === options.model))
      conflict("The second local model is unavailable.");
    if (!seats && !lookup && !options.model.trim()) conflict("Configure an installed local Chat model first.");
    // Canonical field order for equivalent JSON retries across the two clients.
    // Request array order, absent parents and explicit nulls retain their semantics.
    const fingerprint = digest(
      JSON.stringify(body, [
        "question",
        "requestKey",
        "parentTurnId",
        "depth",
        "sources",
        "pictures",
        "type",
        "data",
        "title",
        "text",
        "challengeOf",
        "seat",
        "seats",
        "web",
        "challenge",
        "about",
      ]),
    );
    const open = body.about === undefined ? undefined : await deskFor(a, body.about as string);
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
      if (active.some((r) => r.thread === id)) conflict("This conversation is still being answered. Wait for it or stop it.");
      // Research takes minutes. A person can run it beside a council and still ask something small.
      if (active.length >= 6 || active.filter((r) => r.member === a.memberId).length >= 3)
        conflict("Three answers are already running. Wait for one or stop it.");
      const past = (
        await c.query<{ p: Turn }>(
          "select payload-'events' as p from chat_turns where thread=$1 order by created desc limit 201",
          [id],
        )
      ).rows.map((r) => r.p);
      if (past.length >= 200) conflict("Start a new thread.");
      const parent =
        body.parentTurnId === null ? null : ((body.parentTurnId as string | undefined) ?? past[0]?.turnId ?? null);
      if (parent !== null && !past.some((p) => p.turnId === parent)) missing();
      const t: Turn = {
        turnId: randomUUID(),
        parentTurnId: parent,
        ...(seats?.some((s) => s.place === "cloud") ? { sharedWithCloud: true as const } : {}),
        model: lookup ? "TSV lookup" : chosen!,
        ...(lookup ? { lookup: true } : {}),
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
        ...(open ? { about: open.about } : {}),
        ...(open?.desk.sourceReads ? { sourceReads: open.desk.sourceReads } : {}),
        events: [],
      };
      let history: Message[] = [];
      let asks = asking(question, [...documents, ...seen]);
      const sees = !!seats?.every((s) => s.pictures);
      const room = {
        text: depth === "deep" ? 0 : roomy ? most - carried : LOCAL_TEXT_ROOM,
        ...(least?.room ? { bytes: true } : {}),
        images: sees && depth !== "deep" ? MAX_FILES - seen.length : 0,
      };
      if (seats && body.challengeOf !== undefined) {
        const basis = past.find((p) => p.turnId === body.challengeOf);
        if (!basis || basis.lookup || basis.seats || basis.challengeOf || basis.state !== "completed" || basis.question !== question)
          conflict("A second opinion needs a finished answer to the same question.");
        if (!sees && basis.files?.some((f) => f.kind === "image")) conflict(`${seats[0]!.name} cannot see the picture in this question.`);
        // The same files as the first assistant had. Text already quoted as passages is not sent twice.
        const files = basis.files?.filter((f) => f.kind === "image" || !basis.citations.length);
        if (files?.length) {
          asks = (await recall(c, [{ question, answer: "", files }], {
            ...room,
            onMissing: () => conflict("This assistant cannot read all the original attachments. Choose another assistant."),
          }))[0]!;
          // Sibling branches do not traverse the basis. Reuse its same-thread references
          // so follow-ups see exactly the files passed to this assistant, without copying bytes.
          t.files = files;
        }
        t.challengeOf = basis.turnId;
        t.citations = basis.citations;
        t.depth = basis.depth;
        t.reason = "Second opinion, without the first answer";
        // What was attached stays with this answer too, so a follow-up to it can still be about the file.
        if (basis.files?.length) t.files = basis.files;
      } else if (seats) {
        // One assistant is named by the model field. More than one is a panel.
        if (depth === "council" || depth === "deep") t.seats = seats.map((s) => s.id);
        const web = depth === "deep" || (body.web === true && seats.some((s) => s.web));
        if (web) t.web = true;
        if (depth === "council" || depth === "deep") t.replies = [];
        t.reason = depth === "council" ? "Council" : depth === "deep" ? "Deep research" : web ? "Web search on" : "";
        history = await recall(c, earlier(past, parent, !!t.sharedWithCloud), room);
      } else if (depth === "council") {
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
        if (basis.depth !== "quick" && !basis.citations.length) conflict("No model answer to challenge.");
        const alternate =
          basis.model === options.model
            ? options.challenger
            : basis.model === options.challenger
              ? options.model
              : undefined;
        if (basis.challengeOf || !alternate || alternate === basis.model) conflict("Choose a separate local model.");
        t.challengeOf = basis.turnId;
        t.model = alternate;
        t.citations = basis.citations;
        t.depth = basis.depth;
        t.reason = basis.parentTurnId
          ? "Fresh check without history. Context differs."
          : "Blind second pass on original question and passages only";
      } else if (depth !== "quick" && !citations.length) {
        t.model = "Source check";
        t.reason = "No matching passages. No model call.";
      } else if (depth === "quick") {
        history = await recall(c, earlier(past, parent), room);
      }
      await c.query(
        "insert into chat_turns(org,member,thread,id,request_key,fingerprint,payload) values($1,$2,$3,$4,$5,$6,$7)",
        [...scope(a), id, t.turnId, key, fingerprint, t],
      );
      if (attached.length) {
        t.files = await keep(c, id, t.turnId, attached);
        await c.query("update chat_turns set payload=$2 where id=$1", [t.turnId, t]);
      }
      await c.query(
        "update chat_threads set touched=now(),title=case when title='New chat' then left($2,80) else title end where id=$1",
        [id, question],
      );
      return {
        turnId: t.turnId,
        t,
        history,
        asks,
        messages: seats
          ? seatPrompt(asks, t.citations, history, { council: depth === "council", web: !!t.web, desk: !!open })
          : prompt(question, t.citations, history, t.depth),
      };
    });
    if (result.t) {
      const ctrl = new AbortController();
      live.set(result.turnId, ctrl);
      const panel = seats && { seats: open ? seats.map((s) => atDesk(s, open.desk)) : seats, asks: result.asks, history: result.history, challenge: body.challenge === true };
      void run(req, a, result.t, result.messages, ctrl, panel).catch(() => app.log.error("Failed to persist chat outcome"));
    }
    return reply.code(202).send({ turnId: result.turnId });
  });
  app.get("/places", async (req) => {
    const a = await actor(req);
    if (!options.work || (await terminalOwner(db)) !== a.userName) return { places: [] };
    const repos = (await options.work.repos(a.orgId)).filter((r) => r.kind === "git").slice(0, 200);
    return { places: [{ id: WORK, name: "My work", kind: "work" }, ...repos.map((r) => ({ id: placeId(r.path), name: r.name, kind: "repo" }))] };
  });
  app.get("/status", async (req) => {
    const a = await actor(req);
    return workStatus(db, await own(a), a);
  });
  /** The lines behind a `path:line` in an answer, at the version the assistants read. */
  app.get("/turns/:id/page", async (req) => {
    const a = await actor(req);
    const { about, looked, sourceReads } = await turn(a, param(req));
    if (!about?.commit) missing();
    const { path, line } = req.query as Body;
    if (line !== undefined && (typeof line !== "string" || !/^[1-9]\d{0,8}$/.test(line))) reject("Invalid line.");
    const at = Number(line ?? 1);
    const picked = await pickedRepo(a, about.id);
    try {
      const repo: Repo = { name: picked.name, path: picked.path, root: picked.folder_path, branch: "", commit: about.commit, github: null };
      return await citedPage(repo, checked(path, 4096), at, sourceReads, looked ?? []);
    } catch (error) {
      if (error instanceof NotFound) throw new Refusal(404, "not-found", error.message);
      throw error;
    }
  });
  app.get("/files/:id", async (req, reply) => {
    const a = await actor(req);
    const row = (
      await db.query<{ body: Buffer }>(
        "select f.body from chat_files f join chat_threads t on t.id=f.thread where t.org=$1 and t.member=$2 and f.id=$3",
        [...scope(a), param(req)],
      )
    ).rows[0];
    // Bytes only. The app gives a picture its type, so nothing stored here can open as a page.
    return reply.header("x-content-type-options", "nosniff").type("application/octet-stream").send(row?.body ?? missing());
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
      let written = Date.now();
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
            written = Date.now();
            yield "data: " + JSON.stringify({ ...event, turnId: id, seq: ++after }) + "\n\n";
          }
          if (t.state !== "running") return;
          // A comment frame: lets a client tell a quiet model from a dead connection.
          if (Date.now() - written > 15000) {
            written = Date.now();
            yield ": waiting\n\n";
          }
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
