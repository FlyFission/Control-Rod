import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client.js";
import type { ReplacedCard } from "../api/types.js";

const NONE: readonly ReplacedCard[] = [];

/**
 * Stopped cards whose GitHub issue another card has since finished. They ask nothing of anyone, so the
 * Board lists them under Closed cards. Under the "packages" key, so what refreshes cards refreshes this;
 * until it is read, every card shows as it always did.
 */
export function useReplaced(): readonly ReplacedCard[] {
  const q = useQuery({ queryKey: ["packages", "replaced"], queryFn: api.replacedCards });
  return Array.isArray(q.data) ? q.data : NONE;
}
