/** Whether this page runs as an app from the Home Screen (or an installed desktop web app). */
export const isInstalled = (): boolean =>
  (typeof window.matchMedia === "function" && window.matchMedia("(display-mode: standalone)").matches) ||
  (navigator as { standalone?: boolean }).standalone === true;

/** The installed app keeps one page for when the computer cannot be reached (public/sw.js). A browser tab gets none. */
export function registerOfflinePage(): void {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator) || !isInstalled()) return;
  navigator.serviceWorker.register("/sw.js").catch(() => undefined);
}
