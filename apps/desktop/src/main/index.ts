// Control Rod desktop shell entrypoint (Electron main process).
// Patterned on anomalyco/opencode (MIT) desktop shell architecture.
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Notification, screen, shell, type MenuItemConstructorOptions } from "electron";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { crashRecoveryAction } from "./crash-recovery.js";
import { navigationAction, permissionAllowed } from "./navigation-policy.js";
import { installIpcSenderGuard } from "./ipc-guard.js";
import { DesktopLifecycle, type LifecycleState } from "./lifecycle.js";
import { DesktopNotifier, type DesktopNotificationPayload } from "./notifications.js";
import { isRegistered, readSetupCode, setupUrl, waitForRegistration } from "./first-run.js";
import { QuitGuard } from "./quit-guard.js";
import { hasSession, safeRoute as routeInside, signInUrl } from "./sign-in.js";
import { DesktopTrayController } from "./tray.js";
import { checkForUpdate, updateCheckEnabled, type UpdateOffer } from "./update-check.js";
import { windowChrome } from "./window-chrome.js";
import {
  attachWindowBoundsPersistence,
  loadWindowBounds,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  WINDOW_BOUNDS_FILENAME,
} from "./window-bounds.js";

const mainDir = dirname(fileURLToPath(import.meta.url));
const desktopPkgDir = resolve(mainDir, "..", "..");

function resolveRuntimeRoot(): string {
  if (app.isPackaged) {
    return join(process.resourcesPath, "app-runtime");
  }
  return resolve(desktopPkgDir, "..", "..");
}

function resolveDaemonBin(runtimeRoot: string): string | undefined {
  if (!app.isPackaged) return undefined;
  const binName = process.platform === "win32" ? "controlrod.exe" : "controlrod";
  const candidate = join(runtimeRoot, "bin", binName);
  return existsSync(candidate) ? candidate : undefined;
}

function resolveLoadingHtml(): string {
  return join(desktopPkgDir, "renderer", "loading.html");
}

function resolvePreloadScript(): string {
  return join(mainDir, "..", "preload", "index.cjs");
}

function resolveIconPath(): string {
  return join(desktopPkgDir, "assets", "icon.png");
}

