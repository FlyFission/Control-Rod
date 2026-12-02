import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client.js";
import { SIGNING_PRESETS } from "./signing.js";

/**
 * The owner's signed default for what needs a passkey (set once in Setup). A project made without
 * its own settings follows it. `known` is false until it has been read, so a page never says "not
 * set" about something it has not looked at yet.
 */
export function useDefaultSigning() {
  const admin = useQuery({ queryKey: ["admin"], queryFn: api.admin });
  const policy = admin.data?.default_signing_policy ?? null;
  return { known: admin.isSuccess, policy };
}

/** The preset's name as the page shows it. */
export const presetLabel = (preset: string): string =>
  preset === "custom" ? "Custom" : (SIGNING_PRESETS.find((p) => p.id === preset)?.label ?? preset);
