# Werk: what Control Rod takes

- Source: Werk (n8n-io/werk, Apache-2.0), read as files at commit 427c59c and never run, plus its public releases and issues.
- Date: 2026-12-23
- Ideas only. No code, configuration or wording from the project.

## Adopted

| Idea | In Control Rod |
|---|---|
| Unsent words survive a restart | The board's prompt and a card's note to its agent are kept in the browser until sent. They belong to the signed-in person and go when that person signs out. |
| Pick up where you left off | Today shows one quiet line, "Continue:", back to the last card opened while it is still open work. |
| See at a glance which project waits on you | An amber dot on that project in the side rail. |
| A conflict is work an agent can take | "Redo on the latest code" on a conflicting pull request makes a new card from the newest base, with its own pull request (change record `conflict-redo`). |
| Read a change as a story | A change opens on the main code, then tests, documents, and lock or generated files. Fixed rules, no model. |
| The waiting one shows, wherever it sits | A terminal whose card is in the Inbox says "Waiting for you" and comes first. |
| A few spaced tries after a brief outage | A card cut short by its vendor's service tries again after 1, 5 and 15 minutes, then stops for the person (change record `outage-retry`). |

## Worth a look later

Naming a blocked site on the card, choosing between rendered options, a guided tour of a change, a retry brief that lists the commands already tried, and a tool that drives the app to check it.
