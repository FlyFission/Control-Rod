/**
 * The web places (specification 12). Each is a page in the shell's navigation and an entry in the
 * command palette. Order is the order people reach for them.
 */
/**
 * Daily places sit in the navigation every day: Today, Board and Terminals. Everything else folds under
 * More, grouped plainly by what it is for: watching the work, setting it up, and looking it up later.
 * Every place keeps its address and its palette entry.
 */
export type PlaceGroup = "Daily" | "Watch" | "Set up" | "Look up";

/** The groups under More, in the order the More menu lists them. */
export const MORE_GROUPS: readonly PlaceGroup[] = ["Watch", "Set up", "Look up"];

export interface Place {
  to: string;
  label: string;
  /** One line for the palette and for screen readers. */
  purpose: string;
  group: PlaceGroup;
}

// The destination switch owns this link, so it never appears twice in Daily or More.
export const CHAT_PLACE: Place = { to: "/chat", label: "Chat", purpose: "Ask a question or resume a conversation", group: "Daily" };
export const PLACES: Place[] = [
  { to: "/today", label: "Today", purpose: "What needs you now, and what is still open", group: "Daily" },
  { to: "/", label: "Board", purpose: "Every card by step: what needs you and what is waiting", group: "Daily" },
  { to: "/terminals", label: "Terminals", purpose: "Every shell you have open, on any card; open one full window", group: "Daily" },
  // Today lists what needs you and links here for the rest, so the Inbox is one level down.
  { to: "/inbox", label: "Inbox", purpose: "Every decision waiting on you, riskiest first", group: "Watch" },
  { to: "/plant", label: "Plant", purpose: "Who is working, where, and what needs you", group: "Watch" },
  { to: "/control-room", label: "Control room", purpose: "Agent usage limits and how the work is going", group: "Watch" },
  { to: "/usage", label: "Usage", purpose: "Whether the work is earning its place", group: "Watch" },
  { to: "/setup", label: "Setup", purpose: "Which agents sit at the table and when we check with you", group: "Set up" },
  { to: "/agents", label: "Agents roster", purpose: "Turn agents on or off, see why one can't work, add more", group: "Set up" },
  { to: "/workflow", label: "Workflow", purpose: "Who writes, who checks, and where a card stops for you", group: "Set up" },
  { to: "/policies", label: "Policies", purpose: "Floors in force, members and administration", group: "Set up" },
  { to: "/packages", label: "All cards", purpose: "Find every card, open or finished", group: "Look up" },
  { to: "/registers", label: "Registers", purpose: "Deliverables across every card", group: "Look up" },
  // Compare is hidden until it can line two revisions' deliverables up: it only showed their headers (WEB-6).
  { to: "/snapshots", label: "Snapshots", purpose: "Save a checkpoint or freeze a worktree", group: "Look up" },
  { to: "/decisions", label: "Decisions", purpose: "Open questions, decisions and who made them", group: "Look up" },
  { to: "/records", label: "Records", purpose: "The event chain and its verification", group: "Look up" },
];
