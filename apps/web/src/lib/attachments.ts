// Files ride inside a capture as fenced blocks the control plane extracts into stored files:
//   ```attachment name="field-notes.txt" encoding="base64"
//   PD94bWwg...
//   ```

import limits from "../../../../spec/generated/json-schema/CaptureLimits.json";

export interface Attached {
  name: string;
  base64: string;
}

/** The capture limits the API also enforces, read from the generated contract (spec/work.tsp). */
export const CAPTURE_LIMITS = {
  visibleText: limits.properties.visible_text.const,
  attachments: limits.properties.attachments.const,
  attachmentBytes: limits.properties.attachment_bytes.const,
} as const;

export const FILE_LIMIT = CAPTURE_LIMITS.attachmentBytes;

/** The most visible text one capture may carry, from the same contract. */
export const CAPTURE_LIMIT = CAPTURE_LIMITS.visibleText;

/** Names cannot carry quotes or line breaks into the fence's info string. */
export function safeName(name: string): string {
  return name.replace(/["\r\n`]/g, "_");
}

export function composeCapture(text: string, files: Attached[]): string {
  const body = text.trim();
  const blocks = files.map(
    (f) => `\`\`\`attachment name="${safeName(f.name)}" encoding="base64"\n${f.base64}\n\`\`\``,
  );
  return [body, ...blocks].filter((s) => s.length > 0).join("\n\n");
}

const FENCE = /```attachment name="([^"]*)" encoding="base64"\n[\s\S]*?\n?```/g;

const STORED = /^\[attachment: ([^\]\n]+)\][ \t]*$/gm;

/** The visible text and the attached file names, for showing a capture without its base64. */
export function splitAttachments(text: string): { text: string; files: string[] } {
  const files: string[] = [];
  const visible = text
    .replace(FENCE, (_m, name: string) => {
      files.push(name);
      return "";
    })
    // Once stored, the control plane leaves "[attachment: name]" where each fence was.
    .replace(STORED, (_m, name: string) => {
      files.push(name.trim());
      return "";
    });
  return { text: visible.trim(), files };
}

/** Reads a file as bytes. FileReader works everywhere Blob.arrayBuffer may be missing. */
export function readBytes(f: Blob): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as ArrayBuffer);
    r.onerror = () => reject(r.error ?? new Error("Could not read the file."));
    r.readAsArrayBuffer(f);
  });
}

export function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}
