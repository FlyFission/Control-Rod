/**
 * The web app makes no third-party requests (issue 133). Every place, the themes page and a GeoJSON
 * output preview are visited with the network recorded: any request whose host is not localhost or
 * 127.0.0.1 is aborted and recorded, and the test fails naming each one. The built bundle is scanned
 * for third-party URLs by tools/check_offline_assets.py; this is the run-time counterpart.
 * Run: pnpm exec playwright test e2e/no-third-party.spec.ts --project=chromium --reporter=list
 */
import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import { PLACES } from "../src/places/places.js";

const json = (body: unknown) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

/** True for a URL that leaves this machine. `data:` and `blob:` never do. */
function isOutside(raw: string): boolean {
  const u = new URL(raw);
  if (u.protocol === "data:" || u.protocol === "blob:" || u.protocol === "about:") return false;
  return !LOCAL_HOSTS.has(u.hostname);
}

/** Everything a recorder saw leave, or try to leave, this machine, each as "<kind> <url>". */
type Outside = string[];

/**
 * Aborts and records every outside request, and closes and records every outside websocket.
 * Local websockets pass through to the server. Link hints and other resource URLs in the DOM are
 * not requests Playwright can intercept, so `scanDom` checks those.
 */
async function routeAll(page: Page, api: (path: string, route: Route) => boolean): Promise<Outside> {
  const outside: Outside = [];
  const context = page.context();
  await context.routeWebSocket(/.*/, (ws) => {
    if (isOutside(ws.url())) {
      outside.push(`websocket ${ws.url()}`);
      void ws.close();
      return;
    }
    ws.connectToServer();
  });
  await context.route("**/*", (route) => {
    const req = route.request();
    if (isOutside(req.url())) {
      outside.push(`${req.resourceType()} ${req.url()}`);
      return route.abort();
    }
    const type = req.resourceType();
    if (type === "fetch" || type === "xhr" || type === "eventsource") {
      const path = new URL(req.url()).pathname;
      if (api(path, route)) return;
      unmocked.add(path);
      return route.fulfill(json({}));
    }
    return route.fallback();
  });
  return outside;
}

/** API paths the pages asked for that have no mock here, so they were answered `{}`; printed at the end of the run. */
const unmocked = new Set<string>();

/** Records outside URLs the page names in its markup, including link hints that never pass through routing. */
async function scanDom(page: Page, outside: Outside): Promise<void> {
  const found = await page.evaluate(() => {
    const urls: string[] = [];
    const add = (tag: string, raw: string | null) => {
      if (!raw) return;
      try {
        urls.push(`${tag} ${new URL(raw, document.baseURI).href}`);
      } catch {
        urls.push(`${tag} ${raw}`);
      }
    };
    document
      .querySelectorAll("link[rel~=preconnect], link[rel~=dns-prefetch], link[rel~=preload], link[rel~=prefetch], link[rel~=modulepreload], link[rel~=stylesheet]")
      .forEach((el) => add("link", el.getAttribute("href")));
    document.querySelectorAll("script[src], img[src], iframe[src], source[src]").forEach((el) => add(el.tagName.toLowerCase(), el.getAttribute("src")));
    document.querySelectorAll("[srcset]").forEach((el) => {
      for (const candidate of (el.getAttribute("srcset") ?? "").split(",")) add(`${el.tagName.toLowerCase()}[srcset]`, candidate.trim().split(/\s+/)[0] ?? null);
    });
    return urls;
  });
  for (const entry of found) {
    const url = entry.slice(entry.indexOf(" ") + 1);
    let outsideUrl: boolean;
    try {
      outsideUrl = isOutside(url);
    } catch {
      outsideUrl = true; // a URL that cannot be parsed cannot be shown to stay local
    }
    if (outsideUrl) outside.push(`dom ${entry}`);
  }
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
    // Terminals (#426) and the governance panel on Records (#414): their pages read arrays and nested objects, so `{}` would crash them.
    case "/terminals": return answer([]);
    case "/governance/oversight":
      return answer({
        totalDecisions: 0, humanOverrideCount: 0, humanOverrideRate: null, blindCheckTotal: 0, blindCheckCaughtCount: 0, blindCheckCatchRate: null,
        meanDwellSeconds: null, dwellSampleCount: 0, rubberStampAlert: false, rubberStampReason: null,
        breakdown: { returned: 0, rejected: 0, acceptedWithFindings: 0, overridden: 0 }, asOf: NOW,
      });
    case "/governance/matrix": {
      const byStatus = { "evidenced-runtime": 0, partial: 0, gap: 0, "inherited-provider": 0, "yours-organizational": 0 };
      return answer({
        ontologyId: "crgo", ontologyVersion: "1.0", asOf: NOW, complianceDisclaimer: "Not a compliance claim.",
        summary: { ontologyId: "crgo", ontologyVersion: "1.0", asOf: NOW, totalControls: 0, byStatus, byFamily: {}, byRuntimeMode: {}, complianceDisclaimer: "Not a compliance claim.", observedControlCount: 0, degradedControlCount: 0 },
        families: [], controls: [], signals: {},
      });
    }
    case "/usage/limits": return answer({ reported: false, providers: [] });
    case "/control-room/summary":
      return answer({ read_at: NOW, scram: { active: false, drill: false }, waiting_on_you: 0, active_runs: 0, held_cards: 0, providers: [] });
    case "/workflows/spec":
      // The spec's contract is not in schema.d.ts, and a 404 is the answer the page already handles: it shows its built-in preset.
      void route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ code: "not_found", message: "No saved workflow" }) });
      return true;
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

