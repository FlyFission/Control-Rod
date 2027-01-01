import type { FastifyReply, FastifyRequest } from "fastify";
import { Refusal } from "../refusal.js";
import { OptimizerError } from "./engine.js";
import type { Optimize, Request } from "./types.js";
import { chatCandidate } from "./rig/endpoint.mjs";

const invalid = () => new Refusal(400, "invalid-optimization", "Check the selected device, model and message.");
const handle = (id: unknown) => typeof id === "string" && /^[a-zA-Z0-9-]{1,64}$/.test(id);

// No arbitrary addresses, commands, credentials, chat history or tool options.
// Even a well-formed handle must still be checked by the engine for this owner.
export function parseOptimization(body: unknown): Request {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw invalid();
  const b = body as Record<string, unknown>;
  const count = Object.keys(b).length;
  switch (b.action) {
    case "scan": case "peers": case "saved":
      if (count === 1) return { action: b.action };
      break;
    case "forget": case "models":
      if (count === 2 && handle(b.id)) return { action: b.action, id: String(b.id) };
      break;
    case "test":
      if (count === 3 && handle(b.id) && typeof b.model === "string" && chatCandidate({ id: b.model }))
        return { action: b.action, id: String(b.id), model: b.model };
      break;
    case "save":
      if (count === 2 && handle(b.ticket)) return { action: b.action, ticket: String(b.ticket) };
      break;
    case "ask":
      if (count === 3 && handle(b.id) && typeof b.text === "string" && b.text.trim() && b.text.length <= 4000)
        return { action: b.action, id: String(b.id), text: b.text };
  }
  throw invalid();
}

export function optimizationHandler(optimize: Optimize | undefined,
  authorize: (req: FastifyRequest) => Promise<string>) {
  const live = new Set<AbortController>();
  return {
    stop() { for (const job of live) job.abort(); },
    async run(req: FastifyRequest, reply: FastifyReply) {
      if (!optimize) throw new Refusal(404, "disabled", "Model setup is unavailable.");
      const owner = await authorize(req);
      const input = parseOptimization(req.body);
      if (live.size >= 4 && input.action !== "forget")
        throw new Refusal(409, "busy", "Wait for the current model checks to finish.");
      const job = new AbortController();
      const cancel = () => job.abort();
      live.add(job);
      reply.raw.once("close", cancel);
      // A test or generation can outlast a sign-out, a revoked membership or SCRAM.
      let pending = false;
      const monitor = setInterval(async () => {
        if (pending || job.signal.aborted) return;
        pending = true;
        try { if (await authorize(req) !== owner) cancel(); } catch { cancel(); }
        finally { pending = false; }
      }, 1000);
      const signal = AbortSignal.any([job.signal, AbortSignal.timeout(120000)]);
      try {
        if (reply.raw.destroyed) cancel();
        signal.throwIfAborted();
        const reauthorize = async () => {
          signal.throwIfAborted();
          if (await authorize(req) !== owner) cancel();
          signal.throwIfAborted();
        };
        const result = await optimize(owner, input, signal, reauthorize);
        await reauthorize();
        return result;
      } catch (error) {
        if (error instanceof Refusal) throw error;
        throw new Refusal(409, "optimization-failed", error instanceof OptimizerError && !signal.aborted ?
          error.message : "The check stopped. Verify your connection and try again.");
      } finally {
        clearInterval(monitor);
        reply.raw.off("close", cancel);
        live.delete(job);
      }
    },
  };
}
