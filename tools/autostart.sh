#!/usr/bin/env bash
# Bridge の編集モード（tools/tasks.py serve）を自動起動にする / やめる
#   bash tools/autostart.sh install     登録して今すぐ起動
#   bash tools/autostart.sh uninstall   登録を消して停止
#   bash tools/autostart.sh status      状態を表示
#
# 仕組み
#   Mac: launchd の LaunchAgent（tools/autostart_mac.py。ログインしたら起動・落ちたら再起動）
#   WSL:
#   1. WSL 側: systemd のユーザーサービス bridge-serve を登録（WSL が起動したら serve も起動・落ちたら再起動）
#   2. Windows 側: スタートアップに bridge-wsl.vbs を置き、ログオン時に WSL を裏で起動したままにする
#      （WSL は使っていないと自動で止まるため、これが無いとブラウザから繋がらないことがある）
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [ "$(uname -s)" = Darwin ]; then
  exec "${BRIDGE_PYTHON:-python3}" "$ROOT/tools/autostart_mac.py" "$@"
fi
UNIT_DIR="$HOME/.config/systemd/user"
UNIT="$UNIT_DIR/bridge-serve.service"
DISTRO="${WSL_DISTRO_NAME:-Ubuntu}"
STARTUP_WIN="$(cmd.exe /c 'echo %APPDATA%' 2>/dev/null | tr -d '\r')\\Microsoft\\Windows\\Start Menu\\Programs\\Startup"
STARTUP="$(wslpath "$STARTUP_WIN" 2>/dev/null || true)"
VBS="$STARTUP/bridge-wsl.vbs"

case "${1:-status}" in
  install)
    mkdir -p "$UNIT_DIR"
    cat > "$UNIT" <<EOF
[Unit]
Description=Bridge (http://localhost:8765) (http://localhost:8765)

[Service]
WorkingDirectory=${BRIDGE_HOME:-$ROOT}
Environment=BRIDGE_HOME=${BRIDGE_HOME:-$ROOT}
ExecStart=/usr/bin/python3 $ROOT/tools/tasks.py serve 8765
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
EOF
    systemctl --user daemon-reload
    systemctl --user enable --now bridge-serve.service
    # ログインしていなくても（Windows から WSL が起動されただけでも）動かす
    loginctl enable-linger "$USER" 2>/dev/null || sudo loginctl enable-linger "$USER"
    if [ -n "$STARTUP" ] && [ -d "$STARTUP" ]; then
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
    [ -n "$STARTUP" ] && rm -f "$VBS"
    echo "自動起動をやめました（linger は残しています。不要なら: loginctl disable-linger $USER）"
    ;;
  status)
    echo "サービス: $(systemctl --user is-enabled bridge-serve 2>/dev/null || true) / $(systemctl --user is-active bridge-serve 2>/dev/null || true)"
    echo "linger:   $(loginctl show-user "$USER" -p Linger --value 2>/dev/null)"
    echo "Windows:  $([ -f "$VBS" ] && echo "スタートアップ登録あり" || echo "スタートアップ登録なし")"
    code=$(curl -s -o /dev/null -w '%{http_code}' http://localhost:8765/ || true)
    echo "接続:     http://localhost:8765/ → ${code:-接続できない}"
    ;;
  *) sed -n 2,5p "$0"; exit 1 ;;
esac
