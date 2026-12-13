import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client.js";

/**
 * Whether this Control Rod asks for passkeys: "off" while they are deferred and a press by the
 * signed-in person stands in for them (CONTROLROD_PASSKEYS, the default), "on" when they are
 * required, undefined until the session is read. Words about signing follow this, never an assumption.
 */
export function usePasskeySetting(): "on" | "off" | undefined {
  const session = useQuery({ queryKey: ["session"], queryFn: api.session });
  return (session.data as { passkeys?: "on" | "off" } | undefined)?.passkeys;
}
