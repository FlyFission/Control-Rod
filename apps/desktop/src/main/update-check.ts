// Tells you when a newer Control Rod is out. Once at launch, and from "Check for Updates…", it reads
// the latest GitHub release (no account, no data about you: one public, unauthenticated request) and
// picks the installer that fits this machine. It never downloads or installs anything itself: the
// installers are not code signed yet, so an in-place update could not be verified as ours beyond
// GitHub's own HTTPS. Installing stays one press on the release's download.

export const RELEASES_API = "https://api.github.com/repos/FlyFission/Control-Rod/releases/latest";

export interface ReleaseAsset {
  name: string;
  browser_download_url: string;
}

export interface LatestRelease {
  tag_name?: string;
  html_url?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: ReleaseAsset[];
}

export interface UpdateOffer {
  version: string;
  /** The installer for this machine, or the release page when none fits. */
  download: string;
  page: string;
}

export interface Machine {
  platform: NodeJS.Platform;
  arch: string;
  /** Set when the app runs from an AppImage (Electron's AppImage runtime sets APPIMAGE). */
  appImage: boolean;
}

/** Parses "v1.2.3" or "1.2.3" (a pre-release suffix is ignored). Undefined when it is not a version. */
export function parseVersion(text: string | undefined): [number, number, number] | undefined {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec((text ?? "").trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : undefined;
}

/** True when `latest` is a higher release than `current`. */
export function isNewer(latest: string | undefined, current: string): boolean {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return false;
}

/** The release asset that installs on this machine, named as scripts/build-desktop.mjs names them. */
export function pickInstaller(assets: ReleaseAsset[], machine: Machine): ReleaseAsset | undefined {
  const arm = machine.arch === "arm64";
  const patterns: RegExp[] =
    machine.platform === "darwin"
      ? [arm ? /-arm64\.dmg$/ : /-x64\.dmg$/]
      : machine.platform === "win32"
        ? [/-x64\.exe$/]
        : machine.platform === "linux"
          ? machine.appImage
            ? [arm ? /-arm64\.AppImage$/ : /-x86_64\.AppImage$/]
            : [arm ? /-arm64\.deb$/ : /-amd64\.deb$/]
          : [];
  return assets.find((a) => patterns.some((p) => p.test(a.name)));
}

/** The offer to show for this release, or null when this copy is current. */
export function offerFor(release: LatestRelease, current: string, machine: Machine): UpdateOffer | null {
  if (release.draft || release.prerelease || !isNewer(release.tag_name, current)) return null;
  const page = release.html_url ?? "https://github.com/FlyFission/Control-Rod/releases/latest";
  const installer = pickInstaller(release.assets ?? [], machine);
  return { version: (release.tag_name ?? "").replace(/^v/, ""), download: installer?.browser_download_url ?? page, page };
}

/**
 * Reads the latest release and returns an offer, null when current, or throws when it cannot be read
 * (offline, rate limited). Bounded by `timeoutMs`.
 */
export async function checkForUpdate(
  current: string,
  machine: Machine,
  { fetchFn = fetch, timeoutMs = 10_000 }: { fetchFn?: typeof fetch; timeoutMs?: number } = {},
): Promise<UpdateOffer | null> {
  const res = await fetchFn(RELEASES_API, {
    headers: { accept: "application/vnd.github+json", "user-agent": "Control-Rod-Desktop" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  return offerFor((await res.json()) as LatestRelease, current, machine);
}

/** Off when CONTROLROD_UPDATE_CHECK is "0", "off" or "false" (for offline or managed machines). */
export function updateCheckEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return !/^(0|off|false)$/i.test(env.CONTROLROD_UPDATE_CHECK ?? "");
}
