# 本体のコードの分け方

> 対象: 本体 1.1.0 以降
> 最終更新: 2026-12-22
> 変更履歴: 2026-12-22 ブラウザテストの様子をチャットに映す `tests/browser-watch.cjs` を追加
> 変更履歴: 2026-12-22 構文・単体・ブラウザの試験をまとめて流す `tests/verify.py` を追加
> 変更履歴: 2026-12-22 ポートを開けないサンドボックスの中でブラウザテストを流す仕組み（`tests/pipe-fixture.cjs`・`tests/pipe_server.py`）を追加
> 変更履歴: 2026-12-21 スマホの閉じる（`mClose`）を足し、手書きの×を共通部品にそろえた。切り替えボタン（`segBar`）・閉じるボタン（`closeBtn`）・短い日時（`uiStamp`・`uiClock`）・棒（`barLine`）・空の表示を共通部品にした
> 変更履歴: 2026-12-20 読み込み中の表示（`loading.js`・`loading.css`）を追加
> 変更履歴: 2026-12-20 開発版のアプリ（DayShirube Dev）の作り方を追加
> 変更履歴: 2026-12-16 スマホ登録の試験で起動中のアプリとの競合を避ける手順を追加
> 変更履歴: 2026-12-12 共通の動き（`motion.js`・`motion.css`）を追加
> 変更履歴: 2026-12-09 スマホのメモ参照・パックの下タブのテストも一時ワークスペースで動くようにした
> 変更履歴: 2026-12-06 Windows・WSL・Linux デスクトップの通知部品を追記
> 変更履歴: 2026-12-06 Windows インストーラー・更新確認・サーバー終了管理を追加
> 変更履歴: 2026-12-06 Windows 単体版の WebView2 ランチャーを追加
> 変更履歴: 2026-12-05 チャットの生成 UI（`chat-widgets.js`・`chat-inline.js`・`docs-widgets.js`・スマホの `inline.js`）を追加
> 変更履歴: 2026-12-05 公式パックの値の宣言・保存・編集画面を追記
> 変更履歴: 2026-12-05 着せ替えの派生のカタログ取得と、配布候補の画面を追記
> 変更履歴: 2026-12-05 コード派生の3者マージと解消案の検証を pack_code_merge.py に分けた
> 変更履歴: 2026-12-05 使い方（guide.js・app/guide/ja/*.md）と、その写真の撮り直し（tests/guide-shots.browser.cjs）を追加
> 変更履歴: 2026-12-05 スマホのメモでも @メンバー・タスク・テンプレート・コメント・版の履歴（memo-host.js）
> 変更履歴: 2026-12-05 メモ帳の版の履歴とコメント（memo-history.js・tools/memo_versions.py）を追加
> 変更履歴: 2026-12-05 メモ帳の @メンバー・タスク・テンプレート（memo-refs.js）を追加
> 変更履歴: 2026-12-05 PC のアイコンの説明を tooltip.js にまとめた
> 変更履歴: 2026-12-03 部品にお知らせの1行（notice）と確認番号（pairCode）を追加
> 変更履歴: 2026-12-03 プロジェクト管理・Wiki・チーム運営・家計簿のブラウザテストの実行方法を追記
> 変更履歴: 2026-12-03 チケット管理パックの名称を更新
> 変更履歴: 2026-12-02 部品（DSUI）を本体の画面でも読む（`ui-host.js`）。2026-12-01 セキュリティ確認パックの定期取得を追加
> 変更履歴: 2026-11-30 ブラウザテストの起動手順、bot からチャットへの依頼を追加

## 結論

- **画面は `app/js/` の機能ごとのファイル**、サーバーと CLI は `tools/`（`tasks.py` の中身は `tools/parts/` の機能ごとのファイル）。1つのファイルに機能を足し続けない。
- 「12/21 09:05」のような短い日時は `app/js/core/i18n.js` の `uiStamp(秒か Date)`、時刻だけなら `uiClock()` を使います（PC・スマホ共通。表示言語に合わせる）。
- 画面文言の翻訳は `app/js/core/i18n.js` の `tr()` と `app/js/locales/en.js` を使います。英語で数が1のときの言い方は、訳の表に `原文#one` のキーで足します（`tr()` が `count` が1のときに先に探す）。PC・スマホは `data/ui.yaml` の言語を共有します。初回案内は `tools/onboarding.py`、スマホの端末登録は `tools/remote.py` で言語を選びます。画面操作の状態は ID や属性で判定します。
- 新しい機能は、①当てはまる `app/js/features/*.js` に足すか、②新しいファイルを作って `index.html` に1行足す。
- 拡張に見せるものは `window.Bridge`（`app/js/core/extensions.js`）だけ。名前の一覧は `docs/extension-api.json` で、消すと `tests/test_extension_contract.py` が失敗する。ここを変えるときは拡張 API の版と CHANGELOG を見る。

## 画面（app/）

ビルドしない素の JS。`index.html` に書いた順に読み込む。ファイルの直下の `const` / `function` は全ファイルで共有する（1つの大きなファイルを分けた形）。後のファイルで定義したものを、読み込みの途中（ファイルの直下）で呼ばない（関数の中から呼ぶのはよい）。

CSS の色は変数（`--page`・`--ink`・`--accent` など）で書き、着せ替えに従わせる。文字の大きさは `font-size: calc(13px * var(--fs, 1))` の形で書く（設定の「文字の大きさ」。`look.css`）。画面全体の `zoom` は `100vh` やポップアップの位置がずれるので使わない。

| フォルダ | ファイル | 役割 |
|---|---|---|
| `js/human/` | `model.js`・`viewer.js` | 採寸値に合わせた人体モデルと WebGL 描画。ボディメイクの画面を開くと読み込む。素材は `app/assets/human/`、生成手順は `tools/human_assets.py` |
| `js/core/` | `base.js` | データの読み込み（`D`）・ユーティリティ・データ整形（`TASKS` など）・状態（`state`） |
| | `math.js` | Markdown の数式（marked の拡張と KaTeX。PC・スマホ共通） |
| | `md-footnotes.js` | Markdown の脚注（marked の拡張。PC・スマホ共通） |
| | `md-anchors.js` | チャット・メモ帳（編集中も）・スマホの `[文字](#見出し)` で、アドレスを変えずにその見出しへ移動する（PC・スマホ共通）。PC は見出しにマウスを乗せるとリンクのコピーのボタンを出す |
| | `code-highlight.js` | コードブロックの色分け（highlight.js。PC・スマホ共通） |
| | `md-cjk.js` | 日本語に接する太字・斜体（marked の拡張。PC・スマホ共通） |
| | `md-mark.js` | `==マーカー==`（marked の拡張と編集画面の表示。PC・スマホ共通） |
| | `icons.js` `parts.js` | アイコンと、タスクカード・バッジ・お知らせの1行（`notice`）・確認番号（`pairCode`）などの部品。1つを選ぶ切り替えは `segBar(属性名, [[値, HTML, 追加の属性]], 今の値, { label, cls, cycle })`（描き直さずに選択だけ移すときは `segSelect()`）、閉じる・たたむ（×）は `closeBtn(属性, { cls, escKey, submit, label, tip })` を使い、手書きしない。スマホ（m.html）のシートや知らせの×は `mClose(属性, 文言)`（`js/mobile/mobile.js`）。札・タブ・入力欄の中の小さい×（外す・クリア）は `xBtn(属性, 文言, cls)`、スマホは `mX(属性, 文言)`。単独の外す×は `closeBtn(属性, { label: "外す" })`。検索欄の標準の×は `ui-parts.css` で同じ形にしている。文字の「閉じる」「キャンセル」だけのボタン列は `askActions(null, { cancel: tr("閉じる"), cancelAttrs })`。パックでは `DSUI.seg` を使う。割合の棒は `barLine(%, { tone, color, marks, slim, cls, title })`（標準 8px・`slim` は 4px。`tone` は `warn`＝注意・`crit`＝限界・`good`＝達成）。空の表示は、画面や一覧が丸ごと空なら `DSUI.empty({ icon, title, body, button })`、カードの中なら `class="ds-empty-line"` の1行。破線の枠は物を置ける場所だけに使う。見た目は `app/ui-parts.css` |
| | `actions.js` | API（`api()`）・ダイアログ（入力は `ask()`、はい／いいえは `askOk()`、自前のダイアログの下のボタン（キャンセル＋登録・保存など）は `askActions()`（`ask-actions.js`。スマホと共通）。ブラウザの `confirm()` は使わない）・状態の変更・データの差し替え（`apply()`） |
| | `drawer.js` | 右の詳細パネル（タスク・人・資料） |
| | `notify.js` | 予定の通知 |
| | `router.js` | 画面の切り替え（`VIEWS`）・描画・サイドバー |
| | `ui-host.js` | 部品（`DSUI`。`app/pack-ui.js`・`app/ui-parts.css`）を本体の訳・知らせ・確かめるにつなぐ。標準パックは本体の内部を直接呼ばず `DSUI` を使う（`docs/packs.md` の「部品（pack-ui）」） |
| | `pack-frame.js` | PC・スマホ共通のパックの窓口。送信元の枠、有効なパックと権限を確認し、記録の保存と配色を共通化する |
| | `extensions.js` | 個人の拡張の読み込みと `window.Bridge` |
| | `tooltip.js` | PC の共通ツールチップ。アイコンの説明は `data-tip="操作名\|説明"` を優先し、無ければ `title` や `aria-label` を使う |
| | `guide-runner.js` | チャットの案内（`guide`）で場所を光らせ、横に説明を出す。本体の画面と、パックの枠の中（`tools/packs.py` が足す）の両方で動く。本体からは `guideRunner.run`、枠の中へは `postMessage` |
| | `screen-act.js` | チャットの AI が右パネルの画面を読む（番号付きの行）・押す・入力する。`guide-runner.js` の探し方を使う。パックの枠の中にも足す（`postMessage` の `act` / `actResult`） |
| | `act-show.js` | AI の画面操作を本人に見せる（ポインター・文字の入力・入れた内容の確認）。`screen-act.js` から使う。押す・保存する処理は持たない |
| | `screen-author.js` | 保存が AI の画面操作によるものか本人のものかを見分け、AI の分だけ `api()` に `X-Screen-AI`（会話のジョブ）を付ける。本人が押すかキーを打つと消える |
| | `loading.js` | PC・スマホ共通の読み込み中の表示。`loadingShape("形")` が、届く中身の形の枠を返す。描き直しても点滅させない時計合わせ、画面全体で1つの光、枠から中身への切り替えもここ（見た目は `loading.css`）。画面いっぱいや一覧にはこれを使い、1行だけの場所は `tr("読み込み中…")`（`motion.js` が回る印を付ける）のまま |
| | `motion.js` | PC・スマホ共通の動き。人が開け閉めした折りたたみ（`details`）の高さ、タブ（`.seg`・`.set-nav` など）の選択の玉の移動と中身の横からの出方、スマホの押した波紋、数字の回転（`motionRoll`）、トーストの重なり（`motionToastStack`）、流している返事の新しい文字のふわっと表示（`motionTextTail`）、「読み込み中…」だけの要素への回る印。スマホのチャット（`js/mobile/chat.js`）も同じ動きを使う。左のメニューの選択の印は `motionSlideTo`（transform だけの動きで、次の画面を作っている間も止まらない）。画面の切り替え（View Transitions）はぼかしを使わない（WebKit で重いため）。見た目は `app/motion.css`。新しい動きはここに足し、OS の動きを減らす設定では止める |
| | `nav-keys.js` | どのキーがどの画面を開くか。一度付いたキーを固定する（`data/ui.yaml` の `nav_keys`） |
| | `boot.js` | キー操作・イベント・起動（最後に読む） |
| `js/mobile/` | `mobile.js`・`chat.js`・`day.js`・`task.js`・`memo.js`・`doc.js`・`update.js`・`cache.js` | スマホの画面（`m.html`・`mobile.css`）。PC の画面の部品は使わず、これだけで完結。`mobile.js` は土台（API・知らせ・下から出るシート・描画）と今日タブ、`chat.js` はチャット、`day.js` は今日の予定の計算（固定会議・作業できる時間・今の時間帯）、`task.js` はタスクの行と詳細、`memo.js` はメモ、`doc.js` は資料タブ（一覧・検索）と資料を読むシート（チャット・タスクのリンクから）、`update.js` は本体の新しいコードへの切り替え待ちの知らせ、`cache.js` は端末に覚えておく控え（開いたらすぐ出し、裏で取り直す。いちばん先に読む）。`mobile.js` のあとに `update.js` を読む。例外として、生成 UI・注記・タスクの札は PC と共通の `js/features/chat-widgets.js`・`chat-inline.js`・`chat-widgets.css` を読み、スマホで違うところだけ `inline.js` が `CIN_HOST` で差し替える（スマホの入口で通すファイルは `tools/remote.py` の `ALLOW_GET`） |
| | `nav.js`・`pack.js` | 下タブの選択・並べ替えと「その他」、利用中のパックの隔離枠とスマホ側の窓口 |
| `js/views/` | `today.js` `today-actual.js` `today-worklog.js` `week.js` `calendar.js` `long.js` `board.js` `projects.js` `people.js` `retro.js` `timeline-edit.js` | タスク管理の画面 |
| `js/features/` | `settings-integrations.js` `settings-remote.js` `chat.js` `claude.js` `toolbox.js` `launcher.js` `docs.js` `docs-embed.js` `docs-export.js` `docs-word.js` `docs-word-math.js` `doc-shot.js` `code-view.js` `ai-edits.js` `code-notes.js` `memo.js` `recorder.js` `minutes.js` `start.js` `guide.js` `guide-scenes.js` `guide-search.js` `apps.js` `pc.js` `pc-disk.js` `bots.js` `bots-home.js` `bots-approve.js` | 機能ごとのまとまり（`claude.js` は AI エージェントの利用状況、`agent-setup.js` は AI の接続の確認（引き出し）、`settings-ai.js` は設定 → AI、`start.js` は「はじめに」、`guide.js` は「使い方」（本文は `app/guide/ja/<章>.md`）、`apps.js` は PC に入っているアプリ、`pc.js` は PC の状態） |

画面を足すとき（本体）:

1. `js/views/<名前>.js` か `js/features/<名前>.js` を作り、`function viewXxx() { return "…HTML…"; }` を書く。
2. `index.html` の `router.js` より前に `<script src="js/…">` を足す。
3. `router.js` の `VIEWS` に `xxx: viewXxx` を、`index.html` のサイドバーにリンクを、`boot.js` の `NAV_KEY_LIST` にキーを足す。

## サーバー・CLI（tools/）

| ファイル | 役割 |
|---|---|
| `tasks.py` | 入口: ワークスペースの決定・定数・CLI（`main`）。`parts/` を番号の順に同じ名前空間へ読み込む |
| `parts/NN_*.py` | `tasks.py` の中身を機能ごとに分けたもの（下の表）。どのファイルの関数・定数も、ほかのファイルからそのまま使える |
| `pack_lint.py` | `pack check` の止めない助言（CSS・`<style>` で文字の大きさを px のまま書いた所。`fs-fixed` の行は除く） |
| `pack_community.py` | パックの相談、共有フォルダ、対応版の確認、設定の取り込みと復元。画面は `app/js/features/pack-community.js`、設定の選択と見本は `pack-ideas.js`。 |
| `pack_remix.py` | 改造版（枠の中のパックの独立した写し）の作成、元の更新の取り込み、公開してよいかの確認。更新の確認・復帰は、コード派生と受け取ったパックも `merge_any`・`undo_any` から振り分ける。画面は `app/js/features/pack-remix.js`。 |
| `pack_code_fork.py` | 自分用コード派生の作成、取り込む版の照合・点検・入れ替え、前の版への切り替え。マイパックの操作は `app/js/features/pack-code-fork.js`。 |
| `pack_code_merge.py` | 3者マージ、競合した3つの版の表示、選んだ解消案の検証。版の選択とAIからの提案の確認は `app/js/features/pack-code-resolve.js`。 |
| `pack_catalog.py` | カタログから着せ替えの元と派生を取得・照合し、点検した一式を配置する。`app/js/features/pack-catalog.js` が追加・更新・配布候補の確認を扱う。 |
| `pack_customize.py` | 公式パックの `customize` の点検と、値の派生の読み込み・保存。編集画面は `app/js/features/pack-customize.js`。 |
| `codeview.py` | 資料の画面のコード: Git の変更（最後のコミットから）・履歴・コミットごとの差分（読むだけ） |
| `codenotes.py` | コードの構造（アウトライン）と、AI が書く説明（ファイルの役割・フォルダの責務。`.bridge/code-notes/` に残す） |
| `ai_edits.py` | AI（Claude Code）の会話ごとの変更: 直したファイル・会話の前と今・1回ごとの差分（`~/.claude` を読むだけ） |
| `codex_stats.py` | AI エージェントタブの Codex 側（`~/.codex` の記録の集計） |
| `onboarding.py` | 「はじめに」の手順と、済んだかどうかの判定 |
| `security_watch.py` | 編集サーバーが登録済みの公開部品をOSVに定期照会し、取得結果と次回・再試行の予定を保存する |
| `installed_apps.py` | 画面の「アプリ」: PowerShell または macOS のアプリバンドルから一覧を取得し、前回からの変化を記録する |
| `pc_health.py` | 画面の「PC」の状態と操作。Windows/WSL では PowerShell・powercfg・`.wslconfig` を使う |
| `pc_health_mac.py` | macOS の CPU・メモリ（プレッシャー・圧縮・スワップ）・熱・ディスク・起動してからの日数・プロセス・電源を読み、電源設定やアクティビティモニタを開く |
| `pc_ai.py` | PC の状態の「AI・Bridge が使っている分」。Claude Code・Codex・serve とその子孫のプロセスを ps で集める（macOS・WSL 共通） |
| `pc_watch.py` | PC の状態の「見張る」。数十秒のあいだ CPU を数秒おきに測り、推移と重かったプロセスを返す |
| `pc_disk.py` | PC の「ディスク」。大きいフォルダを `du` の並列で測り、種類と片付け方の目安を付ける（読むだけ。`/api/pc/disk`） |
| `pc_tidy.py` | ディスクの片付け。残しておく場所・週1回の測定と通知・消す前の点検（`tasks.py disk`。消さない） |
| `pc_running_mac.py` | PC の状態の「アプリ別」（macOS）。動いているアプリごとのメモリ・CPU と、アプリの終了（NSRunningApplication の terminate） |
| `pc_startup.py` | PC の状態の「ログイン時に起動するもの」。macOS の LaunchAgents・ログイン項目、Windows のスタートアップ（読むだけ） |
| `autostart_mac.py` | Mac の自動起動（launchd の LaunchAgent）の登録・解除・状態。`autostart.sh` が Mac のときに呼ぶ |
| `google_calendar.py` | Google カレンダーの予定を読み取り、時間割の枠を書き出し（`push_day`。Bridge の印の付いた予定だけを作り直す）、書き込みの権限での認証（`authorize`）をし、ノート・資料の紐づけをローカル保存する（`/api/google-calendar`、`app/js/features/google-calendar.js`、`calendar-links.js`） |
| `codex_setup.py` | Codex の公式の単体版を入れる・状態を見る |
| `cli_updates.py` | AI の CLI の版を1日1回比べて知らせ、入れ方に合った方法で更新する（画面は `features/cli-updates.js`。`docs/agents.md`） |
| `deps.py` `deps_watch.py` | 使っている部品の版と脆弱性を調べて上げる。`deps_watch.py` は部品の中の部品・draw.io・配布版に同梱する Python などを調べる。対応不要と確かめた告知は `deps_reviewed.json`（`docs/release.md`） |
| `launcher_apps.py` | ランチャー: スタートメニューのアプリを探す |
| `folder_pick.py` | フォルダを足す（資料庫・作業フォルダ）: OS のフォルダを選ぶ画面と、よく使う場所（クラウドの同期フォルダ）の候補（`/api/folders` の `pick`・`places`） |
| `windows_setup.py` `start.sh` | デスクトップから開く（Windows 側のショートカット） |
| `windows_app.py` `windows_desktop/DayShirube.cs` `windows_desktop/StartupCover.cs` | Windows 単体用 ZIP と専用ウィンドウの `DayShirube.exe`。`first_run.py --desktop` でサーバーを裏で起動し、起動確認後に WebView2 で同じ画面を開く |
| `mac_app.py` `mac_desktop/DayShirube.swift` | Mac の `DayShirube.app`。Swift の窓（WKWebView）が同梱の Python で `first_run.py --from-app --window` を動かし、出てきたアドレスを開く。組み立て・署名・DMG は `mac_app.py`（`mac_desktop/DayShirube.entitlements` はマイクの権限） |
| `windows_installer.py` `windows_desktop/DayShirube.nsi` | Windows のユーザー単位のセットアップ、ファイルの入れ替え、アンインストール |
| `update_notice.py` | Windows 版と配布 ZIP で新しい版を、Git の作業コピーで安全のための更新を調べ、Mac 版と同じカードで知らせる（入れ替えはしない。ボタンはリリースのページを開くか、`git pull` をコピーする） |
| `windows_desktop/WindowsUpdate.cs` | Windows の安定版リリース確認と、SHA-256・署名の照合を伴う更新 |
| `extensions.py` | 個人の拡張（一覧・静的ファイル・`api.py` の呼び出し・雛形） |
| `extension_approval.py` | 拡張のコードを、本人が許可した中身のときだけ動かす |
| `screen_caller.py` | 承認・保管庫などの呼び出しが、画面からか別のプログラムからかを見分ける（Mac） |
| `protected_files.py` | AI のチャットに編集させない・確認させる管理用のファイル |
| `extension_check.py` | 更新後の点検（拡張が頼る本体の名前が無くなっていないか） |
| `core_edits.py` | 配布版の本体を直接直したファイルの控え |
| `release.py` | 版・ZIP の作成・更新・巻き戻し |
| `agents.py` | チャットでつなぐ AI（Codex など）のアダプタ |
| `claude_setup.py` | Claude Code の CLI を探し、`claude auth status` で本人のログイン状態を確認する |
| `claude_accounts.py` | 追加した Claude Code 接続（アカウント）の一覧・追加・名前の変更・外す。接続ごとの設定フォルダ（`CLAUDE_CONFIG_DIR`）と起動時の環境 |
| `setup.py` | ワークスペースの作成・リンク・Windows 側の起動まわり |
| `terminal.py` | 右パネルのターミナル: 疑似端末（pty）でログインシェルを動かし、出力をためて画面に渡す（`/api/terminal`）。シェルは serve とは別の常駐プロセス（番人。利用者だけのソケットで serve から取り次ぐ）が持ち、serve が起動し直しても続く。この PC の画面からだけ（serve の `_term_ok`。スマホ・Cloud の入口は通さない） |
| `web_fetch.py` | 右パネルの Web: ページを1つ取り、埋め込めるか（X-Frame-Options・CSP）と本文を返す（`/api/web`）。PC の内側のアドレスへは取りに行かず、内側への転送も断る。この PC の画面からだけ |
| `remote.py` | スマホから外で開くための入口（端末の登録と鍵・スマホの画面と API だけを serve に通す）。serve とは別のプロセス |
| `webpush.py` | スマホへの通知（Web Push）。予約（パックの窓口 `notify.at`）を時刻に送る。中身の無いプッシュと VAPID（P-256 の ES256 を標準の Python で計算）。受け取りは `app/sw.js`、登録・試しは入口の `/api/push/*` |
| `server_text.py` | サーバーが自分で書く短い文（OS とスマホの通知・計画の下書き）の10言語の表。`say(言語, "日本語", n=3)` で引く。新しい通知の文面もここに足す |
| `phone_waiting.py` | 会話の許可待ち・完了・失敗をスマホに知らせる条件と、スマホの「今日」の「あなた待ち」の一覧（`/api/chat-waiting`）。送るのは `webpush.py`、画面は `app/js/mobile/waiting.js` |
| `apppush.py` | スマホアプリ（iOS）への通知。アプリが作った鍵で文面を暗号化し（`chacha20poly1305.py`。RFC 8439 を標準の Python で）、DayShirube Cloud の `/push/send` に PC 用の鍵で送る（Cloud が APNs に渡す。Cloud にも Apple にも文面は読めない）。登録は `webpush.py` と同じ `push_subs.json`（`kind: apns`）。Cloud につないでいない PC からは送らない |
| `cloud_link.py` | PC から DayShirube Cloud の入口に WebSocket でつなぎっぱなしにする（コードでの結びつけ・PC 用の鍵の保管・つなぎ直し）。受け渡しは `relay_link.py` の部品を使う |
| `relay_link.py` | PC から外向きにつなぐ最小限の WebSocket と、届いた依頼を `remote.py` に渡す受け渡し・つなぎ直し（`cloud_link.py`・`slack_link.py` が使う。Azure Relay でつなぐ方法は外した） |
| `bots.py` `slack_link.py` | AI bot（定義・いつ動くか・読むだけの実行・受信箱・案の承認）と、その Slack の出入り口（Socket Mode。`docs/bots.md`） |
| `spare_queue.py` | 空いたらやる（余りそうな週の枠で、読むだけの仕事を動かす。`docs/spare.md`） |
| `chat_requests.py` | AI 間の依頼と結果をローカルの SQLite に保存する |
| `pcsync.py` | PC 間の同期（ワークスペースの Git の取り込み・送り出し・競合の検出・状態）と、PC ごとのパスの読み替え（`local_path`。`data/local.yaml`） |
| `hooks/` | Claude Code のフック |

`tools/parts/` の分け方:

| ファイル | 中身 |
|---|---|
| `01_load.py` | データの読み込み・営業日・時間の計算 |
| `02_summary.py` `03_check.py` | サマリ（`tasks.py summary`・フック）・整合性チェック |
| `04_payload.py` | 画面のデータ（`data.js`）の出力 |
| `05_folders.py` | 作業フォルダ・資料庫の連携（scan・sync・new-folder・new-project・new-topic） |
| `06_status.py` `08_task_edit.py` | 状態の変更・時間割の編集・タスクの編集（外部チケットはチケット管理パック `packs/engineer/`） |
| `09_load_report.py` `10_retro_weekly.py` | 負荷・会議での報告・ふりかえり・週報 |
| `11_recurring_backup.py` | 定常タスク・Git の自動バックアップ |
| `12_docs.py` `13_launcher.py` `14_memo_minutes.py` | 資料・ランチャー・メモ帳・議事録 |
| `15_claude.py` `16_chat.py` `17_icons.py` | AI エージェントタブ（Codex・はじめに も）・チャット・アイコン |
| `18_serve.py` | 編集モードのサーバー（HTTP の入口） |
| `37_start_projects.py` | 初回設定のプロジェクト・作業先・最初のタスクの一括登録と再開情報（画面は `start.js`・`start-look.js`・`start-projects.js`・`start-ai.js`） |
| `26_pcsync.py` | PC 間の同期を、自動コミット（送り出し）・serve（起動時と数分おきの取り込み）・`tasks.py pcsync` につなぐ。パスの読み替え `local_path` |
| `27_bots.py` | AI bot を serve の裏の実行（30秒ごと）・`/api/bots`・`tasks.py bots`・Slack の DM への返事につなぐ（中身は `tools/bots.py`・`tools/slack_link.py`） |
| `38_spare_queue.py` | 空いたらやるを serve の裏の実行（1分ごと）・`/api/spare`・`tasks.py spare` につなぐ（中身は `tools/spare_queue.py`） |
| `28_chat_requests.py`・`app/js/features/chat-requests.js`・`chat-delegate.js`・`chat-delegate-card.js` | チャットと bot の依頼を登録・起動し、両側に状態と結果を表示する。分担した全件の結果がそろったら、依頼元の会話を再開するか bot でまとめる。AI の返事の ```delegate は依頼カードにし、本人が押したときだけ新しいチャットに頼む |
| `25_habits.py` | 習慣の記録（`profile.yaml` の `habits`。時間割の過ぎた枠から、やった日・時間・連続を出す。`data.js` の `habits`・`tasks.py habits`） |
| `24_search.py` | 横断検索（チャットの会話・メモ・議事録・日々の計画・資料の本文。`/api/search`・`tasks.py search`。本文は更新日時ごとにメモリに覚える） |
| `23_gcal_push.py` | スマホのカレンダーの「メモ …」の予定をメモ帳に取り込む（`gcal_memo_take`。`preferences.gcal_memo`）。時間割を Google カレンダーへ書き出す（`tasks.py gcal`・`/api/google-calendar/push`・serve の裏で1分ごと。`preferences.gcal_push`） |
| `19_plan_notify.py` | 計画の通知（serve の裏で30秒ごと）。`tools/osnotify.py` が Windows・WSL の `wintoast.py`、macOS の `macnotify.py`、Linux の `linuxnotify.py` を選ぶ。Claude Code の完了フックも同じ送り先を使う。Windows のバナーは `DayShirubeNotification.cs` が出し、通知センターにはリンク付きの履歴を保存する |
| `app/js/features/chat-preview.js` | チャットのコードのプレビュー（図・HTML・SVG・Markdown・表） |
| `app/js/features/chat-toc.js` | 見出しの多い長い返事の先頭に、折りたたんだ目次を付ける（PC・スマホ） |
| `app/js/features/chat-doc.js` | チャットの横に資料を並べる（資料のビューアを右の列に置く・会話のフォルダの資料を選ぶ「📄 資料」） |
| `app/js/features/chat-panel.js` | チャットの右パネル（右の列のタブ・新しいタブの「開く」画面・フォルダ・変更）。見た目は `app/chat-panel.css` |
| `app/js/features/chat-terminal.js` | 右パネルのターミナル（xterm.js を初めて開くときに読み込む。タブを切り替えても動き続ける）。サーバーは `tools/terminal.py` |
| `app/js/features/chat-web.js` | 右パネルの Web（行き来の履歴・アドレス欄・埋め込めないサイトは本文だけ・検索はブラウザで）。出典の「右で開く」もここ。サーバーは `tools/web_fetch.py` |
| `app/js/features/chat-web-native.js` | Mac アプリの窓の中でだけ動く。右パネルの Web を、アプリが重ねる本物のページ（2枚目の WKWebView）で出すため、位置・操作・タブの一覧を `dsWeb` でアプリへ送り、`DayShirubeHost.webEvent` を受ける（`tools/mac_desktop/DayShirube.swift`） |
| `app/js/features/chat-side.js` | チャットの左の会話一覧をたたむ・チャットの高さ |
| `app/js/features/chat-scroll.js` | チャットのスクロール位置を保つ（一番下なら下に付いたまま・上で読んでいたら見ている行を保つ。送信で下へ戻る） |
| `app/js/features/screen-refresh.js` | 議事録・スキル・ルール・「スマホから開く」を、開いたときと窓に戻ったときに裏で読み直す。読み直しボタンは置かず、画面を足すときは `SCREEN_REFRESH` に1行足す。外から取り直す・測り直す操作だけ、共通の `DSUI.refresh`（アイコンだけ）を置く。失敗したときのボタンの文言は「再試行」 |
| `app/js/features/last-value.js` | 前回の値をすぐ出す（PC・チャット・AI エージェント。ブラウザに覚えて、裏で取り直す） |
| `app/js/features/voice-key.js` | どこでも `M` で音声入力（チャットは入力欄、ほかは検索欄へ） |
| `app/js/features/search-all.js` | 横断検索（上の検索欄で Enter。結果を中央のドロワーに出し、押すと会話・メモ・資料へ移る。タスクは画面側で探す） |
| `app/js/core/key-hints.js` | `f` で押せるものに文字を出して押す。本体とパックの枠の両方で動く（枠には `tools/packs.py` が差し込む） |
| `app/js/core/key-move.js` | 矢印で動く枠。`key-hints.js` の `collect` で押せるものを集め、いちばん近いものへ移す。本体とパックの枠の両方で動く |
| `app/js/features/key-actions.js`・`command-palette.js` | `Shift`・`Alt` のキーと、`Ctrl/⌘+K` の名前で探す画面 |
| `app/js/features/keys.js` | ショートカットキーの一覧（キーボードの絵） |
| `app/js/features/seg-keys.js` | ← → で画面の上の切り替え（種類別 ／ プロジェクト別 など）を動かす |
| `app/js/features/sidebar-resize.js` | サイドバーの幅をドラッグで変える（ブラウザに覚える） |
| `app/js/features/doc-edit.js` | 資料の本文の編集（資料ビューアの「編集」。保存は `/api/md` の `save`） |
| `app/js/features/md-table.js` | Markdown の表（メモ帳・資料の編集の「書く」）。列幅のドラッグ（区切り行の `-` の数の比）・操作バー・最後のセルの Tab・タブ区切りの貼り付け。読む画面にも幅を当てる（`mdtPreview`）。スマホのメモ（`m.html`）でも読む。見た目は `app/md-table.css` |
| `app/js/features/memo-pages.js` | メモ帳のページの階層（front matter の `parent`）・パンくず・子ページ・リンク元・`[[タイトル]]` のリンクと `[[` の候補。見た目は `app/memo-pages.css`。サーバーは `tools/parts/14_memo_minutes.py`（親の検査・タイトル変更でリンクを直す・`move` で親だけ変える） |
| `app/js/features/memo-host.js` | `memo-refs.js`・`memo-history.js` を PC（`index.html`）とスマホ（`m.html`）の両方で動かす窓口 `MDX`（人・タスク・アイコン・知らせ・今開いているメモの違いを吸収） |
| `app/js/features/memo-refs.js` | メモ帳の `@メンバー`（`@` の候補・印）・本文のタスク ID の状態つきの印・「/」の「タスクにする」・テンプレート（組み込みと `data/memos/templates/`）。見た目は `app/memo-refs.css`。「/」のメニューには `mdbCreate({ items })` で項目を足す |
| `app/js/features/memo-history.js` | メモ帳の版の履歴（一覧・行の差分・この版に戻す）とコメント（ページ・本文の文字への印・返信・解決・「AI にレビュー」）。見た目は `app/memo-history.css`。サーバーは `tools/memo_versions.py`（`memo_action` の save・delete・comment と `GET /api/memo?history=1`・`?v=` から呼ぶ。AI のコメントは `tasks.py memo-comment` → `memo_versions.cli`） |
| `app/js/features/md-blocks.js` | 「/」のメニュー・情報パネル（`> [!NOTE]`）・展開（`> [!EXPAND]-`）・目次（`[TOC]`）。エディタは ProseMirror の飾り（decorations）で見せ、読む画面は `mdbPreview`。見た目は `app/md-blocks.css` |
| （学習ノート） | 学習パックへ移した（`packs/learning/server.py`。`docs/packs.md`） |
| `22_recordings.py` | 会議の録音・録画（`data/recordings/` への保存・一覧・古いものの片付け・WebM に長さを書く） |

- **読み込みの約束**: `tasks.py` が `parts/` を番号の順に `exec` する（1つのファイルを分けたのと同じ。画面の `app/js/` と同じ考え方）。ファイルの直下で、後の番号のファイルの関数を呼ばない（関数の中から呼ぶのはよい）。各ファイルの先頭に `from __future__ import annotations` を書く。
- **新しいまとまり**（例: Codex の集計、はじめに）は、ほかに頼らず単独で動くなら `tools/<名前>.py` のモジュールにして `import` する。`tasks.py` のデータや関数を広く使うなら `parts/` に番号を付けて足す。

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
- 英語の見本データとボタン名は `tests/guide-lang.cjs` の対応表で決まります。見本に日本語の文を足したら、ここにも足します。機能のテストは日本語のボタンを押すため、そこから集める写真は英語版に載せません。
- `english-screens` は、規約の本文（`harness.yaml`）・テンプレートの資料名・日付の見出しを、利用者のデータとして数えません。まるごと日本語のパック（`wardrobe`）は既定で飛ばします（`SKIP` で変更）。訳したら既定から外します。旅のしおりは、見本・保存した旅・編集欄・しおりの中まで `travel-english.browser.cjs` で確かめます（`PART=samples|trips`）。英訳は `app/js/locales/en-travel.js` にあり、同じ日本語でも本体と意味が違う言葉は `TravelModel.word()` が「旅:」で始まる鍵から読みます。
- スマホの Cloud の写真2枚（`mobile-pc-result`・`mobile-pc-files`）は、隣の `bridge-cloud`（`BRIDGE_CLOUD_REPO` で変更）のテストが撮ります。無ければ飛ばします。
- 写真の配置が変わったら、`scene` の `at` も直します（`docs/screens.md`）。

- テンプレートのワークスペースに架空の人・大枠・タスク・時間割（前の4営業日も）・メモ・ランチャーと、作業フォルダの資料（一時フォルダの `dayshirube-sample/projects/web`）を足し、別のポートの試験サーバーで開きます。今日・カレンダー・ボード・メンバー・メモ帳・ふりかえり・資料・ランチャー・チャット・パック・設定（見た目）・はじめに（ようこそ・完了・はじめの一歩）・PC・AI エージェント・スマホを撮ります。画面の時計は写す日の 10:40 に止めます（土日は直前の金曜）。
- サーバーは空のホーム（`HOME`）で動かし、自分の PC の AI の会話（`~/.claude`・`~/.codex`）を写しません。パックのカタログも読みません（ほかの人のパックを写さない）。
- PC（`/api/pc`）と AI エージェント（`/api/claude`）は、この PC の実際の状態と会話の記録を読む画面なので、ブラウザで API の答えを見本の値に差し替えて撮ります（`tests/sample-pc.cjs` と、スクリプトの `agentSample`）。画面が読む項目を変えたら、見本の値も合わせます。
- 撮ったあとは、写真に自分の情報が写っていないかを開いて確かめます。

### まとめて試す（`tests/verify.py`）

変えたファイルか試験の名前を渡すと、構文の確認と、関係する単体テスト・ブラウザテストを並行に流し、**失敗だけ**を数行で出します（全文はログのファイル）。`playwright-core`・テスト用 Chromium・試験サーバーは自分で用意します。サンドボックスの中で動きます。

```bash
python3 tests/verify.py app/js/features/chat-toc.js tools/agents.py   # 変えたファイル → 構文と、関係する試験
python3 tests/verify.py chat-list test_agents 'memo-*'                # 名前で選ぶ
python3 tests/verify.py --changed --list                              # 未コミットの変更すべてで、何が流れるかを見る
python3 tests/verify.py --outside                                     # サンドボックスの外で: 中では最後まで流せない試験をまとめて
```

- 関係する試験は、名前が同じものと、そのファイルを読み込むものです。1ファイル12件までで、流さなかった試験は名前を出します。
- 並行で落ちたブラウザテストは、1件だけでもう一度流します。2回目に通ったものは「不安定」と出します。
- 終了コード: 0 全部通った、1 失敗あり、2 確かめられなかったものがある（見つからない名前・足りない道具・ポートや端末が要るため流せない試験。名前を出します）。
- 試験サーバーの起動の指定（`--browser-pack` など）は、試験のファイルの先頭のコメントから読みます。新しい試験で指定が要るときは、そこに書きます。
- 試験には普段のワークスペースを渡しません。`BRIDGE_HOME` は、実行のたびに `template/workspace` から作る使い捨ての場所です（`tests/pack-browser-server.py` も、普段のワークスペースなら起動を断ります）。
- 試験の先頭15行のコメントに、必要なものを書けます。

| 書き方 | 意味 |
| --- | --- |
| `// Server: tests/docs-embed-server.py` | いつもと違う試験サーバーや、その起動の指定 |
| `// Setup: pack on skin-sumi --yes` | 始める前に、使い捨ての場所で動かす `tasks.py` のコマンド（1行に1つ） |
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
