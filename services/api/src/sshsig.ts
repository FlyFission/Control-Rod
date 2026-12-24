import { createHash, createPublicKey, verify as verifySignature, type KeyObject } from "node:crypto";

/**
 * OpenSSH security key signatures (wave 5): a person can sign a step with a FIDO2 security key
 * through `ssh-keygen -Y sign`, on macOS, Windows or Linux, instead of a browser passkey. Only the
 * two hardware key types are accepted (sk-ssh-ed25519 and sk-ecdsa-sha2-nistp256), and every
 * signature must carry the key's touch (user presence) and PIN (user verification) flags. The key
 * type and the flags are what the key says about itself: SSH keys carry no attestation, so a program
 * that makes sk-type keys in software can set them too. They hold the person's key to the same
 * touch-and-PIN rule as a passkey, and are not proof of hardware; the hardware key floor for Safety
 * and Material work therefore takes only an attested passkey. Formats: OpenSSH PROTOCOL.sshsig and
 * PROTOCOL.u2f.
 */

/** Domain separation for Control Rod signatures; `ssh-keygen -Y sign -n` must name it. */
export const SSHSIG_NAMESPACE = "controlrod-decision-v1";

export const SK_ED25519 = "sk-ssh-ed25519@openssh.com";
export const SK_ECDSA_P256 = "sk-ecdsa-sha2-nistp256@openssh.com";
const SK_TYPES = new Set([SK_ED25519, SK_ECDSA_P256]);

const FLAG_USER_PRESENT = 0x01;
const FLAG_USER_VERIFIED = 0x04;
const MAX_ARMORED = 16 * 1024;

export interface SkPublicKey {
  type: string;
  /** The SSH wire blob, as kept in `credentials.public_key`. */
  blob: Buffer;
  /** OpenSSH's SHA256 fingerprint, without padding: "SHA256:...". */
  fingerprint: string;
  application: string;
  key: KeyObject;
}

export type SshsigFailure = "malformed" | "software-key" | "namespace" | "other-key" | "no-touch" | "no-pin" | "bad-signature";

export type SshsigCheck =
  | { ok: true; fingerprint: string; flags: number; counter: number }
  | { ok: false; reason: SshsigFailure };

class Reader {
  private at = 0;
  constructor(private readonly b: Buffer) {}
  done(): boolean {
    return this.at === this.b.length;
  }
  bytes(n: number): Buffer {
    if (n < 0 || this.at + n > this.b.length) throw new Error("short");
    const out = this.b.subarray(this.at, this.at + n);
    this.at += n;
    return out;
  }
  u8(): number {
    return this.bytes(1)[0]!;
  }
  u32(): number {
    return this.bytes(4).readUInt32BE(0);
  }
  string(): Buffer {
    return this.bytes(this.u32());
  }
}

function sshString(b: Buffer | string): Buffer {
  const body = typeof b === "string" ? Buffer.from(b, "utf8") : b;
  const len = Buffer.alloc(4);
  len.writeUInt32BE(body.length, 0);
  return Buffer.concat([len, body]);
}

export function fingerprintOf(blob: Buffer): string {
  return `SHA256:${createHash("sha256").update(blob).digest("base64").replace(/=+$/, "")}`;
}

/** Parses an SSH public key wire blob. Anything but a hardware (sk-) key is refused with null. */
export function parseSkBlob(blob: Buffer): SkPublicKey | null {
  try {
    const r = new Reader(blob);
    const type = r.string().toString("utf8");
    if (type === SK_ED25519) {
      const raw = r.string();
      const application = r.string().toString("utf8");
      if (!r.done() || raw.length !== 32 || !application.startsWith("ssh:")) return null;
      const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: raw.toString("base64url") }, format: "jwk" });
      return { type, blob, fingerprint: fingerprintOf(blob), application, key };
    }
    if (type === SK_ECDSA_P256) {
      const curve = r.string().toString("utf8");
      const point = r.string();
      const application = r.string().toString("utf8");
      if (!r.done() || curve !== "nistp256" || point.length !== 65 || point[0] !== 0x04 || !application.startsWith("ssh:")) return null;
      const key = createPublicKey({
        key: { kty: "EC", crv: "P-256", x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") },
        format: "jwk",
      });
      return { type, blob, fingerprint: fingerprintOf(blob), application, key };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Reads one public key line as `ssh-keygen` writes it ("type base64 comment"). Null for anything
 * that is not a hardware security key, said to the person by the caller.
 */
export function parseSkPublicKeyLine(line: string): SkPublicKey | null {
  const parts = line.trim().split(/\s+/);
  if (parts.length < 2 || !SK_TYPES.has(parts[0]!)) return null;
  const blob = Buffer.from(parts[1]!, "base64");
  const parsed = parseSkBlob(blob);
  return parsed && parsed.type === parts[0] ? parsed : null;
}

function dearmor(armored: string): Buffer | null {
  if (typeof armored !== "string" || armored.length > MAX_ARMORED) return null;
  const m = /-----BEGIN SSH SIGNATURE-----([\s\S]*?)-----END SSH SIGNATURE-----/.exec(armored);
  if (!m) return null;
  const body = m[1]!.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]+=*$/.test(body)) return null;
  return Buffer.from(body, "base64");
}

