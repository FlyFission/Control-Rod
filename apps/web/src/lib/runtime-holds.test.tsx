import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import { http, HttpResponse } from "msw/http";
import { server } from "../test/server.js";
import { renderPage } from "../test/render.js";
import { useRuntimeHolds } from "./useAgents.js";

/** Pickers mark an agent this machine refused (change record one-button-agent-updates). */
function Notes() {
  const hold = useRuntimeHolds();
  return <p>{["claude", "grok", "codex", "opencode"].map((id) => `${id}${hold(id).note}|${hold(id).reason ?? ""}`).join(";")}</p>;
}

describe("runtime holds", () => {
  it("says update needed for an agent older than Control Rod can sandbox, not ready here otherwise", async () => {
    const old = 'Grok CLI "1.0.77" is installed, but it is older than 1.0.92, the first version Control Rod can fence.';
    server.use(
      http.get("*/runtimes", () =>
        HttpResponse.json({
          pins: [],
          runtimes: [
            { runtime: "claude", ready: true },
            { runtime: "grok", ready: false, reason: old },
            { runtime: "codex", ready: false, reason: "Codex is not signed in." },
          ],
        }),
      ),
    );
    await renderPage(<Notes />);
    expect((await screen.findByText(/grok: update needed/)).textContent).toBe(
      `claude|;grok: update needed|${old};codex: not ready here|Codex is not signed in.;opencode|`,
    );
  });
});