app.setName("Control Rod");

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  const runtimeRoot = resolveRuntimeRoot();
  const daemonBin = resolveDaemonBin(runtimeRoot);
  let mainWindow: BrowserWindow | null = null;
  let currentUrl: string | null = null;
  let isQuitting = false;

  /** Loads `route` signed in: the window's own session when it is live, else a fresh one-time sign-in link. */
  const loadSignedIn = async (win: BrowserWindow, route?: string): Promise<void> => {
    const base = currentUrl;
    if (!base) return;
    const plain = new URL(routeInside(route), base).toString();
    let target = plain;
    try {
      const cookies = await win.webContents.session.cookies.get({ url: base });
      const header = cookies.map((c) => `${c.name}=${c.value}`).join("; ");
      if (!(await hasSession(base, header))) target = (await signInUrl(base, route)) ?? plain;
    } catch {
      // The plain address still works: the page offers its own sign-in.
    }
    if (!win.isDestroyed()) await win.loadURL(target).catch(() => undefined);
  };

  /** Opens the page the window shows in the default browser, signed in, for the steps that need a passkey. */
  const openInBrowser = async (): Promise<void> => {
    const base = currentUrl;
    if (!base) return;
    let route = "/";
    try {
      if (mainWindow && !mainWindow.isDestroyed()) {
        const shown = new URL(mainWindow.webContents.getURL());
        if (shown.origin === new URL(base).origin) route = shown.pathname + shown.search;
      }
    } catch {
      // Not on a Control Rod page yet: the home page.
    }
    await shell.openExternal((await signInUrl(base, route)) ?? new URL(route, base).toString());
  };

  /** Each click starts a new wait; an older one sees it was replaced and stops. */
  let setupWait = 0;

  /**
   * First run: the window cannot create a passkey, so open the default browser on the setup page with the
   * setup code filled in, then watch for the registration and sign this window in. Only for this Mac's own address.
   * Returns whether a browser was opened. The code is never logged.
   */
  const openSetupInBrowser = async (): Promise<boolean> => {
    const base = currentUrl;
    const target = base ? setupUrl(base, readSetupCode()) : undefined;
    if (!base || !target) return false;
    try {
      await shell.openExternal(target);
    } catch {
      return false;
    }
    const mine = ++setupWait;
    const win = mainWindow;
    void waitForRegistration({
      check: () => isRegistered(base),
      stopped: () => mine !== setupWait || currentUrl !== base || !win || win.isDestroyed(),
      onRegistered: () => {
        if (win && !win.isDestroyed()) void loadSignedIn(win);
      },
    });
    return true;
  };

  const focusWindow = (route?: string): void => {
    const safeRoute = route && route.startsWith("/") ? route : undefined;
    if (!mainWindow || mainWindow.isDestroyed()) {
      mainWindow = createMainWindow();
      if (currentUrl) {
        void loadSignedIn(mainWindow, safeRoute);
      }
      return;
    }
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    if (safeRoute) {
      if (safeRoute === "/inbox") {
        mainWindow.webContents.send("cr:open-inbox", safeRoute);
      } else if (currentUrl) {
        void mainWindow.loadURL(new URL(safeRoute, currentUrl).toString());
      }
    }
  };

  const notifier = new DesktopNotifier(
    {
      isSupported: () => Notification.isSupported(),
      create: (opts) => new Notification(opts),
    },
    (route) => focusWindow(route),
  );

  const trayController = new DesktopTrayController({
    getControlPlaneUrl: () => currentUrl,
    onOpenRoute: (route) => focusWindow(route),
    notifier,
  });

  const pushState = (state: LifecycleState): void => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send("cr:status", state);
  };

  const lifecycle = new DesktopLifecycle({
    runtimeRoot,
    packaged: app.isPackaged,
    nodeExecPath: app.isPackaged ? process.execPath : "node",
    ...(daemonBin ? { daemonBin } : {}),
    onStateChange: (state) => {
      pushState(state);
      if (state.phase === "ready") {
        currentUrl = state.url;
        if (mainWindow && !mainWindow.isDestroyed()) {
          void loadSignedIn(mainWindow);
        }
        void trayController.refresh();
      } else if (state.phase === "stopping" || state.phase === "error") {
        currentUrl = null;
        void trayController.refresh();
      }
    },
  });

  let lastCrashReloadAt: number | null = null;

  function isLocalControlRodUrl(target: string): boolean {
    if (!currentUrl) return false;
    try {
      const targetUrl = new URL(target);
      if (targetUrl.protocol !== "http:" && targetUrl.protocol !== "https:") return false;
      const appUrl = new URL(currentUrl);
      return targetUrl.origin === appUrl.origin;
    } catch {
      return false;
    }
  }

  function isLoadingHtmlUrl(target: string): boolean {
    try {
      const parsed = new URL(target);
      if (parsed.protocol !== "file:") return false;
      return resolve(fileURLToPath(parsed)) === resolve(resolveLoadingHtml());
    } catch {
      return false;
    }
  }

  function isAllowedAppUrl(target: string): boolean {
    return isLocalControlRodUrl(target) || isLoadingHtmlUrl(target);
  }

  function isExternalHttpUrl(target: string): boolean {
    try {
      const parsed = new URL(target);
      return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
      return false;
    }
  }

  function createMainWindow(): BrowserWindow {
    const iconPath = resolveIconPath();
    const boundsFile = join(app.getPath("userData"), WINDOW_BOUNDS_FILENAME);
    const initialBounds = loadWindowBounds(boundsFile, screen.getAllDisplays(), screen.getPrimaryDisplay());
    const win = new BrowserWindow({
      title: "Control Rod",
      width: initialBounds.width,
      height: initialBounds.height,
      ...(initialBounds.x !== undefined && initialBounds.y !== undefined
        ? { x: initialBounds.x, y: initialBounds.y }
        : {}),
      minWidth: MIN_WINDOW_WIDTH,
      minHeight: MIN_WINDOW_HEIGHT,
      ...windowChrome(process.platform),
      show: false,
      ...(existsSync(iconPath) ? { icon: iconPath } : {}),
      webPreferences: {
        preload: resolvePreloadScript(),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    const disposeBounds = attachWindowBoundsPersistence(win, { filePath: boundsFile });

    win.once("ready-to-show", () => {
      win.show();
    });

    win.webContents.setWindowOpenHandler(({ url }) => {
      if (isExternalHttpUrl(url)) {
        void shell.openExternal(url);
      }
      return { action: "deny" };
    });

    win.webContents.on("will-attach-webview", (event) => {
      event.preventDefault();
    });

    win.webContents.on("will-navigate", (event, url) => {
      if (isAllowedAppUrl(url)) return;
      event.preventDefault();
      if (isExternalHttpUrl(url)) {
        void shell.openExternal(url);
      }
    });

    // A web page in the side panel's browser frame loads and redirects inside its frame; the whole
    // window never leaves the app (navigation-policy.ts).
    const guardFrameNavigation = (details: { url: string; isMainFrame: boolean; preventDefault: () => void }) => {
      const action = navigationAction(details.url, details.isMainFrame, isAllowedAppUrl);
      if (action === "allow") return;
      details.preventDefault();
      if (action === "open-external") void shell.openExternal(details.url);
    };
    win.webContents.on("will-redirect", guardFrameNavigation);
    win.webContents.on("will-frame-navigate", guardFrameNavigation);
    win.webContents.session.setPermissionRequestHandler((_contents, _permission, callback, details) => {
      callback(permissionAllowed(details.isMainFrame, details.requestingUrl, isAllowedAppUrl));
    });

    win.webContents.on("render-process-gone", (_event, details) => {
      const now = Date.now();
      const action = crashRecoveryAction(details.reason, now, lastCrashReloadAt);
      if (action === "ignore") return;
      if (action === "reload") {
        lastCrashReloadAt = now;
        if (!win.isDestroyed()) {
          win.webContents.reload();
        }
        return;
      }
      void dialog
        .showMessageBox(win, {
          type: "error",
          title: "Control Rod Renderer Crashed",
          message: "The Control Rod window stopped responding repeatedly.",
          detail: `Renderer exited (${details.reason}). Reload the window or quit Control Rod.`,
          buttons: ["Reload", "Quit"],
          defaultId: 0,
          cancelId: 1,
        })
        .then(({ response }) => {
          if (response === 0) {
            lastCrashReloadAt = Date.now();
            if (!win.isDestroyed()) {
              win.webContents.reload();
            }
          } else {
            app.quit();
          }
        })
        .catch(() => {
          app.quit();
        });
    });

    win.on("closed", () => {
      disposeBounds();
      if (mainWindow === win) {
        mainWindow = null;
      }
    });

    return win;
  }

  const machine = { platform: process.platform, arch: process.arch, appImage: Boolean(process.env.APPIMAGE) };

  /** Offers a newer release with one primary action. `manual` also says when there is none or the check failed. */
  const showUpdateOffer = async (offer: UpdateOffer | null, manual: boolean, failed = false): Promise<void> => {
    const parent = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    if (!offer) {
      if (!manual) return;
      const message = failed ? "Couldn't check for updates" : "You're up to date";
      const detail = failed ? "Control Rod couldn't reach GitHub. Try again when you're online." : `Control Rod ${app.getVersion()} is the latest version.`;
      await (parent ? dialog.showMessageBox(parent, { type: "info", message, detail, buttons: ["OK"] }) : dialog.showMessageBox({ type: "info", message, detail, buttons: ["OK"] }));
      return;
    }
    const options = {
      type: "info" as const,
      message: `Control Rod ${offer.version} is out`,
      detail: "Download it and install it over this one. Your work and settings stay as they are.",
      buttons: ["Download", "Later"],
      defaultId: 0,
      cancelId: 1,
    };
    const { response } = await (parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options));
    if (response === 0) await shell.openExternal(offer.download);
  };

  const runUpdateCheck = async (manual: boolean): Promise<void> => {
    let offer: UpdateOffer | null = null;
    let failed = false;
    try {
      offer = await checkForUpdate(app.getVersion(), machine);
    } catch {
      failed = true;
    }
    if (!offer && !manual) return;
    if (offer && !manual && Notification.isSupported()) {
      // At launch: a quiet notification, never a dialog over the app.
      const n = new Notification({ title: `Control Rod ${offer.version} is out`, body: "Press to download it.", silent: true });
      const found = offer;
      n.on("click", () => void showUpdateOffer(found, true));
      n.show();
      return;
    }
    await showUpdateOffer(offer, manual, failed);
  };

  const checkForUpdatesItem: MenuItemConstructorOptions = {
    label: "Check for Updates…",
    click: () => {
      void runUpdateCheck(true);
    },
  };

  function buildAppMenu(): void {
    const isMac = process.platform === "darwin";
    const template: MenuItemConstructorOptions[] = [
      ...(isMac
        ? [
            {
              label: app.name,
              submenu: [
                { role: "about" as const },
                checkForUpdatesItem,
                { type: "separator" as const },
                {
                  label: "Open in Browser",
                  accelerator: "CmdOrCtrl+Shift+O",
                  click: () => {
                    void openInBrowser();
                  },
                },
                { type: "separator" as const },
                { role: "hide" as const },
                { role: "hideOthers" as const },
                { role: "unhide" as const },
                { type: "separator" as const },
                { role: "quit" as const },
              ],
            },
          ]
        : []),
      {
        label: "Edit",
        submenu: [
          { role: "undo" },
          { role: "redo" },
          { type: "separator" },
          { role: "cut" },
          { role: "copy" },
          { role: "paste" },
          { role: "selectAll" },
        ],
      },
      {
        label: "View",
        submenu: [
          { role: "reload" },
          { role: "forceReload" },
          { role: "toggleDevTools" },
          { type: "separator" },
          { role: "resetZoom" },
          { role: "zoomIn" },
          { role: "zoomOut" },
          { type: "separator" },
          { role: "togglefullscreen" },
        ],
      },
      {
        label: "Window",
        submenu: [
          { role: "minimize" },
          { role: "zoom" },
          ...(!isMac
            ? [
                { type: "separator" as const },
                {
                  label: "Open in Browser",
                  accelerator: "CmdOrCtrl+Shift+O",
                  click: () => {
                    void openInBrowser();
                  },
                },
                checkForUpdatesItem,
              ]
            : []),
          { role: "close" },
        ],
      },
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  }

  installIpcSenderGuard(ipcMain, {
    getActiveWebContents: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null),
    isAllowedUrl: (url) => isAllowedAppUrl(url),
    onRejected: (channel, reason) => {
      console.warn(`[desktop] rejected IPC on "${channel}": ${reason}`);
    },
  });

  ipcMain.handle("cr:get-status", () => lifecycle.getState());
  ipcMain.handle("cr:retry-start", async () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      await mainWindow.loadFile(resolveLoadingHtml());
    }
    void lifecycle.start();
  });
  ipcMain.handle("cr:open-setup", () => openSetupInBrowser());
  ipcMain.handle("cr:notify", (_event, payload: DesktopNotificationPayload) => {
    if (!payload || typeof payload.title !== "string" || typeof payload.body !== "string") {
      return false;
    }
    return notifier.notify(payload);
  });
  ipcMain.handle("cr:close-notification", () => {
    notifier.close();
  });
  ipcMain.handle("cr:tray-get-state", () => trayController.getState());
  ipcMain.handle("cr:tray-refresh", () => trayController.refresh());
  ipcMain.handle("cr:tray-open-route", (_event, route: unknown) => {
    const safeRoute = typeof route === "string" && route.startsWith("/") ? route : "/control-room";
    trayController.openRouteFromPopover(safeRoute);
  });

  app.on("second-instance", () => {
    focusWindow();
  });

  app.on("activate", () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      mainWindow = createMainWindow();
      if (currentUrl) {
        void loadSignedIn(mainWindow);
      } else {
        void mainWindow.loadFile(resolveLoadingHtml());
      }
    } else {
      focusWindow();
    }
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });

  // While an owned stop is in progress every further quit (a second Cmd+Q, Dock > Quit, a signal)
  // is held, so the stop always finishes, including the forced step and the shared-memory cleanup.
  // Only the app.exit(0) after the stop ends the app. The window shows the calm stopping screen
  // meanwhile, since the daemon may take a while to let running agents save their results.
  let stopInProgress = false;
  const beginStop = (): void => {
    stopInProgress = true;
    if (mainWindow && !mainWindow.isDestroyed()) {
      void mainWindow.loadFile(resolveLoadingHtml()).catch(() => undefined);
    }
    void lifecycle.stop().finally(() => {
      app.exit(0);
    });
  };

  const quitGuard = new QuitGuard({
    getActiveRunCount: () => trayController.getState().activeRuns,
    showConfirmDialog: (activeRuns: number) => {
      const noun = activeRuns === 1 ? "run is" : "runs are";
      const opts = {
        type: "warning" as const,
        title: "Quit Control Rod?",
        message: `${activeRuns} agent ${noun} still working.`,
        detail: "Quitting now will not wait for them to finish.",
        buttons: ["Cancel", "Quit"],
        defaultId: 0,
        cancelId: 0,
      };
      const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
      return win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts);
    },
    doQuit: () => {
      isQuitting = true;
      notifier.close();
      trayController.dispose();
      if (!lifecycle.ownsServices()) {
        app.quit();
        return;
      }
      beginStop();
    },
  });

  app.on("before-quit", (event) => {
    if (stopInProgress) {
      event.preventDefault();
      return;
    }
    if (isQuitting) return;
    if (quitGuard.handleBeforeQuit()) {
      event.preventDefault();
      return;
    }
    isQuitting = true;
    notifier.close();
    trayController.dispose();
    if (!lifecycle.ownsServices()) return;
    event.preventDefault();
    beginStop();
  });

  const handleSignal = () => {
    if (stopInProgress || isQuitting) return;
    isQuitting = true;
    notifier.close();
    trayController.dispose();
    beginStop();
  };
  process.on("SIGINT", handleSignal);
  process.on("SIGTERM", handleSignal);

  void app.whenReady().then(async () => {
    if (process.platform === "darwin" && app.dock) {
      const iconPath = resolveIconPath();
      if (existsSync(iconPath)) {
        const icon = nativeImage.createFromPath(iconPath);
        if (!icon.isEmpty()) app.dock.setIcon(icon);
      }
    }

    buildAppMenu();
    trayController.start();
    mainWindow = createMainWindow();
    await mainWindow.loadFile(resolveLoadingHtml());
    void lifecycle.start();
    // Once per launch, packaged builds only, never on a timer.
    if (app.isPackaged && updateCheckEnabled()) void runUpdateCheck(false);
  });
}
