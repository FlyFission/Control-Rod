import { createHash, randomUUID } from "node:crypto";
import {
  closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync,
  readSync, renameSync, rmSync, writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { chatCandidate, type Target } from "./rig/endpoint.mjs";
import { tailnetIPv4 } from "./rig/inventory.mjs";

export const PORTS = [8000, 8080, 1234];
export const MAX_SAVED = 6;
export type Connection = { id: string; target: Target; model: string };
const LIMIT = 16 * 1024;
const ownerKey = (owner: string) => createHash("sha256").update(owner).digest("hex");
const location = (home: string, owner: string) => join(home, "optimizer-" + ownerKey(owner) + ".json");

export function targetName(target: Target): string {
  return target.kind === "peer" ? target.name : "This computer · port " + target.port;
}

function validTarget(target: Target): boolean {
  if (target?.kind === "local") return PORTS.includes(target.port);
  return target?.kind === "peer" && typeof target.name === "string" &&
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(target.name) &&
    typeof target.id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(target.id) &&
    typeof target.dns === "string" && target.dns.length <= 253 &&
    target.dns.startsWith(target.name + ".") && target.dns.endsWith(".ts.net") &&
    tailnetIPv4(target.ip);
}

function validSet(entries: Connection[]): boolean {
  if (!Array.isArray(entries) || entries.length > MAX_SAVED) return false;
  const names = new Set<string>();
  const ids = new Set<string>();
  for (const entry of entries) {
    if (typeof entry?.id !== "string" || !/^[0-9a-f-]{36}$/.test(entry.id) ||
        !validTarget(entry.target) || !chatCandidate({ id: entry.model })) return false;
    const key = targetName(entry.target) + "/" + entry.model;
    if (names.has(key) || ids.has(entry.id)) return false;
    names.add(key);
    ids.add(entry.id);
  }
  return true;
}

// Private settings, never prompts, test tickets or authorization to change the
// default Chat recipient. Resolve the file from the authenticated identity only.
export function readConnections(home: string, owner: string): Connection[] {
  const path = location(home, owner);
  const before = lstatSync(path, { throwIfNoEntry: false });
  if (!before) return [];
  if (!before.isFile()) throw Error("Invalid settings file");
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.dev !== before.dev || stat.ino !== before.ino || stat.nlink !== 1 ||
        stat.size > LIMIT || (process.platform !== "win32" && ((stat.mode & 0o077) || stat.uid !== process.getuid?.())))
      throw Error("Invalid settings file");
    const bytes = Buffer.alloc(stat.size);
    if (readSync(fd, bytes) !== bytes.length) throw Error("Incomplete settings file");
    const data = JSON.parse(bytes.toString("utf8"));
    if (data?.version !== 1 || data.owner !== ownerKey(owner) || !validSet(data.connections))
      throw Error("Invalid settings");
    return data.connections;
  } finally {
    closeSync(fd);
  }
}

// Read-modify-write is synchronous in the single local control plane, so
// concurrent requests cannot replace one another's saves between awaits.
export function writeConnections(home: string, owner: string, entries: Connection[]) {
  if (!validSet(entries)) throw Error("Invalid settings");
  const path = location(home, owner);
  const tmp = path + "." + randomUUID() + ".tmp";
  mkdirSync(home, { recursive: true, mode: 0o700 });
  try {
    const body = JSON.stringify({ version: 1, owner: ownerKey(owner), connections: entries });
    writeFileSync(tmp, body, { mode: 0o600, flag: "wx", flush: true });
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
}
