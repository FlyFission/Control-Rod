#!/bin/sh
# Installs Control Rod, or updates it to the newest release. One line, on a Mac or on Ubuntu/Debian
# (Windows: inside Ubuntu on WSL):
#
#   curl -fsSL https://flyfission.github.io/Control-Rod/install.sh | sh
#
# What it does:
# - Finds the newest release that has an installer for this machine, downloads it, and checks it
#   against the release's SHA256SUMS.
# - Mac: puts Control Rod.app in /Applications (~/Applications when that is not writable). A file
#   downloaded this way opens without the "Open Anyway" step.
# - Ubuntu/Debian: installs the .deb with apt, which asks for your password once.
# - Both end with the `controlrod` command in your terminal.
#
# Settings, all optional:
#   CONTROLROD_VERSION=v0.3.0   install that release instead of the newest
#   CONTROLROD_CHECK=1          only say which version is installed and which is newest
#   CONTROLROD_BIN_DIR=...      Mac: where the controlrod command goes (default ~/.local/bin)
#   CONTROLROD_APP_DIR=...      Mac: where the app goes (default /Applications)
#
# Pattern taken, no code copied: the uv, rustup and Homebrew installers (one line, checked download,
# the command put in ~/.local/bin with one line added to the shell's startup file when needed).
# Change record: .nuclear/changes/install-anywhere/.
set -eu

REPO="FlyFission/Control-Rod"
INSTALL_URL="https://flyfission.github.io/Control-Rod/install.sh"
RELEASES="${CONTROLROD_RELEASES_API:-https://api.github.com/repos/$REPO/releases?per_page=30}"
WANT="${CONTROLROD_VERSION:-}"
MARK="# controlrod command, written by Control Rod's installer"

say() { printf '%s\n' "$*"; }
fail() {
  printf '\nControl Rod was not installed: %s\n' "$1" >&2
  [ $# -gt 1 ] && printf '%s\n' "$2" >&2
  exit 1
}

# Downloads $1 to $2 (or stdout when $2 is -).
fetch() {
  if command -v curl >/dev/null 2>&1; then
    if [ "$2" = - ]; then curl -fsSL --retry 3 "$1"; else curl -fL --retry 3 --progress-bar -o "$2" "$1"; fi
  elif command -v wget >/dev/null 2>&1; then
    if [ "$2" = - ]; then wget -qO- "$1"; else wget -q --show-progress -O "$2" "$1"; fi
  else
    fail "this needs curl or wget." "On Ubuntu: sudo apt install curl"
  fi
}

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  else shasum -a 256 "$1" | cut -d' ' -f1
  fi
}

# Everything runs from main, so `curl ... | sh` has read the whole script before anything starts:
# a step that reads standard input can never swallow the rest of it.
main() {
# --- Which installer this machine needs ----------------------------------------------------------
os="$(uname -s)"
case "$os" in
  Darwin)
    arch="$(uname -m)"
    # A Terminal running under Rosetta reports x86_64 on an Apple silicon Mac.
    [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = 1 ] && arch=arm64
    case "$arch" in arm64) suffix="-arm64.dmg" ;; *) suffix="-x64.dmg" ;; esac
    ;;
  Linux)
    command -v dpkg >/dev/null 2>&1 || fail "this installer is for Ubuntu and Debian." \
      "On other Linux, download the AppImage: https://flyfission.github.io/Control-Rod/download/"
    suffix="-$(dpkg --print-architecture).deb"
    ;;
  MINGW* | MSYS* | CYGWIN*)
    fail "on Windows, Control Rod runs inside Ubuntu on WSL." \
      "In PowerShell run: wsl --install -d Ubuntu-24.04  Then run this line in the Ubuntu window. Guide: https://flyfission.github.io/Control-Rod/docs/install-windows/"
    ;;
  *) fail "Control Rod runs on macOS, Ubuntu and Debian (and Windows through WSL). This is $os." ;;
esac

# --- Which release ------------------------------------------------------------------------------
# Newest first. A release still being built has no installers yet, so the newest one that has this
# machine's installer wins. Pre-releases (a tag with a dash) are skipped unless asked for by name.
say "Looking for the newest Control Rod for this machine..."
list="$(fetch "$RELEASES" -)" || fail "GitHub could not be reached." "Check your internet connection and try again."
urls="$(printf '%s' "$list" | grep -o '"browser_download_url": *"[^"]*"' | sed 's/.*"\([^"]*\)"$/\1/')"
# A release counts once its SHA256SUMS is up too: installers can appear a moment before it.
urls="$(printf '%s\n' "$urls" | awk '
  /\/SHA256SUMS$/ { d = $0; sub(/SHA256SUMS$/, "", d); ok[d] = 1; next }
  { keep[NR] = $0 }
  END { for (i = 1; i <= NR; i++) if (i in keep) { d = keep[i]; sub(/[^\/]*$/, "", d); if (d in ok) print keep[i] } }')"
