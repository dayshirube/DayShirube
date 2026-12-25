# 和紙と墨

**入れるとすぐ、画面全体が生成りの和紙・墨の文字・朱の差し色に変わります。** 設定の「見た目」で「標準」を選ぶか、パックを外すと元の見た目に戻ります。データには触れません。差し色は「見た目」で好きな色に変えられます。

![和紙と墨を入れた明るいテーマの「今日」の画面。生成りの背景に朱のボタン](docs/light.png)

## 変わるところ

| | 標準 | 和紙と墨 |
|---|---|---|
| 背景 | 白に青・紫のにじみ | 生成りの和紙に、柿・朱・苔のにじみと細かな繊維 |
| 文字 | 黒 | 墨（少し温かい黒） |
| 差し色（選択中・ボタン） | 青 | 朱 |
| 角の丸み | 大きめ | 控えめ |
| サイドバー・上バー | 半透明の白 | 少し濃い紙 |

暗いテーマでは、墨の夜に朱が灯ります。スマホの画面にも同じように効きます。

![和紙と墨を入れた暗いテーマの画面](docs/dark.png)

入れる前の標準の見た目はこちらです。

![標準の見た目](docs/before.png)

## デザインパックの作り方（このパックが見本）

`pack.yaml` に `kind: skin` と書き、色を `theme.yaml` に書くだけです。CSS は本体が作ります。画面（`routes`）もスキルも要りません。

```yaml
# pack.yaml
id: skin-sumi
name: 和紙と墨
kind: skin
```

```yaml
# theme.yaml（一部）
version: 1
light: { page: "#f3efe6", surface: "#fbf9f4", ink: "#1d1b18", accent: "#c0392b" }
dark:  { page: "#121110", surface: "#1c1a18", ink: "#ece6da", accent: "#e0604f" }
shape: { radius: small, shadow: soft }
texture: paper
```

| 項目 | 書けるもの |
|---|---|
| 色（`light`・`dark` の両方） | `page`・`surface`・`ink`・`accent` は必須。`surface-2`・`ink-2`・`ink-3`・`line`・`orbs`（背景のにじみ3つ）・`hero`（スマホの「今日」のカード）は省略できます |
| 角の丸み・影 | `shape.radius`（small・standard・large）・`shape.shadow`（none・soft・standard） |
| 模様 | `texture`（none・paper・dots・grain） |
| 書体 | `font`（standard・rounded・serif） |
| 半透明 | `glass`（true・false） |

- 色は `#rrggbb` だけ、ほかは表の言葉から選ぶだけです。自由な CSS は書けないので、受け取った人の画面を危なくしません。
- `python3 tools/tasks.py pack check <id>` で、形と、明るい・暗いそれぞれの文字の見やすさを確かめます。
