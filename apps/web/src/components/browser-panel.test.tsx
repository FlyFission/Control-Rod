import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderPage } from "../test/render.js";
import { BROWSER_SANDBOX, BrowserPanel, BrowserPanelContext } from "./BrowserPanel.js";
import { MarkdownView } from "./viewers/MarkdownView.js";

const frame = () => document.querySelector<HTMLIFrameElement>("iframe.browser-frame");

describe("BrowserPanel", () => {
  it("shows a page in a sandboxed frame with a title, one plain line and Go", async () => {
    await renderPage(<BrowserPanel url="https://developer.mozilla.org/en-US/" onClose={() => {}} />);
    expect(screen.getByRole("heading", { level: 2, name: "developer.mozilla.org" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Opening the page…");
    const f = frame()!;
    expect(f.getAttribute("src")).toBe("https://developer.mozilla.org/en-US/");
    expect(f.getAttribute("sandbox")).toBe(BROWSER_SANDBOX);
    expect(f.getAttribute("sandbox")).not.toContain("allow-top-navigation");
    expect(f.getAttribute("referrerpolicy")).toBe("no-referrer");
    fireEvent.load(f);
    expect(screen.getByRole("status").textContent).toBe("Page open. Close it to go back to what you had.");
    expect(screen.getByRole("link", { name: "Open in new tab" }).getAttribute("href")).toBe("https://developer.mozilla.org/en-US/");
    expect(screen.getAllByRole("button", { name: "Go" })).toHaveLength(1);
  });

  it("opens a typed address, and says in one line why a bad one cannot open", async () => {
    await renderPage(<BrowserPanel url={undefined} onClose={() => {}} />);
    const user = userEvent.setup();
    expect(frame()).toBeNull();
    const address = screen.getByRole("textbox", { name: "Web address" });
    await waitFor(() => expect(document.activeElement).toBe(address));
    await user.type(address, "javascript:alert(1){Enter}");
    expect(screen.getByRole("status").textContent).toBe("Only web pages (http or https) open here.");
    expect(frame()).toBeNull();
    await user.clear(address);
    await user.type(address, "localhost:5173{Enter}");
    expect(frame()!.getAttribute("src")).toBe("http://localhost:5173/");
    expect((address as HTMLInputElement).value).toBe("http://localhost:5173/");
  });

  it("never frames Control Rod's own pages", async () => {
    await renderPage(<BrowserPanel url={`${window.location.origin}/inbox`} onClose={() => {}} />);
    expect(frame()).toBeNull();
    expect(screen.getByRole("status").textContent).toMatch(/That is Control Rod itself/);
  });

  it("reloads the page and closes with the X", async () => {
    const onClose = vi.fn();
    await renderPage(<BrowserPanel url="https://example.com" onClose={onClose} />);
    const user = userEvent.setup();
    const before = frame();
    await user.click(screen.getByRole("button", { name: "Reload" }));
    expect(frame()).not.toBe(before);
    await user.click(screen.getByRole("button", { name: "Close web page" }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe("links in markdown", () => {
  it("open web pages in the side panel, keep a new tab for modified clicks and frame-refusing sites", async () => {
    const open = vi.fn();
    await renderPage(
      <BrowserPanelContext.Provider value={open}>
        <MarkdownView text={"[MDN](https://developer.mozilla.org/) and [the PR](https://github.com/FlyFission/Control-Rod/pull/1)"} />
      </BrowserPanelContext.Provider>,
    );
    const mdn = screen.getByRole("link", { name: "MDN" });
    // Still a real link, for a new tab.
    expect(mdn.getAttribute("target")).toBe("_blank");
    fireEvent.click(mdn);
    expect(open).toHaveBeenCalledWith("https://developer.mozilla.org/");
    open.mockClear();
    fireEvent.click(mdn, { metaKey: true });
    fireEvent.click(mdn, { ctrlKey: true });
    fireEvent.click(screen.getByRole("link", { name: "the PR" }));
    expect(open).not.toHaveBeenCalled();
  });

  it("stay plain new-tab links where no shell offers the panel", async () => {
    await renderPage(<MarkdownView text="[MDN](https://developer.mozilla.org/)" />);
    const mdn = screen.getByRole("link", { name: "MDN" });
    const ev = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    mdn.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
  });
});
