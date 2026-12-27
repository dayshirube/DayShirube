---
name: drawio
description: draw.io の図（.drawio）を AI が作る・直す。構成図・システム構成・ネットワーク図・処理の流れ・CI/CD・アカウントや権限の関係などを、標準の図形（AWS・Azure・GCP・Kubernetes など）と素材庫（diagram-assets/）のロゴ（GitHub・Terraform など）で、見やすく整えて描く。「draw.io で図にして」「構成図を作って」「この図を直して」「ロゴ入りの図」などで使う。Markdown の中の簡単な図（Mermaid）で足りるときは doc-writing のほう。
---

# draw.io の図を作る

AI が `.drawio`（XML）を書き、仕上げのコマンドで素材を埋め込み、本人が DayShirube の資料の画面で見て、手で整える（「編集」で draw.io のエディタが開く）。

## 手順

1. **保存先を決める**: doc-writing の「保存先の決め方」と同じ（大枠の作業フォルダの `docs/` の下。決めた場所を一言伝える）。ファイル名は内容が分かる英小文字（例: `docs/infra/deploy-flow.drawio`）。同じテーマの図があれば、それを直す。
2. **使える素材を見る**: `python3 <本体>/tools/tasks.py drawio assets <保存先の図のパス>`（本体の場所は `~/.config/bridge/home` のワークスペースで `tasks.py where`）。名前（`github/octocat` など）が出る。
   - 欲しいロゴが無ければ `tasks.py drawio logo search <語>` で探し、`tasks.py drawio logo add <名前…> --for <図のパス>` で素材庫に足す（`image=asset:brand/<名前>`）。表示されたライセンスとブランドの決まりを本人に伝える。
   - そこにも無ければ、図は先に作り、**どのロゴをどこに置けばよいかを本人に伝える**（置き場は出てきた素材庫。サブフォルダ名がまとまり）。ロゴは各社の公式のブランドページから本人が取って置く。AI が取りに行くのは、本人が頼んだときに公式サイトからだけ。
3. **`.drawio` を書く**（下の「書き方」）。素材は `image=asset:<名前>;` と書くだけ（中身は次で埋め込む）。
4. **仕上げ**: `python3 <本体>/tools/tasks.py drawio build <図のパス>`。素材を埋め込み、作り（id の重複・線のつなぎ先・座標の抜け）を確かめる。「問題なし」になるまで直す。
5. **目で見直す**: `python3 <本体>/tools/tasks.py drawio png <図のパス>`（ページは `--page 2`）。出てきた PNG を Read で開いて、下の「見やすくするための決まり」に照らす（線が枠や文字を横切っていないか・文字の重なり・はみ出し・間隔のむら・枠の角）。直したら build と png をもう一度。2〜3回で収める。
   - この PC の Chrome か Edge を画面を出さずに動かす。AI のサンドボックスの中ではブラウザが起動できないので、サンドボックスの外で実行する（Claude Code なら、その1回だけサンドボックスを外す）。
   - WSL で `画像にできませんでした: … ERR_FILE_NOT_FOUND` になるとき（Windows の Chrome が WSL の一時ファイルを開けない）は、Playwright の `~/.cache/ms-playwright/chromium_headless_shell-*/*/chrome-headless-shell` で撮る。`/tmp` に HTML（`<div class="mxgraph" data-mxgraph="{xml を JSON にして HTML エスケープ}">` と `<script src="file://<本体>/app/vendor/drawio-viewer.min.js">`）を作り、`--no-sandbox --allow-file-access-from-files --hide-scrollbars --virtual-time-budget=8000 --window-size=1300,600 --screenshot=<出力>.png` で開く（サンドボックスの外で）。
   - それでも動かなければ、見直していないことを伝えて渡す。
6. **伝える**: 図の場所と、何を描いたかを短く。「資料の画面で開いて『編集』で手直しできます」。足りない素材があればその名前と置き場。
   - 資料（Markdown）に載せる図なら、資料と同じフォルダの `images/` に置き、本文に `![説明](images/<名前>.drawio)` と書く（資料の画面では本文の中に図が出る）。

