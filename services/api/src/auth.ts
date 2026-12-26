import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Db } from "./db/index.js";
import { attestationAnchored } from "./attestation.js";
import { command } from "./commands/executor.js";
import { LOCAL_ORG, addMember, grantFoundingAuthorities, memberIdFor, recordRegistration } from "./tenancy.js";
import { passkeysOn } from "./passkeys.js";
import { Refusal } from "./refusal.js";
import { parseSkBlob, verifySkSignature, type SshsigFailure } from "./sshsig.js";

export interface AuthConfig {
  rpID: string;
  rpName: string;
  origins: string[];
  /** SHA-256 of the daemon token, hex. */
  daemonTokenHash: string;
  /**
   * SHA-256 of the command-line token, hex: `controlrod card add` and `controlrod cards` send it.
   * It lives beside the daemon token in the Control Rod home (owner read-only, hidden from runs) and
   * only opens the few routes in CLI_ROUTES. None means the command line cannot reach the app.
   */
  cliTokenHash?: string;
  /** PEM trust anchors for authenticator attestation (docs/sqa/authenticators.md). None means nothing is attested. */
  trustAnchors?: string[];
}

const SESSION_COOKIE = "cr_session";
/** A session lasts this long from its last use: each use pushes the end out, written at most once an hour. */
const SESSION_DAYS = 90;
const SESSION_TOUCH_MINUTES = 60;
/** Requests whose session was pushed out, so the reply can push the browser's cookie out too. */
const touchedSessions = new WeakSet<FastifyRequest>();
const CHALLENGE_MINUTES = 5;

const sha256 = (s: string | Uint8Array) => createHash("sha256").update(s).digest("hex");
const b64url = (b: Uint8Array) => Buffer.from(b).toString("base64url");

/**
 * True once a first person exists. That is a member, not a passkey: with passkeys off the first
 * person is set up with a name and the setup code alone (setupFirstPerson), and a passkey is added later.
 */
export async function isRegistered(db: Db): Promise<boolean> {
  const r = await db.query("select 1 from members limit 1");
  return (r.rowCount ?? 0) > 0;
}

/** True when at least one passkey that is not revoked exists, so a person here can sign in with one. */
export async function anyUsablePasskey(db: Db): Promise<boolean> {
  return (await allowCredentials(db)).length > 0;
}

/**
 * Sets up the first person with no passkey (POST /auth/setup, only while passkeys are off): the
 * founding member and the same founding authorities the first passkey brings. Under the organization
 * lock the passkey path takes, so two calls at once cannot both become the owner.
 */
export async function setupFirstPerson(db: Db, name: string): Promise<void> {
  await command(db, "auth.setup-owner", async (c) => {
    await c.query("select pg_advisory_xact_lock(hashtext('controlrod-admin:' || coalesce((select org_id from members where user_name = $1), 'org_local')))", [name]);
    if ((await c.query("select 1 from members limit 1")).rowCount) throw new Refusal(409, "already-set-up", "Control Rod is already set up");
    await addMember(c, { id: memberIdFor(name), org_id: LOCAL_ORG, user_name: name, display_name: name, status: "active" }, { kind: "human", id: name });
    await grantFoundingAuthorities(c, LOCAL_ORG);
  });
}

/**
 * Stores a challenge. `issuedTo` records which person it was issued to, so ending that person's
 * access (suspension, removal, revocation) can void every challenge they hold. It is kept beside the
 * data and never returned with it.
 */
async function storeChallenge(db: Db, challenge: string, purpose: string, data: object, issuedTo?: string) {
  await command(db, "auth.challenge-issue", async (c) => {
    await c.query("delete from challenges where expires_at < now()");
    await c.query(
      `insert into challenges (challenge, purpose, data, expires_at)
       values ($1, $2, $3, now() + interval '${CHALLENGE_MINUTES} minutes')`,
      [challenge, purpose, issuedTo === undefined ? data : { ...data, issued_to: issuedTo }],
    );
  });
}

/** A fresh random challenge for a terminal step (adding a security key), kept like every other. */
export async function issueChallenge(db: Db, purpose: string, data: object, issuedTo: string): Promise<string> {
  const challenge = b64url(randomBytes(32));
  await storeChallenge(db, challenge, purpose, data, issuedTo);
  return challenge;
}

/** The live prompts issued to one person, newest first, without taking any. */
export async function openChallengesFor(db: Db, user: string): Promise<{ challenge: string; purpose: string; data: Record<string, unknown>; expires_at: Date }[]> {
  const r = await db.query<{ challenge: string; purpose: string; data: Record<string, unknown>; expires_at: Date }>(
    "select challenge, purpose, data, expires_at from challenges where expires_at > now() and data->>'issued_to' = $1 order by expires_at desc",
    [user]);
  return r.rows;
}

/** One live prompt by its challenge, without taking it. */
export async function openChallenge(db: Db, challenge: string): Promise<{ purpose: string; data: Record<string, unknown> } | null> {
  const r = await db.query<{ purpose: string; data: Record<string, unknown> }>(
    "select purpose, data from challenges where challenge = $1 and expires_at > now()", [challenge]);
  return r.rows[0] ?? null;
}

