---
name: pptx-mac
description: Mac で .pptx を直接作る・直す・見た目を確かめるときの補足。スライドのパック（slide-deck）の書き出しを使わず、pptx スキルや pptxgenjs でファイルを扱うときと、仕上げを Keynote の見た目で確かめるときに使う。LibreOffice が無い、日本語の見出しが明朝体になる、Quick Look で円の一部・矢羽・回転した文字・グラフが描かれない、標準のグラフが Keynote で消える、箇条書きの点が黒くなる、写真の切り抜きが引き伸ばしになる、といった落とし穴と、Quick Look・Keynote で1枚ずつ PNG にする手順。Markdown の資料（SVG・draw.io・Mermaid・HTML の埋め込み）をスライドにするときの載せ方も。Windows では使わない。
---

# Mac で .pptx を扱うときの補足

- 「スライドを作って」という依頼は、スライドのパックの `slide-deck` の手順が先。縮小画像も書体もそちらが面倒を見る。ここは、パックを通さない .pptx と、Keynote での確認に使う。
- `pptx` スキルがあれば、その手順を使い、Mac で違うところだけここに従う。
- 以下の `scripts/` は、このスキルのフォルダの中を指す。確かめた日付のあるものは、アプリやライブラリの版が変わると違うことがある。

## 準備（作業は $TMPDIR の中で）

```bash
mkdir -p $TMPDIR/deck && cd $TMPDIR/deck && npm init -y >/dev/null
npm install --cache $TMPDIR/npmcache pptxgenjs jszip   # 通信先は registry.npmjs.org。~/.npm に書けない環境でも動くように置き場を分ける
```

- `apply_theme.js` を使うときは `NODE_PATH=$PWD/node_modules node build.js`（付けないと jszip が見つからないことがある）。
- `validate.py`（要 `defusedxml`・`lxml`）を使うときは、一時の venv に入れる。AI のサンドボックスの中で証明書エラー（SSLCertVerificationError）になるときは、許可を取って外で動かす: `python3 -m venv $TMPDIR/pyv && $TMPDIR/pyv/bin/pip install defusedxml lxml`、そのあと pptx スキルの `scripts/` で `$TMPDIR/pyv/bin/python office/validate.py deck.pptx`（2026-12-13 に確認。中で動かしても通る）。入れられないときは、zip の中の XML がすべて読めるかを標準の `xml.dom.minidom` で確かめる。
- jszip で .pptx を書き直すと、zip にフォルダの項目（`ppt/` など）が入り、validate.py が「クラウド経由で開けない・共同編集できない」と知らせる。新しい `JSZip()` に、フォルダでない項目だけを `{ createFolders: false }` を付けて写してから書く。

## 日本語の書体

- 書体はワークスペースの `data/profile.yaml` の `preferences.office_font` に合わせる（無ければ本人に聞くか、Windows でも使うなら `Meiryo UI`）。本文・見出しとも同じ `fontFace` を指定する。
- Mac に無い書体（Meiryo UI など）は、Quick Look・Keynote の確認画像では別の書体で出て、文字の幅が少し変わる。はみ出しの確認は余裕を持って見て、本人にも伝える。
- pptxgenjs はテーマの東アジア用の書体（`<a:ea typeface=""/>`）を空で書くので、見出しが明朝体になる。`applyTheme` のあとに、`ppt/theme/*.xml` の `<a:ea typeface=""` を `<a:ea typeface="<使う書体>"` に置き換えて書き戻す（jszip で）。
- 見出しのプレースホルダーには `align: "left"` を付ける（付けないと中央揃えになる）。

## 見た目の確認（LibreOffice の代わり）

```bash
python3 scripts/preview.py deck.pptx 出力フォルダ [枚番号 ...]
```

- Quick Look で1枚ずつ `slide-N.png` にする。**サンドボックスの外で動かす**（中だと `sandbox initialization failed`）。
- 直したあとは、直した枚だけ番号を付けて描き直す。
- **グラフ（addChart）は Quick Look では描かれない。** 空白に見えても壊れているとは限らない。Keynote で確かめる（下の「Keynote での見た目」。グラフの数は `count of charts of slide N` で数えられる）。

### Quick Look で描かれない図形（2026-12-13 に確認）

