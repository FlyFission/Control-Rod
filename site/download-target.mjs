// OS detection is a convenience, not an architecture or distro detector.
// Modern browser user agents may report a reduced or frozen architecture.
export function downloadTarget(ua, links) {
  if (/iPhone|iPad|iPod|Android|CrOS/i.test(ua)) return null;
  if (/Windows/i.test(ua)) return { href: links.windowsGuide, label: "Get it on Windows" };
  if (/Mac OS X|Macintosh/i.test(ua)) return { href: links.page + "#mac", label: "Download for Mac" };
  if (/Linux/i.test(ua)) return { href: links.page + "#ubuntu", label: "Downloads for Linux" };
  return null;
}
