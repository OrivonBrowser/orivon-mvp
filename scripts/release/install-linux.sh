#!/usr/bin/env bash
# Installs or updates Orivon on Linux (x86_64) with one command, no sudo (docs/development/packaging.md
# section Linux one-line install):
#
#   curl -fsSL https://raw.githubusercontent.com/OrivonBrowser/orivon-mvp/main/scripts/release/install-linux.sh | bash
#   curl -fsSL https://raw.githubusercontent.com/OrivonBrowser/orivon-mvp/main/scripts/release/install-linux.sh | bash -s <id>
#
# Finds the newest release with an x86_64 AppImage (the highest version, pre-releases included, drafts and
# tags that are not versions skipped, as the update check reads them), downloads it with curl, checks its
# SHA-256 against the digest GitHub reports for the file, and unpacks it once into ~/.local/lib/orivon/app, so a
# start runs the program from disk like the .deb's, with no FUSE and no unpacking at each start (an AppImage
# costs about two seconds on every start, mounted or not). A launcher, a desktop entry that lists Orivon as a
# browser (http and https) and as the handler of `orivon:` links, and its icon go in your home folder, so it shows in
# the application menu and in the default-browser choice of your desktop, and a link of that scheme from another
# program reaches it. The entry names the launcher as a bare word, as the .deb's does, unless its path holds a character
# the Desktop Entry specification reserves; the generic xdg-open, which a machine with no desktop environment runs,
# cannot start a quoted program, and every desktop's own opener starts either. Run it again to update (that rewrites the
# entry); an install that kept the AppImage itself (an earlier version of this script) is converted by that run.
#
# Options: an app id (2 to 24 lower-case letters and digits) is handed to the first launch as
# --orivon-flavour=<id>; --no-launch installs without starting Orivon. Settings come from the environment:
#
#   ORIVON_REPO         the GitHub repository to read releases from (default OrivonBrowser/orivon-mvp)
#   ORIVON_APPIMAGE     a local AppImage to install instead: skips the release lookup, the download and the
#                       digest check, since the caller vouches for the file; it is unpacked, never kept
#   ORIVON_NO_OPEN=1    the same as --no-launch
#   ORIVON_GITHUB_TOKEN a GitHub token for the release lookup, which lifts the per-address rate limit an
#                       unauthenticated lookup shares (a CI runner's address is shared by many jobs)
#
# Needs bash, curl, and python3 or jq to read GitHub's answer.
set -euo pipefail

REPO=${ORIVON_REPO:-OrivonBrowser/orivon-mvp}

TMP_DIR=""

say () { echo "[orivon] $*"; }
fail () { echo "[orivon] $*" >&2; exit 1; }

cleanup () {
  if [ -n "$TMP_DIR" ] && [ -d "$TMP_DIR" ]; then rm -rf "$TMP_DIR"; fi
}

usage () {
  cat <<'EOF'
Usage: install-linux.sh [--no-launch] [app-id]

Installs or updates Orivon for your user (no sudo): the newest release's x86_64 AppImage unpacked once, a
launcher, a desktop entry and an icon. An app id is passed to the first launch as --orivon-flavour=<id>.
EOF
}