/** Takes a challenge exactly once. A replayed or expired challenge returns nothing. */
export async function takeChallenge(db: Db, challenge: string, purpose: string): Promise<Record<string, unknown> | null> {
  return (await takeChallengeFor(db, challenge, purpose))?.data ?? null;
}

/** Takes a challenge exactly once, with the person it was issued to (if recorded). */
async function takeChallengeFor(
  db: Db,
  challenge: string,
  purpose: string,
): Promise<{ data: Record<string, unknown>; issuedTo?: string } | null> {
  const r = await command(db, "auth.challenge-consume", (c) =>
    c.query<{ data: Record<string, unknown> }>(
      "delete from challenges where challenge = $1 and purpose = $2 and expires_at > now() returning data",
      [challenge, purpose],
    ),
  );
  const data = r.rows[0]?.data;
  if (!data) return null;
  const { issued_to: issuedTo, ...rest } = data;
  return typeof issuedTo === "string" ? { data: rest, issuedTo } : { data: rest };
}

function clientChallenge(response: { response: { clientDataJSON: string } }): string {
  try {
    const json = Buffer.from(response.response.clientDataJSON, "base64url").toString("utf8");
    const parsed = JSON.parse(json) as { challenge?: unknown };
    return typeof parsed?.challenge === "string" ? parsed.challenge : "";
  } catch {
    return ""; // malformed assertions have no consumable challenge
  }
}

/**
 * How a registration was authorized: the very first passkey (bootstrap), an administrator's
 * invitation for a new person, or a Member adding a passkey to their own account after signing
 * with one they already hold.
 */
export type RegistrationGrant = { kind: "first" } | { kind: "invitation"; invitation_hash: string } | { kind: "additional"; via: string } | { kind: "terminal" };

export async function registrationOptions(db: Db, cfg: AuthConfig, name: string, grant: RegistrationGrant) {
  const options = await generateRegistrationOptions({
    rpName: cfg.rpName,
    rpID: cfg.rpID,
    userName: name,
    // Ask for the authenticator's attestation so a hardware key can prove its class. Synced
    // passkeys usually answer with none, which is recorded as such.
    attestationType: "direct",
    authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
  });
  await storeChallenge(db, options.challenge, "register", { name, ...grant }, name);
  return options;
}

export async function registrationVerify(db: Db, cfg: AuthConfig, body: RegistrationResponseJSON) {
  const challenge = clientChallenge(body);
  const data = await takeChallenge(db, challenge, "register");
  if (data === null) return null;
  const result = await verifyRegistrationResponse({
    response: body,
    expectedChallenge: challenge,
    expectedOrigin: cfg.origins,
    expectedRPID: cfg.rpID,
    requireUserVerification: true,
  });
  if (!result.verified) return null;
  const info = result.registrationInfo;
  const { credential } = info;
  const attested = await attestationAnchored(info.fmt, body.response.attestationObject, cfg.trustAnchors ?? []);
  await command(db, "auth.register-credential", async (c) => {
    await c.query("select pg_advisory_xact_lock(hashtext('controlrod-admin:' || coalesce((select org_id from members where user_name = $1), 'org_local')))", [String(data.name)]);
    if (data.kind === "first" && (await c.query("select 1 from members limit 1")).rowCount)
      throw new Error("a passkey was registered first by someone else");
    if (data.kind === "invitation") {
      // An invitation registers a first passkey for an active member, once.
      const used = await c.query(
        `update member_invitations i set used_at = now() from members m
          where i.token_hash = $1 and i.used_at is null and i.expires_at > now()
            and m.id = i.member_id and m.body->>'status' = 'active' and m.user_name = $2
            and not exists (select 1 from credentials k where k.user_name = $2)
          returning i.member_id`,
        [String(data.invitation_hash), String(data.name)]);
      if (!used.rowCount) throw new Error("this invitation is no longer valid");
    }
    if (data.kind === "terminal") {
      // A code from `controlrod passkey add`: whoever can run the terminal on this Mac is the owner.
      const ok = await c.query("select 1 from members m where m.user_name = $1 and m.body->>'status' = 'active'", [String(data.name)]);
      if (!ok.rowCount) throw new Error("this account is not active");
    }
    if (data.kind === "additional") {
      // Still an active member, and the passkey that authorized this is still valid.
      const ok = await c.query(
        `select 1 from members m where m.user_name = $1 and m.body->>'status' = 'active'
           and exists (select 1 from credentials k where k.id = $2 and k.user_name = $1)
           and not exists (select 1 from authenticator_credentials a where a.credential_id = $2 and (a.body->>'revoked')::boolean is true
             and a.version = (select max(version) from authenticator_credentials b where b.credential_id = $2))`,
        [String(data.name), String(data.via)]);
      if (!ok.rowCount) throw new Error("the account or the passkey that authorized this registration is no longer valid");
    }
    await c.query(
      "insert into credentials (id, user_name, public_key, counter, transports) values ($1, $2, $3, $4, $5)",
      [credential.id, String(data.name), Buffer.from(credential.publicKey), credential.counter, credential.transports ?? []],
    );
    await recordRegistration(c, {
      userName: String(data.name), credentialId: credential.id, format: info.fmt, aaguid: info.aaguid,
      userVerified: info.userVerified, backupEligible: info.credentialDeviceType === "multiDevice", attestationVerified: attested.verified,
      evidence: { attestation_object: body.response.attestationObject, ...(attested.anchor ? { trust_anchor_digest: { algorithm: "sha256", value: attested.anchor } } : {}) },
    }, { kind: "human", id: String(data.name) });
    // The very first person becomes the organization's founding member, able to run it at once.
    if (data.kind === "first") await grantFoundingAuthorities(c, LOCAL_ORG);
  });
  return { user: String(data.name), credentialId: credential.id };
}

