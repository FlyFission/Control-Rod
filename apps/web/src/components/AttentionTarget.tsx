import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import type { AttentionItem } from "../api/types.js";
import { opensInPanel } from "../lib/inboxGroups.js";
import { CardLink } from "./CardPanel.js";

/** The link that opens what an item is about, worded by what it asks of the person. */
export function attentionTargetLabel(item: AttentionItem): string {
  return item.kind === "scram" ? "Open SCRAM commands"
    : item.kind === "confirm" ? "Open and confirm"
    : item.kind === "question" ? "Open and answer"
    : item.capture_id !== undefined ? (item.href.to === "/roster" ? "Open the roster" : "Open Packages")
    : item.binds !== undefined ? "Open and decide"
    : "Open the runs";
}

export function AttentionTarget({ item, className = "btn primary small", label, onOpen }: { item: AttentionItem; className?: string; label?: ReactNode; onOpen?: () => void }) {
  const text = label ?? attentionTargetLabel(item);
  // What the side panel can settle opens there, beside the page the person is on.
  if (item.href.to === "/packages/$id" && item.href.id !== undefined && opensInPanel(item))
    return (
      <CardLink id={item.href.id} {...(onOpen ? { onOpen } : {})} className={className} {...(item.href.hash ? { hash: item.href.hash } : {})}>
        {text}
      </CardLink>
    );
  if (item.href.to === "/packages/$id" && item.href.id !== undefined)
    return (
      <Link {...(onOpen ? { onClick: onOpen } : {})} to="/packages/$id" params={{ id: item.href.id }} {...(item.href.hash ? { hash: item.href.hash } : {})} className={className}>
        {text}
      </Link>
    );
  return (
    <Link {...(onOpen ? { onClick: onOpen } : {})} to={item.href.to} {...(item.href.hash ? { hash: item.href.hash } : {})} className={className}>
      {text}
    </Link>
  );
}
