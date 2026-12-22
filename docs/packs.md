# パック（職種や仕事ごとの機能のまとまり）

> 最終更新: 2026-12-22
> 変更履歴: 2026-12-21 パックの画面ファイルを保護対象に指定したときの扱いと検査を追記
> 変更履歴: 2026-12-21 会計帳簿を標準パックに追加し、手元版との併存方法を記載
> 変更履歴: 2026-12-21 新規ワークスペースの初期パックにブラウザを追加
> 変更履歴: 2026-12-20 枠の中のパックを、パックの `en.js` の表で訳せるようにした（`DSUI.translate`）
> 変更履歴: 2026-12-20 どの作業フォルダでも使うスキルの指定（`skills_scope: user`）と、標準パック「開発の道具」を足した
> 変更履歴: 2026-12-18 PC版の丸いタブと分類ごとの移動を追加
> 変更履歴: 2026-12-17 画面のあるパックの改造版（`tools/pack_remix.py`）と、手元で直したパックの変更を引き継ぐ更新を足した
> 変更履歴: 2026-12-15 画面の呼び方を「パック」と「セット」にそろえ、「機能」をやめた
> 変更履歴: 2026-12-15 自分の拡張を、`extends` でどのパックへの追加かと結び付けられるようにした（親を止めると拡張も止まる。マイパックの親のカードに「自分の追加」）
> 変更履歴: 2026-12-15 公式の一覧に通し番号（`serial`）を足し、前に確かめたものより古い署名付きの一覧を断るようにした（取り下げ前への巻き戻しを防ぐ）
> 変更履歴: 2026-12-15 マイパックの「…」に［問題を知らせる］を足した（置き場の GitHub の通報用テンプレートを開く。`tools/pack_flag.py`・`pack-flag.js`）
> 変更履歴: 2026-12-15 置き場の取り下げ（`revoked`）を読み、当たるパックを手元で止める・知らせるようにした（`tools/pack_revoke.py`・`pack revoked`）
> 変更履歴: 2026-12-15 本体の外のパックの AI への指示を点検し、入れる前の確認に全文と危ない行の印を出すようにした（`pack_lint.ai_findings`・`packs.ai_review`）
> 変更履歴: 2026-12-15 枠の中の画面が外のページへ移ったら、本体がその枠を止めるようにした（窓口を使わせない）。外へ移る書き方は `pack check`・申請・置き場の CI で断る。置き場の CI が本体の id をすべて予約するようにした
> 変更履歴: 2026-12-15 公式の名義を作者 ID `dayshirube` で見分けるようにした（置き場の CI で管理者だけに許す）
> 変更履歴: 2026-12-12 本体の外のパックも `features` で同じ一覧の機能を一緒に追加・利用できるようにした
> 変更履歴: 2026-12-12 自分のパックを画面から公式の置き場に申請する「みんなに公開を申請」（fork と PR。`tools/pack_propose.py`）を追加
> 変更履歴: 2026-12-12 今日の画面の上に欄を足す場所 `today.top` を追加（標準パックの `packSlotAdd`・枠のパックの `cards`・自分の拡張の `Bridge.slot`）
> 変更履歴: 2026-12-09 パックをファイル1つ（ZIP）で書き出す・取り込む（`pack export`・`pack add <ファイル.zip>`・画面の「ファイルに書き出す」「ファイルから追加」）を足した
> 変更履歴: 2026-12-07 マイパックの公式パック・機能（パックに含まれる機能も）にスイッチを戻し、持ったまま止める・再開できるようにした（paused。`pack pause|resume`）。外すのは「…」
> 変更履歴: 2026-12-07 派生・版の履歴・公開範囲・配布候補・着せ替えの作り変えを「作る」タブ（#/packs?tab=create）に移し、見つける・マイパックからは外した
> 変更履歴: 2026-12-07 入れても会話を始めず、画面を初めて開いたとき右下で案内するようにした。サイドバーの数字とストアのお知らせ・準備済みにするをやめ、公式のパックはスイッチをやめて「外す」だけにした
> 変更履歴: 2026-12-07 単位を「機能」と「パック（機能のセット）」に分けた。「業務の基本」をボード・メンバー・メモ帳・ふりかえりの機能に分け、pack.yaml に category を足し、ストアを機能の一覧・セットのカード・アプリのページ型の詳細にした
> 変更履歴: 2026-12-07 閉じるボタンだけの共通ダイアログを追加
> 変更履歴: 2026-12-07 共通ダイアログに入力を検証する追加の確定操作を追加
> 変更履歴: 2026-12-07 共通ダイアログの入力欄を連動させる onChange を追加
> 変更履歴: 2026-12-05 版の履歴（CHANGELOG.md）・派生の木・派生の公開範囲（sharing）を追記
> 変更履歴: 2026-12-05 公式パックの値の派生と customize・overrides.yaml を追記
> 変更履歴: 2026-12-05 配布元とIDを指定した着せ替えの派生の配布、追加、更新を追記
> 変更履歴: 2026-12-05 コード派生の競合を3つの版とAIの案から解消し、差分を確認して取り込む手順を追記
> 変更履歴: 2026-12-05 公式パックを自分用にコード派生させ、差分を確認して元の更新を取り込めるようにした
> 変更履歴: 2026-12-05 着せ替えをもとに派生を作り、変更していない項目で元の更新を引き継ぐ手順を追加
> 変更履歴: 2026-12-05 マイパックの準備完了・更新確認・アンインストールをカード右下の「…」に移動
> 変更履歴: 2026-12-05 サイドバー・上部タブと重なる本文の見出しを省くルールを追加
> 変更履歴: 2026-12-05 pack check が px の文字の大きさを助言として知らせるようにした
> 変更履歴: 2026-12-05 パックの CSS の文字の大きさを calc(Npx * var(--fs, 1)) で書くことを追記（公式パックも直した）
> 変更履歴: 2026-12-05 公式の着せ替えを5つ足した（セピア・くっきり・夜の書斎・森と苔・桜）。設定の「見た目」から入れて選べる
> 変更履歴: 2026-12-05 DSUI.theme() が角丸・文字の大きさも受け取り、開いている間の見た目の変更も当て直すようにした
> 変更履歴: 2026-12-05 着せ替えを値だけで書く形（theme.yaml・tools/theme.py）にし、点検を足した。設定の「見た目」で選ぶ・入れたら選ぶ。ワークスペースのパック・置き場のパックでも theme.yaml の着せ替えを使える（`pack new --skin`・公開前点検では見やすさの警告もエラー）。設定の「見た目」から作る・直す。
> 変更履歴: 2026-12-04 デザインパック（CSS 変数だけで本体の見た目を着せ替えるパック）と、見本の「和紙と墨」（skin-sumi）を足した。背景のにじみの色を `--orb-1`〜`--orb-3` で変えられるようにした。
> 変更履歴: 2026-12-03 公開済みのコミットから配布一覧の項目を生成し、固定したコミットのファイルを取り込めるようにした。
> 変更履歴: 2026-12-03 承認した配布候補を GitHub の作業ブランチに送る操作を追加。
> 変更履歴: 2026-12-03 公式一覧の署名が新しい一覧に合わないときは前回確かめた一覧を出し、お知らせを控えめにした。署名を置く手順を足した。
> 変更履歴: 2026-12-03 配布候補の承認記録と送信前のローカル照合を追加。
> 変更履歴: 2026-12-03 配布候補の差分と公開前点検を追加。
> 変更履歴: 2026-12-03 配布候補を手元で作る `pack publish --preview` を追加。
> 変更履歴: 2026-12-03 `/make-pack` の試作用ワークスペースと保存の競合確認を追記
> 変更履歴: 2026-12-03 開発者ページ（置き場の developers・パックの author_id）を足した。パックを作る手順をスキル `/make-pack`（本体の `skills/make-pack/`）にした。ソフトエンジニアパックを「チケット管理」に改名
> 2026-12-02 部品（DSUI）を標準パックでも使えるようにし、タブ・札・空のとき・入力つきの枠・訳と日付の約束を足した。
> 2026-12-02 パックを作るときのアイコンの完了条件と `pack check` を追加。
> 変更履歴: 2026-12-03 マイパックを持っているパックだけにし、止める（paused）とアンインストールを分けた。部品の枠（DSUI.dialog）に error・more、知らせに warn、タブと切り替えにアイコン、画面に出す日付（DSUI.date の md・weekday・mdw・title）を足した。2026-12-01 見せる部品（pack-blocks）を足した。パックを入れると、チャットで AI が使い始めを手伝う（できることの紹介・準備）。キーの無い画面に文字キーを自動で振る。枠の中の画面で、パックのフォルダの動画（.webm・.mp4）を再生できるようにした。公式パック「プロジェクト管理」（pm）を足した。README に画像・SVG・draw.io・HTML・Mermaid を載せられるようにした（/pack-doc/）。2026-11-30 README.md（カードを押すと開く説明）・「見つける」の手元のパック・枠の中では form の送信と confirm() が使えないことを足した。朝の計画（morning）と棚卸（review）のスキルを「業務の基本」パックから本体に戻した（「今日」とセットのため）。画面を「見つける」と「マイパック」に分けた。自分の拡張（extensions/）もパックの画面と pack コマンドで入れる・外すにした。pack new。公式の置き場（github.com/dayshirube/packs）を既定にし、一覧のコミットとハッシュで改ざんを確かめる。置き場の一覧（catalog.json）と更新を足した。本体の外のパックはサーバーのコードを使わず、画面は枠の中（sandbox の iframe）で窓口だけを通す形にした。ワークスペースのパック（自分や他の人のもの）・権限の申告と確認・pack add を足した。パックにハーネスを持たせた。段階0（宣言だけのパック）を追加。学習パックがコード（画面・サーバー・スキル・ルール）を持つ形にした。画面に欄を差し込む場所（packSlot）・パックの CSS・Codex へのルールを足した。Jira をソフトエンジニアパックへ移し、差し込む場所・切り替えの中の画面（packSub）・データの雛形・点検などのつなぎ目を足した

## 結論

- 新しく作るパックには設定の開発者プロフィール（名前・開発者 ID・64px のアイコン）を写します。既存パックも `pack.yaml` とカタログに `author`・`author_id`・`author_icon`（64×64 PNG の data URL）を指定できます。作者名を押すと開発者ページが開きます（下の「開発者ページ」）。

