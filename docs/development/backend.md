[← 本体のコードの分け方](../code-structure.md)

## サーバー・CLI（tools/）

| ファイル | 役割 |
|---|---|
| `tasks.py` | 入口: ワークスペースの決定・定数・CLI（`main`）。`parts/` を番号の順に同じ名前空間へ読み込む |
| `parts/NN_*.py` | `tasks.py` の中身を機能ごとに分けたもの（下の表）。どのファイルの関数・定数も、ほかのファイルからそのまま使える |
| `pack_lint.py` | `pack check` の止めない助言（CSS・`<style>` で文字の大きさを px のまま書いた所。`fs-fixed` の行は除く） |
| `pack_community.py` | パックの相談、共有フォルダ、対応版の確認、設定の取り込みと復元。画面は `app/js/features/pack-community.js`、設定の選択と見本は `pack-ideas.js`。 |
| `pack_remix.py` | 改造版（枠の中のパックの独立した写し）の作成、元の更新の取り込み、公開してよいかの確認。更新の確認・復帰は、コード派生と受け取ったパックも `merge_any`・`undo_any` から振り分ける。画面は `app/js/features/pack-remix.js`。 |
| `pack_code_fork.py` | 自分用コード派生の作成、取り込む版の照合・点検・入れ替え、前の版への切り替え。マイパックの操作は `app/js/features/pack-code-fork.js`。 |
| `pack_code_merge.py` | 3者マージ、競合した3つの版の表示、選んだ解消案の検証。版の選択とAIからの提案の確認は `app/js/features/pack-code-resolve.js`。 |
| `pack_catalog.py` | カタログから着せ替えの元と派生を取得・照合し、点検した一式を配置する。`app/js/features/pack-catalog.js` が追加・更新・配布候補の確認を扱う。 |
| `pack_fetch.py` | GitHub から、選んだパックのフォルダだけを Git なしで取る。`packs.Fetched` が使い、中身のハッシュの照合は呼ぶ側が行う。 |
| `pack_customize.py` | 公式パックの `customize` の点検と、値の派生の読み込み・保存。編集画面は `app/js/features/pack-customize.js`。 |
| `codeview.py` | 資料の画面のコード: Git の変更（最後のコミットから）・履歴・コミットごとの差分（読むだけ） |
| `pr_check.py` | 人にレビューを頼む前の確認（`tasks.py pr-check`）、AI の `gh pr create` を止める判定（Git も通信も使わず、残した結果と `.git/HEAD` だけを読む）、コード画面の「ブランチ全体」 |
| `codenotes.py` | コードの構造（アウトライン）と、AI が書く説明（ファイルの役割・フォルダの責務。`.bridge/code-notes/` に残す） |
| `ai_edits.py` | AI（Claude Code）の会話ごとの変更: 直したファイル・会話の前と今・1回ごとの差分（`~/.claude` を読むだけ） |
| `codex_stats.py` | AI エージェントタブの Codex 側（`~/.codex` の記録の集計） |
| `onboarding.py` | 「はじめに」の手順と、済んだかどうかの判定 |
| `security_watch.py` | 編集サーバーが登録済みの公開部品をOSVに定期照会し、取得結果と次回・再試行の予定を保存する |
| `installed_apps.py` | 画面の「アプリ」: PowerShell または macOS のアプリバンドルから一覧を取得し、前回からの変化を記録する |
| `pc_health.py` | 画面の「PC」の状態と操作。Windows/WSL では PowerShell・powercfg・`.wslconfig` を使う |
| `pc_health_mac.py` | macOS の CPU・メモリ（プレッシャー・圧縮・スワップ）・熱・ディスク・起動してからの日数・プロセス・電源を読み、電源設定やアクティビティモニタを開く |
| `pc_ai.py` | PC の状態の「AI・Bridge が使っている分」。Claude Code・Codex・serve とその子孫のプロセスを ps で集める（macOS・WSL 共通） |
| `pc_watch.py` | PC の状態の「見張る」。数十秒のあいだ CPU を数秒おきに測り、推移と重かったプロセスを返す |
| `pc_apps_mac.py` | 負荷の推移のアプリ別（macOS）。処理ごとに持ち主のアプリを macOS に聞き、メモリ・CPU と内訳をまとめる |
| `pc_monitor_wsl.py` | WSL から測る Windows と WSL の負荷（負荷の推移）。監視中だけ PowerShell を1つ開いておき、30秒ごとに値を聞く |
| `pc_monitor_linux.py` | Linux デスクトップの負荷（負荷の推移）。`/proc` から30秒ごとに測る |
| `pc_disk.py` | PC の「ディスク」。大きいフォルダを `du` の並列で測り、種類と片付け方の目安を付ける（読むだけ。`/api/pc/disk`） |
| `pc_disk_history.py` | ドライブごとに直近30日分の空き容量を保持し、空きが50 GB未満になった時に通知の要否を判定する |
| `pc_disk_windows.py` | WSL から C ドライブの内訳を測る。PowerShell で読むだけの小さなプログラムを動かし、フォルダを `/mnt/c/…` で返す |
| `pc_linux.py` | WSL の Linux の状態。失敗しているサービス・更新待ち・待ち受け中のポート（読むだけ） |
| `pc_tidy.py` | ディスクの片付け。残しておく場所・週1回の測定と通知・消す前の点検（`tasks.py disk`。消さない） |
| `pc_running_mac.py` | PC の状態の「アプリ別」（macOS）。動いているアプリごとのメモリ・CPU と、アプリの終了（NSRunningApplication の terminate） |
| `pc_startup.py` | PC の状態の「ログイン時に起動するもの」。macOS の LaunchAgents・ログイン項目、Windows のスタートアップ（読むだけ） |
| `autostart_mac.py` | Mac の自動起動（launchd の LaunchAgent）の登録・解除・状態。`autostart.sh` が Mac のときに呼ぶ |
| `google_calendar.py` | Google カレンダーの予定を読み取り、時間割の枠を書き出し（`push_day`。Bridge の印の付いた予定だけを作り直す）、書き込みの権限での認証（`authorize`）をし、ノート・資料の紐づけをローカル保存する（`/api/google-calendar`、`app/js/features/google-calendar.js`、`calendar-links.js`） |
| `codex_setup.py` | Codex の公式の単体版を入れる・状態を見る |
| `cli_updates.py` | AI の CLI の版を1日1回比べて知らせ、入れ方に合った方法で更新する（画面は `features/cli-updates.js`。`docs/agents.md`） |
| `notices.py` | 同梱物の台帳 `THIRD_PARTY_NOTICES.md` と実物のずれを点検し、部品の版をそろえる |
| `deps.py` `deps_watch.py` | 使っている部品の版と脆弱性を調べて上げる。`deps_watch.py` は部品の中の部品・draw.io・配布版に同梱する Python などを調べる。対応不要と確かめた告知は `deps_reviewed.json`（`docs/release.md`） |
| `launcher_apps.py` | ランチャー: スタートメニューのアプリを探す |
| `folder_pick.py` | フォルダを足す（資料庫・作業フォルダ）: OS のフォルダを選ぶ画面と、よく使う場所（クラウドの同期フォルダ）の候補（`/api/folders` の `pick`・`places`） |
| `windows_setup.py` `start.sh` | デスクトップから開く（Windows 側のショートカット） |
| `windows_app.py` `windows_desktop/DayShirube.cs` `windows_desktop/StartupCover.cs` | Windows 単体用 ZIP と専用ウィンドウの `DayShirube.exe`。`first_run.py --desktop` でサーバーを裏で起動し、起動確認後に WebView2 で同じ画面を開く |
| `mac_app.py` `mac_desktop/DayShirube.swift` | Mac の `DayShirube.app`。Swift の窓（WKWebView）が同梱の Python で `first_run.py --from-app --window` を動かし、出てきたアドレスを開く。組み立て・署名・DMG は `mac_app.py`（`mac_desktop/DayShirube.entitlements` はマイクの権限） |
| `windows_installer.py` `windows_desktop/DayShirube.nsi` | Windows のユーザー単位のセットアップ、ファイルの入れ替え、アンインストール |
| `update_notice.py` | Windows 版と配布 ZIP で新しい版を、Git の作業コピーで安全のための更新を調べ、Mac 版と同じカードで知らせる（入れ替えはしない。ボタンはリリースのページを開くか、`git pull` をコピーする） |
| `voice_setup.py` | 音声入力（Whisper）のプログラムとモデルの取り寄せと、持ち込んだファイルの取り込み |
| `net_policy.py` | 外部の通信先の一覧（`ROWS`）と、自動の通信を控える設定の読み書き。自動で通信する処理は、始める前に `net_quiet()`（`parts/43_network.py`）を見る |
| `windows_desktop/WindowsUpdate.cs` | Windows の安定版リリース確認と、SHA-256・署名の照合を伴う更新 |
| `extensions.py` | 個人の拡張（一覧・静的ファイル・`api.py` の呼び出し・雛形） |
| `extension_approval.py` | 拡張のコードを、本人が許可した中身のときだけ動かす |
| `screen_caller.py` | 承認・保管庫などの呼び出しが、画面からか別のプログラムからかを見分ける（Mac） |
| `protected_files.py` | AI のチャットに編集させない・確認させる管理用のファイル |
| `extension_check.py` | 更新後の点検（拡張が頼る本体の名前が無くなっていないか） |
| `core_edits.py` | 配布版の本体を直接直したファイルの控え |
| `release.py` | 版・ZIP の作成・更新・巻き戻し |
| `agents.py` | チャットでつなぐ AI（Codex など）のアダプタ |
| `claude_setup.py` | Claude Code の CLI を探し、`claude auth status` で本人のログイン状態を確認する |
| `claude_accounts.py` | 追加した Claude Code 接続（アカウント）の一覧・追加・名前の変更・外す。接続ごとの設定フォルダ（`CLAUDE_CONFIG_DIR`）と起動時の環境 |
| `setup.py` | ワークスペースの作成・リンク・Windows 側の起動まわり |
| `terminal.py` | 右パネルのターミナル: 疑似端末（pty）でログインシェルを動かし、出力をためて画面に渡す（`/api/terminal`）。シェルは serve とは別の常駐プロセス（番人。利用者だけのソケットで serve から取り次ぐ）が持ち、serve が起動し直しても続く。この PC の画面からだけ（serve の `_term_ok`。スマホ・Cloud の入口は通さない） |
| `web_fetch.py` | 右パネルの Web: ページを1つ取り、埋め込めるか（X-Frame-Options・CSP）と本文を返す（`/api/web`）。PC の内側のアドレスへは取りに行かず、内側への転送も断る。この PC の画面からだけ |
| `remote.py` | スマホから外で開くための入口（端末の登録と鍵・スマホの画面と API だけを serve に通す）。serve とは別のプロセス |
| `webpush.py` | スマホへの通知（Web Push）。予約（パックの窓口 `notify.at`）を時刻に送る。中身の無いプッシュと VAPID（P-256 の ES256 を標準の Python で計算）。受け取りは `app/sw.js`、登録・試しは入口の `/api/push/*` |
| `server_text.py` | サーバーが自分で書く短い文（OS とスマホの通知・計画の下書き）の10言語の表。`say(言語, "日本語", n=3)` で引く。新しい通知の文面もここに足す |
| `phone_waiting.py` | 会話の許可待ち・完了・失敗をスマホに知らせる条件と、スマホの「今日」の「あなた待ち」の一覧（`/api/chat-waiting`）。送るのは `webpush.py`、画面は `app/js/mobile/waiting.js` |
| `apppush.py` | スマホアプリ（iOS）への通知。アプリが作った鍵で文面を暗号化し（`chacha20poly1305.py`。RFC 8439 を標準の Python で）、DayShirube Cloud の `/push/send` に PC 用の鍵で送る（Cloud が APNs に渡す。Cloud にも Apple にも文面は読めない）。登録は `webpush.py` と同じ `push_subs.json`（`kind: apns`）。Cloud につないでいない PC からは送らない |
| `cloud_link.py` | PC から DayShirube Cloud の入口に WebSocket でつなぎっぱなしにする（コードでの結びつけ・PC 用の鍵の保管・つなぎ直し）。受け渡しは `relay_link.py` の部品を使う |
| `relay_link.py` | PC から外向きにつなぐ最小限の WebSocket と、届いた依頼を `remote.py` に渡す受け渡し・つなぎ直し（`cloud_link.py`・`slack_link.py` が使う。Azure Relay でつなぐ方法は外した） |
| `bots.py` `slack_link.py` | AI bot（定義・いつ動くか・読むだけの実行・受信箱・案の承認）と、その Slack の出入り口（Socket Mode。`docs/bots.md`） |
| `advisory_review.py` | 部品の告知の影響を AI に確かめさせ、判定を検査して `deps_reviewed.json` に記録する（`docs/routines.md`） |
| `routines.py` | 自動で始める仕事（パックの宣言・日時の判定・結果の記録。`docs/routines.md`） |
| `mac_awake.py` | Mac が本当に起きているか（スリープ中の数秒の復帰では自動の仕事を始めない） |
| `spare_queue.py` | 空いたらやる（余りそうな週の枠で、読むだけの仕事を動かす。`docs/spare.md`） |
| `look_ahead.py` | 調べ物を先に進める（タスクの選び方、AI への依頼文、返事の検査。`docs/spare.md`） |
| `loose_ends.py` | 途中の話を拾う（会話の選び方、AI への依頼文、返事の検査、本人の答えの控え。`docs/loose-ends.md`） |
| `chat_transcripts.py` | 会話の記録（追記だけのファイル）を、前に読んだ所の続きから読む。伏せたあとの内容を最近の8会話ぶんメモリに持つ |
| `chat_requests.py` | AI 間の依頼と結果をローカルの SQLite に保存する |
| `pcsync.py` | PC 間の同期（ワークスペースの Git の取り込み・送り出し・競合の検出・状態）と、PC ごとのパスの読み替え（`local_path`。`data/local.yaml`） |
| `task_sync.py`・`task_sync_file.py`・`task_sync_gate.py` | 選んだ大枠のタスクだけを Cloud の入口で PC 間にそろえる（試作）。1回分の同期・YAML の書き換え・入口とのやり取り。[しくみ](../commands/task-sync.md) |
| `task_sync_desk.py` | 上の同期を「設定 → アカウント」の画面に見せる形にし、ボタンの操作を受ける（`/api/task-sync`） |
| `work_job.py` | 仕事を1件 Cloud に任せるときの PC 側（試作）。読める場所の制限、写しへの反映、元の資料の変化の確認、成果の保存。[しくみ](../commands/work-job.md) |
| `work_job_desk.py` | タスクの画面から任せた仕事。裏での実行・停止、元の資料への反映、元に戻す。[しくみ](../commands/work-job.md) |
| `hooks/` | Claude Code のフック |

