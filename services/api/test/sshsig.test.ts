import { describe, expect, test } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fingerprintOf, parseSkPublicKeyLine, signerBlobOf, verifySkSignature } from "../src/sshsig.js";
import { fakeSecurityKey } from "./sk-fixture.js";

const msg = Buffer.from("challenge-abc");

function hasSshKeygen(): boolean {
  try {
    execFileSync("ssh-keygen", ["-Y", "verify"], { stdio: "ignore" });
  } catch (e) {
    return (e as { status?: number }).status !== undefined && (e as { code?: string }).code !== "ENOENT";
  }
  return true;
}

describe("security key signatures (SSHSIG)", () => {
  for (const kind of ["ed25519", "ecdsa"] as const) {
    test(`${kind}: a touched, PIN-verified signature verifies, with its counter`, () => {
      const key = fakeSecurityKey(kind);
      const pub = parseSkPublicKeyLine(key.line)!;
      expect(pub.fingerprint).toBe(fingerprintOf(key.blob));
      for (const hash of ["sha512", "sha256"] as const) {
        const r = verifySkSignature(key.sign(msg, { counter: 7, hash }), msg, pub);
        expect(r).toEqual({ ok: true, fingerprint: pub.fingerprint, flags: 5, counter: 7 });
      }
    });

    test(`${kind}: refuses another message, a missing touch or PIN, another namespace, another key`, () => {
      const key = fakeSecurityKey(kind);
      const pub = parseSkPublicKeyLine(key.line)!;
      expect(verifySkSignature(key.sign(msg), Buffer.from("challenge-abd"), pub)).toEqual({ ok: false, reason: "bad-signature" });
      expect(verifySkSignature(key.sign(msg, { flags: 0x04 }), msg, pub)).toEqual({ ok: false, reason: "no-touch" });
      expect(verifySkSignature(key.sign(msg, { flags: 0x01 }), msg, pub)).toEqual({ ok: false, reason: "no-pin" });
      expect(verifySkSignature(key.sign(msg, { namespace: "git" }), msg, pub)).toEqual({ ok: false, reason: "namespace" });
      const other = parseSkPublicKeyLine(fakeSecurityKey(kind).line)!;
      expect(verifySkSignature(key.sign(msg), msg, other)).toEqual({ ok: false, reason: "other-key" });
    });
  }

  test("a flipped flag byte breaks the signature, so flags cannot be forged", () => {
    const key = fakeSecurityKey();
    const pub = parseSkPublicKeyLine(key.line)!;
    const armored = key.sign(msg, { flags: 0x01 });
    const body = armored.split("\n").slice(1, -2).join("");
    const raw = Buffer.from(body, "base64");
    // The flags byte sits 5 bytes from the end (flags, then a 4-byte counter).
    raw[raw.length - 5] = 0x05;
    const forged = `-----BEGIN SSH SIGNATURE-----\n${raw.toString("base64")}\n-----END SSH SIGNATURE-----\n`;
    expect(verifySkSignature(forged, msg, pub)).toEqual({ ok: false, reason: "bad-signature" });
  });

  test("only hardware security keys are accepted as keys", () => {
    expect(parseSkPublicKeyLine("ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGv5n7b5o2m8m4XlB8ZQw2s1jJYg3n6Yw6h1zQ0bS9Qx me")).toBeNull();
    expect(parseSkPublicKeyLine("not a key")).toBeNull();
    expect(verifySkSignature("garbage", msg, parseSkPublicKeyLine(fakeSecurityKey().line)!)).toEqual({ ok: false, reason: "malformed" });
  });

  test("only keys made for SSH (application ssh:) are taken", () => {
    expect(parseSkPublicKeyLine(fakeSecurityKey("ed25519", "web:example.com").line)).toBeNull();
    expect(parseSkPublicKeyLine(fakeSecurityKey("ecdsa", "https://example.com").line)).toBeNull();
    expect(parseSkPublicKeyLine(fakeSecurityKey("ecdsa", "ssh:work").line)).not.toBeNull();
  });

  test("an ECDSA signature spelled with a longer mpint than needed is refused", () => {
    const key = fakeSecurityKey("ecdsa");
    const pub = parseSkPublicKeyLine(key.line)!;
    expect(verifySkSignature(key.sign(msg), msg, pub).ok).toBe(true);
    expect(verifySkSignature(key.sign(msg, { paddedMpint: true }), msg, pub).ok).toBe(false);
  });

  test("signerBlobOf names the key inside the signature", () => {
    const key = fakeSecurityKey("ecdsa");
    expect(signerBlobOf(key.sign(msg))!.equals(key.blob)).toBe(true);
    expect(signerBlobOf("nope")).toBeNull();
  });

  // OpenSSH itself agrees, where ssh-keygen is installed: the stand-in key signs what a real one does.
  test.skipIf(!hasSshKeygen())("OpenSSH's ssh-keygen -Y verify accepts the same signatures", () => {
    const dir = mkdtempSync(join(tmpdir(), "sshsig-"));
    for (const kind of ["ed25519", "ecdsa"] as const) {
      const key = fakeSecurityKey(kind);
      writeFileSync(join(dir, "allowed"), `me@example ${key.line}\n`);
      writeFileSync(join(dir, "sig"), key.sign(msg));
      const out = execFileSync("ssh-keygen", ["-Y", "verify", "-f", join(dir, "allowed"), "-I", "me@example", "-n", "controlrod-decision-v1", "-s", join(dir, "sig")],
        { input: msg }).toString();
      expect(out).toContain("Good");
    }
  });
});