if [ -n "$WANT" ]; then
  url="$(printf '%s\n' "$urls" | grep "/download/$WANT/[^/]*$suffix\$" | head -n 1 || true)"
  [ -n "$url" ] || fail "release $WANT has no installer ending in $suffix." "Releases: https://github.com/$REPO/releases"
else
  url="$(printf '%s\n' "$urls" | grep -E "/download/v[0-9]+\.[0-9]+\.[0-9]+/[^/]*$suffix\$" | head -n 1 || true)"
  [ -n "$url" ] || fail "no release has an installer ending in $suffix yet." "Releases: https://github.com/$REPO/releases"
fi
file="${url##*/}"
tag="$(printf '%s' "$url" | sed 's#.*/download/\([^/]*\)/.*#\1#')"
version="${tag#v}"

installed=""
if [ "$os" = Darwin ]; then
  for d in "${CONTROLROD_APP_DIR:-/Applications}" "$HOME/Applications"; do
    p="$d/Control Rod.app/Contents/Info.plist"
    if [ -f "$p" ]; then installed="$(defaults read "${p%.plist}" CFBundleShortVersionString 2>/dev/null || true)"; break; fi
  done
else
  installed="$(dpkg-query -W -f='${Version}' control-rod 2>/dev/null || true)"
fi

if [ "${CONTROLROD_CHECK:-}" = 1 ]; then
  say "Installed: ${installed:-none}. Newest: $version."
  exit 0
fi
if [ "$os" = Darwin ]; then own="${CONTROLROD_BIN_DIR:-$HOME/.local/bin}/controlrod"; else own=/usr/bin/controlrod; fi
if [ "$installed" = "$version" ] && grep -q "controlrod command, written by Control Rod's installer\|/opt/Control Rod" "$own" 2>/dev/null \
  && "$own" --version >/dev/null 2>&1; then
  say "Control Rod $version is installed and up to date."
  exit 0
fi

# --- Download and check -------------------------------------------------------------------------
tmp="$(mktemp -d)"
# apt reads the file as its own _apt user, so the folder must be readable by others.
chmod 755 "$tmp"
trap 'rm -rf "$tmp"' EXIT
say "Downloading Control Rod $version ($file)..."
fetch "$url" "$tmp/$file"
fetch "${url%/*}/SHA256SUMS" "$tmp/SHA256SUMS" >/dev/null 2>&1 || fail "release $tag has no SHA256SUMS file to check the download against."
want_sum="$(grep " \*\{0,1\}$file\$" "$tmp/SHA256SUMS" | cut -d' ' -f1 | head -n 1)"
[ -n "$want_sum" ] || fail "SHA256SUMS in release $tag does not list $file."
[ "$(sha256 "$tmp/$file")" = "$want_sum" ] || fail "the download does not match its checksum." "Run this line again. If it repeats, tell us: https://github.com/$REPO/issues"
chmod 644 "$tmp/$file"
say "Checksum matches."

# --- Install ------------------------------------------------------------------------------------
if [ "$os" = Linux ]; then
  if [ "$(id -u)" = 0 ]; then sudo=""; else
    command -v sudo >/dev/null 2>&1 || fail "installing needs sudo (or run this as root)."
    sudo="sudo"
    say "Installing with apt. It may ask for your password."
  fi
  # A fresh system (or WSL) can have stale package lists; refresh them once if the first try fails.
  if ! $sudo apt-get install -y -q "$tmp/$file" </dev/null; then
    say "Refreshing the package lists and trying again..."
    $sudo apt-get update -q </dev/null || true
    $sudo apt-get install -y -q "$tmp/$file" </dev/null || fail "apt could not install the package (see above)."
  fi
  # Inside WSL, wslu opens links in the Windows browser. Nice to have, so a failure here is fine.
  if grep -qi microsoft /proc/version 2>/dev/null && ! command -v wslview >/dev/null 2>&1; then
    $sudo apt-get install -y -q wslu >/dev/null 2>&1 || true
  fi
  cmd="/usr/bin/controlrod"
  open_hint="Open Control Rod from your app menu, or type: controlrod start"
  grep -qi microsoft /proc/version 2>/dev/null && open_hint="Open \"Control Rod\" from the Windows Start menu, or type: controlrod start"
