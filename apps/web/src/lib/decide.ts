import { WebAuthnAbortService, startAuthentication, startRegistration } from "@simplewebauthn/browser";
import type {
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import { api, ApiError, type Api } from "../api/client.js";
import { desktopBridge } from "./attention.js";
import type { Decision, DecisionKind, Digest } from "../api/types.js";
import { ACCEPT_COMMANDS, ACCEPT_WAITS_FOR_VERIFICATION } from "./board.js";
import { asPasskeyError } from "./passkeyErrors.js";
import { waitForTerminal } from "./terminalSigning.js";

/** The browser passkey calls, injectable so tests can stand in for the authenticator. */
export interface Passkeys {
  get(options: Record<string, unknown>): Promise<Record<string, unknown>>;
  create(options: Record<string, unknown>): Promise<Record<string, unknown>>;
}

/**
 * How long the browser's own passkey window may stay open before Control Rod stops waiting for it.
 * This is an application deadline, not the server's: the server asks the browser to time out after
 * 60 seconds and keeps the challenge for 5 minutes. 90 seconds allows the browser's own timeout plus
 * a margin, so in practice it ends only a window the browser never answers (seen on macOS Safari,
 * Nov 2026, when Apple's passkey picker crashed mid-choice and left the window waiting on a sheet
 * that no longer existed). A very slow ceremony also ends here, and can simply be tried again.
 */
export const PASSKEY_PATIENCE_MS = 90_000;

/** Said when the browser's passkey window never answered and Control Rod stopped waiting. */
export const PASSKEY_STUCK_MESSAGE =
  "Your browser's passkey window did not answer in time, so Control Rod stopped waiting and did not send this attempt. Nothing was recorded. " +
  "If the browser is frozen, quit and reopen it (on a Mac: Cmd+Option+Esc, then Force Quit), then try again. " +
  "If it happens again, try a different browser or choose to use a phone on the passkey window.";

export class PasskeyStuckError extends Error {
  constructor() {
    super(PASSKEY_STUCK_MESSAGE);
    this.name = "PasskeyStuckError";
  }
}

/**
 * The browser runs one passkey ceremony at a time, and the cancel below is shared, so a timer may
 * only cancel the ceremony it started: a newer one supersedes it.
 */
let latestCeremony = 0;

/**
 * Runs one passkey ceremony, and if it has not settled after `patienceMs`, asks the browser to
 * cancel it (best effort) and rejects with PasskeyStuckError so the page can say what happened.
 * A late answer from the browser after that is ignored and never sent, so the attempt is not
 * recorded; its challenge stays unused until it expires.
 */
export function withPasskeyPatience<T>(
  ceremony: () => Promise<T>,
  patienceMs: number = PASSKEY_PATIENCE_MS,
  cancel: () => void = () => WebAuthnAbortService.cancelCeremony(),
): Promise<T> {
  const mine = ++latestCeremony;
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      if (mine === latestCeremony) {
        try {
          cancel();
        } catch {
          // The browser may refuse to cancel; the person still needs the message.
        }
      }
      reject(new PasskeyStuckError());
    }, patienceMs);
    const finish = (ok: boolean, value: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (ok) resolve(value as T);
      else reject(value);
    };
    let running: Promise<T>;
    try {
      running = ceremony();
    } catch (err) {
      finish(false, err);
      return;
    }
    running.then((v) => finish(true, v), (err: unknown) => finish(false, err));
  });
}

/** The desktop window cannot reach this Mac's passkeys (it is not signed by Apple), so it says where to go at once. */
export const DESKTOP_PASSKEY_MESSAGE =
  "This step needs your passkey, which works in your browser rather than this window. Choose Control Rod > Open in Browser (Cmd+Shift+O) and do it there. " +
  "Or sign right here with a security key: add it once with controlrod key add, then run controlrod sign when a step asks.";

// A failed passkey call is said in plain words (passkeyErrors.ts), never as the browser's error code.
export const browserPasskeys: Passkeys = {
  async get(options) {
    // The server says which ways this person can sign; the browser's passkey window never sees it.
    const { controlrod, ...webauthn } = options as { controlrod?: { passkey?: boolean; terminal_key?: boolean }; challenge?: unknown };
    const passkeyHere = (controlrod ? controlrod.passkey !== false : true) && !desktopBridge();
    const browserPasskey = () =>
      withPasskeyPatience(() => startAuthentication({ optionsJSON: webauthn as unknown as PublicKeyCredentialRequestOptionsJSON }))
        .catch((e: unknown) => Promise.reject(asPasskeyError(e))) as unknown as Promise<Record<string, unknown>>;
    if (!controlrod?.terminal_key) {
      if (desktopBridge()) throw new Error(DESKTOP_PASSKEY_MESSAGE);
      return browserPasskey();
    }
    return eitherSignature(String(webauthn.challenge ?? ""), passkeyHere ? browserPasskey : null);
  },
  async create(options) {
    if (desktopBridge()) throw new Error(DESKTOP_PASSKEY_MESSAGE);
    const res = await withPasskeyPatience(() =>
      startRegistration({ optionsJSON: options as unknown as PublicKeyCredentialCreationOptionsJSON }),
    ).catch((e: unknown) => Promise.reject(asPasskeyError(e)));
    return res as unknown as Record<string, unknown>;
  },
};

