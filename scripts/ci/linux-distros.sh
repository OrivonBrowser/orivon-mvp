#!/usr/bin/env bash
# Inside a bare distribution's container, as root: installs the Linux package built by linux-distros.yml the way that
# distribution can, fails when the program links a library nothing brought in, and opens a .eth site in it as an
# ordinary user with a GNOME session's environment, which reads the proxy settings with what the package installed.
#   linux-distros.sh <folder holding the .deb and the .AppImage> <folder of a Node.js> <repository checkout>
set -euo pipefail
packages=$1 node=$2 repo=$3
. /etc/os-release

lacking () { ldd "$1" | awk '/=> not found/ { print $1 }' | sort -u; }

case " $ID ${ID_LIKE:-} " in
  *debian*|*ubuntu*)
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -q
    # The deb alone, first: what it depends on is all it gets.
    apt-get install -y -q "$packages"/*.deb
    exe=/opt/Orivon/orivon
    missing=$(lacking "$exe")
    command -v gsettings >/dev/null || missing="$missing gsettings"
    apt-get install -y -q xvfb xauth ;;
  # No package of these distributions' own: the AppImage, unpacked as the one-line install unpacks it, on the libraries
  # its message names (scripts/release/install-linux.sh).
  *fedora*)
    dnf install -y -q gtk3 nss alsa-lib mesa-libgbm xorg-x11-server-Xvfb xorg-x11-xauth
    exe= ;;
  *arch*)
    pacman -Syu --noconfirm --noprogressbar gtk3 nss alsa-lib mesa xorg-server-xvfb xorg-xauth
    exe= ;;
  *) echo "no steps for $PRETTY_NAME" >&2; exit 2 ;;
esac

useradd -m runner
if [ -z "$exe" ]; then
  cp "$packages"/*.AppImage /home/runner/orivon.AppImage
  chmod 755 /home/runner/orivon.AppImage
  su runner -c 'cd ~ && ./orivon.AppImage --appimage-extract >/dev/null'
  exe=/home/runner/squashfs-root/AppRun
  missing=$(lacking /home/runner/squashfs-root/orivon)
fi
if [ -n "${missing// /}" ]; then
  echo "$PRETTY_NAME lacks after the install: $missing" >&2
  exit 1
fi

cd "$repo"
su runner -c "XDG_CURRENT_DESKTOP=GNOME XDG_SESSION_TYPE=x11 xvfb-run -a '$node/bin/node' scripts/ci/eth-canary-packaged.mjs '$exe'"
