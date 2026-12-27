import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, ApiError, explain } from "../api/client.js";
import { adoptSession, sessionGeneration } from "../lib/session.js";
import type { Session } from "../api/types.js";
import { browserPasskeys, type Passkeys } from "../lib/decide.js";
import { deviceWords, passkeyHint } from "../lib/passkeyErrors.js";
import { TileGlyphIcon } from "../design/instruments/AnnunciatorTile.js";
import { captureInvitation, forgetInvitation, heldInvitation } from "../lib/invitation.js";
import { captureSetupLink, forgetSetupLink, heldSetupLink, looksLikeSetupCode, SETUP_CODE_SHAPE_MESSAGE } from "../lib/setup-code.js";
import { desktopBridge } from "../lib/attention.js";
import "./screens.css";

/**
 * First run registers a passkey for the first person; a person an administrator invited registers
 * theirs from the invitation link; later visits sign in with a passkey.
 */
/**
 * Refusals that mean this page was drawn from an out-of-date session (a second tab, or a page the
 * browser restored with Back): the machine is already set up, or this browser is already signed in.
 * The page reloads the session and redraws itself instead of showing a refusal meant for other cases.
 */
const STALE_SESSION = new Set(["own-account-only", "forbidden", "step-up-required", "not-registered", "already-set-up"]);
const OPEN_COMMAND = "controlrod open";

