# 図の素材庫（draw.io）

draw.io の図に使うロゴ・アイコン（SVG・PNG）を置く場所です。

- サブフォルダがまとまりになります（例: `github/octocat.svg`・`terraform/terraform.svg`）。
- 資料の画面で図を「編集」すると、draw.io の左の一覧に「自分の素材」として並びます。ドラッグで置けます。
- AI に図を頼むと、ここの素材を `image=asset:github/octocat` の名前で使います（`tasks.py drawio assets` で名前の一覧）。
- 大枠ごとの素材は、その作業フォルダの `diagram-assets/` に置きます（同じ名前なら作業フォルダのほうが先）。
- ロゴは各社の公式のブランドページから取ってきてください（使い方の決まりも確かめる）。