async function allowCredentials(db: Db) {
  // A revoked passkey is never offered.
  const r = await db.query<{ id: string; transports: string[] }>("select id, transports from credentials where id not like 'ssh:%' and not exists (select 1 from authenticator_credentials a where a.credential_id = credentials.id and (a.body->>'revoked')::boolean is true and a.version = (select max(version) from authenticator_credentials b where b.credential_id = credentials.id))");
  return r.rows.map((x) => ({
    id: x.id,
    transports: x.transports as AuthenticatorTransportFuture[],
  }));
}
type AuthenticatorTransportFuture = "ble" | "cable" | "hybrid" | "internal" | "nfc" | "smart-card" | "usb";

/** Said wherever a step needs a passkey and the person has none yet. */
export const NO_PASSKEY = "You have no passkey yet";

/** Authentication options. For a decision, `challenge` is derived from the subject digest. */
export async function assertionOptions(
  db: Db,
  cfg: AuthConfig,
  purpose: string,
  data: object,
  challenge?: Uint8Array,
  issuedTo?: string,
) {
  const allowed = await allowCredentials(db);
  const held = await signingKeysOf(db, issuedTo);
  // A terminal key answers only a prompt issued to one person, and never signing in or registering.
  const terminalKey = held.terminalKey && issuedTo !== undefined && !NOT_FROM_TERMINAL.has(purpose);
  // Nothing to sign with: say so now, instead of opening a passkey prompt that can never finish.
  // A security key added from the terminal counts where it can answer: it signs through `controlrod sign`.
  if (!held.passkey && !terminalKey) throw new Refusal(409, "no-passkey", NO_PASSKEY);
  const options = await generateAuthenticationOptions({
    rpID: cfg.rpID,
    allowCredentials: allowed,
    userVerification: "required",
    ...(challenge ? { challenge: challenge as Uint8Array<ArrayBuffer> } : {}),
  });
  await storeChallenge(db, options.challenge, purpose, data, issuedTo);
  // Tells the page which ways to sign this person has: the browser's passkey window, and a security
  // key through `controlrod sign` in a terminal (the page strips this before the browser sees it).
  return { ...options, controlrod: { passkey: held.passkey, terminal_key: terminalKey } };
}

/** Whether a person (or, with no one named, anyone here) holds a usable passkey and a usable terminal security key. */
async function signingKeysOf(db: Db, user: string | undefined): Promise<{ passkey: boolean; terminalKey: boolean }> {
  const r = await db.query<{ passkey: boolean; terminal_key: boolean }>(
    `select coalesce(bool_or(id not like 'ssh:%'), false) as passkey, coalesce(bool_or(id like 'ssh:%'), false) as terminal_key
       from credentials where ($1::text is null or user_name = $1)
        and not exists (select 1 from authenticator_credentials a where a.credential_id = credentials.id and (a.body->>'revoked')::boolean is true
          and a.version = (select max(version) from authenticator_credentials b where b.credential_id = credentials.id))`,
    [user ?? null]);
  return { passkey: Boolean(r.rows[0]?.passkey), terminalKey: Boolean(r.rows[0]?.terminal_key) };
}

/**
 * Prompts a terminal security key never answers: signing in and registering stay with the browser
 * (a session comes from a passkey or `controlrod open`), and adding a key is its own proof.
 */
export const NOT_FROM_TERMINAL: ReadonlySet<string> = new Set(["login", "register", "ssh-key-add"]);

/** Security keys added from the terminal are credentials whose id is "ssh:" and the key's SHA256 fingerprint. */
export const SSH_CREDENTIAL_PREFIX = "ssh:";
export const isSshCredential = (id: unknown): id is string => typeof id === "string" && id.startsWith(SSH_CREDENTIAL_PREFIX);

/**
 * A terminal security key signature in the shape a passkey answer has, so every signing route takes
 * it unchanged: the signed challenge travels in clientDataJSON and the armored SSHSIG in signature.
 */
export function sshAssertion(credentialId: string, challenge: string, armored: string) {
  return {
    id: credentialId,
    rawId: credentialId,
    type: "controlrod-sshsig",
    clientExtensionResults: {},
    response: {
      authenticatorData: "",
      clientDataJSON: Buffer.from(JSON.stringify({ type: "controlrod.sshsig", challenge }), "utf8").toString("base64url"),
      signature: Buffer.from(armored, "utf8").toString("base64url"),
    },
  };
}

