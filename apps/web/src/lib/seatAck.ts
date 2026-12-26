import { useCallback, useSyncExternalStore } from "react";

/**
 * Which seat outages the person has acknowledged. An outage is named by seat id, window id and
 * reset time (see Seat.outageKey), so an acknowledgement stays quiet across reloads and a new
 * outage, with a new reset time, flashes again. Kept in this browser only.
 */
export const SEAT_ACK_KEY = "cr.seat-acks.v1";
const EVENT = "cr-seat-acks";
const KEEP = 100;

function read(): string {
  try {
    return window.localStorage.getItem(SEAT_ACK_KEY) ?? "[]";
  } catch {
    return "[]";
  }
}

function parse(raw: string): string[] {
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function subscribe(fn: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === SEAT_ACK_KEY) fn();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(EVENT, fn);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(EVENT, fn);
  };
}

export function acknowledgeOutage(key: string): void {
  const have = parse(read());
  if (have.includes(key)) return;
  try {
    window.localStorage.setItem(SEAT_ACK_KEY, JSON.stringify([...have, key].slice(-KEEP)));
  } catch {
    // Storage is full or blocked: the alarm will flash again after a reload, which is the safe failure.
  }
  window.dispatchEvent(new Event(EVENT));
}

/** The acknowledged outage keys, live across components and tabs. */
export function useSeatAcks(): { isAcked: (key: string | null) => boolean; ack: (key: string) => void } {
  const raw = useSyncExternalStore(subscribe, read, () => "[]");
  const acked = parse(raw);
  const isAcked = useCallback((key: string | null) => key !== null && acked.includes(key), [raw]);
  return { isAcked, ack: acknowledgeOutage };
}

/** True while the person asks for less motion. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(
    (fn) => {
      const mq = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
      mq?.addEventListener?.("change", fn);
      return () => mq?.removeEventListener?.("change", fn);
    },
    () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => false,
  );
}
