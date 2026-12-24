import { createHash, randomUUID } from "node:crypto";
import type { Db, Tx } from "./db/index.js";
import { highConsequence, needsOf } from "./authority.js";
import { laneOf } from "./markings.js";
import { passkeysOn } from "./passkeys.js";
import { Refusal } from "./refusal.js";
import { currentCredential } from "./tenancy.js";
import { resolveWorkspaceMode } from "./workspace-projects.js";
import { captureTags } from "./workflow.js";

/**
 * The owner's signing policy for a project: which steps on its cards need a passkey of their own.
 * The owner chooses it in the project's settings and signs that choice once with a passkey; the
 * signed record lives on the project and every decision made under it carries a copy of it.
 *
 * - `auto`: Control Rod takes the step itself as soon as it can (release, and accept of a pass).
 * - `click`: the person presses the button; no passkey.
 * - `passkey`: the person presses the button and signs it, as before.
 *
 * A policy covers only routine work: not Nuclear-grade, not safety or other high-consequence
 * work, and only on the public or internal lanes. Everything else asks for a passkey every time,
 * whatever the policy says. No policy at all means every step is signed (the behaviour before
 * policies existed).
 *
 * The owner may also sign one default policy for the whole install (`settings.default-signing-policy`).
 * A project with no policy of its own is governed by it, except a Nuclear-grade project, which signs
 * every step whatever the default says. It is stored and checked exactly like a project's policy,
 * including the rule that the passkey that signed it must still be a live credential.
 *
 * While passkeys are off (the default install, passkeys.ts), nobody can sign a policy, so a project
 * made with one press would wait for a person at every release and accept forever. Such a project, in
 * software mode with neither its own policy nor a signed default, follows the factory Light default
 * (`factoryPolicy`): the person who pressed Create project adopted it with that press, as a press
 * stands in for a passkey everywhere else while passkeys are off. It covers only routine work, like
 * any policy, and stops counting the moment passkeys are turned on or a policy is signed.
 */
export type StepMode = "auto" | "click" | "passkey";
export type SigningStep = "release" | "accept" | "return" | "reject";
export type Preset = "light" | "balanced" | "everything";

export const STEPS: readonly SigningStep[] = ["release", "accept", "return", "reject"];

/** Which modes each step may take. Only release and accept can happen without a person. */
const ALLOWED: Record<SigningStep, readonly StepMode[]> = {
  release: ["auto", "click", "passkey"],
  accept: ["auto", "click", "passkey"],
  return: ["click", "passkey"],
  reject: ["click", "passkey"],
};

export const PRESETS: Record<Preset, Record<SigningStep, StepMode>> = {
  light: { release: "auto", accept: "auto", return: "click", reject: "click" },
  balanced: { release: "auto", accept: "passkey", return: "click", reject: "click" },
  everything: { release: "passkey", accept: "passkey", return: "passkey", reject: "passkey" },
};

/**
 * The preset new projects are created at (the web's create form sends it; lib/signing.ts says the
 * same). Balanced: cards start on their own and every accept is signed with the passkey, so nothing
 * is accepted or handed over without it. Light is offered only as a choice the person makes. This is
 * only the preset the form offers; nothing is stored until the owner signs. A project with no policy
 * of its own is governed by the owner's signed default policy, and by none (every step signed) until
 * the owner has signed one.
 */
export const DEFAULT_PRESET: Preset = "balanced";

export interface SigningPolicy {
  id: string;
  version: number;
  /** The preset the steps match, or "custom" when the owner changed a step by hand. */
  preset: Preset | "custom";
  steps: Record<SigningStep, StepMode>;
  signed_by: string;
  signed_at: string;
  /** The digest the owner's passkey signed: the command, the member and this exact choice. */
  subject_digest: string;
  challenge_nonce?: string;
  assertion: { credential_id: string; authenticator_data: string; client_data_json: string; signature: string };
  /** Set only on the factory default a press-made project follows while passkeys are off; never stored. */
  factory?: true;
  /** Chosen with a press while passkeys were off: no assertion, and it counts only while passkeys stay off. */
  pressed?: true;
}

export const ROUTINE_LANES: ReadonlySet<string> = new Set(["public", "internal"]);

