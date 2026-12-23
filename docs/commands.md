# コマンドとバックアップ

> 最終更新: 2026-12-24
> 変更履歴: 2026-12-24 Windows アプリを閉じた後の動作と終了方法を追記
> 変更履歴: 2026-12-22 Windows 単体版のチャット内 PowerShell と負荷監視を追記
> 変更履歴: 2026-12-22 Windows 単体版でログイン時の自動起動を登録・解除できる手順を追記
> 変更履歴: 2026-12-22 チャット計測の質問に離席条件と回答・閉じるまでの再表示を追加
> 変更履歴: 2026-12-22 学習ノートの Git 記録を操作ごとの変更ファイルに限定
> 変更履歴: 2026-12-22 `attention` がオンの間、仕事の種類と AI の選び方も記録
> 変更履歴: 2026-12-22 本人がチャットに使った時間を測る `attention` を追加
> 変更履歴: 2026-12-22 同梱パックのAIレビューで過去の回答を再利用し、次の確認項目を自動で取り出す方法を追加
> 変更履歴: 2026-12-22 同梱パックの公開前に AI の確認対象を取得し、根拠を保存する方法を追加
> 変更履歴: 2026-12-22 同梱パックの検査結果からチャット用の公開判断カードを作る方法を追加
> 変更履歴: 2026-12-22 同梱パックの検査で旧配布物をローカルタグと照合する条件を追記
> 変更履歴: 2026-12-21 全同梱パックの一括検査を追加
> 変更履歴: 2026-12-21 旧帳簿の移行で締め済み月を確認する方法を追記
> 変更履歴: 2026-12-21 会計帳簿の模擬更新・復元と組み立て後の照合を追加
> 変更履歴: 2026-12-21 本体に同梱する会計帳簿の公開前比較を追加
> 変更履歴: 2026-12-20 空いたらやる（spare）を追記
> 変更履歴: 2026-12-18 クラウド運用室の読み取りコマンドを追記
> 変更履歴: 2026-12-17 スライドの書き出しと縮小画像の作成を追記
> 変更履歴: 2026-12-17 決定の台帳（decision・worklog --decision）を追記
> 変更履歴: 2026-12-14 番号なしのスマホ登録（PC で許可）を追記
> 変更履歴: 2026-12-12 議事録の本文を1回で保存する方法を追記
> 変更履歴: 2026-12-11 Mac で今回だけ開くワークスペースと既定の切り替えを明記
> 変更履歴: 2026-12-10 plan draft（計画の自動下書き）・overdue（期限超過の振り分け）を追記
> 変更履歴: 2026-12-09 スマホアプリの目印（User-Agent）と「接続先を変える」を追記
> 変更履歴: 2026-12-09 dev-backlog（本体の未コミットの変更を会話ごとにコミット）を追記
> 変更履歴: 2026-12-09 skill new（チャットで頼まれたスキルを下書きから登録）を追記
> 変更履歴: 2026-12-09 pack export と、pack add でパックのファイル（ZIP）を取り込む方法を追記
> 変更履歴: 2026-12-07 公開中の Mac 版・Windows 試験版の導入と初回セットアップを追記
> 変更履歴: 2026-12-06 Windows・WSL・Linux のテスト通知の送り元を追記
> 変更履歴: 2026-12-06 Windows インストーラー・終了・アンインストールの手順を追加
> 変更履歴: 2026-12-06 Windows 単体版を専用ウィンドウで開く手順を追加
> 変更履歴: 2026-12-06 macOS のバックグラウンド起動と手動再起動を GUI セッションの LaunchAgent に変更
> 変更履歴: 2026-12-06 「はじめに」から自動起動を登録できることを追記
> 変更履歴: 2026-12-06 登録していない場所の作業メモ（place-log）を追加
> 変更履歴: 2026-12-06 PC 間のパスの読み替えを Windows のパスにも広げ、check のリンク確認でも使うようにした
> 変更履歴: 2026-12-06 Python 同梱の Windows 単体版の起動手順を追加
> 変更履歴: 2026-12-06 Mac の自動起動（launchd）を追加
> 変更履歴: 2026-12-06 Windows の初回起動と、写真・PDF を扱う部品の準備を追記
> 変更履歴: 2026-12-06 Mac のテスト通知の送り元を追記
> 変更履歴: 2026-12-06 資料の金額差を計算する doc difference を追加
> 変更履歴: 2026-12-05 全タブ共通のチャット終了時のバックアップを追記
> 変更履歴: 2026-12-05 派生の公開範囲を決める pack sharing と、pack check の版の履歴の助言を追加
> 変更履歴: 2026-12-05 画面のチャットでは終了時の自動バックアップを使うよう編集後の手順を統一
> 変更履歴: 2026-12-05 pack fork で公式パックの値の派生も作れるようにした
> 変更履歴: 2026-12-05 pack add の配布元指定と、着せ替えの派生の配布を追記
> 変更履歴: 2026-12-05 pack rebase で競合した場合の画面での解消手順を追記
> 変更履歴: 2026-12-05 自分用コード派生を作る pack fork --mode code と、更新を取り込む pack rebase を追加
> 変更履歴: 2026-12-05 着せ替えの派生を作る pack fork と、切り離す pack detach を追加
> 変更履歴: 2026-12-05 pack check の px の文字の大きさの助言を追記
> 変更履歴: 2026-12-05 スマホから大枠とタイトルでタスクを追加できると追記
> 変更履歴: 2026-12-05 メモにコメントを残す memo-comment を追加
> 変更履歴: 2026-12-05 テスト通知は Mac で選んだ音を使うと追記
> 変更履歴: 2026-12-04 macOS の通知と通知音を確かめる方法を追記
> 変更履歴: 2026-12-04 招待試用の同意への進み方を追加
> 変更履歴: 2026-12-03 スマホで Codex の承認カードに答える手順を追記
> 変更履歴: 2026-12-03 アカウントの接続先を変更する操作を明記
> 変更履歴: 2026-12-03 アカウントの新規登録・追加登録を「ボタン → メールのコード → 確認1回」に変更
> 変更履歴: 2026-12-03 Azure Relay でつなぐ方法（relay-setup・serve --relay）を削除
> 変更履歴: 2026-12-03 スキルを取り込む画面の案内を更新
> 変更履歴: 2026-12-03 作業ログの保存・画面更新・フォルダ同期・Git バックアップの結果表示を追記
> 変更履歴: 2026-12-03 スマホ入口での本文の受信制限を追記
> 変更履歴: 2026-12-03 外部チャットの承認範囲を追記
> 変更履歴: 2026-12-03 チケット管理のコマンドを追加
> 変更履歴: [CHANGELOG.md](../CHANGELOG.md)

## 要約

| 項目 | 内容 |
|---|---|
| 何か | 画面のサーバーの起動、手で使う `tasks.py` のコマンド、Git のバックアップの説明 |
| 対象 | Bridge を使う人 |
| 結論 | **普段は Claude と画面が裏で動かすので、手で打つことはほぼありません。** 最初に一度、サーバーの自動起動を登録します |

- コマンドは、どれも**ワークスペースで**実行します（例: `cd ~/projects/personal`）。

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

### 開く

Windows のブラウザで `http://localhost:8765/` を開きます（ブックマーク推奨）。サーバーは自分の PC 内（127.0.0.1）からだけ接続できます。

## tasks.py のコマンド

`python3 tools/tasks.py disk` は、「PC → ディスク」の前回の測定（大きい場所・また作れるもの・残しておく場所）を出します。`disk scan` で測り直し、`disk check <パス>…` で消す前の点検（実際に戻る容量・Git の未保存の変更とここにしか無いコミット・鍵やデータベースの名前・試験の記録）、`disk keep <パス> --note <理由>`・`disk unkeep <パス>` で残しておく場所を決めます。どれもファイルを消しません。