既存の図を直すときは、ファイルを読んで該当の `mxCell` だけを書き換え、最後に build する。元の部品・線・文字(部品の名前・線のラベル)は消さずに残し、並べ直してもページの枠(`pageWidth`・`pageHeight`)の中に収める(`drawio check` がはみ出しを知らせる)。`.drawio.svg` は AI では書き換えない（本人がエディタで直す）。圧縮されたページ（`<diagram>` の中が英数字の塊）は書き換えず、本人にエディタで一度保存し直してもらう。

## 書き方（XML）

```xml
<mxfile>
  <diagram name="構成">
    <mxGraphModel grid="1" gridSize="10" page="0">
      <root>
        <mxCell id="0"/>
        <mxCell id="1" parent="0"/>
        <!-- 図形: vertex="1"。座標と大きさは mxGeometry -->
        <mxCell id="gh" value="GitHub" style="shape=image;image=asset:github/octocat;aspect=fixed;verticalLabelPosition=bottom;verticalAlign=top;html=1;" vertex="1" parent="1">
          <mxGeometry x="40" y="80" width="64" height="64" as="geometry"/>
        </mxCell>
        <!-- 線: edge="1"。source・target に図形の id -->
        <mxCell id="e1" value="push" style="edgeStyle=orthogonalEdgeStyle;rounded=1;html=1;endArrow=block;endFill=1;strokeColor=#5f6368;" edge="1" source="gh" target="ci" parent="1">
          <mxGeometry relative="1" as="geometry"/>
        </mxCell>
      </root>
    </mxGraphModel>
  </diagram>
</mxfile>
```

- id はページの中で重ならない短い英字（`gh`・`tf`・`e1`）。`0` と `1` は必ず置く。
- 圧縮しない（上の形のまま書く）。日本語はそのまま書いてよい。`value` の中の `<` `&` は `&lt;` `&amp;`。
- 枠（グループ・VPC・リソースグループ）は、先に大きな図形を置き、中の図形の `parent` を枠の id にする（座標は枠の左上から）。
- ページを分けるときは `<diagram>` を増やす（全体図・詳細図など）。

## 標準の図形（style の例）

| 種類 | style |
|---|---|
| 角丸の箱 | `rounded=1;whiteSpace=wrap;html=1;fillColor=#dae8fc;strokeColor=#6c8ebf;` |
| AWS | `sketch=0;outlineConnect=0;fontColor=#232F3E;fillColor=#ED7100;strokeColor=#ffffff;dashed=0;verticalLabelPosition=bottom;verticalAlign=top;align=center;html=1;aspect=fixed;shape=mxgraph.aws4.resourceIcon;resIcon=mxgraph.aws4.lambda;`（色はサービスの分類の色。`resIcon` を替える） |
| AWS の枠 | `points=[];outlineConnect=0;html=1;whiteSpace=wrap;fontSize=12;fontStyle=0;container=1;collapsible=0;shape=mxgraph.aws4.group;grIcon=mxgraph.aws4.group_vpc2;strokeColor=#8C4FFF;fillColor=none;verticalAlign=top;align=left;spacingLeft=30;fontColor=#AAB7B8;dashed=0;` |
| Azure | `image;aspect=fixed;html=1;points=[];align=center;image=img/lib/azure2/compute/Function_Apps.svg;`（`img/lib/azure2/<分類>/<名前>.svg`） |
| Kubernetes | `sketch=0;html=1;dashed=0;fillColor=#2875E2;strokeColor=#ffffff;points=[];verticalLabelPosition=bottom;verticalAlign=top;aspect=fixed;shape=mxgraph.kubernetes.icon2;prIcon=pod` |
| 素材庫のロゴ | `shape=image;image=asset:<名前>;aspect=fixed;verticalLabelPosition=bottom;verticalAlign=top;html=1;` |

標準のアイコンの名前に自信が無いときは、角丸の箱と文字で描き、「draw.io のエディタの左の検索で〇〇を探して差し替えてください」と伝える（存在しない名前は空の図形になる）。

