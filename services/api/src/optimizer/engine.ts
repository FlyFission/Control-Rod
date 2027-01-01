import { randomUUID } from "node:crypto";
import { inventory, listPeers } from "./rig/inventory.mjs";
import { endpoint, local, selectPeer, type Target } from "./rig/endpoint.mjs";
import { askText, benchmark } from "./rig/bench.mjs";
import { MAX_SAVED, PORTS, readConnections, targetName, writeConnections, type Connection } from "./connections.js";
import type { Device, Optimize, Request, Result, Saved, Service } from "./types.js";

export class OptimizerError extends Error {}

const defaults = { inventory, listPeers, endpoint, now: Date.now };
const unavailable = "Could not reach that model. Check the selected service and try again. No other connection was used.";
const missing = "That selection is no longer available. Check the computer again.";
const noSettings = "Could not access saved connections. No other settings were changed.";
const handleLifetime = 15 * 60_000;
const ticketLifetime = 5 * 60_000;

type Binding = { owner: string; target: Target; expires: number };
type Discovered = Binding & { models: string[] };
type Verified = Binding & { model: string };

function device(id: string, target: Target): Device {
  return { id, name: targetName(target), remote: target.kind === "peer" };
}

function present(entries: Connection[]): Saved[] {
  return entries.map(({ id, target, model }) => ({ ...device(id, target), model }));
}

function remember<T extends Binding>(map: Map<string, T>, value: T): string {
  if (map.size >= 128) map.delete(map.keys().next().value!);
  const id = randomUUID();
  map.set(id, value);
  return id;
}