/** Checks a requested set of steps, filling any left out from the preset, or from Everything. */
export function parseSteps(preset: unknown, steps: unknown): { preset: Preset | "custom"; steps: Record<SigningStep, StepMode> } {
  if (preset !== undefined && !(typeof preset === "string" && preset in PRESETS)) {
    throw new Refusal(400, "invalid", "The preset must be light, balanced or everything");
  }
  const base = PRESETS[(preset as Preset | undefined) ?? "everything"];
  const given = steps === undefined ? {} : steps;
  if (typeof given !== "object" || given === null || Array.isArray(given)) throw new Refusal(400, "invalid", "steps must map each step to auto, click or passkey");
  const out = { ...base };
  for (const [k, v] of Object.entries(given)) {
    if (!(STEPS as readonly string[]).includes(k)) throw new Refusal(400, "invalid", `Unknown step ${k}`);
    if (!ALLOWED[k as SigningStep].includes(v as StepMode)) {
      throw new Refusal(400, "invalid", `${k} may be ${ALLOWED[k as SigningStep].join(", ")}`);
    }
    out[k as SigningStep] = v as StepMode;
  }
  const named = (Object.keys(PRESETS) as Preset[]).find((p) => STEPS.every((s) => PRESETS[p][s] === out[s]));
  return { preset: named ?? "custom", steps: out };
}

export function newPolicyId(): string {
  return `SP-${randomUUID().slice(0, 8)}`;
}

/** The policy stored on a project body, or null when there is none or it is malformed. */
export function policyOf(projectBody: Record<string, unknown> | undefined): SigningPolicy | null {
  const p = projectBody?.signing_policy as SigningPolicy | undefined;
  if (!p || typeof p !== "object" || typeof p.id !== "string" || !p.steps) return null;
  if (!p.assertion?.signature && p.pressed !== true) return null;
  for (const s of STEPS) if (!ALLOWED[s].includes(p.steps[s])) return null;
  return p;
}

/** Where the install's signed default policy is kept (the settings table, one row per organization). */
export const defaultPolicyKey = (orgId: string) => `default_signing_policy:${orgId}`;

/** The organization's signed default policy, or null when the owner has not signed one or it is malformed. */
export async function defaultPolicyOf(q: Db | Tx, orgId: unknown): Promise<SigningPolicy | null> {
  if (typeof orgId !== "string") return null;
  const r = await q.query<{ value: string }>("select value from settings where key = $1", [defaultPolicyKey(orgId)]);
  if (!r.rows[0]) return null;
  try {
    return policyOf({ signing_policy: JSON.parse(r.rows[0].value) });
  } catch {
    return null;
  }
}

/** The policy a project is governed by: its own, else the organization's signed default, else the factory default. */
export async function policyForProject(q: Db | Tx, projectBody: Record<string, unknown> | undefined): Promise<SigningPolicy | null> {
  return policyOf(projectBody) ?? (projectBody ? (await defaultPolicyOf(q, projectBody.org_id)) ?? (await factoryPolicy(q, projectBody)) : null);
}

/** What a factory default's record says it is, in place of a passkey's subject digest. */
export const FACTORY_SUBJECT = "factory default: Light, adopted by pressing Create project while passkeys are off";
/** The same, for a project the person's first `controlrod "..."` request in its repository made: nobody pressed Create project. */
export const FACTORY_SUBJECT_CLI = "factory default: Light, adopted by a controlrod command-line request that made the project while passkeys are off";

/**
 * The factory Light default for a software project that has no signed policy while passkeys are off,
 * adopted by the person whose press or command-line request created the project (its project.created
 * event, which says which). None otherwise:
 * passkeys on, another mode, the practice project, or no person on record.
 */
export async function factoryPolicy(q: Db | Tx, projectBody: Record<string, unknown>): Promise<SigningPolicy | null> {
  // The practice project walks a person through each press on purpose.
  if (passkeysOn() || typeof projectBody.id !== "string" || projectBody.practice === true) return null;
  if (resolveWorkspaceMode(projectBody) !== "software") return null;
  const made = (await q.query<{ who: string | null; at: string; via: string | null }>(
    `select body->'actor'->>'id' as who, body->>'at' as at, body->'data'->>'via' as via from events
      where body->>'type' = 'project.created' and body->>'subject' = $1 and body->'actor'->>'kind' = 'human'
      order by seq limit 1`, [projectBody.id])).rows[0];
  if (!made?.who) return null;
  return {
    id: `SP-${createHash("sha256").update(`factory-light:${projectBody.id}`).digest("hex").slice(0, 8)}`,
    version: 1,
    preset: "light",
    steps: { ...PRESETS.light },
    signed_by: made.who,
    signed_at: made.at,
    subject_digest: made.via === "cli" ? FACTORY_SUBJECT_CLI : FACTORY_SUBJECT,
    assertion: { credential_id: "", authenticator_data: "", client_data_json: "", signature: "" },
    factory: true,
  };
}