| 描かれない・崩れる | 代わり |
|---|---|
| 円の一部・弧（`pie`・`blockArc`・`chord`・`arc`。`angleRange` を付けても空） | `custGeom` の多角形（中心 → 円周を6度刻みの点 → `close`）。ハーベイボールはこれで出る |
| 五角形の矢羽（`homePlate`）は三角に崩れる | `custGeom` で5点の形を描く。`chevron` はそのまま出る |
| 回転した文字（`rotate`）は回らずに出る | 縦軸の名前などは横書きで軸の横に置く |
| 標準のグラフ（`addChart`） | 縮小画像を本物と合わせたいなら、棒・線を図形で描く（その代わり PowerPoint でグラフの数字を直接編集できなくなるので本人に伝える） |

- そのまま描けるもの: `rect`・`roundRect`・`ellipse`・`diamond`・`chevron`・`line`（矢印・点線つき）・`custGeom`・表・文字。
- 箇条書きの点（`bullet`）は、色を指定しないと Quick Look で黒く描かれる（暗い背景で見えなくなる）。pptxgenjs は点の色を指定できないので、書き出したあと jszip で `ppt/slides/slide*.xml` の `<a:buChar` の前に `<a:buClr><a:srgbClr val="RRGGBB"/></a:buClr>` を入れる。`<a:buSzPct …/>` があればその前に入れる（順番が違うと PowerPoint で開けない）。
- `$TMPDIR` はサンドボックスの外では別の場所を指す。外で動かすコマンドでは、中で `echo $TMPDIR` で調べた絶対パスを使う。

### 写真・アイコン（2026-12-13 に確認）

- **写真の切り抜き（`sizing: { type: "cover" }`）は、`w`・`h` に写真そのものの縦横比を渡す。** pptxgenjs は `w`・`h` を写真の大きさとして扱い、`sizing.w`・`sizing.h` を枠として切り抜く。`w`・`h` に枠と同じ値を渡すと、切り抜かれずに引き伸ばされる。写真の縦横の画素数は sharp の `metadata()` で取り（EXIF の向きが 5 以上なら縦横を入れ替える）、`r = max(枠w / 画素w, 枠h / 画素h)` として `w: 画素w * r, h: 画素h * r` を渡す。
- `sizing: { type: "contain" }` も同じ理由で効かない。全体を収めるときは `sizing` を使わず、縮めた大きさと中央の位置を自分で計算して置く。
- 切り抜き（`srcRect`）と、図形の半透明の塗り（`fill: { color, transparency }`）は Quick Look でも描かれる。写真の上に半透明の黒い帯を重ねて白い文字を載せる形が使える。
- アイコンは Lucide（`npm install lucide-static sharp`。ISC）の SVG を使う。`currentColor` を色に置き換え、sharp で PNG（256px。`density: 72 * 256 / 24`）にしてから `addImage({ data: "image/png;base64,…" })` で貼る。
- Wikimedia Commons の写真を取るときの通信先は `commons.wikimedia.org`・`upload.wikimedia.org`・`thumb.wikimedia.org`（縮小版はこれ）。

### Keynote での見た目（仕上げに1回）

```bash
sh scripts/keynote.sh /絶対パス/deck.pptx /絶対パス/出力フォルダ
```

- Keynote で開き、Keynote 自身に1枚ずつ `slide-N.png` に書き出させる。**サンドボックスの外で動かす。** 初回は Keynote を操作する許可を macOS が聞く。
- 閉じるのは、このスクリプトが開いた書類だけ。同じ名前の書類が開いているときは、触らずに止まる。
- Quick Look では出ない崩れが出る（例: カード内の「名前（/morning）」が「（/」で改行）。Keynote では太字が少し細く、色が少しくすんで見える。
- SVG（addImage でそのまま入れたもの）は Keynote でも正しく出る（2026-11-30 に確認）。
- Meiryo UI のまま Keynote で開くと、毎回「フォント “Meiryo UI” が見つかりません」の警告が出る。Keynote で使う人には、書体をヒラギノ角ゴ（`Hiragino Sans`。テーマの `<a:ea>` も）にした Keynote 用のファイルを別に作る（2026-12-13 に確認。警告は出ない）。
- Keynote のアプリ名は版によって違う。AppleScript は `tell application id "com.apple.Keynote"` で呼ぶ。`tell … to open` は止まる（-1712）ことがあるので、スクリプトは `open -b com.apple.Keynote` で開いて待つ。`/private/tmp` の中のファイルは開かれないことがあるので、作業フォルダに置く。

