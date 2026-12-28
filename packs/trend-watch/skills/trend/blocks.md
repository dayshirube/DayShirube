# ブロックの見本（毎日のトレンド）

号の `blocks` に書く部品の、そのまま写せる見本。迷ったら、いちばん新しい号（`editions/<日付>/edition.js`）の書き方に合わせる。

## 見せ方の選び方

| 伝えたいこと | 使うブロック |
|---|---|
| 実物・現場はどんなものか | `image`（写真）・`video`（動き） |
| 最初に押さえる数字 | `kpis`（2〜4個） |
| 量や大きさを比べる | `svg`（棒・積み上げ） |
| 順番に起きること・しくみ | `steps`（動く図解） |
| 形・位置・向きが大事 | `scene3d`（立体） |
| 背景から説明したい（5枚で分かる） | `slides` |
| だれとだれ・何と何の関係、やりとりの流れ | `mermaid` |
| 自分の数字ではどうなるか | `calc`（つまみと式の試算）。式で足りないときは `widget` |
| 前回から何が変わったか・経緯 | `timeline` |
| 並んだ要点（条文・特徴） | `cards` |
| 細かい数字の一覧 | `table` |
| 自分のタスクとの関係・AI の意見 | `callout`（`me`・`ai`） |

- 見せるブロックは、主役に2つ以上、ほかの3本に1つ以上。話を進めるのは文（`p`）で、図はオチを伝えるのに要るものだけ。
- **同じ記事の図は、1つずつ違うことを伝える。** 同じ流れ・要点・日付を、`svg` と `mermaid`、図と `timeline`・`cards` のように形だけ変えて繰り返さない。1つ目が全体の流れなら、2つ目は条件・理由・量・比較など。伝えることが無ければ、種類の数のために図を足さない。
- 記事の並びは「何が起きた → なぜ・どうやって（図）→ オチ（段落）」。自分との関係（`me`）の囲みは、結びの段落より前に置く。

## 文・数字・囲み

```js
{ type: "p", text: "1段落は2〜3文。**大事な語**は太字にできる。\n\n空行で段落を分ける。" },
{ type: "h", text: "小見出し" },
{ type: "kpis", items: [{ label: "参画する企業", value: "57社" }, { label: "目標", value: "2030年代", note: "発電実証" }] },
{ type: "callout", kind: "me", text: "自分のタスクとどう関係するか。" },      // me 自分への関係・ai AI の見立て・src 発表の要点
{ type: "cards", items: [{ mark: "平和", title: "軍事利用の禁止", text: "ひとことで。" }, { mark: "科学", title: "調査の自由", text: "…" }] },
{ type: "timeline", items: [{ date: "11月30日", label: "予告", text: "上げ幅は未公表" }, { date: "12月1日", label: "発表", text: "20%上げ", now: true }] },
{ type: "table", title: "題", head: ["モデル", "入力", "出力"], num: [1, 2], rows: [["A", "$2", "$10"], { on: true, cells: ["**B**", "$4", "$20"] }], note: "注記" },
```

## 写真・動画

`commons.py get` が出した `credit` をそのまま貼る。切り取りなど手を加えたら `via` に書く。

```js
{ type: "image", src: "photo.jpg", wide: true, alt: "何が写っているか", caption: "写真の説明（いつ・どこ）",
  credit: { author: "作者", license: "CC BY-SA 4.0", via: "Wikimedia Commons", source: "https://commons.wikimedia.org/wiki/File:…" } },
{ type: "video", src: "clip.webm", title: "何が見られるか", meta: "23秒・音声なし", caption: "見どころを1文で",
  credit: { kind: "動画", author: "作者", license: "Public domain", via: "Wikimedia Commons", source: "https://commons.wikimedia.org/wiki/File:…" } },
{ type: "video", url: "https://…", title: "外の動画（リンクで開く）", label: "公式の解説動画を開く" },
```

- 動画は 25MB まで（1分前後の短いもの）。写真は幅 1280 で取り込む。
- 写真の黒い縁や余白は切り取る。表紙に使うときは `cover: { image: "photo.jpg", pos: "30% 50%" }` で見せる位置を決める。

## 表紙（cover）

4枚が横に並ぶ、号の顔。**見ただけで何の記事か分かり、4枚とも違う絵にする。**

- **まず写真を探す。** 実物・場所・できごと・歴史の記事は `commons.py` で探す。探した写真は記事の先頭の `image` にも置く（表紙にはクレジットが出ないため）。号に1枚以上は写真を入れる。
- 合う写真が無い記事（制度・ソフト・手続きなど）は、**題材の形**を大きく描く（領収書とスマホ、時計、列車など）。2026-12-13 号が見本。
- 丸や箱に言葉を入れて線でつなぐだけの絵は、表紙にしない。同じひな形の文字だけを替えて使い回さない（検査が止める）。
- 別の場所・別の時期の写真は、そのことを `caption` に書く。

