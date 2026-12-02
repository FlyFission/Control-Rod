/**
 * Passkeys are deferred while Control Rod gets to a working first version (Ben, 2026-12-02):
 * "make this functional first and then we could add safeguards". Until CONTROLROD_PASSKEYS=on,
 * a press by a signed-in person stands in wherever a passkey was asked for. The person, their
 * authority and the version they saw are still checked. Signing in still uses a passkey or a
 * one-time link from `controlrod open`. Set CONTROLROD_PASSKEYS=on to ask for passkeys again.
 */
export function passkeysOn(): boolean {
  return process.env.CONTROLROD_PASSKEYS === "on";
}