/**
 * Whether the signer behind a policy still stands: for a signed policy, its passkey is a current,
 * unrevoked credential; for the factory default, passkeys are still off.
 */
export async function policySignerValid(q: Db | Tx, policy: SigningPolicy): Promise<boolean> {
  if (policy.factory || policy.pressed) return !passkeysOn();
  const cred = await currentCredential(q, policy.assertion.credential_id);
  return Boolean(cred && !cred.revoked);
}

/** Whether a policy may cover this package at all: routine work on a low-risk lane. */
export async function routinePackage(q: Db | Tx, pkg: { id: string; body: Record<string, unknown> }, projectBody?: Record<string, unknown>): Promise<boolean> {
  // Intake stores a Nuclear-grade draft under the software mode with the nuclear context profile.
  if (pkg.body.mode === "nuclear-grade" || pkg.body.context_profile === "nuclear") return false;
  // The capture itself, which no draft edit changes, can also say Nuclear-grade.
  const origin = await captureOf(q, pkg.id);
  if ((captureTags(origin?.text) ?? []).some((t) => t.key === "mode" && t.value.toLowerCase() === "nuclear-grade")) return false;
  // ...and so can intake's own judgement, recorded on the package.drafted event.
  // A draft from before intake recorded that judgement (no nuclear key at all) is never covered.
  const drafted = (await q.query<{ nuclear: string | null }>("select body->'data'->>'nuclear' as nuclear from events where body->>'type' = 'package.drafted' and body->>'subject' = $1 order by seq limit 1", [pkg.id])).rows[0];
  if (!drafted || drafted.nuclear !== "false") return false;
  if (projectBody && resolveWorkspaceMode(projectBody) === "nuclear-grade") return false;
  if (highConsequence(needsOf(pkg.body as { grade?: unknown; discipline?: unknown }))) return false;
  const lane = await laneOf(q, "package", pkg.id, pkg.body.data_lane);
  return lane !== undefined && ROUTINE_LANES.has(lane);
}

/**
 * The project body whose policy may govern a package. Never the package's own editable `project`
 * field alone: the project must be the one the person's capture named (its project-id tag, which
 * intake files the package under), and it must belong to the same organization as the package.
 */
async function projectOf(q: Db | Tx, pkg: { id: string; body: Record<string, unknown> }): Promise<Record<string, unknown> | undefined> {
  if (typeof pkg.body.project !== "string") return undefined;
  const origin = await captureOf(q, pkg.id);
  if (!origin?.org_id) return undefined;
  const named = (captureTags(origin.text) ?? []).filter((t) => t.key === "project-id").map((t) => t.value.trim());
  if (named.length !== 1 || named[0] !== pkg.body.project) return undefined;
  const r = await q.query<{ body: Record<string, unknown> }>("select body from projects where id = $1 and org_id = $2", [pkg.body.project, origin.org_id]);
  return r.rows[0]?.body;
}

/** The capture a package came from, as the person typed it, and the organization that owns it. */
async function captureOf(q: Db | Tx, packageId: string): Promise<{ text: unknown; org_id: string | null } | undefined> {
  const r = await q.query<{ text: unknown; org_id: string | null }>(
    `select c.body->>'text' as text, o.org_id from packages p join captures c on c.id = p.capture_id
       left join object_owners o on o.object_kind = 'capture' and o.object_id = c.id
      where p.id = $1 order by p.revision desc limit 1`, [packageId]);
  return r.rows[0];
}

/**
 * The policy that governs this package, or null when none does: neither the project nor the owner's
 * default has a signed policy, or the package is not routine work (which includes every package of a
 * Nuclear-grade project, so the default never reaches one). With `ownOnly`, only the project's own
 * signed policy counts, never the install default. Read inside the caller's transaction, so a policy changed or
 * withdrawn a moment ago is honoured.
 */
