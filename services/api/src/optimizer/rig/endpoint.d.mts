import type { Peer } from "./inventory.mjs";

export type Remote = { kind: "peer"; name: string; ip: string; id: string; dns: string };
export type Target = Remote | { kind: "local"; port: number };
export interface Client {
  models(signal?: AbortSignal): Promise<string[]>;
  post(body: object, signal: AbortSignal): Promise<Response>;
}
export function local(port: number): Target;
export function selectPeer(peers: Peer[], name: string): Remote;
export function connection(target: Target, discover?: () => Promise<Peer[]>): Promise<object>;
export function endpoint(target: Target, reauthorize?: () => Promise<void>): Client;
export function chatCandidate(model: { id: string }): boolean;