async function visit(page: Page, outside: Outside, path: string) {
  await page.addInitScript(() => window.localStorage.setItem("cr.lastSeenSeq:ben", "100"));
  await page.goto(path);
  await page.waitForLoadState("networkidle");
  await scanDom(page, outside);
}

/**
 * What proves each place rendered: its own heading, which is its label in PLACES unless named here.
 * A place whose page has no heading of its own is listed with a stable landmark instead (see the comments).
 */
const PROOF: Record<string, (page: Page) => Locator> = {
  // Today's h1 reads from the data ("Nothing needs you." when the queue is empty), so use its fixed "Needs you" section heading.
  "/today": (page) => page.getByRole("heading", { name: "Needs you", exact: true }),
  // The Workflow place's h1 is "Your workflow".
  "/workflow": (page) => page.getByRole("heading", { name: "Your workflow", exact: true }),
};

test.describe("no third-party requests", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "network recording runs in one engine");
  // A service worker would carry traffic the routes below cannot see.
  test.use({ serviceWorkers: "block" });

  test.afterAll(() => {
    console.log(`API paths answered with the empty fallback {} (no mock): ${[...unmocked].sort().join(", ") || "none"}`);
  });

  for (const place of PLACES) {
    test(`place ${place.to}`, async ({ page }) => {
      const outside = await routeAll(page, api);
      await visit(page, outside, place.to);
      await expect(page.getByText("This place could not be shown")).toHaveCount(0);
      await expect((PROOF[place.to] ?? ((p) => p.getByRole("heading", { name: place.label, exact: true })))(page).first()).toBeVisible();
      expect(outside, `outside requests from ${place.to}`).toEqual([]);
    });
  }

  test("place /packages/WP-0001/case", async ({ page }) => {
    const outside = await routeAll(page, api);
    await visit(page, outside, "/packages/WP-0001/case");
    await expect(page.getByText("This place could not be shown")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Site map" }).first()).toBeVisible();
    expect(outside, "outside requests from the case view").toEqual([]);
  });

  test("a GeoJSON output preview, with the tile setting unset", async ({ page }) => {
    const outside = await routeAll(page, api);
    await visit(page, outside, "/packages/WP-0001");
    await page.getByRole("tab", { name: "Evidence" }).click();
    await page.getByRole("button", { name: "Preview" }).first().click();
    await expect(page.locator(".geomap")).toBeVisible();
    await expect(page.locator(".geomap .leaflet-interactive")).toHaveCount(1); // the point was drawn
    await expect(page.getByText("Map tiles are off")).toBeVisible();
    await expect(page.locator(".geomap img.leaflet-tile")).toHaveCount(0);
    await scanDom(page, outside);
    expect(outside, "outside requests from the map preview").toEqual([]);
  });

  // The recorder itself: each way a page can reach an outside host is injected and must be caught.
  const LEAKS: Record<string, { run: (page: Page) => Promise<void>; expected: string }> = {
    fetch: {
      run: (page) => page.evaluate(() => fetch("https://example.com/x").catch(() => undefined)),
      expected: "fetch https://example.com/x",
    },
    img: {
      run: (page) =>
        page.evaluate(() => {
          const img = document.createElement("img");
          img.src = "https://example.org/pixel.png";
          document.body.append(img);
        }),
      expected: "image https://example.org/pixel.png",
    },
    websocket: {
      run: (page) =>
        page.evaluate(() => {
          new WebSocket("wss://example.net/socket").addEventListener("error", () => undefined);
        }),
      expected: "websocket wss://example.net/socket",
    },
    "link preconnect": {
      run: (page) =>
        page.evaluate(() => {
          const link = document.createElement("link");
          link.rel = "preconnect";
          link.href = "https://fonts.example.com";
          document.head.append(link);
        }),
      expected: "dom link https://fonts.example.com/",
    },
    sendBeacon: {
      run: (page) => page.evaluate(() => void navigator.sendBeacon("https://beacon.example.com/b", "x")),
      expected: "https://beacon.example.com/b",
    },
    iframe: {
      run: (page) =>
        page.evaluate(() => {
          const frame = document.createElement("iframe");
          frame.src = "https://frame.example.com/";
          document.body.append(frame);
        }),
      expected: "https://frame.example.com/",
    },
  };
  for (const [name, leak] of Object.entries(LEAKS)) {
    test(`the recorder catches an outside ${name}`, async ({ page }) => {
      const outside = await routeAll(page, api);
      await visit(page, outside, "/");
      await leak.run(page);
      await page.waitForTimeout(300);
      await scanDom(page, outside);
      expect(outside.join("\n")).toContain(leak.expected);
    });
  }
});
