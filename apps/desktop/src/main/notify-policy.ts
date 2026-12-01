// Pure, Electron-free presence-aware notification policy.
// Suppresses a desktop notification only when the window is focused AND the viewer is already
// looking at the exact workspace/package/item that triggered the event.

export interface NotifyPolicyInput {
  windowFocused: boolean;
  activeKey?: string | undefined;
  eventKey?: string | undefined;
}

/**
 * Decide whether an incoming attention event should raise a desktop notification.
 * Suppresses only when the window is focused and both keys are present and equal.
 */
export function shouldNotify({ windowFocused, activeKey, eventKey }: NotifyPolicyInput): boolean {
  if (windowFocused && activeKey !== undefined && eventKey !== undefined && activeKey === eventKey) {
    return false;
  }
  return true;
}