# Prints the tag, the download URL and the digest ("sha256:<hex>") of the release to install, one per line:
# of the releases that are not drafts and have an x86_64 AppImage, the full release with the highest version,
# else the pre-release with the highest version. A release published but not yet carrying its packages is
# skipped; one whose AppImage has no digest is picked and refused later.
pick_with_python () {
  local code
  # The list reaches Python on stdin: one command-line argument is capped at 128 KiB on Linux, and GitHub's list is larger.
  IFS= read -r -d '' code <<'PYTHON' || true
import json, re, sys

releases = json.loads(sys.stdin.read())
version = re.compile(r"^[vV]?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$")
asset_name = re.compile(r"^Orivon-.*-x86_64\.AppImage$")
best = None
for release in releases if isinstance(releases, list) else []:
    if not isinstance(release, dict) or release.get("draft"):
        continue
    match = version.match(str(release.get("tag_name", "")))
    if not match:
        continue
    asset = next((a for a in release.get("assets") or [] if isinstance(a, dict) and asset_name.match(str(a.get("name", "")))), None)
    if asset is None:
        continue
    pre = match.group(4)
    # A full release on GitHub ranks above every pre-release; then a release ranks above its own pre-releases,
    # and numbers rank below words inside a pre-release.
    ids = [] if pre is None else [(0, int(i), "") if i.isdigit() else (1, 0, i) for i in pre.split(".")]
    full = 1 if release.get("prerelease") is False else 0
    key = (full, int(match.group(1)), int(match.group(2)), int(match.group(3)), 1 if pre is None else 0, ids)
    if best is None or key > best[0]:
        best = (key, release["tag_name"], asset.get("browser_download_url", ""), str(asset.get("digest") or ""))
if best:
    print("\n".join(best[1:]))
PYTHON
  # -I: no module from the folder the person runs this in is loaded in place of one of Python's own.
  printf '%s' "$1" | python3 -I -c "$code"
}

