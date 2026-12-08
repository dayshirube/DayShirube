---
name: make-pack
description: DayShirube のパック（画面・データ・AI の手順のまとまり）を、本人と相談しながら作る・直す。部品（DSUI）で本体と同じ見た目にそろえ、データは AI がチャットで更新して画面で見る形にする。アイコン・点検・明暗の画面確認・README まで仕上げる。「〇〇のパックを作りたい」「パックを作って」「このパックに画面を足して」「パックを直して」「自分用のアプリを作りたい」「着せ替えを作りたい」「〇〇な雰囲気の見た目にしたい」などで使う。
---

# パックを作る（/make-pack）

パックは「AI がチャットでデータを更新し、本人は画面で見る・少し直す」ためのもの。画面は本体の部品（`DSUI`）で作り、本体と同じ見た目・動きにそろえる。詳しい約束は本体の `docs/packs.md`（「部品（pack-ui）」「枠の中の画面」「見せる部品」）。迷ったらそこを読む。

## 1. 何を作るかを決める（書き始める前に）

目的・データ・画面に未決定の点があれば、足りないことだけを本人に聞き、案を見せて確認する。検証用の試作を任されている場合は、前提を伝え、一時ワークスペースで進める。

| 案に書くこと | 例 |
|---|---|
| 目的（何が続く・分かるようになるか） | 毎日の支出が月の予算に収まっているか、ひと目で分かる |
| データ（何を何件ぐらい） | 明細（日付・金額・分類・メモ）。月100件ほど |
| AI にしてほしいこと（スキル） | 「〇〇円使った」で記録、レシートの写真から読み取り、月のまとめ |
| 画面で見ること・直すこと | 今月の残り・分類ごとの棒・明細の一覧と1件の修正 |
| サイドバーの置き場 | `plan` 計画・`work` 業務・`record` 記録・`info` 情報。開く文字キー |

- 入力は画面より AI に任せる。画面は「見る」と「1件を直す・消す」を中心にし、入力欄を増やしすぎない。
- 情報を読ませるパックは、最初から本物の中身（ネットで確かめた事実・写真・図）で試す。架空の文字だけの試作では判断してもらえない。

## 着せ替え（見た目）を作るとき

画面・データ・スキルは要らない。色を `theme.yaml` に書くだけで、CSS は書かない（本体が作る。書き方は本体の `docs/packs.md` の「デザインパック」）。この節のあとは 6 の仕上げだけを行う。

1. 雰囲気を聞き、案を表で見せて OK をもらう（背景・カード・文字・差し色を、明るい・暗いの両方で。`#rrggbb` と色見本の言葉）。
2. 作成先を `python3 tools/tasks.py where` で確かめ（試すだけなら「2. 雛形を作る」と同じく一時ワークスペースで）、`python3 tools/tasks.py pack new <id> "<名前>" --skin` で雛形（`pack.yaml`・`theme.yaml`・`README.md`）を作る。
3. `theme.yaml` を書く。必須は `light`・`dark` それぞれの `page`・`surface`・`ink`・`accent`。省略できるのは `surface-2`・`ink-2`・`ink-3`・`line`・`orbs`（背景のにじみ3色）・`hero`（スマホの「今日」のカード: 色2つと地の色）。ほかは決まった言葉だけ: `shape.radius`（small・standard・large）・`shape.shadow`（none・soft・standard）・`texture`（none・paper・dots・grain）・`font`（standard・rounded・serif）・`glass`（true・false）。
4. `python3 tools/tasks.py pack check <id>` を通す。エラー（文字と背景のコントラスト比 4.5 未満など）は必ず直す。警告も、人に配るなら直す（置き場への公開前点検ではエラーになる）。直すときは色相を保ったまま明るさをずらす。
5. `python3 tools/tasks.py pack on <id> --yes` で入れると、そのまま選ばれる。設定の「見た目」で差し色を「着せ替えの色」にし、明るい・暗いの両方とスマホ幅（390px）で見る。
6. README に、明るい・暗いの画面写真を `docs/` に置いて載せる。

- 本人が自分で色を触りたいときは、設定 → 見た目 → **自分で作る**（作ったものは **直す**）を案内する。保存先は同じ形（ワークスペースの `packs/my-theme-N/`）。
- 標準パックの着せ替えは直さない。もとにするときは `theme.yaml` を写して、新しいパックにする。

## 2. 雛形を作る

作成先を `python3 tools/tasks.py where` で確かめる。試作だけなら、`template/workspace/` を一時フォルダに複製し、本体の `tools/tasks.py` を `BRIDGE_HOME=<一時フォルダ>` 付きで実行する。

