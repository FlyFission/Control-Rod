import { useSyncExternalStore } from "react";
import { terminalWaitStore } from "../lib/terminalSigning.js";

/**
 * Shown while a step waits for a signature and a security key is added: how to sign from a terminal.
 * One line, one action (stop waiting).
 */
export function TerminalSignHint() {
  const wait = useSyncExternalStore(terminalWaitStore.subscribe, terminalWaitStore.get);
  if (!wait) return null;
  return (
    <div className="terminal-sign-hint" role="status">
      <p>
        {wait.passkey ? "Or sign from a terminal: " : "Sign from a terminal: "}
        run <code>controlrod sign</code> and touch your security key.
      </p>
      <button type="button" className="secondary" onClick={wait.stop}>
        Stop waiting
      </button>
    </div>
  );
}