`python3 tools/tasks.py chat-activity` は、DayShirube が同じワークスペースで起動した AI の現在と直近の稼働を JSON で返します。`--at 2026-12-02T19:41:05+09:00` を付けると、指定時刻に稼働が記録された会話を照会できます。時差を省くと PC の現地時刻で解釈します。サーバーが止まったなどで更新が途絶えたときは `status: stale` になります。

`python3 tools/tasks.py attention` は、本人がチャットに使った秒数と、離席後に呼び戻された回数の計測です。AI の選び方を考えるための記録で、選び方は変えません。DayShirube Dev の見本データでは初めからオン、ほかのワークスペースではオフです。

| 操作 | コマンド |
|---|---|
| 始める・止める（始めたら画面を読み込み直す） | `attention on`・`attention off` |
| 全体と AI ごとの集計 | `attention` |
| 直近の送信を1回ずつ見る（ストップウォッチとの照合用） | `attention recent 10` |
| 記録をすべて消す | `attention clear --yes` |

- 会話を前に出し、最後の操作から60秒たつまでを数えます。操作は入力・スクロール・クリックです。AI の画面操作は数えません。
- 2分以上離れたあと、終わった返事や承認のために戻って操作したら割り込み1回です。別の会話や短い離席から移った分は別に数えます。
- 「AI の実行1回」を1行にします。スマホの操作と音声会話は測りません。
- 送信の役割（新しい依頼・続き・答え・直し・取りやめ・中断のあと。いま作ったものへのやわらかい要望も「直し」）、仕事の種類（作る・調べる・考える・事務）、AI の選び方も残します（`tools/turn_work.py`）。返事の選択肢を押したら「続き」とし、ほかは送信のあとに裏で Decisions API が判定します。送るのは送信の先頭800字と直前の返事の末尾300字と、作業が途中で切れたかどうかで、秘密の値は除きます。個人の OpenAI API キーがあり、`skill_pick` がオンのときだけ送ります。AI の選び方は変えません。
- どれかのチャットを使っていた時間帯も残します。1分以内の途切れはつなぎます。AI に手を取られなかった、まとまった時間を調べるためです。
- 前の返事が終わってから次の送信までの時間から、どれかのチャットを使っていた時間を引きます。残りが60秒以上で、前の返事を読んだ記録がある場合、対象のおよそ3回に1回、次の送信から600秒以内にPCのチャットで確認・手直しの時間を聞きます。一度出た質問は、回答するか×で閉じるか、その会話で次の送信をするまで表示します。
- 保存する項目と期限は `docs/data.md` の `.bridge/attention.sqlite3`、判定は `tools/attention.py`、画面側は `app/js/features/chat-attention.js` です。

`python3 tools/tasks.py dev-backlog` は、DayShirube 本体に溜まった未コミットの変更を、最後に直した会話（Claude Code の記録と Codex の編集記録）ごとにまとめて表示します。`--commit` で会話ごとに1つずつコミットします（ファイル単位。push はしない）。稼働中の会話が直したファイルと、10分以内に書き換わったファイルは作業中として残します。会話の記録が無い変更（シェルで書き換えたものなど）は `--include-unknown` を付けたときだけまとめてコミットします。`--only <会話ID>` で会話を絞れます（`tools/dev_backlog.py`）。

### ワードローブ

標準パックを入れたワークスペースで `python3 tools/tasks.py wardrobe list` を実行すると、服の購入記録と保存したコーデを読めます。`wardrobe apply` は標準入力に操作と読み込んだ版を受け取り、該当する記録を更新します。[入力項目](../packs/wardrobe/skills/wardrobe/SKILL.md)

### 旅のしおり

`python3 tools/tasks.py pack on travel-split` で割り勘だけを追加し、`python3 tools/tasks.py pack on travel-planner` で旅のしおり全体を追加できます。単独で追加した割り勘は `pack off travel-planner` の後も有効です。

標準パックを入れたワークスペースで `python3 tools/tasks.py travel-plan list`（一覧）、`load <旅行ID>`（計画と版）、`rates <通貨コード>`（対円レートの履歴）が使えます。`save` は標準入力で旅の全体 `trip` と読み込み時の版 `expected` を受け取ります。新規は `expected: 0` です。旅先の候補は `ideas`（一覧）・`idea-save`（標準入力の `idea`・`expected` と、写真のファイル `photoFile` と出典）・`idea-delete <ID> <版>` です。[入力項目](../packs/travel-planner/skills/travel-plan/SKILL.md)

### 確認する

