// `controlrod key add` and `controlrod sign`: sign steps with a FIDO2 security key through OpenSSH
// (ssh-keygen -Y sign), on macOS, Windows or Linux. The key's touch and PIN make each signature;
// this file only finds the key, runs ssh-keygen and talks to the running app.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { CardError } from "./cards.mjs";

const SK_TYPES = ["sk-ssh-ed25519@openssh.com", "sk-ecdsa-sha2-nistp256@openssh.com"];
const DEFAULT_KEYS = ["id_ed25519_sk", "id_ecdsa_sk"];
const MAKE_ONE = "ssh-keygen -t ed25519-sk -O verify-required";

/** Where the chosen key's path is remembered, beside the other Control Rod files. */
export const keyChoiceFile = (home) => join(home, "signing-key");

/** The private key path for a public key path: ssh-keygen signs with the key handle file. */
export function privatePathOf(pubPath) {
  return pubPath.endsWith(".pub") ? pubPath.slice(0, -4) : pubPath;
}

/** True when a .pub file holds a hardware security key. */
export function isSecurityKeyLine(line) {
  return SK_TYPES.includes(String(line).trim().split(/\s+/)[0] ?? "");
}

/**
 * The public key to use: the one named, else the one remembered, else the only security key in
 * ~/.ssh. Throws a plain message saying what to do when there is none or more than one.
 */
/** A path as the person typed it, made absolute from where they typed it (`pnpm cr` runs elsewhere; INIT_CWD says where). */
export function absoluteKeyPath(p, cwd = process.env.INIT_CWD ?? process.cwd(), home = homedir()) {
  const expanded = p === "~" ? home : p.startsWith("~/") || p.startsWith("~\\") ? join(home, p.slice(2)) : p;
  return isAbsolute(expanded) ? expanded : resolve(cwd, expanded);
}

export function pickPublicKey({ home, named, sshDir = join(homedir(), ".ssh") }) {
  const chosen = named !== undefined ? absoluteKeyPath(named) : existsSync(keyChoiceFile(home)) ? readFileSync(keyChoiceFile(home), "utf8").trim() : "";
  if (chosen) {
    const pub = chosen.endsWith(".pub") ? chosen : `${chosen}.pub`;
    if (!existsSync(pub)) throw new CardError(`No public key at ${pub}.`);
    const line = readFileSync(pub, "utf8").trim();
    if (!isSecurityKeyLine(line)) throw new CardError(`${pub} is not a security key. Make one with: ${MAKE_ONE}`);
    return { pub, line };
  }
  const found = DEFAULT_KEYS.map((n) => join(sshDir, `${n}.pub`)).filter((p) => existsSync(p));
  if (found.length === 0) throw new CardError(`No security key found in ${sshDir}. Plug in your key and make one with: ${MAKE_ONE}`);
  if (found.length > 1) throw new CardError(`More than one security key found (${found.join(", ")}). Name the one to use, for example: controlrod key add ${found[0]}`);
  return { pub: found[0], line: readFileSync(found[0], "utf8").trim() };
}

/**
 * Signs `message` with ssh-keygen. The PIN prompt and "touch your key" come from ssh-keygen itself,
 * on this terminal. Returns the armored signature.
 */
export function sshKeygenSign(pubPath, namespace, message, run = spawnSync) {
  const r = run("ssh-keygen", ["-Y", "sign", "-n", namespace, "-f", privatePathOf(pubPath)], {
    input: message,
    stdio: ["pipe", "pipe", "inherit"],
    encoding: "utf8",
  });
  if (r.error) throw new CardError("ssh-keygen was not found. Install OpenSSH 8.2 or newer (on Windows: Settings > Optional features > OpenSSH Client).");
  if (r.status !== 0 || !String(r.stdout).includes("BEGIN SSH SIGNATURE")) throw new CardError("ssh-keygen did not sign. Check the key is plugged in, then try again.");
  return String(r.stdout);
}

/** `controlrod key add [path]`. */
export async function addKey(call, { home, named, sign = sshKeygenSign, sshDir }) {
  const { pub, line } = pickPublicKey({ home, named, sshDir });
  const { challenge, namespace } = await call("POST", "/auth/cli/ssh-keys/options");
  console.log(`Adding ${pub}. Enter the key's PIN and touch it when it blinks.`);
  const signature = sign(pub, namespace, challenge);
  const added = await call("POST", "/auth/cli/ssh-keys", { public_key: line, challenge, signature });
  writeFileSync(keyChoiceFile(home), `${pub}\n`, { mode: 0o600 });
  return added;
}

