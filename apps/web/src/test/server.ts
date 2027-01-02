import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";

/** Mock control plane. Default handlers provide quiet fallbacks; each test overrides what it needs. */
export const server = setupServer(
  http.get("*/control-room/summary", () =>
    HttpResponse.json({
      read_at: new Date().toISOString(),
      scram: { active: false, drill: false },
      waiting_on_you: 0,
      active_runs: 0,
      held_cards: 0,
      providers: [],
    }),
  ),
  http.get("*/usage/limits/history", () => HttpResponse.json({ points: [] })),
  http.get("*/runs/active", () => HttpResponse.json([])),
  http.get("*/scrams", () => HttpResponse.json({ scrams: [] })),
  // The board's prompt lists repositories; a test that is not about it sees none.
  http.get("*/repos/local", () => HttpResponse.json([])),
  // No stopped card has been replaced by another unless a test says so.
  http.get("*/packages/replaced", () => HttpResponse.json([])),
  // A card has no folder for a terminal unless a test says otherwise.
  http.get("*/packages/:id/terminal", () => HttpResponse.json({ folder: null, terminal: null, reason: "Not mocked in this test." })),
  // The workflow in force (the board's prompt line, New card): none saved unless a test says otherwise.
  http.get("*/workflows/spec", () => HttpResponse.json({ code: "not-found", message: "Not mocked in this test." }, { status: 404 })),
  // Pages that read the administration view (the signing default) see it as unavailable unless a test says otherwise.
  http.get("*/admin", () => HttpResponse.json({ code: "unavailable", message: "Not mocked in this test." }, { status: 503 })),
  // Governance endpoints render honest Status unavailable unless a test mocks live data.
  http.get("*/governance/matrix", () => HttpResponse.json({ code: "unavailable", message: "Not mocked in this test." }, { status: 503 })),
  http.get("*/governance/oversight", () => HttpResponse.json({ code: "unavailable", message: "Not mocked in this test." }, { status: 503 })),
);
