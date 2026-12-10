import facts from "../generated/facts.json";

export { facts };

/** A path inside the site, under whatever base it is served from. */
export function href(path = ""): string {
  const base = import.meta.env.BASE_URL.replace(/\/?$/, "/");
  return base + path.replace(/^\//, "");
}

/** Where the Download button goes: the Apple silicon .dmg when the build could read the release. */
export const download = {
  primary: facts.release.arm64 ?? facts.release.page,
  intel: facts.release.x64 ?? facts.release.page,
  page: facts.release.page,
  version: facts.release.tag,
  name: facts.release.name,
};

/** The star count, shown only once it means something. */
export const starLabel = typeof facts.stars === "number" && facts.stars >= 100
  ? new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(facts.stars)
  : null;
