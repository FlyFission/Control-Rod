import { useState } from "react";

// A navigation hint only. Keep credentials, queries, viewer, question and evidence out of the link.
// A local desktop address would point at a different installation on the receiving device.
export function resumeLink(origin: string, id: string, revision: number, now = Date.now()) {
  if (!origin.startsWith("https://") || !/^[a-zA-Z0-9_-]+$/.test(id)) return;
  const host = new URL(origin);
  const name = host.hostname.replace(/\.$/, "");
  if (/(^|\.)localhost$|^(127\.|0\.|\[::(1|ffff:7f[\da-f]{2}:[\da-f]+)?\]$)/.test(name)) return;
  return host.origin + "/packages/" + id + "#resume-" + revision + "-" + now;
}

export function resumeNote(hash: string, revision: number, now = Date.now()) {
  const match = /^resume-(\d{1,9})-(\d{13})$/.exec(hash);
  if (!match) return;
  const age = now - Number(match[2]);
  if (age < -60_000 || age > 30 * 60_000) return "This shortcut is out of date. Check the current request before continuing.";
  const prior = Number(match[1]);
  return prior === revision
    ? "Showing version " + (revision + 1) + ". Check the current request before continuing."
    : "This card changed from version " + (prior + 1) + " to " + (revision + 1) + ". Review the changes before continuing.";
}

export function ResumeCard({ id, revision }: { id: string; revision: number }) {
  const [result, setResult] = useState("");
  async function copy() {
    const link = resumeLink(window.location.origin, id, revision);
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setResult("Link copied. Open it on a device signed in to this host.");
    } catch {
      setResult("Copy failed. Find " + id + " on the same host.");
    }
  }
  return resumeLink(window.location.origin, id, revision)
    ? <><button type="button" className="link" onClick={() => void copy()}>Copy link for another device</button>
      {result && <p role="status">{result}</p>}</>
    : <>On your other device, sign in to the same host and search for {id}.</>;
}
