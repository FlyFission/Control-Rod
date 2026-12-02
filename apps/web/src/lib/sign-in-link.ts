import { api } from "../api/client.js";

/**
 * A one-time sign-in code from `controlrod open` travels in the address's fragment (never sent to a
 * server). It is taken out of the address at once, then exchanged for a session; the same page reloads
 * signed in. A spent or expired code just lands on the normal sign-in page.
 */
export function captureSignInLink(): void {
  const m = /(?:^|[#&])signin=([A-Za-z0-9_-]+)/.exec(window.location.hash);
  if (!m) return;
  window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  void api.signInLink(m[1]!).then(
    () => window.location.replace(window.location.pathname + window.location.search),
    (e: unknown) => console.warn("Control Rod sign-in link:", e instanceof Error ? e.message : e),
  );
}
