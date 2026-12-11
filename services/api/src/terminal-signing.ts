import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  type AuthConfig,
  NOT_FROM_TERMINAL,
  SSH_CREDENTIAL_PREFIX,
  isCli,
  issueChallenge,
  openChallenge,
  openChallengesFor,
  sessionUser,
  sshAssertion,
  takeChallenge,
  terminalOwner,
} from "./auth.js";
import type { Db } from "./db/index.js";
import { command } from "./commands/executor.js";
import { Refusal } from "./refusal.js";
import { SSHSIG_NAMESPACE, type SkPublicKey, fingerprintOf, parseSkBlob, parseSkPublicKeyLine, signerBlobOf, verifySkSignature } from "./sshsig.js";
import { recordRegistration } from "./tenancy.js";

/**
 * Signing with a security key from the terminal (wave 5). Anyone without Touch ID or a browser
 * passkey (or using the desktop window, which cannot reach passkeys) can sign every step a passkey
 * signs with a FIDO2 security key, through OpenSSH on macOS, Windows or Linux:
 *
 *   controlrod key add  adds the key, proving it can sign with touch and PIN;
 *   controlrod sign     signs the step the page is waiting on.
 *
 * The page asks for the step as it always does; `controlrod sign` shows what it is, the key signs
 * the prompt's challenge, and the page picks the answer up here and sends it like a passkey answer.
 * The server checks it again in full when it arrives (auth.ts checkSshAssertion), so this hand-over
 * holds nothing the check trusts.
 */

/** One of NOT_FROM_TERMINAL (auth.ts): a new key's proof answers only its own prompt. */
const ADD_PURPOSE = "ssh-key-add";

type Answer = { user: string; assertion: ReturnType<typeof sshAssertion>; expires: number };
const answers = new Map<string, Answer>();
const ANSWER_MS = 5 * 60_000;
/**
 * Prompts a page is waiting on right now: it asks every second, so one not asked about for this long
 * was given up (passkey answered, Stop waiting, page closed) and `controlrod sign` does not offer it.
 */
const watched = new Map<string, number>();
const WATCHED_MS = 15_000;

function sweep(now = Date.now()) {
  for (const [k, v] of answers) if (v.expires <= now) answers.delete(k);
  for (const [k, at] of watched) if (now - at > WATCHED_MS) watched.delete(k);
}

const SSH_FAILURE_WORDS: Record<string, string> = {
  malformed: "That is not an SSH signature from ssh-keygen -Y sign",
  "software-key": "Only a hardware security key can sign here (sk-ssh-ed25519 or sk-ecdsa-sha2-nistp256)",
  namespace: `The signature was made for another purpose; sign with -n ${SSHSIG_NAMESPACE}`,
  "other-key": "The signature came from a different key",
  "bad-signature": "The signature did not check out",
  "no-touch": "The security key was not touched",
  "no-pin": "Your security key signed without its PIN. Make the key with: ssh-keygen -t ed25519-sk -O verify-required",
};

/** What a prompt asks for, in a few words, for `controlrod sign` to show before the key is touched. */
async function describe(db: Db, purpose: string, data: Record<string, unknown>): Promise<string> {
  if (purpose === "decision") {
    // The revision being signed, else the latest: a card's title can change between revisions.
    const r = await db.query<{ title: string | null }>(
      "select body->>'title' as title from packages where id = $1 order by (revision = $2) desc, revision desc limit 1",
      [String(data.package_id ?? ""), Number(data.revision ?? -1)]);
    const title = r.rows[0]?.title ?? String(data.package_id ?? "a card");
    return `${String(data.kind ?? "decide")} "${title}" (revision ${String(data.revision ?? "?")})`;
  }
  if (purpose === "admin") return `run the ${String(data.command ?? "administrative")} command`;
  const words: Record<string, string> = {
    "step-up": "confirm it is you before adding a passkey",
    override: "override the independent check",
    "recheck-override": "override a recheck",
    reconcile: "reconcile a run",
    "person-verification": "verify a person",
    "preparation-confirmation": "confirm a preparation",
  };
  return words[purpose] ?? purpose;
}

