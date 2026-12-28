import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import type { FastifyReply, FastifyRequest } from "fastify";

/** The installation's map tile source (CONTROLROD_MAP_TILE_URL): validated, and what the page needs from it. */

export interface MapTileSource {
  /** The URL template exactly as set, with {z}, {x} and {y}. */
  template: string;
  /** The CSP img-src source for it. A {s} subdomain becomes a *. wildcard host. */
  cspSource: string;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);
/** Letters, digits and hyphens in dot-separated labels, none starting or ending with a hyphen. */
const HOSTNAME = /^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))*$/;
/** Nothing that can end a CSP source, a header value or an HTML attribute may appear anywhere in the value. */
const FORBIDDEN = /[\u0000-\u0020\u007f-\u009f"'`<>\\^|]/;

/** Returns the source, or undefined for an unset (empty) or invalid value. `invalid` is set when a non-empty value was refused. */
export function parseMapTileUrl(value: string | undefined): { source?: MapTileSource; invalid: boolean } {
  const raw = value ?? "";
  if (raw.trim() === "") return { invalid: false };
  const refuse = { invalid: true };
  const template = raw.trim();
  if (FORBIDDEN.test(template)) return refuse;
  if (!["{z}", "{x}", "{y}"].every((p) => template.includes(p))) return refuse;
  // {s} may only be the first label of the host, so the wildcard in the policy is exactly that label.
  const subdomain = /^(https?:\/\/)\{s\}\./.test(template);
  const named = template.replace(/^(https?:\/\/)\{s\}\./, "$1s.");
  if ((named.split("/")[2] ?? "").includes("{")) return refuse;
  const concrete = named.replace(/\{[sxyz]\}/g, "0");
  let url: URL;
  try {
    url = new URL(concrete);
  } catch {
    return refuse;
  }
  if (url.username !== "" || url.password !== "") return refuse;
  const local = url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname);
  if (url.protocol !== "https:" && !local) return refuse;
  if (subdomain && local) return refuse;
  // {s} grants a wildcard, so the rest must be a name under a registered domain: at least two labels.
  if (subdomain && url.hostname.replace(/^s\./, "").split(".").length < 2) return refuse;
  const hostname = subdomain ? url.hostname.replace(/^s\./, "") : url.hostname;
  if (!local && !HOSTNAME.test(hostname)) return refuse;
  if (url.port !== "" && !/^\d{1,5}$/.test(url.port)) return refuse;
  const host = `${subdomain ? "*." : ""}${hostname}${url.port ? `:${url.port}` : ""}`;
  return { invalid: false, source: { template, cspSource: `${url.protocol}//${host}` } };
}

export function escapeHtmlAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/'/g, "&#39;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Adds the tile meta tag to the head of the served index.html. */
export function withMapTileMeta(html: string, source: MapTileSource): string {
  const tag = `<meta name="controlrod-map-tile-url" content="${escapeHtmlAttribute(source.template)}">`;
  return html.includes("</head>") ? html.replace("</head>", () => `${tag}\n</head>`) : `${tag}\n${html}`;
}

/**
 * Serves the web app's index.html with the tile meta tag. The injected document is rebuilt only when
 * the file's modification time changes, and goes out with the headers the static plugin gives the file.
 */
export function indexSender(indexPath: string, source: MapTileSource | undefined, chat = false) {
  let cached: { mtimeMs: number; html: string; etag: string; lastModified: string } | undefined;
  return async (reply: FastifyReply, request: FastifyRequest): Promise<FastifyReply> => {
    try {
      const { mtimeMs, mtime } = await stat(indexPath);
      if (!cached || cached.mtimeMs !== mtimeMs) {
        const index = await readFile(indexPath, "utf8");
        const template = source ? withMapTileMeta(index, source) : index;
        const html = chat ? template.replace("</head>", '<meta name="controlrod-chat" content="enabled">\n</head>') : template;
        cached = { mtimeMs, html, etag: `"${createHash("sha1").update(html).digest("hex")}"`, lastModified: mtime.toUTCString() };
      }
    } catch {
      return reply.code(404).send({ code: "not-found", message: "Not found" });
    }
    reply.header("etag", cached.etag).header("last-modified", cached.lastModified).header("cache-control", "public, max-age=0");
    if (request.headers["if-none-match"] === cached.etag) return reply.code(304).send();
    return reply.type("text/html; charset=utf-8").send(cached.html);
  };
}
