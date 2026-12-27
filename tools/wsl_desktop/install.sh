#!/bin/bash
set -euo pipefail
cd -- "$(dirname -- "$0")"
. /etc/os-release
if [[ ${ID:-} != ubuntu || ${VERSION_ID:-} != 24.04 || $(uname -m) != x86_64 ||
      -z ${WSL_DISTRO_NAME:-} || ! -S /tmp/.X11-unix/X0 || -z ${DISPLAY:-} || $EUID == 0 ]]; then
    echo 'Open Ubuntu 24.04 x64 as a regular user under WSL 2 with WSLg. See README.txt.' >&2
    exit 1
fi
command -v powershell.exe >/dev/null || { echo 'Enable Windows interop and its PATH in WSL first.' >&2; exit 1; }
# Ubuntu manages the shared libraries. Never run the installer or pip as root.
packages=(git python3 python3-venv python3-yaml ca-certificates dbus-daemon fonts-noto-cjk
    libegl1 libgl1 libgl1-mesa-dri libopengl0 libgbm1 libnss3 libasound2t64 libx11-xcb1
    libxkbcommon-x11-0 libxkbfile1 libxcb-cursor0 libxcb-icccm4 libxcb-keysyms1 libxcb-shape0
    libxcb-xfixes0 libxcb-randr0 libxcb-dri3-0 libxcb-sync1 libxcomposite1 libxdamage1
    libxrandr2 libxtst6 libfontconfig1 libglib2.0-0t64 libdbus-1-3 libgssapi-krb5-2)
missing=()
for pkg in "${packages[@]}"; do
    if [[ $(dpkg-query -W -f='${db:Status-Status}' "$pkg" 2>/dev/null || true) != installed ]]; then
        missing+=("$pkg")
    fi
done
if (( ${#missing[@]} )); then
    echo 'Ubuntu will ask for your Linux password and confirmation to install missing packages.'
    sudo apt-get update
    sudo apt-get install --no-install-recommends "${missing[@]}"
fi
exec /usr/bin/python3 -I ./install.py
