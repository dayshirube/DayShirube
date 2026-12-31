[← 本体のコードの分け方](../code-structure.md)

## 確かめ方

- 構文: `for f in app/js/*/*.js; do node --check "$f"; done`、`python3 -m py_compile tools/*.py`
- 画面: ワークスペースの複製で `BRIDGE_HOME=<複製> python3 tools/tasks.py serve 8766` を起動し、全部の画面を開いてコンソールにエラーが出ないか見る（普段使いの 8765 とは別に）。

### 開発版のアプリ（DayShirube Dev・Mac）

普段使いの配布版と並べて、この作業コピーを見本データで動かします。

```bash
python3 tools/dev_app.py create   # ~/Applications/DayShirube Dev.app と、見本データ（無ければ）を作る
python3 tools/dev_app.py reset    # 見本データを今日の日付で作り直す（前の分は <場所>.previous に1回分残す）
python3 tools/dev_app.py stop     # 裏で動いているサーバーを止める
python3 tools/dev_app.py status
```

| 項目 | 配布版（普段使い） | 開発版 |
|---|---|---|
| 動かす本体 | アプリが写した本体 | この作業コピー（直すと反映される） |
| データ | 自分のワークスペース | 本体の隣の `dayshirube-dev/`（架空の見本） |
| ポート（画面・スマホの入口） | 8765・8766 | 8771・8772 |

- アプリには本体を入れません。`~/.claude` などユーザー共通の設定、既定のワークスペース、配布版の本体は変えません。
- AI のログインと、Claude Code・Codex 側の会話の記録は、この Mac のユーザーのものを使います。画面写真を公開するときは、自分の会話が写らないか確かめます。
- Swift（`tools/mac_desktop/`）を変えたときと、作業コピーを動かしたときは `create` をやり直します。署名はこの Mac 専用の仮署名なので、人に配りません。

### 使い方の写真

画面の「使い方」に載せる写真（`app/guide/ja/images/*.png`）は、見本のデータで撮り直します。画面の見た目を変えたら実行し、写真もコミットします。

```bash
node tests/guide-shots.browser.cjs "$playwright_core" -         # 画面全体の写真。保存先を変えるなら3つ目に書く
node tests/guide-shots-more.browser.cjs "$playwright_core" -    # 残り（カード・メニュー・特別な状態の画面）。全部で約4分
node tests/guide-shots-more.browser.cjs "$playwright_core" - - screen-ai quick-review    # 名前を書くと、その写真のテストだけ動かす
GUIDE_LANG=en node tests/guide-shots.browser.cjs "$playwright_core" -        # 英語の画面で撮る（app/guide/en/images）。guide-shots-more も同じ
node tests/pack-english.browser.cjs "$playwright_core" -             # 枠の中のパック（毎日のトレンド・クラウド運用室）を英語で開き、日本語が残っていないか
node tests/english-screens.browser.cjs "$playwright_core" -          # 英語で PC の全画面・設定・スマホを開き、日本語が残っていないか。PART=screens|settings|phone|words で分けて並行に回せる
node tests/guide-shot-list.test.cjs                             # 撮り方のない写真・使っていない写真がないか。英語版が日本語版とそろっているか
```

- `guide-shots-more` は、`tests/guide-shot-jobs.cjs` の一覧にある機能のテストを3本ずつ動かし、テストが残した画面写真を集めます。テストが失敗したら写真は差し替えません（1回だけやり直します）。
- 機能のテストが撮らない小さな写真は `tests/guide-shots-details.browser.cjs` が見本のデータで撮ります。説明書に写真を足したら、この3つのどこかに撮り方を書きます。
- 英語の見本データとボタン名は `tests/guide-lang.cjs` の対応表で決まります。見本に日本語の文を足したら、ここにも足します。機能のテストの多くは日本語のボタンを押すため、英語版に使えるのは `guide-shot-jobs.cjs` に `en` を書いたテストの写真だけです。
- `english-screens` は、規約の本文（`harness.yaml`）・テンプレートの資料名・日付の見出しを、利用者のデータとして数えません。まるごと日本語のパック（`wardrobe`）は既定で飛ばします（`SKIP` で変更）。訳したら既定から外します。旅のしおりは、見本・保存した旅・編集欄・しおりの中まで `travel-english.browser.cjs` で確かめます（`PART=samples|trips`）。英訳は `app/js/locales/en-travel.js` にあり、同じ日本語でも本体と意味が違う言葉は `TravelModel.word()` が「旅:」で始まる鍵から読みます。
- スマホの Cloud の写真2枚（`mobile-pc-result`・`mobile-pc-files`）は、隣の `bridge-cloud`（`BRIDGE_CLOUD_REPO` で変更）のテストが撮ります。無ければ飛ばします。
- 写真の配置が変わったら、`scene` の `at` も直します（`docs/screens.md`）。

