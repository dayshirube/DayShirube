# 手で試す: 新しい Mac ユーザーで「ログイン時に自動で起動する」

> 最終更新: 2026-12-06
> 対象: 「はじめに」の完了画面 →「あとから設定」→「自動で開く」のボタン（`POST /api/start` の `kind: autostart` → `tools/autostart.sh install` → `tools/autostart_mac.py`）

結論: 新しい Mac ユーザーで公証済みの DMG からアプリを入れ、ボタンで登録したあと、**ログインし直すだけで画面（http://localhost:8765/）が開ける**ことを確かめる。所要 20〜30 分。

## なぜ新しいユーザーで試すか

| 理由 | 説明 |
|---|---|
| 登録は1ユーザーに1つ | LaunchAgent の名前は `com.dayshirube.serve` で固定。普段のユーザーで押すと、今の自動起動を上書きする |
| 初めての人と同じ条件 | Python・Homebrew・`~/.config/bridge` が無く、アプリに同梱した Python だけで動くかを見られる |
| macOS の表示 | 「バックグラウンド項目が追加されました」の通知と、ログイン項目での名前は初回しか出ない |

## 準備

1. 「システム設定」→「ユーザとグループ」→「ユーザを追加」で、**標準ユーザー**を作る（例: `dstest`）。
2. 試す DMG の版と SHA-256 を控える（BRIDGE-23 と同じ DMG を使う）。
   ```bash
   shasum -a 256 ~/Downloads/DayShirube-<版>.dmg
   ```
3. 新しいユーザーでログインする。DMG は**そのユーザーの Safari でダウンロード**する（隔離の印が付いた、配布と同じ状態にする）。

## 手順と確かめること

| # | 操作 | 期待すること | 結果 |
|---|---|---|---|
| 1 | DMG を開き、DayShirube を「アプリケーション」へドラッグして開く | 警告なしで起動し、ブラウザで「はじめに」が開く | |
| 2 | 「はじめに」の設定を終え、「あとから設定」を開く | 「自動で開く」が未済で、「ログイン時に自動で起動する」ボタンがある | |
| 3 | ボタンを押す | 「登録しています…」→「ログイン時に自動で起動するようにしました」。行に済みの印と「ログイン時に自動で起動」 | |
| 4 | macOS の通知を見る | 「バックグラウンド項目が追加されました」が出る。**表示名を記録**（DayShirube か、python か、開発者名か） | |
| 5 | ターミナルで登録の中身を見る（下の「確認コマンド」1） | 1つ目が `/Applications/DayShirube.app/Contents/Resources/python-…/bin/python3…`、2つ目が `~/Library/Application Support/DayShirube/bridge/tools/first_run.py`、`BRIDGE_HOME` が `~/DayShirube` | |
| 6 | 状態とログを見る（確認コマンド 2・3） | 直後は「動いています」で終わる（`last exit code = 0`）。ログにエラーが無い | |
| 7 | ログアウト → ログインし直す（**アプリは開かない**） | 1分以内に http://localhost:8765/ が開ける（確認コマンド 4 が `200`） | |
| 8 | 状態を見る（確認コマンド 2） | `state = running` | |
| 9 | 「システム設定」→「一般」→「ログイン項目と機能拡張」 | 「バックグラウンドでの実行を許可」に出る。**表示名を記録**。オフにすると、次のログインで起動しない（任意） | |
| 10 | 「はじめに」の「あとから設定」を開き直す | 「自動で開く」が済みのまま、ボタンは出ない | |

### 確認コマンド

```bash
plutil -p ~/Library/LaunchAgents/com.dayshirube.serve.plist
```
```bash
launchctl print gui/$(id -u)/com.dayshirube.serve | grep -E "state|last exit"
```
```bash
tail -n 30 ~/DayShirube/.bridge/autostart.log
```
```bash
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:8765/
```

## 起きそうな問題（見つけたら記録する）

| 条件 | 起きること | 見方 |
|---|---|---|
| アプリを「アプリケーション」へ移さず、DMG やダウンロードから直接開いた | 対策済み: ボタンを出さず「「アプリケーション」フォルダへ移して開き直すと、使えるようになります」と出る | 手順 1 の前に、DMG から直接開いて「自動で開く」の行を見る。移して開き直すとボタンが出る |
| あとでアプリを捨てた・別の場所へ移した | 登録が壊れたまま残り、ログのたびに起動に失敗する | `autostart.log` と `last exit code` |
| 通知やログイン項目の名前が「python3」など | 利用者が何のことか分からず、オフにしてしまう | 手順 4・9 の表示名 |

## 片付け

```bash
launchctl bootout gui/$(id -u)/com.dayshirube.serve
```
```bash
rm ~/Library/LaunchAgents/com.dayshirube.serve.plist
```

そのあと、普段のユーザーで「ユーザとグループ」から試験用のユーザーを削除する（ホームフォルダも削除）。

## 結果の残し方

上の表の「結果」を埋め、BRIDGE-23 の作業ログに、DMG の版・SHA-256・macOS の版・問題があればその内容を1行で残す。
