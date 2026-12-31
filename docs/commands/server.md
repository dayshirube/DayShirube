[← コマンドとバックアップ](../commands.md)

## 編集モードのサーバー

理由: ブラウザはファイルに書き込めないため、小さなローカルサーバー（`serve`）を経由して、画面から `data/` を書き換えます。

PC の初期データは同じオリジンの JavaScript モジュールとして読み込みます。画面を読み直す `GET /api/data` には PC・スマホともに `X-Focus: 1` が必要です。表示専用のオフライン画面はワークスペースの `.bridge/index.html` から開けます。

### 自動起動にする（Windows）

Windows のインストーラーで導入したアプリでは、「はじめに」の完了画面 →［あとから設定］→［ログイン時に自動で起動する］で登録します。次の Windows ログインから、登録したワークスペースを使って DayShirube が最小化状態で起動します。［自動起動を解除する］を押すと、現在の Windows ユーザーのスタートアップからショートカットを削除します。Windows のスタートアップ設定でも管理できます。[Microsoft のスタートアップ設定](https://support.microsoft.com/en-us/windows/experience/startup-boot/configure-startup-applications-in-windows)

WSL と Mac では、ワークスペースで次のコマンドを実行するか、`BRIDGE_HOME=<ワークスペース>` を付けます。

```bash
bash tools/autostart.sh install     # 自動起動に登録して今すぐ起動
bash tools/autostart.sh status      # 状態の確認
bash tools/autostart.sh uninstall   # 自動起動をやめる
bash tools/autostart.sh disable     # 次のログインからの起動だけをやめる（Linux・WSL。動いているサーバーは止めない）
```

画面の「はじめに」の完了画面 →「あとから設定」→「ログイン時に自動で起動する」でも同じ登録ができます（Mac・WSL）。

| 登録されるもの | 役割 |
|---|---|
| systemd のユーザーサービス `bridge-serve` | WSL が起動したら serve も起動。落ちたら再起動 |
| linger（`loginctl enable-linger`） | ターミナルを開いていなくても動かす |
| Windows のスタートアップ `bridge-wsl.vbs` | Windows ログオン時に WSL を裏で起動したままにする（WSL は使わないと自動で止まるため） |
| Mac: launchd の `~/Library/LaunchAgents/com.dayshirube.serve.plist` | ログインしたら serve を裏で起動。落ちたら 30 秒あけて起動し直す。同じワークスペースの serve が既に動いていれば何もしない。登録したときの Python と PATH を使い、ログは `<ワークスペース>/.bridge/autostart.log`（`tools/autostart_mac.py`。管理者の権限は不要） |

- Mac のアプリから開くと、現在の GUI ログイン用の LaunchAgent が serve を起動します。ログアウトで終了し、再ログイン後はアプリを開くと新しいセッションで起動します。ログイン時の自動起動を登録済みなら、ログイン時に起動します。
- Mac で画面の［サーバーを再起動］を押すと、進行中の処理がないことを確認し、LaunchAgent から別のプロセスを起動します。画面は新しいサーバーの応答を確認してから再読み込みします。

- 本体の Python（`tools/*.py`・`tools/parts/*.py`）を変えると、serve が数秒後に自分で起動し直します（`tools/autoreload.py`）。
  - チャットの返事やログインが終わるまでは、画面の上に更新待ちのお知らせが出ます。この機能が入る前のサーバーにつながっている場合も、お知らせが出ます。
  - 「今すぐ切り替える」を選び、確認すると、先に新しいコードの読み込みを試します。成功したら進行中の処理を止めて切り替えます。読み込めない場合は画面にお知らせが出て、詳しいエラーが serve のログの `[自動再起動]` に残ります。
  - 切り替わったら、画面の上の「再読み込み」を押します。このお知らせと操作は、この PC で開いた画面とスマホの画面に表示されます（`server-update.js`・`app/js/mobile/update.js`、`/api/health` の `reload`、`POST /api/reload-now`。資料が古いサーバーで開けないときは、資料の画面の「サーバーを再起動」が `POST /api/restart` で起動し直す。外からの入口もこの2つを通す）。
  - 切るときは環境変数 `BRIDGE_AUTORELOAD=0`。

### 手で起動する

```bash
python3 tools/tasks.py serve   # 止めるときは Ctrl+C。ターミナルを閉じると止まる
```

### デスクトップから開く

- Windows のショートカットは WSL を直接起動し、本体とワークスペースが両方一致したときにブラウザを開く。既存のショートカットを切り替える場合は、元の参照先を控えてから新版で作り直す。

Windows のショートカットから開くブラウザは、WSL の `~/.config/bridge/browser` に `chrome`・`edge`・`default` のいずれかを書いて選べる。未設定は Windows の既定ブラウザ。設定はPC側に置き、本体や配布ZIPには含めない。

自動起動とは別に選べます。

```bash
python3 tools/setup.py ~/projects/personal --link --desktop-shortcut          # 作る
python3 tools/setup.py ~/projects/personal --link --remove-desktop-shortcut   # 消す
```

- Windows のデスクトップ（OneDrive に移したものも）に「Bridge」ができます。
- ダブルクリックすると、WSL で serve を起動し（止まっていれば）、**このワークスペースの Bridge が応答してから**既定のブラウザで開きます。
- 別のワークスペースの Bridge が同じポートで動いていれば知らせます。
- 中身は `%LOCALAPPDATA%\Bridge\OpenBridge.vbs`（UTF-16 で書くので、日本語・空白を含むパスでも動く）→ `tools/start.sh` です。
- 以前の `tools/open-bridge.vbs`（デスクトップに手でコピーするもの）も使えますが、新しく置くときはこちらにします。

### Linux のアプリの一覧から開く

WSL 以外の Linux では、同じ `--desktop-shortcut` でアプリの一覧（メニュー）に DayShirube を加えます。開くと、止まっていればサーバーを裏で起動し、既定のブラウザで開きます。`--remove-desktop-shortcut` で消せます。

```bash
python3 tools/setup.py ~/DayShirube --link --desktop-shortcut
```

ログイン時の自動起動は `bash tools/autostart.sh install` です。systemd のユーザーサービスを使います。

### 開く

Windows のブラウザで `http://localhost:8765/` を開きます（ブックマーク推奨）。サーバーは自分の PC 内（127.0.0.1）からだけ接続できます。
