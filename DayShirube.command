#!/bin/bash
# DayShirube を始める・開く（Mac）。Finder でダブルクリックする。初回はデータのフォルダ（~/DayShirube）を作り、画面の「はじめに」を開く。
# 中身は tools/first_run.py。この窓を閉じると DayShirube も止まる。
cd -- "$(dirname -- "$0")" || exit 1
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! python3 -c "import sys; sys.exit(sys.version_info < (3, 10))" >/dev/null 2>&1; then
    echo "Python 3.10 以上がありません（Mac に最初から入っている Python は 3.9 で足りません）。"
    echo "開いたページから macOS 用の Python を入れてから、もう一度ダブルクリックしてください。"
    /usr/bin/open "https://www.python.org/downloads/macos/"
    read -r -p "Enter で閉じます" _
    exit 1
fi
python3 tools/first_run.py "$@" || read -r -p "うまく開けませんでした。上のメッセージを見てください（Enter で閉じます）" _
