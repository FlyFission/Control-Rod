import { useContext, useEffect } from "react";
import type { WorkPackage } from "../api/types.js";
import { WorkspaceProjectUser } from "./projects.js";
import { rememberRecent } from "./recentCards.js";
import { readString, writeString } from "./storage.js";

/** The card this person last opened on this browser, so Today can offer the way back to it. */
const key = (user: string | undefined) => `cr.lastCard:${user ?? ""}`;

/** Remembers `id` as the last card opened. Called by the views that show one card. */
export function useRememberCard(id: string): void {
  const user = useContext(WorkspaceProjectUser);
  useEffect(() => {
    writeString(key(user), id);
    rememberRecent(user, id);
  }, [user, id]);
}

/** The last card opened, while it is still open work; a finished or closed card is not offered. */
export function useLastCard(packages: readonly WorkPackage[] | undefined): WorkPackage | undefined {
  const id = readString(key(useContext(WorkspaceProjectUser)));
  return packages?.find((p) => p.id === id && p.status !== "accepted" && p.status !== "closed");
}