- テンプレートのワークスペースに架空の人・大枠・タスク・時間割（前の4営業日も）・メモ・ランチャーと、作業フォルダの資料（一時フォルダの `dayshirube-sample/projects/web`）を足し、別のポートの試験サーバーで開きます。今日・カレンダー・ボード・メンバー・メモ帳・ふりかえり・資料・ランチャー・チャット・パック・設定（見た目）・はじめに（ようこそ・完了・はじめの一歩）・PC・AI エージェント・スマホを撮ります。画面の時計は写す日の 10:40 に止めます（土日は直前の金曜）。
- サーバーは空のホーム（`HOME`）で動かし、自分の PC の AI の会話（`~/.claude`・`~/.codex`）を写しません。パックのカタログも読みません（ほかの人のパックを写さない）。
- PC（`/api/pc`）と AI エージェント（`/api/claude`）は、この PC の実際の状態と会話の記録を読む画面なので、ブラウザで API の答えを見本の値に差し替えて撮ります（`tests/sample-pc.cjs` と、スクリプトの `agentSample`）。画面が読む項目を変えたら、見本の値も合わせます。
- 撮ったあとは、写真に自分の情報が写っていないかを開いて確かめます。

### まとめて試す（`tests/verify.py`）

変えたファイルか試験の名前を渡すと、構文の確認と、関係する単体テスト・Node の試験（`tests/*.test.cjs`）・ブラウザテストを並行に流し、**失敗だけ**を数行で出します（全文はログのファイル）。`playwright-core`・テスト用 Chromium・試験サーバーは自分で用意します。サンドボックスの中で動きます。

```bash
python3 tests/verify.py app/js/features/chat-toc.js tools/agents.py   # 変えたファイル → 構文と、関係する試験
python3 tests/verify.py chat-list test_agents 'memo-*'                # 名前で選ぶ
python3 tests/verify.py '*.test.cjs'                                  # 種類で選ぶ（Node の試験だけをすべて）
python3 tests/verify.py --changed --list                              # 未コミットの変更すべてで、何が流れるかを見る
python3 tests/verify.py --outside                                     # サンドボックスの外で: 中では最後まで流せない試験をまとめて
```

- 関係する試験は、名前が同じものと、そのファイルを読み込むものです。1ファイル12件までで、流さなかった試験は名前を出します。
- ブラウザテストは、ほかのチャット・ターミナル・worktree と合わせて、CPU のコア数の半分（2〜6件）までを同時に流します。空きが無ければ待つと知らせて順番を待ち、待った時間は試験の時間切れに数えません。`node` で直接流した試験も `tests/browser-launch.cjs` を使うものは同じ順番に入ります。10分待っても空かないときと Windows では、制限なしで流します（`tests/browser_slot.py`）。
- 並行で落ちた（時間切れも含む）ブラウザテストは、1件だけでもう一度流します。2回目に通ったものは「不安定」と出します。
- 終了コード: 0 全部通った、1 失敗あり、2 確かめられなかったものがある（見つからない名前・足りない道具・ポートや端末が要るため流せない試験。名前を出します）。
- 試験サーバーの起動の指定（`--browser-pack` など）は、試験のファイルの先頭のコメントから読みます。新しい試験で指定が要るときは、そこに書きます。
- 待つ時間の上限は、`tests/browser-launch.cjs` がどの試験でも60秒以上にします（`setDefaultTimeout(8000)` と書いても60秒）。条件がそろえばすぐ先へ進むので、通る試験は遅くなりません。混雑で落ちないように、試験では次も守ります。
  - 押したあとの表示は、`waitForTimeout(600)` のように決めた時間だけ待たず、`waitForFunction` か `locator.waitFor()` で条件を待ってから確かめます。
  - `page.route` の中で `execFileSync` などを使って別のコマンドを待ちません。試験全体が止まり、押し終わった知らせも受け取れずに時間切れになります。`execFile` を `await` します。
  - `waitForResponse` は、待ち始めてから届くまでに読み直しなどをはさむなら、`timeout` を長めに書きます。
  - 「速いときは骨組みを出さない」のように速さで変わる動きは、かかった時間を測り、速かったときだけ確かめます。
