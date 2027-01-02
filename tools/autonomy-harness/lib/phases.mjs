/** Record monotonic durations. Announce each step before awaiting it so a timeout leaves a clue. */
export function scenarioClock(scenario, log) {
  const phases = [];
  async function time(name, action) {
    log(`${scenario}: starting ${name}`);
    const start = performance.now();
    let outcome = "failed";
    try {
      const value = await action();
      outcome = "ok";
      return value;
    } finally {
      const ms = Math.round(performance.now() - start);
      phases.push({ name, ms, outcome });
      log(`${scenario}: ${name} ${outcome} in ${ms} ms`);
    }
  }
  return { phases, time };
}