```bash
python3 tools/tasks.py summary              # 今日のサマリ（期限・空き時間・放置気味）
python3 tools/tasks.py summary 2026-11-13   # 指定日のサマリ
python3 tools/tasks.py children PROJ-1     # 直下の子の状態別件数と残り（期限・優先度順、取り下げ除外、JSON）
python3 tools/tasks.py check                # データの書式チェック
python3 tools/tasks.py notify test          # OS のテスト通知を1件送る。Windows・WSL・Linux デスクトップ・Mac アプリ版では DayShirube 名義で届く
python3 tools/tasks.py capacity             # 負荷（期限までの見積合計と空き時間）
python3 tools/tasks.py report               # 次の会議で報告すること（文面）
python3 tools/tasks.py retro                # 今週のふりかえり（時間の使い方・見積と実績・計画と実績・週報の下書き）
python3 tools/tasks.py memos                # 未整理のメモ（--all で全部）
python3 tools/tasks.py next-id <大枠id>      # 次のタスクIDを表示
python3 tools/tasks.py harness              # AI に守らせる約束と、AI ごとの守りの強さ（docs/harness.md）
python3 tools/tasks.py harness build        # 約束（rules/harness.yaml ＋ data/harness.yaml）を settings.json と AGENTS.md・CLAUDE.md の区画へ配る
python3 tools/tasks.py harness check        # 配った先が元とずれていれば一覧（終了コード 1）
python3 tools/tasks.py pack                 # パック（職種ごとの画面とスキルのまとまり）の一覧。pack on|off <id> で入れる・止める、pack pause|resume <id> で標準パック・パックに含まれる機能を持ったまま止める・再開、pack uninstall <id> でマイパックから除く（docs/packs.md）
python3 tools/tasks.py pack check <id>      # 作成したパックの定義とアイコンの設定を点検する（px の文字の大きさ・CHANGELOG.md に今の版が無いことは助言で知らせる）
# --previous は直近の公開版。1.11.1 以前で HASHES.json を同梱していない版は、開発元のローカルタグ v<本体版> と自動照合する。--built は常に HASHES.json 必須。
python3 tools/release.py pack-card example.json  # check-packs --json の保存先 dist/pack-reports/example.json を参照する packrelease ブロックを出力。検査の合否は元の報告で確認する
python3 tools/release.py pack-review example.json --auto --sha256 <照合値>  # 同じ検査の続きから優先項目を最大15件。--pack <ID> で限定、--all-media で前版と同じ画像なども含める
python3 tools/release.py pack-review <返されたreport> --auto --from -  # 標準入力の sha256 と results を照合・保存し、次の組を返す。対象指定も引き継いで実行する
python3 tools/release.py pack-review example.json --sha256 <照合値> [--pack <ID>]  # 個別に進める場合の未レビューの一覧と回答条件
python3 tools/release.py pack-review example.json --from answers.json  # 回答を検証し、別の公開判断カードを出力。標準入力なら --from -。回答形式は docs/chat-content.md の packrelease
python3 tools/tasks.py pack check --all --release --previous <前回配布物のbridgeフォルダ> [--built <組み立て後のbridgeフォルダ>] [--impact ID=fix] [--first-release ID] [--rehearse] [--json]  # 全同梱パックを検査。単体は --all を ID に変更
python3 tools/tasks.py pack check bookkeeping --release --previous <前回配布物のbridgeフォルダ> [--impact fix|feature|breaking] [--json]  # 開発用。配布対象を前回と比較する。公開はしない
python3 tools/tasks.py pack check bookkeeping --release --previous <前回配布物のbridgeフォルダ> --first-release  # 全配布履歴で初回同梱と確認できた場合だけ指定する。比較元の省略・不備は停止
python3 tools/tasks.py pack check bookkeeping --release --previous <前回配布物のbridgeフォルダ> --rehearse [--built <組み立て後のbridgeフォルダ>] [--json]  # 信頼できる開発版のみ。架空の帳簿で更新と復元を試す（POSIX、Node.js）
python3 tools/tasks.py pack sharing <id> [open|personal]  # 自分のパックをもとにした派生を、配ってよいか（open）自分用までか（personal）
python3 tools/tasks.py pack add <id> --catalog <カタログURL>  # 指定した置き場から写す。着せ替えの派生は必要な元も写す
python3 tools/tasks.py pack export <id> [--out <場所>]  # パックをファイル1つ（ZIP）に書き出す。pack add <ファイル.zip> で取り込む（docs/packs.md の「ファイルで渡す」）
python3 tools/tasks.py pack fork <元のid> <新しいid> [名前]  # 元の更新に追従する着せ替え・値の派生を作る。pack on <新しいid> --yes で使う
python3 tools/tasks.py pack detach <id>     # 今の見た目を保って、着せ替えを元から切り離す
python3 tools/tasks.py pack fork reading-log my-reading "自分の本棚" --mode code  # 自分用のコード派生を作る。pack on my-reading --yes で切り替える
python3 tools/tasks.py pack rebase my-reading        # 元の更新と、取り込む差分・競合を確認する
python3 tools/tasks.py pack rebase my-reading --yes  # 3者マージで取り込む。競合があれば止まる
python3 tools/tasks.py pack rebase my-reading --undo # 前のコードに切り替える
python3 tools/tasks.py pack publish <id> --preview  # 配布候補を作り、差分・公開前点検・SHA-256 を確認（比較元を選ぶなら --compare <候補ID>）
python3 tools/tasks.py pack publish <id> --approve <候補ID> --to <OWNER/REPO> --visibility private  # 確認した本人が承認を記録
python3 tools/tasks.py pack publish <id> --verify <候補ID> --to <OWNER/REPO> --visibility private   # 承認の範囲と配布ファイルを手元で照合
python3 tools/tasks.py pack publish <id> --submit <候補ID> --to <OWNER/REPO> --visibility private   # GitHub 上で公開範囲を確認してから作業ブランチへ送信
python3 tools/tasks.py pack publish <id> --catalog-entry <候補ID> --to <OWNER/REPO> --visibility public  # 公開済みの版を照合して配布一覧の項目を出力
python3 tools/tasks.py skill                # 外から取り込んだスキルの一覧（置き場所・出どころ・版）。画面は「AI エージェント → スキル → スキルを入れる」
python3 tools/tasks.py skill add <出どころ> [--to user|workspace|<作業フォルダ>]  # GitHub などのスキルを取り込みリンク（owner/repo[/path]・GitHub の URL・手元のフォルダ。複数あれば一覧、--all で全部、--name で改名。既定は user＝どのフォルダからも）
python3 tools/tasks.py skill update [名前]  # 出どころから取り直す。採用した改善と重なれば取り直しを保留する
python3 tools/tasks.py skill move <名前> --to <置き場所>  # 置き場所を変える
python3 tools/tasks.py skill remove <名前>  # 取り込んだスキルを外す
python3 tools/tasks.py skill note <名前> "<気づき>"  # 気づきを記録
python3 tools/tasks.py skill proposals              # 気づきと改善案の ID・差分を表示
python3 tools/tasks.py skill grow <名前>            # Claude Code で改善案を作る
python3 tools/tasks.py skill adopt <名前> <案ID>    # 表示した改善案を採用
python3 tools/tasks.py skill dismiss <名前> <案ID>  # 表示した改善案を見送る
python3 tools/tasks.py skill done <名前> [--id <気づきの ID>]  # 手順書に手で反映した気づきを閉じる（省くと全部。待っていた改善案も消える）
python3 tools/tasks.py skill revert <ID>            # 自動で採用した小さな直しを元に戻す（ID は proposals に出る）
python3 tools/tasks.py skill new <名前> --from <下書き> [--scope user|workspace|<作業フォルダ>]  # SKILL.md の下書きを新しいスキルとして登録しリンク（既定の置き場所は今のフォルダに合わせる）。proposals には新しいスキルの案も出る
python3 tools/tasks.py bots                 # AI bot の一覧と、今日動いた回数・次に動く時刻（docs/bots.md）
python3 tools/tasks.py spare                # 空いたらやる（余った枠で読むだけの仕事）の一覧。add・show・decide・remove は docs/spare.md
python3 tools/tasks.py bots run <id>        # bot を今すぐ1回動かす
python3 tools/tasks.py bots inbox           # bot の案のうち、まだ決めていないもの
python3 tools/tasks.py bots brief           # 朝のまとめに出す bot の結果と案（最大3件）
python3 tools/tasks.py bots decide <run> <番号> yes|no|never   # bot の案を決める（no・never は同じ件を控える）
python3 tools/tasks.py bots tune <id> off|keep                 # 反応のない bot を止める／このまま続ける
```

`pack rebase` で競合したら、マイパックの **元の更新を取り込む** から解消する版を選び、差分を確認して取り込みます。

### タスクと記録

```bash
python3 tools/tasks.py set-status DEV-1 done    # 状態をコマンドで変える（log にも記録）
python3 tools/tasks.py pm set DEV-1 depends_on=OPS-2,DEV-3  # 前提課題を設定。空で解除（プロジェクト管理パック）
python3 tools/tasks.py worklog DEV-1 --log "準備ができた"  # 対応するタスクの作業ログに追記し、今の時間割の枠が同じ大枠の作業ならそこにも付ける（実績）
python3 tools/tasks.py place-log ~/scratch/idea --log "方針を決めた"  # 登録していない場所での作業を、場所ごとのメモ（メモ帳の「📍 idea の作業メモ」）に1行足す。タスクが分からないときの記録先
python3 tools/tasks.py recur                    # 時期が来た定常タスクを追加（普段は自動）
python3 tools/tasks.py health [日数]              # 計画の健康状態（計画がある日・前夜に作った・期限超過・計画どおり。既定は直近14営業日）
python3 tools/tasks.py event import <JSON|-> [--dry]  # 予定のスクショから読んだ単発の予定を schedule_exceptions に追加（docs/data.md「予定のスクショ取り込み」。event list [日付] でその日の会議）
python3 tools/tasks.py overdue                    # 期限を過ぎたタスクと新しい日付の案（docs/data.md「期限超過の振り分け」）
python3 tools/tasks.py overdue apply --all        # 案のまま反映。個別は apply ID=today|tomorrow|friday|monday|nudge|none|done|dropped|keep|YYYY-MM-DD[:target|:promise] …
python3 tools/tasks.py plan draft [日付] [--dry]  # ルールで時間割を下書き（既定は翌営業日。普段は serve が棚卸の無い夜・計画の無い朝に自動で。docs/data.md）
python3 tools/tasks.py quick-review [日付]      # 時間割の棚卸候補を見る（省略時は今日）
python3 tools/tasks.py quick-review apply DEV-1=done DEV-2=carry --note "準備まで済んだ"  # 棚卸を保存。--date YYYY-MM-DD で3日前まで指定
python3 tools/tasks.py weekly                   # 今週の週報を作る・自動部分を更新（日付を付けるとその週）
python3 tools/tasks.py weekly words [日付]      # その週に本人が Claude Code・Codex のチャットに書いた言葉の抜粋（読むだけ。/weekly が KPT の場面を拾うのに使う）
python3 tools/tasks.py memo-tasks 2026-11-10_1300 DEV-12   # ふつうのメモをタスクにした印（ID なし＝タスクにしなかった）
python3 tools/tasks.py memo-comment 2026-11-10_1300 "期限は？" --quote "来月から移す"   # メモにコメント（AI のレビュー。--by の既定は AI、--quote なしでページへ、--list で一覧。本文は変えない）
python3 tools/tasks.py recap 要約.txt 2026-11-10 13:00-13:30 定例   # 会議の AI の要約をメモに取り込む（日時・会議名は省略可）
python3 tools/tasks.py minutes 2026-11-10_1300  # 議事録の保存先を確認
python3 tools/tasks.py minutes 2026-11-10_1300 --text '# 定例会
決定事項をここに書く。'                          # 整理した本文をそのまま保存
python3 tools/tasks.py minutes 2026-11-10_1300 drafts/meeting.md  # 下書きが既にある場合は minutes/ の外から渡す
```

