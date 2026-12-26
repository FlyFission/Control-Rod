import { describe, expect, it } from "vitest";
import { navigationAction, permissionAllowed } from "./navigation-policy.js";

const isApp = (u: string) => u.startsWith("http://127.0.0.1:7820/");

describe("navigationAction", () => {
  it("keeps the app's own pages in the window, in any frame", () => {
    expect(navigationAction("http://127.0.0.1:7820/inbox", true, isApp)).toBe("allow");
    expect(navigationAction("http://127.0.0.1:7820/packages/WP-1/outputs/a.pdf", false, isApp)).toBe("allow");
  });

  it("sends the whole window's web navigation to the person's browser", () => {
    expect(navigationAction("https://example.com/", true, isApp)).toBe("open-external");
  });

  it("lets a framed web page load and move inside its own frame (the side panel's browser)", () => {
    expect(navigationAction("https://developer.mozilla.org/", false, isApp)).toBe("allow");
    expect(navigationAction("http://localhost:5173/", false, isApp)).toBe("allow");
  });

  it("blocks anything that is not a web page, framed or not", () => {
    for (const url of ["file:///etc/passwd", "javascript:alert(1)", "data:text/html,hi", "x-custom://open", "not a url"]) {
      expect(navigationAction(url, false, isApp), url).toBe("block");
      expect(navigationAction(url, true, isApp), url).toBe("block");
    }
  });
});

describe("permissionAllowed", () => {
  it("lets only the app's own top-level page ask", () => {
    expect(permissionAllowed(true, "http://127.0.0.1:7820/", isApp)).toBe(true);
    expect(permissionAllowed(false, "https://example.com/", isApp)).toBe(false);
    expect(permissionAllowed(false, "http://127.0.0.1:7820/", isApp)).toBe(false);
    expect(permissionAllowed(true, "https://example.com/", isApp)).toBe(false);
  });
});