/** The armored signature inside a terminal security key answer, or "" when there is none. */
export function armoredOf(signature: unknown): string {
  return typeof signature === "string" ? Buffer.from(signature, "base64url").toString("utf8") : "";
}

/**
 * Why a passkey signature was refused, for the person to read. Only the cause is typed here; every
 * check is the same as it always was.
 * - expired: the prompt it answers was never issued, has expired, or was already used.
 * - unknown-passkey: no usable passkey here has this id (never registered, or revoked).
 * - other-person: the prompt was issued to someone else.
 * - inactive: the passkey's owner is not an active member.
 * - origin: it was signed for another web address or relying party.
 * - counter: its use count did not go forward, which can mean a copied passkey.
 * - overtaken: it verified, but a signature with a higher use count from the same passkey was
 *   recorded while it was being checked. Honest signatures from two tabs do this, so it is not
 *   read as a copy. Two signatures with the same count still are.
 * - not-verified: the authenticator did not confirm the person (fingerprint, face or PIN).
 * - bad-signature: anything else that failed verification, including a malformed response.
 */
export type AssertionFailure = "expired" | "unknown-passkey" | "other-person" | "inactive" | "origin" | "counter" | "overtaken" | "not-verified" | "bad-signature" | "key-no-pin";

export type AssertionCheck =
  | { ok: true; user: string; credentialId: string; data: Record<string, unknown> }
  | { ok: false; reason: AssertionFailure };

/** The cause, read from what @simplewebauthn/server threw. Unrecognised errors are a bad signature. */
function failureOf(err: unknown): AssertionFailure {
  const code = (err as { code?: unknown })?.code;
  const message = err instanceof Error ? err.message : "";
  if (code === "UNEXPECTED_ORIGIN" || code === "UNEXPECTED_RP_ID" || /origin|RP ID/i.test(message)) return "origin";
  if (/counter/i.test(message)) return "counter";
  if (/user verification|user could not be verified|not present/i.test(message)) return "not-verified";
  if (/challenge/i.test(message)) return "expired";
  return "bad-signature";
}

/**
 * Verifies an assertion and consumes its challenge, saying why when it is refused. The counter only
 * moves forward: two answers verified at once cannot set it back (compare and swap).
 */
export async function checkAssertion(
  db: Db,
  cfg: AuthConfig,
  purpose: string,
  body: AuthenticationResponseJSON,
): Promise<AssertionCheck> {
  const challenge = clientChallenge(body);
  // A response that names no challenge at all is malformed; no stored challenge is ever empty.
  if (!challenge) return { ok: false, reason: "bad-signature" };
  if (isSshCredential(body.id)) return checkSshAssertion(db, purpose, challenge, body);
  const taken = await takeChallengeFor(db, challenge, purpose);
  if (taken === null) return { ok: false, reason: "expired" };
  const { data, issuedTo } = taken;
  const r = await db.query<{ id: string; user_name: string; public_key: Buffer; counter: string; transports: string[] }>(
    // A revoked passkey cannot sign in or sign anything.
    "select * from credentials where id = $1 and not exists (select 1 from authenticator_credentials a where a.credential_id = credentials.id and (a.body->>'revoked')::boolean is true and a.version = (select max(version) from authenticator_credentials b where b.credential_id = credentials.id))",
    [body.id],
  );
  const row = r.rows[0];
  if (!row) return { ok: false, reason: "unknown-passkey" };
  // A challenge issued to one person can be answered only by that person's passkey.
  if (issuedTo !== undefined && issuedTo !== row.user_name) return { ok: false, reason: "other-person" };
  // Only an active Member's passkey signs in or signs anything.
  const active = await db.query("select 1 from members where user_name = $1 and body->>'status' = 'active'", [row.user_name]);
  if (!active.rowCount) return { ok: false, reason: "inactive" };
  let result;
  try {
    result = await verifyAuthenticationResponse({
      response: body,
      expectedChallenge: challenge,
      expectedOrigin: cfg.origins,
      expectedRPID: cfg.rpID,
      requireUserVerification: true,
      credential: {
        id: row.id,
        publicKey: new Uint8Array(row.public_key),
        counter: Number(row.counter),
        transports: row.transports as AuthenticatorTransportFuture[],
      },
    });
  } catch (e) {
    return { ok: false, reason: failureOf(e) };
  }
  if (!result.verified) return { ok: false, reason: "bad-signature" };
  const next = result.authenticationInfo.newCounter;
  // The same rule the verification applied, held at the write: forward, or zero for a passkey that
  // never counts. A concurrent answer that moved the counter past this one wins, and this one is refused.
  // When it loses, the count it lost to says why: higher means another honest signature from the same
  // passkey landed first; the same count means two signatures carried one count, which a copy does.
  const outcome = await command(db, "auth.record-assertion", async (c) => {
    const moved = await c.query("update credentials set counter = $2 where id = $1 and (counter < $2 or (counter = 0 and $2 = 0))", [row.id, next]);
    if (moved.rowCount) return "moved" as const;
    const now = await c.query<{ counter: string }>("select counter from credentials where id = $1", [row.id]);
    return Number(now.rows[0]?.counter ?? 0) > next ? ("overtaken" as const) : ("counter" as const);
  });
  if (outcome !== "moved") return { ok: false, reason: outcome };
  return { ok: true, user: row.user_name, credentialId: row.id, data };
}

