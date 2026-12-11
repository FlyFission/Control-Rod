// How the launcher restarts a run daemon that exited on its own: after 1 s, then 2, 4, 8 and 16 s
// while it keeps dying soon after each start; a daemon that ran for a minute or more counts as
// healthy again, so a rare crash days apart always gets a restart. After `limit` quick deaths in a
// row it gives up (null), so a daemon that cannot run does not spin.
export function daemonRestarts({ limit = 5, healthyMs = 60_000, firstMs = 1000 } = {}) {
  let quick = 0;
  return {
    /** The wait before the next start, given how long the last one ran; null to stop trying. */
    next(ranMs) {
      quick = ranMs >= healthyMs ? 0 : quick + 1;
      if (quick > limit) return null;
      return firstMs * 2 ** Math.max(0, quick - 1);
    },
  };
}
