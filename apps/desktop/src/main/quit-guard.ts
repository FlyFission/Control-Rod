export interface QuitGuardDeps {
  /** Returns the number of agent runs that are currently working. */
  getActiveRunCount: () => number;
  /** Shows a native confirmation dialog; resolves with Electron's response index (0 = Cancel, 1 = Quit). */
  showConfirmDialog: (activeRuns: number) => Promise<{ response: number }>;
  /** Called when the user confirms the quit. Responsible for the actual exit sequence. */
  doQuit: () => void;
}

/**
 * Guards application quit when agent runs are still working.
 *
 * Call handleBeforeQuit() from the Electron 'before-quit' event handler.
 * If it returns true, call event.preventDefault() — the guard will call doQuit()
 * asynchronously if the user confirms. If it returns false, let the quit proceed.
 */
export class QuitGuard {
  private confirming = false;
  private allowed = false;

  constructor(private readonly deps: QuitGuardDeps) {}

  handleBeforeQuit(): boolean {
    if (this.allowed) return false;
    const count = this.deps.getActiveRunCount();
    if (count <= 0) return false;
    if (this.confirming) return true;
    this.confirming = true;
    void this.deps
      .showConfirmDialog(count)
      .then(({ response }) => {
        this.confirming = false;
        if (response === 1) {
          this.allowed = true;
          this.deps.doQuit();
        }
      })
      .catch(() => {
        this.confirming = false;
      });
    return true;
  }
}
