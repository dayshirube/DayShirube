[← 本体のコードの分け方](../code-structure.md)

## 結論

- **画面は `app/js/` の機能ごとのファイル**、サーバーと CLI は `tools/`（`tasks.py` の中身は `tools/parts/` の機能ごとのファイル）。1つのファイルに機能を足し続けない。
- 「12/21 09:05」のような短い日時は `app/js/core/i18n.js` の `uiStamp(秒か Date)`、時刻だけなら `uiClock()` を使います（PC・スマホ共通。表示言語に合わせる）。
- 画面文言の翻訳は `app/js/core/i18n.js` の `tr()` と `app/js/locales/en.js` を使います。英語で数が1のときの言い方は、訳の表に `原文#one` のキーで足します（`tr()` が `count` が1のときに先に探す）。PC・スマホは `data/ui.yaml` の言語を共有します。初回案内は `tools/onboarding.py`、スマホの端末登録は `tools/remote.py` で言語を選びます。画面操作の状態は ID や属性で判定します。
- サーバーは日本語でエラーを返します。`api()`・`apiGet()` が `tr()` を通すので、その文を訳のファイルに足せば選んだ言語で出ます。文の一部で動きを分けるときは、訳される `e.message` ではなく `e.raw`（元の文）を見ます。
- 新しい機能は、①当てはまる `app/js/features/*.js` に足すか、②新しいファイルを作って `index.html` に1行足す。
- 拡張に見せるものは `window.Bridge`（`app/js/core/extensions.js`）だけ。名前の一覧は `docs/extension-api.json` で、消すと `tests/test_extension_contract.py` が失敗する。ここを変えるときは拡張 API の版と CHANGELOG を見る。

## 画面（app/）

ビルドしない素の JS。`index.html` に書いた順に読み込む。ファイルの直下の `const` / `function` は全ファイルで共有する（1つの大きなファイルを分けた形）。後のファイルで定義したものを、読み込みの途中（ファイルの直下）で呼ばない（関数の中から呼ぶのはよい）。

CSS の色は変数（`--page`・`--ink`・`--accent` など）で書き、着せ替えに従わせる。文字の大きさは `font-size: calc(13px * var(--fs, 1))` の形で書く（設定の「文字の大きさ」。`look.css`）。画面全体の `zoom` は `100vh` やポップアップの位置がずれるので使わない。

文字の大きさと角丸は、次の段階から選ぶ（`tests/test_css_scale.py` が `app/*.css`・`packs/` の CSS と、JS の中の `--fs` 付きの文字を調べ、外れた値を行番号つきで知らせる）。

| 文字（px） | 使う所 |
|---|---|
| 10・11 | 札・番号・時刻などの添え字 |
| 12・13 | 補足・一覧・ボタン |
| 14 | 本文・行の題名 |
| 16・18 | カードや節の見出し |
| 20・24 | 画面の題名・数字 |
| 28・36 | 1画面に1つの主役 |

| 角丸（px） | 使う所 |
|---|---|
| 6 | 札・小さい印 |
| 10（`--r-sm`） | ボタン・入力欄・カードの中の面 |
| 16（`--r`） | カード・吹き出し |
| 22（`--r-lg`） | 大きい面・画面を覆うパネル |
| 999 | 丸い札（正円は `50%`） |

4px 以下は細い棒や目盛りに使う。まわりの文字に合わせる `em` の指定はそのまま使ってよい。同梱パックも同じ段階を使う。パックだけは、時計・体重・表紙の題名のような1画面に1つの大きな表示に 44px 以上を使ってよい。旅のしおりや帳簿の書き出しなど、単独で開く書類の中は対象外。

`:has()` のあとに続く相手は、クラス・ID・属性で終える（`tests/test_css_has.py` が調べる）。`.a:has(.b) > *` や `.a:has(.b) h3` のように書くと、画面のどこかが変わるたびに、そのタグの全要素の見た目を計算し直す。長い会話では、返事が1文字増えるごとに数千要素になり、カクつく。

