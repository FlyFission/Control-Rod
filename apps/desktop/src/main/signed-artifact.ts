// TOCTOU-free Ed25519 signed update artifact & full-tree coverage verifier (C-011).
// Uses only Node.js built-ins (node:crypto, node:fs, node:path) with zero external
// dependencies. Verifies the signature over caller-supplied in-memory bytes once,
// parses only those verified bytes, and validates every file and directory entry in
// the artifact tree with strict symlink and stray-file rejection.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export type SignedArtifactManifest = Record<string, unknown>;

export interface VerifySignedArtifactInput {
  /** Directory containing the extracted artifact files to verify. */
  artifactDir: string;
  /** Raw manifest JSON bytes (already read into memory once by the caller). */
  manifestBytes: Buffer | Uint8Array;
  /** Raw checksums file bytes (already read into memory once by the caller). */
  checksumsBytes: Buffer | Uint8Array;
  /** Base64-encoded Ed25519 signature over `manifestBytes || 0x00 || checksumsBytes`. */
  signatureBase64: string;
  /** Non-empty list of trusted Ed25519 public keys in PEM format. */
  trustedPublicKeysPem: readonly string[];
}

export type SignedArtifactErrorCode =
  | "NO_TRUSTED_KEYS"
  | "INVALID_SIGNATURE"
  | "INVALID_MANIFEST"
  | "INVALID_CHECKSUMS"
  | "DUPLICATE_PATH"
  | "INVALID_PATH"
  | "INVALID_ARTIFACT_DIR"
  | "MISSING_FILE"
  | "SYMLINK_REJECTED"
  | "NON_REGULAR_FILE"
  | "PATH_ESCAPE"
  | "CHECKSUM_MISMATCH"
  | "UNCOVERED_FILE"
  | "IO_ERROR";

export type VerifySignedArtifactResult =
  | {
      ok: true;
      manifest: SignedArtifactManifest;
      verifiedFiles: number;
    }
  | {
      ok: false;
      code: SignedArtifactErrorCode;
      reason: string;
    };

const ED25519_SIGNATURE_BYTES = 64;
const STRICT_BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const CHECKSUM_LINE_RE = /^([0-9a-fA-F]{64})  (.+)$/;
const HASH_READ_CHUNK_BYTES = 64 * 1024;

/**
 * Construct the canonical Ed25519 signing payload:
 * `manifestBytes || 0x00 || checksumsBytes`.
 *
 * The NUL separator domain-separates the manifest JSON from the checksums text
 * so bytes cannot slide across the boundary.
 */
export function buildSignedArtifactPayload(
  manifestBytes: Buffer | Uint8Array,
  checksumsBytes: Buffer | Uint8Array,
): Buffer {
  return Buffer.concat([
    Buffer.from(manifestBytes),
    Buffer.from([0]),
    Buffer.from(checksumsBytes),
  ]);
}

function decodeEd25519Signature(signatureBase64: string): Buffer | null {
  const trimmed = signatureBase64.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length % 4 !== 0 ||
    !STRICT_BASE64_RE.test(trimmed)
  ) {
    return null;
  }
  const decoded = Buffer.from(trimmed, "base64");
  if (decoded.length !== ED25519_SIGNATURE_BYTES) {
    return null;
  }
  return decoded;
}

function verifyPayloadSignature(
  payload: Buffer,
  signature: Buffer,
  trustedPublicKeysPem: readonly string[],
): boolean {
  for (const pem of trustedPublicKeysPem) {
    if (typeof pem !== "string" || pem.trim().length === 0) {
      continue;
    }
    try {
      const key = crypto.createPublicKey(pem);
      if (key.asymmetricKeyType !== "ed25519") {
        continue;
      }
      if (crypto.verify(null, payload, key, signature)) {
        return true;
      }
    } catch {
      // Ignore malformed PEM entries and continue trying remaining trusted keys.
    }
  }
  return false;
}

function parseVerifiedManifest(
  manifestBuf: Buffer,
): { ok: true; manifest: SignedArtifactManifest } | { ok: false; reason: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(manifestBuf.toString("utf8"));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, reason: `Manifest is not valid JSON: ${message}` };
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, reason: "Manifest JSON root must be an object" };
  }

  return { ok: true, manifest: parsed as SignedArtifactManifest };
}

