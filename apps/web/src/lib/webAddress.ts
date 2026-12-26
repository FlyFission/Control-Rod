/**
 * Web addresses for the side panel's browser view: what a person types becomes a page the panel can
 * show, or one plain reason it cannot.
 */
export type WebAddress = { ok: true; url: string; host: string } | { ok: false; reason: string };

const LOCAL_HOST = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\]|0\.0\.0\.0)(?::\d+)?(?:[/?#]|$)/i;

/**
 * Reads a typed address. "example.com" means https://example.com; "localhost:5173" means
 * http://localhost:5173 (a preview server on this computer rarely has a certificate). Only web pages
 * open: no javascript:, data:, file: or sign-in details in the address, and never Control Rod's own
 * pages, which already open in the app (and would get the app's own rights inside the frame).
 */
export function readWebAddress(typed: string, appOrigin: string | undefined = typeof window === "undefined" ? undefined : window.location.origin): WebAddress {
  const text = typed.trim();
  if (!text) return { ok: false, reason: "Type a web address." };
  const hasScheme = /^[a-z][a-z\d+.-]*:/i.test(text) && !/^[^/:]+:\d+(?:[/?#]|$)/.test(text);
  const withScheme = hasScheme ? text : `${LOCAL_HOST.test(text) ? "http" : "https"}://${text.replace(/^\/\//, "")}`;
  let u: URL;
  try {
    u = new URL(withScheme);
  } catch {
    return { ok: false, reason: "That is not a web address." };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { ok: false, reason: "Only web pages (http or https) open here." };
  if (!u.hostname || /\s/.test(text)) return { ok: false, reason: "That is not a web address." };
  if (u.username || u.password) return { ok: false, reason: "Leave sign-in details out of the address." };
  if (appOrigin && u.origin === appOrigin) return { ok: false, reason: "That is Control Rod itself. Open it from the menu instead." };
  return { ok: true, url: u.href, host: u.host };
}

/**
 * Sites known to refuse to show inside another app (they send X-Frame-Options or frame-ancestors).
 * Their links go straight to a new tab instead of a blank panel. GitHub Pages sites (github.io) do
 * show, so only github.com itself is listed.
 */
const REFUSES_FRAMES = ["github.com", "gitlab.com", "bitbucket.org", "google.com", "linkedin.com", "x.com", "twitter.com", "facebook.com"];

export function refusesFrames(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return true;
  }
  return REFUSES_FRAMES.some((h) => host === h || host.endsWith(`.${h}`));
}

/** Whether a link should open in the side panel's browser rather than a new tab. */
export function opensInPanel(href: string, appOrigin?: string): boolean {
  if (!/^https?:/i.test(href.trim())) return false;
  const read = readWebAddress(href, appOrigin);
  return read.ok && !refusesFrames(read.url);
}
