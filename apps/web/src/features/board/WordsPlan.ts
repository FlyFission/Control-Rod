import type { ActionDescriptor, CaptureView, PackageView, WorkPackage } from "../../api/types.js";
import { splitAttachments } from "../../lib/attachments.js";

/**
 * What changing a card's words can mean right now, from what the server already allows.
 * - edit: the card is a draft, so the words change in place (the draft edit, with If-Match).
 * - rerun: an agent has been given the words. They stay as recorded; changing them sends the card
 *   back (a recorded Return with the corrected words as direction), saves a new version and releases it.
 * - refused: no way to change them; `why` says so in plain words.
 */
export type WordsPlan = { kind: "edit" } | { kind: "rerun" } | { kind: "refused"; why: string };

const NOT_OPEN = "Checking what you may do with this card.";

function reasonOf(a: ActionDescriptor | undefined, fallback: string): string {
  if (!a) return fallback;
  const r = a.reason?.trim();
  if (!r) return fallback;
  const sentence = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);
  return a.change ? `${sentence(r)} ${sentence(a.change.trim())}` : sentence(r);
}

/** Which way, if any, a card's title and request can be changed. */
export function wordsPlan(view: PackageView, actions: readonly ActionDescriptor[] | undefined): WordsPlan {
  const pkg = view.package;
  if (view.preparation_enrolled === true) {
    return {
      kind: "refused",
      why: "This card is in guided preparation, so its words are kept with its requirements. Open the full case to change them there.",
    };
  }
  if (pkg.status === "draft") {
    const edit = actions?.find((a) => a.command === "draft.edit");
    if (edit && !edit.allowed) return { kind: "refused", why: reasonOf(edit, "This draft cannot be edited now.") };
    if (view.draft_etag === undefined) return { kind: "refused", why: "This draft could not be opened for editing. Reload and try again." };
    return { kind: "edit" };
  }
  if (pkg.status === "accepted") {
    return { kind: "refused", why: "This work is accepted, so its words stay as they were signed. Add a new card for a follow-up." };
  }
  if (pkg.status === "closed") {
    return { kind: "refused", why: "This card is closed, so its words stay as they were. Add a new card to ask again." };
  }
  if (actions === undefined) return { kind: "refused", why: NOT_OPEN };
  const back = actions.find((a) => a.command === "return");
  if (!back || !back.allowed) return { kind: "refused", why: reasonOf(back, "You cannot send this card back right now, so its words cannot be changed.") };
  return { kind: "rerun" };
}

/** The package with a new title and request. Nothing else about it changes. */
export function withWords(pkg: WorkPackage, title: string, objective: string): WorkPackage {
  return { ...pkg, title, objective };
}

/** What the agent is told when a card goes back for its words to be corrected. */
export function rerunDirection(title: string, objective: string): string {
  const lines = [
    "The owner corrected the words of this card. Use these words in place of the earlier ones.",
    `Title: ${title}`,
    ...(objective.trim() ? [`Request: ${objective.trim()}`] : []),
  ];
  return lines.join("\n");
}

/* ---------- a capture that intake has not taken in yet ---------- */

const HEADER_LINE = /^(\[[a-z0-9_-]+:[^\]]+\]\s*)+$/i;

/** A capture's text as typed (without its tag header and attachments) and the header to put back. */
export function splitCaptureText(raw: string): { header: string; typed: string } {
  const trimmed = raw.trim();
  const nl = trimmed.indexOf("\n");
  if (nl > 0) {
    const first = trimmed.slice(0, nl).trim();
    const rest = trimmed.slice(nl + 1).trim();
    if (rest.length > 0 && HEADER_LINE.test(first)) return { header: first, typed: splitAttachments(rest).text };
  }
  return { header: "", typed: splitAttachments(trimmed).text };
}

/** The capture text to send for the corrected words, under the same header. */
export function composeCaptureText(header: string, typed: string): string {
  return header ? `${header}\n\n${typed.trim()}` : typed.trim();
}

/** Whether a capture's words can be changed, and why not in plain words. */
export function capturePlan(c: CaptureView): WordsPlan {
  if (splitAttachments(c.text).files.length > 0) {
    return { kind: "refused", why: "This card carries attached files, which cannot move to a corrected copy. Dismiss it and add it again." };
  }
  if ((c.disposition ?? "pending") === "answered") {
    return { kind: "refused", why: "This request was already answered, so there is nothing to run again. Add a new card to ask again." };
  }
  if (c.disposition === "package" || (c.package_ids ?? []).length > 0) {
    return { kind: "refused", why: "Intake has already taken this in. Open the card it made to edit it." };
  }
  return { kind: "edit" };
}

/** The checkout a capture was made with, in the shape a new capture takes, so the same worktree is reused. */
export function checkoutOf(c: CaptureView): { repo: string; local_path: string; branch: string; workspace_root?: string } | undefined {
  const k = c.checkout;
  if (!k) return undefined;
  return { repo: k.repo, local_path: k.path, branch: k.branch, ...(k.root ? { workspace_root: k.root } : {}) };
}
