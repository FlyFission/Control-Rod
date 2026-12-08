/**
 * The web app makes no third-party requests (issue 133). Every place, the themes page and a GeoJSON
 * output preview are visited with the network recorded: any request whose host is not localhost or
 * 127.0.0.1 is aborted and recorded, and the test fails naming each one. The built bundle is scanned
 * for third-party URLs by tools/check_offline_assets.py; this is the run-time counterpart.
 * Run: pnpm exec playwright test e2e/no-third-party.spec.ts --project=chromium --reporter=list
 */
import { expect, test, type Page, type Route } from "@playwright/test";
import { PLACES } from "../src/places/places.js";

const json = (body: unknown) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

/** True for a URL that leaves this machine. `data:` and `blob:` never do. */
function isOutside(raw: string): boolean {
  const u = new URL(raw);
  if (u.protocol === "data:" || u.protocol === "blob:" || u.protocol === "about:") return false;
  return !LOCAL_HOSTS.has(u.hostname);
}

/** Aborts and records every outside request and websocket the page makes. */
function recordOutside(page: Page): string[] {
  const outside: string[] = [];
  page.on("websocket", (ws) => {
    if (isOutside(ws.url())) outside.push(`websocket ${ws.url()}`);
  });
  return outside;
}

async function routeAll(page: Page, outside: string[], api: (path: string, route: Route) => boolean) {
  await page.context().route("**/*", (route) => {
    const req = route.request();
    if (isOutside(req.url())) {
      outside.push(`${req.resourceType()} ${req.url()}`);
      return route.abort();
    }
    const type = req.resourceType();
    if (type === "fetch" || type === "xhr" || type === "eventsource") {
      if (api(new URL(req.url()).pathname, route)) return;
      return route.fulfill(json({}));
    }
    return route.fallback();
  });
}

const NOW = new Date().toISOString();
const admin = {
  me: { userName: "ben", memberId: "m", orgId: "o" },
  bootstrap: false,
  qualification: null,
  members: [{ id: "m", org_id: "o", user_name: "ben", display_name: "Ben Huffer", status: "active" }],
  projects: [],
  policy: null,
  hardware_formats_in_force: ["packed"],
  themes: [],
  commands: [],
  floors: [],
  actions: [],
  registry: { qualifications: [], delegations: [], bindings: [], change_requests: [], budgets: [], credentials: [] },
};
const pkg = {
  schema_version: "0.1.0", id: "WP-0001", revision: 1, title: "Site map", project: "plant-a", mode: "capital-projects",
  status: "in-verification", rigor_mode: "standard", data_lane: "internal", objective: "x",
  deliverables: [{ id: "D1", type: "map", format: ["geojson"] }], design_inputs: [], agent_assignment: [],
  acceptance_criteria: ["a"], discipline: "civil", assumptions: [],
  verification: { method: "agent-pre-check", verifier: "checker-codex", verifier_receives: ["deliverable"], required_custody: { decisive_evidence_generated_by: "verifier", preparer_may_present: false } },
};
const GEOJSON = { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [-95.37, 29.76] } }] };
const GEO_OUTPUT = { path: "out/site.geojson", digest: { algorithm: "sha256", value: "ab".repeat(32) } };