const SSH_FAILURE: Record<SshsigFailure, AssertionFailure> = {
  malformed: "bad-signature", "software-key": "bad-signature", namespace: "bad-signature", "other-key": "bad-signature",
  "bad-signature": "bad-signature", "no-touch": "not-verified", "no-pin": "key-no-pin",
};

/**
 * The same checks as a passkey answer, for a security key that signed through `ssh-keygen -Y sign`:
 * the challenge is taken once, the key must be the person's own and not revoked, the person active,
 * the signature must cover this challenge with touch and PIN, and the use counter only moves forward.
 */
async function checkSshAssertion(db: Db, purpose: string, challenge: string, body: AuthenticationResponseJSON): Promise<AssertionCheck> {
  // Refused before the challenge is taken, so a stray terminal answer cannot use up a sign-in prompt.
  if (NOT_FROM_TERMINAL.has(purpose)) return { ok: false, reason: "bad-signature" };
  const taken = await takeChallengeFor(db, challenge, purpose);
  if (taken === null) return { ok: false, reason: "expired" };
  const { data, issuedTo } = taken;
  const r = await db.query<{ id: string; user_name: string; public_key: Buffer }>(
    "select id, user_name, public_key from credentials where id = $1 and not exists (select 1 from authenticator_credentials a where a.credential_id = credentials.id and (a.body->>'revoked')::boolean is true and a.version = (select max(version) from authenticator_credentials b where b.credential_id = credentials.id))",
    [body.id],
  );
  const row = r.rows[0];
  if (!row) return { ok: false, reason: "unknown-passkey" };
  if (issuedTo !== undefined && issuedTo !== row.user_name) return { ok: false, reason: "other-person" };
  const active = await db.query("select 1 from members where user_name = $1 and body->>'status' = 'active'", [row.user_name]);
  if (!active.rowCount) return { ok: false, reason: "inactive" };
  const key = parseSkBlob(Buffer.from(row.public_key));
  if (!key) return { ok: false, reason: "bad-signature" };
  const checked = verifySkSignature(armoredOf(body.response?.signature), Buffer.from(challenge, "utf8"), key);
  if (!checked.ok) return { ok: false, reason: SSH_FAILURE[checked.reason] };
  const next = checked.counter;
  const outcome = await command(db, "auth.record-assertion", async (c) => {
    const moved = await c.query("update credentials set counter = $2 where id = $1 and (counter < $2 or (counter = 0 and $2 = 0))", [row.id, next]);
    if (moved.rowCount) return "moved" as const;
    const now = await c.query<{ counter: string }>("select counter from credentials where id = $1", [row.id]);
    return Number(now.rows[0]?.counter ?? 0) > next ? ("overtaken" as const) : ("counter" as const);
  });
  if (outcome !== "moved") return { ok: false, reason: outcome };
  return { ok: true, user: row.user_name, credentialId: row.id, data };
}

/** The refusal for a passkey signature that came and was not accepted, said for the person. */
const FAILURE_REFUSAL: Record<AssertionFailure, [code: string, message: string]> = {
  expired: ["passkey-expired", "This passkey prompt has expired or was already used, so the signature was not accepted"],
  "unknown-passkey": ["passkey-unknown", "That passkey is not registered here, or it has been revoked"],
  "other-person": ["passkey-other-person", "That passkey belongs to a different account from the one this prompt was for"],
  inactive: ["member-inactive", "The account this passkey belongs to is not active"],
  origin: ["passkey-origin", "The passkey signed for a different web address from this Control Rod"],
  counter: ["passkey-counter", "Your passkey's use count went backwards, so the signature was refused. That can mean the passkey was copied"],
  overtaken: ["passkey-overtaken", "Another signature from this passkey was accepted at the same moment, so this one was not used. Sign again if you still need to"],
  "not-verified": ["passkey-not-verified", "Your passkey did not confirm it was you with a fingerprint, face or PIN"],
  "bad-signature": ["passkey-bad-signature", "The passkey signature did not check out"],
  "key-no-pin": ["key-no-pin", "Your security key signed without its PIN. Set a PIN on the key and add it again with: ssh-keygen -t ed25519-sk -O verify-required"],
};

export function passkeyRefused(reason: AssertionFailure, status: 401 | 403 = 403): Refusal {
  const [code, message] = FAILURE_REFUSAL[reason];
  return new Refusal(status, code, message);
}

/**
 * Verifies a passkey signature that came with a request, refusing with the reason when it does not
 * verify. "Needs your passkey" is kept for a request that carried no signature at all.
 */
