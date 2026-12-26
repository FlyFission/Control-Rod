import { createHash } from "node:crypto";

/** The hex sha256 of exact bytes. A leaf module, so a digest never needs an import of basis.ts. */
export const rawSha256 = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