function validateRelativePosixPath(relPath: string): string | null {
  if (relPath.length === 0) {
    return "Path must not be empty";
  }
  if (relPath.includes("\0")) {
    return "Path must not contain NUL bytes";
  }
  if (relPath.includes("\\")) {
    return "Path must not contain backslashes";
  }
  if (relPath.includes("\r")) {
    return "Path must not contain carriage returns";
  }
  if (relPath.startsWith("/") || path.posix.isAbsolute(relPath)) {
    return "Path must be relative, not absolute";
  }
  if (relPath.endsWith("/")) {
    return "Path must refer to a file, not a directory";
  }
  if (/^[A-Za-z]:/.test(relPath)) {
    return "Path must not contain a drive prefix";
  }

  const segments = relPath.split("/");
  for (const segment of segments) {
    if (segment.length === 0) {
      return "Path contains an empty segment";
    }
    if (segment === "." || segment === "..") {
      return `Path contains disallowed traversal segment "${segment}"`;
    }
  }

  return null;
}

type ParseChecksumsResult =
  | { ok: true; entries: Map<string, Buffer> }
  | { ok: false; code: "INVALID_CHECKSUMS" | "INVALID_PATH" | "DUPLICATE_PATH"; reason: string };

function parseVerifiedChecksums(checksumsBuf: Buffer): ParseChecksumsResult {
  if (checksumsBuf.includes(0)) {
    return {
      ok: false,
      code: "INVALID_CHECKSUMS",
      reason: "Checksums content contains NUL bytes",
    };
  }

  const text = checksumsBuf.toString("utf8");
  const rawLines = text.split("\n");
  // Allow a single trailing newline at EOF, standard for POSIX text files.
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === "") {
    rawLines.pop();
  }

  if (rawLines.length === 0) {
    return {
      ok: false,
      code: "INVALID_CHECKSUMS",
      reason: "Checksums list must contain at least one entry",
    };
  }

  const entries = new Map<string, Buffer>();

  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i];
    const lineNumber = i + 1;
    if (line === undefined || line.length === 0) {
      return {
        ok: false,
        code: "INVALID_CHECKSUMS",
        reason: `Checksums line ${lineNumber} is empty`,
      };
    }

    const match = CHECKSUM_LINE_RE.exec(line);
    if (!match) {
      return {
        ok: false,
        code: "INVALID_CHECKSUMS",
        reason: `Malformed checksums line ${lineNumber}: expected "<64-hex-sha256>  <relative-posix-path>"`,
      };
    }

    const hexDigest = match[1];
    const relPath = match[2];
    if (hexDigest === undefined || relPath === undefined) {
      return {
        ok: false,
        code: "INVALID_CHECKSUMS",
        reason: `Malformed checksums line ${lineNumber}`,
      };
    }

    const pathError = validateRelativePosixPath(relPath);
    if (pathError !== null) {
      return {
        ok: false,
        code: "INVALID_PATH",
        reason: `Invalid path on checksums line ${lineNumber} ("${relPath}"): ${pathError}`,
      };
    }

    if (entries.has(relPath)) {
      return {
        ok: false,
        code: "DUPLICATE_PATH",
        reason: `Duplicate checksum entry for path "${relPath}"`,
      };
    }

    entries.set(relPath, Buffer.from(hexDigest.toLowerCase(), "hex"));
  }

  return { ok: true, entries };
}

function isStrictlyInsideDir(canonicalRoot: string, canonicalTarget: string): boolean {
  const rel = path.relative(canonicalRoot, canonicalTarget);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function hashRegularFileNoFollow(filePath: string):
  | { ok: true; digest: Buffer }
  | { ok: false; code: "SYMLINK_REJECTED" | "NON_REGULAR_FILE" | "IO_ERROR"; reason: string } {
  const openFlags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
  let fd: number | undefined;
  try {
    fd = fs.openSync(filePath, openFlags);
    const fdStat = fs.fstatSync(fd);
    if (!fdStat.isFile()) {
      return {
        ok: false,
        code: "NON_REGULAR_FILE",
        reason: `Opened descriptor for "${filePath}" is not a regular file`,
      };
    }

    const hash = crypto.createHash("sha256");
    const chunk = Buffer.allocUnsafe(HASH_READ_CHUNK_BYTES);
    for (;;) {
      const bytesRead = fs.readSync(fd, chunk, 0, chunk.length, null);
      if (bytesRead === 0) {
        break;
      }
      hash.update(bytesRead === chunk.length ? chunk : chunk.subarray(0, bytesRead));
    }
    return { ok: true, digest: hash.digest() };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "ELOOP") {
      return {
        ok: false,
        code: "SYMLINK_REJECTED",
        reason: `Refused to follow symlink at "${filePath}"`,
      };
    }
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      code: "IO_ERROR",
      reason: `Failed to read "${filePath}": ${message}`,
    };
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close errors after read/failure.
      }
    }
  }
}