/**
 * A person with a security key added can answer from a terminal (`controlrod sign`) while the
 * browser's passkey window is open, or alone where there is no passkey here (the desktop window, or
 * no passkey registered). The first answer is sent. A passkey window closed without answering keeps
 * the terminal wait going; "Stop waiting" ends it.
 */
export function eitherSignature(
  challenge: string,
  passkey: (() => Promise<Record<string, unknown>>) | null,
  wait: typeof waitForTerminal = waitForTerminal,
  cancelPasskey: () => void = () => WebAuthnAbortService.cancelCeremony(),
): Promise<Record<string, unknown>> {
  const stopTerminal = new AbortController();
  const terminal = wait(challenge, { passkey: passkey !== null, signal: stopTerminal.signal });
  if (!passkey) return terminal;
  return new Promise((resolve, reject) => {
    let settled = false;
    // Kept so its plain words (a stuck passkey window, say) reach the person if the terminal never signs.
    let passkeyError: unknown;
    passkey().then(
      (a) => {
        if (settled) return;
        settled = true;
        stopTerminal.abort();
        resolve(a);
      },
      (e: unknown) => {
        // The passkey window closed without an answer: the terminal may still sign.
        passkeyError = e;
      },
    );
    terminal.then(
      (a) => {
        if (settled) return;
        settled = true;
        try {
          cancelPasskey();
        } catch {
          // The browser may refuse to cancel; the terminal's answer is used either way.
        }
        resolve(a);
      },
      (e: unknown) => {
        if (settled) return;
        settled = true;
        try {
          cancelPasskey();
        } catch {
          // As above.
        }
        reject(passkeyError ?? e);
      },
    );
  });
}

export interface DecideInput {
  packageId: string;
  revision: number;
  kind: DecisionKind;
  reason?: string;
  /** The subject digest shown to the person. Signing stops if the server's differs. */
  shownDigest: Digest;
  /**
   * Safety or Material work. An accept is sent only if a person verification read at this moment
   * shows a pass that covers the current work (ruling 16; screen-only until the kernel guard D-4).
   */
  independentCheck?: boolean;
  /**
   * The owner's signing policy lets this step go with a press (the action's signature is "none"):
   * no passkey is asked for. The server still checks the digest the person was shown.
   */
  noPasskey?: boolean;
}

/** Kinds that open a note box before the person signs. The note is optional: an empty one is sent as NOTE_FALLBACK. */
export const NEEDS_REASON: ReadonlySet<DecisionKind> = new Set(["accept-with-findings", "return", "reject"]);

/**
 * What the record says when the person leaves a note empty. A note helps, but leaving it out never
 * stops the step: the server and kernel still see a reason, and the record says plainly none was typed.
 */
export const NOTE_FALLBACK = {
  "accept-with-findings": "Accepted with the findings as listed; no note typed.",
  return: "Sent back with no note typed; take another pass at the work.",
  reject: "Closed with no note typed.",
  reconcile: "Marked as never reporting; no note typed.",
  override: "Allowed to check on the author's runtime; no note typed.",
  "scram-pull": "SCRAM pulled; no note typed.",
  "scram-review": "Reviewed; no note typed.",
  "scram-restart": "Restarted after review; no note typed.",
  seal: "Sealed from the Records page.",
} as const;

/** The note as typed, trimmed, or the plain fallback when it is empty. */
export function noteOr(text: string | undefined, fallback: string): string {
  const t = (text ?? "").trim();
  return t.length > 0 ? t : fallback;
}

export const DECISION_LABEL: Record<DecisionKind, string> = {
  release: "Release",
  accept: "Accept",
  "accept-with-findings": "Accept with findings",
  return: "Return with direction",
  reject: "Close card",
};

/**
 * One decision: ask the server for the digest and challenge, sign with the person's passkey,
 * send the signed decision. The kernel on the server decides whether it is allowed.
 */