作業の経緯は `data/projects/<大枠>.yaml` の対象タスクの `log` で確認できます。DayShirube AI の確認モードでは、`worklog <ID>` だけなら参照先を案内し、`worklog <ID> --log "本文"` で追記するときに承認を求めます。

### 決定の台帳

```bash
python3 tools/tasks.py worklog DEV-1 --log "構成を決めた" --decision "認証は自前で持たない" --why "運用の手間を減らすため"
python3 tools/tasks.py decision replace D-012 D-004   # D-012 が D-004 を置き換えた
python3 tools/tasks.py decision find 認証              # 有効なものを先に。無効なものは置き換え先も出す
python3 tools/tasks.py contact add 田中さん --date 2026-12-20 --kind call --note "予算の相談"   # 人と話した記録（メンバー画面に出る）
python3 tools/tasks.py contact list 田中さん          # その人と話した記録。contact remove <ID> で取り消す
python3 tools/tasks.py decision missed 7              # 直近7日の log から、台帳に入れ忘れていそうな決定
```

決定を残すと、同じ大枠の似た決定が3件まで表示されます。記録した AI が、無効になるものを `replace` で置き換えます。この仕組みは AI を呼ばず、言葉の重なりで探します。有効な決定は `folder-tasks` が会話の始めに新しい順で渡します（40件・約2,400文字まで）。

### worklog の結果の見方

`worklog` は、ログ保存、画面用データ、フォルダ同期、Git バックアップの結果を1行ずつ表示します。同期を保留・見送り・失敗した場合は、対象の `TASKS.md` と理由も表示します。ログ保存が済んでいれば、後続の処理が保留や失敗でも終了コードは `0` です。同じログの書き直しは不要です。

### チケット管理

```bash
python3 tools/tasks.py ticket                      # チケットの一覧
python3 tools/tasks.py ticket DEV-4                # 1件のコピー用文面（要約・説明・コメント・完了コメント）
python3 tools/tasks.py ticket new DEV-4            # タスクから下書きを作る
python3 tools/tasks.py ticket key DEV-4 PROJ-123   # 発行した番号を登録
python3 tools/tasks.py ticket resolved DEV-4       # 完了済みにする
```

従来の `tasks.py jira` も同じ操作に使えます。

### 学習ノート

```bash
python3 tools/tasks.py learn                     # 科目の理解度・章・今日の復習（learn path で置き場）
python3 tools/tasks.py learn-review azure/chapters/01_terraform-state.md ok   # 復習の結果（ok / again / new）で次の復習日を決める
python3 tools/tasks.py learn-level azure rbac 2  # 地図の項目の理解度（0〜3）
python3 tools/tasks.py learn-check [章のパス | 科目]   # 章がレッスンの型どおりかの点検（✗ 直す所・△ 気になる所。型がレッスンの章の ✗ は tasks.py check にも出る）
python3 tools/tasks.py learn-note azure "NSG と Azure Firewall の違いは？" "要点…" "作業中"   # 作業中に聞いたことを未整理の学びに（どの会話からでも）
```

`learn-check` は、問い・図・解答に加え、選ぶ問題と書く問題が各1問以上あるかを点検します。選ぶ問題では、正解を1つだけ `[x]` で示します。

学習ノートの置き場が Git 管理されている場合、各操作が書いたファイルをコミットします。`learn-note` の対象は科目の受信箱と当日の学習ログです。

### フォルダと画面

```bash
python3 tools/tasks.py scan 7               # 登録フォルダの直近7日の更新を表示（吸い上げ候補）
python3 tools/tasks.py sync                 # 作業フォルダに TASKS.md を書き出す（sync_tasks: false を除く）
python3 tools/tasks.py html                 # Webアプリ用データを作り直す
python3 tools/tasks.py icons                # ランチャーのアイコンを取得（--force で取り直し）
python3 tools/tasks.py new-project dev DEV "開発" --folder ~/projects/dev   # 大枠と作業フォルダを一度に作る（Git にもするなら --git）
python3 tools/tasks.py new-folder <パス> <大枠id> "<名前>"                  # 作業フォルダだけを作る
python3 tools/tasks.py new-topic dev <話題> "<名前>"                       # 作業フォルダの docs/ の下に話題を作る
python3 tools/tasks.py drawio assets [図のパス]   # draw.io の素材庫（diagram-assets/）にある素材の名前
python3 tools/tasks.py drawio logo search <語>   # ロゴを Simple Icons から探す（初回に約7MB を取り寄せ）
python3 tools/tasks.py drawio logo add <名前…> [--for 図]   # 素材庫の brand/ に足す。ロゴごとの条件を表示し、brand/SOURCES.json に残す
python3 tools/tasks.py drawio build <図.drawio>   # 図の image=asset:<名前> に素材を埋め込み、作り（id・線のつなぎ先）を確かめる（AI が図を書いたあと）
python3 tools/tasks.py drawio check <図>          # 作りを確かめるだけ（ページの枠 pageWidth・pageHeight からはみ出す図形も知らせる）
python3 tools/tasks.py doc shot <資料> [--out パス] [--width 1000] [--scale 2] [--url URL]   # 資料を資料の画面の見た目で PNG にする（AI が仕上げに見直す。編集モードが動いているとき。描けない図・読めない画像は「問題:」で出す。tools/doc_shot.py）
python3 tools/tasks.py doc slides <資料.md> [--out フォルダ]   # スライドの素材を用意する。見出しごとの骨組み（slides.json）と、埋め込みを余白を切った画像に（SVG は元の SVG も・draw.io は2倍・Mermaid・HTML は見た目）。組むのは AI（pptx スキル）。既定の置き場は一時フォルダ。Chrome か Edge を使う（tools/doc_slides.py）
python3 tools/tasks.py doc cites <資料>   # 資料の出典（リンク）を1つずつ開き、開けるか（404 など）・ページの題名を一覧にする。「出典」「参考」の章の URL の無い項目も NG にする。PC の中・内側のネットワークのアドレスは開かない。問題があれば終了コード 1（tools/doc_cites.py）
python3 tools/tasks.py doc difference 9800 10500  # 同じ単位の「比較値 − 基準値」を表示。小数・3桁区切りのカンマに対応。入力が数値でなければ終了コード 2
python3 tools/tasks.py drawio png <図> [--page N] [--out パス] [--scale 2]   # 画像にする（AI が見た目を見直す。Chrome か Edge を画面を出さずに使う。既定の置き場は一時フォルダ。tools/drawio_png.py）
```

### 英会話

標準パック `english` を入れたワークスペースでは、`python3 tools/tasks.py english` で記録の一覧（会話の全文は発言数に置き換え）、`python3 tools/tasks.py english stats` で今週の集計を JSON で取得できます。`python3 tools/tasks.py english apply` には、動画や表現帳を更新する JSON を標準入力で渡します。会話と振り返りはパック画面を使います。[操作別の入力項目](../packs/english/skills/english/SKILL.md)

### 勤怠

