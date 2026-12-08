/**
 * The one-time setup code for the first passkey. Control Rod makes it when it starts (a 16 character
 * code such as AB12-CD34-EF56-7890) so that someone else who can reach this page cannot set it up first.
 * The code can also arrive in the address's fragment (`#setup=<code>&name=<name>`), which a browser never
 * sends to a server. Like the invitation (invitation.ts) it is taken out of the address at once and then
 * lives only in memory until the registration call, the only place it is ever sent.
 */

/** What the browser can check about a code before asking the server: 16 letters or digits once spaces and dashes go. */
export function looksLikeSetupCode(raw: string): boolean {
  return /^[A-Za-z0-9]{16}$/.test(raw.replace(/[\s-]/g, ""));
}

/** Said under the field when the shape is wrong. Not the server's refusal box: nothing was sent. */
export const SETUP_CODE_SHAPE_MESSAGE =
  "That doesn't look like a setup code. It looks like ABCD-1234-EF56-7890 and comes from Control Rod, not from you.";

export interface SetupLink {
  code: string;
  name?: string;
}

const NAME_MAX = 60;

/** The code and optional name in an address fragment, and the fragment without them. Pure. */
export function parseSetupFragment(hash: string): { link?: SetupLink; rest: string } {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  if (!params.has("setup") && !params.has("name")) return { rest: hash };
  const code = (params.get("setup") ?? "").trim();
  const name = (params.get("name") ?? "").trim().slice(0, NAME_MAX);
  params.delete("setup");
  params.delete("name");
  const rest = params.toString();
  // A name alone is not ours to take: only a fragment that carries a code is a setup link.
  const link: SetupLink | undefined = code ? { code, ...(name ? { name } : {}) } : undefined;
  return { ...(link ? { link } : {}), rest: rest ? `#${rest}` : "" };
}

let held: SetupLink | undefined;

/** Moves a setup code in the address into memory and clears it from the address and its history entry. */
export function captureSetupLink(): void {
  const { link, rest } = parseSetupFragment(window.location.hash);
  if (!link) return;
  held = link;
  window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search + rest);
}

/** The setup link waiting to be used, if any. */
export const heldSetupLink = (): SetupLink | undefined => held;

/** Forgets the code (once registered, or when this machine turns out to be set up already). */
export function forgetSetupLink(): void {
  held = undefined;
}
