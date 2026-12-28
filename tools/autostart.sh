#!/usr/bin/env bash
# Bridge の編集モード（tools/tasks.py serve）を自動起動にする / やめる
#   bash tools/autostart.sh install     登録して今すぐ起動
#   bash tools/autostart.sh uninstall   登録を消して停止
#   bash tools/autostart.sh disable     Stop starting at sign-in, and leave a running server alone
#   bash tools/autostart.sh status      状態を表示
#
# 仕組み
#   Mac: launchd の LaunchAgent（tools/autostart_mac.py。ログインしたら起動・落ちたら再起動）
#   Linux: only the systemd user service of step 1. It starts at sign-in
#   WSL:
#   1. WSL 側: systemd のユーザーサービス bridge-serve を登録（WSL が起動したら serve も起動・落ちたら再起動）
#   2. Windows 側: スタートアップに bridge-wsl.vbs を置き、ログオン時に WSL を裏で起動したままにする
#      （WSL は使っていないと自動で止まるため、これが無いとブラウザから繋がらないことがある）
set -euo pipefail

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
if [ "$(uname -s)" = Darwin ]; then
  exec "${BRIDGE_PYTHON:-python3}" "$APP_DIR/tools/autostart_mac.py" "$@"
fi
UNIT_DIR="$HOME/.config/systemd/user"
UNIT="$UNIT_DIR/bridge-serve.service"
DISTRO="${WSL_DISTRO_NAME:-Ubuntu}"
WSL=""; STARTUP_WIN=""; STARTUP=""
if uname -r | grep -qi microsoft; then
  WSL=1
  STARTUP_WIN="$(cmd.exe /c 'echo %APPDATA%' 2>/dev/null | tr -d '\r' || true)\\Microsoft\\Windows\\Start Menu\\Programs\\Startup"
  STARTUP="$(wslpath "$STARTUP_WIN" 2>/dev/null || true)"
fi
VBS="$STARTUP/bridge-wsl.vbs"

case "${1:-status}" in
  install)
    if ! systemctl --user show-environment >/dev/null 2>&1; then
      echo "systemd のユーザーサービスを使えないため、自動起動を登録できません" >&2; exit 1
    fi
    mkdir -p "$UNIT_DIR"
    cat > "$UNIT" <<EOF
[Unit]
Description=Bridge (http://localhost:8765) (http://localhost:8765)

[Service]
WorkingDirectory=${BRIDGE_HOME:-$APP_DIR}
Environment="BRIDGE_HOME=${BRIDGE_HOME:-$APP_DIR}"
ExecStart="${BRIDGE_PYTHON:-/usr/bin/python3}" "$APP_DIR/tools/tasks.py" serve 8765
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
EOF
    systemctl --user daemon-reload
    systemctl --user enable --now bridge-serve.service
    # ログインしていなくても（Windows から WSL が起動されただけでも）動かす
    # On desktop Linux the service starts at sign-in, so it needs neither this nor administrator rights
    if [ -n "$WSL" ]; then loginctl enable-linger "$USER" 2>/dev/null || sudo loginctl enable-linger "$USER"; fi
    if [ -z "$WSL" ]; then
      echo "ログイン時に起動するように登録しました"
    elif [ -n "$STARTUP" ] && [ -d "$STARTUP" ]; then
      printf 'CreateObject("WScript.Shell").Run "wsl.exe -d %s --exec sleep infinity", 0, False\r\n' "$DISTRO" > "$VBS"
      echo "Windows スタートアップに登録: $STARTUP_WIN\\bridge-wsl.vbs"
    else
      echo "⚠ Windows のスタートアップフォルダが見つからないため、WSL の自動起動は登録していません"
    fi
    sleep 1
    "$0" status
    ;;
  uninstall)
    systemctl --user disable --now bridge-serve.service 2>/dev/null || true
    rm -f "$UNIT"; systemctl --user daemon-reload
    if [ -n "$STARTUP" ]; then rm -f "$VBS"; fi
    if [ -n "$WSL" ]; then echo "自動起動をやめました（linger は残しています。不要なら: loginctl disable-linger $USER）"; else echo "自動起動をやめました"; fi
    ;;
  disable)
    systemctl --user disable bridge-serve.service
    if [ -n "$STARTUP" ]; then rm -f "$VBS"; fi
    ;;
  status)
    echo "サービス: $(systemctl --user is-enabled bridge-serve 2>/dev/null || true) / $(systemctl --user is-active bridge-serve 2>/dev/null || true)"
    [ -z "$WSL" ] || echo "linger:   $(loginctl show-user "$USER" -p Linger --value 2>/dev/null)"
    [ -z "$WSL" ] || echo "Windows:  $([ -f "$VBS" ] && echo "スタートアップ登録あり" || echo "スタートアップ登録なし")"
    code=$(curl -s -o /dev/null -w '%{http_code}' http://localhost:8765/ || true)
    echo "接続:     http://localhost:8765/ → ${code:-接続できない}"
    ;;
  *) sed -n 2,6p "$0"; exit 1 ;;
esac
