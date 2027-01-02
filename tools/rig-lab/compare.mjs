// Compare local reports only. Never use an imported report to select a network
// destination, download a model or change a setting.
const valid = n => Number.isFinite(n) && n > 0;
function median(xs) {
  if (!xs.length || !xs.every(valid)) return null;
  xs.sort((a,b) => a - b);
  const mid = Math.floor(xs.length / 2);
  return xs.length % 2 ? xs[mid] : (xs[mid-1] + xs[mid]) / 2;
}

export function summarize(result, context, parallel, repeats) {
  const {samples} = result;
  if (result.version !== 1 || result.failed !== 0 || result.passed !== samples.length ||
      !Array.isArray(result.rounds) || result.rounds.length !== repeats + 1 ||
      !result.rounds.every((r,i) => r.round === i && r.ok === true && valid(r.wallMs)) ||
      samples.length !== (repeats + 1) * parallel ||
      !samples.every((s,i) => s.ok === true && s.error === null &&
        s.round === Math.floor(i / parallel) && s.slot === i % parallel &&
        Number.isSafeInteger(s.promptTokens) && s.promptTokens >= context / 2 &&
        s.promptTokens <= 1000000 && valid(s.ttftMs) && s.wallMs >= s.ttftMs && valid(s.wallMs))) return null;
  const first = samples.slice(0,parallel);
  const repeat = samples.slice(parallel);
  return {
    target: context,
    maxPromptTokens: Math.max(...samples.map(s=>s.promptTokens)),
    minPromptTokens: Math.min(...samples.map(s=>s.promptTokens)),
    firstTTFTms: median(first.map(s=>s.ttftMs)),
    repeatTTFTms: median(repeat.map(s=>s.ttftMs)),
    repeatWallMs: median(repeat.map(s=>s.wallMs)),
    repeatDecodeTps: median(repeat.map(s=>Number.isSafeInteger(s.completionTokens) &&
      s.completionTokens > 1 && s.completionTokens <= 128 ? s.decodeTps : null)),
  };
}

export function compare(runs) {
  const base = runs[0];
  const labels = new Set();
  if (!base || runs.length > 8 || typeof base.benchSha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(base.benchSha256) || !Array.isArray(base.contexts) ||
      !base.contexts.length || base.contexts.length > 6 || new Set(base.contexts).size !== base.contexts.length ||
      !base.contexts.every(n=>Number.isInteger(n) && n>=128 && n<=131072) ||
      !Number.isInteger(base.parallel) || base.parallel<1 || base.parallel>8 ||
      !Number.isInteger(base.repeats) || base.repeats<1 || base.repeats>20)
    throw Error("Invalid benchmark dimensions.");
  const results = runs.map(run => {
    if (run.version !== 1 || run.benchSha256 !== base.benchSha256 ||
        run.parallel !== base.parallel || run.repeats !== base.repeats ||
        JSON.stringify(run.contexts) !== JSON.stringify(base.contexts) ||
        !Array.isArray(run.reports) || typeof run.label !== "string" ||
        !/^[a-z0-9][a-z0-9._+-]{0,79}$/i.test(run.label) || labels.has(run.label))
      throw Error("Use distinct labels and identical workload, lengths, repeats and concurrency.");
    labels.add(run.label);
    const rows = [];
    for (const context of base.contexts) {
      const report = run.reports[rows.length];
      if (report?.context !== context || !Array.isArray(report.samples)) break;
      const row = summarize(report,context,run.parallel,run.repeats);
      if (!row) break;
      rows.push(row);
    }
    return { label: run.label, complete: run.ok === true && rows.length === base.contexts.length &&
      run.reports.length === rows.length, rows };
  });
  const eligible = results.filter(r=>r.complete);
  const comparisons = base.contexts.map((target,i) => {
    // Tolerate small tokenizer/template differences. Avoid a speed advantage
    // from clipped prompts and a misleading comparison across tokenizers.
    const lo = Math.min(...eligible.map(r=>r.rows[i].minPromptTokens));
    const hi = Math.max(...eligible.map(r=>r.rows[i].maxPromptTokens));
    if (lo < target * 0.95 || hi > lo * 1.05)
      return {target, withheld:"Reported input lengths differ by over 5% or fall short of target."};
    const by = metric => eligible.every(r=>valid(r.rows[i][metric])) ? eligible.reduce((best, r) => {
      const v = r.rows[i][metric];
      if (v == null) return best;
      if (best && best.value === v) return {label:null,value:v};
      return !best || (metric === "repeatDecodeTps" ? v > best.value : v < best.value)
        ? {label:r.label, value:v} : best;
    },null)?.label ?? null : null;
    return {target, lowestRepeatLatency:by("repeatTTFTms"), fastestRepeatDecode:by("repeatDecodeTps")};
  });
  return {results, comparisons: eligible.length > 1 && base.repeats >= 3 ? comparisons : [],
    note:"Synthetic prefix reuse only. Match weights, template, cache settings and device conditions separately. Missing measurements are not wins."};
}
