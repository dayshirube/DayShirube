[← データ構成](../data.md)

## ファイルの一覧

利用統計はワークスペースの外の `~/.dayshirube/usage/usage.db` に保存します。一般の同意状態・送信待ちと、自分の利用日を[区分ごとに分離](../usage-metrics.md)します。開発版はこのファイルを開きません。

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
| `data/profile_icon.png` | 左メニューの下に出る自分の画像（128px の正方形。［設定 → 一般］で選ぶ。無ければ名前の1文字目） |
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
| `data/chat_visuals/<ID>.json` | PC チャットで保存した表示。1件1ファイル、上限1 MiB。版・名前・種類・保存日時と元データ（表は文字列の行列）、任意の操作値や地図の表示位置。履歴保存時は `revision`（表示中の添字）と `versions`（古い順、`parent` は元の添字、初版は null）も含む。表示中の内容は最上位にのみ持つ。ローカル画面の `/api/chat-visuals` で保存・一覧・取得・削除する |
| `data/launcher.yaml` | ランチャーの登録（Web サイトは Chrome、アプリは Windows のスタートメニューの ID で起動。Mac は名前の合う .app）。`sets` でまとめて開くセットを作れる。登録した項目だけが起動できる |
| `data/recurring.yaml` | 定常タスク（繰り返し）のルール（下の「定常タスク」） |
| `data/attendance.json` | 勤怠パック。日ごとの打刻 `days`（`in`・`out`・休憩 `breaks: [{start, end}]`・場所 `place`（office・home・out・trip）と行き先 `placeNote`・メモ `note`）、在席の状態 `presence`（`status`: auto か手で選んだ状態・選んだ日 `date`・ひと言 `note`）、有給の付与 `grants`（付与日・日数。2年で失効）、休暇 `leaves`（種類・期間・時間休の時間・理由・状態 draft／requested／approved／rejected／cancelled）、設定（1日の勤務時間 `dayHours`・申請文の宛名 `approver`）。最初の打刻で作成し、パックを外しても保持する。 |
| `data/english.json` | 英会話パック。設定（レベル・目標時間・興味）、終了した会話の全文と振り返り（使ってみた表現と使えたか・言い直しの種類・その会話で意識したこと）、表現帳と復習予定（会話で使えた回数）、動画と視聴状況を保存する。初回保存時に作成し、パックを外しても保持する。 |
| `data/reading-log.json` | 読書記録パック。週の読書日数の目標と版（`revision`・目標の版 `goalRev`）、本ごとの書誌（書名・著者・ISBN・出版社・出版年）・状態・ページ・次に読む印・最後に変わった版 `rev`・読了日の履歴 `finishes`（再読ごとに足す。日付不明は null）・読書の回・抜き書き。各回に日付・到達ページ・読んだ分数・本人のメモ・次回のしおり、メモと抜き書きに振り返りの段階 `recall`（`step`・次の日 `due`・最後に答えた日 `last`。1→7→30→90日）を保存する。`afterword` は本人の本文・戻りたい場面・更新日。旧版の `finishedOn`・`reviewedOn` は読むときに今の形へ直す。最初の入力時に作成し、パックを外しても保持する。 |
| `data/reading-log-covers.json` | 読書記録パックの表紙の画像（本の ID → data URL）。本探しで取り込んだ表紙か、本人が撮った写真を縮めたもの。 |
| `data/jira.yaml` | 外部チケットとタスクの対応（下の「チケット管理」）。チケット管理パックを入れたときに雛形が入る（`packs/engineer/data/`） |
| `data/ui.yaml` | ワークスペースごとの画面の設定。`language` は `ja`（既定）、`en`、`zh-Hans`、`zh-Hant`、`ko`、`vi`、`es`、`pt-BR`、`de`、`fr`。Mac で新しく作るときは Mac の優先言語に合わせます。表示、チャットの返答、音声認識の既定に使います。`nav_hidden` はサイドバーで隠す画面、`nav_keys` は画面を開くキー（画面 ID → 数字か英小文字1つ。隠した画面・外したパックの分も残す）、`nav_folders` はタブグループの一覧（`name` と、2つ以上の画面 ID を並べた `routes`。空の名前には標準の表示名を使用）。`week_show_weekends` は週表示に土日を含める設定です（既定は `false`）。`nav_style` はサイドバーの表示で、`labels`（既定）か `icons`（アイコンのみ）です。`skin` は着せ替えのパックの id（空なら標準）、`accent` は差し色（`blue`・`indigo`・`violet`・`pink`・`red`・`orange`・`green`・`teal`・`graphite`。空なら着せ替えの色）です。`accent_scope` は差し色を使う場所（未指定・空は差し色のみ、`screen` は背景とカードにも反映。差し色が空なら無効）です。`theme` は明るさ（`light`・`dark`。空なら OS に合わせる。PC の画面だけ）、`text_size` は文字の大きさ（`small`・`standard`（既定）・`large`・`xlarge`。PC・スマホ・パックの枠の中）です |
| `data/pack-community/<キー>/` | 手元の相談。投稿、返信、反応、対応版、確認結果、取り下げを1操作につき1ファイルに保存。ワークスペースのバックアップ対象です。 |
| `.bridge/pack-community/<キー>.json` | この PC の参加者 ID、表示名、共有先、既読・通知設定、直前の設定に戻すための情報。グループの投稿はワークスペース外の共有フォルダに保存します。[詳細](../packs.md#相談と工夫) |
| `data/packs.yaml` | 直接追加した標準パック・機能（`installed_official`）と手元のパック（`enabled`）、持ったまま止めている標準パック（`paused`）。アンインストールした自作のパックは `packs/_uninstalled/` に移る。旧形式の `disabled` も読める。`welcome` は導入ごとの識別子と、本人が「準備済み」にした記録。案内の会話は同じワークスペースの `data/chat_sessions.json` から照合する。[パックの使い方](../packs.md) |
| `packs/<id>/pack.yaml`・`theme.yaml` | 派生した着せ替えは `pack.yaml` の `based_on` に元の情報を、`theme.yaml` に形式の版と変更した値を保存します。適用するときは元の最新の値に重ねます。カタログから受け取ったパックは取得元の URL を `source_catalog` に記録します。派生がカタログのパックを元にしている場合は `based_on.catalog` と元の ID で照合します。切り離すと現在の色と形を `theme.yaml` に保存し、`based_on` を外します。 |
| `packs/<id>/CHANGELOG.md`・`pack.yaml` の `sharing` | 版の履歴は `## 版 — YYYY-MM-DD` と箇条書きで新しい順に書きます（パックの説明の「版の履歴」）。`sharing` は派生の公開範囲で、`open`（改造して公開してよい）か `personal`（自分用の改造まで）。書いていなければ公式は `open`、それ以外は `personal`。置き場の `catalog.json` の各パックにも `history`・`sharing`・`based_on`・`kind` を載せられます。 |
| `packs/<id>/pack.yaml`・`overrides.yaml` | 公式パックの値の派生は `kind: customization` と `based_on` で元を指定し、変更した文言・選択肢・表示と順番だけを保存します。使う派生の ID は `data/packs.yaml` の `enabled` に保存します。 |
| `packs/<id>/.base/`・`.prev/` | 更新を合流させるための控え。`.base/` は受け取ったとき（派生なら元）の中身、`.prev/` は更新前の一式。カタログのパック・改造版・コード派生が持ちます。配布物には入りません。 |
| `data/packs.yaml` の `forks` と `.bridge/code-forks/` | コード派生を作成した記録と、同期されない PC ごとの控え。両方が一致した派生をその PC で有効にできます。 |
| `.bridge/code-tests.json` | DayShirube AI が試験を動かしてよいと答えたフォルダと、断ったフォルダ。PC ごとで、同期しません。 |
| `data/pack-reports/<id>.json` | この端末でパック画面に関連付けた HTML 資料。ルート名ごとに資料の相対パスと切り替えの表示名を指定する（[パックの窓口](../packs.md)）。 |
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
| `data/pack-store/<id>.json` | パックごとの記録。画面から更新前の値を添えて保存すると、先に別の画面が書いた変更を保護できる（[パックの窓口](../packs.md)）。チーム運営の議論ボードはチームごとに画像・出典、静的な図、カード間の接続と自由配置の手描き線を保存する |
| `data/wardrobe/wardrobe.private.json` と `media/*.private.jpg` | ワードローブの服・コーデ・全身写真の向きと、縮小した写真。台帳の版で同時編集を検出する。端末内で保管し、自動 Git 同期からは除外する。 |
| `data/wardrobe/finish/` | ワードローブの「写真で仕上げる」の結果（`*.private.jpg` と一覧の `finish.private.json`。新しい30枚まで）と、作っている間の作業ファイル。もとの写真を外すと消える。自動 Git 同期からは除外する。 |
| `data/local.yaml` | その PC だけの設定（Git に入れない・PC 間の同期で送らない）。`paths: [{from, to}]` で、同期したデータのパスをその PC の場所に読み替える。`skip: [gcal_memo, gcal_push, recurring]` で、その PC では止める自動の処理（[commands.md](../commands.md) の「PC 間の同期」）。`quiet_network: true` で、自動で行う外部との通信を控える（画面の「設定 → 通信」） |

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
| `%LOCALAPPDATA%\DayShirube\WindowsHello` | 明示的に有効にした保管庫ごとに、データ鍵と登録日時を Windows の DPAPI（CurrentUser）で保護します。アプリが Windows Hello で本人確認してから復元します。同じ Windows ユーザーのほかのプロセスに対するハードウェア保護はありません。登録解除で削除し、14日経過後は合言葉が必要です。 |
| `%USERPROFILE%\.cache\dayshirube\supertonic-3\1.3.1` | Windows の高音質読み上げ用のモデル・ライセンス・実行ライブラリ。準備ボタンを押したときだけ取得し、SHA-256 を照合。本文と生成した音声は保存しません。 |

AI・AI ＋ Cloud の契約付与分と単発購入分は Cloud の Azure Table `Subscriptions` に利用者ID単位で保存します。契約期間、残高、利用予約、入金ごとの記録を持ちます。PC は `/me` から現在の残高を読み取ります。

無料枠（試用枠）は、Cloud の Azure Table `AiTrialUsage` に利用者ID単位で記録します。Cloud の設定で1人の枠を 0 にすると無料枠を閉じ、残高の行を作らずに止めます（`/api/ai/usage` は `open: false`）。PCを増やしても残枠と期限は共通です。要求ごとに予約額と状態を保存し、完了時に用途ごとの回数・入出力トークン・推定原価を更新します。

DayShirube Cloud の PC 用の鍵は、秘密の保管庫の `dayshirube-cloud` に入口の URL、PC の識別子、有効期限と一緒に保管します。クラウド入口のテーブルには利用者名・識別子・期限があり、クラウド入口での取り消しはその登録を削除します。

dev の問い合わせ本文と返信は Azure Table `SupportInbox` に保存します。ログイン中の履歴はアカウント単位で、退会時に削除します。ゲストの履歴はブラウザの Cookie または本人が保管した引き継ぎコードで開けます。