#### 実機での確認結果（2026-12-20、macOS 26.6、Keynote 15.2.1）

- `preview.py`（Quick Look）と `keynote.sh`（Keynote）で、3スライドの試験用 `.pptx` からそれぞれ `slide-1.png`〜`slide-3.png` が生成された。
- Keynote で書き出したあとも、別に開いていた書類は開いたままで、出力先の既存ファイル `keep.txt` の内容も保持された。
- 同名の書類が開いている場合は、書類を開いたまま終了コード `1` で止まり、PNG は生成されなかった。

### 標準のグラフが Keynote で消える（2026-12-13 に確認）

- **pptxgenjs 3.12 の `addChart` は、Keynote で読み込むとグラフが丸ごと消える。** 原因は、埋め込みの Excel（`ppt/embeddings/*.xlsx`）の `xl/tables/table1.xml` の範囲に余計な `'` が付くこと（`ref="A1:B7'"`）。書き出したあと jszip で各 xlsx を開き、`ref="([A-Z]+\d+:[A-Z]+\d+)'"` → `ref="$1"` に直して詰め直すと出る（ファイルの検証 validate.py はこれを見逃す）。
- Keynote は軸の目盛り間隔（`valAxisMajorUnit`）だけでは従わず、勝手に4等分する（1.3・3.8 のような目盛りになる）。`valAxisMaxVal` も間隔の倍数で指定するとそろう。
- Keynote は横棒の項目名の幅を空けないので、長い名前が左で切れる。`layout: { x, y, w, h }`（0〜1）で描く範囲を右に寄せ、項目名の幅を空ける。

## Markdown の資料からスライドを作る（埋め込みの載せ方）

まず素材を用意する（ワークスペースのフォルダで、サンドボックスの外）:

```bash
python3 tools/tasks.py doc slides <資料.md> --out /絶対パス/素材
```

- `slides.json` に見出しごとの本文・箇条書き・表・埋め込みが入り、埋め込みは `media/` に余白を切った PNG（SVG は元の SVG も）になる。各埋め込みの `hint` に載せ方が書いてある。
- 組む（pptxgenjs）のは AI。下の表のとおり、図形で作り直すものを決める。

doc-writing の資料に埋め込んだ図・HTML は、種類ごとに次のように載せる（2026-11-30 に Keynote まで確認）。

| 埋め込み | スライドでの形 | やり方 |
|---|---|---|
| SVG | SVG のまま | `addImage({ path: "図.svg" })`。pptxgenjs は Node では代わり絵の PNG を正しく作らないので、doc slides の PNG を、書き出したあと jszip で `ppt/media/` の代わり絵（SVG の1つ前の rId）に差し替える |
| draw.io | 2倍の PNG | doc slides の PNG（2倍・余白なし）を貼る。横長の図は横幅いっぱい（9"）に置き、横に表を並べない（文字が小さくなる） |
| Mermaid | スライドの図形で作り直す | 角丸の四角と線（`endArrowType`）で描く。PowerPoint で直せる |
| HTML（表・絞り込み） | スライドの図形（カード・表）で作り直す | HTML の中のデータ（`const F = [...]` など）を読んで使う。動き（絞り込み）は載らないので発表者メモにそう書く |

- 出来上がりは資料と同じ番号で `NN_スライド_<題>.pptx` として資料の隣に置く。

## 本人に見せる

- 出来上がりは作業フォルダ（例: `docs/`）に保存し、プレビューの PNG を1枚 `![説明](/絶対パス.png)` で見せる。
- ファイルを開くときは `open <パス>`（サンドボックスの外で）。DayShirube のチャットなら、パスの横の「アプリで開く」でも開ける。
- pptxgenjs で作った .pptx を Keynote で開くと「ファイルフォーマットが無効です」という警告が出る（2026-11-30 に確認。原因はまだ分からないが、スライドの中身はそのまま出る）。本人に先に伝えておく。keynote.sh では警告で止まらず書き出せた。