// A discovered handle can list or test. A passed test mints a short-lived,
// single-use save ticket. Neither is ever accepted as a question destination.
export function createOptimizer(home: string, deps: Partial<typeof defaults> = {}): Optimize {
  const io = { ...defaults, ...deps };
  const devices = new Map<string, Discovered>();
  const tickets = new Map<string, Verified>();
  const active = new Map<string, AbortController>();

  const read = (owner: string): Connection[] => {
    try { return readConnections(home, owner); }
    catch { throw new OptimizerError(noSettings); }
  };
  const write = (owner: string, entries: Connection[]) => {
    try { writeConnections(home, owner, entries); }
    catch { throw new OptimizerError(noSettings); }
  };

  async function run(owner: string, request: Request, signal: AbortSignal, reauthorize: () => Promise<void>): Promise<Result> {
    const rememberDevice = (target: Target, models: string[]) => {
      const id = remember(devices, { owner, target, expires: io.now() + handleLifetime, models });
      return device(id, target);
    };
    const find = (id: string) => {
      const item = devices.get(id);
      if (!item || item.owner !== owner || io.now() >= item.expires) throw new OptimizerError(missing);
      return item;
    };
    const listed = async (target: Target, api: ReturnType<typeof endpoint>) => {
      try { return await api.models(signal); }
      catch {
        signal.throwIfAborted();
        if (target.kind === "peer")
          throw new OptimizerError("Check that the same Tailscale device is online and its private HTTPS service on port 443 serves /v1/models.");
        throw new OptimizerError(unavailable);
      }
    };
    const check = async (target: Target, model: string) => {
      const api = io.endpoint(target, reauthorize);
      if (!(await listed(target, api)).includes(model)) throw new OptimizerError(missing);
      // The check can outlast this session, a membership or SCRAM.
      // Refresh authority before sending text or writing the tested choice.
      await reauthorize();
      signal.throwIfAborted();
      return api;
    };

    switch (request.action) {
      case "saved":
        return { saved: present(read(owner)) };
      case "scan": {
        // Only these fixed, loopback model-list requests. No peer discovery.
        const [hardware, found] = await Promise.all([
          io.inventory(),
          Promise.all(PORTS.map(async port => {
            const target = local(port);
            const models = await io.endpoint(target, reauthorize).models(AbortSignal.any([signal, AbortSignal.timeout(3000)]))
              .catch(() => []);
            return { target, models: models.slice(0, 128) };
          })),
        ]);
        signal.throwIfAborted();
        const services: Service[] = [];
        for (const { target, models } of found) {
          if (models.length) services.push({ ...rememberDevice(target, models), models });
        }
        const { platform, arch, memoryMiB, accelerators } = hardware;
        return {
          hardware: { platform, arch, memoryMiB, accelerators: accelerators.slice(0, 64).map(card => ({
            name: card.name,
            ...(card.vramMiB !== undefined ? { vramMiB: card.vramMiB, freeMiB: card.freeMiB ?? null } : {}),
          })) },
          services, saved: present(read(owner)),
        };
      }
      case "peers": {
        const peers = await io.listPeers().catch(() => {
          throw new OptimizerError("Open Tailscale, sign in and check that MagicDNS is enabled.");
        });
        signal.throwIfAborted();
        const available = peers.filter(p => p.online && p.id && p.dns).slice(0, 32);
        return { peers: available.map(p => rememberDevice(selectPeer(peers, p.name), [])) };
      }
      case "models": {
        const item = find(request.id);
        const models = await listed(item.target, io.endpoint(item.target, reauthorize));
        signal.throwIfAborted();
        item.models = models.slice(0, 128);
        return { services: [{ ...device(request.id, item.target), models: item.models }] };
      }
      case "test": {
        const { target, models } = find(request.id);
        const { model } = request;
        if (!models.includes(model)) throw new OptimizerError(missing);
        const api = await check(target, model);
        const result = await benchmark({ post: api.post, model, context: 512, parallel: 1, repeats: 1, timeoutMs: 30_000, signal });
        signal.throwIfAborted();
        const [first, repeat] = result.samples;
        if (result.failed || !first?.ok || !repeat?.ok || !first.ttftMs)
          throw new OptimizerError("The selected model did not pass both checks. Try a different chat model or check the server.");
        const ticket = remember(tickets, { owner, target, model, expires: io.now() + ticketLifetime });
        const promptTokens = first.promptTokens && repeat.promptTokens ? Math.min(first.promptTokens, repeat.promptTokens) : null;
        return { test: {
          ticket, firstMs: Math.max(1, Math.round(first.ttftMs)), promptTokens,
          tokensPerSecond: promptTokens && repeat.decodeTps ? Math.round(repeat.decodeTps * 10) / 10 : null,
        } };
      }
      case "save": {
        const ticket = tickets.get(request.ticket);
        if (ticket?.owner !== owner || io.now() >= ticket.expires)
          throw new OptimizerError("Test the model again before saving it.");
        tickets.delete(request.ticket);
        const { target, model } = ticket;
        await check(target, model);
        signal.throwIfAborted();
        const entries = read(owner);
        const prior = entries.find(e => targetName(e.target) === targetName(target) && e.model === model);
        if (prior) {
          if (JSON.stringify(prior.target) !== JSON.stringify(target))
            throw new OptimizerError("The device changed. Forget the old connection before saving this one.");
          return { saved: present(entries) };
        }
        if (entries.length >= MAX_SAVED) throw new OptimizerError("Forget a saved connection before adding another.");
        entries.push({ id: randomUUID(), target, model });
        write(owner, entries);
        return { saved: present(entries) };
      }
      case "forget": {
        const entries = read(owner);
        const keep = entries.filter(e => e.id !== request.id);
        if (keep.length === entries.length) throw new OptimizerError(missing);
        write(owner, keep);
        // A late reply or a pending save must not undo removal.
        active.get(owner)?.abort();
        for (const [key, t] of tickets) if (t.owner === owner) tickets.delete(key);
        return { saved: present(keep) };
      }
      case "ask": {
        if (typeof request.text !== "string" || !request.text.trim() || request.text.length > 4000)
          throw new OptimizerError("Enter a question of up to 4,000 characters.");
        const saved = read(owner).find(e => e.id === request.id);
        if (!saved) throw new OptimizerError(missing);
        const api = await check(saved.target, saved.model);
        const answer = await askText(api.post, saved.model, request.text, signal);
        signal.throwIfAborted();
        return { answer };
      }
      default:
        throw new OptimizerError("Choose a setup action.");
    }
  }

  return async (owner, request, signal, reauthorize = async () => {}) => {
    if (!owner || !home) throw new OptimizerError("Sign in as the owner of this installation.");
    for (const map of [devices, tickets]) {
      for (const [key, value] of map) if (io.now() >= value.expires) map.delete(key);
    }
    const busy = request.action !== "saved" && request.action !== "forget";
    if (busy && active.has(owner)) throw new OptimizerError("Finish or stop the current check first.");
    const controller = new AbortController();
    if (busy) active.set(owner, controller);
    const combined = AbortSignal.any([signal, controller.signal, AbortSignal.timeout(90_000)]);
    try {
      combined.throwIfAborted();
      return await run(owner, request, combined, reauthorize);
    } catch (error) {
      if (error instanceof OptimizerError) throw error;
      throw new OptimizerError(combined.aborted ? "The request was stopped. No other connection was used." : unavailable);
    } finally {
      if (busy) active.delete(owner);
      controller.abort();
    }
  };
}
