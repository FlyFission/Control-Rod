/**
 * The web places (specification 12). Each is a page in the shell's navigation and an entry in the
 * command palette. Order is the order people reach for them.
 */
/** Work and Setup are always shown; More folds the places people reach for less often. */
export type PlaceGroup = "Work" | "Setup" | "More";

export interface Place {
  to: string;
  label: string;
  /** One line for the palette and for screen readers. */
  purpose: string;
  group: PlaceGroup;
}

export const PLACES: Place[] = [
  { to: "/today", label: "Today", purpose: "Attention queue across Software and Capital Projects", group: "Work" },
  { to: "/", label: "Board", purpose: "Every card by step: what needs you and what is waiting", group: "Work" },
  { to: "/inbox", label: "Inbox", purpose: "Decisions waiting on you, riskiest first", group: "Work" },
  { to: "/plant", label: "Plant", purpose: "Who is working, where, and what needs you", group: "Work" },
  { to: "/terminals", label: "Terminals", purpose: "Every shell you have open, on any card; open one full window", group: "Work" },
  { to: "/control-room", label: "Control room", purpose: "Instruments you can arrange: agent usage limits and how the work is going", group: "Work" },
  { to: "/packages", label: "Packages", purpose: "Capture work and find every package", group: "More" },
  // Compare is hidden until it can line two revisions' deliverables up: it only showed their headers (WEB-6).
  { to: "/snapshots", label: "Snapshots", purpose: "Save a checkpoint or freeze a worktree", group: "More" },
  { to: "/registers", label: "Registers", purpose: "Deliverables across every package", group: "More" },
  { to: "/records", label: "Records", purpose: "The event chain and its verification", group: "More" },
  { to: "/usage", label: "Usage", purpose: "Whether the work is earning its place", group: "More" },
  { to: "/setup", label: "Setup", purpose: "Which agents sit at the table and when we check with you", group: "Setup" },
  { to: "/workflow", label: "Workflow", purpose: "Your workflow as a flow diagram or a decision matrix: who writes, who checks, where it stops for you", group: "Setup" },
  { to: "/agents", label: "Agents roster", purpose: "Turn agents on or off, see why one can't work, add more", group: "Setup" },
  { to: "/policies", label: "Policies", purpose: "Floors in force, members and administration", group: "More" },
];
