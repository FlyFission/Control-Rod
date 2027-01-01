export type Device = { id: string; name: string; remote: boolean };
export type Service = Device & { models: string[] };
export type Saved = Device & { model: string };
export type Hardware = { platform: string; arch: string; memoryMiB: number;
  accelerators: { name:string; vramMiB?:number; freeMiB?:number|null }[] };
export type Request =
  | { action: "scan" | "peers" | "saved" }
  | { action: "models" | "forget"; id: string }
  | { action: "test"; id: string; model: string }
  | { action: "save"; ticket: string }
  | { action: "ask"; id: string; text: string };
export type Result = {
  hardware?: Hardware;
  services?: Service[];
  peers?: Device[];
  saved?: Saved[];
  test?: { ticket: string; firstMs: number; tokensPerSecond: number | null; promptTokens: number | null };
  answer?: string;
};
export type Optimize = (owner: string, request: Request, signal: AbortSignal, reauthorize?: () => Promise<void>)=>Promise<Result>;
