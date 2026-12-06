#!/usr/bin/env bash
# Windows のデスクトップの「Bridge」から呼ばれる（tools/setup.py --desktop-shortcut が作る OpenBridge.vbs → wsl.exe → ここ）。
#   bash tools/start.sh <ワークスペース> [ポート]
# 1. 編集モード（serve）が止まっていれば起動する（自動起動 bridge-serve があればそれを、無ければその場で）
# 2. WSL は使っていないと止まるので、sleep を1つだけ残して起こしたままにする
# 応答の確認とブラウザを開くのは Windows 側（OpenBridge.vbs）がする。
set -u
WS="${1:?ワークスペースのパスを渡してください}"
PORT="${2:-8765}"
CORE="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="$HOME/.local/bin:$PATH"   # Bridge が入れた Codex の単体版を先に見つける
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"

up() { curl -s -o /dev/null -m 2 "http://127.0.0.1:${PORT}/" ; }

# 自動起動のサービス（tools/autostart.sh）が、同じ本体・ワークスペース・ポートを使うか
svc_ws="$(systemctl --user show bridge-serve -p Environment --value 2>/dev/null | tr ' ' '\n' | sed -n 's/^BRIDGE_HOME=//p')"
svc_command="$(systemctl --user show bridge-serve -p ExecStart --value 2>/dev/null)"
same_svc=""
if [[ "$PORT" == 8765 && "$svc_command" == *" $CORE/tools/tasks.py serve 8765 ;"* ]] \
  && [ -n "$svc_ws" ] && [ "$(realpath -m "$svc_ws")" = "$(realpath -m "$WS")" ]; then
  same_svc=1
fi

if ! up; then
  if [ -n "$same_svc" ]; then
    systemctl --user start bridge-serve
  else
    mkdir -p "$WS/.bridge"
    BRIDGE_HOME="$WS" nohup python3 "$CORE/tools/tasks.py" serve "$PORT" >"$WS/.bridge/serve.log" 2>&1 &
  fi
fi

pgrep -fx 'sleep infinity' >/dev/null || exec sleep infinity