標準パック `attendance` を入れたワークスペースでは、`python3 tools/tasks.py attendance show` で今日の打刻・在席の状態・場所・有給の残り・これからの休暇を JSON で取得できます。打刻は `attendance in|out|break|back [HH:MM] [--date YYYY-MM-DD]`、状態は `attendance status <auto|working|meeting|focus|break|away|off> [--note …]`、場所は `attendance place <office|home|out|trip> [--note 行き先]`。休暇は `attendance leave add <種類> <開始日> [終了日] [--hours N] [--reason …]`・`leave set <ID> <状態>`・`leave list`、有給の付与は `attendance grant <付与日> <日数>`、月の集計は `attendance month [YYYY-MM]`。`attendance apply` は標準入力で画面と同じ操作（`{"action": …}`）を受け付けます。手順は[勤怠スキル](../packs/attendance/skills/attendance/SKILL.md)。

### 読書記録

標準パック `reading-log` を入れたワークスペースでは `python3 tools/tasks.py reading-log` で本棚と週目標を JSON で取得できます。`python3 tools/tasks.py reading-log apply` は標準入力から、取得した版と一件分の変更を受け付けます（本の追加・読書の記録・抜き書きの追加は版がずれていても保存し、同じ本や週目標が先に変わっていたときだけ断ります）。`python3 tools/tasks.py reading-log search "<書名か ISBN>"` は Open Library と openBD から書誌の候補を返します。操作別の項目は[読書記録スキル](../packs/reading-log/skills/reading-log/SKILL.md)で確認できます。

### 資料の自動整理

標準パック `document-organizer` を有効にしたワークスペースのコマンドです。AI は提案を登録し、本人はパック画面で適用・見送り・復元を選びます。

```sh
python3 tools/tasks.py organize-docs guide                  # AI が使う提案手順と JSON 項目
python3 tools/tasks.py organize-docs folders                # 対象フォルダの ID を確認
python3 tools/tasks.py organize-docs scan <ID> --days 90    # 候補、判定理由、既存の確認待ち
python3 tools/tasks.py organize-docs scan <ID> --all        # 新しい資料を含む診断一覧、重複の手掛かり、既存の指摘
python3 tools/tasks.py organize-docs inspect <ID> <相対パス>  # 対象の版と読める本文の抜粋
python3 tools/tasks.py organize-docs layout <ID>             # 現在と整理後のツリーに使う相対パス・配置例・固定パス
python3 tools/tasks.py organize-docs selection <ID> <選択ID> # 画面で構成案を依頼したパスと版
python3 tools/tasks.py organize-docs inspect <ID> <相対パス> --layout  # 構成案用の種類・版・配置例
python3 tools/tasks.py organize-docs propose <ID> < 案.json  # 一件の提案を標準入力から登録
```

### 毎日のトレンドの標準パック

標準版の追加後、ワークスペースで `python3 tools/tasks.py trends` に次の操作を続ける。手元版がある間はそちらのスキルを使う。

- `check --history YYYY-MM-DD` で過去の号を確認。`check YYYY-MM-DD` でその号を検査し、合格した号だけ一覧に反映する。号は実行可能な JavaScript なので、出所不明のファイルは扱わない。
- `voice` は感想の集計、`voice --stories` は記事の本文と出典、`deep context 日付/id -` は深掘りの元記事の確認。ここまでの操作には Node.js が必要。
- `study` は学ぶリストの確認、`study send` は学習ノートへの移動。`commons search 検索語` は素材候補の検索。素材の取得・深掘りの保存形式はパックの `skills/trend/SKILL.md` を参照。

### クラウド運用室の標準パック

`python3 tools/tasks.py cloud` に続けて指定する。どれも読み取りだけで、Azure CLI のログインを使う。

- `subscriptions` は契約の一覧、`groups <契約ID>` はグループごとのアプリ・ジョブ・ログなどの名前。環境を登録するときに使う。
- `check` は費用の更新の確認、`operations <環境ID>` は稼働、`errors <環境ID>` は直近24時間の HTTP 5xx。結果の `state` は `setup`（設定の不足）・`auth`（ログインか権限）・`cli`（Azure CLI が無い）など。

### スライドの標準パック

パックを有効にしたワークスペースで `python3 tools/tasks.py slides` に続けて指定する。

- `check <ID>` は構成の検査と一覧の更新、`review <ID>` は読み取り専用の見直し。
- `build <ID> [--out 保存先.pptx]` で書き出す。書き出しや写真・アイコンの準備には Node.js 20.9.0 以上と npm を使う（Mac・Windows の配布版には同梱）。初回と部品の変更時は同梱の版とチェックサムに従い、ワークスペースの `.bridge/slide-deck/` にインストールする。
- `thumbs <ID> [ページ番号 …]` で既存の .pptx から縮小画像を作る。Node.js は不要。PC の Chrome または Edge と同梱の PowerPoint 表示部品を使う。テストでは `BRIDGE_BROWSER` に Chromium の実行ファイルを指定できる。前回とページの並びが異なる場合は全ページを作り直し、失敗時は前回の画像を残す。

Windows での動作確認には、日本語と空白を含む一時ワークスペースで標準パックを有効にし、編集グラフと非表示の補足ページを含む見本を使う。初回の `build` で部品を取得し、2回目は再取得しないこと、`thumbs` で全ページが出ること、`thumbs <ID> 2` で他のページの画像が変わらないことを確認する。

## バックアップ（Git）

目的: 画面と Claude がデータを直接書き換えるので、壊れたときに戻せるようにするためです。

- ワークスペースは Git で管理します（既定はリモートなし・PC 内だけ。2台以上で使うときは下の「PC 間の同期」）。`.bridge/`（画面のデータ・アイコン）は生成物なので対象外です。
- 自動でコミットするのは次のときです。
  - 画面からの書き込みのたび
  - `tasks.py html` のたび（Claude がデータを編集した後に必ず実行）
  - serve の起動時
  - 有効なセキュリティ確認パックで、登録した公開部品の定期取得結果を保存したとき
  - 画面のチャットの1往復が終わるたび（AI のサンドボックスからは Git や、ほかの作業フォルダの TASKS.md に書けないことがあるため、serve が代わりに書き出してコミットする）
- どのタブからチャットを始めても、終了時にワークスペースを自動バックアップします。画面用データの更新やフォルダ同期でエラーが出ても、Git バックアップは実行を試みます。端末で手動バックアップするときは `python3 tools/tasks.py backup` を使います。

```bash
git -C ~/projects/personal log --oneline -20       # 最近の変更
git -C ~/projects/personal diff HEAD~1 -- data/    # 直前の変更の中身
```

- 戻したいときは、Claude に「〇〇を昨日の状態に戻して」と伝えます（`git checkout <コミット> -- <ファイル>` で、そのファイルだけ戻します）。

### 外へのバックアップ（PC が壊れたとき用）

理由: Git はリモートが無く PC の中だけなので、PC が壊れると履歴ごと失われるためです。

| 項目 | 内容 |
|---|---|
| 何を | ワークスペースと、`data/folders.yaml` の作業フォルダのうち Git のもの（リモートがあるものは除く）。各リポジトリを `git bundle`（履歴をまるごと入れた1ファイル）にする |
| どこへ | `data/profile.yaml` の `backup.offsite_dir`（OneDrive など PC の外に同期されるフォルダ）。同じ名前で上書きし、古い版は同期先の版の履歴で戻す。`README.txt` に戻し方と一覧 |
| いつ | `backup.every_days`（既定 7）日おきに、セッション開始のフックが裏で写す |
| 確認 | `python3 tools/tasks.py offsite`（最後に写した日時・対象・未コミットの数）。エラーや、未コミットで写っていないフォルダがあると、セッション開始時に Claude へ1行で伝わる |
| 戻し方 | `git clone <写し先>/<名前>.bundle <戻す場所>` |

