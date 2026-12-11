// `controlrod update` in the desktop app or the Ubuntu package (CONTROLROD_PACKAGED=1). Those are not
// a git clone: a newer version is a newer installer, so the command says how to install it. The
// Ubuntu command is the one in site/src/content/docs/docs/install-ubuntu.md.

export const DOWNLOAD_PAGE = "https://flyfission.github.io/Control-Rod/download/";

export const UBUNTU_INSTALL = [
  "arch=$(dpkg --print-architecture)",
  'url=$(curl -fsSL https://api.github.com/repos/FlyFission/Control-Rod/releases/latest | grep -o "https://[^\\"]*-${arch}\\.deb" | head -n 1)',
  'curl -fLo /tmp/control-rod.deb "$url" && sudo apt install -y /tmp/control-rod.deb',
];

export function packagedUpdateText(platform) {
  const kept = "Your projects and history in ~/.controlrod are kept.";
  if (platform !== "linux") return `This is the Control Rod app. To update it, install the newest version from ${DOWNLOAD_PAGE}\n${kept}`;
  return [
    "This is the Control Rod app installed from the .deb. To update it, install the newest release over it:",
    "",
    ...UBUNTU_INSTALL.map((l) => `  ${l}`),
    "",
    `Or download it from ${DOWNLOAD_PAGE}. ${kept}`,
  ].join("\n");
}
