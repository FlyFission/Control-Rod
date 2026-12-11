import { describe, expect, it } from "vitest";
import { TITLE_BAR_HEIGHT, WINDOW_GROUND, windowChrome } from "./window-chrome.js";

describe("windowChrome", () => {
  it("keeps the native title bar on macOS", () => {
    expect(windowChrome("darwin")).toEqual({ backgroundColor: WINDOW_GROUND });
  });

  it.each(["linux", "win32"] as const)("draws the app's own dark title bar on %s", (platform) => {
    const chrome = windowChrome(platform);
    expect(chrome.titleBarStyle).toBe("hidden");
    expect(chrome.titleBarOverlay).toEqual({ color: WINDOW_GROUND, symbolColor: "#b8c7d9", height: TITLE_BAR_HEIGHT });
    expect(chrome.autoHideMenuBar).toBe(true);
  });
});
