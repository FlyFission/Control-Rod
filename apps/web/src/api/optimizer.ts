import { ApiError, openResponse } from "./client.js";
import type { Request, Result } from "../../../../services/api/src/optimizer/types.js";
export type { Request, Result, Device, Hardware, Saved, Service } from "../../../../services/api/src/optimizer/types.js";

// Same cookie session and sign-out handling as Chat. Never retry a prompt.
export async function optimize(request: Request, signal?: AbortSignal): Promise<Result> {
  const response = await openResponse("/chat/optimize", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request),
    redirect: "error",
    ...(signal ? { signal } : {}),
  });
  if (response.status === 404)
    throw new ApiError(404, "optimizer-disabled", "Local setup is unavailable. Check that Chat is enabled and Control Rod is up to date.");
  const data = await response.json();
  if (!response.ok)
    throw new ApiError(response.status, data?.code ?? "optimizer-failed", data?.message ?? "Could not check this service.");
  return data as Result;
}