else
  apps="${CONTROLROD_APP_DIR:-/Applications}"
  if ! { [ -d "$apps" ] && [ -w "$apps" ]; }; then apps="$HOME/Applications"; mkdir -p "$apps"; fi
  app="$apps/Control Rod.app"
  mnt="$tmp/mnt"
  mkdir -p "$mnt"
  hdiutil attach -nobrowse -readonly -quiet -mountpoint "$mnt" "$tmp/$file" || fail "macOS could not open the .dmg."
  # Copied next to the app first, so a full disk or a failed copy leaves the old app working.
  new="$apps/.Control Rod.app.installing"
  rm -rf "$new"
  if ! ditto "$mnt/Control Rod.app" "$new"; then
    rm -rf "$new"
    hdiutil detach -quiet "$mnt" || true
    fail "could not copy Control Rod.app to $apps (is the disk full?). The app you had is unchanged."
  fi
  hdiutil detach -quiet "$mnt" || true
  if [ -d "$app" ]; then
    say "Closing the running Control Rod to replace it..."
    command -v controlrod >/dev/null 2>&1 && controlrod stop >/dev/null 2>&1 || true
    osascript -e 'quit app "Control Rod"' >/dev/null 2>&1 || true
    sleep 2
    rm -rf "$app"
  fi
  mv "$new" "$app"
  xattr -dr com.apple.quarantine "$app" 2>/dev/null || true

  # The controlrod command: a small script that runs the app's own launcher, as the .deb's does.
  bin="${CONTROLROD_BIN_DIR:-$HOME/.local/bin}"
  cmd="$bin/controlrod"
  mkdir -p "$bin"
  if [ -e "$cmd" ] && ! grep -q "controlrod command, written by" "$cmd" 2>/dev/null; then
    fail "$cmd already exists and was not written by Control Rod. Not replacing it." \
      "Control Rod.app is installed. Run again with CONTROLROD_BIN_DIR set to another folder on your PATH for the command."
  fi
  contents="$app/Contents"
  q="$(printf '%s' "$contents" | sed "s/'/'\\\\''/g")"
  cat > "$cmd.tmp" <<EOF
#!/bin/sh
$MARK.
# Runs the launcher inside the app, so the terminal and the window share one Control Rod.
# Update or reinstall: curl -fsSL $INSTALL_URL | sh
app='$q'
if [ ! -x "\$app/MacOS/Control Rod" ]; then
  echo "controlrod: Control Rod is no longer at \${app%/Contents}. Reinstall: curl -fsSL $INSTALL_URL | sh" >&2
  exit 1
fi
export ELECTRON_RUN_AS_NODE=1 CONTROLROD_PACKAGED=1 CONTROLROD_CLI=1
export CONTROLROD_DAEMON_BIN="\$app/Resources/app-runtime/bin/controlrod"
exec "\$app/MacOS/Control Rod" "\$app/Resources/app-runtime/scripts/cr.mjs" "\$@"
EOF
  chmod 755 "$cmd.tmp"
  mv -f "$cmd.tmp" "$cmd"

  # Put the folder on PATH for new terminals when it is not already there.
  case ":$PATH:" in
    *":$bin:"*) ;;
    *)
      case "$(basename "${SHELL:-zsh}")" in
        bash) profile="$HOME/.bash_profile" ;;
        fish) profile="" ;;
        *) profile="${ZDOTDIR:-$HOME}/.zshrc" ;;
      esac
      case "$bin" in "$HOME"/*) line="export PATH=\"\$HOME/${bin#"$HOME"/}:\$PATH\"" ;; *) line="export PATH=\"$bin:\$PATH\"" ;; esac
      if [ -n "$profile" ] && ! grep -qF "$line" "$profile" 2>/dev/null; then
        printf '\n# Added by Control Rod: the controlrod command\n%s\n' "$line" >> "$profile"
      fi
      path_hint="Open a new terminal window first, so it finds the controlrod command."
      [ -z "$profile" ] && path_hint="Add $bin to your PATH: fish_add_path $bin"
      ;;
  esac
  open_hint="Open Control Rod from Applications, or type: controlrod start"
fi

# --- Prove it -----------------------------------------------------------------------------------
if ! out="$("$cmd" --version 2>&1)"; then
  printf '%s\n' "$out" >&2
  printf '\nControl Rod %s is installed, but the controlrod command did not start (above).\nTell us: https://github.com/%s/issues\n' "$version" "$REPO" >&2
  exit 1
fi

say ""
say "Control Rod $version is installed."
say "$open_hint"
if [ -n "${path_hint:-}" ]; then say "$path_hint"; fi
first="$(command -v controlrod 2>/dev/null || true)"
if [ -n "$first" ] && [ "$first" != "$cmd" ]; then
  say "Note: $first comes first on your PATH, so typing controlrod runs that one. Remove it, or run $cmd."
fi
say "Next: sign in at least one coding agent (claude or codex). controlrod doctor checks this computer."
}

main "$@"