```bash
python3 tools/tasks.py offsite       # 状態の確認
python3 tools/tasks.py offsite run   # 今すぐ写す
```

- コミットしていない変更は入りません。作業フォルダは区切りでコミットしておきます（ワークスペースは自動でコミットされます）。

### スマホから開く（外から）

目的: 外出先のスマホから、今日の時間割・タスク・メモ・資料・チャット（スマホの画面）を使うためです。データは PC に置いたままです。

スマホで資料を単独で開いたときも、PC が指定したブラウザーの隔離設定が適用されます。SVG と、PC 表示を許可した端末で開く HTML が対象です。

スマホ版の「その他」から、利用中のパックの隔離枠の画面を開けます。登録済み端末が枠を開くと、そのパックと共通部品の読み込みだけに使える期限付き URL が発行されます。パックの記録は登録済み端末からパック専用の窓口で保存します。PC 版を開く許可は不要です。

登録済みスマホは、直接接続と Cloud 経由のどちらでも、通常権限でチャットの承認カードに答えられます。PC 版の画面を許可する設定は不要です。

スマホの入口は端末登録前から、本文を読む前に長さと上限を確認します。本文を受け取る期限は通常の操作で30秒、登録済み端末のチャットや添付ファイルなど大きな本文を許す操作で120秒です。要求の1行目とヘッダーも30秒以内に届かなければ接続を切ります（返事の書き出しには期限を付けません）。

PC の Bridge（serve）の前に、スマホの画面だけを通す入口（`tools/remote.py`）を置きます。入口は、登録した端末の鍵（クッキー）が無いと登録の画面しか出しません。通すのはスマホの画面とその API（大枠とタイトルを指定したタスクの追加・状態の切り替え・次の一手と待っているものの書き換え・新しいメモと読むこと・チャット〈画像の添付・会話の題の変更・承認カードの答えを含む〉・資料の一覧・検索と読むこと〈登録フォルダと AI が作ったファイルだけ。書き換えはしない〉）だけです。設定の「登録した端末」で **PC の画面も許可** した端末には、PC の画面とその API も通します（`/` を開くと PC なら PC の画面、スマホならスマホの画面。クラウドの入口からは `<入口>/index.html`）。その場合も、秘密の保管庫・端末の管理・AI へのログイン・PC でアプリを開く操作・画面のターミナル・Web の取り寄せ・ランチャーの書き換え・PC の電源などの設定（`remote.py` の `FULL_DENY`・`FULL_DENY_POST`）は通しません。外から始める Claude Code の会話は「編集と tasks.py だけ」（`acceptEdits` と既存の許可リスト）で動きます。Claude Code が確認を求めたコマンド・編集は、［許可］を押すと PC でその1回だけ実行されます。`auto` の分類器や明示的な拒否ルールが拒否を確定した操作は、Claude Code が問い合わせを渡さないためカードの対象外です。外から始める Codex は作業フォルダとワークスペースへの書き込みを許可します。Codex がほかの場所への書き込みなどで許可を求めると、登録済み端末の承認カードから1回の操作を許可できます。

```bash
python3 tools/remote.py serve          # 入口を起動（localhost:8766。serve は 8765 で動かしておく。Mac ではスマホからチャットを送れない）
tailscale serve --bg 8766              # Tailscale の中だけに HTTPS で出す（スマホにも Tailscale を入れる）
python3 tools/remote.py pair           # 使い捨てのコード（10分・5回まで）。スマホで開いた登録の画面に入れる
python3 tools/remote.py devices        # 登録した端末
python3 tools/remote.py revoke <ID|all>   # 端末の鍵を無効にする（スマホをなくしたとき）
python3 tools/remote.py review-code [--off]   # 審査用の使い回せるコード（デモ用のワークスペースだけで使う）
```

**アプリの審査用のデモ**（App Store の審査担当者が試す PC）は、ふだんのワークスペースとは別に、架空のデータだけで作ります。

```bash
node tests/sample-workspace.cjs <デモの場所>/workspace <デモの場所>/work   # 見本のデータ（日付は今日から。提出の直前に作る）
# profile.yaml の preferences.remote を true にし、ホームを分けて別のポートで起動（本人の AI の会話・ログインを見せない）
BRIDGE_HOME=<デモの場所>/workspace HOME=<デモの場所>/home PYTHONUSERBASE=<元の user base> BRIDGE_REMOTE_PORT=8786 \
  python3 tools/tasks.py serve 8785
BRIDGE_HOME=<デモの場所>/workspace python3 tools/remote.py review-code   # 審査メモに書くコード。審査が終わったら --off
```

- 審査用のコードは期限が無く、何台でも登録できます（`.bridge/remote/review_pair.json`）。間違いが合計30回でコードを捨てます。

- 鍵とコードはハッシュだけを `.bridge/remote/` に置きます（PC ごと。同期しません）。
- ふだんは画面の「設定」→「スマホ」で使います。入口と Cloud へのつなぎは serve と一緒に動き（`preferences.remote`・`remote_cloud`）、端末の追加（コードを出す）・無効化もそこでできます。上のコマンドは、serve を使わずに試すとき用です。
- 入口をインターネットに直接出さないでください。Tailscale のような、自分の端末だけがつながる仕組みの後ろに置きます。
- スマホアプリ（別リポジトリ `dayshirube-mobile`。Capacitor）は、同梱のランチャーで接続先を選び、入口のスマホ画面をアプリ内で開きます。アプリは User-Agent に `DayShirubeApp/ios`・`DayShirubeApp/android` を付け、スマホの「設定 → 接続」はそれを見て「接続先を変える」（ランチャーの `?pick` に戻る）を出し、アプリ情報を「iOS アプリ」「Android アプリ」と表示します（`app/js/mobile/settings.js`）。

#### DayShirube Cloud でつなぐ（おすすめ）

アカウントの登録は「設定 → アカウント」で行います。ローカル（OSS）は無料で、アカウントの登録は任意です。

1. 初めてなら「はじめて使う（アカウントを作る）」、アカウントがあれば（2台目の PC・つなぎ直し）「アカウントを持っている」を押します。カードの「接続先」に今の入口が出ます。
   - 別の入口のアカウントでつなぐ場合は「接続先を変える」を開き、「入口の URL」を入力して「この接続先につなぐ」を押します。選んだ入口はワークスペースの `preferences.cloud_url` に保存されます。
2. ブラウザが PC の確認番号付きの `/link?code=…` で開きます。はじめての人はアカウント作成、それ以外はログインの画面へ直接進み、メールに届く6桁のコード（ログイン用）を入れます。戻った画面の8桁が PC の確認番号と同じなら「この PC をつなぐ」を押します。番号の手入力は不要です（別の端末で開いたときだけ手入力。発行から10分間）。
   - 番号の期限が切れたら、PC のカードの「新しい番号を出す」で出し直します。入口が混んでいる（429）ときは、PC が待ち時間を数えて自動でやり直します。
