import type { Hardware } from "../types.js";

export type Peer = { name: string; ip: string; id: string | null; dns: string | null; online: boolean };
export function inventory(): Promise<Hardware>;
export function listPeers(): Promise<Peer[]>;
export function tailnetIPv4(address: string): boolean;
