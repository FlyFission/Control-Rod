import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildSignedArtifactPayload,
  verifySignedArtifactDirectory,
  type VerifySignedArtifactInput,
} from "./signed-artifact.js";

const tempDirs: string[] = [];

function createTempDir(prefix = "cr-signed-artifact-"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

function generateEd25519KeyPair(): { publicKeyPem: string; privateKey: crypto.KeyObject } {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  return {
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    privateKey,
  };
}

function sha256Hex(content: Buffer | string): string {
  return crypto.createHash("sha256").update(content).digest("hex");
}

function signBundle(
  manifestBytes: Buffer,
  checksumsBytes: Buffer,
  privateKey: crypto.KeyObject,
): string {
  const payload = buildSignedArtifactPayload(manifestBytes, checksumsBytes);
  return crypto.sign(null, payload, privateKey).toString("base64");
}

function createSignedBundleFixture(files: Record<string, string | Buffer>) {
  const artifactDir = createTempDir();
  const lines: string[] = [];

  for (const [relPosixPath, content] of Object.entries(files)) {
    const fullPath = path.join(artifactDir, ...relPosixPath.split("/"));
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
    fs.writeFileSync(fullPath, buf);
    lines.push(`${sha256Hex(buf)}  ${relPosixPath}`);
  }

  const manifestObj = {
    version: "1.2.3",
    channel: "stable",
    fileCount: lines.length,
  };
  const manifestBytes = Buffer.from(JSON.stringify(manifestObj), "utf8");
  const checksumsBytes = Buffer.from(`${lines.join("\n")}\n`, "utf8");
  const keyPair = generateEd25519KeyPair();
  const signatureBase64 = signBundle(manifestBytes, checksumsBytes, keyPair.privateKey);

  const input: VerifySignedArtifactInput = {
    artifactDir,
    manifestBytes,
    checksumsBytes,
    signatureBase64,
    trustedPublicKeysPem: [keyPair.publicKeyPem],
  };

  return {
    artifactDir,
    manifestObj,
    manifestBytes,
    checksumsBytes,
    keyPair,
    signatureBase64,
    input,
  };
}

describe("verifySignedArtifactDirectory", () => {
  it("verifies a valid signed bundle with nested files and supports key rotation", () => {
    const fixture = createSignedBundleFixture({
      "bin/control-rod": "#!/bin/sh\necho ok\n",
      "resources/app.asar": Buffer.from([0xde, 0xad, 0xbe, 0xef, 0x01, 0x02]),
      "README.txt": "Control Rod update payload",
    });

    const otherKey = generateEd25519KeyPair();
    const result = verifySignedArtifactDirectory({
      ...fixture.input,
      trustedPublicKeysPem: [otherKey.publicKeyPem, fixture.keyPair.publicKeyPem],
    });

    expect(result).toEqual({
      ok: true,
      manifest: fixture.manifestObj,
      verifiedFiles: 3,
    });
  });

  it("rejects a bundle signed with an untrusted key", () => {
    const fixture = createSignedBundleFixture({ "app.bin": "payload" });
    const untrustedKey = generateEd25519KeyPair();

    const result = verifySignedArtifactDirectory({
      ...fixture.input,
      trustedPublicKeysPem: [untrustedKey.publicKeyPem],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("INVALID_SIGNATURE");
    }
  });

  it("rejects when no trusted public keys are supplied or signature encoding is invalid", () => {
    const fixture = createSignedBundleFixture({ "app.bin": "payload" });

    const noKeys = verifySignedArtifactDirectory({
      ...fixture.input,
      trustedPublicKeysPem: [],
    });
    expect(noKeys.ok).toBe(false);
    if (!noKeys.ok) {
      expect(noKeys.code).toBe("NO_TRUSTED_KEYS");
    }

    const badSig = verifySignedArtifactDirectory({
      ...fixture.input,
      signatureBase64: "not-valid-base64!!!",
    });
    expect(badSig.ok).toBe(false);
    if (!badSig.ok) {
      expect(badSig.code).toBe("INVALID_SIGNATURE");
    }
  });

  it("rejects a tampered manifest without re-reading anything from disk", () => {
    const fixture = createSignedBundleFixture({ "app.bin": "payload" });
    const tamperedManifest = Buffer.from(
      JSON.stringify({ ...fixture.manifestObj, version: "9.9.9-pwned" }),
      "utf8",
    );

    const result = verifySignedArtifactDirectory({
      ...fixture.input,
      manifestBytes: tamperedManifest,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("INVALID_SIGNATURE");
    }
  });

  it("rejects tampered file contents via SHA-256 mismatch", () => {
    const fixture = createSignedBundleFixture({
      "bin/control-rod": "original-bytes",
      "meta/info.txt": "unchanged",
    });

    fs.writeFileSync(path.join(fixture.artifactDir, "bin", "control-rod"), "tampered-bytes");

    const result = verifySignedArtifactDirectory(fixture.input);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("CHECKSUM_MISMATCH");
    }
  });

  it("rejects a missing signed file", () => {
    const fixture = createSignedBundleFixture({ "bin/control-rod": "original-bytes" });
    fs.unlinkSync(path.join(fixture.artifactDir, "bin", "control-rod"));

    const result = verifySignedArtifactDirectory(fixture.input);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("MISSING_FILE");
    }
  });

  it("fails closed when a stray uncovered file exists inside artifactDir", () => {
    const fixture = createSignedBundleFixture({
      "bin/control-rod": "binary-data",
    });

    // Inject an extra file not covered by the signed checksums list.
    fs.mkdirSync(path.join(fixture.artifactDir, "nested"), { recursive: true });
    fs.writeFileSync(path.join(fixture.artifactDir, "nested", "stray.so"), "injected");

    const result = verifySignedArtifactDirectory(fixture.input);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("UNCOVERED_FILE");
      expect(result.reason).toContain("nested/stray.so");
    }
  });

  it("rejects symlinks inside artifactDir (both listed and unlisted)", () => {
    // Case 1: Unlisted symlink inside artifactDir
    const outsideDir = createTempDir("cr-outside-");
    const secretFile = path.join(outsideDir, "secret.txt");
    fs.writeFileSync(secretFile, "outside-secret");

    const fixture1 = createSignedBundleFixture({ "app.bin": "payload" });
    fs.symlinkSync(secretFile, path.join(fixture1.artifactDir, "sneaky-link"));

    const res1 = verifySignedArtifactDirectory(fixture1.input);
    expect(res1.ok).toBe(false);
    if (!res1.ok) {
      expect(res1.code).toBe("SYMLINK_REJECTED");
    }

    // Case 2: Listed file replaced with a symlink pointing to a file with matching digest
    const fixture2 = createSignedBundleFixture({ "app.bin": "payload" });
    const outsideSameContent = path.join(outsideDir, "same.bin");
    fs.writeFileSync(outsideSameContent, "payload");
    fs.unlinkSync(path.join(fixture2.artifactDir, "app.bin"));
    fs.symlinkSync(outsideSameContent, path.join(fixture2.artifactDir, "app.bin"));

    const res2 = verifySignedArtifactDirectory(fixture2.input);
    expect(res2.ok).toBe(false);
    if (!res2.ok) {
      expect(res2.code).toBe("SYMLINK_REJECTED");
    }

    // Case 3: artifactDir itself is a symlink
    const symlinkArtifactDir = path.join(outsideDir, "artifact-link");
    fs.symlinkSync(fixture1.artifactDir, symlinkArtifactDir);
    const res3 = verifySignedArtifactDirectory({
      ...fixture1.input,
      artifactDir: symlinkArtifactDir,
    });
    expect(res3.ok).toBe(false);
    if (!res3.ok) {
      expect(res3.code).toBe("SYMLINK_REJECTED");
    }
  });

  it("rejects symlinked intermediate directories inside artifactDir", () => {
    const outsideDir = createTempDir("cr-outside-dir-");
    fs.writeFileSync(path.join(outsideDir, "payload.bin"), "escaped");

    const artifactDir = createTempDir();
    fs.symlinkSync(outsideDir, path.join(artifactDir, "sub"));

    const manifestBytes = Buffer.from(JSON.stringify({ version: "1.0.0" }), "utf8");
    const checksumsBytes = Buffer.from(`${sha256Hex("escaped")}  sub/payload.bin\n`, "utf8");
    const keyPair = generateEd25519KeyPair();
    const signatureBase64 = signBundle(manifestBytes, checksumsBytes, keyPair.privateKey);

    const result = verifySignedArtifactDirectory({
      artifactDir,
      manifestBytes,
      checksumsBytes,
      signatureBase64,
      trustedPublicKeysPem: [keyPair.publicKeyPem],
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("PATH_ESCAPE");
    }
  });

  it("rejects '..' path traversal, absolute paths, backslashes, duplicates, and malformed digests even when validly signed", () => {
    const artifactDir = createTempDir();
    fs.writeFileSync(path.join(artifactDir, "ok.txt"), "ok");
    const okHash = sha256Hex("ok");
    const manifestBytes = Buffer.from(JSON.stringify({ version: "1.0.0" }), "utf8");
    const keyPair = generateEd25519KeyPair();

    const badCases: Array<{ label: string; checksums: string; expectedCode: string }> = [
      {
        label: "parent traversal '..'",
        checksums: `${okHash}  ../escape.txt\n`,
        expectedCode: "INVALID_PATH",
      },
      {
        label: "nested traversal '..'",
        checksums: `${okHash}  a/../../escape.txt\n`,
        expectedCode: "INVALID_PATH",
      },
      {
        label: "absolute path",
        checksums: `${okHash}  /etc/passwd\n`,
        expectedCode: "INVALID_PATH",
      },
      {
        label: "backslash path",
        checksums: `${okHash}  bin\\control-rod\n`,
        expectedCode: "INVALID_PATH",
      },
      {
        label: "current-dir '.' segment",
        checksums: `${okHash}  ./ok.txt\n`,
        expectedCode: "INVALID_PATH",
      },
      {
        label: "duplicate path",
        checksums: `${okHash}  ok.txt\n${okHash}  ok.txt\n`,
        expectedCode: "DUPLICATE_PATH",
      },
      {
        label: "malformed short digest",
        checksums: `deadbeef  ok.txt\n`,
        expectedCode: "INVALID_CHECKSUMS",
      },
      {
        label: "single space separator",
        checksums: `${okHash} ok.txt\n`,
        expectedCode: "INVALID_CHECKSUMS",
      },
      {
        label: "NUL byte in checksums",
        checksums: `${okHash}  ok.txt\0\n`,
        expectedCode: "INVALID_CHECKSUMS",
      },
    ];

    for (const tc of badCases) {
      const checksumsBytes = Buffer.from(tc.checksums, "utf8");
      const signatureBase64 = signBundle(manifestBytes, checksumsBytes, keyPair.privateKey);
      const result = verifySignedArtifactDirectory({
        artifactDir,
        manifestBytes,
        checksumsBytes,
        signatureBase64,
        trustedPublicKeysPem: [keyPair.publicKeyPem],
      });

      expect(result.ok, `Expected failure for case: ${tc.label}`).toBe(false);
      if (!result.ok) {
        expect(result.code, `Unexpected error code for case: ${tc.label}`).toBe(tc.expectedCode);
      }
    }
  });
});
