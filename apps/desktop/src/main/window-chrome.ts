import type { BrowserWindowConstructorOptions } from "electron";

/** The app's ground colour (--plant-ground in apps/web), so the title bar reads as part of the app. */
export const WINDOW_GROUND = "#000e23";
/** Height of the minimize, maximize and close buttons drawn over the top right of the app. */
export const TITLE_BAR_HEIGHT = 40;

/**
 * Window chrome per platform. macOS keeps its native title bar. On Linux and Windows the native
 * frame (a light grey bar and menu on Ubuntu and WSLg) is replaced by the app's own dark top bar,
 * with the system's window buttons drawn over its right end in the app's colours; the menu stays
 * for its shortcuts and shows with Alt.
 */
export function windowChrome(platform: NodeJS.Platform): BrowserWindowConstructorOptions {
  if (platform === "darwin") return { backgroundColor: WINDOW_GROUND };
  return {
    backgroundColor: WINDOW_GROUND,
    titleBarStyle: "hidden",
    titleBarOverlay: { color: WINDOW_GROUND, symbolColor: "#b8c7d9", height: TITLE_BAR_HEIGHT },
    autoHideMenuBar: true,
  };
}
