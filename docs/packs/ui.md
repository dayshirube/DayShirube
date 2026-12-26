[← パック（職種や仕事ごとの機能のまとまり）](../packs.md)

### 部品（pack-ui）

画面の切り替えには `DSUI.tabs` を使います。6項目以上で用途ごとに分けるときは、`groups: [{label, values}]` に各分類の名前と項目の value を表示順に指定します。分類が2つ以上あり、すべての項目に分類があるときだけ、分類と画面を別々の丸い枠で表示します。5項目以下や未分類の項目があるときは、全項目を一組にして折り返します。

分類内の選択は部品が覚えます。画面を描き直して部品を作り直す場合は、同じ `Map` を `memory` に渡します。`onChange` と `set` は従来どおり画面の value を使います。別の分類の画面を直接開くには `set(value)` を使い、非表示のボタンを探さないようにします。

パックの画面は、本体と同じ見た目・動きの部品（`DSUI`）で作り、世界観をそろえる。**同じ部品を、枠の中のパックと標準パック（本体の画面の中で動く `packs/<id>/*.js`）の両方で使う。** `pack new` の雛形もこれを使う。

パックの CSS も、色は本体の変数（`--ink`・`--accent` など）で書き、文字の大きさは `font-size: calc(13px * var(--fs, 1))` の形で書く（設定の「文字の大きさ」に従う。枠の中へは `DSUI.theme()` が `--fs` を渡す）。大きさと角丸は本体と同じ[段階](../development/frontend.md)から選ぶ。書き出し・印刷用の画面は、好みに左右されないよう px のままでよい。

右下のチャットが枠に重なっている間は、隠れる高さが `--chat-room` に入り、`/pack-ui.css` がページの下にそのぶんの余白を足し、ダイアログ（`DSUI.dialog` と `<dialog>` の `showModal()`）をチャットの上の空きに収める。`DSUI.theme()` を呼ぶパックは何もしなくてよい。ページではなく中の欄をスクロールさせるパックは、その欄に `padding-bottom: var(--chat-room, 0px)` を書く。

```mermaid
flowchart LR
  ui["app/pack-ui.js（DSUI）<br>app/ui-parts.css（.ds-*）"]
  ui --> frame["枠の中のパック<br>/pack-ui.css が色と余白を足す<br>知らせ・確かめるは自前"]
  ui --> app["標準パック（本体の画面）<br>js/core/ui-host.js が本体の<br>訳・知らせ・確かめるにつなぐ"]
```

