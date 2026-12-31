[← データ構成](../data.md)

### 生成物（手で編集しない・Git 管理外）

個人 API キーでの DayShirube AI の作業は `.bridge/oneshot_usage.jsonl` に `job: agent` として追記します。モデル・トークン数・費用・成否を記録します。途中で止まった場合は取得できた使用量を記録し、単価不明なら `cost` は `null` です。

| パス | 内容 |
|---|---|
| `.bridge/data.js` | Webアプリ用データ。`tasks.py html` で作り直す |
| `.bridge/skill_picks.jsonl` | スキル自動選択の記録（依頼の先頭120字を含む）。30日を過ぎた行は毎日整理する。Mac・Linux では追記と整理の前に既存ファイルも所有者だけが読み書きできる権限（0600）にする。設定できなければその依頼は記録せず、チャットを続ける。Windows 版は保存先のアクセス権に従う。 |
| `.bridge/pc-monitor.sqlite3` | Mac の負荷監視のオン・オフ、直近24時間の CPU・メモリプレッシャー・スワップ使用量と、アプリごとのメモリ・CPU（30秒ごと。アプリ名と中の処理名）、検知時のプロセス名と数値。この PC だけに置く |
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
| `.bridge/advisories.json` | AI が影響を確かめきれなかった部品の告知と日付（7日後にまた調べる。`docs/routines.md`） |
| `.bridge/routines.json` | 自動で始める仕事の直近の結果（この PC だけ。`docs/routines.md`） |
| `.bridge/loose_ends.json` | 途中の話（会話ごとの要点・聞き直す日・もう聞かない会話・読み終えた時点）。会話と同じく、この PC だけ（`docs/loose-ends.md`） |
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
| `data/chat_logs/` | Claude 以外の AI（Codex など）の会話の記録。返事が失敗・停止した理由は、Claude も含めて `notices/<会話>.jsonl` に位置と一緒に残し、会話を開き直したときに元の場所へ戻す（`tools/chat_notices.py`）。ツールが返した画像、本人がチャットに貼った画像、AI の返事に貼られた一時フォルダの画像の控えは `images/` に保存し、会話の再表示に使う。チャット・AI bot に添付したファイル（Word・PDF など）は `files/<日付-ハッシュ>/` に置き、Office は文字だけ取り出した `<名前>.txt` も並べる（`tools/chat_files.py`）。Codex の会話で直したファイルの「会話の前の中身」と1回ごとの前後は `edits/<会話>.json`（カードの「± 差分」） |
| `data/chat_sessions.json` / `data/claude_limits.json` | チャットの会話一覧（初回の命名待ちは `awaiting_title`、自動生成した会話名は `title`、手で保存した会話名は `custom_title`。`choice` は最後の送信で本人が選んだモデル・深さ・速度と、その AI・時刻。ブラウザの控え（`app/js/core/chat-choice.js`）と比べて新しいほうを画面に出す。許可はブラウザだけに残す。AI を切り替えた会話は、最初のセッションの行の `segments` に区間と引き継ぎメモを記録。利用上限で自動で切り替わった区間は `reason: claude_usage_limit` を持つ）／最後に見えた使用量の上限（5時間・7日） |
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
| `extensions/<id>/` | 自分の画面・API・見た目（[extensions.md](../extensions.md)） |
| `skills/<名前>/` | 自分だけのスキル。`.claude/skills/` にリンクされる。外から取り込んだもの（ワークスペースだけで使う）は `.source.json` に出どころと版 |
| `skills-user/<名前>/` | 外から取り込んだ、どのフォルダの AI からも使うスキル。`~/.claude/skills/` と `~/.agents/skills/` にリンクされる（別の PC では `setup.py --link` が張り直す） |

### 本体側

| パス | 内容 |
|---|---|
| `app/` | Webアプリ本体。`index.html`・`styles.css`・`js/core/`（土台・API・ルーティング・拡張の口）・`js/views/`（今日・今週などの画面）・`js/features/`（チャット・ランチャー・資料などの機能）。分け方は [code-structure.md](../code-structure.md) |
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