export function SignIn({ session, passkeys = browserPasskeys }: { session: Session; passkeys?: Passkeys }) {
  const qc = useQueryClient();
  const words = deviceWords();
  // Normally taken at startup (capture-invitation.ts); taking it again here is harmless.
  const [invitation] = useState(() => (captureInvitation(), heldInvitation()));
  // A setup link (`#setup=<code>&name=<name>`) is taken out of the address at once and kept in memory.
  // On a machine that is already set up it is only dropped.
  const [link] = useState(() => {
    captureSetupLink();
    const held = heldSetupLink();
    if (session.registered) forgetSetupLink();
    return session.registered ? undefined : held;
  });
  const [name, setName] = useState(link?.name ?? "");
  const [setupCode, setSetupCode] = useState("");
  const needsCode = session.setup_code_required === true;
  // The code from the link, until the person chooses to type one instead.
  const [typeInstead, setTypeInstead] = useState(false);
  const linkedCode = needsCode && !typeInstead ? link?.code : undefined;
  const [codeProblem, setCodeProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [waitingInBrowser, setWaitingInBrowser] = useState(false);
  const [copyState, setCopyState] = useState<"" | "copied" | "failed">("");
  const nameRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const bridge = desktopBridge();
  // The desktop window cannot create a passkey, so first-run there hands off to the browser.
  // With passkeys off nothing needs the browser: the person types a name and is in, in this window too.
  const passkeysOff = session.passkeys === "off";
  const handOff = !session.registered && invitation === undefined && !passkeysOff ? bridge?.openSetupInBrowser : undefined;

  const copyOpenCommand = () => {
    try {
      const done = navigator.clipboard?.writeText(OPEN_COMMAND);
      if (!done) {
        setCopyState("failed");
        return;
      }
      void done.then(
        () => setCopyState("copied"),
        () => setCopyState("failed"),
      );
    } catch {
      setCopyState("failed");
    }
  };

  // Focus goes to the first empty field: the name, or the code when the name came with the link.
  useEffect(() => {
    if (session.registered || invitation !== undefined || handOff) return;
    if (name === "") nameRef.current?.focus();
    else if (needsCode && linkedCode === undefined) codeRef.current?.focus();
    // Only on first draw: later changes must not pull focus around while someone types.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (typeInstead) codeRef.current?.focus();
  }, [typeInstead]);

  const adopt = (s: Session) => adoptSession(qc, s);

  async function run(fn: () => Promise<Session>, onRefused?: (e: unknown) => void) {
    setBusy(true);
    setError(null);
    try {
      await adopt(await fn());
      forgetSetupLink();
    } catch (e) {
      onRefused?.(e);
      if (e instanceof ApiError && STALE_SESSION.has(e.code)) {
        // This read is outside the query cache, so the cache's cancellation cannot stop it. If a newer
        // session was adopted while it was in flight, its answer is about the earlier one: drop it.
        const startedUnder = sessionGeneration();
        const fresh = await api.session().catch(() => null);
        if (startedUnder !== sessionGeneration()) return;
        if (fresh !== null) {
          await adopt(fresh);
          if (!fresh.signed_in)
            setError(fresh.registered ? `This machine is already set up. ${(fresh as { passkeys?: string }).passkeys === "off" ? "Run controlrod open in a terminal to sign in." : "Sign in with your passkey."}` : "Set up this machine to continue.");
          return;
        }
      }
      setError(explain(e, "Sign-in did not go through. Try again."));
    } finally {
      setBusy(false);
    }
  }

  const register = () => {
    const code = needsCode ? (linkedCode ?? setupCode).trim() : undefined;
    // A code that cannot be one is said so beside the field; nothing is sent.
    if (code !== undefined && !looksLikeSetupCode(code)) {
      setError(null);
      setCodeProblem(SETUP_CODE_SHAPE_MESSAGE);
      setTypeInstead(true);
      codeRef.current?.focus();
      return Promise.resolve();
    }
    setCodeProblem(null);
    if (passkeysOff)
      return run(() => api.setUpOwner(name.trim(), code), (e) => {
        if (e instanceof ApiError && e.code === "setup-code") setTypeInstead(true);
      });
    return run(
      async () => {
        const { options } = await api.registerOptions(name.trim(), code);
        const credential = await passkeys.create(options);
        return api.registerVerify(credential);
      },
      (e) => {
        // A wrong code from the link: show the field so it can be typed.
        if (e instanceof ApiError && e.code === "setup-code") setTypeInstead(true);
      },
    );
  };

  const finishInBrowser = async () => {
    setError(null);
    setBusy(true);
    try {
      const opened = await handOff!();
      if (opened) setWaitingInBrowser(true);
      else setError(`Could not open your browser. Open ${window.location.origin} in it yourself.`);
    } catch {
      setError(`Could not open your browser. Open ${window.location.origin} in it yourself.`);
    } finally {
      setBusy(false);
    }
  };

  const acceptInvitation = () =>
    run(async () => {
      const { options } = await api.registerInvitedOptions(invitation!);
      const credential = await passkeys.create(options);
      const s = await api.registerVerify(credential);
      // Used once: kept in memory only for a retry until now.
      forgetInvitation();
      return s;
    });

  const signIn = () =>
    run(async () => {
      const { options } = await api.loginOptions();
      const assertion = await passkeys.get(options);
      return api.loginVerify(assertion);
    });

  const mode = invitation !== undefined ? "invitation" : session.registered ? "sign-in" : "register";
  return (
    <main className="signin" data-mode={mode}>
      {/* The plant at night, dimmed: raster art only, decorative. On a phone it crops to the core. */}
      <img
        className="signin-backdrop"
        src="/plant/base-1440.webp"
        srcSet="/plant/base-1440.webp 1440w, /plant/base.webp 2400w"
        sizes="100vw"
        alt=""
        aria-hidden="true"
        decoding="async"
      />
      <div className="signin-veil" aria-hidden="true" />
      <div className="signin-card" data-mode={mode} data-state={error !== null ? "error" : "ready"}>
        <span className="signin-corner signin-corner-tl" aria-hidden="true" />
        <span className="signin-corner signin-corner-tr" aria-hidden="true" />
        <span className="signin-corner signin-corner-bl" aria-hidden="true" />
        <span className="signin-corner signin-corner-br" aria-hidden="true" />
        <div className="signin-kicker mono" aria-hidden="true">
          <span className="signin-kicker-dot" />
          <span>{mode === "register" ? "FIRST-TIME SETUP" : mode === "invitation" ? "INVITATION" : "SIGN IN"}</span>
        </div>
        <div className="brand">
          <BrandMark />
          <span>Control Rod</span>
        </div>
        {invitation !== undefined ? (
          <>
            <h1>Accept your invitation</h1>
            <p className="muted">An administrator invited you. Next you create a passkey with {words.unlock} on this {words.device}. It signs every decision you make.</p>
            <button type="button" className="btn primary" onClick={acceptInvitation} disabled={busy}>
              {busy ? "Waiting for your passkey" : "Register my passkey"}
            </button>
          </>
        ) : session.registered ? (
          <>
            <h1>Sign in</h1>
            {session.has_passkey === false ? (
              passkeysOff ? (
                <div className="signin-command">
                  <p className="muted">
                    Open Control Rod from the desktop app, or run <code>{OPEN_COMMAND}</code> in a terminal. Either one signs you in.
                  </p>
                  <button type="button" className="btn primary" onClick={copyOpenCommand}>
                    {copyState === "copied" ? "Copied" : `Copy ${OPEN_COMMAND}`}
                  </button>
                  <p role="status" className={`small ${copyState === "failed" ? "error" : "muted"}`}>
                    {copyState === "copied"
                      ? "Copied. Paste it in a terminal to sign in."
                      : copyState === "failed"
                        ? "Couldn't copy here. Select the command above and copy it by hand."
                        : ""}
                  </p>
                </div>
              ) : (
                <p className="muted">
                  Passkeys are on, and none is added yet. Run <code>controlrod passkey add</code> in a terminal on this {words.device} to add one.
                </p>
              )
            ) : (
              <>
                <p className="muted">{passkeyHint()}</p>
                <button type="button" className="btn primary" onClick={signIn} disabled={busy}>
                  {busy ? "Waiting for your passkey" : "Sign in with passkey"}
                </button>
              </>
            )}
          </>
        ) : handOff ? (
          <div className="signin-handoff">
            <h1>Set up Control Rod</h1>
            <p className="muted">Creating your passkey needs your browser. It asks for {words.unlock} once.</p>
            <button type="button" className="btn primary" onClick={() => void finishInBrowser()} disabled={busy}>
              Finish setup in your browser
            </button>
            {waitingInBrowser && (
              <p role="status" className="small muted">
                Waiting for you to finish in the browser…
              </p>
            )}
          </div>
        ) : (
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy && name.trim().length > 0 && (!needsCode || linkedCode !== undefined || setupCode.trim().length > 0)) void register();
            }}
          >
            <h1>Set up Control Rod</h1>
            <p className="muted">
              {passkeysOff
                ? "Type your name and you are in. You can add a passkey later for extra protection."
                : `You need two things: your name and the setup code. Then your ${words.device} asks for ${words.unlock} once. That is how you sign in from now on. There is no password to choose or remember.`}
            </p>
            <label className="field">
              <span>Your name</span>
              <input ref={nameRef} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
            </label>
            {needsCode && linkedCode !== undefined && !passkeysOff && (
              <p className="small muted signin-prefilled">
                Setup code filled in from this {words.device}.{" "}
                <button type="button" className="signin-linkbutton" onClick={() => setTypeInstead(true)}>
                  Type it instead
                </button>
              </p>
            )}
            {needsCode && linkedCode === undefined && (
              <>
                <label className="field">
                  <span>Setup code</span>
                  <input
                    ref={codeRef}
                    className="signin-code mono"
                    value={setupCode}
                    onChange={(e) => {
                      setSetupCode(e.target.value);
                      setCodeProblem(null);
                    }}
                    placeholder="XXXX-XXXX-XXXX-XXXX"
                    autoComplete="one-time-code"
                    autoCapitalize="characters"
                    inputMode="text"
                    spellCheck={false}
                    aria-invalid={codeProblem !== null ? true : undefined}
                    aria-describedby={codeProblem !== null ? "setup-code-problem setup-code-help" : "setup-code-help"}
                  />
                </label>
                {codeProblem !== null && (
                  <p id="setup-code-problem" role="alert" className="signin-fieldmessage">
                    {codeProblem}
                  </p>
                )}
                <p id="setup-code-help" className="small muted">
                  A one-time code Control Rod made when it started. It is not a password you choose. To see it, open the{" "}
                  <code>setup-code</code> file in Control Rod's folder
                  {bridge ? "." : ", or look in the terminal where you started Control Rod."}
                </p>
              </>
            )}
            <button
              type="submit"
              className="btn primary"
              disabled={busy || name.trim().length === 0 || (needsCode && linkedCode === undefined && setupCode.trim().length === 0)}
            >
              {passkeysOff ? (busy ? "Starting" : "Start") : busy ? "Waiting for your passkey" : "Continue"}
            </button>
            {!passkeysOff && <p className="small muted signin-next">Next: your {words.device} asks for {words.unlock} to create your passkey.</p>}
          </form>
        )}
        {error !== null && (
          <div className="signin-error">
            <TileGlyphIcon glyph="cross" size={16} />
            <p role="alert" className="error">
              {error}
            </p>
          </div>
        )}
      </div>
    </main>
  );
}

export function BrandMark() {
  return (
    <svg width="24" height="24" viewBox="0 0 28 28" aria-hidden="true">
      <rect x="12" y="2" width="4" height="24" rx="2" style={{ fill: "var(--accent)" }} />
      <rect x="4" y="8" width="4" height="12" rx="2" style={{ fill: "var(--accent-dim)" }} />
      <rect x="20" y="8" width="4" height="12" rx="2" style={{ fill: "var(--accent-dim)" }} />
    </svg>
  );
}