export async function decide(
  input: DecideInput,
  passkeys: Passkeys = browserPasskeys,
  client: Api = api,
): Promise<{ decision: Decision; signed: Digest }> {
  if (input.independentCheck && ACCEPT_COMMANDS.includes(input.kind)) {
    const fresh = await client.personVerifications(input.packageId);
    const covers = fresh.some((v) => v.package_revision === input.revision && v.outcome === "pass" && v.covers_current_subject === true);
    if (!covers) throw new Error(`${ACCEPT_WAITS_FOR_VERIFICATION}. No recorded pass covers the work as it is now.`);
  }
  const req = {
    kind: input.kind,
    package_revision: input.revision,
    ...(NEEDS_REASON.has(input.kind)
      ? { reason: noteOr(input.reason, NOTE_FALLBACK[input.kind as keyof typeof NOTE_FALLBACK]) }
      : input.reason !== undefined && input.reason.trim().length > 0
        ? { reason: input.reason.trim() }
        : {}),
  };
  if (input.noPasskey) {
    const decision = await client.decide(input.packageId, { ...req, expected_subject_digest: input.shownDigest });
    return { decision, signed: input.shownDigest };
  }
  const opts = await client.decisionOptions(input.packageId, { ...req, expected_subject_digest: input.shownDigest });
  if (opts.subject_digest.value !== input.shownDigest.value) {
    throw new Error("This package changed since you opened it. Reload and review the current version.");
  }
  const assertion = await passkeys.get(opts.options);
  const decision = await client.decide(input.packageId, { ...req, assertion });
  return { decision, signed: opts.subject_digest };
}

/** The button label for a decision. */
export function decisionLabel(kind: DecisionKind): string {
  return DECISION_LABEL[kind];
}


/**
 * Settles a lost run whose outcome is unknown: the person signs that it will not report, with the
 * reason. Requeue is allowed once it is settled.
 */
export async function signReconcile(
  input: { packageId: string; runId: string; reason: string },
  passkeys: Passkeys = browserPasskeys,
  client: Api = api,
): Promise<{ signed: Digest }> {
  const reason = noteOr(input.reason, NOTE_FALLBACK.reconcile);
  const opts = await client.reconcileOptions(input.packageId, input.runId, reason);
  const assertion = await passkeys.get(opts.options);
  await client.reconcileRun(input.packageId, input.runId, { reason, assertion });
  return { signed: opts.subject_digest };
}

/**
 * The owner's override for a held pre-check: ask for the digest of the run and the reason, sign
 * it with the passkey, send the signed override. The kernel on the server decides.
 */
export async function signOverride(
  input: { packageId: string; runId: string; reason: string },
  passkeys: Passkeys = browserPasskeys,
  client: Api = api,
): Promise<{ signed: Digest }> {
  const reason = noteOr(input.reason, NOTE_FALLBACK.override);
  const opts = await client.overrideOptions(input.packageId, input.runId, reason);
  const assertion = await passkeys.get(opts.options);
  await client.overrideIndependence(input.packageId, input.runId, { reason, assertion });
  return { signed: opts.subject_digest };
}

let deferred: Promise<boolean> | undefined;

/** Whether this Control Rod takes a press where a passkey was asked for: its session says passkeys "off". */
export function passkeysDeferred(client: Api = api): Promise<boolean> {
  if (!deferred) {
    let asked: Promise<boolean>;
    try {
      asked = client.session().then((s) => (s as { passkeys?: string }).passkeys === "off");
    } catch {
      asked = Promise.resolve(false);
    }
    deferred = asked.catch(() => {
      deferred = undefined;
      return false;
    });
  }
  return deferred;
}

/**
 * Runs an administrative command: as a press while passkeys are deferred, otherwise ask for the
 * challenge over exactly this payload, sign it with the person's passkey, and send the same payload
 * with the assertion. The server decides.
 */
export async function signAdmin<T = Record<string, unknown>>(
  name: string,
  payload: Record<string, unknown>,
  passkeys: Passkeys = browserPasskeys,
  client: Api = api,
): Promise<T> {
  // While passkeys are deferred, a press; a command that still needs one (a signing policy) says
  // signature-required before doing anything, and is then signed.
  if (await passkeysDeferred(client)) {
    try {
      return await client.adminUnsigned<T>(name, payload);
    } catch (e) {
      if (!(e instanceof ApiError && e.code === "signature-required")) throw e;
    }
  }
  const opts = await client.adminCommandOptions(name, payload);
  const assertion = await passkeys.get(opts.options);
  return client.adminCommand<T>(name, payload, assertion);
}

