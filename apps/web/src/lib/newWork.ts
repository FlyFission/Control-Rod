import { createContext, useContext } from "react";

/**
 * Opens the shell's New Work dialog, the same one the top bar's "New card" button and the C key
 * open. The shell provides it; outside the shell (a page rendered alone in a test) there is none.
 * Pages call this rather than reaching for the rail's button in the page (WEB-2).
 */
/** What the prompt bar hands New Work when its gear is pressed: the typed task and the repo picked. */
export interface NewWorkPrefill {
  /** The repository's folder name. */
  repo: string;
  /** The Repo folder holding it, as the owner typed it. */
  folder: string;
  objective: string;
  /** An explicit, in-memory handoff. Only the edited objective enters the capture. */
  fromChat?: {
    generation: number;
    mode: string;
    thread: string;
    answer: string;
    private: boolean;
    briefs: { title: string; body: string }[];
  };
  /** The selected repository's project, when it has one. Absent: the card is captured with no project. */
  project_id?: string | undefined;
}

export type OpenNewWork = (prefill?: NewWorkPrefill) => void;

export const NewWorkContext = createContext<OpenNewWork | undefined>(undefined);

export function useOpenNewWork(): OpenNewWork | undefined {
  return useContext(NewWorkContext);
}
