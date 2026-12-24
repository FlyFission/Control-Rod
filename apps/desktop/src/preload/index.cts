// Sandboxed preload script exposing the minimal desktop bridge to the renderer.
// Both loading.html and the Control Rod web app (http://localhost:<port>) receive this surface.
import electron = require("electron");
const { contextBridge, ipcRenderer } = electron;

interface DesktopStatusPayload {
  phase: "starting" | "ready" | "stopping" | "error";
  message?: string;
  title?: string;
  details?: string;
}

interface DesktopNotifyInput {
  title: string;
  body: string;
  route?: string;
}

function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const wrapped = (_event: Electron.IpcRendererEvent, payload: T) => {
    try {
      listener(payload);
    } catch (err) {
      console.error(`[controlrodDesktop] listener error on "${channel}":`, err);
    }
  };
  ipcRenderer.on(channel, wrapped);
  return () => {
    ipcRenderer.removeListener(channel, wrapped);
  };
}

const api = {
  isDesktop: true as const,
  platform: process.platform,
  onStatus(listener: (status: DesktopStatusPayload) => void): () => void {
    return subscribe("cr:status", listener);
  },
  requestStatus(): Promise<DesktopStatusPayload> {
    return ipcRenderer.invoke("cr:get-status") as Promise<DesktopStatusPayload>;
  },
  retryStart(): Promise<void> {
    return ipcRenderer.invoke("cr:retry-start") as Promise<void>;
  },
  openSetupInBrowser(): Promise<boolean> {
    return ipcRenderer.invoke("cr:open-setup") as Promise<boolean>;
  },
  notify(input: DesktopNotifyInput): Promise<boolean> {
    return ipcRenderer.invoke("cr:notify", input) as Promise<boolean>;
  },
  closeNotification(): Promise<void> {
    return ipcRenderer.invoke("cr:close-notification") as Promise<void>;
  },
  onOpenInbox(listener: (route: string) => void): () => void {
    return subscribe("cr:open-inbox", listener);
  },
  getTrayState(): Promise<unknown> {
    return ipcRenderer.invoke("cr:tray-get-state");
  },
  onTrayState(listener: (state: unknown) => void): () => void {
    const wrapped = (_event: Electron.IpcRendererEvent, state: unknown) => listener(state);
    ipcRenderer.on("cr:tray-state", wrapped);
    return () => ipcRenderer.removeListener("cr:tray-state", wrapped);
  },
  refreshTray(): Promise<unknown> {
    return ipcRenderer.invoke("cr:tray-refresh");
  },
  openRoute(route: string): Promise<void> {
    return ipcRenderer.invoke("cr:tray-open-route", route) as Promise<void>;
  },
};

contextBridge.exposeInMainWorld("controlrodDesktop", api);

// Linux and Windows: the window has no native frame (window-chrome.ts). Mark the page so its top bar
// becomes the place to drag the window and leaves room for the window buttons.
if (process.platform !== "darwin") {
  window.addEventListener("DOMContentLoaded", () => {
    document.documentElement.dataset.windowControls = "overlay";
  });
}