pick_with_jq () {
  printf '%s' "$1" | jq -r '
    [ .[]?
      | select(.draft != true)
      | . as $r
      | ($r.tag_name // "" | sub("^[vV]"; "") | sub("\\+.*$"; "")
         | capture("^(?<m>0|[1-9][0-9]*)\\.(?<n>0|[1-9][0-9]*)\\.(?<p>0|[1-9][0-9]*)(-(?<pre>[0-9A-Za-z.-]+))?$")?) as $v
      | select($v != null)
      | ($r.assets // [] | map(select(.name | test("^Orivon-.*-x86_64\\.AppImage$"))) | first) as $a
      | select($a != null)
      | { tag: $r.tag_name, url: $a.browser_download_url, digest: ($a.digest // ""),
          key: [ (if $r.prerelease == false then 1 else 0 end), ($v.m | tonumber), ($v.n | tonumber), ($v.p | tonumber),
                 (if $v.pre == null then 1 else 0 end),
                 (($v.pre // "") | if . == "" then [] else split(".") | map(if test("^[0-9]+$") then [0, tonumber] else [1, .] end) end) ] } ]
    | sort_by(.key) | last // empty | [.tag, .url, .digest] | .[]'
}

pick_release () {
  if command -v python3 >/dev/null 2>&1; then pick_with_python "$1"
  elif command -v jq >/dev/null 2>&1; then pick_with_jq "$1"
  else return 1
  fi
}

sha256_of () {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d ' ' -f 1
  elif command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | cut -d ' ' -f 1
  else openssl dgst -sha256 "$1" | sed 's/^.*= //'
  fi
}

# The launcher the desktop entry and ~/.local/bin/orivon run. It starts the unpacked app's AppRun, not its
# `orivon` binary: electron-builder's AppRun puts the app's own libraries and data folders on the search paths and,
# where unprivileged user namespaces are off (Ubuntu 24.04 restricts them), adds --no-sandbox, which an unpacked
# tree needs because its chrome-sandbox helper cannot be setuid root in a home folder. It is a short shell script,
# so it costs a few milliseconds. It does not set APPIMAGE, so Orivon sees a packaged program in a folder and finds
# the AppRun beside its executable where it must name one (src/main/launch/unpacked-app-image.ts).
write_launcher () {
  cat >"$1" <<'LAUNCHER'
#!/bin/sh
# Starts Orivon from the unpacked app beside this file (written by scripts/release/install-linux.sh).
here=$(dirname "$(readlink -f "$0")")
if [ ! -x "$here/app/AppRun" ]; then
  echo "[orivon] $here/app/AppRun is missing: run the install command again to repair this install." >&2
  exit 1
fi
# A program that is an AppImage hands these to what it starts, and AppRun would then look for Orivon inside that one.
unset APPDIR APPIMAGE ARGV0 OWD
exec "$here/app/AppRun" "$@"
LAUNCHER
  chmod 755 "$1"
}

# A path that goes into the desktop entry's Exec line is quoted there when it must be; these characters would need
# escapes this installer does not write.
plain_path () {
  case "$1" in
    *[\"\\\`\$%]*|*"
"*) return 1 ;;
  esac
}

# True when a program may stand in an Exec line with no quotes: its path holds none of the characters the Desktop Entry
# specification reserves (white space and other control characters, " ' \ > < ~ | & ; $ * ? # ( ) and the backtick) and
# no %, which Exec reads as a field code.
bare_path () {
  case "$1" in
    ""|*[[:space:][:cntrl:]\"\'\`\$\\%\<\>~\|\&\;\*\?\#\(\)]*) return 1 ;;
  esac
}

# The program as an Exec line writes it: bare when its path allows it, in double quotes otherwise.
exec_program () {
  if bare_path "$1"; then printf '%s' "$1"; else printf '"%s"' "$1"; fi
}

write_desktop_entry () {
  local file=$1 program
  program=$(exec_program "$2")
  cat >"$file" <<EOF
[Desktop Entry]
Name=Orivon Browser
GenericName=Web Browser
Comment=A browser that runs applications Chrome cannot
Exec=$program %U
Terminal=false
Type=Application
Icon=orivon
StartupWMClass=orivon
Categories=Network;WebBrowser;
MimeType=text/html;application/xhtml+xml;image/svg+xml;application/pdf;x-scheme-handler/http;x-scheme-handler/https;x-scheme-handler/orivon;
Actions=new-window;new-private-window;

[Desktop Action new-window]
Name=New Window
Exec=$program --new-window

[Desktop Action new-private-window]
Name=New Private Window
Exec=$program --new-private-window
EOF
}

# Puts the icon in the user's icon theme. The unpacked app's own copy first; the repository's copy at the release's
# tag when it has none and the release is known. Never fatal.
install_icon () {
  local app=$1 tag=$2 icon_dir=$3 found="" work
  work=$TMP_DIR/icon
  mkdir -p "$work" "$icon_dir"
  found=$(find "$app/usr/share/icons/hicolor" -name '*.png' 2>/dev/null | sort | tail -n 1)
  if [ -z "$found" ] && [ -n "$tag" ]; then
    if curl -fsSL -o "$work/icon.png" "https://raw.githubusercontent.com/$REPO/$tag/build/icon.png" 2>/dev/null; then found=$work/icon.png; fi
  fi
  if [ -z "$found" ]; then
    say "Could not get the icon; the menu entry will show a generic one."
    return 0
  fi
  cp "$found" "$icon_dir/orivon.png"
}

# True when a process runs its program from inside the folder $1. /proc/<pid>/exe names where each program lives, and a
# folder renamed while a program runs from it keeps that program's inode, so the name follows the rename.
runs_from () {
  local dir exe
  dir=$(cd "$1" && pwd -P) || return 1
  for exe in /proc/[0-9]*/exe; do
    case $(readlink "$exe" 2>/dev/null || true) in "$dir"/*) return 0 ;; esac
  done
  return 1
}

# Removes the tree $1, which an update replaced, unless Orivon runs from it: a running Orivon reads what it had not yet
# opened (the GPU process loads its libraries again when it restarts) from the folder it started in. A tree in use is
# renamed to app.held.<pid>, a name the swap never uses, so the next install can swap again and removes it once nothing
# runs from it. Returns 1 when the tree is kept.
remove_old_tree () {
  local tree=$1 held
  [ -e "$tree" ] || return 0
  if ! runs_from "$tree"; then
    rm -rf "$tree"
    return 0
  fi
  case ${tree##*/} in
    app.held.*) ;;
    *)
      held=${tree%/*}/app.held.$$
      while [ -e "$held" ]; do held=$held.x; done
      mv "$tree" "$held" || fail "Could not set aside the old copy of Orivon, which is still running."
      ;;
  esac
  return 1
}

# Prints the libraries the program in $1 links that this system lacks, or nothing (also where there is no ldd).
missing_libraries () {
  command -v ldd >/dev/null 2>&1 || return 0
  ldd "$1" 2>/dev/null | awk '/=> not found/ { print $1 }' | sort -u | tr '\n' ' '
}

# Prints why Chromium's sandbox will be off on this system, or nothing. electron-builder's AppRun, which the launcher
# runs, adds --no-sandbox exactly where `unshare -Ur true` does not succeed, so the same command is asked here.
sandbox_off_reason () {
  if ! command -v unshare >/dev/null 2>&1; then
    echo "the unshare program (package util-linux) is not installed"
  elif ! unshare -Ur true >/dev/null 2>&1; then
    echo "this system does not let a program make a user namespace (Ubuntu 24.04 does this unless told otherwise)"
  fi
}

# Unpacks the AppImage in $1 (an absolute path, run from its own folder or a copy) into $2/app. The unpacked tree is
# built beside the install, on its own filesystem, so the swap is renames: the new tree goes in at a temporary name,
# the old one is renamed aside, the new one renamed in, the old one removed unless Orivon runs from it (see
# remove_old_tree). The next start gets the new tree. Nothing is changed when the unpacking fails.
unpack_app () {
  local package=$1 lib_dir=$2 unpack=$TMP_DIR/unpack log=$TMP_DIR/unpack.log
  mkdir -p "$unpack"
  # The AppImage's own runtime unpacks itself: no FUSE is involved, so this works where an AppImage cannot mount.
  if ! ( cd "$unpack" && "$package" --appimage-extract ) >"$log" 2>&1; then
    tail -n 5 "$log" >&2
    fail "Unpacking Orivon failed (is there room in $lib_dir, and is it a folder programs may run from?). Nothing was changed."
  fi
  [ -x "$unpack/squashfs-root/AppRun" ] && [ -x "$unpack/squashfs-root/orivon" ] \
    || fail "The AppImage unpacked without an AppRun and an orivon program in it. Nothing was changed."
  mv "$unpack/squashfs-root" "$lib_dir/app.new" || fail "Moving Orivon into place failed. Nothing was changed."
  if [ -e "$lib_dir/app" ]; then
    mv "$lib_dir/app" "$lib_dir/app.old" || fail "Moving the old Orivon aside failed. Nothing was changed."
  fi
  if ! mv "$lib_dir/app.new" "$lib_dir/app"; then
    [ ! -e "$lib_dir/app.old" ] || mv "$lib_dir/app.old" "$lib_dir/app"
    fail "Moving Orivon into place failed; the old one was put back."
  fi
  remove_old_tree "$lib_dir/app.old" \
    || say "Orivon is running: restart it to use the new version; the old copy is removed at the next install."
}

main () {
  local no_launch=0 app_id="" arg
  [ "${ORIVON_NO_OPEN:-}" = "1" ] && no_launch=1
  for arg in "$@"; do
    case "$arg" in
      --no-launch) no_launch=1 ;;
      -h|--help) usage; exit 0 ;;
      -*) usage >&2; fail "Unknown option: $arg" ;;
      *)
        [ -z "$app_id" ] || fail "Give at most one app id."
        printf '%s' "$arg" | grep -Eq '^[a-z0-9]{2,24}$' || fail "The app id must be 2 to 24 lower-case letters and digits."
        app_id=$arg
        ;;
    esac
  done

  [ "$(uname -s)" = "Linux" ] || fail "This installer is for Linux. Download Orivon for your system from https://github.com/$REPO/releases"
  [ "$(uname -m)" = "x86_64" ] || fail "Orivon's AppImage is built for x86_64 only; this computer is $(uname -m). Packages: https://github.com/$REPO/releases"
  [ -n "${HOME:-}" ] && [ -d "$HOME" ] && [ -w "$HOME" ] || fail "HOME is not a folder you can write to."

  local lib_dir=$HOME/.local/lib/orivon
  local apps_dir=$HOME/.local/share/applications
  local icon_dir=$HOME/.local/share/icons/hicolor/512x512/apps
  local bin_dir=$HOME/.local/bin
  plain_path "$lib_dir" || fail "$lib_dir has a character a desktop entry cannot hold here; set HOME to a plainer path."

  mkdir -p "$lib_dir" "$apps_dir" || fail "Cannot create folders under $HOME/.local."
  # What an earlier run left: its working folder, and the new tree. When it stopped between the two renames of the
  # swap (the old tree aside, the new one not yet in), the old tree is the install and goes back. Old trees a running
  # Orivon held are removed once it is gone.
  rm -rf "$lib_dir"/.install.* "$lib_dir/app.new"
  if [ ! -e "$lib_dir/app" ] && [ -e "$lib_dir/app.old" ]; then mv "$lib_dir/app.old" "$lib_dir/app"; fi
  local left
  for left in "$lib_dir/app.old" "$lib_dir"/app.held.*; do remove_old_tree "$left" || true; done
  # The working folder is beside the install, not under /tmp: the download and the unpacked tree are hundreds of
  # megabytes, /tmp is often memory, and a program may not run from it (noexec) while it may from the home folder.
  TMP_DIR=$(mktemp -d "$lib_dir/.install.XXXXXX") || fail "Cannot write to $lib_dir."
  trap cleanup EXIT

  local package tag
  if [ -n "${ORIVON_APPIMAGE:-}" ]; then
    [ -f "$ORIVON_APPIMAGE" ] || fail "ORIVON_APPIMAGE is not a file: $ORIVON_APPIMAGE"
    package=$ORIVON_APPIMAGE
    tag=""
  else
    command -v curl >/dev/null 2>&1 || fail "curl is needed."
    say "Looking for the newest Orivon ..."
    local json picked url digest tries=0
    # GitHub now and then answers the release list with an empty array: asked again twice before it counts.
    while :; do
      json=$(curl -fsSL ${ORIVON_GITHUB_TOKEN:+-H "Authorization: Bearer $ORIVON_GITHUB_TOKEN"} "https://api.github.com/repos/$REPO/releases?per_page=30") \
        || fail "Could not read the releases of $REPO from GitHub (offline, or its rate limit is reached). Try again later."
      tries=$((tries + 1))
      if ! [[ $json =~ ^[[:space:]]*\[[[:space:]]*\][[:space:]]*$ ]] || [ "$tries" -ge 3 ]; then break; fi
      sleep 1
    done
    picked=$(pick_release "$json") || fail "Reading the release list needs python3 or jq; install one and run this again."
    tag=$(printf '%s\n' "$picked" | sed -n 1p)
    url=$(printf '%s\n' "$picked" | sed -n 2p)
    digest=$(printf '%s\n' "$picked" | sed -n 3p)
    [ -n "$tag" ] && [ -n "$url" ] || fail "No release of $REPO has an x86_64 AppImage yet."
    digest=${digest#sha256:}
    case "$digest" in
      *[!0-9a-f]*|"") fail "GitHub reports no SHA-256 for the $tag AppImage. Nothing was installed." ;;
    esac
    [ ${#digest} -eq 64 ] || fail "GitHub reports no SHA-256 for the $tag AppImage. Nothing was installed."

    say "Downloading Orivon $tag ..."
    package=$TMP_DIR/Orivon.AppImage
    curl -fL --progress-bar -o "$package" "$url" || fail "The download failed."
    local actual
    actual=$(sha256_of "$package")
    if [ "$actual" != "$digest" ]; then
      rm -f "$package"
      fail "The download does not match the SHA-256 GitHub reports for it. Nothing was installed."
    fi
    say "Checked the SHA-256."
  fi
  # The AppImage unpacks itself, so it must be a program that may run, and it is run from the folder it is in.
  case $package in /*) ;; *) package=$PWD/$package ;; esac
  if [ ! -x "$package" ]; then
    if [ "$package" != "$TMP_DIR/Orivon.AppImage" ]; then
      cp "$package" "$TMP_DIR/Orivon.AppImage" || fail "Copying Orivon failed."
      package=$TMP_DIR/Orivon.AppImage
    fi
    chmod 755 "$package"
  fi

  say "Unpacking Orivon into $lib_dir ..."
  unpack_app "$package" "$lib_dir"
  install_icon "$lib_dir/app" "$tag" "$icon_dir"
  write_launcher "$lib_dir/orivon.new"
  mv -f "$lib_dir/orivon.new" "$lib_dir/orivon"
  # An install of the earlier layout kept the AppImage beside the launcher; nothing reads it now, and the old launcher
  # that did is already replaced.
  if [ -e "$lib_dir/Orivon.AppImage" ]; then
    rm -f "$lib_dir/Orivon.AppImage"
    say "Converted the earlier install, which ran the AppImage, to the unpacked one: it starts faster."
  fi

  write_desktop_entry "$apps_dir/orivon.desktop.new" "$lib_dir/orivon"
  mv -f "$apps_dir/orivon.desktop.new" "$apps_dir/orivon.desktop"
  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$apps_dir" >/dev/null 2>&1 || true
  command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -q -t "$HOME/.local/share/icons/hicolor" >/dev/null 2>&1 || true

  # A command on the path only when ~/.local/bin is on it already, and never over a file that is not ours.
  local on_path=0
  case ":${PATH:-}:" in *":$bin_dir:"*) on_path=1 ;; esac
  if [ "$on_path" = "1" ]; then
    mkdir -p "$bin_dir"
    if [ ! -e "$bin_dir/orivon" ] && [ ! -L "$bin_dir/orivon" ] || [ "$(readlink "$bin_dir/orivon" 2>/dev/null || true)" = "$lib_dir/orivon" ]; then
      ln -sfn "$lib_dir/orivon" "$bin_dir/orivon"
    else
      say "$bin_dir/orivon exists and is not Orivon's launcher; left alone."
      on_path=0
    fi
  fi

  say "Installed Orivon${tag:+ $tag} at $lib_dir/app"
  say "It is in your application menu as Orivon Browser, and a desktop's default-browser choice can list it."
  if [ "$on_path" = "1" ]; then
    say "Start it from a terminal with: orivon"
  else
    say "Start it from a terminal with: $lib_dir/orivon"
  fi
  say "Run this command again at any time to update Orivon."
  local unsandboxed
  unsandboxed=$(sandbox_off_reason)
  if [ -n "$unsandboxed" ]; then
    say "WARNING: Orivon will run here with Chromium's sandbox OFF, because $unsandboxed."
    say "  A web page that exploits a fault in the browser could then reach your files."
    say "  The .deb package runs with the sandbox on: https://github.com/$REPO/releases"
  fi
  local lacking
  lacking=$(missing_libraries "$lib_dir/app/orivon") || lacking=""
  if [ -n "$lacking" ]; then
    say "Orivon cannot start yet: this system lacks ${lacking% }."
    say "A desktop has them. Install them with one of these, then start Orivon:"
    say "  Debian, Ubuntu: sudo apt install libgtk-3-0 libnss3 libgbm1 libasound2"
    say "  Fedora:         sudo dnf install gtk3 nss alsa-lib mesa-libgbm"
    say "  Arch:           sudo pacman -S gtk3 nss alsa-lib mesa"
    say "  openSUSE:       sudo zypper install libgtk-3-0 mozilla-nss libgbm1 libasound2"
    return 0
  fi
  if [ "$no_launch" = "1" ]; then
    [ -z "$app_id" ] || say "The app id $app_id is used by a launch from this command only; Orivon was not started."
    return 0
  fi
  local flavour=()
  [ -z "$app_id" ] || flavour=("--orivon-flavour=$app_id")
  # Detached, so Orivon outlives this shell and the pipe that fed it.
  if command -v setsid >/dev/null 2>&1; then
    setsid "$lib_dir/orivon" ${flavour[@]+"${flavour[@]}"} >/dev/null 2>&1 </dev/null &
  else
    nohup "$lib_dir/orivon" ${flavour[@]+"${flavour[@]}"} >/dev/null 2>&1 </dev/null &
  fi
}

main "$@"
