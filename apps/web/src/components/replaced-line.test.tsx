import { describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw/http";
import { server } from "../test/server.js";
import { renderPage } from "../test/render.js";
import { ReplacedLine } from "./ReplacedLine.js";

describe("ReplacedLine", () => {
  it("names the card that finished the issue, on the replaced card only", async () => {
    server.use(http.get("*/packages/replaced", () => HttpResponse.json([{ package_id: "WP-1", replaced_by: "WP-2", title: "The one that worked", issue: 12 }])));
    await renderPage(<><ReplacedLine packageId="WP-1" /><ReplacedLine packageId="WP-3" /></>);
    await waitFor(() => expect(screen.getAllByRole("note")).toHaveLength(1));
    expect(screen.getByRole("note").textContent).toContain("Nothing is needed here: The one that worked finished issue #12.");
    expect(screen.getByRole("link", { name: "The one that worked" }).getAttribute("href")).toBe("/packages/WP-2");
  });
});
