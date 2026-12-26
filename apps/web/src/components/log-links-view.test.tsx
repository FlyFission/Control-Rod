import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

const folderFile = vi.fn(async (_id: string, path: string) => ({ path, content: "one\ntwo\nthree\n", size: 14, truncated: false }));
vi.mock("../api/client.js", async (orig) => {
  const real = await orig<typeof import("../api/client.js")>();
  return { ...real, api: { ...real.api, folderFile } };
});

const { LogBody } = await import("./LogViewer.js");
const { PanelScreenContext } = await import("./PanelScreen.js");
const { FolderFileView } = await import("./FolderFileView.js");

const qc = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

describe("clickable run log", () => {
  it("in a card's side panel, a file:line opens that file over the log", async () => {
    const opened: { key: string; title: string }[] = [];
    render(
      <QueryClientProvider client={qc()}>
        <PanelScreenContext.Provider value={(s) => opened.push(s)}>
          <LogBody title="Author log" summary={null} lines={["error at src/app.ts:2:5", "dev server on http://localhost:5173/"]} packageId="P-1" />
        </PanelScreenContext.Provider>
      </QueryClientProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "src/app.ts:2:5" }));
    expect(opened).toEqual([expect.objectContaining({ key: "folder-file:src/app.ts:2", title: "app.ts:2" })]);
    const link = screen.getByRole("link", { name: "http://localhost:5173/" });
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
  });

  it("outside a side panel a file:line stays text, and addresses still open", () => {
    render(
      <QueryClientProvider client={qc()}>
        <LogBody title="Author log" summary={null} lines={["error at src/app.ts:2", "see https://example.com"]} packageId="P-1" />
      </QueryClientProvider>,
    );
    expect(screen.queryByRole("button", { name: "src/app.ts:2" })).toBeNull();
    expect(screen.getByText("src/app.ts:2")).toBeTruthy();
    expect(screen.getByRole("link", { name: "https://example.com" })).toBeTruthy();
  });

  it("shows the file numbered with the named line marked", async () => {
    render(
      <QueryClientProvider client={qc()}>
        <FolderFileView packageId="P-1" path="notes.txt" line={2} />
      </QueryClientProvider>,
    );
    const marked = await screen.findByText("two");
    expect(marked.closest("li")?.getAttribute("aria-current")).toBe("location");
    expect(folderFile).toHaveBeenCalledWith("P-1", "notes.txt");
  });

  it("says when the line is no longer there", async () => {
    render(
      <QueryClientProvider client={qc()}>
        <FolderFileView packageId="P-1" path="notes.txt" line={40} />
      </QueryClientProvider>,
    );
    expect(await screen.findByText(/has 3 lines now, so line 40 is no longer there/)).toBeTruthy();
  });
});
