import { readString, writeString } from "../../../lib/storage.js";

/** How the Plant is drawn: "auto" uses the 3D pool where this computer's graphics can carry it. */
export type PlantDrawing = "auto" | "3d" | "flat";
const KEY = "cr.plant.drawing";

export function plantDrawing(): PlantDrawing {
  const v = readString(KEY);
  return v === "3d" || v === "flat" ? v : "auto";
}
export const setPlantDrawing = (v: PlantDrawing) => writeString(KEY, v);

let fast: boolean | undefined;
let any: boolean | undefined;
function webgl(failIfMajorPerformanceCaveat: boolean): boolean {
  if (typeof WebGL2RenderingContext === "undefined") return false;
  try {
    const gl = document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat });
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return gl !== null;
  } catch {
    return false;
  }
}

/** Whether to draw the pool: on a real graphics card by itself, on any WebGL 2 when asked for. */
export function can3d(choice: PlantDrawing): boolean {
  if (choice === "flat") return false;
  if (choice === "3d") return (any ??= webgl(false));
  return (fast ??= webgl(true));
}
