export type Goal = "fast" | "balanced" | "context";
export type Candidate = {
  name: string;
  format: "MLX" | "GGUF";
  engine: "oMLX" | "llama.cpp";
  placement: "GPU" | "unified" | "host RAM";
  context: number;
  weightGB: number;
  estimatedMiB: number;
  budgetMiB: number;
  reason: string;
  source: string;
};
export function recommend(inventory: {
  memoryMiB: number;
  platform?: string;
  arch?: string;
  accelerators?: ReadonlyArray<{name: string; vramMiB?: number; freeMiB?: number | null}>;
}, goal?: Goal, catalog?: unknown): Candidate[];