```bash
python3 tools/tasks.py pack new <id> "<名前>"     # ワークスペースの packs/<id>/ に作る（id は英小文字・数字・ハイフン）
```

- できるもの: `pack.yaml`・`index.html`（部品を読み込み済み）・`README.md`・`skills/<id>/SKILL.md`。画面は枠の中（sandbox の iframe）で動き、本体とは窓口（`/pack-sdk.js` の `DayShirube.call`）だけでやりとりする。
- 本体の `packs/` に置く公式パック（本体と同じ画面で動く JS・`server.py`）は、本体を開発しているときだけ。ふだんはワークスペースのパックにする。
- 画面が大きくなったら、JS・CSS をファイルに分けて `index.html` から読む（`<script src="list.js">`。パックのフォルダの中のファイルは読める）。

## 3. データの置き場と、AI からの更新

- 保存先は `data/pack-store/<id>.json`（256KB まで）。画面は `await DayShirube.call("store.get")` で読み、`store.set` で書く（`{value, expected}`。読んだ値を `expected` に渡すと、AI が先に書き換えていたら保存を止められる）。件数が多いものは `records` の権限で1件ずつの記録（`store.list`・`store.get`/`store.set` の `{group, key}`）にする。
- AI（パックのスキル）は同じ JSON ファイルを直接読み書きする。**スキルに JSON の形を例つきで書く**（項目・単位・id の作り方・既定値）。書く前に足す内容を表で見せて OK をもらい、書いたあと JSON として読み直せるか確かめる。
- 画面で修正するパックでは、編集を始めたときの値を `expected` に使う。保存時に競合が出たら、最新の内容を読み直し、変更を入れ直せるようにする。
- 画面を開いたまま AI が書いた分は、画面を開き直すと出る。スキルに「書いたら画面を開き直すと見える」と一言添える。
- 形を変えるときは `"v": 2` のように版を持ち、古い形も読めるようにする（無い項目は空として扱う）。

## 4. 画面は部品で作る

`index.html` の頭で `/pack-ui.css`・`/pack-sdk.js`・`/pack-ui.js` を読み、最初に `await DSUI.theme()`（本体の色・明暗）。素の `<input>`・`<select>`・`alert()`・`confirm()`・`<form>` の送信は使わない（枠の中では動かないものもある）。

| やりたいこと | 部品 |
|---|---|
| 月を選ぶ・月を送る | `DSUI.month(el, { onChange })` |
| 表示の切り替え（2〜4個） | `DSUI.seg(el, { items, onChange })` |
| 画面の中の大きな区切り | `DSUI.tabs(el, { items: [{ value, label, count, icon }], onChange })` |
| 絞り込み・種類の札 | `DSUI.chips(el, { items, multi, onChange })` |
| 説明つきで選ぶメニュー | `DSUI.pick(el, { items: [{ value, name, note }], onChange })` |
| 1件を足す・直す | `DSUI.dialog({ title, fields, onSave })`。欄は `row`（横並び）・`group`（開閉できるまとまり）・`checks`（複数選ぶ）・`min`/`max`/`maxlength`。`onSave` が失敗（throw）したら枠を開いたままエラーを出す |
| 消す | `DSUI.dialog` の `more: { label: "削除", danger: true, confirm: "削除しますか？" }` と `onMore`、または `DSUI.confirm(…, { danger: true })` |
| 数を増やす・減らす（分・回数など） | `DSUI.stepper({ value, min, max, unit })`（− 値 ＋。ブラウザの数の欄の小さな矢印は使わない。`<label>` で包まず見出しは `<div>` に） |
| 1つだけ書いてもらう | `DSUI.ask({ title, label, singleLine })` |
| 空のとき | `DSUI.empty({ title, body, button })` |
| 一言の知らせ・元に戻す | `DSUI.toast(文, { undo, kind: "warn" })` |
| コピー・AI に頼む | `DSUI.copy(文, 一言)`・`DSUI.chat(依頼文)`（枠の中では本人が確かめて下書きに入る） |
| 日付・お金 | `DSUI.date`（`today`・`addDays`・`mdw`・`title`）・`DSUI.yen` |
| 写真・図・スライド・立体・クイズ・試算 | 見せる部品 `PackBlocks`（`/pack-blocks.js`・`/pack-blocks.css`） |