- 本体は最小（チャット・今日・AI エージェント・AIの道具箱・設定・パック）。それ以外の画面とスキルは **パック** にまとめ、使う人が入れる・外すを選ぶ。
- パックは2通り。**宣言だけのパック**（`pack.yaml` で本体の画面とスキルを指すだけ。コードは本体の中）と、**コードを持つパック**（画面・サーバーの処理・スキル・AI へのルール・データの雛形を `packs/<id>/` に持つ。今は「学習」と「チケット管理」など）。
- パックを入れても会話は始めない。その画面（パックから入った機能は、そのパックの画面のどれか）を初めて開いたとき、右下に案内（`pack-welcome.js` の `packStartCard`）を出す。**AI と始める** で専用の新しいチャットを開き、AI がパックのスキル・ルールを読んで初回の準備を手伝う。**自分で始める**（会話を始めたあとは **準備できた**）か × で閉じると準備済みになり、もう出ない。対象は案内の記録が `pending`・`started` のパック（記録の無い古いパックは出さない）。同じ AI が4件の会話で応答中なら知らせ、案内は次に開いたときも残る。
- 閉じると案内カードだけが消え、開いているパックの画面はそのまま使える。閉じたことの保存に失敗したときは、案内カードを戻して知らせる。
- サイドバーの数字とストアのお知らせは出さない。マイパックの「…」の **案内を始める** でいつでも案内を受けられる。設定の「パックの使い始めを AI が手伝う」（`preferences.pack_welcome`）をオフにすると、右下の案内を出さない。
- 外すと、画面はサイドバーから、スキルは AI（`.claude/skills`・`.agents/skills`）から、ルールは `.claude/rules/` から外れ、コードを持つパックは読み込まれなくなる（画面は開き直したとき）。データは消えない。
- 入れる・外すは、画面のサイドバーの「パック」→「マイパック」か `python3 tools/tasks.py pack [on|off <id>]`。状態はワークスペースの `data/packs.yaml`（`installed_official`: 入れた標準パック、`enabled`: 入れたワークスペースのパック、`paused`: 持ったまま止めている標準パック・機能。パックに含まれる機能も個別に止められる。旧形式の `disabled` も読み込む）。マイパックのスイッチで止める・再開する（公式は `paused` に書く。`pack pause|resume <id>`・`POST /api/packs {action: "pause", id, paused}`。`tools/packs.py` の `set_paused`）。マイパックに残り、止めた機能の画面・スキルは外れる。手元・カタログのパック、着せ替え、派生と切り替える間の公式パックは入れる・外すのスイッチ。外すのは「…」の **外す** か `pack uninstall <id>`（標準は持たない状態に戻す・カタログから入れたものは消す・自作は `packs/_uninstalled/` に移して「見つける」から戻せる。記録は残る）。
- パックの置き場は2つ。**本体の `packs/`**（標準パック。新規ワークスペースでは「業務の基本」「カレンダー」「ブラウザ」が入った状態で始まり、ほかはストアで追加する）と、**ワークスペースの `packs/`**（自分や他の人のもの。最初は外れていて、権限と動くものを本人が確かめてから入れる）。

```mermaid
flowchart LR
  def["&nbsp;本体の packs/&lt;id&gt;/pack.yaml&nbsp;"] --> py["&nbsp;tools/packs.py&nbsp;"]
  st["&nbsp;data/packs.yaml（disabled）&nbsp;"] --> py
  py --> nav["&nbsp;サイドバー（外したパックの画面を隠す）&nbsp;"]
  py --> sk["&nbsp;スキルのリンク（setup.link_skills）&nbsp;"]
```

## パックのフォルダ

```
packs/learning/
  pack.yaml        id・名前・画面（routes）・読み込む JS（scripts）・CSS（styles）
  README.md        パックの説明。画面の「パック」でカードを押すと資料として開く（8000字まで。無ければ description と中身の表だけ）
  docs/            説明に載せる画像・図。README から相対パスで ![説明](docs/shot.png)・![](docs/図.svg)・![図](docs/構成.drawio)・![見本](docs/demo.html "高さ") と書き、```mermaid も描く
                   README の最初の画像（png・jpg・webp・gif・svg）は「見つける」のおすすめ枠とカードの画面写真になる（無いときはアイコン。パック（セット）は中の機能の写真）
  notebook.js      画面。/packs.js にまとめて、本体の router.js の後・boot.js の前に読む。packView({route, title, render, after, icon}) で画面とサイドバーの項目を足す
  server.py        サーバーの処理。tasks.py が parts の後に同じ名前空間へ読み込む。最後に pack_register(<id>, ...) で本体のつなぎ目に登録する
  notebook.css     見た目。/packs.css にまとめて、本体の CSS の後に読む
  rules.md         AI へのルール。入れているとき .claude/rules/pack-<id>.md にリンクされ、Codex 向けに AGENTS.md の「入れているパックのルール」の区画にも載る
  skills/learn/    スキル。入れているとき .claude/skills・.agents/skills にリンクされる
  harness.yaml     AI に守らせる約束（形は本体の rules/harness.yaml と同じ）。入れているとき、本体の既定の後に足して各 AI へ配る
  data/            データの雛形（例: packs/engineer/data/jira.yaml）。入れたとき、ワークスペースの data/ に無いものだけ写す
```

### 画面のつなぎ目

標準パック「旅のしおり」（`travel-planner`）は、写真で行き先を選び、日ごとの旅程・地図・為替・費用・現地ガイドをまとめて持ち歩けます。出発前は予約・やること・持ち物を整え、旅行中は今日の次の予定をすぐ開けます。過去の旅行は年ごとの一覧から開き、撮影日別のアルバムを見返せます。AIの `/travel-plan` と画面で、同じ旅行を版付きで保存します。画面と見本の旅は英語でも使えます。[旅のしおりの使い方](../packs/travel-planner/README.md)

標準パック「AI管制塔」（`ai-sessions`）は、終わった往復を到着順に記録し、元の依頼と結果を一件ずつ確認できる。「この件で話す」で依頼を見返しながら相談でき、「新しい依頼」でパック内から仕事を始められる。[パックの説明](../packs/ai-sessions/README.md)

| 関数 | 使い方 |
|---|---|
| `packView({route, title, render, after, icon, chat})` | 画面とサイドバーの項目を足す。画面固有の `icon`（SVG の中身）を省くと `pack.yaml` のパックアイコンを使う。標準パックでは任意の `chat.placeholder` で右下のチャットの入力例を、`chat.action`（`{label, run}`）で「…」の操作を1つ指定できる。入力例とラベルは表示時に翻訳する（入力例は文字を返す関数でもよい）。`chat.context()` が `{label, text, how}` を返すと、`label` を小窓に出し、`text` を発言に添える（前の発言から変わったときだけ。`how` は会話の最初だけ）。場所が変わったら `screenChat.look()` を呼ぶ。`chat.before()` は送る直前に呼ばれ、書きかけの保存に使う（失敗すると送らない）。画面の一番外の要素に `data-live-view` を付けると、本体の描き直しでその要素に触れず、フォーカスや入力が残る。`data-chat-dock` を付けた要素があると、小窓はその幅で下側に重なる |
| `packSlotAdd(場所, 関数)` | 本体の画面の決まった場所に欄を足す。関数は HTML を返す（空なら出さない） |
| `packSub({route, render, shown, badge})` | 切り替えの中の画面を足す（ボードの中の「チケット」）。場所は本体の `NAV_SUBS` に書いておく。`shown` が偽なら切り替えに出さない、`badge` は切り替えに出す数 |

| 場所 | どこか | 引数 |
|---|---|---|
| `today.top` | 今日の画面の上（日付の帯と件数の間。横長の欄） | 表示している日 |
| `today.side` | 今日の画面の右の列（フォーカスの上） | 表示している日 |
| `chat.sidebar` | チャット左側の会話一覧への操作 | 折りたたみ中かどうか（真偽値） |
| `today.tasks` | 同じ列の「未整理」の下 | 表示している日 |
| `today.personal` | 自分時間の今日の画面の、数字の行の下（横長の欄） | 表示している日 |
| `today.personal.side` | 自分時間の今日の画面の右の列（今週の空き時間の下） | 表示している日 |
| `task.badges` | タスクの札の印 | タスク |
| `task.detail` | タスクの詳細の欄 | タスク |
| `settings.integrations` | 設定の「連携」 | - |
| `data` | データを読み込んだとき（HTML は返さない。パックの変数を組み立てる） | data.js の中身 |

本体が出す知らせ（`window` のイベント）: `bridge:chat-read`（`detail.sid`）は、本人が普段のチャットでその会話を開いた・読んでいる間に返事が届いた・続けて送ったときに出る。

### サーバーのつなぎ目（pack_register）

| 種類 | 形 | 本体のどこで呼ぶか |
|---|---|---|
| `payload` | `{キー: 関数()}` | 画面のデータ（data.js）。学習は `learning` |
| `get` / `post` | `{パス: 関数(q)}` / `{パス: 関数(req)}` | `GET` / `POST /api/...`（POST は編集モードと同じ約束） |
| `jpeg` | `{パス: 関数(q) -> bytes}` | 標準パックの写真を `/api/pack-image/<id>` で表示。入っているパックだけが返し、画像を同一オリジンに限定する |
| `cli` | `{コマンド: 関数(argv)}` | `tasks.py <コマンド>`（学習は learn・learn-note・learn-review・learn-level） |
| `summary` | `[関数(day) -> 行]` | `tasks.py summary`（会話の始めに AI が読む） |
| `doc_saved` | `[関数(Path)]` | 画面で資料を保存したあと |
| `chat_completed` | `[関数(ジョブID, ジョブ)]` | チャットの一往復が終了したとき。自動引き継ぎは最後のAIが終了したとき |
| `check` | `[関数(errors, warnings)]` | `tasks.py check`（パックのデータの点検） |
| `task_label` | `[関数(task) -> 文字]` | `tasks.py summary` のタスクの行の印（外部チケットの番号など） |
| `title_prefix` | `[関数(task) -> 文字]` | 作業フォルダの TASKS.md のタスクの題の頭 |

- 本体は `pack_hooks(種類)`・`pack_hook(種類, 名前)` で、**入っているパックの処理だけ**を呼ぶ。外したパックの server.py も読み込みはするので、切り替えに serve の再起動は要らない。
- 公式のパックは本体と一緒に版を上げるので、画面・サーバーとも本体の関数をそのまま使ってよい（他の人のパックに見せる約束は、拡張 API 2 で決める）。
- 本体の画面がパックの関数を呼ぶところ（資料の画面の章めくり・カレンダーのノートのリンク）は `typeof 関数 === "function"` で確かめてから呼ぶ。
- 会話の始めのフック（`tools/hooks/folder_brief.py`）の「学びの記録」の案内は、学習パックを入れているときだけ出す。

## パック ＝ 機能・スキル・ハーネスのセット

| 中身 | 本体（全員共通） | パック（入れた人だけ） |
|---|---|---|
| 画面 | チャット・今日・AI エージェント・AIの道具箱・設定・パック | `packView`・`packSub`・`packSlotAdd` で足す |
| スキル | `skills/`（setup・task・morning・review など） | `packs/<id>/skills/` |
| ルール（文） | `rules/BRIDGE.md` | `packs/<id>/rules.md`（`.claude/rules/pack-<id>.md`・AGENTS.md の区画） |
| ハーネス | `rules/harness.yaml` | `packs/<id>/harness.yaml` |

- ハーネスの重ね方: 本体の既定 → 入っているパック → 人ごとの `data/harness.yaml`。人ごとに `disable:` でやめられる。
- パックの画面ファイル（`.html`・`.htm`・`.js`・`.mjs`・`.cjs`・`.css`）を `protect` に書いても、全チャットの保護には加わらない。外部パックの `pack check` では警告する。集計や記事作成で画面を変更させたくないときは、スキルや `never` に作業範囲と保存先を書く。保存データや本人の指定の扱いは [ハーネス](harness.md) を参照。
- パックを入れる・外すと、スキル・ルールのリンク、AGENTS.md の区画、ハーネス（`tasks.py harness build`）をまとめて配り直す。
- 例: チケット管理パックは「外部のチケットには自動で書き込まない」を持つ（本体の既定は Teams・メールだけ）。

## 使う人と作る人の画面（2026-12-07）

| タブ | 誰向け | 出すもの |
|---|---|---|
| 見つける | 使う人 | おすすめ・セット・パック・みんなのパック。説明は版の履歴・派生・公開範囲を出さない |
| マイパック | 使う人 | 持っているセット・パック・着せ替え。スイッチで止める・再開（セットに含まれるパックも個別に）。「…」は 外す・案内を始める・単独でも使う・更新を確認 だけ |
| 作る（`#/packs?tab=create`、`packCreate`） | 作る人 | AI と作る（チャットの下書き）・自分のパックと派生・作り変えられる公式パック（持っているもの）。「…」に 値の派生・コード派生・更新の取り込み・配布候補・これをもとに作る・元から切り離す。説明に版の履歴・派生・公開範囲 |