## 図（SVG）

色は本体の共通クラス（`/pack-blocks.css`）で塗る。塗り `a-ink` `a-ink2` `a-ink3` `a-accent` `a-soft` `a-surf` `a-surf2` `a-hot` `a-good` `a-warn` `a-white`、線 `l-ink` `l-ink3` `l-line` `l-accent` `l-hot` `l-good`＋太さ `w2` `w3` `w6`・`dash`、文字 `t-s` `t-m` `t-l` `t-xl` `t-b` `t-mid` `t-end`。ほかの色は `style="fill:var(--tw-world)"` のように変数で。

```js
const bars = `<svg viewBox="0 0 760 160" role="img" aria-label="改正前は160万円、改正後は178万円">
  <text x="24" y="52" class="t-b">改正前</text><rect x="110" y="26" width="480" height="44" rx="8" class="a-ink3" opacity=".4"/><text x="602" y="56" class="t-l a-ink2">160</text>
  <text x="24" y="122" class="t-b">改正後</text><rect x="110" y="96" width="534" height="44" rx="8" class="a-accent"/><text x="656" y="128" class="t-l a-accent">178</text></svg>`;
// blocks: { type: "svg", title: "何が増えたのか", svg: bars, caption: "数字の出どころ" }
```

- `viewBox` は、記事の図 760×(160〜300)、スライド 400×260、表紙 320×180。
- 文字ははみ出しやすい。幅は「字数 × 文字の大きさ」（14px なら1字およそ14）で見積もる。
- 矢印の先は `<path d="M0 0h40M32-7l9 7-9 7" class="l-ink3 w2"/>` のように線で描くと簡単。

## 動く図解（steps）

手順ごとに増える部品に `data-from="番号"`（0 から）を付ける。その手順だけ出すなら `data-at`、途中で消すなら `data-until`。画面ではプレーヤーになり、手順がチャプターになる。

```js
const flow = `<svg viewBox="0 0 760 200" role="img" aria-label="依頼が入力になり、返事が出力になる">
  <g data-from="0"><rect x="40" y="70" width="200" height="60" rx="10" class="a-accent"/><text x="140" y="106" class="t-mid t-b a-white">依頼</text></g>
  <g data-from="1"><path d="M250 100h90M332 93l9 7-9 7" class="l-ink3 w2"/><circle cx="400" cy="100" r="46" class="a-surf"/><text x="400" y="105" class="t-mid t-m">AI</text></g>
  <g data-from="2"><path d="M456 100h80M528 93l9 7-9 7" class="l-ink3 w2"/><rect x="546" y="70" width="180" height="60" rx="10" class="a-hot"/><text x="636" y="106" class="t-mid t-b a-white">返事</text></g></svg>`;
// blocks: { type: "steps", title: "1往復で何が起きる？", svg: flow, steps: ["依頼を送る", "AI が読む", "返事が返る"] }
```

- 手順は2〜6個。説明は1つ15字くらいまで（再生バーの横に出る）。`seconds: 3` で1手順の長さを変えられる。
- いつも見せる部品（枠・土台）には `data-from` を付けない。

## スライド（slides）

3〜7枚。1枚に1つのこと。絵は SVG（400×260）か写真。

```js
{ type: "slides", by: "ai", title: "5枚でわかる◯◯", slides: [
  { title: "1枚目の題", svg: slide1, text: "2文まで。" },
  { title: "2枚目の題", image: "photo.jpg", text: "…" },
  { title: "3枚目の題", svg: slide3, text: "…" }] },
```

## 立体（scene3d）

線と点で描く。部品の一覧は本体の `app/pack-blocks.js` の「立体の図」。大きさは半径 1 くらいで作る。

```js
// ドーナツ形（装置・輪）
{ type: "scene3d", by: "ai", title: "◯◯のしくみ", height: 360, alt: "何を描いた図か",
  legend: [{ color: "var(--pb-hot)", label: "プラズマ" }, { color: "var(--accent)", label: "磁力線" }, { color: "var(--ink)", label: "コイル" }],
  caption: "見るところを1文で",
  scene: { camera: { yaw: .5, pitch: .55, dist: 5.2, zoom: .95 }, spin: .2, objects: [
    { kind: "tube", R: 1, r: .2, color: "hot", alpha: .3 },                                  // 太く光る芯
    { kind: "torus", R: 1, r: .34, rings: 30, around: 8, color: "muted", alpha: .22 },       // 網
    { kind: "helix", R: 1, r: .34, twist: 2 / 3, turns: 3, color: "accent", width: 2, particles: 3 },   // 巻きつく線と走る点
    { kind: "coils", n: 12, R: 1, r: .52, color: "ink", width: 2.5 }] } },

// 地球（場所・範囲）
{ type: "scene3d", title: "どこの話か", height: 360, alt: "…", legend: [{ color: "var(--pb-hot)", label: "南緯60度" }],
  scene: { camera: { yaw: .5, pitch: -1.32, dist: 4.6, zoom: 2 }, spin: .1, objects: [
    { kind: "sphere", r: 1, lat: 9, lon: 18, color: "muted", alpha: .3 },
    { kind: "latCircle", r: 1.004, lat: -60, color: "hot", width: 2.5 },
    { kind: "geoPath", r: 1.004, closed: true, color: "ink", width: 2, pts: [[-70, 0], [-67, 60], [-66, 120], [-78, 180], [-73, -100], [-63, -57], [-76, -30]] },   // [緯度, 経度]
    { kind: "geoPoint", r: 1.01, lat: 35.7, lon: 139.7, color: "good", label: "東京" }] } },
```