| 置き場 | 読み込み | 違い |
|---|---|---|
| 枠の中のパック | `<link rel="stylesheet" href="/pack-ui.css">`・`/pack-sdk.js`・`/pack-ui.js` | `DSUI.host` は `"frame"`。色・角丸・文字の大きさ（`--fs`）は `DSUI.theme()` で本体から受け取る（開いている間に本体の見た目が変わっても当て直す）。訳は、パックが `DSUI.translate` に表を渡したときだけ付く（[枠の中のパックを訳す](#枠の中のパックを訳す)） |
| 標準パック | 読み込み済み（`index.html`） | `DSUI.host` は `"app"`。`t()` は本体の訳（`app/js/locales/`）、`toast`・`confirm` は本体の知らせ・確かめる |

```js
await DSUI.theme();                                            // 本体の色（ライト・ダーク・着せ替え）・角丸・文字の大きさを当てる（本体の画面では何もしない）
const m = DSUI.month(el, { onChange: (ym) => … });              // ‹ 2026年11月 ▾ ›。押すと12か月の表
const p = DSUI.pick(el, { cap: "カテゴリ", items: [{ value, name, note, icon }], onChange });   // note・icon は省略可。見える見出しを省くときは label で読み上げ用の名前を付けられる
const s = DSUI.seg(el, { items: [{ value, label, icon }], onChange });  // 2〜4個の表示の切り替え（icon は省ける）
const tb = DSUI.tabs(el, { items: [{ value, label, count, icon }], onChange });   // 画面の中の大きな区切り（矢印キーで移る。icon は DSUI.icon の名前か <svg>）
const c = DSUI.chips(el, { items: [{ value, label, count }], multi: true, onChange });   // 絞り込みの札（1つ選ぶときは、もう一度押すと外れて null）
el.innerHTML = DSUI.empty({ title: "まだ本がありません", body: "書名で探して足します", button: { label: "本を足す", data: { act: "add" } } });   // 空のとき
el.innerHTML = DSUI.welcome({ title: "本棚を作る", body: "読んだ本を並べます。", buttons: [{ label: "本を足す", icon: "plus", data: { act: "add" } }], art: "<svg viewBox='0 0 480 320'>…</svg>",
  steps: [{ title: "探す", body: "書名か ISBN で" }, …] });     // まだ何も無いパックの最初の画面。挿絵はパックが持ち、図形に .wa-paper（紙）・.wa-ink・.wa-line（文字の線）・.wa-main・.wa-soft（主の色）などを付けると明暗と着せ替えに合う。順番があれば steps（番号つき）、なければ points（icon つき）。フォームの隣に置くときは stack: true。使っている画面の中の空の一覧は empty のまま
el.innerHTML = DSUI.iconButton("edit", "直す", { data: { act: "edit" } });   // 印だけで伝わる操作。名前は説明に出る（icon は DSUI.icon の名前か <svg>。id・tip・on（切り替え）・danger・disabled・cls も渡せる）。使い分けは docs/development/icon-actions.md
el.innerHTML = DSUI.closeButton({ data: { close: "" } });      // 枠の右上の×（閉じる）
el.innerHTML = DSUI.removeButton("東京を外す", { data: { del: "1" } });  // 札の中の小さな×（その1つを外す）
el.innerHTML = DSUI.refresh("取り直す", { data: { act: "reload" }, busy });   // 取り直すボタン（アイコンだけ。名前は説明に出る。busy の間は回る）。外から取る・測り直すときだけ置き、開けば新しくなる画面には置かない
el.innerHTML = DSUI.loading("cards");                          // 読み込み中。届く中身の形（rows 行・list 一覧・cards カード・photos 写真・stats 数字とグラフ・form 入力欄・doc 文章・lines 数行・area 地図や写真など大きな1枚）。2つ目に長くかかるときの文（既定は「読み込み中…」）。0.8秒を超えると回る印と文が付く。中身を入れると溶けるように替わる。枠を出さない待ち（保存など）は、`DayShirube.call` が0.6秒を超えると本体が自動で印を出すので、パックで作らなくてよい
DSUI.toast("記録しました", { undo: () => … });                  // 下に一言（元に戻す。kind: "warn" で注意・"err" で失敗）
if (await DSUI.confirm("消しますか？", { ok: "消す", danger: true })) …   // confirm() の代わり
const v = await DSUI.dialog({ title: "本を足す", ok: "足す", fields: [   // 入力つきの枠（prompt()・自前の dialog の代わり）。キャンセルは null
  { name: "title", label: "書名", required: true }, { name: "pages", label: "ページ", type: "number" },
  { name: "kind", label: "種類", type: "select", options: [{ value: "paper", label: "紙" }] }, { name: "own", label: "持っている", type: "check" }] });
// 欄は rows（textarea の行数）・mono（等幅）・hint・suggest（入力の候補）・disabled。{ row: [欄, …] } で横に並べる。枠は wide（幅を広く）・select（最初の欄の文字を選んでおく）・focus（最初に入る欄の name）
// 欄に min・max・step・maxlength・pattern を付けられる（決定のときにも確かめる）。{ group: "詳しく", open: false, fields: [欄, …] } は開閉できるまとまり（足りない欄があれば開いて入る）
// DSUI.dialog の type: "select" は共通メニュー（DSUI.pick）。矢印で候補を移動し、Enter で選ぶ。Esc はメニューだけを閉じる。onChange には従来どおり select 要素を渡す。
// type: "checks" は複数選ぶ欄（options から。値は選んだ value の配列。required なら1つ以上）
// more に confirm（確かめる文）と onMore: async (値) => … を渡すと、確かめてから onSave と同じく終わるまで待つ（「削除」の失敗も枠の中に出す）
// onChange(入力欄, 枠) は入力欄の change で呼ぶ。他の欄の値や disabled を更新できる。保存時は有効な欄の必須条件を確認する。
// onSave: async (値) => …  決定で保存まで待つ。失敗（throw）したら枠を開いたままエラーを出す。成功で閉じて onSave の戻り値を返す（保存中は Esc・外を押しても閉じない）
// cancel: false は「閉じる」だけでよい詳細表示で使う。
// saveAnd: { label, disabled, onSave } は追加の確定操作。通常の保存と同じ入力チェックを通してから onSave を呼ぶ。
// error: 開いたときから出すエラー（保存に失敗して開き直すとき、values に書いた値を渡す）。more: { label, danger } 左に置く別の操作（「消す」など）。押すと確かめずに { ...値, $more: true }
const key = await DSUI.ask({ title: "チケット番号", label: "番号", value: "PROJ-1", singleLine: true });   // 1つだけ書いてもらう（本体の ask() と同じ形）。キャンセルは null
el.innerHTML = DSUI.stepper({ value: 5, min: 1, max: 120, unit: "分前", data: { prefNum: "x" } });   // 数を増減する欄（− 値 ＋）。ブラウザの数の欄の代わり。押し終わってから change を1回
// label で包まない（label の文字を押すと − が押される）。見出しは div に書く。ui-parts.css が、どの画面でも数の欄の矢印を消し、スライダー・チェックを本体の色にする
await DSUI.copy(text, "申請文をコピーしました");                // コピーして一言（できたら true）
await DSUI.chat("この資料を整理して…", { title: "資料の整理" });   // AI に頼む。本体の画面では新しい会話で送る・枠の中では本人が確かめて下書きに入れる
if (!await DSUI.openTask("PROJ-1")) …                          // タスクを開く（無ければ false。枠の中は permissions: tasks）。DSUI.openDoc(絶対パス) は資料
```

本体の内部（`tr`・`esc`・`pd`・`iso`・`addDays`・`toast`・`askOk`・`copyText`・`chatOpenNew`・`openTask`・`openDoc` など）は版で変わるので、パックからは直接呼ばず、次を使う。

| 名前 | 中身 |
|---|---|
| `DSUI.version`・`DSUI.host` | 約束の版（今は 1。壊すときだけ上げて CHANGELOG に直し方を書く）・`"app"` か `"frame"` |
| `DSUI.t(文, { 名前: 値 })` | 画面の言葉。原文は日本語で書き、訳は `app/js/locales/` に足す（枠の中のパックは自分の `en.js` に足す） |
| `DSUI.translate?.({ en: {…} })` | 枠の中のパックの訳の表を渡す。詳しくは[枠の中のパックを訳す](#枠の中のパックを訳す) |
| `DSUI.esc`・`DSUI.locale()` | HTML に入れる文字のエスケープ（必ず通す）・日付や数の書式に使う言語（`ja-JP` など） |
| `DSUI.date` | `today()`・`iso(Date)`・`parse("YYYY-MM-DD")`・`addDays(日付, n)`（文字列なら文字列で返す）・`format(日付, 書式)`。画面に出す形は `md`（12/3）・`weekday(日付, "short"\|"narrow"\|"long")`（木）・`mdw`（12/3（木））・`title`（12月3日（木））。どれも日付は文字列でも Date でもよく、言語に合わせる（本体の `md_`・`mdw`・`uiWeekday`・`uiDayTitle` の代わり） |
| `DSUI.fields(欄, 値)`・`DSUI.values(el)` | 入力欄を並べた HTML・その値を読む（`dialog` の中身と同じ。画面に直接置くときに） |
| `DSUI.chip(札, 選んだか)`・`DSUI.icon` | 札1つの HTML・小さなアイコン（`down` `left` `right` `check` `plus` `x` `search` `refresh` `inbox`） |
| `DSUI.yen` | 円の書式 |
| `DSUI.copy`・`DSUI.chat`・`DSUI.openTask`・`DSUI.openDoc` | コピー・AI に頼む・タスクと資料を開く。どれも Promise。PC 本体の画面の `DSUI.chat` は通常、右下の小窓に新しい会話を開き、本人の設定（画面のボタンから AI に頼むとき。既定は下書き）に従う。`DSUI.chat(text, {draft: true})` は設定にかかわらず下書きを開く。本体の画面では本体のもの、枠の中では窓口（`chat.draft`・`ui.openTask`・`ui.openReference`。`/pack-sdk.js` が要る）を使う |

| クラス | 中身 |
|---|---|
| `ds-card`・`ds-h` | カードと、その小見出し |
| `ds-btn`（`primary`・`danger`・`ghost`・`sm`・`icon`） | ボタン（本体の `.btn` と同じ） |
| `ds-input`（`big`・`sm`）・`ds-check` | 入力欄（`sm` は道具の帯などの小さい版。数の欄はブラウザの小さな矢印を出さない）・チェック（チェックボックスとラジオは、クラスが無くても本体の見た目で描く。選んだときの色は親か要素に `--check: var(--critical)` などで変えられる。`<select>` の開くメニューと `title` の吹き出しも、枠の中で本体と同じものになる。`<input type="date">`・`type="time"` で開くカレンダーと時刻の一覧も本体と同じもの。OS のメニューやカレンダーに戻すときは `data-native-menu` を付ける） |
| `ds-switch` | すぐに反映するオン・オフ設定。ラベルにチェックボックス、`<span class="ds-switch-track" aria-hidden="true"></span>`、ラベルの文言を順に入れる |
| `ds-bar`・`ds-spacer`・`ds-grid` | 横並び・右寄せ・本文と右の列 |
| `ds-kpis`・`ds-kpi` | 数字のまとめ |
| `ds-row`・`ds-track` | 名前・棒・値の行。棒は `slim`（4px）、中の `<i>` に `warn`（注意）・`crit`（限界）・`good`（達成）、`<em style="left:70%">` で目印の線 |
| `ds-table`（`ds-day` の行で日付の見出し）・`ds-tag`・`ds-empty`・`ds-empty-line` | 表・札（表示だけ）・空のとき・カードの中の1行だけの空 |
| `ds-chips`・`ds-chip`（`on`）・`ds-tabs` | 選べる札・タブ（`DSUI.chips`・`DSUI.tabs` が作る） |
| `ds-split`・`ds-list`・`ds-item`（`on`） | 左の一覧と右の中身 |
| `ds-form`・`ds-fields`・`ds-field`・`ds-sec` | 入力欄の並び（縦・横）・欄の名前・小見出し |

- 部品の見た目は `app/ui-parts.css`（`.ds-` のクラスだけ。本体の画面と枠の両方で読む）、枠のページの色と余白は `app/pack-ui.css`。部品を足すときは `app/pack-ui.js`・`app/ui-parts.css` に足し、ここの表と `tests/pack-ui.browser.cjs` を直す。本体の見た目を変えたら、部品のほうもそろえる。
- 同じものを2つのパックで作りそうになったら、パックの中に書かずに部品にする。
- 標準パックの画面のファイルが `(() => { … })()` の中にあれば、冒頭で `const { t: tr, esc, locale: uiLocale } = DSUI, { iso, parse: pd, addDays } = DSUI.date;` のように取る（読書記録の形）。ファイルの直下に関数を並べる形（本体から移した画面）で同じ名前を `const` にすると本体の `tr` とぶつかって全部のパックが止まるので、`DSUI.t(…)` と書く。
- 入っているパックだけ・パックのフォルダの中だけ・`server.py` と隠しファイルは配らない。

### 枠の中のパックを訳す

画面は日本語のまま書き、英語の表を1つ足すだけで、表示言語が日本語以外のときに英語で出る。

```js
// en.js — index.html で /pack-ui.js（使うなら /pack-blocks.js も）の直後に読む
DSUI.translate?.({ en: {
  "追加": "Add",
  "{0}件の記事": "{0} articles",   // {0} は値。中の言葉も訳す
} });
```

- 本体が枠に表示言語を渡し（`iframe` の `name`）、`DSUI.translate` が画面に出た文字と `title`・`aria-label`・`placeholder` などを置き換える。表のない言語は英語、表のないパックは日本語のまま。
- 日付・時刻の幅・円・矢印・「 ・ 」や改行でつないだ文は、部品ごとに訳すので表に書かなくてよい。共通の部品（`pack-ui`・`pack-blocks`）の言葉も本体が持つ。
- 人や AI が書いた文章には `translate="no"` を付ける。`<option>` は `value` を書く（書かないものは元の文字を `value` に残す）。
- 画面の外へ出す文章（`chat.draft` の下書きなど）は `DSUI.t(文)` を通す。`DSUI.chat` は通さなくてよい。
- 画面の文字を読んで判定しない（訳すと変わる）。`data-` の値で判定する。
- 文言を変えたら `en.js` も直し、`node tests/pack-english.browser.cjs <playwright-core> <Chromium>` で日本語が残っていないか確かめる（`ONLY=trend-watch` で1つだけ）。

### 見せる部品（pack-blocks）

記事や章の中身を、写真・図・動く図解・スライド・立体・動画・クイズ・試算で見せる部品。枠の中の画面（「毎日のトレンド」など）でも、本体の画面（学習ノートのレッスン）でも同じものを使う。ほかの部品には頼らない。

```html
<link rel="stylesheet" href="/pack-blocks.css">
<script src="/pack-blocks.js"></script>
<script>
  el.innerHTML = PackBlocks.render(blocks, { base: "editions/2026-12-01/" });   // ブロックの並びを HTML に（1つだけなら PackBlocks.one(block, x, 番号)）
  PackBlocks.mount(el, blocks, { base, widgets, quiz: { get: (n) => 前の答え, set: (選んだ番号, 正解か, n) => … } });   // 描いたあとの動き
</script>
```

| type | 中身 | 主な項目 |
|---|---|---|
| `p`・`h` | 文・小見出し | `text`（`**太字**` と `[文字](https://…)`） |
| `image` | 写真 | `src`・`alt`・`caption`・`credit: { author, license, source }` |
| `kpis`・`table`・`timeline`・`cards`・`callout` | 数字・表・年表・カード・囲み | `items` など |
| `svg` | 図 | `svg`（色は共通クラス `a-…` `l-…` `t-…`） |
| `steps` | 動く図解（プレーヤー。手順がチャプター） | `svg`（部品に `data-from="番号"`）・`steps: ["説明", …]` |
| `slides` | スライド | `slides: [{ title, text, svg か image }]` |
| `scene3d` | 回せる立体 | `scene: { camera, spin, objects }`・`legend` |
| `mermaid` | 関係図・流れ図（枠の中の画面用。本体の画面は本体の Mermaid で描く） | `code` |
| `video` | 動画（プレーヤー） | `src`（パックのフォルダの .webm・.mp4）か `url` |
| `quiz` | 選ぶ問題 | `q`・`choices`・`answer`（0 から）・`explain` |
| `calc` | 試算（つまみと式） | `inputs: [{ id, label, min, max, value, unit }]`・`outputs: [{ label, expr, unit }]` |
| `widget` | 自由な部品（枠の中の画面だけ） | `id`（`widgets` に渡した関数） |

- `calc` の式に使えるのは、つまみの `id`・数・`+ - * /`・かっこ・`min` `max` `round` `floor` `ceil` `abs` だけ（文字列を実行しない）。
- 本体の画面に置くときは、図の SVG を安全な形にしてから渡す（`packs/learning/lesson.js` の `nblSvg`）。
- 部品を足す・直すときは `app/pack-blocks.js`・`app/pack-blocks.css` と、ここの表を直す。クラスは `pb-` で始める。
