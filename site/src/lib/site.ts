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
};