export async function requireAssertion(
  db: Db,
  cfg: AuthConfig,
  purpose: string,
  body: unknown,
  status: 401 | 403 = 403,
): Promise<{ user: string; credentialId: string; data: Record<string, unknown> }> {
  const r = await checkAssertion(db, cfg, purpose, body as AuthenticationResponseJSON);
  if (!r.ok) throw passkeyRefused(r.reason, status);
  return { user: r.user, credentialId: r.credentialId, data: r.data };
}

/** A verified signature over something other than this request. */
export const signatureMismatch = () => new Refusal(403, "signature-mismatch", "The signature does not cover this exact request");

/** Verifies an assertion and consumes its challenge. Returns the user and the challenge data, or null. */
export async function assertionVerify(
  db: Db,
  cfg: AuthConfig,
  purpose: string,
  body: AuthenticationResponseJSON,
): Promise<{ user: string; credentialId: string; data: Record<string, unknown> } | null> {
  const r = await checkAssertion(db, cfg, purpose, body);
  return r.ok ? { user: r.user, credentialId: r.credentialId, data: r.data } : null;
}

/** The passkey is the person's own and its latest version is not revoked. */
const USABLE_CREDENTIAL = `exists (select 1 from credentials cr where cr.id = $3 and cr.user_name = $2)
  and not exists (select 1 from authenticator_credentials a where a.credential_id = $3 and (a.body->>'revoked')::boolean is true
    and a.version = (select max(version) from authenticator_credentials b where b.credential_id = $3))`;

export async function startSession(db: Db, reply: FastifyReply, user: string, credentialId: string, secure = false) {
  const token = b64url(randomBytes(32));
  // Under the organization lock, and only for an active member whose passkey is still usable: a
  // suspension or a passkey revocation that is committing cannot be outrun by a session created in
  // the gap after the assertion was checked. The session names its passkey, so revoking it ends it.
  const started = await command(db, "auth.session-start", async (c) => {
    await c.query("select pg_advisory_xact_lock(hashtext('controlrod-admin:' || coalesce((select org_id from members where user_name = $1), 'org_local')))", [user]);
    return c.query(
      `insert into sessions (token_hash, user_name, expires_at, credential_id)
       select $1, $2, now() + interval '${SESSION_DAYS} days', $3
        where exists (select 1 from members where user_name = $2 and body->>'status' = 'active') and ${USABLE_CREDENTIAL}`,
      [sha256(token), user, credentialId],
    );
  });
  if (!started.rowCount) throw new Error("membership is not active");
  setSessionCookie(reply, token, secure);
}

/**
 * A session for a person who holds no passkey at all, only while passkeys are off (passkeys.ts): the
 * owner who set up with a name, or a terminal sign-in link. The person must be an active member with
 * no passkey of any kind; one whose passkeys are all revoked gets no session, as before. The session
 * names no passkey, and sessionUser stops honouring it the moment CONTROLROD_PASSKEYS is turned on.
 */
export async function startSessionWithoutPasskey(db: Db, reply: FastifyReply, user: string, secure = false) {
  if (passkeysOn()) throw new Error("passkeys are on");
  const token = b64url(randomBytes(32));
  const started = await command(db, "auth.session-start", async (c) => {
    await c.query("select pg_advisory_xact_lock(hashtext('controlrod-admin:' || coalesce((select org_id from members where user_name = $1), 'org_local')))", [user]);
    return c.query(
      `insert into sessions (token_hash, user_name, expires_at, credential_id)
       select $1, $2, now() + interval '${SESSION_DAYS} days', null
        where exists (select 1 from members where user_name = $2 and body->>'status' = 'active')
          and not exists (select 1 from credentials where user_name = $2)`,
      [sha256(token), user],
    );
  });
  if (!started.rowCount) throw new Error("membership is not active, or the person holds a passkey");
  setSessionCookie(reply, token, secure);
}

/** True when the person holds no passkey of any kind (revoked ones count as held). */
export async function holdsNoPasskey(db: Db, user: string): Promise<boolean> {
  return !(await db.query("select 1 from credentials where user_name = $1 limit 1", [user])).rowCount;
}

function setSessionCookie(reply: FastifyReply, token: string, secure: boolean) {
  reply.setCookie(SESSION_COOKIE, token, {
    path: "/",
    httpOnly: true,
    sameSite: "strict",
    secure,
    maxAge: SESSION_DAYS * 86400,
  });
}

/** Sends the browser a fresh cookie when this request's use pushed the session's end out. */
export function refreshSessionCookie(request: FastifyRequest, reply: FastifyReply, secure: boolean) {
  const token = request.cookies[SESSION_COOKIE];
  if (token && touchedSessions.has(request)) setSessionCookie(reply, token, secure);
}

/** Ends every session of the person this request signed in as, on every browser. Never anyone else's. */
export async function endAllSessions(db: Db, request: FastifyRequest, user: string, reply: FastifyReply) {
  touchedSessions.delete(request); // the reply clears the cookie; never set it again on the way out
  await command(db, "auth.session-end-all", (c) => c.query("delete from sessions where user_name = $1", [user]));
  reply.clearCookie(SESSION_COOKIE, { path: "/" });
}