export async function governingPolicy(q: Db | Tx, pkg: { id: string; body: Record<string, unknown> }, opts: { ownOnly?: boolean } = {}): Promise<SigningPolicy | null> {
  const project = await projectOf(q, pkg);
  const policy = opts.ownOnly ? policyOf(project) : await policyForProject(q, project);
  if (!policy) return null;
  return (await routinePackage(q, pkg, project)) ? policy : null;
}

/** How a decision kind is taken under a policy. Accept with findings is never automatic. */
export function modeFor(policy: SigningPolicy | null, kind: string): StepMode {
  if (!policy) return "passkey";
  if (kind === "accept-with-findings") return policy.steps.accept === "passkey" ? "passkey" : "click";
  if ((STEPS as readonly string[]).includes(kind)) return policy.steps[kind as SigningStep];
  return "passkey";
}

/**
 * Whether a policy lets Control Rod release cards on its own right now: release is set to auto and
 * the passkey that signed the policy is still a current, unrevoked credential. The one place this
 * signer-validity rule lives; the release path and the prompt's forecast both use it.
 */
export async function policyReleasesNow(q: Db | Tx, policy: SigningPolicy | null): Promise<boolean> {
  if (!policy || modeFor(policy, "release") !== "auto") return false;
  return policySignerValid(q, policy);
}

/** What a decision made under a policy records about it, so the record stands on its own. */
export function policyRef(p: SigningPolicy) {
  return {
    id: p.id,
    version: p.version,
    preset: p.preset,
    steps: p.steps,
    signed_by: p.signed_by,
    signed_at: p.signed_at,
    subject_digest: p.subject_digest,
    ...(p.challenge_nonce ? { challenge_nonce: p.challenge_nonce } : {}),
  };
}

/** A new policy version, signed by the passkey assertion that came with the command that set it. */
export function signPolicy(input: {
  prior: SigningPolicy | null;
  preset: Preset | "custom";
  steps: Record<SigningStep, StepMode>;
  signedBy: string;
  subject: string;
  nonce?: string;
  assertion: SigningPolicy["assertion"];
  pressed?: true;
}): SigningPolicy {
  return {
    id: input.prior?.id ?? newPolicyId(),
    version: (input.prior?.version ?? 0) + 1,
    preset: input.preset,
    steps: input.steps,
    signed_by: input.signedBy,
    signed_at: new Date().toISOString(),
    subject_digest: input.subject,
    ...(input.nonce ? { challenge_nonce: input.nonce } : {}),
    assertion: input.assertion,
    ...(input.pressed ? { pressed: true as const } : {}),
  };
}

/** What the workspace view shows about a project's policy: the choice, never the assertion. */
export function policySummary(projectBody: Record<string, unknown> | undefined) {
  const p = policyOf(projectBody);
  return p ? { signing: { preset: p.preset, steps: p.steps, version: p.version, signed_by: p.signed_by, signed_at: p.signed_at } } : {};
}

/** Which signed policy governs a project's routine cards, in the words the web shows. */
export interface EffectiveSigning {
  source: "own" | "default" | "factory" | "none";
  preset?: SigningPolicy["preset"];
  steps?: Record<SigningStep, StepMode>;
  version?: number;
  /** False when the passkey that signed the governing policy is revoked or unknown: nothing then goes through on its own. */
  signer_valid?: boolean;
}

/**
 * The policy that governs a project, as one answer for the web: its own signed policy, else the
 * organization's default, else the factory default (passkeys off, software mode), else none (every step is signed). A Nuclear-grade project is never governed
 * by either. The signing passkey's validity is read here, the same way the release path reads it.
 */
export async function effectiveSigning(q: Db | Tx, projectBody: Record<string, unknown>, nuclear: boolean, lane?: string): Promise<EffectiveSigning> {
  // Neither policy covers Nuclear-grade work or a lane above the routine ones (routinePackage).
  if (nuclear || (lane !== undefined && !ROUTINE_LANES.has(lane))) return { source: "none" };
  const own = policyOf(projectBody);
  const policy = own ?? (await defaultPolicyOf(q, projectBody.org_id)) ?? (await factoryPolicy(q, projectBody));
  if (!policy) return { source: "none" };
  return { source: own ? "own" : policy.factory ? "factory" : "default", preset: policy.preset, steps: policy.steps, version: policy.version, signer_valid: await policySignerValid(q, policy) };
}