function verifyFullTreeCoverage(
  canonicalArtifactDir: string,
  checksumEntries: ReadonlyMap<string, Buffer>,
): { ok: true } | { ok: false; code: SignedArtifactErrorCode; reason: string } {
  const walk = (
    currentDir: string,
    relPrefix: string,
  ): { ok: true } | { ok: false; code: SignedArtifactErrorCode; reason: string } => {
    let names: string[];
    try {
      names = fs.readdirSync(currentDir);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        code: "IO_ERROR",
        reason: `Failed to read directory "${currentDir}": ${message}`,
      };
    }

    for (const name of names) {
      const fullPath = path.join(currentDir, name);
      const relPosix = relPrefix.length > 0 ? `${relPrefix}/${name}` : name;

      let stat: fs.Stats;
      try {
        stat = fs.lstatSync(fullPath);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          ok: false,
          code: "IO_ERROR",
          reason: `Failed to lstat "${relPosix}": ${message}`,
        };
      }

      if (stat.isSymbolicLink()) {
        return {
          ok: false,
          code: "SYMLINK_REJECTED",
          reason: `Symlink rejected inside artifact directory: "${relPosix}"`,
        };
      }

      if (stat.isDirectory()) {
        let realDir: string;
        try {
          realDir = fs.realpathSync(fullPath);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          return {
            ok: false,
            code: "IO_ERROR",
            reason: `Failed to resolve directory "${relPosix}": ${message}`,
          };
        }
        if (!isStrictlyInsideDir(canonicalArtifactDir, realDir)) {
          return {
            ok: false,
            code: "PATH_ESCAPE",
            reason: `Directory "${relPosix}" resolves outside artifact directory`,
          };
        }
        const childResult = walk(fullPath, relPosix);
        if (!childResult.ok) {
          return childResult;
        }
        continue;
      }

      if (stat.isFile()) {
        if (!checksumEntries.has(relPosix)) {
          return {
            ok: false,
            code: "UNCOVERED_FILE",
            reason: `Uncovered stray file inside artifact directory: "${relPosix}"`,
          };
        }
        continue;
      }

      return {
        ok: false,
        code: "NON_REGULAR_FILE",
        reason: `Non-regular filesystem entry rejected inside artifact directory: "${relPosix}"`,
      };
    }

    return { ok: true };
  };

  return walk(canonicalArtifactDir, "");
}

/**
 * Verify a signed update artifact directory without TOCTOU re-reads of manifest
 * or checksums metadata.
 *
 * Steps:
 * 1. Snapshot caller-provided `manifestBytes` and `checksumsBytes` in memory and
 *    verify the Ed25519 signature over `manifestBytes || 0x00 || checksumsBytes`
 *    against `trustedPublicKeysPem`.
 * 2. Parse only those verified bytes (manifest JSON + strict SHA-256 checksums).
 * 3. Verify every listed file exists as a regular file strictly inside canonical
 *    `artifactDir` (rejecting symlinks, directories, FIFOs, devices) and matches
 *    its signed SHA-256 digest via `crypto.timingSafeEqual`.
 * 4. Walk the entire `artifactDir` tree via `lstatSync`, rejecting any symlink,
 *    non-regular entry, or regular file not covered by the signed checksums list.
 */
