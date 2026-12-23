# データ構成

> 最終更新: 2026-12-24
> 変更履歴: 2026-12-23 `data/pc-disk.json`（残しておく場所と自動測定）を追加
> 変更履歴: 2026-12-23 保管庫の有効期限と `.env` への書き込みを追記
> 変更履歴: 2026-12-23 個人 API キーでの DayShirube AI の作業費用の記録を追加
> 変更履歴: 2026-12-23 PCの依頼結果を受け取った会話で確認まで続ける条件を追記
> 変更履歴: 2026-12-22 Windows 単体版の PC 負荷履歴を追記
> 変更履歴: 2026-12-22 チャット計測に質問を閉じた記録を追加
> 変更履歴: 2026-12-22 `.bridge/attention.sqlite3` に、仕事の種類と AI の選び方を追加
> 変更履歴: 2026-12-22 画面での操作の履歴（元に戻す用・7日）を追加
> 変更履歴: 2026-12-21 締め済みの月別仕訳を移行するときに保持する項目を追記
> 変更履歴: 2026-12-20 AI の利用枠の残りの履歴（180日）を追加
> 変更履歴: 2026-12-20 `folders.yaml` に `development` を追加
> 変更履歴: 2026-12-18 スキル測定の日別件数と保存期限を追記
> 変更履歴: 2026-12-18 スライドのページの編集前の内容（group-history）を追記
> 変更履歴: 2026-12-18 スキル評価の更新番号、外部変更の検出区間と直接編集の保存先を追記
> 変更履歴: 2026-12-18 手直しの理由を任意評価に追加
> 変更履歴: 2026-12-17 スキルの効果測定の保存範囲を追記
> 変更履歴: 2026-12-17 スキルの復元用データと保持件数を追記
> 変更履歴: 2026-12-17 決定の出どころと操作・承認の保存範囲を追記
> 変更履歴: 2026-12-17 外の文章を読んだ会話の印（.bridge/chat_outside.json）を追記
> 変更履歴: 2026-12-17 スキルの選択の記録の保存期間（30日）を追記
> 変更履歴: 2026-12-17 決定の台帳（decisions.yaml）を追記
> 変更履歴: 2026-12-15 Mac の負荷履歴の保存先を追記
> 変更履歴: 2026-12-14 最初の入口の記録（.bridge/install.json）を追記
> 変更履歴: 2026-12-14 プランのパックの入手演出の記憶（focus-plan-packs:）を追記
> 変更履歴: 2026-12-14 初回のスマホ登録時の端末 ID と保留の保存先を追記
> 変更履歴: 2026-12-14 差し色を背景とカードに使う設定を追記
> 変更履歴: 2026-12-13 サイドバーのタブグループ設定（nav_folders）を追記
> 変更履歴: 2026-12-12 会議メモから既存タスクに記録する条件を明記
> 変更履歴: 2026-12-11 高精度の音声入力で優先する語句（preferences.voice_words）を追記
> 変更履歴: 2026-12-11 保管庫の日本語名とメモ本文での参照形式を追記
> 変更履歴: 2026-12-10 計画の自動下書き（preferences.plan_draft・plan_windows）を追記
> 変更履歴: 2026-12-09 新規 Codex チャットへの依頼に承認の有無を保存
> 変更履歴: 2026-12-07 preferences.pack_welcome を「画面を初めて開いたときの案内」に変更
> 変更履歴: 2026-12-06 Claude Code の完了通知の対応 OS を追記
> 変更履歴: 2026-12-06 日誌と自分時間の予定の保存先と表示を追記
> 変更履歴: 2026-12-06 メモの place（登録していない場所の作業メモ）を追記
> 変更履歴: 2026-12-06 Windows の保管庫の暗号化と通知音の保存先を追記
> 変更履歴: 2026-12-06 朝食・夕食の任意の目安をプロフィールに追加
> 変更履歴: 2026-12-06 チャットの既定速度と非表示モデルの保存項目を追記
> 変更履歴: 2026-12-05 パックの CHANGELOG.md と pack.yaml の sharing（派生の公開範囲）を追記
> 変更履歴: 2026-12-05 値の派生の保存形式を追記
> 変更履歴: 2026-12-05 取り込んだパックの配布元と着せ替えの元の参照を追記
> 変更履歴: 2026-12-05 通知履歴の期限前の予告を追記
> 変更履歴: 2026-12-05 通知履歴の AI の許可待ちと作業失敗を追記
> 変更履歴: 2026-12-05 通知履歴の期限超過と催促候補を追記
> 変更履歴: 2026-12-05 自分用コード派生の控えと PC ごとの作成記録を追記
> 変更履歴: 2026-12-05 着せ替えの派生元（based_on）と変更した値の保存先を追記
> 変更履歴: 2026-12-05 チャットの自動引き継ぎの選択肢を更新
> 変更履歴: 2026-12-05 新しい会話の許可（preferences.chat_mode）を追記
> 変更履歴: 2026-12-05 チャットの既定値と同時実行数（chat_defaults）を追記
> 変更履歴: 2026-12-05 表示設定の明るさ（theme）と文字の大きさ（text_size）を追記
> 変更履歴: 2026-12-05 メモの版の履歴（data/memos/history/）とコメント（data/memos/comments/）を追記
> 変更履歴: 2026-12-05 メモのテンプレート（data/memos/templates/）を追記
> 変更履歴: 2026-12-05 メモの親ページ（parent）と [[リンク]] を追記
> 変更履歴: 2026-12-05 メモの情報パネル・展開・目次の書き方を追記
> 変更履歴: 2026-12-05 メモの表の列幅（区切り行の - の数）を追記
> 変更履歴: 2026-12-05 macOS の通知音の保存項目を追記
> 変更履歴: 2026-12-04 チャットの返答完了通知の設定を追記
> 変更履歴: 2026-12-03 チケット管理の起票先・番号・書式を汎用化
> 変更履歴: [CHANGELOG.md](../CHANGELOG.md)

## 要約

PC のAI自動切り替えは、ブラウザの localStorage にワークスペース別の許可先と接続・対象枠の照合値を保存します（`ds-auto-switch-v1:`）。未送信の窓には元の担当、選択理由、送信前の照合に必要な情報も保存します。

PC の会話の道具は、ブラウザの localStorage にワークスペース別に補足先と元の会話の対応、付箋の見出しとメモ番号、変更を比較する基準、反映済みの候補の識別子を種類ごとに直近150件まで保存します。比較対象は会話ごとにタスク60件、資料40件までです。付箋本文はメモ帳、時間割は日誌、反映したタスクは各大枠に保存します。ブラウザのデータを消すと会話からの対応付けや比較の基準が消えます。

開発者プロフィール（名前・開発者 ID・ひとこと・リンク・256／128／64px のアイコン）は `data/developer_profiles/` に保存します。ワークスペース内で接続先と利用者ごとに分け、未接続時はローカル用を使います。

スマホ単体版の［PC の AI に依頼］は Cloud の `/api/phone-transfer` と登録端末用の `/api/phone-ai` を通します。スマホには直近30件の照会情報（接続先の識別子・PC サーバーの起動ごとの識別子・依頼 ID）だけをアカウント別の `pcRequest` に保存します。端末データを削除するとこの情報も消えます。PC は通常のチャットとして扱い、端末 ID と依頼 ID の組ごとに本文・依頼先のハッシュとジョブの対応をメモリに持ちます。旧形式の受付情報1件は次の依頼時に配列に移します。一覧（`ai_list`）は同じ端末から指定した受付番号に限り、PC のメモリから件名（依頼文の先頭行の60文字まで）・依頼先・受付時刻・状態を返します。同一依頼は再実行せず、再起動前の ID も受け付けません。承認は未回答の先頭1件の ID・操作名・マスク済みのプレビュー・要約と直近の回答結果だけを中継します。コマンド全文とツール出力は送りません。`ai_approve` は同じ端末・依頼に紐づく承認 ID と真偽値を検証し、PC と共通の承認処理に今回限りの回答を渡します。通信が切れた場合は回答を自動再送せず、状態を照会します。

追加依頼（`ai_followup`）は新しい依頼 ID と元の依頼 ID、本文を送ります。PC は登録端末と起動ごとの識別子を照合し、完了済みの元の依頼から会話と AI を特定します。権限は safe に固定し、スマホから会話 ID や AI の変更は受け付けません。元の会話が使えないときに新しい会話を自動で作ることはありません。

結果のタスク化は［AI で候補を抽出］を押した場合にだけ、同意を確認して表示中の返答を `phone_step` の `result_tasks` で送ります。候補抽出は1回の呼び出しに限定し、登録用の道具を渡しません。選択したタスクと保存したメモは端末の同じアカウントに保存します。メモ保存と共有にはスマホの AI を呼び出しません。

［PC の AI に依頼］の通知は、依頼時に通知を登録済みの端末が対象です。PC はジョブの新しいイベントを監視し、承認待ちと終了（完了・失敗・停止）のとき、依頼元の端末 ID に対応する現在の登録先にだけ送ります。通知には固定の文面と依頼ごとに生成したランダムなタグを使います。依頼 ID・依頼文・操作内容・返答は含めません。Web Push の受信箱では同じ依頼の未取得の通知を最新のものに置き換えます。監視は PC サーバーの終了で止まります。

それ以外の会話（PC で始めたもの・スマホの［チャット］から送ったもの）は `tools/phone_waiting.py` が知らせます。対象は通知を登録したすべての端末です。許可待ち・失敗は毎回、完了は PC を使っていないときかスマホから送ったときだけ送ります。PC を使っているかは、画面が前にあり、直近に操作があったか（`/api/notify/presence` の `used`）で決め、その間の許可待ちは20秒答えがないときだけ送ります。文面は固定で、行き先は `m.html#pc-chat=<会話の ID>` です。スマホの「今日」の「あなた待ち」は `/api/chat-waiting` が通知履歴から許可待ちと24時間以内の未読の返事を返します（題・種類・時刻だけ）。既読は PC の通知履歴と共通です。

承認待ちの通知には、操作ごとに発行するランダムな識別子を `m.html#pc-approval=…` の形で付けます。iOS では公式の接続先を含む URL を暗号化します。PC は端末 ID と識別子に対応するジョブと承認 ID をメモリ内に持ちます。スマホは URL の断片を消し、登録済み端末の `/api/phone-ai` で状態を照会します（`ai_notice`）。［許可］か［拒否］を押したときだけ `ai_notice_answer` を送り、PC は同じ操作が今も回答可能か確かめます。再起動後は古い通知で回答できません。

スマホからの新規・追加依頼ごとに、PC の AI に `data/chat_logs/outputs/<ランダム ID>/` を指定します。AI がここにコピーした完成版は PC に残ります。完了後の初回照会で直下の通常ファイルを名前順に最大8件（各8 MiB 以下）確定し、ファイル ID・名前・サイズだけを返します。隠しファイル、リンク、対象外形式は除外します。

ファイルを選ぶと `ai_file` が起動 ID・依頼 ID・ファイル ID を送ります。PC は依頼元の登録端末と完了状態を照合し、ファイルの識別情報・サイズ・時刻が変わっていない場合のみ原本とプレビュー用データを Cloud 経由で返します。対象は PDF、DOCX、PPTX、XLSX、TXT、MD、CSV、PNG、JPEG、GIF、WebP。スマホからパスを指定できません。対応表は PC のメモリにだけ保持し、通知にはファイルを含めません。