export async function endSession(db: Db, request: FastifyRequest, reply: FastifyReply) {
  touchedSessions.delete(request);
  const token = request.cookies[SESSION_COOKIE];
  if (token) await command(db, "auth.session-end", (c) => c.query("delete from sessions where token_hash = $1", [sha256(token)]));
  reply.clearCookie(SESSION_COOKIE, { path: "/" });
}

/** The person a session belongs to, only while their membership is active and its passkey is not revoked. */
export async function sessionUser(db: Db, request: FastifyRequest): Promise<string | null> {
  const token = request.cookies[SESSION_COOKIE];
  if (!token) return null;
  const r = await db.query<{ user_name: string; stale: boolean }>(
    `select s.user_name, s.expires_at < now() + interval '${SESSION_DAYS} days' - interval '${SESSION_TOUCH_MINUTES} minutes' as stale
       from sessions s join members m on m.user_name = s.user_name
      where s.token_hash = $1 and s.expires_at > now() and m.body->>'status' = 'active'
        and (s.credential_id is not null or $2::boolean is false)
        and not exists (select 1 from authenticator_credentials a where a.credential_id = s.credential_id and (a.body->>'revoked')::boolean is true
          and a.version = (select max(version) from authenticator_credentials b where b.credential_id = s.credential_id))`,
    // A session that names no passkey (startSessionWithoutPasskey, or one from before sessions named theirs)
    // counts only while passkeys are off. Enrolling a passkey later never brings it back: with passkeys on,
    // the person signs in with the passkey.
    [sha256(token), passkeysOn()],
  );
  const row = r.rows[0];
  if (!row) return null;
  if (row.stale) {
    // Sliding expiry: a use pushes the end out. A failed write never fails the request.
    const pushed = await command(db, "auth.session-touch", (c) =>
      // The staleness test is repeated here, in the write itself, so concurrent requests write once an hour at most.
      c.query(
        `update sessions set expires_at = now() + interval '${SESSION_DAYS} days'
          where token_hash = $1 and expires_at > now() and expires_at < now() + interval '${SESSION_DAYS} days' - interval '${SESSION_TOUCH_MINUTES} minutes'`,
        [sha256(token)],
      ),
    ).catch(() => null);
    if (pushed?.rowCount) touchedSessions.add(request);
  }
  return row.user_name;
}

/** True when the request carries the daemon token. The daemon never has a session. */
export function isDaemon(cfg: AuthConfig, request: FastifyRequest): boolean {
  const h = request.headers.authorization ?? "";
  if (!h.startsWith("Bearer ")) return false;
  const got = Buffer.from(sha256(h.slice(7)), "hex");
  const want = Buffer.from(cfg.daemonTokenHash, "hex");
  return got.length === want.length && timingSafeEqual(got, want);
}

/**
 * The routes the command-line token opens: list projects and cards (with the office items that say
 * where each card's check stands, as the board reads them), and add a card the way the
 * board's quick add does (find the workspace root, make the card's worktree, send the capture),
 * or put a prompt into a repo that already has a project (it never makes a project), and ask for a
 * one-time code that signs this Mac's browser in or lets it add a passkey (whoever runs the terminal
 * here is the owner). It also adds the owner's security key and hands over a security key signature
 * (`controlrod key add`, `controlrod sign`): the key's touch and PIN make the signature, never the
 * token. It also reads what the terminal control room (`controlrod`, daemon/internal/tui) shows: the
 * office figures, active SCRAMs, usage and limits, and the governance matrix and oversight readouts.
 * It answers an agent's question and sends a note to a running agent. The token alone can
 * never sign, release, accept or reject. It can send a card back with a note, only where the
 * project's signing policy lets the person do that with a press.
 */
export const CLI_ROUTES: ReadonlySet<string> = new Set([
  "GET /workspace/projects",
  "GET /packages",
  "GET /office",
  "GET /captures",
  "POST /captures",
  "GET /repos",
  "POST /repos/materialize",
  "GET /control-room/summary",
  // Read-only views for the terminal control room's instruments (daemon/internal/tui/client.go).
  "GET /office/figures",
  "GET /scrams",
  "GET /usage",
  "GET /usage/limits",
  "GET /governance/matrix",
  "GET /governance/oversight",
  "GET /repos/local",
  "POST /prompt",
  // Whether first-run setup is confirmed, read only: the terminal room holds its task line until it
  // is (daemon/internal/tui/setup.go). Setup is changed in the app alone; PUT /setup stays closed here.
  "GET /setup",
  // The terminal room's own way into card shells (plan step 11): the person's terminals, opening a
  // card's shell, and the room's socket, which takes only this token and only for the person who set
  // Control Rod up (app.ts, requireTerminalOwner). The browser's socket stays browser-only.
  "GET /terminals",
  "POST /packages/:id/terminal",
  "GET /terminals/:id/room-socket",
  // Talking to a card's agent from the terminal (issue #494): read one card (its runs, to find the
  // newest author run), answer the question its author stopped on, and send a note to its running
  // author. An answer or a note starts the card's next author run with the person's words in its
  // brief: the same authority the person has on the board. Neither signs, accepts, releases or
  // changes a decision, and the server still checks the run is this person's and still open.
  "GET /packages/:id",
  "POST /packages/:id/runs/:runId/answer",
  "POST /packages/:id/runs/:runId/follow-up",
  // Deciding from the terminal (plan step 14): signed with a security key added from the terminal,
  // never a press (app.ts refuses this token's decision without one). The one exception is sending a
  // card back, which approves nothing and follows the project's signing policy as the board does.
  "POST /packages/:id/decisions/options",
  "POST /packages/:id/decisions",
  "POST /auth/cli/sign-in-link",
  "POST /auth/cli/passkey-code",
  "POST /auth/cli/ssh-keys/options",
  "POST /auth/cli/ssh-keys",
  "GET /auth/cli/ssh-keys",
  "GET /auth/cli/sign-requests",
  "POST /auth/cli/sign",
]);

