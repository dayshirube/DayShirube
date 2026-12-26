# 質の高いスライドの作り方（コンサル流）と、型ごとの書き方

外資系コンサル会社の資料の作法をもとにしています。（調べた資料: [Umbrex「Building Strong Consulting Slides」](https://umbrex.com/resources/the-consulting-career-guide/building-strong-consulting-slides/)・[Umbrex「From Question to Chart」](https://umbrex.com/resources/the-busy-consultants-guide-to-quantitative-charts/from-question-to-chart-a-practical-selection-guide/)・[StrategyU「Slide Layouts」](https://strategyu.co/slide-layouts)・[ocor.ai「Consulting Slide Standards」](https://ocor.ai/blog/consulting-slide-standards)）

## 話の組み立て

- **結論が先**（ピラミッド）。質疑用を除く本編が8枚以上なら2枚目に `summary`（要旨: 現状・打ち手・効果・お願い）を置き、本文は章（`section`）ごとに進め、最後に `closing`（お願い・次の一手）。
- **見出しだけで話が通じる**。構成案の段階で `message` だけを上から読み、つながらなければ並べ替える。1つの章は「主張 → 根拠2〜3枚」。
- 相手が決める会議なら、決めてほしいことを要旨と最後の両方に書く。

## 見出し（message）

- **結論の文にする**。「問い合わせ件数の推移」ではなく「問い合わせは2年で1.6倍に増えた」。できれば数字を入れる。
- 45字以内（2行に収まる）。句点（。）で終えない。「〜し、〜する」で2つ言いたくなったら枚を分ける。
- 見出しは全部の枚で同じ位置・同じ大きさ（書き出しが自動でそろえる）。グラフの名前は `title`（小見出し）に書く。

## 何で見せるか（問い → 形）

| 言いたいこと | 形（kind / body.type） |
|---|---|
| 増えた・減った（時間の変化） | `chart` `line`（点が多い）／`column`（期が6つ以下） |
| どれが大きいか（比べる） | `chart` `bar`（横棒。大きい順に並べる） |
| 内訳・構成 | `chart` `stacked`（積み上げ）／`bar`（％の内訳） |
| A から B への増減の要因 | `chart` `waterfall` |
| 2つの軸で選ぶ・優先度 | `matrix`（2×2） |
| 推奨案と見直し条件 | [戦略案の比較](strategy.md) `options` |
| 時間短縮・追加負担の変動と費用 | [工数の感度分析](strategy.md) `sensitivity` |
| 試行や継続の条件と対応 | [段階別の投資判断](strategy.md) `gates` |
| 案や製品の比較・評価 | `table`（勧める案の列を `highlight`。評価は `H0`〜`H4` か ◎○△×） |
| 1つの大きな数字 | `stats`（目安3つ、上限4つ、パネル内は3つ。`delta` で増減） |
| 内訳・判断の観点 | [ロジックツリー](diagrams.md) `tree`。足せる数量か、問いの分解かを選ぶ |
| 施策が効く条件・逆効果 | [因果関係図](diagrams.md) `causal`。仮説に検証指標を付ける |
| 手順・新しい流れ | `flow`（目安5段、上限6段。要の段に `highlight`） |
| 予定・進め方 | `timeline`（期・行・節目） |
| 前と後・案Aと案B | `two`（`arrow: true` で前→後、勧める側に `emphasis`） |
| 同じ重さの3〜4つ（柱・理由・拠点） | `cards`（アイコンか写真つき。勧めるものに `highlight`） |
| 現場・ものの様子を見せる | `image`（`layout` は下の表） |
| 要点を並べる | `bullets` の `{head, text}`（見出しつきの行）。ただの箇条書きは最後の手段 |

## グラフ・表の作法

- **強調は1か所**。言いたいことに当たる棒・行・列だけを差し色（`highlight`）にし、ほかは灰色。強調が無いと check が △ を出す。
- **凡例より直接の名前**。値は棒の上、線の名前は線の端に出る（自動）。系列は3つまで。
- 棒は**大きい順**に並べる（時間の順番があるものを除く）。棒グラフの軸は0から（自動）。
- **単位**は `unit`、**出典**は `source`（数字を使う枚は必ず）。注は `note`。
- 「だから何か」が読み取りにくい図には `takeaway`（右の囲み。1つ目が結論、2つ目以降が根拠）。
- 伸び・差を言いたいときは `delta`（`column` の2本の棒の間に「1.6倍」などの札）。
- 表は6行×5列ほどまで。数字の列は右寄せ（自動）。長い文は表に入れず `bullets` に。
- 飾りの線・帯・影・立体は使わない（見出しの下線・端の色帯は「AI が作った感じ」になる）。

## 型ごとの body

| kind | body |
|---|---|
| `title` | `subtitle`・`presenter`・`date`・`image`（右半分に写真） |
| `agenda` | `items`（省略すると `section` の題を並べる）・`current`（今の章の番号。ほかは薄く） |
| `summary` | `items: [{"head": "現状", "text": "…", "icon"}]`（番号つきの行。`icon` があれば番号の代わり）。[決裁要旨](decision.md#本編と質疑用の補足) は `focus` と見出し付き2〜3項目を使う |
| `section` | `no`（「01」など）・`image`（全面に写真を敷き、暗く沈める）。この枚のあとの枚の左上に章の名前が出る |
| `bullets` | `items: ["文" か {"text", "sub": ["文"]} か {"head", "text"}]` |
| `two` | `left`・`right`: `{"head", "items", "icon"}`・`arrow`（前→後）・`emphasis`（`"left"`/`"right"`） |
| `stats` | `items: [{"value": "30分", "label": "…", "delta": "−3.7時間", "good": "down", "note": "現在 4.2時間", "icon"}]`（4つまで。`delta` は − で始まると赤、`good: "down"` なら減るのが良い＝緑） |
| `cards` | `items: [{"icon" か "image", "head", "text" か "items", "highlight"}]`（2〜6枚。5枚からは2段）。3つの柱・選ばれる理由・拠点の紹介など、並べて同じ重さのもの |
| `chart` | 下の表 |
| `tree` | `root`、`branches` 2〜4本。数値型は `total`、`unit` と各枝の `value` が必要。[例](diagrams.md) |
| `causal` | `trigger`、`paths` 2〜3本。各行に `via`、`effect`、`measure`。逆効果に `risk: true`。[例](diagrams.md) |
| `flow` | `steps: [{"head", "text" か "items", "highlight", "icon"}]`（6つまで）。下に指標を示す場合は `measures: [{"label":"初回回答の目標","value":"30分以内","highlight":true},{"label":"作業時間の試算","value":"月60時間減"}]`（2〜3個）。単位は値に入れ、手順の説明は2行程度にする |
| `matrix` | `x`・`y`: `{"label", "low", "high"}`・`quadrants: [左上, 右上, 左下, 右下]`・`focus`（`"tr"` など、色を付ける象限）・`items: [{"label", "x": 0〜1, "y": 0〜1, "highlight", "size": 0〜1}]` |
| `timeline` | `periods: ["12月", …]`・`rows: [{"name", "start", "end", "label", "highlight"}]`（start・end は periods の番号。end を含む）・`milestones: [{"at", "label", "highlight"}]` |
| `options` | 2〜4案の `options`、任意の `recommend`、必須の `switchIf`。[例](strategy.md) |
| `sensitivity` | `budgetYen`、`months`、月間の `saved` と `added`、比較する2点の `cases`。[例](strategy.md) |
| `gates` | 2〜3段階の `stages` に時点・担当・条件・条件を満たした場合と満たさない場合の行動。[例](strategy.md) |
| `table` | `head`・`rows`・`highlight: {"col": 2}` か `{"row": 0}`・`widths`（列の幅の比）・`align`（列ごとの `"left"`・`"center"`・`"right"`。省くと自動）。セルに `H0`〜`H4` でハーベイボール |
| `quote` | `text`・`by`・`image`（左に写真。話した人・現場） |
| `image` | `image`（写真）・`layout`・`caption`（`fit`・`fill` のとき）・`items` か `text`（`half` のとき）・`side`（`half` で写真を `"left"` に） |
| `closing` | `items`（5つまで。`{head, text}` なら見出しつきの行。`icon` で番号の代わり）・`contact` |
| `panels` | 読む資料用。`panels: [{"title", "kind", "body", "note"}]`（1〜4つ）・`layout`（`"main"` で1つ目を左に大きく、残りを右に縦に並べる）・`cols`（列の数。省くと4つは2×2、2〜3つは横並び）。`kind` は `chart`・`table`・`timeline`・`bullets`・`stats`（`items: [{"value", "label", "sub", "highlight"}]` 3つまで）・`text`（`text`）・`matrix`（大きい枠だけ）。`body` は同じ名前の型と同じ書き方。`note` は図の下の示唆の一行（必ず書く） |

`image` の `layout`:

| layout | 見え方 | 向くもの |
|---|---|---|
| `fit`（既定） | 本文の枠に全体を収める | 画面のスクリーンショット・図・製品の写真 |
| `fill` | 本文の枠いっぱいに敷き、はみ出しを切る | 現場・様子の写真（`takeaway` と組める） |
| `half` | 写真が片側の縦いっぱい、反対側に見出しと `items` | 「現場の声」「拠点の紹介」など、写真と3点の説明 |
| `full` | 写真が全面、下の暗い帯に見出し | 章の入り・印象を残したい1枚（1つの資料に1〜2枚まで） |

## アイコン・写真

- **アイコン**は Lucide（約1,900種・ISC）。名前は英語なので `slides icons <英単語>` で探す（例: `growth` → `trending-up`、`time` → `clock`、`safe` → `shield-check`）。色はデザインに合わせて自動で付く。
  - 使うのは `summary`・`bullets`（`head` つき）・`cards`・`flow`・`stats`・`two`・`closing`・`image` の `half`。**1枚の中では全部の項目に付けるか、どれにも付けない**（一部だけだと check が △）。
  - 言葉の飾りではなく、目で項目を見分けるために使う。意味が伝わらないアイコン（抽象的な形）より、付けないほうがよい。
- **写真**は、本人の写真（`slides photo <id> /パス/写真.jpg`）か、Wikimedia Commons（`slides photos <英語の語>` → `slides photo <id> "File:…"`）。
  - `photos` は候補の一覧と、番号つきの縮小の一覧（1枚の画像）を出す。**一覧の画像を開いて見てから選ぶ**。人の顔がはっきり写るもの・ロゴや看板が主役のもの・説明と違う場所のものは避ける。
  - Commons から取るのはパブリックドメイン・CC0・CC BY・CC BY-SA だけ（ほかは断る）。クレジット（作者／ライセンス／Wikimedia Commons）は写真の隣の `.json` に残り、その枚の左下に自動で出る。本人の写真ならクレジットは出ない。別の出典なら、その枚に `credit: "撮影：田中"` を書く。
  - 保存先は `media/<id>/<名前>.jpg`（ワークスペースの `data/slide-deck/` の中。長い辺 1920px に縮める）。`body` にはこの相対パスを書く。
  - **画面のスクリーンショット**は `image` の `fit` で見せる（細い枠が付く）。`fill`・`half`・`full`・表紙・章に使うと、端が切れて文字が途中で切れる。
  - 写真は「その場の様子」を見せるときだけ使う。イメージ写真（握手・電球・笑顔の会議）は使わない。合う写真が見つからなければ、写真を使わない形にする。


`chart` の body:

| 項目 | 中身 |
|---|---|
| `type` | `column`（縦棒）・`stacked`（積み上げ）・`bar`（横棒）・`line`（線）・`waterfall` |
| `categories` | 軸の名前（期・項目） |
| `values` か `series` | 1系列は `values: [数]`、複数は `series: [{"name", "values"}]`（`categories` と同じ数。数値に単位を混ぜない。図形の横棒とウォーターフォールは1系列） |
| `highlight` | 強調する番号か名前（複数なら配列） |
| `unit`・`suffix`・`decimals` | 単位（左上）・値の後ろに付ける文字（`"%"`）・小数の桁 |
| `delta` | `{"from": 0, "to": 5, "label": "1.6倍"}`（縦棒） |
| `marks` | 線グラフの縦の点線 `[{"at": 3, "label": "新料金開始"}]` |
| `totals`・`good` | ウォーターフォールの合計の棒（既定は最初と最後）・`"down"` なら減るほうを緑に（費用・時間） |
| `netChange`・`forecast` | 単独のウォーターフォール用。`netChange: true` は両端の差（終点−始点）を線の上に表示。`forecast: true` は最後の棒を淡色と輪郭で表す。どちらかを使うときは `unit` と `values: [始点, 増減…, 終点]` が必要。内訳の合計を検査する。`series`・`totals`・パネル内では使えない。見込みは軸の名前にも明記する。 |
| `editable` | `true` で PowerPoint の本物のグラフにする（「データの編集」で数字を直せる）。毎月の報告など、あとで本人が数字を変える枚だけに使う。見た目は図形版に近づけてあるが少し違う。`delta`（差の札）・`marks`（縦の点線）は付かず、`waterfall` は図形のまま。縮小画像も書き出したグラフから描く |

## 読む資料（`deck.density: "read"`）

事前に配る・メールで送る・役員が読む資料は、話し手がいなくても1枚で伝わるように詰める。

- 1枚 = 結論の見出し（`message`）＋図を2〜4つ（`panels`）。各図に小見出し（何の図か・単位）と示唆の一行（`note`。「だから何か」）を付ける。見出しは、示唆を束ねた1文にする。
- 形の選び方: 現状の把握は2×2（4つの図で事実を重ねる）、案の比較は `layout: "main"`（左に大きく比較の表、右に根拠の図と注意点）、進め方は3列（日程・判断の基準・お願い）。
- 文字は自動で小さくなる（本文 12pt 前後）。それでも △ が出たら言葉を削る。図の数は増やさない（4つまで）。
- 出典（`source`）と注（`note`）は欄外に必ず書く。読む人が確かめられるように。
- 冒頭に要旨（`summary`）を1枚置く。全体で 5〜8枚を目安にする。

## フォレスト（`design: "forest"`）

- 発表用で使う。写真付きの表紙は題を意味の切れ目で2行まで、各行は全角9字以内、副題は全角24字程度にする。小見出しに対象と期間、見出しに判断を置く。
- `chart` で数字を際立たせるときは `takeaway: ["62%", "全1,240件に占める\nよくある20の質問の割合"]` のように、数値と短い説明の2項目にする。先頭は半角数字から始めて全角換算4字以内、説明は合計22字以内、2行まで。単位、期間、母数を図と照合し、同じ数字を見出しで繰り返さない。条件外は通常の囲み。根拠が弱い数字は大きくしない。
- `summary` と `closing` の各項目は短い `head`（全角6字まで）と `text` で作る。時期や判断項目が見出しなら番号もアイコンも省ける。1行に収まる本文を優先する。
- 読む資料では標準の密度を保ち、配色だけを使う。会社テンプレートと既存の選択を優先する。

## 見直し（縮小画像を全部見る）

| 見るところ | 直し方 |
|---|---|
| 文字のはみ出し・重なり（ラベル同士・線と文字）。箱からのはみ出しと、文字が縮んだ所は `build` が △ で知らせる（重なりは知らせないので目で見る） | 文を短く・項目を減らす・`widths` を変える・枚を分ける |
| 写真付きの表紙で題・副題の末尾1文字だけが次の行に残っていないか | 意味の切れ目で改行し、副題は短くする。はみ出し警告がなくても画像で見る |
| 見出しが結論になっているか、2行以内か | message を言い直す |
| 強調している所が、見出しの言っていることと同じか | `highlight` を直す |
| 大きな空白・詰まりすぎ | 文字の大きさ・行の高さ・改行の位置は書き出しが中身に合わせて決める（`typeset.js`）。空白を埋めるための文は足さない。それでも空くなら形を変える・`takeaway` を足す、詰まるなら項目を減らす |
| 出典・単位が入っているか | `source`・`unit` |
| 同じ形が3枚以上続いていないか | どれかを図・表に |

- 書き出したファイルは `slides build` が XML として読めるかを確かめる。Quick Look は一部の図形を描かないので、図形は Quick Look でも描ける形で作ってある（変えるときは縮小画像で確かめる）。