- `camera.pitch`: 正の値は上からのぞく。地球は `-1.3` で南極、`1.3` で北極、`0.6` 前後で北半球の中緯度が正面。`zoom` は大きさ。
- 経度 L（度）を正面に向けるには `yaw: (L - 90) * Math.PI / 180`。向きを保ちたいときは `spin: 0`（ゆっくり回すのをやめる）。
- 色は `accent` `ink` `muted` `hot` `good` `warn`。`legend` の色は `var(--…)` で書く。
- 海岸線などの形はおおよそでよい。その場合は `legend` に「おおよその形」と書く。

## 関係図・流れ図（mermaid）

```js
{ type: "mermaid", by: "ai", title: "だれが集まったか",
  code: "flowchart TB\n  subgraph つくる\n    A[\"鉄鋼<br/>A社\"]\n    B[\"重工<br/>B社\"]\n  end\n  A --> F([\"連合\"])\n  B --> F",
  caption: "分け方は AI によるもの" },
{ type: "mermaid", kind: "流れ", title: "やりとりの順番", code: "sequenceDiagram\n  participant U as あなた\n  participant S as アプリ\n  U->>S: 依頼\n  S-->>U: 返事" },
```

- 箱が5つ以上なら `flowchart TB` にして、箱の中は `<br/>` で改行する（横に長いと字が小さくなる）。箱の中は1行8字までで区切る（長いと語の途中で折り返す）。
- リンク（`click`）は書けない。

## 試算（calc）

つまみと式だけで作れる試算。関数を書かなくてよいので、まずこれを使う。式に使えるのは、つまみの `id`・数・`+ - * /`・かっこ・`min` `max` `round` `floor` `ceil` `abs`。

```js
{ type: "calc", title: "人数を増やすと、固定費はどうなる？", caption: "数字の出どころ",
  inputs: [{ id: "n", label: "利用者の数", min: 1, max: 100, value: 10, unit: "人" }],
  outputs: [{ label: "月の固定費", expr: "n * 10", prefix: "約 $" }, { label: "円にすると", expr: "n * 10 * 150", unit: "円", note: "仮に150円/ドル" }],
  note: "入れていないものを書く。" },
```

## さわる部品（widget）

式だけで作れないもの（区分の切り替え・棒の表示など）は、`widgets` に関数を書き、`{ type: "widget", id: "calc", kind: "試算", title: "…" }` で置く。通信はできない。数字の出どころを `caption` に書く。

```js
function calc(el) {
  const v = { n: 30 };
  el.innerHTML = `<label class="pb-ctl"><span>回数</span><input type="range" class="pb-range" data-k="n" min="1" max="100" value="${v.n}"><output data-o="n"></output></label>
    <div class="pb-result"><div><span>合計</span><b data-o="sum"></b></div></div><p class="pb-note">仮の値や、入れていないものを書く。</p>`;
  const set = (k, t) => { el.querySelector(`[data-o="${k}"]`).textContent = t; };
  const draw = () => { set("n", `${v.n}回`); set("sum", `${(v.n * 4.5).toFixed(1)}円`); };
  el.addEventListener("input", (e) => { const k = e.target.dataset.k; if (k) { v[k] = Number(e.target.value); draw(); } });
  draw();
}
```

- 選ぶものは `DSUI.seg(el.querySelector("[data-seg]"), { items: [{ value, label }], value, onChange })`。
- 単価・区分などの数字は、出典で確かめたものだけを関数の中に書く。

## つまずきやすい所

| こと | どうする |
|---|---|
| 枠の中は通信できない | データは全部 `edition.js` に書く。`fetch` や外の画像・フォントは使えない |
| ダークで図が見えない | 色を直接書かず、共通クラスか `var(--…)` を使う |
| クイズの正解がずれる | `answer` は 0 から数える |
| 図の文字がはみ出す | 字数 × 文字の大きさで幅を見積もり、長い文は2行に分ける |
| 立体の向きが逆 | `pitch` の正負を入れ替える |
| 動画が重い | 25MB を超えるものは使わず、別の動画か `url` のリンクにする |
| 出典が検索結果の要約だけ | ページを開いて確かめる。開けなかった話は `briefs` に見出しだけ |