## 相談と工夫

PC のローカル画面から `POST /api/pack-community` を使う。実装は `tools/pack_community.py`、画面は `app/js/features/pack-community.js` と `pack-ideas.js`。スマホ・Cloud 経由の書き込み、パックの枠内からの操作には対応しない。[実画面の使い方](../app/guide/ja/packs.md#相談して工夫を試す) と [検討した案](pack-community.md) も参照。

- 最初はワークスペースの `data/pack-community/` に記録する。公式、カタログからの導入、作者 ID のある自作パックでグループを使える。キーはパック ID と出所（公式、作者 ID、なければカタログ等）のハッシュ。同じ作者 ID を保つと自作側と配布先で同じグループを選べる。
- 参加者は同じ共有フォルダを指定する。配下の `DayShirube-<キー>/room.json` に部屋と作成者の ID があり、投稿は操作ごとにランダムな ID の JSON を書く。作成者を画面上の管理者とする。投稿・返信・状態・結果だけに本文があり、投稿・返信だけに選んだ設定が付く。識別子、日時、表示名、対象と版も記録する。取り下げは履歴に追記する。手元に戻ってもファイルは消えない。
- 管理者は公式作者を保証するものではない。共有フォルダの読み書きと同期は各自で管理する。書き手はすべてのファイルを変更できるため、信頼できる少人数で使う。同期が遅れたときは更新を押す。未読は管理者と投稿・返信・反応した参加者に表示する。端末の通知配信は行わない。
- ［確認待ち］は配布済みの手元の版を指定する。配布自体は従来の手順で行う。確認はその記録と同じ版で受け付け、参加者と端末ごとの最新結果を残す。［まだ困る］で対応中に戻る。管理者の AI 下書きとタスク作成は個人用。
- 設定の添付は、公式で共有範囲が `open` のパックが宣言した選択肢、表示・非表示、表示順だけ。自由記述やコードは受け付けない。見本の表示はブラウザ内だけで行い、決定時に元の設定が変わっていなければ選択分を値の派生に保存する。［元に戻す］は直前の派生に切り替える操作で、作成した派生自体は残る。

## パックとセット（2026-12-15 に呼び方を整理）

画面と説明書では、入れる単位をすべて「パック」、パックをまとめただけのものを「セット」と呼ぶ（「機能」は画面の言葉として使わない）。`pack.yaml` の `kind: feature`・`features` はそのまま。この資料の「機能」は、セットや他のパックに含められるパックを指す。

| 画面での呼び方 | 中身 | pack.yaml | 見つけるでの見え方 |
|---|---|---|---|
| パック | 画面1つ（と切り替えの中の画面）・その AI の手順 | `kind: feature`、または `features` を持たない通常のパック | 種類ごとの1行（アイコン・名前・ひとこと・追加／開く） |
| セット | パックをまとめたもの。画面は持たない | `features: [...]` だけで `routes` なし | 中のパックのアイコンを並べたカード（まとめて追加） |

- 中の機能は、パックからでも単独でも追加でき、画面と保存先は1つ（`installed_official` に直接選んだ ID、パックの `features` から含まれる機能を求める）。パックから入った機能は、それぞれの使い始めの案内を出さない（`tools/pack_welcome.py`）。
- 画面を持ち、機能も含むもの（旅のしおり＋割り勘）は機能として並べ、「割り勘つき」と添える。
- `category` は `work`（仕事）・`life`（暮らし）・`learn`（学び）。見つけるの絞り込みと見出しに使う。書かないと「そのほか」。
- 着せ替え（`kind: skin`）は見つけるに並べず、設定の「見た目」で選ぶ。マイパックには「着せ替え」として出す。
- 「業務の基本」は `board`（ボード・大枠）・`people`（メンバー・`/draft`）・`memo`（メモ帳・議事録・`/memo`・`/meeting`）・`retro`（ふりかえり・`/weekly`）のセット。前の利用状態は変わらない（`basics` を入れていれば4つとも使える）。

## pack.yaml

標準パックは、単独でも使える機能のIDを `features` に並べられます。「旅のしおり」は `features: [travel-split]` を持ち、「割り勘」は自分の `pack.yaml` に `kind: feature` を指定します。ワークスペースの `installed_official` には利用者が直接選んだIDを保存し、そこに含まれるパックの `features` から、まとめて使う機能も求めます。同じ機能を両方から追加しても、画面と保存先は一つです。

本体の外のパックも `features: [ID, …]` を持てます。参照できるのは、**親と同じ一覧から追加した**（手元で作った親なら手元で作った）パックのうち、`features`・`based_on` を持たない通常のパックか `kind: feature` です。同じ ID でも別の出どころのものは結び付けません。

| 場面 | 動き |
|---|---|
| 一覧から追加・更新 | 無い機能も一緒に写す（照合値が必要）。あるものは共有する |
| 親を入れる | 確認に機能の権限・動くもの・AI への指示も並べる。了承した機能を `data/packs.yaml` の `linked` に残す |
| 親を外す | 単独で選んだ機能と記録は残る |
| 機能をオフにする | 結び付けも消える |
| 更新で機能や権限が増える | 止める（結び付けを外す）。入れ直しで確認し直す |

公開の申請では、`features` の機能が公式の置き場に無いと止めます。公式の置き場の CI は `kind: feature` を受け付けないので、公開する機能は `kind` を書きません。

| キー | 意味 |
|---|---|
| `id` | フォルダ名と同じ。英小文字・数字・ハイフン |
| `name` / `description` | 画面に出す名前と、何ができるかの1文（40字まで。カードは2行で切れる）。機能を足しても書き足さず、詳しいことは `README.md` に書く |
| `category` | 見つけるの分類。`work`・`life`・`learn` |
| `version` | パックの版 |
| `icon` | パックの用途を表す線画。24×24 の SVG の `path` の `d` 属性の値 |
| `routes` | そのパックの画面（`#/<route>`）。本体の画面（chat・today・claude・toolbox・settings・packs など）は書けない |
| `skills` | 本体のスキルのうち、そのパックのもの（`skills/<名前>`）。パックが持つスキル（`packs/<id>/skills/`）は書かなくてよい |
| `skills_scope` | `user` と書くと、入れている間だけ、パックのスキルを `~/.claude/skills`・`~/.agents/skills` にもリンクし、どの作業フォルダの AI でも使える（`tools/pack_user_skills.py`）。標準パックだけ。既定のワークスペース以外からは変えない。同じ名前の自分のスキルがあれば触らない。Windows のアプリ版ではリンクしない |
| `scripts` / `styles` | 画面の JS / CSS（パックのフォルダからの相対パス） |

### アイコンの完了条件

1. 用途がひと目で伝わる線画を1つ作り、`pack.yaml` の `icon` に設定します。外枠と主な形がサイドバーの大きさでも読める形にします。
2. `python3 tools/tasks.py pack check <id>` で定義を点検します。アイコンが空欄だったり、SVG タグなどパスデータ以外を含んでいたりすると、コマンドは失敗します。CSS（HTML の `<style>` も）で文字の大きさを px のまま書いた所は「助言」として知らせます（止めはしない。`calc(13px * var(--fs, 1))` の形に直す。書き出し・印刷用で固定したい行は、行の中に `fs-fixed` と書くと知らせない。`tools/pack_lint.py`）。
3. パックのカードと、画面があるパックはサイドバーで、明るいテーマと暗いテーマの両方で図柄を確認します。ここまでを作成・配布前の完了条件とします。

```yaml
# 例（キャリアパックのかばん）
icon: "M5 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Zm4 0V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M3 12h18m-9-1v3"
```

ワークスペースのパックは、カードと `screens` のサイドバー項目で同じ図柄を使います。カタログに載せる場合は `catalog.json` の各パックの `icon` にも同じ値を書きます。未設定の旧版は共通の印で表示されます。

## パックと自分の拡張の使い分け

| | パック（`packs/<id>/`） | 自分の拡張（`extensions/<id>/`） |
|---|---|---|
| 向き | 人に配る・置き場に出す | 自分だけの改造（本体の見た目を変える・本体の画面に入り込む・PC の機能を使う） |
| 動き方 | 公式のもの以外は枠の中の画面・窓口だけ | 自分で置いたコードとして、本体と同じ画面・権限で動く（`window.Bridge`・`api.py`。`docs/extensions.md`） |
| 作り始め | `tasks.py pack new <id> [名前]`（着せ替えは `--skin`。AI と作るならスキル `/make-pack`。相談・部品・データ・仕上げの手順） | `tasks.py ext new <id> [名前]` |
| 入れる・外す | 画面の「パック」・`tasks.py pack on|off <id>` | 同じ（「自分の改造」の欄。`extension.yaml` の `enabled` を書き換える） |

- 外した拡張は、画面を開き直すと読み込まれず、`api.py`（`/api/ext/<id>/…`）も呼べない。
- 置き場から写したものは、いつもパック（`packs/`）に入る。`extensions/` には入らない。
- パックにデータを渡す・パックの画面を補う拡張は、`extension.yaml` の `extends: <パックの id>` でそのパックへの追加にする。親のパックを止めると拡張も動かない。フォルダは分けたままにする（拡張はこの PC の権限で動き、パックは枠の中で動く。この境目を混ぜない）。

小さなパックを試すときは、`template/workspace/` を複製し、`BRIDGE_HOME` で試験用ワークスペースを指定します。画面編集と AI の両方でデータが更新されるパックは、編集中に AI が先に保存する場合も試します。手順は `skills/make-pack/SKILL.md` を参照してください。

## みんなに公開を申請する（公式の置き場への PR）

「作る」の自分のパックの「…」→ **みんなに公開を申請**（`features/pack-propose.js`・`tools/pack_propose.py`・`POST /api/pack-catalog {action: propose-check|propose}`）。GitHub のアカウントと、ログイン済みの GitHub CLI（`gh auth login --web`）が要る。

| 段階 | すること |
|---|---|
| 確かめる（`propose-check`） | 配布候補を作り（`pack publish --preview` と同じ）、置き場の CI（`dayshirube/packs` の `tools/catalog.py validate`）が断るものを先に出す: `author_id` が設定の開発者 ID と同じか（人から受け取ったパックは申請できない）・`listed: false`・`screens`・`author_icon` が 64px の正方形の PNG か・CHANGELOG.md の今の版・置けない種類と 512KB を超えるファイル・Python。ログイン中なら、同じ id が別の作者で出ていないか・同じ版が公開済みでないかも見る。何も送らない |
| 申請（`propose`） | 本人が中身を確かめて［申請する］を押すと、公式の置き場への承認を記録し（`--approve` と同じ）、照合した候補を自分の fork の `dayshirube/publish/<候補ID>` に送り、`dayshirube/packs` へ PR を作る。開発者ページ（`developers/<ID>.json`）が置き場に無ければ、設定の開発者プロフィールから一緒に入れる。同じ候補をもう一度申請すると、送ったコミットと開いている PR を使い直す |
| 審査・掲載 | 管理者が PR を審査してマージ（観点は置き場の CONTRIBUTING.md）。CI が `catalog.json` を作り直し、管理者が手元で署名を置く（下の「置き場（catalog）と更新」） |

- 結果は候補フォルダの隣の `proposal.json`（PR の URL・番号・fork・コミット）。ダイアログは最後の申請を「申請済み」として出す。
- 直すものがあると［AI に直してもらう］で、直す項目を入れた下書きを新しい会話に入れる。

## 配布するファイルを手元で確認する

```bash
python3 tools/tasks.py pack publish <id> --preview
python3 tools/tasks.py pack publish <id> --preview --compare <候補ID>
```

ワークスペースの `packs/<id>/` をもとに、`.bridge/pack-publish/` の下に配布候補を作ります。候補の保存先、配布ファイルの一覧、版、作者、申告した権限と通信先、カタログと同じ方式の SHA-256 を表示します。配布候補は実行ごとに別フォルダに保存し、元のパックを編集しても以前の候補は残ります。

- 隠しファイルやフォルダ、依存関係のキャッシュ、ログ・鍵ファイル、パック直下の `data/`・`server.py` は候補から外し、除外した項目を表示します。候補にシンボリックリンクがあれば作成を中止します。
- 同じパックの直近の候補と比べ、追加・削除・変更したファイルと、権限・通信先の増減を表示します。別の候補と比べるときは、表示された候補 ID を `--compare` に指定します。
- 定義・画面ファイル・アイコン・版を点検します。既知の形式の秘密らしい値と、候補の外や不足ファイルを指す Markdown・HTML・SVG のリンクは、該当するファイルと行を表示します。秘密らしい値の本文は表示しません。大きなファイルやバイナリなど、本文を自動点検できなかったものも表示します。
- スキル・ルール、素材、出典・ライセンスの記載箇所を示します。スキルとルールの内容、配布する個人情報や秘密、出典と再配布条件は候補上で確認してください。点検結果は候補フォルダの隣の `preview.json` に保存します。

### 承認した候補を照合する

```bash
python3 tools/tasks.py pack publish <id> --approve <候補ID> --to <OWNER/REPO> --visibility private
python3 tools/tasks.py pack publish <id> --verify <候補ID> --to <OWNER/REPO> --visibility private
```

プレビューを確認した本人が `--approve` を実行します。候補 ID、GitHub のリポジトリ、公開範囲（`private` または `public`）、プレビューのハッシュを候補横の `approval.json` に記録します。承認をやり直すと、その候補の前の承認は新しい指定に置き換わります。

`--verify` は承認時の送り先と公開範囲を照合し、候補から作った一時コピーのファイル一覧とファイル別のハッシュを確かめます。承認後にファイルや点検結果が変わった場合は、プレビューからやり直します。`--approve` と `--verify` は手元で完結します。

### GitHub の作業ブランチに送る

```bash
python3 tools/tasks.py pack publish <id> --submit <候補ID> --to <OWNER/REPO> --visibility private
```

`--submit` は GitHub にファイルを送ります。既定ブランチのあるリポジトリと、書き込み権限がある GitHub CLI のログインが必要です。GitHub 上の送り先と公開範囲を確認し、送信直前にも照合します。公開リポジトリでは作業ブランチも公開されます。 [出典：GitHub CLI のリポジトリ情報](https://cli.github.com/manual/gh_repo_view)

照合済みのファイルを `packs/<id>/` に入れたコミットを `dayshirube/publish/<候補ID>` に送ります。既定ブランチへの反映とカタログの更新は別の操作です。送信が途中で切れた場合は、同じ候補で再実行すると作業ブランチを確認します。既に送った同じコミットは再利用し、作業ブランチに異なるコミットがある場合はエラーを返します。

### 公開済みの版から配布一覧の項目を作る

```bash
python3 tools/tasks.py pack publish <id> --catalog-entry <候補ID> --to <OWNER/REPO> --visibility public
```

承認済みの配布候補が公開リポジトリの既定ブランチに反映されたら、上のコマンドで `catalog.json` の `packs` に入れる JSON 1件を出力できます。既定ブランチにあるパックの全ファイルを候補と照合し、そのときのコミットを `ref` と `source` に固定します。作者名・開発者 ID・作者画像・版・権限と SHA-256 も含みます。コミットを固定したパックは、後から既定ブランチが進んでも同じ版を取り込みます。 [出典：GitHub のコミットを指定した固定リンク](https://docs.github.com/en/repositories/working-with-files/using-files/getting-permanent-links-to-files)

この操作で出力されるのは項目の JSON です。置き場の `catalog.json` を編集し、掲載する操作は別途行います。

## 自分や他の人のパックを入れる

```bash
python3 tools/tasks.py pack add <手元のフォルダ | https://github.com/owner/repo[/tree/<枝>/<path>] | owner/repo[/path]>   # ワークスペースの packs/<id> に写す（まだ入れない）
python3 tools/tasks.py pack show <id>        # 申告している権限・動くもの・AI への指示の本文
python3 tools/tasks.py pack on <id> --yes    # 確かめたうえで入れる（画面ではスイッチ → 確認の画面）
python3 tools/tasks.py pack remove <id>      # 外して消す（data/pack-store/<id>.json の保存は残る）
python3 tools/tasks.py pack uninstall <id>   # マイパックから除く（自作は packs/_uninstalled/ へ移す）
```

### ファイルで渡す（GitHub を使わない）

```bash
python3 tools/tasks.py pack export <id> [--out <フォルダかファイル>]   # ワークスペースのパックを <id>-<版>.zip に（既定は ~/Downloads）
python3 tools/tasks.py pack add <ファイル.zip>                          # 受け取ったファイルを packs/<id> に写す（まだ入れない）
```

- 画面では、作る・マイパックの「…」の **ファイルに書き出す** と、マイパックの上の **ファイルから追加**（`app/js/features/pack-bundle.js`・`POST /api/pack-bundle {action: export|import}`・`tools/pack_bundle.py`）。Slack・メールなどで渡す。
- 書き出せるのはワークスペースのパックだけ（本体の標準パックと自分用のコード派生は出せない）。`.git`・`__pycache__`・`.DS_Store`・`.env*` は入れない。`pack.yaml` の出どころは GitHub の URL だけ残し、手元のパスは消す。
- ZIP は `<id>/` のフォルダと `dayshirube-pack.json`（`format`・`id`・`name`・`version`・`sha256`）。取り込むときは中身のハッシュ（`tree_hash`）を照らし、壊れた・書き換えられたファイルは断る。パックの外を指すパス・リンク・20MB を超えるファイル・展開後 60MB か 2000 件を超える中身も断る。ハッシュは運ぶ途中の破損の確認で、作者の証明ではない（作者の確認は置き場の審査）。
- 取り込んだパックは置き場から写したときと同じく外れた状態で並び、スイッチで入れるときに権限を確かめる。同じ ID が手元にあれば断る（外してから取り込む）。

### 置き場（catalog）と更新

```bash
python3 tools/tasks.py pack catalog add <https://…/catalog.json か手元の catalog.json>   # 置き場を足す（data/packs.yaml の catalogs）
python3 tools/tasks.py pack catalog            # 置き場の一覧（入れ済み・更新ありの印付き）
python3 tools/tasks.py pack add <id>           # 一覧の id で写す（出どころは一覧の source）
python3 tools/tasks.py pack updates            # 一覧より古い版のパック
python3 tools/tasks.py pack update <id>        # 出どころから取り直して、変わるところを見る
python3 tools/tasks.py pack update <id> --yes  # 置き換える
python3 tools/tasks.py pack revoked           # 一覧を取り直し、置き場が取り下げたパックを止める（pack-safety.md の③）
```

```json
{"name": "置き場の名前",
 "packs": [{"id": "hello-pack", "name": "あいさつ", "description": "…", "version": "2", "author": "…",
            "icon": "M4 5h16v10h-9l-5 4v-4H4z",
            "author_id": "tanaka-dev",
            "permissions": ["tasks"], "source": "https://github.com/owner/repo/tree/main/hello-pack"}],
 "developers": [{"id": "tanaka-dev", "name": "田中さん", "icon": "data:image/png;base64,…（128px か 64px）",
                 "bio": "ひとこと（160文字まで）", "links": ["https://example.com"]}]}
```

#### 手元で直したパックの更新

カタログから写したときの中身を、パックの `.base/` に残します（この控えが無い古いパックは、記録した版を取り直して比べる）。

| 手元の状態 | 更新したとき |
|---|---|
| 直していない | そのまま置き換える |
| 直した | 3者マージで引き継ぐ。同じ箇所が変わっていれば、どちらを使うか選ぶ |
| 確かめられない | そのことを伝えて置き換え、前の版を残す |

直前の版は `.prev/` に残り、「…」の **前の版に切り替える** で戻せます。CLI は `pack update <id>`（確認）・`--yes`（取り込む）・`pack rebase <id> --undo`（戻す）。`.base/`・`.prev/` は配布候補と書き出すファイルに入りません。

### 開発者ページ

- どのカードにも作者と出どころの札を出す。**公式**＝本体の標準パックと、公式の置き場の DayShirube 作／**公式カタログ**＝ほかの人が公式の置き場に出したもの／置き場の名前／**手元**＝ワークスペースの `packs/`／自分の拡張。作者が無ければ「作者の記載なし」（利用者の名前で補わない）。
- パックのカード・説明の作者名を押すと、その人のページ（アイコン・名前・`@ID`・ひとこと・リンク・置き場に出ているパック）が開く。中身は置き場の `developers` と、パックの `author_id`（`features/developer-page.js`）。
- **公式の名義**は作者 ID `dayshirube`（`author: DayShirube`・`author_id: dayshirube`）。公式の札は、署名を確かめた公式の置き場でこの ID のパックだけに付ける（`author_id` の無い古い一覧は作者名 DayShirube でも可）。本体の標準パックの作者 ID も `dayshirube`。
  - 置き場の CI は、この名義のパックと `developers/dayshirube.json` を足す・変える・消す PR を、置き場に書き込める管理者の PR だけに許す（CI がリポジトリの権限を API で確かめる。組織のメンバーを非公開にしていても判定できる）（`tools/catalog.py` の `official_gate`）。ほかの開発者ページは名前に DayShirube を使えない。
  - 申請（`tools/pack_propose.py`）は、この名義のパックなら開発者プロフィールの ID と比べず、GitHub で `dayshirube` のメンバーかを確かめる。開発者プロフィールの ID・名前には `dayshirube`・DayShirube を使えない（`tools/developer_profile.py`）。
- `author_id` の無い古い置き場は、作者名が同じパックをまとめる。`developers` の ID は英小文字・数字・ハイフンの2〜32文字、リンクは https だけ（ほかは読まない）。
- 自分の情報は「設定 → アカウント → 開発者プロフィール」で入れる（開発者 ID・ひとこと・リンク）。「開発者ページを見る」で手元の内容のまま確かめ、「置き場用にコピー」で `developers` の1件を JSON でコピーする。公式の置き場では `developers/<id>.json` に置いて PR を出す。
- アイコンは画像を選ぶと 256px（自分の画面）・128px（置き場）・64px（パック）の PNG にする。パックには古い版の本体も読める 64px を写す。

- **公式の置き場**は [github.com/dayshirube/packs](https://github.com/dayshirube/packs)（`https://raw.githubusercontent.com/dayshirube/packs/main/catalog.json`）。`data/packs.yaml` に `catalogs:` が無ければこれを使う（`catalogs: []` と書くと置き場なし）。
- 一覧の各パックには `ref`（取り込んだコミット）と `sha256`（中身のハッシュ。公式の置き場の `tools/catalog.py` と本体の `packs.tree_hash` で同じ作り方）がある。写す・更新のときはそのコミットを取り、ハッシュが合わなければ入れない。入れたパックの `pack.yaml` に `source_ref`・`source_sha256` を残す。
- 画面は「パック」→「見つける」の「カタログ」。一覧の「追加」で写し、「マイパック」で確認して有効にする。新しい版があれば「更新（2 → 3）」が出る。見出し横の「配布元」を開くと、カタログの URL を足したり外したりできる。
- 試す版は公式一覧を RSA-3072/SHA-256 で検証する。現行一覧の署名と公開鍵は `tools/catalog-trust/` に同梱。更新版は一覧の隣の `catalog.json.sig` を使う。配布者は置き場の一覧が変わったら（main に入ると CI が作り直す）、手元で `git pull` → `python3 tools/catalog_signature.py catalog.json --key <試す版の署名用秘密鍵>` → `catalog.json.sig` をコミットして push する。署名がまだ合わないあいだは、前回確かめた一覧の控えを出し、画面には「署名の確認待ち」とだけ控えめに出す（控えも無ければ追加・更新を止める）。控えから読むときも署名を検証する。利用者が登録した独自の置き場はこの署名の対象外。
- 公式の一覧は通し番号 `serial` を持つ（置き場の CI が中身の変わったときだけ1つ上げる。各パックの `ref` はそのフォルダを最後に変えたコミットなので、資料だけのコミットでは一覧も署名も変わらない）。アプリは確かめた番号を `.bridge/pack-catalog.json` の `official_serial` に残し、それより小さい一覧は署名が合っていても使わず、前回の一覧を出す（控えも無ければ追加・更新を止める）。
- 一覧は取るたびに `.bridge/pack-catalog.json` に控え、つながらないときは控えを出す。受信が途中で切れたとき（`Content-Length` より短い）は1回だけ取り直し、だめなら同じく控えを出す。手元の置き場では `source` の相対パスを置き場の場所から読む。
- 更新は、出どころから取り直して比べ、足される・消える・変わるファイル、増える権限・通信の宛先、AI への指示（スキル・ルール）が変わるかを見せてから置き換える。
- **権限・宛先が増えた／AI への指示が変わった更新は、入れていても外した状態にする**（中身を確かめて入れ直す）。パックの保存先（`data/pack-store/`）はそのまま残る。
- 一覧の版（`version`）と入れたパックの版が違うと「更新あり」になる。
- 本体の外のパックは、マイパックの「…」→［問題を知らせる］で置き場に通報できる（GitHub の issue のテンプレートを、id・版・ハッシュ・出どころを入れて開く。手元のパスは入れない。pack-safety.md の④）。
- 一覧の `revoked` は取り下げたパック。署名した公式の一覧が `stop` にしたものは手元で止めて入れ直せず、ほかの一覧のものは知らせるだけ（`tools/pack_revoke.py`。毎日1回と「パック」の画面を開いたときに確かめる）。

### 本体の外のパックにできること・できないこと

| | 本体のパック（公式） | 本体の外のパック（自分・他の人） |
|---|---|---|
| 画面 | 本体と同じ画面で動く JS（`scripts`・`styles`） | **枠の中の画面だけ**（`screens`。sandbox の iframe。本体の画面・API・秘密に触れない） |
| サーバーで動くコード | `server.py` | **使えない**（置いてあっても読み込まない） |
| 本体とのやりとり | 本体の関数をそのまま使う | 窓口（`/pack-sdk.js` の `DayShirube.call`）だけ。権限を窓口が確かめる |
| 通信 | 制限なし | CSP で止める。`network` の権限と `pack.yaml` の `network:` に書いた宛先（https）だけ通す |
| 外のページへ移る | - | **使えない**。枠が移り始めると本体がその枠を止める（下の「枠が外へ移ったとき」） |
| スキル・ルール | そのまま | 入れる前に全文を確認の画面に出し、危ない行に印を付ける（pack-safety.md の①。エラーは申請・置き場の CI で断る） |
| ハーネス | 全部の種類 | 文の約束（`never`）と守るファイル（`protect`）だけ。コマンドを走らせる `after_edit` などは捨てる |
| データの雛形 | 使える | 使える（上書きしない） |

- サーバーの処理が要る機能は、公式のパックにするか、スキル（AI の手順。AI の操作は承認カードとハーネスで守る）で代わりにする。

#### 枠が外へ移ったとき

枠（`sandbox="allow-scripts"`）は自分のページを別のページへ移せて、CSP では止められない。移った先のページは同じ窓（`contentWindow`）のままなので、そのままでは窓口をパックの権限で使え、読んだデータを URL に入れて外へ出せる。

- 本体は枠のページの先頭に見張り（`tools/packs.py` の `FRAME_GUARD`）を入れる。ページが離れ始めると（`beforeunload`）本体へ知らせ、本体は次のページが話しかける前に枠を外して「止めました」と出す（`app/js/core/pack-frame.js` の `packFrameStop`）。2回目の読み込みも同じく止める。開き直すと元に戻る。
- 枠を外すと、たいていは外への通信そのものも取り消される。ただし、読み込みの途中ですぐ移るものは通信が出ることがあるので、書いた時点で断る。`pack check`（本体の外のパックはエラー）・申請（`pack_propose.problems`）・置き場の CI が、`location` への代入・`location.href`／`assign`／`replace`／`reload`・`navigation.navigate`・`history.back`／`go`・meta refresh・WebRTC・HTML の外へのリンクを見つける（`tools/pack_lint.py` の `FRAME_ESCAPE`。置き場の `tools/catalog.py` も同じ形）。説明の `docs/` は見ない。
- パックの画面は1枚のページで作る。外のページは `DayShirube.call("ui.openReference", {target})` で開き、ページの中の切り替えは `location.hash` か表示の切り替えで行う。

### 枠の中の画面（screens）

本文は、対象の選択・日付・件数・操作、記事名などから始めます。画面全体の名前はサイドバー、切り替え先の名前は上部タブに表示します。本文では同じ名前や説明を繰り返さず、空いた余白を詰めます。

スマホ版の「その他」には利用中の `screens` が並び、下タブにも追加できます。スマホの窓口は記録の読み書き、タスクと大枠の基本情報、タスク詳細・資料・チャットを開く操作、チャットの下書き、色と通知、スマホへの知らせの予約（`notify.at`）、集中モード（`ui.immersive`）です。スマホの枠は画面の点灯を保つこと（`navigator.wakeLock`）も許します。PC 本体に組み込む `scripts`・`styles` の画面と、PC 専用の窓口は PC 版で使います。パック内のファイルは HTML から相対パスで読みます。共通部品の `/pack-sdk.js`・`/pack-ui.js`・`/pack-ui.css` などは、配信時に接続先のパスに合わせます。

```yaml
# pack.yaml
screens:
  - {route: hello, title: あいさつ, file: index.html, group: record, key: k}   # サイドバーの「記録」の最後に出し、k で開く
cards:                        # 今日の画面に出す小さな欄（枠の中の HTML。窓口は screens と同じ）
  - {slot: today.personal.side, title: あいさつ, file: card.html, height: 150}   # slot: today.top・today.side・today.personal・today.personal.side。height: 60〜480
talk:                         # 説明の「話すとこうなる」（3つまで）。say: チャットでの一言 / then: AI がすること / shot: 結果の画面（パックのフォルダの png・jpg・webp・gif。任意）
  - {say: "今週の動画を探して", then: "字幕のある動画を3本選び、「動画」に並べます", shot: docs/videos.webp}
permissions: [tasks]          # tasks: タスクと大枠を読む / network: 通信（network: に宛先）
network: [https://api.example.com]
```

```html
<script src="/pack-sdk.js"></script>
<script>
  const tasks = await DayShirube.call("tasks.list");          // 権限 tasks
  await DayShirube.call("store.set", { value: { n: 1 } });    // パックごとの保存先（data/pack-store/<id>.json。256KB まで）
</script>
```

| 窓口 | 要る権限 | 中身 |
|---|---|---|
| `tasks.list` | tasks | タスク（id・題・状態・優先度・期限・次の一手・大枠）。`{projectIds: ["大枠のID"]}` を渡すと指定した大枠だけを返し、担当 `assignee`・開始日 `start`・親の ID `parent` が加わる。空の配列は0件。同時に `history: true` を指定すると、実際に完了へ変更した日付の一覧 `completedDates` と、待ちタスクの開始日 `waitingSince` を返す。 |
| `projects.list` | tasks | 大枠（id・名前・色） |
| `ui.showReport` | - | この端末で画面に関連付けた HTML 資料を開く。引数なし。設定は `data/pack-reports/<id>.json` に置く。資料とパックの切り替えは本体が表示する。 |
| `ui.openReference` | - | 利用者が押した参照を本体側で開く `{target}`。登録資料の絶対パス、`chat:会話ID`、Web資料のURLに対応し、資料や会話の中身はパックに返さない。URL はすぐには開かず、行き先のアドレスと［ブラウザで開く］を出す（パックが読んだ内容を URL に入れて外へ出すのを防ぐため）。 |
| `ui.openTask` | tasks | タスクの詳細を開く `{id}` |
| 案件の情報 | tasks | `projects.list({cases:true})` は目的・期限とWikiの利用可否を追加。`tasks.list({projectIds, caseNotes:true})` は完了条件・待ち先・直近の作業記録・再開メモ・タスクの節目・関連資料を追加。 |
| 案件の詳細を開く | tasks | `ui.openTask({id, detail:"issue"})` はプロジェクト管理の課題詳細（単体では通常の詳細）。`ui.openProjectWiki({projectId})` はプロジェクト管理が有効なときに大枠のWikiを開きます。 |
| `chat.draft` | 毎回本人が確認 | `{text}`（4000文字まで）。本文を確認すると、ワークスペースで始める新しい会話に下書きを作る。PC でそのパックを開いていれば右下に表示する。戻り値は追加なら true、キャンセルなら false。送信は本人がチャットで行う。 |
| 画面の横で話す `chat.draft` | 利用者が押した操作の中だけ | `{text, beside:true}`。開いているパックの画面の横にチャットを出し、入力欄に `text` を入れる。全文が見え、送信は本人が押すため、確認の画面は出ない。本人が書きかけた文は残し、その下に足す。横に出せないとき（スマホ・ほかの画面など）は通常の `chat.draft` と同じ確認になる。この操作で開いたチャットの間は、返事が届いてもパックの画面を読み直さない（読んでいた場所と書きかけを保つため。データの変化はパックが自分で読み直す）。標準パックでは `DSUI.chat(text, {draft: true, beside: true})` で同じ画面の小窓を再利用する。部品では `DSUI.chat(text, {beside: true})`。 |
| 写真付きの `chat.draft` | 毎回本人が写真を選択 | `{text, choosePhotos:true}`。本体の確認画面で本人が選んだ写真を添えて、ワークスペースで新しいチャットの下書きを開く。パックに返すのは追加できたかどうかだけ。 |
| `ui.toast` | - | 下に一言出す `{text}` |
| `ui.style` | - | 本体の色（`--ink`・`--surface`・`--accent` など） |
| `ui.resize` | - | 欄（`cards`）の高さを変える `{height}`（60〜480px）。出すものが無いときは `0` で欄ごと隠せる。隠れている間も動き続け、高さを渡すとまた出る |
| `ui.openScreen` | - | 同じパックの画面を開く `{route}`（欄から画面へ） |
| `notify.at` | - | この時刻にスマホへ知らせる `{tag, at, title, body}`。`at` はミリ秒の時刻（今から24時間以内）、`title` は80字・`body` は200字まで。同じ `tag`（40字まで。本体が頭にパックの id を付ける）は置き換え、`at: null` で取り消す。送るのは PC の入口（`tools/webpush.py`）で、届くのはスマホの「設定 → 通知」をオンにした端末だけ。時刻が来た分は、置き換えても取り消さずに送る。PC・スマホの画面の両方で使える |
| `ui.immersive` | - | スマホの画面で、下のタブと AI のボタンを隠す `{on}`（`false` で戻す）。いま見えているパックの画面からだけ効き、ほかの画面に移ると本体が戻す。隠している間も、パックの画面の中に戻るボタンを置く。PC の画面には無い（呼ぶと断られる） |
| `githubWatch.list`・`githubWatch.change` | github-watch | セキュリティ確認専用。ローカルPCの `POST /api/security-github` で承認済み連携の状態取得、連携・再取得・解除。開始と解除は本体で本人に確認する。GitHub CLI で既定ブランチの未解決 Dependabot アラートを毎日／毎週、最新の更新順で80件まで読み取る。別途承認した CodeQL は同じ頻度で最大500件（500件到達時も一部取得）。取得状況と再試行は独立。台帳が224 KiBを超える場合は CodeQL の反映を保留する。認証情報は枠に渡さない |
| `osvWatch.available` | osv-watch | セキュリティ確認専用。編集サーバーによる定期照会を使えるかを返す。対象は登録した公開部品と固定版、宛先は `https://api.osv.dev`。利用には network と records の宣言も必要 |
| `store.list` | records | `{group}` でグループの個別記録を一覧にする。戻り値はキーから各記録の `index` への対応表 |
| `store.get`（一時集計） | - | `{key:"@snapshot"}` は有効なパック自身の `.bridge/pack-snapshots/<id>.json` 専用。更新処理が `{captured: 集計時のUnix秒, value: 集計値}` を書く。画面は読み取り専用。通常バックアップ外で最大256 KiB。26時間経過後の次の読み込みで消し、未取得時と同じく `null` を返す。秘密は置かない。 |
| `store.get` / `store.set`（個別記録） | records | `{group,key}` を添えて1件を読む・書く。書き込みには `value`、競合検出には `expected` を渡す。各記録256 KiB、パック合計64 MiB。グループはUTF-8で70バイトまで、キーは英小文字・数字・ハイフン・アンダースコアで1〜40文字 |
| `store.get` / `store.set` | - | パックごとの保存先を読む・書く `{value}`。読み込んだ値を `expected` に添えると、別の画面が先に更新した場合は保存を止める。初回の値は `null` |

- 会計帳簿の `store.set`（`journal`・`seal`・グループ指定なし）では、Mac の本人確認（最長90秒）と保存のため、結果を最大120秒待ちます。その他の保存は従来どおり15秒です。時間切れの後に保存が完了することがあるため、再送する前に帳簿を開き直して内容を確認してください。
- 古い本体でその機能以外も使うパックは、権限を `optional_permissions` に宣言できます。対応する本体では権限の確認画面に表示されます。パック側で、その機能を使えないときの表示を用意します。
- 枠は `sandbox="allow-scripts"` と `allow="clipboard-write"`（クリップボードへの書き込み。表を他のアプリに貼る用）だけなので、**`<form>` の送信（submit イベントも起きない）と `alert()`・`confirm()` は使えない**。登録はボタンの click と Enter キーで受け、消す確認は画面の中（2回押す・「元に戻す」）で行う。ファイルのダウンロードもできないので、書き出しはスキル（AI）に任せる。
- サイドバーの置き場は `group`（`plan` 計画・`work` 業務・`record` 記録・`info` 情報）か `after`（その画面の後ろ）。どちらも無ければ「拡張」の見出しの下（AI の後）。`key` は開く文字キー（英小文字1字）。本体の画面のキー（c・p・a・t・b）と画面の中の操作のキー（n・m・s・v・x）に重なると振らない。`key` が無く、数字（1〜0）も埋まっている画面には、route の文字から空いている文字キーを自動で振る。
- 窓口に無いもの（秘密・ファイル・チャットなど）は断る。足すときは `app/js/features/packs.js` の `PACK_BROKER` に、要る権限と一緒に足す（`notify.at` は `app/js/features/pack-notify.js`）。スマホの窓口は `app/js/mobile/pack.js`。
- 窓口が無い画面（PC の `ui.immersive` など）で呼ぶと「使えない窓口です」で断られる。パックは `catch` して、無いときはその機能を使わない作りにする。
- 枠のファイルは `/pack-frame/<id>/<file>` で配る（html・js・css・json・画像・woff2・動画の webm / mp4）。
- **写真・動画はパックのフォルダの中のものだけ**を `<img>`・`<video>` で出せる（CSP の `img-src 'self'`・`media-src 'self'`。動画は範囲の指定に応えるのでシークできる）。外のサイトの画像・動画の埋め込み（iframe）はできないので、外の動画は `ui.openReference` でリンクとして開く。
- 図を Mermaid で描くときは、本体と同じもの（`/vendor/mermaid.min.js`）を枠から読める。

画面の初期表示にローカルのレポートを使う場合、スキルはワークスペースの `data/pack-reports/<id>.json` にルート名と `data/docs/` からの相対パスを保存する。私用の資料の関連付けはその端末の Git 管理外に置く。

```json
{"summary": {"file": "サンプル/月別集計.html", "title": "月別集計", "screen_title": "入力"}}
```

画面が `DayShirube.call("ui.showReport")` を呼ぶと、登録されたレポートを先に表示する。資料の中身は本体側の独立した iframe で読み込む。登録やファイルがないときは通常のパック画面が開く。配色に追従する HTML は親からの `message` の `dayshirubeReportTheme`（`light` または `dark`）を受け取る。

### カードを開いたときの説明

標準パックと手元のパックは各パック直下の `README.md` を表示する。マイパックの「自分の改造」も、各拡張直下の `README.md` にある文章・手順・表を読める。本文が無いときは概要と中身の表が出る。

公式カタログの「あいさつ（見本）」「集中タイマー」の初版には、本体の `docs/pack-catalog/<id>/README.md` に操作ガイドがある。署名済みの一覧で中身のハッシュがガイドの対象版と一致したときに表示する。追加後は各パックの README を優先し、同じ公式版で README が無ければ同じガイドが開く。

### パックの説明（README.md）に載せる図

- 画像（png・jpg・gif・webp）と SVG は `![説明](docs/x.png)`、draw.io は `![図](docs/x.drawio "高さ")`、HTML は `![見本](docs/x.html "高さ")`（枠の中で動く。通信できない）、Mermaid は ```mermaid のコードで書く。
- ファイルは `/pack-doc/<id>/<path>` で配る（`tools/packs.py` の `doc_file`）。入れる前のパックも読める。配るのは上の種類だけで、パックのフォルダの外・隠しファイルは読めない。HTML と SVG は CSP の sandbox の中で動き、本体の画面や API に触れない。
- 画面の写真は試験用のデータで撮る（本人のタスク・人名を写さない）。絵が要るときは画像生成（Codex など）で作ってもよい。

### 部品（pack-ui）

画面の切り替えには `DSUI.tabs` を使います。6項目以上で用途ごとに分けるときは、`groups: [{label, values}]` に各分類の名前と項目の value を表示順に指定します。分類が2つ以上あり、すべての項目に分類があるときだけ、分類と画面を別々の丸い枠で表示します。5項目以下や未分類の項目があるときは、全項目を一組にして折り返します。

分類内の選択は部品が覚えます。画面を描き直して部品を作り直す場合は、同じ `Map` を `memory` に渡します。`onChange` と `set` は従来どおり画面の value を使います。別の分類の画面を直接開くには `set(value)` を使い、非表示のボタンを探さないようにします。

パックの画面は、本体と同じ見た目・動きの部品（`DSUI`）で作り、世界観をそろえる。**同じ部品を、枠の中のパックと標準パック（本体の画面の中で動く `packs/<id>/*.js`）の両方で使う。** `pack new` の雛形もこれを使う。

パックの CSS も、色は本体の変数（`--ink`・`--accent` など）で書き、文字の大きさは `font-size: calc(13px * var(--fs, 1))` の形で書く（設定の「文字の大きさ」に従う。枠の中へは `DSUI.theme()` が `--fs` を渡す）。書き出し・印刷用の画面は、好みに左右されないよう px のままでよい。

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
el.innerHTML = DSUI.refresh("取り直す", { data: { act: "reload" }, busy });   // 取り直すボタン（アイコンだけ。名前は説明に出る。busy の間は回る）。外から取る・測り直すときだけ置き、開けば新しくなる画面には置かない
el.innerHTML = DSUI.loading("cards");                          // 読み込み中。届く中身の形（rows 行・list 一覧・cards カード・photos 写真・stats 数字とグラフ・form 入力欄・doc 文章・lines 数行・area 地図や写真など大きな1枚）。2つ目に長くかかるときの文（既定は「読み込み中…」）。中身を入れると溶けるように替わる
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

## デザインパック（見た目の着せ替え）

`pack.yaml` に `kind: skin` を書き、色を **`theme.yaml`（値だけ）** に書くパック。CSS は本体が作る（`tools/theme.py`）。画面（`routes`）もスキルも持たない。見本は `packs/skin-sumi/`（和紙と墨）。

- 公式の着せ替えは、入れる前から設定の「見た目」に点線のカードで並び、押すと入れて選ぶ。入れると設定の「見た目」にカードで並び、そのまま選んだ状態になる（`data/ui.yaml` の `skin`。入れ直しでは本人の選択を変えない）。選んだ1つだけを `/skin/<id>.css` で配る（`/packs.css` には入らない。AI の使い始めの案内も出さない）。PC とスマホ（`m.html`。外からの入口 `tools/remote.py` も `/skin/<id>.css` だけ通す）の両方に効く。
- 設定の差し色（`data-accent`）は着せ替えの差し色より強い。

### theme.yaml

```yaml
version: 1
light:                      # 明るいテーマ（必須）
  page: "#f3efe6"           # 必須: 背景
  surface: "#fbf9f4"        # 必須: カード
  ink: "#1d1b18"            # 必須: 文字
  accent: "#c0392b"         # 必須: 差し色
  surface-2: "#efe9dd"      # 省略可（書かなければ上の色から作る）: 一段濃い面
  ink-2: "#4f4a42"          # 省略可: 少し薄い文字
  ink-3: "#7d766b"          # 省略可: 補助の文字
  line: "#ddd5c6"           # 省略可: 線
  orbs: ["#d9a066", "#c0392b", "#8c9a6b"]   # 省略可: 背景のにじみ3つ
  hero: ["#c0392b", "#d9a066", "#2b211b"]   # 省略可: スマホの「今日」のカード（色2つと地の色）
dark: { … }                 # 暗いテーマ（必須。鍵は light と同じ）
shape: { radius: small, shadow: soft }      # radius: small・standard・large / shadow: none・soft・standard
texture: paper              # none・paper・dots・grain・aurora（本体が持つ模様）
font: standard              # standard・rounded（丸ゴシック）・serif（明朝）。OS の書体を使う
glass: true                 # サイドバー・上バーを半透明にするか
```

- 書けるのは `#rrggbb` の色と、上の決まった言葉だけ。本体が作る CSS は `:root` の変数の宣言と、`body`・`.sidebar`・`.topbar` の背景の決まった形だけで、作る人の文字列はセレクタや CSS の関数に入らない（なりすまし・`url()` での外への通信・入力の読み取りを防ぐ）。
- `--glass`・`--ring`・`--accent-soft`・影の色は本体が計算する。分類の色（`--c1`〜`--c8`）と状態の色（`--good` など）は書けない。
- 点検（`tasks.py pack check <id>`）: 形と、明暗それぞれの見やすさ（WCAG 2.1 AA）。文字（`ink`）と `page`・`surface` のコントラスト比が 4.5 未満ならエラー（パックとして読み込まない）。`ink-2`（4.5）・`ink-3`（3）・差し色と白い文字・背景（3）は警告。知らない鍵は無視して警告。
- 版（`version`）を上げるのは鍵の意味を変える・消すときだけ。鍵を足すときは、書かなければ標準の値になる。
- だれのパックでも使える。ワークスペースのパック・置き場のパックは `theme.yaml` だけで、`styles`（自由な CSS）は書けない（今までどおり）。ほかのパックと同じく、入れる前に中身を確かめる（確認の画面の「動くもの」に「見た目の色を変える」と出る）。
- 作り始めは `tasks.py pack new <id> [名前] --skin`（`pack.yaml`・`theme.yaml`・README。色は本体の標準から始まる）。
- 置き場に出す前の点検（`pack publish --preview`）では、見やすさの警告もエラーにする（直してから出す）。審査は置き場への PR。
- 公式パックだけは、`theme.yaml` の代わりに `styles`（自由な CSS）も書ける。そのときも本体の変数だけを差し替え、本体の部品のクラスは上書きしない。

### 着せ替えをもとに作る

設定の「見た目」で着せ替えを選び、**これをもとに作る**を押します。パック → マイパックのカードの「…」からも作れます。色や形を変えて保存すると、新しい着せ替えが選ばれます。元を更新して画面を開き直すと、変えていない項目にも新しい値が反映されます。

- `pack.yaml` の `based_on` に元の `id`、`source`（`official` または `local`）、作成時の `version` と `sha256`、`mode: values` を記録します。`theme.yaml` は形式の版と変更した値を持ちます。`light`・`dark`・`shape` は項目ごとに重ねます。
- 派生からさらに派生を作ると、直接の元を通じて更新を受け取ります。元をたどって4段まで作れます。作成元が見つからない場合はパックに理由を表示します。元を戻すと再び使えます。
- マイパックのカードから元の説明を開けます。「…」→「元から切り離す」で、そのときの見た目を独立した着せ替えとして保存します。
- 公式の着せ替えか、HTTPS カタログから追加した着せ替えを元にした派生は、元とのつながりを保って配れます。ワークスペースだけにある着せ替えを元にした場合は、先に元をカタログから受け取れるようにするか、派生を元から切り離します。

#### 着せ替えの派生を配る・受け取る

1. 作者は種類が「着せ替え」の自作派生を作り、マイパックの「…」の **配布候補を作る** でファイル、版、SHA-256 を確認します。CLI なら `pack publish <id> --preview` です。承認とカタログへの掲載は [配布手順](#配布するファイルを手元で確認する) に従います。
2. 受け取る人は作者と元のカタログを「配布元」に登録し、カタログの派生カードから **追加** を押します。元がまだ手元にない場合、同じ ID が別の配布元から来ていないことを確かめ、元と派生を一緒に写します。**マイパック**で使いたい着せ替えを有効にします。
3. 作者や元が新しい版を出したら、対応するカードの **更新** で内容を確認して取り込みます。元の更新はその上の派生にも反映されます。受け取った着せ替えを自分向けに変えるときは、 **これをもとに作る** で自分の差分を持ちます。

カタログを元にした派生の `pack.yaml` には `based_on: {id: base-skin, source: catalog, catalog: "https://example.com/catalog.json", mode: values}` の形で登録先と ID を書きます。ローカルの取り込み先では `source_catalog` が配布元の記録になります。作者の `theme.yaml` には元との差分が入り、元のファイルは配布候補に含みません。

この対応より前に追加した元は、マイパックの **更新を確認** から配布元を記録できます。その元を参照する自作派生は、配布候補でカタログの参照へ切り替わります。

CLI からは `tasks.py pack fork <元のid> <新しいid> [名前]` で作り、`pack check <id>` で点検し、`pack on <id> --yes` で使います。`pack detach <id>` で切り離せます。

### 公式パックの表示や初期設定を変える

マイパックの「…」→ **値の派生を作る** で変更したい項目を入力し、保存した派生のスイッチを入れます。公式の機能パックは表示名と説明を変更できます。読書記録は、読書の机のタブ名、最初に開くタブ、欄の表示と順番も変更できます。スイッチを切れば元の見た目に戻り、記録は引き続き同じパックで使います。

公式パックの `pack.yaml` の `customize` に次の形式で項目を宣言します。

| 設定 | 公式パックの宣言 | 派生の `overrides.yaml` |
|---|---|---|
| 表示名・説明 | `name: true`、`description: true` | 変更した文字列 |
| 文言 | `type: text` と `label`・`default` | 変更した文字列 |
| 選択肢 | `type: choice` と `label`・`items`・`default` | 選んだ項目 ID |
| 表示と順番 | `type: layout` と `label`・`items`（ID と表示名を既定順に並べる） | `order` と `hidden` のうち、変更したものだけ |

画面では `packValue(公式パックのID, 項目ID, 既定値)` を使います。表示文言は `packText` で既定の訳を使い、ユーザーの入力は `esc` して出します。既存の項目 ID は維持してください。元の版に欄が増えた場合は公式の位置で表示し、廃止された項目や選択肢は適用対象から外します。

`kind: customization` の派生は `pack.yaml`・`overrides.yaml` と任意の `README.md` で構成します。`based_on.mode: values` で元を参照し、配布候補はマイパックの **配布候補を作る** で点検します。受け取った値の派生からさらに自分用の派生を作れます。登録した配布元と ID を照合するため、元の派生を更新すると、受け取った側の変更を重ねたまま取り込めます。

## 改造して自分の版を作る（改造版）

枠の中で動く画面（`screens`）を持つパックは、マイパックか「作る」の「…」→ **改造する** で、独立した自分のパックにできます（`tools/pack_remix.py`・`features/pack-remix.js`・`POST /api/pack-code-fork {action: "remix", parent, name}`。CLI は `tasks.py pack fork <元のid> <新しいid> [名前]`）。

| 項目 | 扱い |
|---|---|
| 中身 | 手元のファイルを写す（受け取ったパックに加えた変更も含む）。`server.py` は写さない |
| ID・画面・スキル | 新しい ID に合わせて付け直す。`data/pack-store/<id>`・`skills/<名前>`・`route` など、パックが自分を指す箇所も書き換える（`adopt`） |
| 記録 | `data/pack-store/` の記録を写す。元の記録は残る |
| 切り替え | 元が入っていれば、改造版を入れて元を止める |
| 作者 | 自分の開発者プロフィール。作ったときに開発者 ID が無ければ、申請を開いたときかファイルに書き出すときに入れる（`sign`。この PC で作った、`author_id` が空の改造版だけ。受け取ったパックには入れない）。元の名前・作者・版は `based_on`（`mode: remix`）に残り、カードに「「X」（作者）をもとに」と出る |
| 元の更新 | 控え（`.base/`）と比べる3者マージ。画面はコード派生と同じ。元が手元に無くても動く |
| 公開・ファイル渡し | 元の `sharing` が `open` のときだけ。公開の申請には、元も公開の置き場にあることが要る |

対象外: `features` を持つセット、`server.py`・`scripts` を使う標準パック（コード派生を使う）、会計帳簿（封をした記録が ID に結びつくため）。

| | 値の派生 | 改造版 | コード派生 |
|---|---|---|---|
| 変えられるもの | 宣言された項目 | 画面・AI の手順すべて | 標準パックのコードすべて |
| 動く権限 | 元と同じ | 枠の中 | 本体と同じ |
| 配れるか | ○ | ○（元が `open`） | ×（作った PC だけ） |

## 自分用のコード派生

コードを持つ公式パックは、マイパックのカードの「…」→ **自分用のコード派生を作る** でコピーできます。名前と ID を決め、派生のスイッチを入れると元のパックから切り替わります。元と保存先を共有するため、読書記録などのデータを引き継げます。派生のスイッチを切ると、元の利用状態に戻ります。

1. ワークスペースの `packs/<派生id>/` でコードを編集します。`tasks.py pack check <派生id>` で定義と Python の構文を点検し、画面を開き直して確かめます。
2. カードに「元の更新あり」が出たら、**元の更新を取り込む**で追加・変更・削除と差分を確認します。適用前に元や派生が変わった場合は、差分の確認からやり直します。
3. 3者マージは、作成時または前回取り込み時の元（`.base/`）、自分の版、公式の最新版を使います。競合すると、採用する版を選ぶ画面が開きます。
4. 更新後に問題があれば、**前の版に切り替える**で直前のコードと元の控えに戻れます。切り替え直前の版も控えとして残ります。保存済みの記録は共有先で引き継ぎます。

作成した PC の控えを確認してから、本体と同じ権限でコードを動かします。コード派生は自分用で、配布候補の作成や取り込みはできません。元の更新で権限・通信先が増えたり、AI への指示が変わったりしたら、取り込み後に派生を停止します。中身を確認してスイッチを入れ直してください。

コードが本体の更新で動かなくなったら、カードの「…」から **コード派生の修正をAIに相談** で依頼の下書きを開けます。

### 更新がぶつかったとき

1. 競合したファイルや設定項目ごとに、**元の控え**・**自分の版**・**更新後の元**を見比べます。
2. 自分の版か更新後の元を選びます。全文を表示できるテキストの競合では、**この競合をAIに相談**で3つの版を添えた下書きを開けます。AIの返答に **解消案を確認** が表示されたら、内容を読み、採用したい場合は **解消案を使う** を選びます。解消案は編集できます。
3. **選んだ内容で点検**を押します。競合をすべて解消し、点検を通った差分を確認して **元の更新を取り込む** を押すと適用されます。開いている間に元か自分の版が変わった場合は、競合の確認からやり直します。
- 設定の「見た目」の「自分で作る」からも作れる（色と決まった言葉を選ぶだけ。保存先はワークスペースの `packs/my-theme-N/`。`tools/theme_editor.py`）。標準パックの着せ替えは直せないので、もとにして写す。

## 版の履歴と派生（系譜）

パックの説明は **説明・版の履歴・派生** を切り替えて見せる（`features/pack-lineage.js`・`tools/pack_lineage.py`）。

| 見せるもの | 元のデータ |
|---|---|
| 版の履歴 | パック直下の `CHANGELOG.md`（`## 1.2.0 — 2026-12-05` と箇条書き。新しい順）。置き場のパックは `catalog.json` の `history: [{version, date, notes}]` |
| その版から生まれた派生 | 派生の `based_on.version` |
| 派生の木 | 手元の `pack.yaml` の `based_on` と、置き場の各パックの `based_on: {id, source, catalog, version}`（4段まで） |
| 公開範囲の札 | `pack.yaml`・置き場の `sharing` |

- `sharing: open` は「改造して公開してよい」、`personal` は「自分用の改造まで」。画面から公開を申請するときは、どちらかを選ぶまで送れない。書いていなければ公式（本体の標準と、公式の置き場の DayShirube 作）は `open`、それ以外は `personal`。
- 自分用の派生（値・着せ替え・改造版・コード）はどちらでも作れる。`pack publish --preview` は元の `sharing` が `open` のときだけ派生の配布候補を作る。自分のパックは説明の「派生」の下か `tasks.py pack sharing <id> open|personal` で選ぶ。受け取ったパックの公開範囲は変えられない。
- 版を上げたら `CHANGELOG.md` に1項目足す。`pack check` は今の版の項目が無いと助言する。
- 置き場の一覧（`dayshirube/packs` の `tools/catalog.py`）は、各パックの `CHANGELOG.md`・`sharing`・`based_on`・`kind` を `catalog.json` に写す（本体は無ければ出さないだけ）。

## 公式パック

会計帳簿は「見つける」から追加する。旧形式の設定でも自動で有効にしない。ワークスペースに同じ ID のパックがあれば、その版と有効状態を引き継ぐ。保存先は従来どおり `data/pack-store/bookkeeping.json` と `data/pack-store/bookkeeping/`。本体が配るのは画面とスキル、ひな形、架空の例で、仕訳や証憑の移動は行わない。画面は隔離枠で動き、本人確認と仕訳の保存時の検査を通す。

標準パックも `screens` を指定して隔離枠を使える。PC とスマホが同じ画面を開き、枠の中から使える操作は通常のパックと同じ。標準版「毎日のトレンド」は号だけをワークスペースから読み、標準版の画面・スキルに個人の号を含めない。手元版が残っているときは標準版を追加するまで手元版の権限で動く。移行時は信頼できる旧版の `editions/` を一覧ごと `data/trend-watch/editions/` に複製・照合し、旧版をパックの外に退避してから標準版を有効にする。既読・感想の記録は移さない。

| id | 名前 | 画面 | スキル |
|---|---|---|---|
| `trend-watch` | 毎日のトレンド | 4記事と出典・興味の地図・変化一覧・深掘り | trend |
| `cloud-costs` | クラウド運用室 | Azure の費用・構成・稼働・エラー・配備を環境ごとに確認 | cloud-costs |
| `bookkeeping` | 会計帳簿 | 仕訳の承認・証憑・月末照合・損益・決算準備 | bookkeeping |
| `wardrobe` | ワードローブ | 服と購入候補の写真棚・全身写真から推定する360°試着・コーデ帳 | wardrobe |
| `calendar` | カレンダー | 週・月・長期（従来のカレンダーと同じ画面） | — |
| `attendance` | 勤怠 | 出勤・退勤・休憩の打刻・在席の状態（自動で会議中）と場所・今日の流れ・月の実働と残業・休暇の下書きと申請文・有給の残りと失効 | attendance |
| `passwords` | パスワード | 合言葉で暗号化した ID・パスワード・ログインページの保管庫、コピー、控え、Mac のアプリでの Touch ID・右パネルの入力と保存・どのアプリからも呼べる小窓（`box.js`・`vault.js`・`server.py`） | — |
| `body-make` | ボディメイク | 2日分の体型モデルの同時回転・断面と採寸の比較・体重の7日平均と前週差・体脂肪率 | — |
| `basics` | 業務の基本 | ボード（状態別・カテゴリ別）・メンバー・メモ帳・議事録・ふりかえり | memo・meeting・weekly・draft |
| `documents` | 資料づくり | 資料 | - |
| `document-organizer` | 資料の自動整理 | 現在と整理後のツリーを比較し、資料・コード・設定を選んで配置。資料本文の矛盾・事実・論理構成・図を原文と改善案で診断 | organize-documents |
| `engineer` | チケット管理 | ボードの「チケット」 | ticket（パックの中） |
| `dev-tools` | 開発の道具 | 画面は無し。変更を選ぶコミット・PR の Squash 統合と片付け・環境への反映と確認・スマホアプリの画面点検を、どの作業フォルダでも使う | scoped-commit・squash-merge-cleanup・cloud-deploy-verify・mobile-ui-screen-audit（パックの中） |
| `english` | 英会話 | 仕事・雑談を英語で10分ほど練習。会話後の振り返り・表現帳・字幕付き動画 | english |
| `reading-log` | 読書記録 | 書名・ISBN で本探し・表紙・「今日読んだ」と10分タイマー・連続達成・間隔をあけた振り返りと一節クイズ・抜き書き・読了のあとがき | reading-log |
| `learning` | 学習 | ノート（章をレッスンとして読む画面・章の点検。コードもパックの中） | learn（パックの中） |
| `pm` | プロジェクト管理 | 前提課題と日程への影響、ガント・一覧・WBS・Wiki・課題の詳細 | pm（パックの中） |
| `pc` | PC と連携 | PC・アプリ・ランチャー。AI bot（`bots`）を含む | - |
| `bots` | AI bot（機能） | 役割ごとの AI が定時に動き、結果と案を朝の確認と「今日」に届ける。「PC と連携」にも入っている | - |
| `skin-sumi` | 和紙と墨 | 画面は無し。本体を生成りの和紙・墨・朱に着せ替えるデザインパックの見本 | - |
| `skin-sepia` | 目にやさしいセピア | 画面は無し。生成りの紙・こげ茶の文字・琥珀の差し色。青白い光を抑える | - |
| `skin-aurora` | オーロラ | セットアップと共通の光の模様。暗いときは紺と青緑、明るいときは淡い水色 | - |
| `skin-contrast` | くっきり | 画面は無し。白黒をはっきり分け、線と文字を濃くし、影・にじみ・半透明を無くす | - |
| `skin-study` | 夜の書斎 | 画面は無し。紺のインク・真鍮の差し色・明朝・ざらつき | - |
| `skin-forest` | 森と苔 | 画面は無し。淡い若葉色・深い緑の差し色・大きめの角丸 | - |
| `skin-sakura` | 桜 | 画面は無し。淡い桜色・紅の差し色・丸ゴシック・点の模様 | - |

- 公式パックを足すときは、先に置き場（`dayshirube/packs`）の `tools/catalog.py` の `OFFICIAL_IDS` に id を足す（置き場はこの id のパックを断る。手元では同じ id のパックはエラーになる）。公開済みのパックと同じ id にしない。
- サイドバーの1項目に切り替えのある画面（ボード ＝ 状態別・カテゴリ別・チケット）は、中の画面が全部外れたときだけ項目を隠す。
- 外した画面も URL（`#/<route>`）では開ける。

## これから（予定）

| 段階 | やること |
|---|---|
| 済み | パックの安全（AI への指示の点検・言葉の点検・取り下げ・通報。pack-safety.md） |