export function verifySignedArtifactDirectory(
  input: VerifySignedArtifactInput,
): VerifySignedArtifactResult {
  if (!input.trustedPublicKeysPem || input.trustedPublicKeysPem.length === 0) {
    return {
      ok: false,
      code: "NO_TRUSTED_KEYS",
      reason: "At least one trusted Ed25519 public key PEM is required",
    };
  }

  const signature = decodeEd25519Signature(input.signatureBase64);
  if (signature === null) {
    return {
      ok: false,
      code: "INVALID_SIGNATURE",
      reason: "Signature must be a valid base64-encoded 64-byte Ed25519 signature",
    };
  }

  // Snapshot the caller's buffers once so subsequent verification and parsing
  // operate on identical, immutable bytes.
  const manifestBuf = Buffer.from(input.manifestBytes);
  const checksumsBuf = Buffer.from(input.checksumsBytes);
  const payload = buildSignedArtifactPayload(manifestBuf, checksumsBuf);

  if (!verifyPayloadSignature(payload, signature, input.trustedPublicKeysPem)) {
    return {
      ok: false,
      code: "INVALID_SIGNATURE",
      reason: "Ed25519 signature verification failed against all trusted public keys",
    };
  }

  const parsedManifest = parseVerifiedManifest(manifestBuf);
  if (!parsedManifest.ok) {
    return {
      ok: false,
      code: "INVALID_MANIFEST",
      reason: parsedManifest.reason,
    };
  }

  const parsedChecksums = parseVerifiedChecksums(checksumsBuf);
  if (!parsedChecksums.ok) {
    return parsedChecksums;
  }

  // Validate artifactDir itself before inspecting any entries.
  let artifactStat: fs.Stats;
  try {
    artifactStat = fs.lstatSync(input.artifactDir);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      code: "INVALID_ARTIFACT_DIR",
      reason: `Artifact directory is inaccessible: ${message}`,
    };
  }

  if (artifactStat.isSymbolicLink()) {
    return {
      ok: false,
      code: "SYMLINK_REJECTED",
      reason: "Artifact directory itself must not be a symlink",
    };
  }
  if (!artifactStat.isDirectory()) {
    return {
      ok: false,
      code: "INVALID_ARTIFACT_DIR",
      reason: "Artifact path is not a directory",
    };
  }

  let canonicalArtifactDir: string;
  try {
    canonicalArtifactDir = fs.realpathSync(input.artifactDir);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      code: "INVALID_ARTIFACT_DIR",
      reason: `Failed to resolve canonical artifact directory: ${message}`,
    };
  }

  // Verify every listed entry in the signed checksums map.
  for (const [relPath, expectedDigest] of parsedChecksums.entries) {
    const candidatePath = path.join(canonicalArtifactDir, ...relPath.split("/"));

    let entryStat: fs.Stats;
    try {
      entryStat = fs.lstatSync(candidatePath);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === "ENOENT") {
        return {
          ok: false,
          code: "MISSING_FILE",
          reason: `Signed file missing from artifact directory: "${relPath}"`,
        };
      }
      const message = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        code: "IO_ERROR",
        reason: `Failed to lstat "${relPath}": ${message}`,
      };
    }

    if (entryStat.isSymbolicLink()) {
      return {
        ok: false,
        code: "SYMLINK_REJECTED",
        reason: `Signed path "${relPath}" is a symlink`,
      };
    }

    if (!entryStat.isFile()) {
      return {
        ok: false,
        code: "NON_REGULAR_FILE",
        reason: `Signed path "${relPath}" is not a regular file`,
      };
    }

    let realFilePath: string;
    try {
      realFilePath = fs.realpathSync(candidatePath);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        code: "IO_ERROR",
        reason: `Failed to resolve realpath for "${relPath}": ${message}`,
      };
    }

    if (!isStrictlyInsideDir(canonicalArtifactDir, realFilePath)) {
      return {
        ok: false,
        code: "PATH_ESCAPE",
        reason: `Signed path "${relPath}" resolves outside artifact directory`,
      };
    }

    const hashed = hashRegularFileNoFollow(candidatePath);
    if (!hashed.ok) {
      return hashed;
    }

    if (
      hashed.digest.length !== expectedDigest.length ||
      !crypto.timingSafeEqual(hashed.digest, expectedDigest)
    ) {
      return {
        ok: false,
        code: "CHECKSUM_MISMATCH",
        reason: `SHA-256 digest mismatch for "${relPath}"`,
      };
    }
  }

  // Full-tree coverage check: ensure no symlinks, non-regular entries, or
  // uncovered stray files exist anywhere inside artifactDir.
  const coverage = verifyFullTreeCoverage(canonicalArtifactDir, parsedChecksums.entries);
  if (!coverage.ok) {
    return coverage;
  }

  return {
    ok: true,
    manifest: parsedManifest.manifest,
    verifiedFiles: parsedChecksums.entries.size,
  };
}