- 試験サーバーを起動する環境は、`tests/own-home.cjs` の `ownHome()` で作ります（`env: { ...ownHome(), BRIDGE_HOME: ws }`）。空のホームを使い、試験が終わると消します。本物のホームのままだと、自分の AI の会話履歴を全部読む間ほかの保存が待たされ、混雑時に時間切れになります。
- 試験には普段のワークスペースを渡しません。`BRIDGE_HOME` は、実行のたびに `template/workspace` から作る使い捨ての場所です（`tests/pack-browser-server.py` も、普段のワークスペースなら起動を断ります）。
- 試験の先頭15行のコメントに、必要なものを書けます。

| 書き方 | 意味 |
| --- | --- |
| `// Server: tests/docs-embed-server.py` | いつもと違う試験サーバーや、その起動の指定 |
| `// Setup: pack on skin-aurora --yes` | 始める前に、使い捨ての場所で動かす `tasks.py` のコマンド（1行に1つ） |
| `// Args: {workspace}/data/trend-watch - --builtin` | ブラウザの後ろに渡す引数。`{workspace}` は普段のワークスペース（読むだけの試験に限る） |
| `// Outside: a terminal` | サンドボックスの中では最後まで流せない理由。名前を省いた `--outside` で流れる |
| `// Needs: Chrome for Testing` | `--fetch` で用意する道具（ほかに `@vscode/test-web`）。中では流さず「確かめられなかった」に名前を出し、`--outside` で道具があれば流す |

**サンドボックスの外で流す（`--outside`。中身は `tests/verify_outside.py`）**

端末・ダウンロード・PDF・Chrome の拡張・VS Code の試験は、本物のポートと道具が要ります。`--outside` は次のように流します。

- 試験ごとに、使い捨てのホームフォルダ・ワークスペース・一時フォルダと、空いているポートを使います。環境変数は `PATH` など数個だけを渡します（普段の設定や鍵に触れない）。
- 終わったら、試験が残した処理（ターミナルの番人など）を止め、フォルダを消します。
- 名前を付ければ、ほかのブラウザテストも同じ方法で流せます。
- 道具が要るのは `chrome-passwords` と `vscode-diagram` の2つです。先に `python3 tests/verify.py --fetch`（約700MB。一時フォルダの `verify-tools`。場所は `VERIFY_TOOLS` で変えられる）を1回流します。`registry.npmjs.org`・`cdn.playwright.dev`・`storage.googleapis.com` につながれば、サンドボックスの中で流せます。`chrome-passwords` は Mac だけです。

- 日付欄（`<input type="date">`）を押すと `app/js/core/date-menu.js` のカレンダーが、時刻欄（`type="time"`）を押すと `time-menu.js` の時・分の一覧が開きます（どちらも `.ds-field-menu`。開閉・位置・キーは `field-menu.js`）。24:00 を使う欄は `<input type="text" data-field-menu="time">` にし、終わりの時刻に `data-end`、毎日の時刻に `data-daily` を付けます。試験では `fill("2026-12-22")` か、開いて `[data-date="2026-12-22"]` （時刻は `[data-h="9"]`・`[data-m="30"]`）を押します。ほかのボタンから開くときは `fieldMenu.open(input, { anchor, none })` です。
- 共通部品（DSUI）の選択欄は、本物の `<select>` が隠れているので `selectOption` では押せません。`tests/ds-pick.cjs` の `choose(root, 名前, 値か表示名)` を使います。タブは `[data-v="値"]` で探します。
- push の前の確認（`tools/release.py prepush`）の代わりにはなりません。

### ブラウザテスト

DayShirube のチャットから流したテストは、動いている様子がチャットの［AI の画面］に映ります（`tests/browser-watch.cjs`。`tests/browser-launch.cjs` で起動したブラウザが対象で、テストの書き足しは要りません）。

`tests/*.browser.cjs` は、既定で Playwright のテスト専用 Chromium（headless shell）を使います。macOS の Codex から普段使いの Google Chrome を直接起動すると、アプリの登録時にクラッシュして問題レポートが出ることがあります。

下の例は `playwright-core` が入っているディレクトリを指定し、テスト専用 Chromium を用意してから、別ポートの試験サーバーでスマホのタスク画面を確かめます。

```bash
playwright_core=/path/to/node_modules/playwright-core
export PLAYWRIGHT_BROWSERS_PATH="${TMPDIR:-/tmp}/bridge-playwright-browsers"
node "$playwright_core/cli.js" install chromium --only-shell
node tests/mobile-tasks.browser.cjs "$playwright_core" - http://127.0.0.1:8766
```

実行ファイルの引数は省略できます。URL など後ろの引数を指定するときは、実行ファイルの位置に `-` を置くと既定が使われます。上の例ではブラウザを一時ディレクトリに入れます。別のシェルからテストを実行するときも同じ `PLAYWRIGHT_BROWSERS_PATH` を指定してください。