3. PC にプランと鍵の識別子・有効期限が表示されます。鍵は秘密の保管庫（`dayshirube-cloud`）に保存されます。有料プランは「申し込み画面でプランを選ぶ」から、契約後の支払方法と解約は「支払いと解約」から手続きします。
4. スマホから使う場合は「設定 → スマホ」で「外の入口を動かす」と「DayShirube Cloud でつなぐ」をオンにします。PC から入口へ WebSocket で接続し、スマホからの依頼を中継します。
   - スマホの登録は同じ画面の「端末を追加」から行います。Cloud につながっていれば、`<入口>/pair?code=<8桁>` の QR コードも出ます。スマホのカメラで読むと、ログインのあと（入口が `next` で `/pair?code=` を引き継ぐ）、コードが入った登録画面が開きます。QR の描画は `app/vendor/qrcode-generator.js`（画面で必要なときだけ読み込む）。登録できたスマホには「登録できました」の画面（`remote.py` の `PAIRED_HTML`。チェックのアニメーション）を2秒出してから、スマホの画面（`m.html`）へ移ります。登録のときだけで、2回目以降に開くときは出ません。
   - 番号なしの登録（`tools/remote_approve.py`）: 「端末を追加」（はじめにの［スマホをつなぐ］も）で、番号と一緒に10分の受付を開きます。受付中に Cloud の中継を通って `/pair` を開いた未登録のスマホには、番号の画面の代わりに［この PC に登録を申請］を出します（`?code=` 付き・`?manual=1` は番号の画面）。番号の画面のボタンの下には、`/pair` を開き直して申請へ進む［番号なしで登録］のリンクを出します（Cloud の中継を通ったときだけ）。申請すると2桁の数字が出て、`/pair/wait` を3秒ごとに開き直して待ちます（スクリプトなし）。PC で［許可］を押すと、次の確かめで端末の鍵を渡し `/pair?done=1` の「登録できました」へ移ります。中継の依頼には `relay_link.py` がプロセスの中だけの印（`X-Bridge-Relay`）を付け、印の無い依頼（Tailscale・同じ Wi-Fi・偽のヘッダー）からは申請も受け取りもできません。申請は一度に3件まで、許可・断るは PC の画面（`/api/remote` の `approve`・`deny`。スマホからの依頼は受けない）からだけです。

- 招待試用を使う場合は、PC の接続完了画面か「設定 → プランと利用状況」で「無料試用のデータ送信を確認する」を開きます。送信する情報と提供先を読み、同意してから AI に依頼します。
- 「設定 → アカウント」の「この PC を外す」は、入口で鍵を取り消してから保管庫の鍵を消します。入口につながらないときは、接続を確認してやり直します。
- PC を紛失した場合は、別の端末で入口の `/link/keys` にログインし、該当する PC の鍵を取り消します。鍵の一覧と PC の設定には同じ識別子が表示されます。
- 期限切れや旧形式の鍵は、「外す」から新しい8桁のコードでつなぎ直します。

- 入口は PC の線を1本だけ覚える（同じアカウントで別の PC をつなぐと、新しい方にかわる）。
- 端末の確認（スマホの登録）は、これまでどおり PC の入口（`remote.py`）がする。

### PC 間の同期（2台以上で使う）

目的: 家の Mac と Windows（WSL）のように、2台で同じタスク・時間割・メモを使うためです。

ワークスペースの Git に、**非公開の**リモート（GitHub の非公開リポジトリなど）を1つ付けます。あとは Bridge が自動で取り込み・送り出しをします。リモートを付けなければ、これまでどおり PC の中だけです。

| いつ | 動き |
|---|---|
| serve の起動時と 5 分おき（`sync.every_min`） | ほかの PC の変更を取り込み、画面のデータを作り直す。送り残しがあれば送る |
| 会話の開始時（SessionStart のフック） | 取り込んでから、今日の状況とタスクの要点を Claude に渡す。全件と詳細は `tasks.py summary` または `tasks.py folder-tasks [パス]` で確認できる。作業フォルダの要点だけなら `folder-tasks [パス] --brief` |
| 自動コミットのたび | 裏で送り出す（圏外なら、次につながったときに送る） |
| 同じ所を両方の PC で変えたとき（競合） | 混ぜずに元へ戻し、OS の通知と、会話の開始時の1行で知らせる。Claude に「同期の競合を直して」と頼む |
| 同期が止まっているとき | 今日の画面の上と `tasks.py check` の警告に1行で出す（競合・GitHub に未ログイン・圏外やプロキシなど通信の失敗が1時間以上続く・コミットしていない変更で15分以上取り込めない・まだ一度も同期していない）。直ると消える。git の生の出力は出さず、`tasks.py pcsync` で見る（`pcsync.py` の `problem`） |

```bash
python3 tools/tasks.py pcsync                # 状態（リモート・最後の取り込みと送り出し・競合）
python3 tools/tasks.py pcsync init <URL>     # 1台目: リモートをつなぎ、最初の送り出しをする
python3 tools/tasks.py pcsync now            # 今すぐ取り込んで送る（pull・push で片方だけ）
```

2台目は、次の手順で参加させます。`git clone` と `--link` を手で打つ方法は使いません。前のワークスペースが動き続けたり、認証が保存されていなかったりして、同期に参加しないまま気づけないことがあるからです。

1. 準備（WSL か Mac のターミナルで）: `git`・`python3`（`python3-yaml`）・`gh`・Claude Code を入れ、`gh auth login` と `gh auth setup-git` で GitHub の認証を保存する
2. 本体を取ってくる: `git clone https://github.com/<本体>.git ~/Developer/bridge`
3. 参加する（1台目の `git remote get-url origin` の URL を渡す。置き場所は1台目と同じにすると、パスの読み替えが要らない）:

```bash
python3 ~/Developer/bridge/tools/setup.py ~/Developer/bridge-workspace --join <URL> [--desktop-shortcut]
```

`--join` がすること（`tools/join.py`）:

| すること | 内容 |
|---|---|
| clone | ワークスペースが無ければ clone する。既にあって別のリモートなら、何もせずに止める |
| 認証の確認 | 入力を求めない形で取り込みを試す（裏の同期と同じ条件）。だめなら `gh auth setup-git` を案内して止める |
| `data/local.yaml` | 無ければ `skip: [gcal_memo, gcal_push, recurring, plan_draft]` を書く（1台目と二重に動かさない） |
| つなぐ | `--link` と同じ（本体へのリンク・`~/.config/bridge/home`） |
| 切り替えの知らせ | 前のワークスペースがあれば、その場所を出す（前のデータは残る） |
| 自動起動 | WSL の `bridge-serve` が前のワークスペースを指していれば、付け替える |

4. 確かめる: serve を起動し直す → `python3 tools/tasks.py pcsync` にリモートが出る → 片方でタスクを変えて、もう片方に数分で届く

| 項目 | 内容 |
|---|---|
| 同期されないもの | `.gitignore` のもの。`*.private.yaml`（自分用のランチャー・秘密の保管庫）、チャットの履歴、`.bridge/`（生成物）、`data/local.yaml`（その PC だけの設定）、会計帳簿の原本・台帳（`data/receipts/` など。暗号化した `data/receipt-backups/` は同期される）。必要なら PC ごとに入れ直す |
| PC ごとに違うパス | `data/folders.yaml` などのパスは、読むときにその PC のものへ読み替える。別の PC のホーム（`/Users/<名前>/…`・`/home/<名前>/…`・`C:\Users\<名前>\…`）は、その PC のホームに読み替える（Mac・Linux・WSL・Windows のどれで書いたパスでも）ので、ホームの下の置き方が同じなら設定は要らない。違うときは `data/local.yaml` に `paths: [{from: /Users/you/Developer, to: /home/you/dev}]` と書く（同期されない） |
| その PC に無いフォルダ | 登録だけ残り、資料の一覧などには出ない（エラーにはしない） |
| 片方でしか動かない拡張 | `extension.yaml` に `os: mac`（`wsl`・`linux`・`windows`）を書くと、合わない PC では読み込まない |
| PC ごとに入れ直すもの | Google カレンダーの認証（`tasks.py gcal auth`）、Python の部品、Git の認証（裏で送り出すので、聞かれずに push できること）、画面の開き方（WSL はショートカット・自動起動、Mac は `setup.py --mac-launcher`） |
| 2台で serve を同時に動かす | 同じ自動の処理を両方でしないように、片方の `data/local.yaml` に `skip: [gcal_memo, gcal_push, recurring, plan_draft]`（スマホのメモの取り込み・カレンダーへの書き出し・定常タスクの自動生成・計画の自動下書きを、その PC では止める）。定常タスクは、作る前にほかの PC の変更を取り込むので、同時でなければ二重にはならない |
| 自動を止める | `data/profile.yaml` の `sync.auto: false`（手で `pcsync now`） |
| 外へのバックアップとの関係 | リモートがあるリポジトリは、リモートが外の写しなので `offsite` の対象から外れる |

