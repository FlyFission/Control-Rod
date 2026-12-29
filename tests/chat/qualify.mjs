// Opt-in, synthetic-only adapter qualification. No database, user settings or discovery.
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import { probe } from "./qualify-http.mjs";

// Load the checkout's adapter without using a potentially stale dist build.
// Resolve exactly its three relative TS dependencies. The API's Refusal class
// uses TypeScript parameter properties and needs Node's transform mode.
async function loadAdapter() {
  const adapter = new URL("../../services/api/src/chat/local.ts?qualification", import.meta.url);
  const refusal = new URL("../refusal.ts", adapter);
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (context.parentURL === adapter.href) {
        if (name === "node:http")
          return { url: new URL("./qualify-http.mjs", import.meta.url).href, shortCircuit: true };
        if (["./evidence.js", "./revision.js", "../refusal.js"].includes(name)) {
          return { url: new URL(name.replace(/\.js$/, ".ts"), adapter).href, shortCircuit: true };
        }
      }
      return next(name, context);
    },
    load(url, context, next) {
      if (url !== refusal.href) return next(url, context);
      return {
        format: "module",
        source: stripTypeScriptTypes(readFileSync(refusal, "utf8"), { mode: "transform" }),
        shortCircuit: true,
      };
    },
  });
  try {
    return await import(adapter.href);
  } finally {
    hooks.deregister();
  }
}

const tag = /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*(?::[a-zA-Z0-9_.-]+)?$/;
const valid = (name) => name.length <= 128 && tag.test(name) && !/cloud/i.test(name);
const elapsed = (start) => Math.round(performance.now() - start);

export async function qualify(args, transport) {
  if (!args.length)
    return { status: "not-run", reason: "Explicit --live and installed model tag required", requests: 0 };
  const [mode, primary, secondary] = args;
  if (
    mode !== "--live" ||
    ![2, 3].includes(args.length) ||
    !args.slice(1).every(valid) ||
    (secondary && primary.toLowerCase().replace(/:latest$/, "") === secondary.toLowerCase().replace(/:latest$/, ""))
  ) {
    return {
      status: "unsupported",
      reason: "Expected --live PRIMARY [DISTINCT_SECONDARY] using local tags",
      requests: 0,
    };
  }
  const { prepare, prompt, ollama, digest } = await loadAdapter();
  const packet = prepare({
    question: "How often is inspection required? Cite the passage and explain the answer in two sentences.",
    requestKey: "synthetic",
    depth: "grounded",
    sources: [{ title: "Synthetic schedule", text: "Inspection is required quarterly." }],
  });
  const frozen = JSON.stringify(prompt(packet.question, packet.citations, [], packet.depth));
  const results = [];
  let requests = 0;
  async function attempt(name, model) {
    const stop = new AbortController();
    const timeout = AbortSignal.timeout(30000);
    const signal = AbortSignal.any([timeout, stop.signal]);
    const scope = { transport, signal, model, messages: JSON.parse(frozen), sent: 0 };
    const result = { name, model, status: "failed", fragments: 0, firstMs: null };
    const start = performance.now();
    let answer = "";
    try {
      await probe(scope, async () => {
        for await (const text of ollama(model, JSON.parse(frozen), signal)) {
          if (signal.aborted) throw Error("late output");
          if (answer.length + text.length > 65536 || ++result.fragments > 4096) throw Error("output limit");
          answer += text;
          if (result.firstMs === null && text.trim()) {
            result.firstMs = elapsed(start);
            if (name === "abort") stop.abort();
          }
        }
      });
      if (scope.sent !== 2 || signal.aborted || result.firstMs === null) {
        result.reason = "No useful output or abort not observed";
      } else {
        result.frequencyAndCitation = /\bquarterly\b/i.test(answer) && answer.includes("[1]");
        result.multipleFragments = result.fragments > 1;
        result.answerDigest = digest(answer);
        result.status = result.frequencyAndCitation && result.multipleFragments ? "passed" : "inconclusive";
      }
    } catch (error) {
      if (timeout.aborted) result.reason = "Deadline exceeded";
      else if (stop.signal.aborted && error?.name === "AbortError" && scope.sent === 2) result.status = "passed";
      else
        result.reason =
          scope.sent < 2 ? "Local metadata unavailable or refused" : "Stream rejected or cancellation unconfirmed";
    } finally {
      stop.abort();
      requests += scope.sent;
      result.totalMs = elapsed(start);
      results.push(result);
    }
    return result.status;
  }
  const status = await attempt("primary", primary);
  if (status !== "failed") {
    const cancelled = await attempt("abort", primary);
    if (secondary && cancelled === "passed") await attempt("challenge", secondary);
  }
  return {
    status: results.some((r) => r.status === "failed")
      ? "failed"
      : results.some((r) => r.status === "inconclusive")
        ? "inconclusive"
        : "passed",
    challenge: !secondary ? "not configured" : (results.find((r) => r.name === "challenge")?.status ?? "not run"),
    requests,
    packetDigest: digest(frozen),
    results,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = await qualify(process.argv.slice(2), request);
  console.log(JSON.stringify(report, null, 2));
  if (!["not-run", "passed"].includes(report.status)) process.exitCode = 1;
}
