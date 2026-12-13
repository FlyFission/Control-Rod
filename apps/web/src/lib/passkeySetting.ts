import { type QueryClient, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "../api/client.js";

type PasskeySetting = "on" | "off" | undefined;

const read = (data: unknown): PasskeySetting => (data as { passkeys?: "on" | "off" } | undefined)?.passkeys;

/**
 * Whether this Control Rod asks for passkeys: "off" while they are deferred and a press by the
 * signed-in person stands in for them (CONTROLROD_PASSKEYS, the default), "on" when they are
 * required, undefined until the session is read. Words about signing follow this, never an assumption.
 */
export function usePasskeySetting(): PasskeySetting {
  const session = useQuery({ queryKey: ["session"], queryFn: api.session });
  return read(session.data);
}

/**
 * The same setting for a screen that may render without a query client (WorkflowEditor): undefined
 * when there is none, so its words stay neutral rather than throwing.
 */
export function usePasskeySettingFrom(client: QueryClient | undefined): PasskeySetting {
  const [value, setValue] = useState<PasskeySetting>(() => read(client?.getQueryData(["session"])));
  useEffect(() => {
    if (!client) return;
    const update = () => setValue(read(client.getQueryData(["session"])));
    update();
    void client.ensureQueryData({ queryKey: ["session"], queryFn: api.session }).then(update, () => undefined);
    return client.getQueryCache().subscribe(update);
  }, [client]);
  return value;
}
