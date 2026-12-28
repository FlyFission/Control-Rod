import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { api, ApiError } from "../api/client.js";
import type { AdminView } from "../api/types.js";
import { readSession } from "./storage.js";

/** Set for this browser session when the person chooses "Skip for now" on the setup page. */
export const SETUP_SKIPPED_KEY = "cr.setupSkipped";

/**
 * Whether this person may confirm setup: the first person (bootstrap) or anyone allowed setup.record.
 * Before the admin read answers, only a refusal (403) says no.
 */
export function mayRecordSetup(admin: AdminView | undefined, error: unknown): boolean {
  return admin !== undefined
    ? Boolean(admin.bootstrap) || admin.actions.some((a) => a.command === "setup.record" && a.allowed)
    : !(error instanceof ApiError && error.status === 403);
}

/**
 * Opens setup until the person has confirmed it once (docs/patterns/onboarding.md step 3). "Skip for
 * now" holds for this browser session only, so the next visit asks again until setup is done.
 */
export function useFirstRunSetup(path: string) {
  const navigate = useNavigate();
  const setup = useQuery({ queryKey: ["setup"], queryFn: api.setup });
  const shouldCheck =
    setup.data?.confirmed === false && !/^\/chat(?:\/|$)/.test(path) && path !== "/setup" && readSession(SETUP_SKIPPED_KEY) !== "1";
  const admin = useQuery({
    queryKey: ["admin"],
    queryFn: api.admin,
    enabled: shouldCheck,
  });
  const canRecordSetup = mayRecordSetup(admin.data, admin.error);
  useEffect(() => {
    if (shouldCheck && !admin.isLoading && canRecordSetup) void navigate({ to: "/setup" });
  }, [shouldCheck, admin.isLoading, canRecordSetup, navigate]);
}