/** True when the request carries the command-line token and asks for a route it opens. */
export function isCli(cfg: AuthConfig, request: FastifyRequest): boolean {
  if (!cfg.cliTokenHash) return false;
  if (!CLI_ROUTES.has(`${request.method} ${request.routeOptions?.url ?? ""}`)) return false;
  const h = request.headers.authorization ?? "";
  if (!h.startsWith("Bearer ")) return false;
  const got = Buffer.from(sha256(h.slice(7)), "hex");
  const want = Buffer.from(cfg.cliTokenHash, "hex");
  return got.length === want.length && timingSafeEqual(got, want);
}

/**
 * Who the command line acts as: the installation's first active member, the person who set this
 * machine up. Only someone who can read the Control Rod home holds the token.
 */
/**
 * One-time codes the terminal hands the browser (`controlrod open`, `controlrod passkey add`). Only
 * the command-line token can ask for one, and that token sits in the Control Rod home, which agent
 * runs cannot see: whoever can use this Mac's terminal is the owner. Codes live in memory only, are
 * kept as hashes, expire quickly, and a sign-in code works once.
 */
type TerminalCode = { user: string; purpose: "sign-in" | "passkey"; expires: number };
const terminalCodes = new Map<string, TerminalCode>();
export const SIGN_IN_LINK_SECONDS = 120;
export const PASSKEY_CODE_SECONDS = 600;

export function issueTerminalCode(user: string, purpose: TerminalCode["purpose"], now = Date.now()): string {
  for (const [k, v] of terminalCodes) if (v.expires <= now) terminalCodes.delete(k);
  const code = b64url(randomBytes(32));
  const seconds = purpose === "sign-in" ? SIGN_IN_LINK_SECONDS : PASSKEY_CODE_SECONDS;
  terminalCodes.set(sha256(code), { user, purpose, expires: now + seconds * 1000 });
  return code;
}

/** The person a live code of this purpose was issued for. Every code works once: a passkey code gives one registration. */
export function takeTerminalCode(code: unknown, purpose: TerminalCode["purpose"], now = Date.now()): string | null {
  if (typeof code !== "string" || !code) return null;
  const key = sha256(code);
  const v = terminalCodes.get(key);
  if (!v || v.purpose !== purpose) return null;
  terminalCodes.delete(key);
  return v.expires > now ? v.user : null;
}

/**
 * The owner the terminal acts for in a terminal link: the first person who set Control Rod up, and
 * only while active. Never another member in their place.
 */
export async function terminalOwner(db: Db): Promise<string | null> {
  const r = await db.query<{ user_name: string; active: boolean }>(
    "select user_name, body->>'status' = 'active' as active from members order by created_at, id limit 1",
  );
  const first = r.rows[0];
  return first?.active ? first.user_name : null;
}

/** Ends every passkey code issued for this person (after one has been used to add a passkey). */
export function endPasskeyCodes(user: string): void {
  for (const [k, v] of terminalCodes) if (v.user === user && v.purpose === "passkey") terminalCodes.delete(k);
}

/** The person's most recent passkey that is not revoked: a session started from the terminal names it, so revoking it still ends the session. */
export async function usableCredentialOf(db: Db, user: string): Promise<string | null> {
  const r = await db.query<{ id: string }>(
    `select cr.id from credentials cr where cr.user_name = $1
        and not exists (select 1 from authenticator_credentials a where a.credential_id = cr.id and (a.body->>'revoked')::boolean is true
          and a.version = (select max(version) from authenticator_credentials b where b.credential_id = cr.id))
      order by cr.created_at desc limit 1`, [user]);
  return r.rows[0]?.id ?? null;
}

/**
 * The person the command-line token acts as: the owner who set Control Rod up, only while active. Never
 * the next member in their place, so suspending the owner stops the token rather than handing it on.
 */
export async function cliUser(db: Db): Promise<string | null> {
  return terminalOwner(db);
}

export const hashToken = sha256;