/** The public key an armored signature names, so the caller can find whose key it is. */
export function signerBlobOf(armored: string): Buffer | null {
  const raw = dearmor(armored);
  if (!raw) return null;
  try {
    const r = new Reader(raw);
    if (r.bytes(6).toString("latin1") !== "SSHSIG" || r.u32() !== 1) return null;
    return Buffer.from(r.string());
  } catch {
    return null;
  }
}

/**
 * ECDSA r and s as SSH mpints, turned into the IEEE P1363 form Node verifies. Each must be a positive
 * mpint in its one shortest form (RFC 4251 section 5), as OpenSSH writes it: no other spelling of the
 * same number is taken.
 */
function p1363(sig: Buffer): Buffer | null {
  const r = new Reader(sig);
  const fixed = (n: Buffer) => {
    if (n.length === 0 || n[0]! & 0x80) throw new Error("not positive");
    if (n[0] === 0 && (n.length === 1 || !(n[1]! & 0x80))) throw new Error("not minimal");
    const v = n[0] === 0 ? n.subarray(1) : n;
    if (v.length > 32) throw new Error("long");
    return Buffer.concat([Buffer.alloc(32 - v.length), v]);
  };
  try {
    const rr = fixed(r.string());
    const ss = fixed(r.string());
    return r.done() ? Buffer.concat([rr, ss]) : null;
  } catch {
    return null;
  }
}

/**
 * Verifies an armored SSHSIG over `message` against the one key it must come from. The key in the
 * signature must be exactly `expected`, the namespace Control Rod's, and the flags must show both
 * touch and PIN. Returns the signature's use counter for the caller to move forward.
 */
export function verifySkSignature(armored: string, message: Buffer, expected: SkPublicKey): SshsigCheck {
  const raw = dearmor(armored);
  if (!raw) return { ok: false, reason: "malformed" };
  let keyBlob: Buffer, namespace: string, reserved: Buffer, hashAlg: string, sigBlob: Buffer;
  try {
    const r = new Reader(raw);
    if (r.bytes(6).toString("latin1") !== "SSHSIG" || r.u32() !== 1) return { ok: false, reason: "malformed" };
    keyBlob = Buffer.from(r.string());
    namespace = r.string().toString("utf8");
    reserved = Buffer.from(r.string());
    hashAlg = r.string().toString("utf8");
    sigBlob = Buffer.from(r.string());
    if (!r.done()) return { ok: false, reason: "malformed" };
  } catch {
    return { ok: false, reason: "malformed" };
  }
  const signer = parseSkBlob(keyBlob);
  if (!signer) return { ok: false, reason: "software-key" };
  if (!signer.blob.equals(expected.blob)) return { ok: false, reason: "other-key" };
  if (namespace !== SSHSIG_NAMESPACE) return { ok: false, reason: "namespace" };
  if (hashAlg !== "sha512" && hashAlg !== "sha256") return { ok: false, reason: "malformed" };

  let sigType: string, inner: Buffer, flags: number, counter: number;
  try {
    const r = new Reader(sigBlob);
    sigType = r.string().toString("utf8");
    inner = Buffer.from(r.string());
    flags = r.u8();
    counter = r.u32();
    if (!r.done()) return { ok: false, reason: "malformed" };
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (sigType !== signer.type) return { ok: false, reason: "malformed" };

  // PROTOCOL.sshsig: "SSHSIG" || namespace || reserved || hash_alg || H(message)
  const signedData = Buffer.concat([
    Buffer.from("SSHSIG", "latin1"),
    sshString(namespace),
    sshString(reserved),
    sshString(hashAlg),
    sshString(createHash(hashAlg).update(message).digest()),
  ]);
  // PROTOCOL.u2f: SHA256(application) || flags || counter || SHA256(signed data)
  const counterBytes = Buffer.alloc(4);
  counterBytes.writeUInt32BE(counter, 0);
  const fido = Buffer.concat([
    createHash("sha256").update(signer.application, "utf8").digest(),
    Buffer.from([flags]),
    counterBytes,
    createHash("sha256").update(signedData).digest(),
  ]);

  let good = false;
  try {
    if (signer.type === SK_ED25519) {
      good = inner.length === 64 && verifySignature(null, fido, signer.key, inner);
    } else {
      const sig = p1363(inner);
      good = sig !== null && verifySignature("sha256", fido, { key: signer.key, dsaEncoding: "ieee-p1363" }, sig);
    }
  } catch {
    good = false;
  }
  // The signature is checked before the flags, so a forged flag byte reads as a bad signature.
  if (!good) return { ok: false, reason: "bad-signature" };
  if (!(flags & FLAG_USER_PRESENT)) return { ok: false, reason: "no-touch" };
  if (!(flags & FLAG_USER_VERIFIED)) return { ok: false, reason: "no-pin" };
  return { ok: true, fingerprint: signer.fingerprint, flags, counter };
}

/** Exported for tests that build signatures the way a security key and ssh-keygen do. */
export const wire = { sshString };