**スマホ登録の公開前チェック**

PC の初期設定から QR コードを表示し、試験用のスマホ画面で登録まで進めます。起動中のアプリが 8766 番を使っていると、試験用の入口が起動できず QR コードの表示待ちで止まります。試験用サーバーだけに空きポートを指定します。

1. 使っていないポートを選び、例えば `BRIDGE_REMOTE_PORT=18766 python3 tests/code-viewer-server.py --starter-packs --chat-agents --start-folders` で新しい試験環境を起動します。
2. 上と同じブラウザテストの準備をして、別のシェルで `node tests/start-phone.browser.cjs "$playwright_core" - http://127.0.0.1:8976` を実行します。8976 は PC 画面のポートです。
3. `start-phone: ok` を確認して試験用サーバーを終了します。Cloud アカウントと中継は模擬しています。本番の iPhone・Android でのログインと PC との送受信は別に確認します。

プロジェクト管理・Wiki、チーム運営、家計簿、スマホのメモ参照・パックの下タブのテストは、それぞれ一時ワークスペースに試験データを作り、空いているポートで試験サーバーを起動します。試験中は実際の AI セッションの履歴を読み込まず、コード変更による自動再起動も止めます。チーム運営と家計簿は、試験に使うパックのフォルダを指定します。

```bash
node tests/pm-dependencies.browser.cjs "$playwright_core"
node tests/team-ops.browser.cjs "$playwright_core" - /path/to/packs/team-ops
node tests/money-book.browser.cjs "$playwright_core" - /path/to/packs/money-book
node tests/mobile-memo-refs.browser.cjs "$playwright_core"
node tests/mobile-pack-tabs.browser.cjs "$playwright_core" - /path/to/packs/career
```

スマホのテストの一時ワークスペースは `tests/mobile-fixture.cjs` が作ります（パックの `data/` は写しません）。

**ポートを開けないサンドボックスの中で流す**

Claude Code のサンドボックス（macOS）は、ローカルのポートを開くこと（listen）も、そこへつなぐことも禁じます。ポートを開けると、サンドボックスの中のコマンドが動いている DayShirube の API（承認カードなど）に届くため、許可しません。そこでブラウザテストは、ポートが開けないと分かると試験サーバーを管（パイプ）でつなぎます。テストのコードを変える必要はありません。

- 判定と差し替えは `tests/pipe-fixture.cjs`（`tests/browser-launch.cjs` が読み込む）。`DAYSHIRUBE_TEST_PIPE=1` で常に、`0` で使いません。
- サーバー側は `tests/pipe_server.py`。`tests/pipe-site/sitecustomize.py` を `PYTHONPATH` に入れて起動すると、`ThreadingHTTPServer` が待ち受けの代わりに fd 3 から要求を読み、fd 4 へ答えます（1行1件の JSON）。要求ごとに socketpair を使うので、ハンドラはそのままです。
- テストが自分で `tools/tasks.py serve <ポート>`（`tests/*-server.py serve <ポート>` も）を起動する形は、空きポートの確認（`listen(0)`）に作った番号を返し、起動を管つきに差し替えます。`mobile-fixture.cjs` も同じです。
- 別に起動したサーバーの URL を受け取る形（3つ目の引数に `http://127.0.0.1:8976` など）は、`browser-launch.cjs` が試験サーバーを管で起動します。既定は `tests/code-viewer-server.py --chat-agents` で、ほかの起動の仕方が要るテストは `DAYSHIRUBE_PIPE_SERVER="tests/code-viewer-server.py --starter-packs"` のように指定します。
- ブラウザの要求は `context.route`、テストの `fetch()`・`page.request`・`http.get()`・`route.fetch()` は管に回します。ポートを使わないので、同じ URL のテストを並行に流せます。
- 管を通る要求は、試験サーバーを起動したテスト（ブラウザもその子）から来たものとして、画面からの操作の確認（`tools/screen_caller.py`）を通します。ポートで動かすときと同じ扱いです。
- サンドボックスの中で流せないもの: 流れ続ける答え（SSE・WebSocket。30 秒で 504）、ブラウザの外の別のプロセスから試験サーバーにつなぐテスト（`extension-safe`）、疑似端末（`chat-terminal`）、ダウンロードの保存（`download.saveAs` がサンドボックスの中では取り消される）。これらはサンドボックスの外で流します。
- `DAYSHIRUBE_PIPE_DEBUG=1` で、管を通った要求と答えの頭をテストの標準エラーに出します。