- **置き場は、本人の非公開のリポジトリにします。** メンバーの情報（`people.yaml`）や議事録が入るので、仕事で使うワークスペースを個人のリポジトリに置いてよいかは、会社の決まりを確かめます。
- 2台を同時に使うと、同じファイル（その日の計画など）で競合しやすくなります。使う PC を替える前に、前の PC の変更が送られていること（`pcsync` の「まだ送っていない」が無いこと）を確かめます。
- 競合を直している途中（マージの途中）は、自動コミットと同期は止まります。直してコミットすると再開します。


## 会計帳簿の取込と中断復旧

会計帳簿0.26.0から、仕訳取込時に認証情報を検出すると保存前に停止する。年別出力はCSVの各セルで検出値を伏せ、PDFもこのCSVから作る。原本ZIPの内容は置換しない。

会計帳簿0.25.0から、`ledger.py evidence add` と `fix` は保存区分、受領日時・根拠、確認済みの申告期限、延長期限と理由を扱う。保存状態は `evidence retention ID`、検索した原本の出力は `evidence export --ids ID,ID`。対象が欠ける場合は出力を中止する。

`ledger.py backup key-info` で鍵識別子と世代を確認する。`spare` と `rotate` は予備鍵用フォルダ、`offline` は全世代の暗号化コピーの保管先を指定する。最新の予備鍵を使って過去の世代も復元できる。古いコピーの復元にはコピー当時の鍵を使う。`offline-lock` は別媒体の変更禁止属性を設定し、`offline-check` は全世代・読取専用状態・所有者の分離を点検する。`offline-restore` は指定世代を新しいフォルダへ復元する。いずれも保全コピーのフォルダと別保管の予備鍵ファイルをこの順で指定する。管理者権限の分離と別PC復元は別途確認する。

パック0.24.0以降の `ledger.py receipt-review <ファイル>` は、単票の画像・PDF・テキストから端末内AIで日付と円額の候補を読み取る。macOS 26以降、利用可能なApple IntelligenceとSwift環境が必要。結果が `review` でも保存や承認は行わない。`hold` または利用不可なら原本を目視で確認する。

`ledger.py export YYYY --pdf` は検証済みの同一世代から年別CSV5種と会計帳簿.pdfを作る。PDFの生成にはMacのSwift環境が必要。原本ZIPも必要な場合は `--receipts` を併用する。PDF作成に失敗した場合は一式を公開しない。

パック0.23.0以降では、締めた月への仕訳の書き込みを拒否する。解除は本人が画面で行う。銀行取込の私用行は事業口座なら事業主貸・事業主借に仕分け、私用口座なら除外する。固定資産の計算は取得日・供用年ごとの少額特例の上限を検査し、処分区分がない処分日や既存仕訳との不一致があれば候補作成を止める。

パック0.22.0以降では、`ledger.py migrate` で旧帳簿を点検し、`ledger.py migrate --write` で暗号化した移行前世代を検証してから更新する。0.40.2 以降では対象月のうち締め済みの月を `closed_months` に返す。締めは解除しない。年度ごとに5種類のCSVを比較し、仕訳行は変更しない。本人確認モードでは、本体が移行用のデータを保存後に読み戻し、一致を確かめてから復旧用の記録を消す。

銀行明細の割合は `ledger.py ratio 一致文字列 YYYY-MM-DD 割合 根拠` で変更案を確認する。末尾に `--write` を付けたときだけ適用開始日の順に追記する。

帳簿コマンドは取込、集計、保存、CSV出力のいずれも、ワークスペースのロック取得後に中断記録を検査する。取込中の別の操作が完了するまで待ってから復旧する。

Macの本人確認モードは端末ごとに任意で有効にする。対象ワークスペースを環境変数 BRIDGE_HOME に指定して、DayShirube 内で `python3 tools/journal_owner.py status` を使う。本人が有効化を依頼した場合だけ、ほかのチャットの終了を確認し、同じコマンドの status を enable に替える。Macの本人認証が必要。Swift の実行環境と sandbox-exec が必要で、有効化後に起動した PC チャットが対象。すでに動いている端末上のプロセスや外部のアプリまでは制限しない。

macOS のサンドボックスは入れ子にできない。Claude Code 自身のサンドボックスが有効なチャットでは、プロセス全体を包まずに、帳簿の書き込み禁止をその設定（`--settings` の denyWrite と Edit の拒否）に渡す。サンドボックスの外で実行するコマンドは、会話ごとの起動用スクリプト（`CLAUDE_CODE_SHELL_PREFIX`）が `sandbox-exec` で個別に包み、どちらの保護もかからなければ実行しない。設定を判断できないときは、従来どおりプロセス全体を包む。本物の Claude Code を使う通し試験は、チャットの外で `DAYSHIRUBE_CLAUDE_E2E=1 python3 -m unittest tests.test_journal_owner_claude`（API はローカルの代役）。

Codex のチャット（`tools/journal_codex.py`）も、Codex 自身のサンドボックスを使うときはプロセス全体を包まない。帳簿を読み取り専用にした権限プロファイル `dayshirube-books` を会話ごとに渡す。承認後にサンドボックスの外で動くコマンドは、会話ごとの `.zshenv`（`ZDOTDIR`）が zsh の開始時に `sandbox-exec` で包む。zsh 以外で動くコマンドの承認と、帳簿を書き換えるファイル編集の承認は、本人に聞かずに断る。チャットの開始前に両方の守りを実測する（書き込みモードで開けるか、中身のあるフォルダへ改名できるか。どちらも中身は変わらない）。実測で守れないとき、ログインシェルが `/bin/zsh` でないとき、Codex の設定に `shell_environment_policy` があるときは、従来どおり全体を包む（serve のログに `[owner mode]`）。「確認なし」と返事だけのモード、ほかの AI も全体を包む。Codex が起動する連携（MCP）のプログラムは、`codex mcp list` の結果をもとに、会話ごとの `-c` で起動コマンドを `sandbox-exec` に差し替え、もう一度一覧を取って照合する（Codex の設定ファイルは変えない）。Codex 付属の JavaScript 実行役（`node_repl`）だけは、自分でサンドボックスをかけ、会話の権限を受け取るので包まない。プラグインが持つほかの連携は、差し替えると環境変数や承認の設定が失われるため、その会話では止める（ログに名前を出す）。照合できなければ従来どおり全体を包む。画面操作の機能で別のアプリを動かす場合と、本人が Codex の規則で許可済みのコマンドを bash で動かす場合は、この個別の保護の対象外。通信を許さないモードでは、取込用ソケットへの接続にも承認が要る。通し試験は `DAYSHIRUBE_CODEX_E2E=1 python3 -m unittest tests.test_journal_codex`。チャットの中では、サンドボックス内での実行だけは確かめられない。動いているチャットの守りは、その中で `python3 tools/journal_codex.py` を実行すると確かめられる（`protected` なら書き込みも移動もできない）。

本人確認モードの仕訳取込は、会話ごとのローカルソケットで本体に候補を渡す。本体は保存直前に元データの一致と承認待ちの変更だけであることを検査する。画面からの確定や取消は、対象月と変更行数を示して Mac で本人確認する。認証や通信に失敗したら保存内容を読み直す。

会計帳簿パックの `skills/bookkeeping/ledger.py add <JSONファイル>` は承認待ちだけを作成する。複合伝票の形式はパックの README を参照。中断後は同じワークスペースで `ledger.py check YYYY` を実行すると、点検前に書込み途中の取込を巻き戻す。別の更新を検出した場合は上書きせず停止する。 確定した仕訳・期首残高が記録と一致するかは `ledger.py seal` で照合する（読み取りだけ）。