`tools/parts/` の分け方:

| ファイル | 中身 |
|---|---|
| `01_load.py` | データの読み込み・営業日・時間の計算 |
| `02_summary.py` `03_check.py` | サマリ（`tasks.py summary`・フック）・整合性チェック |
| `04_payload.py` | 画面のデータ（`data.js`）の出力 |
| `05_folders.py` | 作業フォルダ・資料庫の連携（scan・sync・new-folder・new-project・new-topic） |
| `06_status.py` `08_task_edit.py` | 状態の変更・時間割の編集・タスクの編集（外部チケットはチケット管理パック `packs/engineer/`） |
| `09_load_report.py` `10_retro_weekly.py` | 負荷・会議での報告・ふりかえり・週報 |
| `11_recurring_backup.py` | 定常タスク・Git の自動バックアップ |
| `12_docs.py` `13_launcher.py` `14_memo_minutes.py` | 資料・ランチャー・メモ帳・議事録 |
| `15_claude.py` `16_chat.py` `17_icons.py` | AI エージェントタブ（Codex・はじめに も）・チャット・アイコン |
| `18_serve.py` | 編集モードのサーバー（HTTP の入口） |
| `37_start_projects.py` | 初回設定のプロジェクト・作業先・最初のタスクの一括登録と再開情報（画面は `start.js`・`start-look.js`・`start-projects.js`・`start-ai.js`） |
| `26_pcsync.py` | PC 間の同期を、自動コミット（送り出し）・serve（起動時と数分おきの取り込み）・`tasks.py pcsync` につなぐ。パスの読み替え `local_path` |
| `27_bots.py` | AI bot を serve の裏の実行（30秒ごと）・`/api/bots`・`tasks.py bots`・Slack の DM への返事につなぐ（中身は `tools/bots.py`・`tools/slack_link.py`） |
| `38_spare_queue.py` | 空いたらやるを serve の裏の実行（1分ごと）・`/api/spare`・`tasks.py spare` につなぐ（中身は `tools/spare_queue.py`） |
| `42_routines.py` | 自動で始める仕事を serve の裏の実行（1分ごと）・`/api/routines`・`tasks.py routines` につなぐ（中身は `tools/routines.py`） |
| `43_network.py` | 「設定 → 通信」の `/api/network` と、自動の通信を控えているかを答える `net_quiet()` |
| `48_look_ahead.py` | 調べ物を先に進める仕事を「設定 → 自動」とタスク・作業フォルダにつなぐ（決まりは `tools/look_ahead.py`） |
| `52_loose_ends.py` | 途中の話を拾う仕事を「設定 → 自動」・会話の履歴・`/api/loose-ends`・`tasks.py loose-ends` につなぐ（決まりは `tools/loose_ends.py`） |
| `54_task_sync.py` | 選んだ大枠だけの同期を、serve の裏の処理・新しいタスクの番号・`tasks.py task-sync` につなぐ |
| `55_work_job.py` | `tasks.py work-job` の受け付けと表示、画面の `/api/work-job` |
| `28_chat_requests.py`・`app/js/features/chat-requests.js`・`chat-delegate.js`・`chat-delegate-card.js` | チャットと bot の依頼を登録・起動し、両側に状態と結果を表示する。分担した全件の結果がそろったら、依頼元の会話を再開するか bot でまとめる。AI の返事の ```delegate は依頼カードにし、本人が押したときだけ新しいチャットに頼む |
| `25_habits.py` | 習慣の記録（`profile.yaml` の `habits`。時間割の過ぎた枠から、やった日・時間・連続を出す。`data.js` の `habits`・`tasks.py habits`） |
| `24_search.py` | 横断検索（チャットの会話・メモ・議事録・日々の計画・資料の本文。`/api/search`・`tasks.py search`。本文は更新日時ごとにメモリに覚える） |
| `23_gcal_push.py` | スマホのカレンダーの「メモ …」の予定をメモ帳に取り込む（`gcal_memo_take`。`preferences.gcal_memo`）。時間割を Google カレンダーへ書き出す（`tasks.py gcal`・`/api/google-calendar/push`・serve の裏で1分ごと。`preferences.gcal_push`） |
| `19_plan_notify.py` | 計画の通知（serve の裏で30秒ごと）。`tools/osnotify.py` が Windows・WSL の `wintoast.py`、macOS の `macnotify.py`、Linux の `linuxnotify.py` を選ぶ。Claude Code の完了フックも同じ送り先を使う。Windows のバナーは `DayShirubeNotification.cs` が出し、通知センターにはリンク付きの履歴を保存する |
| `app/js/features/chat-preview.js` | チャットのコードのプレビュー（図・HTML・SVG・Markdown・表） |
| `app/js/features/chat-toc.js` | 見出しの多い長い返事の先頭に、折りたたんだ目次を付ける（PC・スマホ） |
| `app/js/features/chat-doc.js` | チャットの横に資料を並べる（資料のビューアを右の列に置く・会話のフォルダの資料を選ぶ「📄 資料」） |
| `app/js/features/chat-panel.js` | チャットの右パネル（右の列のタブ・新しいタブの「開く」画面・フォルダ・変更）。見た目は `app/chat-panel.css` |
| `app/js/features/chat-terminal.js` | 右パネルのターミナル（xterm.js を初めて開くときに読み込む。タブを切り替えても動き続ける）。サーバーは `tools/terminal.py` |
| `app/js/features/chat-web.js` | 右パネルの Web（行き来の履歴・アドレス欄・埋め込めないサイトは本文だけ・検索はブラウザで）。出典の「右で開く」もここ。サーバーは `tools/web_fetch.py` |
| `app/js/features/chat-web-native.js` | Mac アプリの窓の中でだけ動く。右パネルの Web を、アプリが重ねる本物のページ（2枚目の WKWebView）で出すため、位置・操作・タブの一覧を `dsWeb` でアプリへ送り、`DayShirubeHost.webEvent` を受ける（`tools/mac_desktop/DayShirube.swift`） |
| `app/js/features/chat-side.js` | チャットの左の会話一覧をたたむ・チャットの高さ |
| `app/js/features/chat-scroll.js` | チャットのスクロール位置を保つ（一番下なら下に付いたまま・上で読んでいたら見ている行を保つ。送信で下へ戻る） |
| `app/js/features/screen-refresh.js` | 議事録・スキル・ルール・「スマホから開く」を、開いたときと窓に戻ったときに裏で読み直す。読み直しボタンは置かず、画面を足すときは `SCREEN_REFRESH` に1行足す。外から取り直す・測り直す操作だけ、共通の `DSUI.refresh`（アイコンだけ）を置く。失敗したときのボタンの文言は「再試行」 |
| `app/js/features/last-value.js` | 前回の値をすぐ出す（PC・チャット・AI エージェント。ブラウザに覚えて、裏で取り直す） |
| `app/js/features/voice-key.js` | どこでも `M` で音声入力（チャットは入力欄、ほかは検索欄へ） |
| `app/js/features/search-all.js` | 横断検索（上の検索欄で Enter。結果を中央のドロワーに出し、押すと会話・メモ・資料へ移る。タスクは画面側で探す） |
| `app/js/core/key-hints.js` | `f` で押せるものに文字を出して押す。本体とパックの枠の両方で動く（枠には `tools/packs.py` が差し込む） |
| `app/js/core/key-move.js` | 矢印で動く枠。`key-hints.js` の `collect` で押せるものを集め、いちばん近いものへ移す。本体とパックの枠の両方で動く |
| `app/js/features/key-actions.js`・`command-palette.js` | `Shift`・`Alt` のキーと、`Ctrl/⌘+K` の名前で探す画面 |
| `app/js/features/keys.js` | ショートカットキーの一覧（キーボードの絵） |
| `app/js/features/seg-keys.js` | ← → で画面の上の切り替え（種類別 ／ プロジェクト別 など）を動かす |
| `app/js/features/sidebar-resize.js` | サイドバーの幅をドラッグで変える（ブラウザに覚える） |
| `app/js/features/doc-edit.js` | 資料の本文の編集（資料ビューアの「編集」。保存は `/api/md` の `save`） |
| `app/js/features/md-table.js` | Markdown の表（メモ帳・資料の編集の「書く」）。列幅のドラッグ（区切り行の `-` の数の比）・操作バー・最後のセルの Tab・タブ区切りの貼り付け。読む画面にも幅を当てる（`mdtPreview`）。スマホのメモ（`m.html`）でも読む。見た目は `app/md-table.css` |
| `app/js/features/memo-pages.js` | メモ帳のページの階層（front matter の `parent`）・パンくず・子ページ・リンク元・`[[タイトル]]` のリンクと `[[` の候補。見た目は `app/memo-pages.css`。サーバーは `tools/parts/14_memo_minutes.py`（親の検査・タイトル変更でリンクを直す・`move` で親だけ変える） |
| `app/js/features/memo-host.js` | `memo-refs.js`・`memo-history.js` を PC（`index.html`）とスマホ（`m.html`）の両方で動かす窓口 `MDX`（人・タスク・アイコン・知らせ・今開いているメモの違いを吸収） |
| `app/js/features/memo-refs.js` | メモ帳の `@メンバー`（`@` の候補・印）・本文のタスク ID の状態つきの印・「/」の「タスクにする」・テンプレート（組み込みと `data/memos/templates/`）。見た目は `app/memo-refs.css`。「/」のメニューには `mdbCreate({ items })` で項目を足す |
| `app/js/features/memo-history.js` | メモ帳の版の履歴（一覧・行の差分・この版に戻す）とコメント（ページ・本文の文字への印・返信・解決・「AI にレビュー」）。見た目は `app/memo-history.css`。サーバーは `tools/memo_versions.py`（`memo_action` の save・delete・comment と `GET /api/memo?history=1`・`?v=` から呼ぶ。AI のコメントは `tasks.py memo-comment` → `memo_versions.cli`） |
| `app/js/features/md-blocks.js` | 「/」のメニュー・情報パネル（`> [!NOTE]`）・展開（`> [!EXPAND]-`）・目次（`[TOC]`）。エディタは ProseMirror の飾り（decorations）で見せ、読む画面は `mdbPreview`。見た目は `app/md-blocks.css` |
| （学習ノート） | 学習パックへ移した（`packs/learning/server.py`。`docs/packs.md`） |
| `22_recordings.py` | 会議の録音・録画（`data/recordings/` への保存・一覧・古いものの片付け・WebM に長さを書く） |

- **読み込みの約束**: `tasks.py` が `parts/` を番号の順に `exec` する（1つのファイルを分けたのと同じ。画面の `app/js/` と同じ考え方）。ファイルの直下で、後の番号のファイルの関数を呼ばない（関数の中から呼ぶのはよい）。各ファイルの先頭に `from __future__ import annotations` を書く。
- **新しいまとまり**（例: Codex の集計、はじめに）は、ほかに頼らず単独で動くなら `tools/<名前>.py` のモジュールにして `import` する。`tasks.py` のデータや関数を広く使うなら `parts/` に番号を付けて足す。
