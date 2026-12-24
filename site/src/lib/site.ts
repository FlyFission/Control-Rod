import facts from "../generated/facts.json";

export { facts };

/** A path inside the site, under whatever base it is served from. */
export function href(path = ""): string {
  const base = import.meta.env.BASE_URL.replace(/\/?$/, "/");
  return base + path.replace(/^\//, "");
}

type Files = Record<string, string | null>;
const files = facts.release.files as Files;
/** A file from the newest release, or the release page when this release does not carry it. */
const file = (id: string) => files[id] ?? facts.release.page;

/**
 * Where each Download link goes. `primary` is the download page, which lists every OS; the hero's
 * button switches to the visitor's own OS when the browser says which one it is.
 */
export const download = {
  primary: href("download/"),
  page: facts.release.page,
  version: facts.release.tag,
  name: facts.release.name,
  sums: files.sums ?? facts.release.page,
  mac: { arm64: file("macArm64"), x64: file("macX64") },
  ubuntu: { amd64: file("debAmd64"), arm64: file("debArm64") },
  otherLinux: { x64: file("appImageX64"), arm64: file("appImageArm64") },
  windows: { guide: href("docs/install-windows/"), exe: file("winX64") },
  /** True once the newest release carries the Ubuntu packages. */
  hasLinux: Boolean(files.debAmd64),
};

/** The one-line installer (scripts/install.sh, copied to the site root by prepare-assets.mjs). */
export const installLine = "curl -fsSL https://flyfission.github.io/Control-Rod/install.sh | sh";

/** The star count, shown only once it means something. */
export const starLabel = typeof facts.stars === "number" && facts.stars >= 100
  ? new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(facts.stars)
  : null;