- タグしか無い相手には、親に変数を置いて渡す（`.a:has(.b) { --x: 1; }`・`.a h3 { grid-row: var(--x, auto); }`）か、クラスを付ける。
- `li + li`・`* + *`・`input:checked + span` のように、名前の無い要素どうしの並びで書かない（同じ試験が調べる）。どこかに1つあるだけで、チャットに1行足すたびに会話の半分近くを計算し直す。`li:where(:not(:first-child))`、間に別のタグが挟まるなら `p:where(:not(:first-of-type))`、選択の状態なら `input:where([type]):checked + span` と書く。パックの CSS も同じ。
- チャットの行では `:has(~ …)` や `:nth-last-child(1 of …)` で前後の行を探さない。後に返事がある行は `.older`、後に本人の発言がある行は `.answered` を使う（`js/features/chat-live-row.js` が描いたあとに付ける）。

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
| | `icons.js` `parts.js` | アイコンと、タスクカード・バッジ・お知らせの1行（`notice`）・確認番号（`pairCode`）などの部品。1つを選ぶ切り替えは `segBar(属性名, [[値, HTML, 追加の属性]], 今の値, { label, cls, cycle })`（描き直さずに選択だけ移すときは `segSelect()`）、閉じる・たたむ（×）は `closeBtn(属性, { cls, escKey, submit, label, tip })` を使い、手書きしない。スマホ（m.html）のシートや知らせの×は `mClose(属性, 文言)`（`js/mobile/mobile.js`）。印だけで伝わる操作は `iconBtn(…)` を使う。アイコンにするもの・文字を残すもの・部品の選び方・点検は [操作のボタン](icon-actions.md) で管理する。札・タブ・入力欄の中の小さい×（外す・クリア）は `xBtn(属性, 文言, cls)`、スマホは `mX(属性, 文言)`。単独の外す×は `closeBtn(属性, { label: "外す" })`。検索欄の標準の×は `ui-parts.css` で同じ形にしている。文字の「閉じる」「キャンセル」だけのボタン列は `askActions(null, { cancel: tr("閉じる"), cancelAttrs })`。パックでは `DSUI.seg` を使う。割合の棒は `barLine(%, { tone, color, marks, slim, cls, title })`（標準 8px・`slim` は 4px。`tone` は `warn`＝注意・`crit`＝限界・`good`＝達成）。空の表示は、画面や一覧が丸ごと空なら `DSUI.empty({ icon, title, body, button })`、カードの中なら `class="ds-empty-line"` の1行。破線の枠は物を置ける場所だけに使う。見た目は `app/ui-parts.css` |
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
| | `loading.js` | PC・スマホ共通の読み込み中の表示。`loadingShape("形")` が、届く中身の形の枠を返す。描き直しても点滅させない時計合わせ、画面全体で1つの光、枠から中身への切り替えもここ（見た目は `loading.css`）。`loadingWait(約束)` は、パックの画面で押したあとの待ちに何も出ていないとき、回る印と「読み込み中…」「保存中…」を出す（`pack-sdk.js` と `api()` が通す）。画面いっぱいや一覧にはこれを使い、エディタや地図など枠の形を出さない箱には `loadingNote(文)`（同じ札を箱の真ん中に置く）、1行だけの場所は `tr("読み込み中…")`（`motion.js` が回る印を付ける）のまま |
| | `motion.js` | PC・スマホ共通の動き。人が開け閉めした折りたたみ（`details`）の高さ、タブ（`.seg`・`.set-nav` など）の選択の玉の移動と中身の横からの出方、スマホの押した波紋、数字の回転（`motionRoll`）、トーストの重なり（`motionToastStack`）、流している返事の新しい文字のふわっと表示（`motionTextTail`）、「読み込み中…」だけの要素への回る印。スマホのチャット（`js/mobile/chat.js`）も同じ動きを使う。左のメニューの選択の印は `motionSlideTo`（transform だけの動きで、次の画面を作っている間も止まらない）。画面の切り替え（View Transitions）はぼかしを使わない（WebKit で重いため）。見た目は `app/motion.css`。新しい動きはここに足し、OS の動きを減らす設定では止める |
| | `nav-keys.js` | どのキーがどの画面を開くか。一度付いたキーを固定する（`data/ui.yaml` の `nav_keys`） |
| | `boot.js` | キー操作・イベント・起動（最後に読む） |
| `js/mobile/` | `mobile.js`・`chat.js`・`day.js`・`task.js`・`memo.js`・`doc.js`・`update.js`・`cache.js` | スマホの画面（`m.html`・`mobile.css`）。PC の画面の部品は使わず、これだけで完結。`mobile.js` は土台（API・知らせ・下から出るシート・描画）と今日タブ、`chat.js` はチャット、`day.js` は今日の予定の計算（固定会議・作業できる時間・今の時間帯）、`task.js` はタスクの行と詳細、`memo.js` はメモ、`doc.js` は資料タブ（一覧・検索）と資料を読むシート（チャット・タスクのリンクから）、`update.js` は本体の新しいコードへの切り替え待ちの知らせ、`cache.js` は端末に覚えておく控え（開いたらすぐ出し、裏で取り直す。いちばん先に読む）。`mobile.js` のあとに `update.js` を読む。例外として、生成 UI・注記・タスクの札は PC と共通の `js/features/chat-widgets.js`・`chat-inline.js`・`chat-widgets.css` を読み、スマホで違うところだけ `inline.js` が `CIN_HOST` で差し替える（スマホの入口で通すファイルは `tools/remote.py` の `ALLOW_GET`） |
| | `nav.js`・`pack.js` | 下タブの選択・並べ替えと「その他」、利用中のパックの隔離枠とスマホ側の窓口 |
| `js/views/` | `today.js` `today-actual.js` `today-worklog.js` `week.js` `calendar.js` `long.js` `board.js` `projects.js` `people.js` `retro.js` `timeline-edit.js` | タスク管理の画面 |
| `js/features/` | `settings-integrations.js` `settings-remote.js` `chat.js` `chat-folds.js` `chat-live-row.js` `chat-later.js` `claude.js` `toolbox.js` `launcher.js` `docs.js` `docs-embed.js` `docs-export.js` `docs-word.js` `docs-word-math.js` `docs-word-finish.js` `sheet-view.js` `number-origin.js` `doc-proof.js` `doc-shot.js` `code-view.js` `ai-edits.js` `code-notes.js` `memo.js` `recorder.js` `minutes.js` `start.js` `guide.js` `guide-scenes.js` `guide-search.js` `apps.js` `pc.js` `pc-disk.js` `bots.js` `bots-home.js` `bots-approve.js` | 機能ごとのまとまり（`chat-folds.js` はチャットの閉じた折りたたみの中身を開いたときに作る係。中身を描かない折りたたみには `data-chat-rows` を付ける、`claude.js` は AI エージェントの利用状況、`agent-setup.js` は AI の接続の確認（引き出し）、`settings-ai.js` は設定 → AI、`start.js` は「はじめに」、`guide.js` は「使い方」（本文は `app/guide/ja/<章>.md`）、`apps.js` は PC に入っているアプリ、`pc.js` は PC の状態） |

画面を足すとき（本体）:

1. `js/views/<名前>.js` か `js/features/<名前>.js` を作り、`function viewXxx() { return "…HTML…"; }` を書く。
2. `index.html` の `router.js` より前に `<script src="js/…">` を足す。
3. `router.js` の `VIEWS` に `xxx: viewXxx` を、`index.html` のサイドバーにリンクを、`boot.js` の `NAV_KEY_LIST` にキーを足す。