## 仕組み・やり方の変更を説明する図（今 → 案）

「今のやり方はこう、こう変えるとよい」を伝える図は、1 枚に詰めず、**順序ごとに分けて**作る（2026-12-04 のリリース方式の図で、本人に分かりやすいと好評だった形）。

| 順 | 図 | 形 |
|---|---|---|
| 1 | 今の流れ | 行＝場所（GitHub・VM のフォルダ・環境など）、列＝手順（1. 取る 2. 合わせる 3. 実行 4. 次の回）の表の形。困る所は赤の枠＋警告アイコン |
| 2 | 案の流れ | **1 と同じ行・列・位置**にして、変わった所だけ緑の枠＋チェックアイコン。見比べられるようにする |
| 3 | 案の全体図 | 場所ごとの枠（GitHub ／ VM ／ Azure）にアイコンを置き、下に流れを 1 列（アイコン＋短い言葉） |
| 4 | 中身の今 → 案 | 左に今、右に案。フォルダは `shape=folder`、ファイルは `shape=note`（1 行目にファイル名を太字、下にコード）。**変わる値だけ色を付ける**（今＝赤、案＝環境の色） |

- 文字は最小限にする。1 つの箱は「太字の見出し 1 行＋短い説明 1〜2 行」まで。説明は Markdown 側に書く。
- アイコンを使う（GitHub の猫・PR・マージ・Terraform・VM・鍵・錠・警告・チェック）。素材庫にあるもの: `github/octocat`・`github/pull-request`・`github/merge`・`github/branch`・`terraform/logo`・`azure/vm`・`azure/subscription`・`azure/storage`・`common/lock`・`common/check`・`common/warning`・`common/person`（手作りの簡易版。公式のロゴに差し替えてよい）。
- 色の意味を全部の図でそろえる（例: 共通＝青、Staging＝緑、Production＝オレンジ、問題＝赤）。
- 図ごとに一番下に 1 行のまとめ（今＝赤字で問題、案＝青字で効果）。
- 海外メンバーと共有する図は、図の文字を英語にし、Markdown の説明は日本語にしてよい。共有用に同じ名前の PNG も `images/` に置く。
- 行（レーン）をまたぐ線は、中の箱を横切らないよう、レーンの名前の列と中身の間のすき間や右端に、`<Array as="points">` で通り道を決める。

## 見やすくするための決まり

- **流れの向きを1つに**（左→右 か 上→下）。線は `edgeStyle=orthogonalEdgeStyle` で直角に。線どうしの交差を避けるよう並べる。
- **10 の倍数の座標**にそろえ、アイコンは 48 か 64 の同じ大きさ、間隔は 80〜120 で等しく。文字はアイコンの下（`verticalLabelPosition=bottom`）。
- **色は少なく**: 枠は塗らないか薄い色、強調は1〜2色。製品の色はロゴ・アイコンに任せる。
- **まとまりは枠で**（環境・アカウント・ネットワーク・チーム）。枠の名前は左上。大きな枠の角丸は小さく（`rounded=1;arcSize=4;`。既定の角丸は大きな枠だと丸くなりすぎる）。
- **線は枠の線や文字を横切らない**。横切りそうなら、出口・入口（`exitX`・`exitY`・`entryX`・`entryY`）を決めるか、並びを変える。枠の中の図形どうしの関係（ツール → 処理）も線でつなぐ。
- 線の文字は短く（「push」「plan / apply」「HTTPS」）。説明が長くなるなら図の外の Markdown に書く。
- 文字の付いた線は、図形の間を 80 以上あける（狭いと文字が図形にかかる）。
- 1つの図形の同じ辺に、文字の付いた線を2本出し入れしない（文字が重なる）。片方を別の辺から出すか、相手の図形を別の向きに置く。
- 雲・ひし形・円は、文字の入る幅が箱より狭い。文字を短くするか、図形を大きくする（雲は幅 180 以上が目安）。
- 1枚に 15〜20 個まで。多ければページを分ける。