/** Contract-shaped answers (apps/web/src/api/schema.d.ts) for each route the places call. Anything else is `{}`. */
function api(path: string, route: Route): boolean {
  const answer = (body: unknown) => {
    void route.fulfill(json(body));
    return true;
  };
  switch (path) {
    case "/auth/session": return answer({ registered: true, signed_in: true, user: "ben" });
    case "/admin": return answer(admin);
    case "/packages": return answer([pkg]);
    case "/captures":
    case "/events":
    case "/workspace/projects":
    case "/workspace/projects/archived":
    case "/workspace/projects/repairs": return answer([]);
    case "/runs/active":
    case "/repos/local":
    case "/repo-folders":
    case "/office": return answer([]);
    case "/records/head": return answer({ head: null });
    case "/usage/limits": return answer({ reported: false, providers: [] });
    case "/control-room/summary":
      return answer({ read_at: NOW, scram: { active: false, drill: false }, waiting_on_you: 0, active_runs: 0, held_cards: 0, providers: [] });
    case "/update-notice": return answer(null);
    case "/events/stream":
      void route.fulfill({ status: 200, contentType: "text/event-stream", body: "" });
      return true;
    case "/scrams": return answer({ scrams: [] });
    case "/roster": return answer({ roles: [], baselines: [], baselines_recorded: false, versions: [], sandbox: { policies: [], launched: [] } });
    case "/usage": return answer({ budgets: [], records: [], telemetry: [], near_share: null });
    case "/office/figures": return answer({ figures: [], needs_me: 0, inbox_items: 0, hidden: 0, generated_at: NOW });
    case "/inbox": return answer({ items: [], waiting_on_others: [], digest: { head: 0, lines: [] } });
    case "/runtimes": return answer({ runtimes: [], pins: [] });
    case "/setup": return answer({ confirmed: true, confirmed_at: NOW, seats: [], check_in: "start-and-merge" });
    case "/subscriptions": return answer({ reported: true, platform: "darwin", probes: [], checkers: [], tiers: [], local_rule: "", pins: [] });
    case "/metrics": return answer({ packages_accepted: 0, first_pass_accepted: 0, findings_caught_before_review: 0, quick_answers: 0 });
    case "/packages/WP-0001": return answer({ package: pkg, runs: [], outputs: [GEO_OUTPUT], decisions: [], subject_digest: { algorithm: "sha256", value: "ab12".padEnd(64, "0") }, binds: "Signing binds revision 1 of WP-0001." });
    case "/packages/WP-0001/actions": return answer([]);
    case "/packages/WP-0001/outputs/out/site.geojson": {
      void route.fulfill({ status: 200, contentType: "application/geo+json", body: JSON.stringify(GEOJSON) });
      return true;
    }
    default: return false;
  }
}

async function visit(page: Page, path: string) {
  await page.addInitScript(() => window.localStorage.setItem("cr.lastSeenSeq:ben", "100"));
  await page.goto(path);
  await page.waitForLoadState("networkidle");
}

test.describe("no third-party requests", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "network recording runs in one engine");

  for (const place of [...PLACES.map((p) => p.to), "/packages/WP-0001/case"]) {
    test(`place ${place}`, async ({ page }) => {
      const outside = recordOutside(page);
      await routeAll(page, outside, api);
      await visit(page, place);
      await expect(page.getByText("This place could not be shown")).toHaveCount(0);
      await expect(page.locator("h1:visible, h2:visible").first()).toBeVisible();
      expect(outside, `outside requests from ${place}`).toEqual([]);
    });
  }

  test("themes page", async ({ page }) => {
    const outside = recordOutside(page);
    await routeAll(page, outside, api);
    // On main this draft page throws on mount (ThemedFloor's router Link has no router), so there is no
    // heading to assert; the page is still loaded and every request it makes is recorded.
    await visit(page, "/themes.html");
    expect(outside, "outside requests from /themes.html").toEqual([]);
  });

  test("a GeoJSON output preview, with the tile setting unset", async ({ page }) => {
    const outside = recordOutside(page);
    await routeAll(page, outside, api);
    await visit(page, "/packages/WP-0001");
    await page.getByRole("tab", { name: "Evidence" }).click();
    await page.getByRole("button", { name: "Preview" }).first().click();
    await expect(page.locator(".geomap")).toBeVisible();
    await expect(page.locator(".geomap .leaflet-interactive")).toHaveCount(1); // the point was drawn
    await expect(page.getByText("Map tiles are off")).toBeVisible();
    await expect(page.locator(".geomap img.leaflet-tile")).toHaveCount(0);
    expect(outside, "outside requests from the map preview").toEqual([]);
  });

  test("the recorder catches a request to an outside host", async ({ page }) => {
    const outside = recordOutside(page);
    await routeAll(page, outside, api);
    await visit(page, "/themes.html");
    await page.evaluate(() => fetch("https://example.com/x").catch(() => undefined));
    await page.evaluate(() => {
      const img = document.createElement("img");
      img.src = "https://example.org/pixel.png";
      document.body.append(img);
    });
    await expect.poll(() => outside.length).toBeGreaterThanOrEqual(2);
    expect(outside.join("\n")).toContain("https://example.com/x");
    expect(outside.join("\n")).toContain("https://example.org/pixel.png");
  });
});
