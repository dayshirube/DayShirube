[← コマンドとバックアップ](../commands.md)

## インストールと初回セットアップ

[公式ダウンロードページ](https://dayshirube.com/ja/download.html)から、お使いの OS 向けのアプリを入手します。配布ファイルは [GitHub Releases](https://github.com/dayshirube/DayShirube/releases) にもあります。

### Mac アプリで始める

1. 署名・公証済みの `DayShirube-<版>.dmg` を開きます。Apple シリコン・Intel に対応し、Python は同梱されています。
2. DayShirube を「アプリケーション」フォルダへドラッグします。
3. 「アプリケーション」から DayShirube を開きます。新規利用では「はじめに」が開きます。次回もここから起動できます。

### ダブルクリックで始める・開く（Mac）

本体の直下の `DayShirube.command` を Finder でダブルクリックします（中身は `tools/first_run.py`）。AI もターミナルの操作も要りません。

1. PyYAML が無ければ `~/.config/bridge/python` に入れる
2. ワークスペースが無ければ `~/DayShirube` に作る（`tools/setup.py --mac-launcher` と同じ）
3. serve を起動し、ブラウザで「はじめに」を開く。窓を閉じると serve も止まる

- 今回だけ別の場所を開くには、`python3 tools/first_run.py --workspace <パス>` を使います。`BRIDGE_HOME` で指定する場合も今回の起動にだけ適用されます。
- 次回から開く場所を変えるには、使いたい本体から `python3 tools/setup.py <既存のワークスペース> --link` を実行します。新しく作って既定にする場合は `--link` を外します。
- Python 3.10 以上が要ります。Mac に最初から入る Python は 3.9 なので、無ければ python.org のページを開いて案内します。
- 署名したアプリ（`DayShirube.app`。Python 同梱で、Python が無い Mac でも開ける）で配るときは `docs/release.md` の「Mac のアプリ」。
- ダウンロードした ZIP から展開した `DayShirube.command` は、署名が無いため初回は macOS に止められます（`spctl` の判定は rejected）。止められたら「システム設定」→「プライバシーとセキュリティ」の下にある「このまま開く」を押し、もう一度ダブルクリックします（macOS 15 以降は右クリック →「開く」では通りません）。一度許せば次からは出ません。

### Windows 単体で始める

1. Windows 11 x64 用の試験版 `DayShirube-Setup.exe` をダウンロードします。未署名のため、SmartScreen の警告が出たり、セキュリティ設定で実行が止まったりすることがあります。配布ページで SHA-256 を確認できます。
2. ダウンロードした EXE を実行し、使う言語を選んでインストールします。必要に応じてデスクトップショートカットを作れます。
3. 完了画面で「DayShirube を開く」にチェックを入れたまま完了します。新規利用では専用ウィンドウの「はじめに」が開きます。次回はスタートメニューから開けます。

ウィンドウを閉じても、PC の負荷監視やスマホ連携は有効な設定のまま動き続けます。画面を戻すには、タスクバーの通知領域で DayShirube アイコンをダブルクリックするか、スタートメニューから開きます。「終了」は通知領域のアイコンを右クリックするか、画面上部の「DayShirube」メニューから選べます。アプリが起動したサーバーも終了します。サーバーのログはワークスペースの `.bridge/serve.log` にあります。

ZIP で試す場合はエクスプローラーで「すべて展開」し、`bridge` フォルダの `DayShirube.exe` をダブルクリックします。

対応環境は Windows 11 x64 です。Python と PyYAML は ZIP に同梱しています。専用ウィンドウには [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) を使います。タスク、時間割、メモ帳、資料庫などは AI をつながずに使えます。Git for Windows を入れるとローカル Git バックアップも使えます。チャットの［ターミナル］で PowerShell を開けます。［PC］の［負荷の推移］では CPU と物理メモリを監視できます。WSL に入れた AI を使う場合は下の WSL 版の手順を使います。

既存のワークスペースを指定するには `DayShirube.exe --workspace "フォルダのパス"` を実行します。ポート 8765 が WSL 版などで使用中なら、専用ウィンドウは別の空きポートを使います。既定のブラウザで使う場合は `DayShirube.cmd` を開きます。`.cmd` でサーバーも起動した場合は、起動時の黒い窓を閉じるとサーバーが止まります。

写真変換には Windows 版 ImageMagick、DayShirube AI の PDF 文字読み取りには `pdftotext.exe` が必要です。使う部品を PATH に追加してから開き直します。

新しい版があると画面の上のカードで知らせます。［ダウンロードページを開く］から `DayShirube-Setup.exe` を入手して開きます。上の「DayShirube → 更新を確認」からも見られます。アンインストールは Windows の「設定 → アプリ → インストールされているアプリ」から行います。タスクや議事録を保存したワークスペースは残ります。新規インストールのワークスペースは `%LOCALAPPDATA%\DayShirube\Workspace` にあり、設定済みのワークスペースや旧 ZIP のデータがあれば既存の場所を使います。

### Windows で始める（WSL）

**専用ウィンドウの試験版**は Windows 11 x64、WSL 2、Ubuntu 24.04 と WSLg で使えます。[GitHub の試験版](https://github.com/dayshirube/DayShirube/releases/tag/v1.12.0-wsl.1) の `DayShirube-WSL-Setup.zip` をすべて展開し、`Install-WSL.cmd` を開きます。対象の Ubuntu を選び、案内に従って必要な部品を入れます。詳しい手順と取り外し方は [同梱の README](../../tools/wsl_desktop/README.txt) にあります。

- デスクトップの「DayShirube (WSL)」で開きます。タスクや AI の設定は Ubuntu 側のものです。Windows 単体版とは別に使えます。
- 既存の WSL 版があるときは、その作業フォルダとリンク先の本体を使います。新規の場合は初回起動時に `~/DayShirube` を作ります。
- 窓を閉じても WSL のサーバーは動き続けます。ブラウザの「Bridge」と共用できます。

**ブラウザで使う場合**

Ubuntu 24.04 の WSL を起動し、本体を WSL のホーム内に置きます。本体のフォルダで実行します。

```bash
sudo apt update
sudo apt install git python3 python3-yaml curl imagemagick libheif-plugin-libde265 poppler-utils
python3 tools/setup.py ~/DayShirube --desktop-shortcut
```

Windows のデスクトップの「Bridge」を開き、画面の「はじめに」で設定します。既存のワークスペースがある場合は、その場所を指定して `--link --desktop-shortcut` でつなげます。

ImageMagick と HEIC のデコーダーは、旅のアルバムに iPhone の写真を取り込むときや、旅先の候補・DayShirube AI が大きな画像を縮めるときに使います。Poppler の `pdftotext` は DayShirube AI が PDF 内の文字を読むときに使います。既に使っている WSL では必要な部品だけ追加できます。Git で入れた本体は、本体のフォルダで `git pull --ff-only` で更新します。

### 「はじめに」で設定する

1. AI を使う場合は画面の案内に沿って接続します。ローカルで始める場合は接続を後回しにできます。アカウント登録も不要です。
2. 勤務時間や曜日、仕事の大枠を設定します。
3. 完了後は画面からタスクや予定を使えます。メンバーや作業フォルダなどは「あとから設定」から追加できます。