終了通知には別の識別子を `m.html#pc-result=…` で付けます。PC のメモリで端末ごとに直近30件の終了通知とジョブを対応付け、`ai_result` は同じ端末の終了済みの依頼に限り件名・終了状態・返答の末尾2万文字と省略の有無を返します。承認には使えません。再起動やジョブの消失後は結果を返しません。

スマホ単体版の［PC にコピー］は `/api/phone-transfer` で選択した項目を1件ずつ中継します。PC の大枠にタスク名・優先度・期限・メモ欄（最初の作業記録）を未着手・未整理で追加し、メモ帳には題と本文を保存します。過去の作業記録やチャットは送りません。PC は項目ごとの `request_id` で再送を判別します。スマホのアカウント別設定 `ui.pcCopies` には接続先・種別・元の項目 ID ごとに PC の登録番号を残します。

スマホ版の下タブの選択と並び順は、そのブラウザの localStorage に接続先のパスごとに保存します。パック内で入力した記録は、PC 版と同じ `data/pack-store/` に保存します。

| 項目 | 内容 |
|---|---|
| 何か | ワークスペースの `data/` を中心に、どこに何があるか・タスクが持つ項目・Claude に読ませる仕組み |
| 対象 | Bridge を使う人。データや仕組みを変える開発者 |
| 結論 | **状態の正は `data/` です。** 会話の記憶ではなくファイルを読み直すので、セッションを変えても同じ動きになります。手で直さずに Claude に頼み、生成物は触りません |

- Claude 向けの書き方の決まり（YAML の書式・ID の付け方など）は [rules/BRIDGE.md](../rules/BRIDGE.md) にあります。

## セッションを変えても同じ動きになる仕組み

理由: Claude は会話をまたいで記憶を持たないため、ルールと状態をファイルに置いています。

| 仕組み | 置き場所 | 役割 | 読み込み |
|---|---|---|---|
| CLAUDE.md・共通ルール | ワークスペースの `CLAUDE.md`（自分のルール）と `.claude/rules/bridge.md`（本体の `rules/BRIDGE.md` へのリンク） | 基本ルールと、4つの層（記録・頭脳・窓・外）ごとのデータ構成・書き方・回し方。画面の操作の説明は本体の `rules/screens-reference.md`（必要なときだけ読む） | 起動時に自動 |
| 入口の資料 | ワークスペースの `README.md`・`CHANGELOG.md`・`STATUS.yaml`・`AGENTS.md` | ワークスペースの説明・ルールや構成の変更履歴・今の状況・Codex など向けの入口（作業フォルダの入口と同じ型。資料の画面の「このワークスペース」から開ける） | 必要なとき |
| スキル（スラッシュコマンド） | 本体の `skills/`（ワークスペースの `.claude/skills/` からリンク） | 朝・終業時・会議・文面・チケット管理・メモ・週報・学習などの手順 | 起動時に自動（呼ばれたら本文を読む） |
| データ | `data/` | タスク・会議・日報 | 手順の中で毎回読む |
| ツール | `tools/tasks.py` | 期限・空き時間の計算、整合性チェック、Webアプリ用データの生成 | 手順の中で実行 |
| フック | `.claude/settings.json` ＋ `tools/hooks/` | 編集後の自動チェック、セッション開始時の今日の状況の受け渡しなど（下の「フック」） | 【自動】 |

## ファイルの一覧

利用統計はワークスペースの外の `~/.dayshirube/usage/usage.db` に保存します。一般の同意状態・送信待ちと、自分の利用日を[区分ごとに分離](usage-metrics.md)します。開発版はこのファイルを開きません。

### Claude に頼んで直すもの