async function ownerOrRefuse(db: Db, auth: AuthConfig, req: FastifyRequest): Promise<string> {
  if (!isCli(auth, req)) throw new Refusal(401, "unauthorized", "Only the controlrod command on this computer can ask for this");
  const owner = await terminalOwner(db);
  if (!owner) throw new Refusal(409, "not-registered", "Set up Control Rod in the browser first, as its owner");
  return owner;
}

/** The owner's security keys that are not revoked, matched by the key a signature names. */
async function ownersKey(db: Db, owner: string, blob: Buffer | null): Promise<{ id: string; key: SkPublicKey } | null> {
  if (!blob) return null;
  const id = `${SSH_CREDENTIAL_PREFIX}${fingerprintOf(blob)}`;
  const r = await db.query<{ public_key: Buffer }>(
    `select public_key from credentials where id = $1 and user_name = $2
       and not exists (select 1 from authenticator_credentials a where a.credential_id = credentials.id and (a.body->>'revoked')::boolean is true
         and a.version = (select max(version) from authenticator_credentials b where b.credential_id = credentials.id))`,
    [id, owner]);
  const key = r.rows[0] ? parseSkBlob(Buffer.from(r.rows[0].public_key)) : null;
  return key ? { id, key } : null;
}

export function registerTerminalSigning(app: FastifyInstance, db: Db, auth: AuthConfig): void {
  /** `controlrod key add`, step one: a challenge the new key signs to show it has touch and PIN. */
  app.post("/auth/cli/ssh-keys/options", async (req) => {
    const owner = await ownerOrRefuse(db, auth, req);
    return { challenge: await issueChallenge(db, ADD_PURPOSE, {}, owner), namespace: SSHSIG_NAMESPACE };
  });

  /** `controlrod key add`, step two: the public key and its signature over the challenge. */
  app.post<{ Body: { public_key?: unknown; challenge?: unknown; signature?: unknown } }>("/auth/cli/ssh-keys", async (req, reply) => {
    const owner = await ownerOrRefuse(db, auth, req);
    const { public_key: line, challenge, signature } = req.body ?? {};
    const key = typeof line === "string" ? parseSkPublicKeyLine(line) : null;
    if (!key)
      throw new Refusal(400, "not-a-security-key",
        "That is not a security key. Make one with: ssh-keygen -t ed25519-sk -O verify-required (or ecdsa-sk if your key has no ed25519)");
    if (typeof challenge !== "string" || (await takeChallenge(db, challenge, ADD_PURPOSE)) === null)
      throw new Refusal(403, "passkey-expired", "This prompt has expired or was already used. Run controlrod key add again.");
    const checked = verifySkSignature(String(signature ?? ""), Buffer.from(challenge, "utf8"), key);
    if (!checked.ok) throw new Refusal(403, `key-${checked.reason}`, SSH_FAILURE_WORDS[checked.reason]!);
    const id = `${SSH_CREDENTIAL_PREFIX}${key.fingerprint}`;
    await command(db, "auth.register-credential", async (c) => {
      await c.query("select pg_advisory_xact_lock(hashtext('controlrod-admin:' || coalesce((select org_id from members where user_name = $1), 'org_local')))", [owner]);
      if ((await c.query("select 1 from credentials where id = $1", [id])).rowCount) {
        const revoked = await c.query("select 1 from authenticator_credentials where credential_id = $1 and (body->>'revoked')::boolean is true limit 1", [id]);
        if (revoked.rowCount)
          throw new Refusal(409, "key-revoked",
            "This SSH key was revoked, so it cannot be added again. Make a new one on your security key with: ssh-keygen -t ed25519-sk -O verify-required -f ~/.ssh/id_ed25519_sk_new, then add that");
        throw new Refusal(409, "key-already-added", "This security key is already added");
      }
      await c.query("insert into credentials (id, user_name, public_key, counter, transports) values ($1, $2, $3, $4, $5)",
        [id, owner, key.blob, checked.counter, ["usb"]]);
      // No attestation: a terminal key never meets the hardware key floor that Safety and Material work needs.
      await recordRegistration(c, { userName: owner, credentialId: id, format: "none", userVerified: true, backupEligible: false, attestationVerified: false },
        { kind: "human", id: owner });
    });
    return reply.code(201).send({ credential_id: id, fingerprint: key.fingerprint, type: key.type });
  });

  /** `controlrod key list`. */
  app.get("/auth/cli/ssh-keys", async (req) => {
    const owner = await ownerOrRefuse(db, auth, req);
    const r = await db.query<{ id: string; public_key: Buffer; revoked: boolean | null }>(
      `select c.id, c.public_key, (select (a.body->>'revoked')::boolean from authenticator_credentials a where a.credential_id = c.id order by a.version desc limit 1) as revoked
         from credentials c where c.user_name = $1 and c.id like 'ssh:%' order by c.created_at`, [owner]);
    return {
      keys: r.rows.map((k) => ({ credential_id: k.id, fingerprint: k.id.slice(SSH_CREDENTIAL_PREFIX.length), type: parseSkBlob(Buffer.from(k.public_key))?.type ?? "unknown", revoked: k.revoked === true })),
    };
  });

  /** `controlrod sign`: the steps waiting for the owner's signature, each said in a few words. */
  app.get("/auth/cli/sign-requests", async (req) => {
    const owner = await ownerOrRefuse(db, auth, req);
    sweep();
    // Only prompts a page is waiting on now: an abandoned one would be signed for nothing.
    const open = (await openChallengesFor(db, owner)).filter((c) => !NOT_FROM_TERMINAL.has(c.purpose) && watched.has(c.challenge));
    return {
      namespace: SSHSIG_NAMESPACE,
      requests: await Promise.all(open.map(async (c) => ({
        challenge: c.challenge, what: await describe(db, c.purpose, c.data), expires_at: c.expires_at.toISOString(), answered: answers.has(c.challenge),
      }))),
    };
  });

  /**
   * `controlrod sign`, after the key signed: checked now so the terminal can say whether it worked,
   * then held for the page that is waiting on this prompt. Nothing is taken or recorded here.
   */
  app.post<{ Body: { challenge?: unknown; signature?: unknown } }>("/auth/cli/sign", async (req) => {
    const owner = await ownerOrRefuse(db, auth, req);
    const { challenge, signature } = req.body ?? {};
    const prompt = typeof challenge === "string" ? await openChallenge(db, challenge) : null;
    if (!prompt || prompt.data.issued_to !== owner || NOT_FROM_TERMINAL.has(prompt.purpose))
      throw new Refusal(404, "passkey-expired", "That prompt has expired or was already used. Start the step again on the page.");
    const armored = String(signature ?? "");
    const mine = await ownersKey(db, owner, signerBlobOf(armored));
    if (!mine) throw new Refusal(403, "passkey-unknown", "That security key is not added here. Add it with: controlrod key add");
    const checked = verifySkSignature(armored, Buffer.from(challenge as string, "utf8"), mine.key);
    if (!checked.ok) throw new Refusal(403, `key-${checked.reason}`, SSH_FAILURE_WORDS[checked.reason]!);
    sweep();
    answers.set(challenge as string, { user: owner, assertion: sshAssertion(mine.id, challenge as string, armored), expires: Date.now() + ANSWER_MS });
    return { what: await describe(db, prompt.purpose, prompt.data) };
  });

  /** The page waiting on a prompt picks up a terminal signature for it, once. 204 while there is none. */
  app.get<{ Params: { challenge: string } }>("/auth/terminal-signatures/:challenge", async (req, reply) => {
    const user = await sessionUser(db, req);
    if (!user) throw new Refusal(401, "signed-out", "Sign in first");
    sweep();
    const a = answers.get(req.params.challenge);
    if (!a || a.user !== user) {
      watched.set(req.params.challenge, Date.now());
      return reply.code(204).send();
    }
    watched.delete(req.params.challenge);
    answers.delete(req.params.challenge);
    return { assertion: a.assertion };
  });
}
