/** The installation's map tile source (CONTROLROD_MAP_TILE_URL): validated, and what the page needs from it. */

export interface MapTileSource {
  /** The URL template exactly as set, with {z}, {x} and {y}. */
  template: string;
  /** The CSP img-src source for it. A {s} subdomain becomes a *. wildcard host. */
  cspSource: string;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

/** Returns the source, or undefined for an unset (empty) or invalid value. `invalid` is set when a non-empty value was refused. */
export function parseMapTileUrl(value: string | undefined): { source?: MapTileSource; invalid: boolean } {
  const template = (value ?? "").trim();
  if (template === "") return { invalid: false };
  const refuse = { invalid: true };
  if (!["{z}", "{x}", "{y}"].every((p) => template.includes(p))) return refuse;
  // {s} may only be the first label of the host, so the wildcard in the policy is exactly that label.
  const subdomain = /^(https?:\/\/)\{s\}\./.exec(template);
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
  const host = subdomain ? `*.${url.host.replace(/^s\./, "")}` : url.host;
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
