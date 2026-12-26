/**
 * Where the main window may go. The app's own pages load in the window. A web page outside it opens
 * in the person's own browser when the whole window would go there, and stays in its frame when only
 * a frame goes there: the side panel's browser (apps/web BrowserPanel.tsx) shows web pages in a
 * sandboxed frame, which runs in the page's own origin and cannot navigate the app. Anything else
 * (file:, custom schemes) is blocked.
 */
export type NavigationAction = "allow" | "open-external" | "block";

export function isWebUrl(target: string): boolean {
  try {
    const parsed = new URL(target);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function navigationAction(target: string, isMainFrame: boolean, isAppUrl: (url: string) => boolean): NavigationAction {
  if (isAppUrl(target)) return "allow";
  if (!isWebUrl(target)) return "block";
  return isMainFrame ? "open-external" : "allow";
}

/**
 * Electron grants every permission request by default. Only the app's own top-level page may ask
 * (notifications, for one); a web page framed in the side panel gets none of them.
 */
export function permissionAllowed(isMainFrame: boolean, requestingUrl: string, isAppUrl: (url: string) => boolean): boolean {
  return isMainFrame && isAppUrl(requestingUrl);
}