/** `controlrod key list`. */
export async function listKeys(call) {
  return (await call("GET", "/auth/cli/ssh-keys")).keys;
}

/**
 * `controlrod sign [number]`: signs the step the page is waiting on. With one waiting it signs that
 * one; with several, it lists them and signs the numbered one.
 */
export async function signWaiting(call, { home, pick, sign = sshKeygenSign, sshDir, say = console.log }) {
  const { namespace, requests } = await call("GET", "/auth/cli/sign-requests");
  const waiting = requests.filter((r) => !r.answered);
  if (waiting.length === 0) {
    say("Nothing is waiting for your signature. Start the step on the page first.");
    return null;
  }
  let chosen;
  if (pick !== undefined) {
    chosen = waiting[Number(pick) - 1];
    if (!chosen) throw new CardError(`There is no step ${pick}. ${waiting.length} waiting.`);
  } else if (waiting.length === 1) {
    chosen = waiting[0];
  } else {
    say("Several steps are waiting for your signature:");
    waiting.forEach((r, i) => say(`  ${i + 1}. ${r.what}`));
    say("Sign one with: controlrod sign <number>");
    return null;
  }
  const { pub } = pickPublicKey({ home, sshDir });
  say(`Signing: ${chosen.what}. Enter the key's PIN and touch it when it blinks.`);
  const signature = sign(pub, namespace, chosen.challenge);
  await call("POST", "/auth/cli/sign", { challenge: chosen.challenge, signature });
  say("Signed. The page finishes the step now.");
  return chosen;
}

/** The app's id for a security key (services/api/src/sshsig.ts): the SHA-256 of its public key blob. */
export function credentialIdOf(line) {
  const blob = Buffer.from(String(line).trim().split(/\s+/)[1] ?? "", "base64");
  return `ssh:SHA256:${createHash("sha256").update(blob).digest("base64").replace(/=+$/, "")}`;
}

/** The app's refusals that mean this card asks for a signature, so a press is not enough. */
const NEEDS_SIGNATURE = new Set(["unsigned", "hardware-key-required", "policy-signature-revoked"]);

/**
 * `controlrod send-back <card> "<note>"` (issue #494): returns a card for another revision, with the
 * note that says what to change. A press is enough where the board takes one. Where the card asks for
 * a signature, it is signed with the security key; the app decides which, never this command.
 */
export async function sendBack(call, cardId, note, { home, me = "controlrod", sign = sshKeygenSign, sshDir, say = console.log } = {}) {
  const reason = typeof note === "string" ? note.trim() : "";
  if (!reason) throw new CardError(`Say what to change, for example: ${me} send-back ${cardId} "Keep the old button label"`);
  const path = `/packages/${encodeURIComponent(cardId)}`;
  const { package: pkg, subject_digest: seen } = await call("GET", path);
  const decision = { kind: "return", package_revision: pkg.revision, reason };
  try {
    await call("POST", `${path}/decisions`, { ...decision, expected_subject_digest: seen });
    return "Sent back with your note.";
  } catch (e) {
    if (!(e instanceof CardError) || !NEEDS_SIGNATURE.has(e.code)) throw e;
  }
  let key;
  try {
    key = pickPublicKey({ home, sshDir });
  } catch (e) {
    throw new CardError(`This card asks for a signature to send it back, so nothing was sent. Send it back in the app (\`${me} open\`), or sign here with a security key. ${e.message}`);
  }
  const asked = await call("POST", `${path}/decisions/options`, { kind: "return", package_revision: pkg.revision, expected_subject_digest: seen });
  const challenge = asked.options.challenge;
  const title = String(pkg.title ?? cardId).replace(/\s+/g, " ").replace(/[\p{Cc}\p{Cf}]/gu, "").trim();
  say(`This card asks for a signature. Sending back: ${title}. Enter the key's PIN and touch it when it blinks.`);
  const signature = sign(key.pub, asked.namespace, challenge);
  const id = credentialIdOf(key.line);
  const b64url = (text) => Buffer.from(text).toString("base64url");
  await call("POST", `${path}/decisions`, {
    ...decision,
    expected_subject_digest: asked.subject_digest,
    assertion: {
      id, rawId: id, type: "controlrod-sshsig", clientExtensionResults: {},
      response: { authenticatorData: "", clientDataJSON: b64url(JSON.stringify({ type: "controlrod.sshsig", challenge })), signature: b64url(signature) },
    },
  });
  return "Sent back with your note, signed with your security key.";
}