| パス | 内容 |
|---|---|
| `data/trend-watch/editions/` | 標準版「毎日のトレンド」の一覧 `index.js` と、日付ごとの `edition.js`・写真・動画。パックの配布物には入れない。 |
| `data/pack-store/trend-watch.json`・`data/pack-store/trend-watch/` | 既読・感想・学ぶリストなど。深掘りは日付別の個別記録、書き方の決まりは `learned.md`。手元版と共通。 |
| `data/pack-store/cloud-costs.json` | 「クラウド運用室」の環境の設定（`envs`・`azure`）・月ごとの費用・固定費・利用量・変更案・決めたこと。ログイン情報は入れない。取得結果の控えは `.bridge/cloud-costs/`（消してよい） |
| `data/profile.yaml` | 勤務時間・昼休み（曜日別の上書き `lunch_by_weekday` あり）・朝食・夕食の目安（`breakfast`・`dinner`。各 `start`・`end` を `HH:MM` で指定し、目安が無ければ `null`）・出社日・固定会議・休む日（`holidays`）・日本の祝日を休日に数えるか（`public_holidays`。無ければ、表示言語が日本語のとき数える。祝日は `tools/public_holidays.py` が計算する）・単発の予定や半休（`schedule_exceptions`）・通知・バックアップ・対応タスクへの作業ログの自動記録（`preferences.auto_worklog`）・パックの画面を初めて開いたとき AI と始める案内を出すか（`preferences.pack_welcome`。既定はオン）・外の文章を読んだ会話で送信の前に確認するか（`preferences.outside_guard`。既定はオン。読んだ先と許可した相手は `.bridge/chat_outside.json`、新しい500会話分）・チャットの依頼に合うスキルの自動の選択（`preferences.skill_pick`。選んだ記録は `.bridge/skill_picks.jsonl`。30日を過ぎた行は自動で消す）・スキルの気づき記録と改善案の自動作成（`preferences.skill_grow`。既定はオフ）・そのうち小さな直しの自動採用（`preferences.skill_grow_auto_adopt`。既定はオフ。採用の記録は `.bridge/skill_auto_adopted.json`）・合うスキルが無かった依頼から新しいスキルの案を作るか（`preferences.skill_seed`。既定はオフ。案は `.bridge/skill_seeds/`、見送った名前と前回の確認は `.bridge/skill_seed_state.json`）・スマホから開く入口と DayShirube Cloud へのつなぎ（`preferences.remote`・`remote_cloud`）・資料を Word にするときの書体（`preferences.office_font`。既定は Yu Gothic）・Bridge AI を使うか（`bridge_ai: false` で OpenAI の API に送る機能を止める）・個人APIキーで使うこのPCの予算目安（`bridge_ai_quota` の `monthly_usd`・`extra_usd`・`extra_month`）の設定 |
| `data/pack-store/travel-split/group-groups/<UUID>.json` | 「割り勘」で作ったグループごとのメンバー・支出・精算履歴。単独で追加しても「旅のしおり」の「割り勘グループ」から開いても同じファイルを読み書きする |
| `data/pack-store/travel-planner/group-trips/<UUID>.json` | 旅のしおり1冊。旅程（終了時刻・前の予定からの移動）・スポットの住所と現地時間・予約の状態と番号・出発前の準備と持ち物・旅行中の実費・割り勘のメンバーと精算・表紙・旅費と採用レート・出典付きガイド・分類・振り返りを版付きで保存。為替の履歴キャッシュは `.bridge/travel-rates/<通貨>.json` |
| `data/pack-store/travel-planner/group-ideas/<UUID>.json` | 旅先の候補。AI が調べた行き先の理由・季節・日数・1人の旅費の目安・見どころ・出典と、写真（縮小JPEG・撮影者・利用条件）を1件ずつ版付きで保存。一覧は写真を含まない |
| `data/pack-store/travel-planner/group-album-<旅行UUID>/<写真UUID>.json` | 旅ごとのアルバム。縮小JPEG・サムネイル・撮影日と時刻・結びつけた旅程の予定（`item`）・場所・ひとことを1枚ずつ版付きで保存。旅行一覧では必要なカードの枚数とサムネイルを取得する |
| `data/pack-store/slide-deck/group-decks/<ID>.json` | 「スライド」の資料1つ。題・相手・目的・各枚の中身・コメント・原稿・想定問答。画面と AI が同じファイルを読み書きする。各ページの `canvas` は形（kind）、種類別の出現順に対応する配置・書式（edits）、追加要素（added）を持つ。写真の編集は元画像を残し、必要に応じて `crop` に拡大率（zoom は1〜5）と枠からはみ出す長さに対する表示位置（x・y は0〜1）を保存する。edits と added で同じ group を持つ要素はページ内で1つの組。複製時は組と要素の ID を新しくし、図形や文字の書式（style）と、必要な場合は文字列ごとの装飾（runs）を added に保存する。座標と寸法はインチ、文字サイズはポイント。画面で内容を直したページは `deck.previewEdits` に縮小画像の版（revision）とページ ID の一覧（ids）を記録し、同じ版の間だけ簡易表示する。会社の見た目は `group-brands/<名前>.json` |
| `data/pack-store/slide-deck/group-history/<ID>.json` | 「スライド」の各ページの編集前の内容。`pages` にページの id ごとの一覧（古い順）。1件は `at`・`by`（`edit` 画面での編集・`ai` は `slides page --set`・`restore` は「編集前に戻す」）・`page`（コメントを除くページの中身）・`picture`（その内容を写している縮小画像の版）。1ページ 20 件、1資料 200KB までで、超えたら古いものから消える |
| `data/slide-deck/media/<ID>/`・`data/slide-deck/brands/<名前>/` | 「スライド」に取り込んだ写真（出典は隣の JSON）と会社のロゴ。編集画面で貼った画像は保存時に `media/clipboard/<SHA-256>.png` に重複なく保存し、ページの `canvas.added` から `type: picture` と `image` の相対パスで参照する。記録には `media/…`・`brands/…` の短いパスで書く。縮小画像は作り直せるので `.bridge/slide-deck/thumbs/<ID>/<版>/` に置き、バックアップしない |
| `data/skill_notes.jsonl` | スキルごとの気づきと採用・見送りの状態。`scope` は `user`・`workspace`・`core`・`core-global`・`pack:<パックの id>`・作業フォルダのパス。改善案はこの PC の `.bridge/skill_proposals/` に置く |
| `data/people.yaml` | メンバー情報（下の「メンバー情報」） |
| `data/contacts.yaml` | 人と話した記録。1行に1件（`id`・`date`・`who`・`kind`＝meet / call / message / other・`note`）。画面の「話したことを残す」と `tasks.py contact` が書く。無くてもよい |
| `data/decisions.yaml` | 決定の台帳。1件に1つの決定（`id`・`date`・`project`・`task`・`text`・`why`・`source`）。`replaces` は、この決定で無効になった前の決定。`dropped` は代わりなしで取りやめた日。有効かどうかは保存せず、この2つから求める。`tasks.py decision` と `worklog --decision`、PC の記憶と操作履歴が書く（`tools/decision_ledger.py`。最初の1件で作られる）。新しい決定の `history` に登録日時・操作 ID、取得できた場合は記録者、会話・依頼・区間 ID と元の発言を照合する値を保存。既存行は補完しない |
| `.bridge/ai_history.sqlite3` の効果測定 | `effect_requests` は PC の依頼ごとに選択結果、担当区間、AI、作業範囲と手順書の照合値、スキル名、選択経路、参照の有無、終了状態、最新の任意評価と更新番号を保存。手直しの理由は選択時のみ固定の識別子1個を保存し、別の評価への変更・取り消しで消す。依頼文・回答文・手順書・絶対パスは複製しない。`effect_gaps` は停止期間。`skill_seen` は所在と名前をまとめた照合値ごとの最新確認日時と版、`skill_detected` は変更 ID、名前、照合値と検出区間。停止・再開時に最新確認を消す。いずれも30日。明細の削除と同じ処理で、引き渡した分を `effect_daily` に合算する。端末の暦日、スキルの照合値と名前、AI、作業範囲の照合値とワークスペース区分ごとに、引き渡し・評価済み・手直しの件数のみを当日を含む90日間保持する。依頼ID・版・理由は残さない。`effect_settings` は測定開始日時と停止設定。自動選択の既存ログとは独立 |
| `.bridge/operations.sqlite3` | 画面での操作の履歴（元に戻す用）。操作の種類・日時と、変えたタスクの部分か日々の計画の変更前後の文章。チャットの AI が画面を操作した分は、印（`by: ai`）と会話の ID・題名も持つ。本人用の権限で作り、7日か200件を超えた分は次の記録のときに消す。Git バックアップ・同期や画面用データに含めない |
| `.bridge/ai_history.sqlite3` | PC 内の操作・承認記録。依頼ごとの担当区間と、作業ログ・決定・承認・スキル採用と復元の種別、対象 ID、日時、回答経路と結果。本人用の権限で作り、本文やコマンドを複製しない。30日経過後は表示せず起動時と24時間ごとに削除。通常の Git バックアップ・同期や画面用データに含めない |
| `.bridge/skill_adopted.json`・`.bridge/skill_auto_adopted.json` | 手動採用と資料ビューアでの直接編集を合わせて20件、自動採用を20件まで保存。コピー時は配布元の相対位置も残す。改善案 ID、名前、場所、概要、採用前後の手順書、差分、採用・復元日時を端末に保存。操作記録の30日制限とは別。以前の自動採用ファイルも読める |
| `data/projects/<id>.yaml` | 大枠1つ＝1ファイル。初回設定で入力した現在の状況は新規プロジェクトの `notes` に保存。配下にタスク |
| `.bridge/install.json` | このワークスペースを最初に動かした入口（`app` = Mac のアプリか Windows の同梱版、`github` = ソースから起動）と記録した日。最初の値を残し、PC の外には送らない。はじめにの AI の画面で、どちらのカードを先に勧めるかに使う（`tools/install_channel.py`）。 |
| `~/.config/bridge/approved-extensions/<ワークスペースごとの名前>.json` | 本人が許可した拡張のコード（ファイルごとのハッシュと許可した時刻）。同じ名前のフォルダに、次の許可で差分を見せるための中身の控えを置き、使わなくなった控えは消す。AI のチャットが書けないよう、ワークスペースの外に置く。PC ごとで、消すともう一度許可を聞く（`tools/extension_approval.py`）。 |
| `.bridge/extension-check.json` | 最後に点検した本体の版と、各拡張が頼っている本体の名前。更新後に、無くなった名前を見つけるのに使う（`tools/extension_check.py`）。 |
| `.bridge/core-edits/<版>/` | 配布版の本体を直接書き換えたファイルの控え（`files/`）と記録（`record.json`）。新しい5版まで（`tools/core_edits.py`）。 |
| `.bridge/remote/approve.json` | 番号なしの登録（`tools/remote_approve.py`）の受付。期限（10分）、はじめにから開いたときの `device_id`、スマホからの申請（名前・確かめ用の2桁の数字・使い捨ての値のハッシュ・許可したか）。登録できたら消す。端末の鍵はスマホが受け取るときに作るので、ここには置かない。`devices.json` の各端末の `how` は登録のしかた（`code` か `approval`）。 |
| `.bridge/remote/pair.json` | 一時的なスマホ登録番号のハッシュ、有効期限、試行回数。初回設定から発行したときは照合用の `device_id` も持ち、登録時に `devices.json` の端末 ID に使う。PC ブラウザはワークスペースごとの `focus-start-phone:` に登録・保留・申し込み待ちの選択だけを記憶する。はじめにで選んだ DayShirube AI・Cloud は `focus-start-wish:`、申し込みの結果（済み・招待・あとで）は `focus-start-buy:` に記憶する。入手の演出を済ませたプランのパック（ai・cloud）は `focus-plan-packs:` に記憶する。 |
| `.bridge/start.json` | この PC で保留した項目、直近の登録リクエスト ID、プロジェクト・タスク ID、フォルダと最初の作業先、登録日、初日の時間割を保存した日付（`first_day`）。資料の抜粋は保存しない。ワークスペースの同期対象外。 |
| `data/folders.yaml` | 作業フォルダと資料庫の登録。`sync_tasks: false` は自動・手動とも TASKS.md の書き出し対象外。省略時は従来どおり同期。資料庫は `role: 資料` で、大枠は任意。別の名前で管理する資料の分類は `within: docs` などで所属する共通フォルダを指定する。`exclude: [名前]` で一覧から外し、`allow: [名前]` で固定パスを配置の確認から外せる。`read_only: [相対パス]` で登録先の一部を資料ビューアから編集できないようにする。`development: true` は、配布版のアプリから DayShirube 本体を開発するときの作業コピーの印（チャットの自動コミットの対象） |
| `data/bookmarks.yaml` | 右パネルの Web のブックマーク（`bookmarks:` に url・title・added）。☆ で追加し、AI も編集できる。無ければ最初の追加で作る |
| `data/launcher.yaml` | ランチャーの登録（Web サイトは Chrome、アプリは Windows のスタートメニューの ID で起動。Mac は名前の合う .app）。`sets` でまとめて開くセットを作れる。登録した項目だけが起動できる |
| `data/recurring.yaml` | 定常タスク（繰り返し）のルール（下の「定常タスク」） |
| `data/attendance.json` | 勤怠パック。日ごとの打刻 `days`（`in`・`out`・休憩 `breaks: [{start, end}]`・場所 `place`（office・home・out・trip）と行き先 `placeNote`・メモ `note`）、在席の状態 `presence`（`status`: auto か手で選んだ状態・選んだ日 `date`・ひと言 `note`）、有給の付与 `grants`（付与日・日数。2年で失効）、休暇 `leaves`（種類・期間・時間休の時間・理由・状態 draft／requested／approved／rejected／cancelled）、設定（1日の勤務時間 `dayHours`・申請文の宛名 `approver`）。最初の打刻で作成し、パックを外しても保持する。 |
| `data/english.json` | 英会話パック。設定（レベル・目標時間・興味）、終了した会話の全文と振り返り（使ってみた表現と使えたか・言い直しの種類・その会話で意識したこと）、表現帳と復習予定（会話で使えた回数）、動画と視聴状況を保存する。初回保存時に作成し、パックを外しても保持する。 |
| `data/reading-log.json` | 読書記録パック。週の読書日数の目標と版（`revision`・目標の版 `goalRev`）、本ごとの書誌（書名・著者・ISBN・出版社・出版年・新聞などの書評の掲載）・状態・ページ・次に読む印・最後に変わった版 `rev`・読了日の履歴 `finishes`（再読ごとに足す。日付不明は null）・読書の回・抜き書き。各回に日付・到達ページ・読んだ分数・本人のメモ・次回のしおり、メモと抜き書きに振り返りの段階 `recall`（`step`・次の日 `due`・最後に答えた日 `last`。1→7→30→90日）を保存する。`afterword` は本人の本文・戻りたい場面・更新日。旧版の `finishedOn`・`reviewedOn` は読むときに今の形へ直す。最初の入力時に作成し、パックを外しても保持する。 |
| `data/reading-log-covers.json` | 読書記録パックの表紙の画像（本の ID → data URL）。本探しで取り込んだ表紙か、本人が撮った写真を縮めたもの。 |
| `data/jira.yaml` | 外部チケットとタスクの対応（下の「チケット管理」）。チケット管理パックを入れたときに雛形が入る（`packs/engineer/data/`） |
| `data/ui.yaml` | ワークスペースごとの画面の設定。`language` は `ja`（既定）、`en`、`zh-Hans`、`zh-Hant`、`ko`、`vi`、`es`、`pt-BR`、`de`、`fr`。Mac で新しく作るときは Mac の優先言語に合わせます。表示、チャットの返答、音声認識の既定に使います。`nav_hidden` はサイドバーで隠す画面、`nav_keys` は画面を開くキー（画面 ID → 数字か英小文字1つ。隠した画面・外したパックの分も残す）、`nav_folders` はタブグループの一覧（`name` と、2つ以上の画面 ID を並べた `routes`。空の名前には標準の表示名を使用）。`week_show_weekends` は週表示に土日を含める設定です（既定は `false`）。`nav_style` はサイドバーの表示で、`labels`（既定）か `icons`（アイコンのみ）です。`skin` は着せ替えのパックの id（空なら標準）、`accent` は差し色（`blue`・`indigo`・`violet`・`pink`・`red`・`orange`・`green`・`teal`・`graphite`。空なら着せ替えの色）です。`accent_scope` は差し色を使う場所（未指定・空は差し色のみ、`screen` は背景とカードにも反映。差し色が空なら無効）です。`theme` は明るさ（`light`・`dark`。空なら OS に合わせる。PC の画面だけ）、`text_size` は文字の大きさ（`small`・`standard`（既定）・`large`・`xlarge`。PC・スマホ・パックの枠の中）です |
| `data/pack-community/<キー>/` | 手元の相談。投稿、返信、反応、対応版、確認結果、取り下げを1操作につき1ファイルに保存。ワークスペースのバックアップ対象です。 |
| `.bridge/pack-community/<キー>.json` | この PC の参加者 ID、表示名、共有先、既読・通知設定、直前の設定に戻すための情報。グループの投稿はワークスペース外の共有フォルダに保存します。[詳細](packs.md#相談と工夫) |
| `data/packs.yaml` | 直接追加した標準パック・機能（`installed_official`）と手元のパック（`enabled`）、持ったまま止めている標準パック（`paused`）。アンインストールした自作のパックは `packs/_uninstalled/` に移る。旧形式の `disabled` も読める。`welcome` は導入ごとの識別子と、本人が「準備済み」にした記録。案内の会話は同じワークスペースの `data/chat_sessions.json` から照合する。[パックの使い方](packs.md) |
| `packs/<id>/pack.yaml`・`theme.yaml` | 派生した着せ替えは `pack.yaml` の `based_on` に元の情報を、`theme.yaml` に形式の版と変更した値を保存します。適用するときは元の最新の値に重ねます。カタログから受け取ったパックは取得元の URL を `source_catalog` に記録します。派生がカタログのパックを元にしている場合は `based_on.catalog` と元の ID で照合します。切り離すと現在の色と形を `theme.yaml` に保存し、`based_on` を外します。 |
| `packs/<id>/CHANGELOG.md`・`pack.yaml` の `sharing` | 版の履歴は `## 版 — YYYY-MM-DD` と箇条書きで新しい順に書きます（パックの説明の「版の履歴」）。`sharing` は派生の公開範囲で、`open`（改造して公開してよい）か `personal`（自分用の改造まで）。書いていなければ公式は `open`、それ以外は `personal`。置き場の `catalog.json` の各パックにも `history`・`sharing`・`based_on`・`kind` を載せられます。 |
| `packs/<id>/pack.yaml`・`overrides.yaml` | 公式パックの値の派生は `kind: customization` と `based_on` で元を指定し、変更した文言・選択肢・表示と順番だけを保存します。使う派生の ID は `data/packs.yaml` の `enabled` に保存します。 |
| `packs/<id>/.base/`・`.prev/` | 更新を合流させるための控え。`.base/` は受け取ったとき（派生なら元）の中身、`.prev/` は更新前の一式。カタログのパック・改造版・コード派生が持ちます。配布物には入りません。 |
| `data/packs.yaml` の `forks` と `.bridge/code-forks/` | コード派生を作成した記録と、同期されない PC ごとの控え。両方が一致した派生をその PC で有効にできます。 |
| `data/pack-reports/<id>.json` | この端末でパック画面に関連付けた HTML 資料。ルート名ごとに資料の相対パスと切り替えの表示名を指定する（[パックの窓口](packs.md)）。 |
| `data/document-organizer/<提案ID>.json` | 資料整理の対象、原本のハッシュ、変更箇所、理由、出典と本人の決定。本文診断（`editorial`）は観点・見出し・該当行またはページ・原文と改善案・矛盾の照合箇所を保持します。同じ版の別々の一節を個別に適用・復元でき、中断した操作も再開できます。 |
| `data/document-organizer/selections/<選択ID>.json` | 構成案を依頼した作業フォルダと、選んだ相対パスごとの SHA-256。構成案は選択 ID と参照確認の結果（パス・行・理由）を提案に保存します。 |
| `.bridge/security-github.json` | PC で承認したプロジェクト別の GitHub 連携先・頻度・次回予定・Dependabot と追加した CodeQL の取得結果。codeql は独立した最終試行・次回予定・最終成功・指摘番号・ルール・深刻度・相対パス・行を持つ。台帳の codeqlApplied はプロジェクト別の反映日時。認証情報は保存しない。解除時に削除。画面で反映した指摘と最終反映日時は下記の台帳に残る |
| `data/pack-store/security-watch.json` | セキュリティ確認の対象台帳、監視する部品・固定版・間隔、告知の深刻度と分類、指摘・対応履歴、基本点検、対象別の直近10回の照会・取込記録。ローカルコード点検はルール・相対位置を保存する |
| `data/pack-store/career.json` | キャリアパックの経歴・会社・強み・役割・ロードマップ。経験の `score` は当時の意欲（1〜5の0.5刻みの数値、未入力は `null` または省略）、`reason` は本人の理由。自分のキャリアの四象限は任意の `personalSwot`、役割別の四象限は各 `targets` の `s/w/o/t` に保存する。 |
| ↳ `companies[]` | 会社名と魅力・疑問に加え、採用区分 `track`、募集職種 `position`、求人票 `url`、条件 `conditions`、選考状況 `stage`、次の予定 `nextAction` と期日 `due` を任意で保存する。以前の会社メモは採用区分「未定」・選考状況「企業研究」で表示する。 |
| `data/pack-store/security-watch/group-plans/by-rule.json` | 種類別の対応方針。キーはプロジェクトID・取得元・リポジトリ・検査ツール・ルール・ルールなしの場合の指摘IDの配列を文字列化したもの。値は本文・担当・見直し日・更新日時。個別の台帳とは独立して保存する |
| `data/pack-store/security-watch/group-osv-watch/<登録ID>.json` | 編集サーバーが受信したOSVの公開情報と、前回の成否・最終成功・次回取得。画面が開くまで未反映の指摘を保持する |
| `.bridge/journal-owner-mode` | Mac の本人確認モードを有効にした端末の印。会計バックアップには含めず、別端末では改めて本人が有効にする |
| `data/pack-store/bookkeeping.json` | 年度ごとの税務設定を tax_by_year、変更前後を tax_history に保存。periods の各項目は適用開始日、課税・免税、計算方式、事業区分、登録番号と登録日を持つ |
| `data/pack-store/bookkeeping.json` | 銀行明細のルールごとに ratio_history で適用開始日・事業割合・根拠を保持。明細では取引日に有効な値を allocation に記録する |
| `data/pack-store/bookkeeping/group-evidence/YYYY-MM.json` | 会計帳簿の証憑台帳。v3 は保存区分、受領日時・根拠、保存の起算日と期限、延長理由に対応。旧行の不明な日時を補完しない。汎用の画面保存からは読取専用。 |
| `.bookkeeping-local/keys/` | 更新後の端末専用鍵。旧世代の鍵は次の鍵で暗号化し、`data/receipt-backups/keys/` に格納する。平文の予備鍵はワークスペース外の独立した保管先へ置く。 |
| `data/pack-store/bookkeeping/group-seal/log.json` | 会計帳簿の点検の記録。確定した仕訳・締めの履歴・期首残高の SHA-256 を、保存のたびにハッシュでつなげて追記する（`tools/journal_seal.py`。パックにも同じ内容の写しがある）。汎用の保存では書けず、画面は group=seal の status（照合結果）を読み、review（開始・食い違いの確認）だけを送る。食い違いがある間は確定と年別出力を止める。検出のための記録で、同じ OS 権限で帳簿と記録を両方作り直す操作は防げない。 |
| `data/pack-store/bookkeeping.json` | 期首残高は opening（年ごと）。変更は画面からだけで、1回に1年分。opening_history に変更前後・理由・時刻・操作者を追記する。その年以降に締めた月があれば拒否 |
| `.bookkeeping-local/export-YYYY-*/` | 会計帳簿の平文出力。年別CSV7種と、指定時のみ会計帳簿.pdf・証憑原本.zip。manifest.jsonに各ファイルのSHA-256を記録。端末内の暗号化バックアップとは別に管理する。 |
| `data/pack-store/bookkeeping/group-journal/YYYY-MM.json` | 月締め・解除は period_history に action（close / reopen）、理由、時刻、操作者を追記。履歴なしは未締め。締め中は解除以外の変更を拒否。仕訳確定時は既存の年度別科目と開業費の累積残高を再検査する |
| `data/pack-store/bookkeeping.json` | 固定資産の処分は disposed、disposal（sale / scrap）、sale_price、core_asset。3割特例の判断材料は年度別の各期間の base_sales と three_eligible |
| `data/pack-store/bookkeeping/group-journal/YYYY-MM.json` | 会計帳簿の月別仕訳。schema_version は未指定・1が旧形式、2が繰越科目を含む年度固定対応。migration_backup は移行前の保存世代。締め済み月も移行時に変更できるのは schema_version・migration_backup・年度固定用の account_profile のみ。仕訳と period_history は保持する。外貨用の v は独立して保持。複合伝票は voucher・part・parts で関連付け、確定後は元行と反対仕訳を reversed_by・reverses で対応付ける。履歴の actor は保存処理を実行したOSアカウント。親フォルダに .journal-undo がある間は画面の読書きを停止する |
| `data/pack-store/<id>/group-<group>/<key>.json` | グループごとの個別記録。チーム運営では新規の議論1テーマに1ファイルを使い、日付付きの追記・カード・資料・図を保存する |
| `data/pack-store/body-make/group-days/YYYY-MM-DD.json` | ボディメイクの1日分の計測。体重・体組成計の体脂肪率・部位の周囲長と厚み・身長・任意の推定式・メモをその日の値として保存する。RFMと体型モデルは表示時に計算する。 |
| `data/pack-store/meal-kitchen.json` と `meal-kitchen/group-entries/`・`group-storage-photos/` | 食品ごとの購入日・表示期限・置き場所と段、間取り上の収納の位置、確認済みの候補ID。名前だけの旧在庫も読める。`entries` は食事・レシピ・写真からの候補（AI が1件1ファイルで書き、形は画面が確かめる）、`storage-photos` は本人が登録した間取りや収納の参考写真。食事の合計には確定した記録と食べた人分を使う |
| `data/pack-store/<id>.json` | パックごとの記録。画面から更新前の値を添えて保存すると、先に別の画面が書いた変更を保護できる（[パックの窓口](packs.md)）。チーム運営の議論ボードはチームごとに画像・出典、静的な図、カード間の接続と自由配置の手描き線を保存する |
| `data/wardrobe/wardrobe.private.json` と `media/*.private.jpg` | ワードローブの服・コーデ・全身写真の向きと、縮小した写真。台帳の版で同時編集を検出する。端末内で保管し、自動 Git 同期からは除外する。 |
| `data/local.yaml` | その PC だけの設定（Git に入れない・PC 間の同期で送らない）。`paths: [{from, to}]` で、同期したデータのパスをその PC の場所に読み替える。`skip: [gcal_memo, gcal_push, recurring]` で、その PC では止める自動の処理（[commands.md](commands.md) の「PC 間の同期」） |

チャットの完了通知は `data/profile.yaml` の `preferences.notify_chat` で切り替えます。既定はオフです。通知音は `preferences.notify_sound` で切り替えます。既定はオンです。
macOS で選んだ通知音の名前は `preferences.notify_sound_name` に保存します。未設定の場合や、保存した音がその Mac にない場合は Glass を使います。
Windows で選んだ通知音の名前は `preferences.notify_sound_windows` に保存します。既定は Windows 標準の通知音（Default）です。

PC チャットの高精度音声入力で優先したい製品名・人名・専門用語は、`data/profile.yaml` の `preferences.voice_words` に正しい表記を文字列のリストで登録できます。未設定時は空のリストとして扱います。

### Claude が書くもの

| パス | 内容 |
|---|---|
| `data/daily/YYYY-MM-DD.md` | その日のゴール・勤務の時間割・棚卸。`/review` が翌営業日の分を作る。既存の勤務外の枠も自分時間に表示する |
| `data/personal_schedule.yaml` | 日付ごとの勤務外の予定。各予定に UUID の `id`、開始・終了の `start` と `end`、`title`、`task`（タスクIDまたは `null`）を持つ。時刻は文字列で、翌日0時に終了する場合は `"24:00"` |
| `data/weekly/YYYY-MM-DD.md` | 週報（締め日の日付。締め日は `profile.yaml` の `week_end`（mon〜sun。既定は thu＝金〜木の1週間））。数字・完了・進行中・待ち・次の期限は `tasks.py weekly` が自動で書き、KPT（Keep・Problem・Try）と前回の Try の結果は `/weekly` で本人と書く（実績ではなく、本人の行動・判断・進め方。材料は `tasks.py weekly words`） |
| `data/memos/YYYY-MM-DD_HHMM.md` | 画面のメモ帳のメモ（先頭にタイトル（任意）・書いた時間帯＝会議・作業の枠と、未整理/整理済み）。会議メモは `/memo` で議事録にして、大枠の作業フォルダの `minutes/` に書き出す。会議で新たな作業・決定・進捗があったタスク、または本人が記録を指定したタスクに反映する。「変更なし」の確認は議事録に残す。ふつうのメモは `/memo` でタスクに振り分け、作ったタスクの ID を `tasks` に残す（メモは受け口。原文は残す）。front matter に `place`（フォルダのパス）があるメモは、登録していない場所での作業メモ（`tasks.py place-log` が1場所1つ作り、1行ずつ足す。タイトルは「📍 〈フォルダ名〉 の作業メモ」）。貼った画像は `data/memos/img/`（本文では `![キャプション](/api/memo-img/<名前>?w=<幅%>)` と、すぐ下の行の `*キャプション*`）。表の列幅は区切り行の `-` の数の比（`| --- | --------- |` で 1:3。全部同じ数なら指定なし）。情報パネルは `> [!NOTE]`（TIP・IMPORTANT・WARNING・CAUTION も）、展開は `> [!EXPAND]- タイトル`、目次は `[TOC]` だけの行。front matter の `parent` は親ページのメモの id（ページの階層）。`request` はスマホから新しく保存したメモの依頼 ID と内容の指紋で、再送されても2つ目を作らない（`tools/request_ids.py`。画面には出さない）。本文の `[[タイトル]]`（`[[タイトル|見せる文字]]`）はほかのメモへのリンク、`@名前` は `people.yaml` のメンバー、タスク ID は画面で状態つきの印になる |
| `data/memos/history/<メモの id>/<YYYY-MM-DD_HHMMSS>.md` | メモの版の履歴（保存した本文。front matter に `title`・`saved`・保存ボタンで閉じた版は `sealed`）。自動保存は 10 分以内なら同じ版にまとめる。1つのメモで 50 版まで。メモを消すと一緒に消える |
| `data/memos/comments/<メモの id>.yaml` | メモへのコメント（`id`・`at`・`by`・`text`、本文の文字へのコメントは `quote`、`resolved`、返信は `replies`） |
| `data/memos/templates/<名前>.md` | メモ帳の自分のテンプレート（新しいページで選ぶ。中身は本文の Markdown だけ）。画面の「テンプレートに保存」で作る |
| `minutes/.trash/` | 議事録のゴミ箱。作業フォルダまたはワークスペースの `minutes/` から画面で移した Markdown を保持する。同じ名前のファイルがあれば連番を付ける |
| `data/bots/<id>.yaml` | AI bot の定義（1体1枚）。名前・役割（`role`）・きっかけの時刻（`when`）・1日の上限・Claude のモデル・会話に使う AI（`chat_agent`、省略時は Claude）・オンオフ（`enabled`）。結果と案は `.bridge/bots/`（`docs/bots.md`） |
| `data/bots/quiet.json` | AI bot の控え（見送った件・反応のない件・「続けますか」に答えた日）。自動で書く。消すと控えが解ける（`docs/bots.md` の「控える」） |
| `diagram-assets/` | draw.io の図の素材庫（ロゴ・アイコンの SVG・PNG。サブフォルダがまとまり）。エディタの左の一覧「自分の素材」と、AI が書く図の `image=asset:<名前>` に使う。作業フォルダの `diagram-assets/` にも置ける（そちらが先）。`tools/drawio.py` |
| `data/harness.yaml` | 自分用のハーネス（AI に守らせる約束）の追加・取りやめ。`protect`（触らせないファイル）・`after_edit`（書き換えたら走らせるコマンド）・`on_start`・`on_done`・`never`（文で頼む約束）・`disable`（既定をやめる）。共通の既定は本体の `rules/harness.yaml`。直したら `tasks.py harness build` で各 AI へ配る（`docs/harness.md`） |

### 本人だけが触るもの（Claude には読ませない・Git に入れない）

| パス | 内容 |
|---|---|
| `data/launcher.private.yaml` | ランチャーの「自分用」。画面の編集モードで作る |
| チャットと会計帳簿の秘密情報 | 各社の鍵、パスワード、接続 URL の中のパスワード、JSON の値、カード番号などを検出する（`tools/secret_patterns.py` の `PATTERNS`。変えたら `python3 tools/secrets_vault.py patterns` で画面用の `app/js/core/secret-patterns.js` を書き直す）。カード番号は検査数字の合うものだけで、4242… のようなテスト番号は除く。メモは秘密の保管庫への参照に変え、チャットは送信と履歴保存の前に伏せ字にする。仕訳の保存時は拒否し、既存の摘要・履歴はCSV出力時に伏せる。過去の保存内容を一括変更しない。 |
| `data/secrets.private.yaml` | 秘密の保管庫（トークン・パスワード・接続文字列）。メモには名前の参照だけが残る。日本語を含む名前は `🔒『審査用パスワード』` の形式で、従来の英数字の名前は `🔒review-password` の形式で記録する。権限 600。Mac はキーチェーン（`enc.v: 1`）、Windows（WSL）は現在の Windows ユーザーの DPAPI（`enc.v: 2`）で暗号化する（`tools/vault_crypt.py`）。画面用の任意のパスワードのハッシュと有効時間も `lock` に置く（`tools/secrets_vault.py`）。項目は値・補足 `note`・有効期限 `expires`（任意。YYYY-MM-DD）・作成と更新の日時。`/api/secrets` の `set` に `env: {file, key}` を付けるか `env` を呼ぶと、値を作業フォルダの `.env` にも書く（`tools/secret_env.py`。Git に入るファイル・見本・リンク・登録外の場所は断り、別の値があれば `replace` が付くまで 409）。書いた場所は `envs`（`{file, key}` の並び）に残り、値を変えると、前の値が入っている `.env` も新しい値にする（結果は `synced`。`done`・別の値 `exists`・行が無い `gone`＝以後は外す・`error`。`sync: false` で止める。`.env` に書けなくても保管庫は更新する） |
| `data/passwords.private.yaml` | パスワードのパックの保管庫。画面（`packs/passwords/box.js`）が合言葉で封をした箱と版の番号だけを持ち、サーバー（`packs/passwords/server.py`）は合言葉も中身も受け取らない。合言葉→PBKDF2-SHA-256（65万回）の鍵でランダムなデータ鍵を包み、項目全体（名前・ID・URL・補足を含む）を AES-256-GCM で暗号化する。権限 600、Git と自動バックアップの対象外。控え `.dsvault` も同じ形式で、別の合言葉を使う |

AI・AI ＋ Cloud の契約付与分と単発購入分は Cloud の Azure Table `Subscriptions` に利用者ID単位で保存します。契約期間、残高、利用予約、入金ごとの記録を持ちます。PC は `/me` から現在の残高を読み取ります。

無料枠（試用枠）は、Cloud の Azure Table `AiTrialUsage` に利用者ID単位で記録します。Cloud の設定で1人の枠を 0 にすると無料枠を閉じ、残高の行を作らずに止めます（`/api/ai/usage` は `open: false`）。PCを増やしても残枠と期限は共通です。要求ごとに予約額と状態を保存し、完了時に用途ごとの回数・入出力トークン・推定原価を更新します。

DayShirube Cloud の PC 用の鍵は、秘密の保管庫の `dayshirube-cloud` に入口の URL、PC の識別子、有効期限と一緒に保管します。クラウド入口のテーブルには利用者名・識別子・期限があり、クラウド入口での取り消しはその登録を削除します。

dev の問い合わせ本文と返信は Azure Table `SupportInbox` に保存します。ログイン中の履歴はアカウント単位で、退会時に削除します。ゲストの履歴はブラウザの Cookie または本人が保管した引き継ぎコードで開けます。

### 生成物（手で編集しない・Git 管理外）

個人 API キーでの DayShirube AI の作業は `.bridge/oneshot_usage.jsonl` に `job: agent` として追記します。モデル・トークン数・費用・成否を記録します。途中で止まった場合は取得できた使用量を記録し、単価不明なら `cost` は `null` です。

| パス | 内容 |
|---|---|
| `.bridge/data.js` | Webアプリ用データ。`tasks.py html` で作り直す |
| `.bridge/skill_picks.jsonl` | スキル自動選択の記録（依頼の先頭120字を含む）。30日を過ぎた行は毎日整理する。Mac・Linux では追記と整理の前に既存ファイルも所有者だけが読み書きできる権限（0600）にする。設定できなければその依頼は記録せず、チャットを続ける。Windows 版は保存先のアクセス権に従う。 |
| `.bridge/pc-monitor.sqlite3` | Mac の負荷監視のオン・オフ、直近24時間の CPU・メモリプレッシャー・スワップ使用量、検知時のプロセス名と数値。この PC だけに置く |
| `.bridge/pc-monitor-windows.sqlite3` | Windows 単体版の負荷監視のオン・オフ、直近24時間の CPU と物理メモリの使用率、高負荷検知時のプロセス名と数値。この PC だけに置く |
| `.bridge/icons/` | ランチャーのアイコン（アプリは Windows のシェル・Mac の .app から、Web サイトは favicon）。`tasks.py icons`（全部取り直しは `--force`） |
| `.bridge/pc-disk.json` | 画面の「PC → ディスク」の測定結果（50 MB 以上のフォルダのパスと大きさ、比べる前回分）。この PC だけに置く |
| `data/pc-disk.json` | 「PC → ディスク」で決めたこと。`auto`（週1回の自動測定）と `keep`（残しておく場所。`~` で始まるパスごとに、決めたときの大きさ `kb`・日付 `at`・理由 `note`）。書き込みは画面か `tasks.py disk keep`・`unkeep` |
| `.bridge/installed_apps.json`（Windows/WSL）、`.bridge/installed_apps_macos.json`（macOS） | 画面の「アプリ」の一覧、前回からの変化、確認済みの記録。`python3 tools/installed_apps.py <ワークスペース>` でも取り直せる |
| `.bridge/code-notes/` | 資料の画面の「AI で説明を作る」の結果 |
| `.bridge/notifications.sqlite3` の `ai_reset_sample` | 同一接続で期間が切り替わったとき、リセット前1時間以内の最後の観測値を記録。14日分を表示し、次回記録時に期限切れを削除。 |
| `.bridge/notifications.sqlite3` | 会議、タスクの期限前・期限当日・期限超過・催促候補、AI の許可待ち・作業完了・作業失敗・利用枠の回復や増加と既読状態を、この PC のワークスペースに30日間保存する。利用枠の比較にはサービスと枠ごとの最新の使用可能量・確認時刻、接続の識別子のハッシュを保存する。使用可能量が変わるたびの履歴（`ai_allowance_log`）は180日間残し、リセット時に余った量を後から調べられる。記録するのは利用枠の通知がオンの間だけ。ai_allowance_window は各枠の最新のリセット予定・確認時刻・期間の観測開始時刻と接続ハッシュを保存。DayShirube AI の月額分の残り割合は追加購入分を含めず、精算時の増加で通知しない。許可待ちの表示は現在のジョブの状態に従う。期限の通知は種類・タスク・期限日の組み合わせで記録する。催促候補はタスクと待ち始めた日または最後に催促した日の組み合わせで記録する |
| ブラウザのローカルストレージ | PCの「AIにおまかせ」の設定はブラウザのローカルストレージ（`ds-chat-routing-v1:` とワークスペースの場所）に利用方針と仕事別のAI IDだけを保存します。依頼文や残量はこの設定に含めません。 |
| `.bridge/cli_updates.json` | AI の CLI の公開されている版と日付、最後に調べた時刻（`tools/cli_updates.py`）。消しても次の確認で作り直す |
| ブラウザのローカルストレージ | 空き枠の提案を見送った更新時刻と、費用試算の月額・追加料金・採用単価を端末内に保存する。 |
| `.bridge/spare.sqlite3` | 任意の品質評価は evaluations に保存し、依頼削除時に連動して消す。空いたらやるの依頼・結果・使ったか見送ったか。この PC のワークスペースだけに置き、終わったものは90日で消す。2工程では検証待ちの間、同じ行の result に調査結果、agent に次の担当を保持（`docs/spare.md`） |
| `.bridge/attention.sqlite3`・`.bridge/attention.json` | 本人がチャットに使った時間の計測（初めはオフ。`docs/commands.md` の `attention`）。AI の実行1回ごとに、会話と実行の番号、AI とモデル、開始・終了時刻、書いた秒数・読んだ秒数、割り込みと移動の回数、ほかの場所での作業を質問した記録（`asked`）と回答（`outside`、未回答は空）、質問を閉じた記録（`closed`）を90日残す。「していない」は回答の0秒として保存し、×で閉じると回答は空のまま。ほかに、どれかのチャットを使っていた時間帯（開始と終了だけ。会話は区別しない）も90日残す。`work` 表には、チャットの送信1回ごとに、AI の選び方（本人・既定・おまかせ・上限での切り替え）、その AI になる確率（決まりで選ぶおまかせだけ1。ほかは空）、依頼の難しさ、送信の役割、仕事の種類、判定の確かさを90日残す（`tools/turn_work.py`）。依頼文・回答文・会話名・押したキー・操作ごとの時刻は残さない。この PC だけに置き、Git バックアップ・同期・利用統計に含めない。json はオン・オフ |
| `.bridge/chat_requests.sqlite3` | チャットと AI bot の間の依頼、進捗、結果。分担した依頼の組と自動再開の状態、チャットから頼んで作った子の会話（`child_session`）も保存する。PC で新しい Codex チャットに頼むと承認を受け付ける印（`ask_approval`）が付く。承認待ちの操作自体は実行中のジョブで管理する。再試行では新しい子が進捗を返し、過去の試行も一覧で親の下に残る。依頼の記録はこの PC のワークスペース内に保存する |
| `request_batches.resume_settings`・`requests.transfer_error` | 同じ依頼データベースで、PCの依頼時にサーバーが記録した再開設定（AI、許可、モデル、深さ）と、依頼先からの差分の引き継ぎエラーを保存する。旧データベースには不足する列だけを足す。 |
| `.bridge/chat_outside.json`・`.bridge/chat-held/` | 結果の自動再開前に、依頼元に外の文章の印と依頼先の出どころを記録する。引き継げる差分は依頼元の保留に追加し、既存の保留と重なるファイルは元の記録を保持する。 |
| `.bridge/session_reviews.sqlite3` | 「AI管制塔」を使っている間に完了した依頼と返事、到着時刻と確認順。同じ会話に新しい返事が届くと古い未確認の返事は確認済みにし、件数（`earlier`）を新しい返事に引き継ぐ。普段のチャット（スマホも）で読んだ・続けて送った会話の返事も確認済みにする。確認・返信後はその往復の本文を消し、処理済みの印と会話の最初の依頼の抜粋を保持する。返事の種類（質問・失敗・報告）と、会話とタスクのひも付け（`session_tasks`。空は本人が外した印）と、実行枠が空くのを待つ予約（`queued`。送る内容と、始められなかった理由）も持つ。往復ごとに変えたファイル・行数・テストの成否（`work`。会話の出来事から作り、確認後に消す）も残す。本人が「この会話は終わり」にした会話と時刻（`closed_sessions`。その後に始めた依頼の返事が届くと外す）も持つ |
| `.bridge/claude-accounts.json`・`.bridge/codex-accounts.json`・`.bridge/antigravity-accounts.json` | この PC の AI 接続一覧。認証情報はワークスペース外に置く。Antigravity の一覧には接続 ID・名前・Google Cloud プロジェクト ID を保存し、ADC は `~/.local/share/bridge/antigravity-accounts/<ID>/` に置く |
| `.bridge/google-calendar/credentials.json` | Google カレンダー用の非公開の認証ファイル。 `accounts` に `client_id`・`client_secret`・`refresh_token` を持つアカウントを並べる。フォルダは本人専用とし、Git の管理外に置く |
| `.bridge/gcal_push_state.json` | Google カレンダーへ最後に書き出した時間割の印（日ごと。変わった日だけ書き出すため） |
| `.bridge/google-calendar/links.json` | Google カレンダーの予定と Bridge のノート・資料の紐づけ。ワークスペースのローカルファイル |
| `data/chat_logs/` | Claude 以外の AI（Codex など）の会話の記録。ツールが返した画像、本人がチャットに貼った画像、AI の返事に貼られた一時フォルダの画像の控えは `images/` に保存し、会話の再表示に使う。チャット・AI bot に添付したファイル（Word・PDF など）は `files/<日付-ハッシュ>/` に置き、Office は文字だけ取り出した `<名前>.txt` も並べる（`tools/chat_files.py`）。Codex の会話で直したファイルの「会話の前の中身」と1回ごとの前後は `edits/<会話>.json`（カードの「± 差分」） |
| `data/chat_sessions.json` / `data/claude_limits.json` | チャットの会話一覧（初回の命名待ちは `awaiting_title`、自動生成した会話名は `title`、手で保存した会話名は `custom_title`。AI を切り替えた会話は、最初のセッションの行の `segments` に区間と引き継ぎメモを記録。利用上限で自動で切り替わった区間は `reason: claude_usage_limit` を持つ）／最後に見えた使用量の上限（5時間・7日） |
| `data/claude_cache.json` | AI エージェントタブの会話ログ集計のキャッシュ（ファイルの更新時刻ごと）。`tasks.py claude` で確認。初回はすべての会話ログを読むので時間がかかる。チャットの一覧（`GET /api/chat`）はその間、読めた新しい会話だけを `reading: true` で返し、画面が残りを取り直す（`claude_sessions_ready`） |
| `.bridge/launcher_auto.json` | ランチャーに自動で並ぶアプリのうち、出さないことにしたもの（`hidden`） |
| `.bridge/web_history.json` | 右パネルの Web で開いたページの履歴（新しい順・最大1000件。`tools/web_library.py`） |
| `.bridge/launcher_usage.json` | ランチャーの項目を使った回数と最後に使った日時（ホームの並び順・「さっき使った」） |
| `data/versions.json` | ランチャーのアプリのバージョンのキャッシュ（取得日時つき）。`tasks.py versions` でも取り直せる |

新しい会話の許可は `data/profile.yaml` の `preferences.chat_mode` で設定します（`safe`＝データの変更は確認・`auto`＝おまかせ）。未設定時と新規ワークスペースの既定は `safe` です。会話の中で変えた許可は、その会話だけに効きます。

画面のボタンから AI に頼むときの動きは `preferences.ask_mode` で設定します（`draft`＝下書きに入れる（既定）・`send`＝すぐ送る）。

「設定 → AI」のチャット設定は `data/profile.yaml` の `chat_defaults.<AI ID>` に保存します。`model` と `effort` の空欄は自動選択です。`mode` は PC のチャットの許可で、空欄は `preferences.chat_mode` に従います。以前の Codex の `no-confirm`（確認なし）は `auto` として読みます。Claude Code の「おまかせ（確認が必要な操作は自動で拒否）」は `auto-deny` です。Claude Code の「確認なし（制限なし）」（`allow-all`）は会話ごとに選ぶもので、既定値には保存できません。`max_running` は AI ごとに1〜8件で、未設定時は4件です。`speed` は Claude Code・Codex・Cloud 経由の DayShirube AI の既定値（`default`＝標準、`fast`＝高速）で、未設定時は標準です。`hidden_models` はチャットの候補から外すモデル ID の一覧です。

`agents.codex.models` と `agents.claude.models` には、チャットの候補に補うモデル ID を文字列の一覧で書けます。Claude Code の例は `models: [claude-opus-5-5]` です。画面に表示する名前と、CLI に渡す ID は別です。

チャットの自動引き継ぎは `data/profile.yaml` の `preferences` に保存します。Claude の上限時は `chat_auto_handoff`（`"off"`、`"codex"`、`"antigravity"`）、Codex の上限時は `codex_auto_handoff`（`"off"`、`"claude"`、`"antigravity"`）です。いずれも既定は `"off"` です。以前の `chat_auto_handoff` の `true` は `"codex"`、`false` は `"off"` として読み込みます。

### 自分で足すもの（本体を更新しても消えない）

| パス | 内容 |
|---|---|
| `extensions/<id>/` | 自分の画面・API・見た目（[extensions.md](extensions.md)） |
| `skills/<名前>/` | 自分だけのスキル。`.claude/skills/` にリンクされる。外から取り込んだもの（ワークスペースだけで使う）は `.source.json` に出どころと版 |
| `skills-user/<名前>/` | 外から取り込んだ、どのフォルダの AI からも使うスキル。`~/.claude/skills/` と `~/.agents/skills/` にリンクされる（別の PC では `setup.py --link` が張り直す） |

### 本体側

| パス | 内容 |
|---|---|
| `app/` | Webアプリ本体。`index.html`・`styles.css`・`js/core/`（土台・API・ルーティング・拡張の口）・`js/views/`（今日・今週などの画面）・`js/features/`（チャット・ランチャー・資料などの機能）。分け方は [code-structure.md](code-structure.md) |
| `tools/hooks/` | フックの本体（下の「フック」） |
| `docs/folder-standard.md` | 作業フォルダの標準（入口・用途別の共通フォルダ・命名） |

### ブラウザパックの端末内データ

自動調査は `browser.reports.v1:` とワークスペースのパスをキーに、進行中の調査の識別子とテーマ、観点、AI、時刻、直近10件の結果（結論・各要点と出典・未確認の質問）をブラウザの localStorage に保存します。ワークスペースのバックアップ対象外です。サーバーは実行状態と結果をメモリ内に最大10件保持し、再起動で失われます。履歴の削除時はサーバーにも削除を依頼します。

各要点には比較対象 `subject` と比較項目 `criteria`（`label` と `value` の組を要点ごとに最大5件）を任意で保持します。比較表と報告書は履歴から端末内で組み立てます。これらの項目がない履歴もそのまま読めます。［メモ帳に保存］した場合のみ、独立したMarkdownのメモを作ります。

仕事セットの `activePage` は保存したページの0始まりの位置です。未選択は -1 で、項目がない旧形式でも最後のページから開けます。［ページに質問］の送信内容と回答は自動で履歴に保存しません。質問は1,000文字、抜粋は1ページ6,000文字・合計24,000文字までです。回答の受け取り後はサーバーに結果の破棄を依頼し、［メモに追記］して保存した内容だけを仕事セットに残します。

新しいタブの天候は端末の localStorage の `browser.weather.v1:` とワークスペースのパスをつないだキーに、観測地点の空港コードまたは自動選択を示す `nearby` はその末尾に `:station` を付けたキーに保存します。［実際の天気］だけが `/api/browser-weather` 経由で NOAA Aviation Weather Center の METAR を取得します。自動選択時だけ端末の位置情報を許可後に取得し、国内49空港のうち150km以内で最も近い地点を選びます。新しいタブの表示中は約1時間ごとに再確認します。端末の座標は保存せず、空港コードだけを送ります。観測の気温を `tempC`（摂氏）、気温と露点温度から飽和水蒸気圧の比で求めた相対湿度を `humidity`（整数%）で返します。数値が得られない項目は省きます。天候だけが不明な場合は `weather` が null になり、背景だけ自動表示に戻ります。サーバーの観測キャッシュはメモリ内だけで、最大64地点、成功時は最長15分、失敗時は5分です。

観測に空港の座標が含まれる場合は、[米国海軍天文台の近似式](https://aa.usno.navy.mil/faq/sun_approx) と標準の地平線高度（−0.833°）で日の出・日の入りを端末内で計算します。`solar` は計算開始時の昼夜と前後36時間の出入りを UTC 秒で保持し、画面では端末の日付と時刻で表示します。日の出・日の入りの計算に端末の座標は使いません。月の満ち欠けは日時から太陽と月の黄経差を近似して描きます。どちらの計算にも追加の通信や永続保存はありません。

週間予報を開くと、PC 限定の同じ経路に `forecast=week` を付け、観測データに含まれる空港の緯度・経度を小数第3位に丸めて MET Norway の [Locationforecast](https://api.met.no/weatherapi/locationforecast/2.0/documentation) に問い合わせます。国内49空港では[気象庁の天気予報](https://www.jma.go.jp/bosai/forecast/)も予報区域で照会し、`precipitation` に開始UTC秒、対象時間数（6または24）、降水確率（%）を格納します。欠測値は除き、取得失敗時は空配列にします。予報はメモリ上で最大64地点、3時間保持します。日付を押すと取得済みの `samples` の時刻別の値を展開します。端末の日付で7日分を集計し、降水を優先した天気と各日の予報値の最低・最高を表示します。予報データは MET Norway（[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)）提供です。

ブラウザの localStorage にワークスペースごとに保存します。キーの先頭は `browser.tasks.v1:` とワークスペースのパスです。仕事セットにはタスク名、ページの題名とURL、本文表示の位置、資料の参照先、メモ、保存時刻が入ります。末尾 `:session` にはタブの復元用に最大50件のURL・題名・本文表示の位置とモードを保持します。ログイン画面や認証用と判別できるURLは復元から除きます。復元をオフにするとこの一覧を消します。閉じたタブはメモリ内に最大15件です。`:folders` はブックマークのフォルダ名とURL、`:pins` は固定URL、`:bar`・`:off`・`:session:off` は表示と復元の設定です。いずれもワークスペースのバックアップには含みません。

## フック

Claude Code のフック（自動の仕掛け）です。`tools/hooks/` ＋ ワークスペースの `.claude/settings.json` にあります。止めるときは、settings.json の該当する行を消します。

| いつ | 何をする |
|---|---|
| `data/` を編集した後 | `tasks.py check` で検査 |
| 本人専用のファイルに触ろうとしたとき | `*.private.yaml`（自分用ランチャー・秘密の保管庫）を読むコマンド・検索、値を返す `/api/secrets` を呼ぶコマンド、`data/` ごとの `grep -r` を止める |
| 3分以上かかった依頼が終わったとき | OS の通知（Windows・WSL・macOS・Linux デスクトップ） |
| セッション開始時 | 今日の時間割・期限・待ちを読み込ませる。外へのバックアップの時期が来ていれば裏で写す |
| 作業フォルダ（`folders.yaml` に登録）で会話を始めたとき | そのフォルダのタスク・今日の枠・作業ログの案内を渡す（`folder_brief.py`。`~/.claude/settings.json` に `/setup` が登録） |

## 大枠（カテゴリ）

- 大枠（プロジェクト）は `data/projects/<id>.yaml` に1つずつ置きます。
- ID の接頭辞（例: `DEV`）・名前・作業フォルダ・報告先（`report_to`）・関わる人（`members`）を持ちます。
- 仕事ではない大枠（プライベート・趣味など）には `area: personal` を付けます。「今日 → 自分時間」の「自分のタスク」と「次のイベント」に出ます（省略すると仕事の大枠）。
- PC の「設定 → プロジェクト」で、名前だけで追加できます。ID と接頭辞を自動で決め、既存の進行中の大枠で使用が少ない色を8色から選びます。「〇〇という大枠を追加して」とチャットでも頼めます。
- 名前と色を変更しても大枠の ID・タスク番号・タスクはそのままです。作業フォルダは `data/folders.yaml` の `project` で大枠と結びます。

## メンバー情報

目的: 「誰に報告するか」「誰を催促するか」を、朝の計画と棚卸で自動で提案するためです。

- `people.yaml` の冒頭に、自分（`me`: 名前・所属・役割）と拠点・組織（`orgs`）を書きます。
- 追加・更新は「田中さんは△△担当の先輩」のように伝えます。
- メンバー画面の「最後の接点」は、過去の会議・予定（題・`report_to`・`attendees` に名前があるもの）、その人への催促、話した記録（`contacts.yaml`）、`last_contact` から出します。タスクの作業の記録は数えません。「次に会う」は 30 日先までの会議で、`report_to`・`attendees`（固定会議に書く）・題に名前があるものです。最後の接点から `profile.yaml` の `people_fade_days`（既定 365 日）たった人は薄く見せます。

| 項目 | 意味 |
|---|---|
| `org` / `team` / `role` | 拠点 / 所属 / 役割 |
| `relation` | 自分との関係（先輩・同期・報告先など） |
| `circles` | 関わり（`work` 仕事 / `side` 副業 / `private` 私的。複数可）。メンバー画面の絞り込みに使う |
| `last_contact` | 記録に残らない接点（電話・会食など）の日付。メンバー画面の「最後」に使う |
| `handles` | 担当していること |
| `report_for` | この人に報告・相談すること |
| `notes` | 補足。不明点は **要確認** と書く |

## タスクが持つ情報

| 項目 | 意味 |
|---|---|
| `status` | todo（未着手）/ doing（進行中）/ waiting（待ち）/ done（完了）/ dropped（中止） |
| `due` / `due_time` | 期限日 / 時刻（任意） |
| `due_type` | `target` で、期限は自分で決めた**目安**（省略は相手と約束した期限）。目安は過ぎても「期限超過」に数えず、通知もしない（「目安を過ぎた」と出る）。「期限超過の振り分け」 |
| `kind` | deadline（納期あり）/ long-term（長期）/ routine（定常） |
| `requirements` | 要求・条件・完了条件 |
| `people` | 一緒に作業する人 |
| `links` | Confluence・ローカルファイル・OneNote・Teams のリンク |
| `next_action` | 次にやる具体的な一手（15〜60分で着手できるもの） |
| `waiting_for` | 待ちのとき、誰の何を待っているか |
| `deliver_to` | 提出・共有する相手（`people.yaml` の name のリスト）。メンバー画面の「渡す」に出る |
| `last_touched` | 最後に手を動かした日。5営業日空くと「放置気味」と出る |
| `log` | 進捗の記録。スマホからの追加・更新・期限超過の振り分けの記録には `req`（依頼 ID と内容の指紋）が付き、同じ依頼が再送されても二重に書かない（振り分けは記録のないタスクだけ続きを行う。`tools/request_ids.py`）。消さない |
| `waiting_since` / `last_nudged` | 待ち始めた日 / 最後に催促した日（待ち日数・催促候補に使う。画面が自動で書く） |
| `estimate_h` / `estimate_orig_h` | 残りの見積 / 当初見積（見積と実績の比較用）。実績の中央値を候補として選んだ場合も、通常の見積として保存する |
| `inbox` | `true` なら未整理（画面のクイック追加のまま）。次の一手を決めると消える |
| `resume_note` | 再開メモ。前回どこまでやったか・次に何を考えるか（長期タスク用。触った日の棚卸で更新） |
| `milestones` | 途中の区切り `{date, title, done}`（長期タスク用） |
| `parent` | 親タスクの ID（下の「親子タスク」） |
| `start` / `assignee` / `category` / `milestone` | プロジェクト管理パック（`pm`）の項目。開始日・担当（1人）・カテゴリ・マイルストーンの名前。大枠ごとのマイルストーン・カテゴリと課題の型は `data/pm.yaml`。コメントは log に `[コメント] 名前: 本文`。Wiki は大枠の作業フォルダの `docs/wiki/*.md`（無ければワークスペースの `wiki/<大枠>/`） |
| `depends_on` | プロジェクト管理パック（`pm`）で先に完了が必要な課題 ID のリスト。別の大枠の課題も指定できる。未登録の課題は空として扱う。自己参照・循環は登録時に拒否する |

### 親子タスク

大きいタスクは、親を1つ作り、子に `parent: <親のID>` を書いて分けます（例: 親 DEV-8「画面のテスト」、子 DEV-11〜15）。

| 場所 | 表示 |
|---|---|
| 今日のフォーカスなどの一覧 | 親と子が両方あるときは、子を親の下にまとめる。親カードに「子 n/m 完了」の進捗バー |
| 子だけが出るとき・ボード | カードの上に親へのリンク（押すと親を開く） |
| タスクの詳細 | 親には子タスクの一覧と進捗、子には親へのリンク |
| タイムライン・summary・TASKS.md | 「DEV-8 › DEV-13」「（親: …）」「（子 n/m 完了）」 |

- 子が全部済んだら、親を完了にします。
- 親の「放置気味」は、子を触った日も含めて判定します。

### 長期・バックグラウンド

理由: 期限が遠く優先度も高くない長期タスクが「今日のフォーカス」の上に並ぶと、毎日目に入って邪魔になるためです。かといって完全に隠すと、内容を忘れて再開がつらくなります。

| 条件 | 表示 |
|---|---|
| `kind: long-term`、優先度が high でない、期限が10営業日より先、次のマイルストーンが5営業日より先 | 今日の画面の右下「長期・バックグラウンド」に1行で（残り営業日・次のマイルストーン・最後に触ってから何日） |
| 期限が10営業日以内 / マイルストーンが5営業日以内 / 今日の時間割に入れた | 自動で「今日のフォーカス」に上がる |

- 時間割には週1回30分を入れます（`/review` で、その週に触っていなければ）。
- 1行を押すと詳細が開き、先頭に再開メモとマイルストーンが出ます。各フォルダの `TASKS.md` にも再開メモが載ります。

## チケット管理

外部のチケットの起票文・番号・進捗コメント・完了を手元のタスクと紐づけます。文面を用意し、起票や投稿は本人が普段使う場所で行います。

```mermaid
flowchart LR
    A["&nbsp;Claude に頼む&nbsp;"] --> B["&nbsp;下書き&nbsp;"]
    B --> C["&nbsp;コピーして起票&nbsp;"]
    C --> D["&nbsp;番号を登録&nbsp;"]
    D --> E["&nbsp;進捗コメント&nbsp;"]
    E --> F["&nbsp;完了を記録&nbsp;"]
```

1. Claude に「DEV-4 をチケットにしたい」と頼むと、下書き（要約・背景/内容/成果物）を作ります。
2. 画面でコピーして、普段使う場所でチケットを作ります。
3. 「PROJ-123 で作った」と伝えて、番号を登録します。
4. 進捗コメントを下書きし、投稿したら「投稿した」にします。
5. 完了コメントを用意し、起票先でチケットを閉じてから完了を記録します。

| 項目 | 内容 |
|---|---|
| データ | `data/jira.yaml`。タスク1つ = チケット1つ（`task` にタスクID）。1タスクで複数チケットが要るときは子タスクに分ける |
| 状態 | `draft`（下書き・未発行）→ `open`（番号登録済み）→ `resolved`（完了済み） |
| 説明欄 | 背景・内容・成果物の3つ。見出しは `settings.headings` で変更できます。書式は `settings.description_format` で `markdown`（新規の既定）または `jira_wiki` を指定します。チケットや起票先を設定済みの旧データは、書式を指定するまで Jira の Wiki 記法を使います。 |
| 対象の大枠 | `jira.yaml` の `settings.projects`。ボードの「チケット」の「チケット未作成のタスク」に出ます。 |
| 番号とリンク | `42` や `PROJ-123` などを登録できます。`settings.browse_url` に番号より前の URL を設定すると番号から起票先を開けます。GitHub Issues の例は `https://github.com/owner/repo/issues/` です。 |
| 記録 | 下書き作成・番号登録・コメント投稿・完了はタスクのログに `[チケット] …` と残ります。 |
| 要対応 | 未発行の下書き・未投稿のコメント・タスクは完了しているのに開いたままのチケット。ボードの「チケット」や「今日」、`summary` に出ます。 |

- AI に頼むときは `/ticket` を使います。「DEV-4 のチケットの下書きを作って」「PROJ-123 で発行した」と伝えても操作できます。

## 定常タスク（繰り返し）

目的: 毎月・毎週のタスクを、その都度登録し忘れないようにするためです。

| 項目 | 内容 |
|---|---|
| データ | `data/recurring.yaml`。1行 = 1つの繰り返し（大枠・タスク名・`monthly`＋`day` か `weekly`＋`weekday`・何営業日前に作るか `lead_days`・見積・次の一手・リンク） |
| 動き | 期限の `lead_days` 営業日前になると、その回のタスクを自動で追加（`kind: routine`。log に `[定常] …`）。作った回は `last_generated` に残り、二重には作らない |
| タイミング | 編集モードのサーバーが1日1回。手動は `python3 tools/tasks.py recur` |
| 例 | 「毎月25日に月次レポート確認（7営業日前に作成）」 |

- 追加・変更は、Claude に「毎週金曜に〇〇」「毎月10日に〇〇」のように伝えます。
- 隔週は未対応です。

## ICS購読

購読名・URL・前回取得した予定表は、端末内の `.bridge/ics-subscriptions.json` に保存します。URLに認証用の文字列を含むことがあるため、画面用データやワークスペースの通常のバックアップ対象には入れません。画面には購読名と、表示期間に必要な予定の件名・時刻を返します。

HTTPSまたはHTTPSに変換したwebcalの予定表を取得します。最後の取得試行から15分経過したら、表示中または次に開いたときに更新します。更新が失敗したときは前回の予定を表示します。解除すると、このPCに保存した購読と予定を削除します。

## 週の時間割

「今週」で作業枠を追加・移動すると、対象の日誌（`data/daily/YYYY-MM-DD.md`）の「時間割」と「変更履歴」に記録します。タスクの期限はそのままです。日をまたぐ移動は両日分をまとめて反映し、直後の［元に戻す］で両日分を取り消せます。

## 計画の自動下書き

目的: 棚卸をしなかった夜や、AI を使わない日でも、翌朝に計画がある状態にするためです。

「1分の棚卸」は、今日の日誌の `## 棚卸` に「できた」「持ち越し」と任意のひとことを記録します。「できた」にした未完了タスクは完了になり、タスクのログに「1分の棚卸」が付きます。未完了の持ち越しは状態を保ち、翌営業日の計画が空なら優先して下書きに入れます。保存直後に［元に戻す］を押すと、棚卸と、その操作での状態変更・新規下書きをまとめて取り消せます。

| 項目 | 内容 |
|---|---|
| 動き | 決まったルールで `data/daily/<日付>.md` に時間割を下書きする。AI は使わず、外には何も送らない |
| いつ | serve が1分ごとに確かめる。夜: 勤務日の、棚卸の通知の時刻から `plan_draft_after_review_min` 分後（既定120分。遅くても23:50）に、翌営業日の計画が無ければ。朝: 勤務日の、勤務開始の60分前から、今日の計画が無ければ（今の時刻より後の枠だけ）。どちらも1日1回 |
| 手動 | `python3 tools/tasks.py plan draft [日付] [--dry]`（既定は翌営業日。`--dry` は書かずに中身を出す） |
| 組み方 | 共通ルールの「時間割の組み方」の順: 前日の計画の 🎯 で終わっていないタスク（持ち越し）→ 期限超過（約束の期限。持ち越しのほかは2件まで）→ 期限が近く優先度が高い → 進行中 → その他 → 長期（その週に触っていなければ30分）。待ち・完了・未整理（`inbox`）・子のある親は入れない |
| 置く場所 | 勤務時間の空き（固定会議と前後の `buffer_minutes`・昼休み・自分時間の予定を除く）と `plan_windows` の時間帯。`area: personal` の大枠のタスクは `plan_windows` にだけ置く。埋めるのは空きの `fill_ratio`（既定75%）まで |
| 枠の長さ | 見積（`estimate_h`）の分（最大120分）。見積が無ければ仮に60分にして、⚠ 注意に書く。`min_block_minutes` 未満の勤務時間の空きは「💬 細切れ作業」 |
| 印 | 冒頭を `> 計画: 自動下書き・仮（MM/DD HH:MM にルールで作成。棚卸か朝の確認で確定する） / 朝の確認: 未` にする。画面では「仮」と出る。画面で確定すると `自動下書きを画面で確定（M/D HH:MM に作成・M/D HH:MM に確定）`（作った時を残す。計画の健康状態が「前夜」を数える） |
| 上書きしないもの | 確定した計画・AI が作った仮の計画・画面で直した下書き（変更履歴に「画面で」がある）。手を付けていない下書きは作り直す（`## メモ` は残す） |

| 設定（`profile.yaml` の `preferences`） | 既定 | 意味 |
|---|---|---|
| `plan_draft` | `true` | 自動下書きを作るか |
| `plan_draft_after_review_min` | `120` | 棚卸の通知の何分後に、翌営業日を下書きするか |
| `plan_windows` | なし | 勤務時間のほかにタスクを置く時間帯（例 `["20:00-23:00"]`） |
| `plan_draft_in_work_hours` | `true` | `false` で、勤務時間にはタスクを置かない（勤務時間が別の仕事のとき） |

- 自動で作った日は `.bridge/plan_draft_state.json` に残し、同じ日を二度は作りません（消した下書きも作り直しません）。
- 2台で serve を動かすときは、片方の `data/local.yaml` の `skip:` に `plan_draft` を足します。
- 組み方は `tools/plan_draft.py`、いつ作るかと書き込みは `tools/parts/31_plan_draft.py`。

## 計画の健康状態

目的: 計画の流れ（前夜に計画 → 翌朝に確認 → 計画どおりに進める）が回っているかを、数字で見るためです。ふりかえりの画面の一番上と `tasks.py health [日数]` に出ます（直近14営業日。今日は除く）。

| 数字 | 数え方 | 目標の目安 |
|---|---|---|
| 計画がある日 | 時間割がある営業日 ÷ 営業日 | 毎日（下書きを含む） |
| 前夜に作った | 計画のうち、冒頭（`> 計画: …`）の日付がその日より前のもの（`12/09 の棚卸で作成`・前夜の自動下書き）。`当日`・`朝に作成` は当日。日付の無い冒頭は「分からない」 | 70%以上 |
| 期限超過 | 今、約束の期限を過ぎたタスク ÷ 期限のある終わっていないタスク（目安は除く） | 20%未満 |
| 計画どおり | 時間割の 🎯 に置いたタスクのうち、その日に log の記録（子のタスクを含む）があったもの | まず測る |

- 数え方は `tools/plan_health.py`、読み込みは `tools/parts/33_plan_health.py`。画面のデータは `retro.health`。

## 期限超過の振り分け

目的: 期限を過ぎたタスクが溜まって、計画の上位と「期限超過」の数が意味を失うのを防ぐためです。

- 期限は2種類。**約束**（省略。相手が待っている）と**目安**（`due_type: target`。自分で決めた）。「期限超過」（数・赤い印・通知・時間割の優先順の先頭）は約束だけ。目安を過ぎたものは「目安を過ぎた」として別に出る（summary も別の欄）。
- 今日の画面の帯（または「期限超過」の数）から、期限を過ぎたタスクごとに新しい日付の案を出し、まとめて反映・まとめて元に戻せる。AI は使わない。
- 案のルール（上から最初に当てはまるもの。`tools/overdue.py`）:

| 条件 | 案 |
|---|---|
| 待ち | 催促を記録して、期限を3営業日後に |
| 進行中で、3営業日以内に触った | 今日 |
| 期限を2回以上延ばした（log の `期限 A → B` で B が後） | 期限なし（分けるか中止を考える）。画面に「N回延ばしています」 |
| 7営業日以上触っていない | 期限なし |
| 渡す相手（`deliver_to`）がいる | 今日 |
| 優先度 high | 翌営業日（2件まで。残りは次へ） |
| それ以外 | 今週の金曜（金曜なら翌週） |

- 選べるもの: 今日・明日・今週（金）・来週（月）・日付を選ぶ・期限なし・完了・中止・そのまま、待ちなら「催促して3営業日延ばす」。行ごとに「目安」にもできる。
- 朝の確認（/morning）でも `tasks.py overdue` の案を表で見せて、確認してから反映する。朝の通知には「期限超過 N件」の1行が付く。スマホは今日のフォーカスの見出しの「期限超過 N件 · 振り分ける」から、同じ一覧で振り分ける（外からつないだ端末でも使える。中身は `tools/overdue.py` の validate で確かめる）。
- 書き方は画面の編集と同じ（log に `[画面] 期限 A → B`・`期限を目安に`）。`GET /api/overdue`（案）と `POST /api/task` の `action: triage`（`items: [{id, action, due, target}]`。まとめて1つの元に戻す）。`tools/parts/32_overdue.py`。

## 予定のスクショ取り込み

目的: 会社のカレンダーにつなげない人も、その日の会議を計画に入れられるようにするためです（会社の許可は要らない）。

- Outlook・Teams などのカレンダーの画面をチャットに貼ると、AI が日付・時刻・件名を読み、`profile.yaml` の `schedule_exceptions` に足す（スキル `/schedule-import`）。「今日」のタイムラインの［スクショから予定］は、そのチャットを開くだけ。
- 書き込みは `tasks.py event import <JSON> [--dry]`（`[{date, time: "HH:MM-HH:MM", title, project?}]`。`tools/schedule_import.py`・`tools/parts/34_events.py`）。同じ日・時刻・似た件名の登録済みの予定と固定会議は除き、足した行には `source: screenshot` を付ける。コメントと並びはそのまま（行を足すだけ）。
- 時間割の作業ブロックと重なる予定は「⚠ 時間割と重なる」と出し、AI が /morning と同じ考えで組み直す。

## 作業フォルダとの行き来

- 作業フォルダは `data/folders.yaml` に登録します。フォルダの型は [folder-standard.md](folder-standard.md) を見ます。
- **フォルダ → タスク**: `scan` が更新ファイルを見つけ、`/review` で対応するタスクの進捗に反映します。
- **タスク → フォルダ**: `sync` が各フォルダ直下に `TASKS.md`（そのフォルダの大枠のタスク・期限・次の一手）を書きます。
  - 自動生成なので、手で編集しません。
  - そのフォルダで Claude Code を起動しても、状況が分かります。
- タスクの正はワークスペース側です。フォルダ側の `TODO.md` は、取り込んだらワークスペース側へ寄せ、二重管理にしません。
- 作業フォルダが Git 管理下なら、`TASKS.md` を `.gitignore` に入れるかを決めます。