- 並べ方はクラスで: `ds-card`・`ds-h`・`ds-bar`・`ds-grid`・`ds-kpis`・`ds-table`・`ds-split`・`ds-list`（表は `docs/packs.md`）。
- サイドバーのパック名や上部タブの名前・説明を本文に繰り返さない。対象の選択・日付・件数・操作、記事名など内容固有の見出しから始める。見出しを省いたら空の行や余分な余白も詰める。
- HTML に入れる文字は必ず `DSUI.esc` を通す。
- パックの画面の右下には本体が「AI と話す」を出すので、画面の中に「AI に聞く」の汎用ボタンは要らない。ボタンを置くのは「この条件で旅程を組んで」のように、依頼文をまとめて送るときだけ（`DSUI.chat`）。
- 部品が足りないとき: 同じものを2つのパックで作りそうなら、パックの中で作らずに本体の部品（`app/pack-ui.js`・`app/ui-parts.css`）に足す案を本人に出す。

## 5. 枠の中の落とし穴

- `fetch` で自分のフォルダの JSON は読めない。データは `<script src="data.js">` で読むか、保存先（`store.get`）に置く。
- 外への通信は `permissions: [network]` と `network:` に書いた https の宛先だけ。外の画像・動画は埋め込めない。写真・動画はパックのフォルダに置く（外の動画は `ui.openReference` でリンクとして開く）。
- 部品の CSS は `svg` を線だけ（塗りなし）にする。図や Mermaid の SVG では打ち消す（`fill` を指定する）。Mermaid は `/vendor/mermaid.min.js` を読める。
- ファイルのダウンロードはできない。書き出し（CSV・PDF など）はスキル（AI）に任せる。
- スキル・`rules.md`・`harness.yaml` を足したり直したりしたら、`pack on <id> --yes` で配り直す。本体の外のパックのハーネスは文の約束（`never`）と守るファイル（`protect`）だけ。機械の検査はスキルから呼ぶスクリプトで補う。

## 6. 仕上げ（ここまでが完成）

1. **アイコン**: 用途がひと目で伝わる線画（24×24 の SVG の `path` の `d`）を `pack.yaml` の `icon` に入れる。
2. **点検**: `python3 tools/tasks.py pack check <id>` を通す。`pack.yaml` の `description`（一言）と `version` を整える。
3. **入れて開く**: `python3 tools/tasks.py pack on <id> --yes`。サイドバー・パックのカード・画面を、明るいテーマと暗いテーマの両方で見る。上部タブを一通り切り替え、本文が同じ名前や説明で始まっていないか確認する。スマホ幅（390px）で横にはみ出さないかも見る。
4. **データの更新**: スキルの手順どおりにチャットで1件足し、画面を開き直して出ることを確かめる。画面でも編集できる場合は、修正が保存されることと、編集中にチャットで追記した分が古い画面の保存で上書きされないことを試す。
5. **README**: できることの表と、画面の写真（試験用のデータで撮る。本人のデータ・人名を写さない）か図を `docs/` に置いて載せる。文字だけにしない。
6. **話すとこうなる**: スキルがあるパックは、`pack.yaml` の `talk` に、チャットでの一言とその結果を2〜3組書く。パックの説明の色の帯の下に、吹き出しと画面写真の組で出る（書き方は本体の `docs/packs.md`）。
   ```yaml
   talk:
     - {say: "今週の動画を探して", then: "字幕のある動画を3本選び、「動画」に並べます", shot: docs/videos.webp}
   ```
   - `say` は本人がそのまま打てる一言（80字まで）。スキルの `description` にある言い方から選び、画面のボタンでしかできない操作は書かない。画面の中で言うと通じる一言（「この旅を…」）は、チャットだけで通じるよう対象を入れる（「リスボンの旅を…」）。
   - `then` は AI がすることと、どの画面に何が出るか（140字まで）。4 で試した結果と違うことは書かない。
   - `shot` は結果が分かる画面の写真（5 の `docs/` の png・jpg・webp・gif。任意）。ここに使った写真は、説明の上の写真の並びと本文から外れるので、README の写真と同じものでよい。
   - 説明を開き、吹き出しと写真が対応しているか、写真が同じものの繰り返しになっていないかを、明るい・暗い・スマホ幅で見る。
7. 本人に、できたこと・試したこと・まだのことを短く伝える。

## 7. 直すとき

- まず `README.md`・`pack.yaml`・スキルを読み、データの形を変えるならスキルの JSON の例も同じ変更で直す。
- 版（`version`）を上げる。画面の見た目を変えたら、6 の 3 と 5（写真）と 6（`talk` の写真）もやり直す。スキルの言い方を変えたら `talk` の `say` も合わせる。
