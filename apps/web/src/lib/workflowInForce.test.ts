import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { server } from "../test/server.js";
import { workflowApi } from "./workflowApi.js";
import { describeWorkflowInForce } from "./workflowInForce.js";
import { buildPresetSpec } from "./workflowSpec.js";

const saved = { ...buildPresetSpec("pocock", "light", "start-and-merge"), name: "Team flow" };
const preset = buildPresetSpec("playbook", "light", "start-and-merge");

/** The control plane's GET /workflows/spec: a saved spec for the scopes listed, else its preset. */
function serve(savedScopes: string[]) {
  server.use(
    http.get("*/workflows/spec", ({ request }) => {
      const scope = new URL(request.url).searchParams.get("scope") ?? "default";
      return savedScopes.includes(scope)
        ? HttpResponse.json({ spec: saved, saved: true, source: "saved" })
        : HttpResponse.json({ spec: preset, saved: false, source: "preset" });
    }),
  );
}

describe("the workflow in force", () => {
  it("is the project's own saved workflow when it has one", async () => {
    serve(["project", "default"]);
    const res = await workflowApi.getSpec({ scope: "project", id: "P-1" });
    expect(describeWorkflowInForce(res, "project")).toEqual({ name: "Team flow", saved: true, from: "saved for this project" });
  });

  it("is the default saved for every project when the project has none, as a run reads it", async () => {
    serve(["default"]);
    const res = await workflowApi.getSpec({ scope: "project", id: "P-1" });
    expect(res.source).toBe("inherited");
    expect(res.inheritedFrom).toBe("default");
    expect(describeWorkflowInForce(res, "project")).toEqual({ name: "Team flow", saved: true, from: "your default, saved for every project" });
  });

  it("is the preset, not saved, when nothing is saved", async () => {
    serve([]);
    const res = await workflowApi.getSpec({ scope: "project", id: "P-1" });
    expect(describeWorkflowInForce(res, "project")).toEqual({ name: "Playbook", saved: false, from: "not saved yet" });
  });

  it("never says a workflow is saved when Control Rod did not answer", async () => {
    const res = await workflowApi.getSpec();
    expect(res.offline).toBe(true);
    expect(describeWorkflowInForce(res, "default").saved).toBe(false);
  });
});

it("distinguishes a card's own saved workflow from one it inherits", () => {
  expect(describeWorkflowInForce({ spec: saved, saved: true }, "package").from).toBe("saved for this card");
  expect(describeWorkflowInForce({ spec: saved, saved: false, source: "inherited", inheritedFrom: "project" }, "package").from)
    .toBe("saved for this project");
});
