import { expect, it } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderPage } from "../../test/render.js";
import { OtherRequests } from "./Workspace.js";
import type { NextWork } from "./nextWork.js";

it("expands additional requests without linking another person's hold or a mismatched package", async () => {
  const row = { state: "needs-you", task: { id: "WP-1" }, additional: {
    mine: ["WP-1", "WP-2"].map(id => ({ kind: "question", detail: "Question " + id, href: { to: "/packages/$id", id } })),
    others: ["Waiting for the checker"],
  } } as NextWork;
  await renderPage(<OtherRequests row={row} />);
  await userEvent.setup().click(screen.getByText(/2 more for you/));
  expect(screen.getByText("Waiting for the checker")).toBeTruthy();
  expect(screen.getAllByRole("link")).toHaveLength(1);
  expect(screen.getByRole("link").getAttribute("href")).toBe("/packages/WP-1");
});
