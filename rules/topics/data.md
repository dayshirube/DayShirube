# データ構成・バックアップ・同期

[共通ルール](../BRIDGE.md)

## データ構成

| パス | 内容 |
|---|---|
| `data/profile.yaml` | 勤務時間・昼休み・曜日ごとの固定会議・祝日・スケジュールの好み |
| `data/people.yaml` | メンバー情報（所属・役割・自分との関係・担当・報告/相談すること） |
| `data/contacts.yaml` | 人と話した記録（日付・相手・種類・話したこと）。`tasks.py contact` で書く |
| `data/projects/<id>.yaml` | 大枠（プロジェクト）1つ = 1ファイル。配下に `tasks` |
| `data/daily/YYYY-MM-DD.md` | その日の計画（朝）と棚卸（夕方）のログ |
| `data/memos/YYYY-MM-DD_HHMM.md` | 画面の「メモ帳」で本人が書くメモ（Markdown。front matter にタイトル `title`（任意）・書いた時間帯 `context`＝会議・作業の枠と `status`、タスクにしたら `tasks`）。会議メモは `/memo` で議事録に、ふつうのメモは `/memo` でタスクにする。本文の `🔒名前` は秘密の参照（値は `data/secrets.private.yaml`）。本文の `/api/memo-img/<名前>` は貼った画像で、実体は `data/memos/img/<名前>`（読むときはそちらを開く）。表の区切り行の `-` の数は列幅の比なので、表を直すときも数を保つ。`> [!NOTE]`・`> [!WARNING]` などは情報パネル、`> [!EXPAND]- タイトル` は展開、`[TOC]` の行は目次なので、書き換えても形を保つ。front matter の `parent` は親ページの id、`[[タイトル]]` はほかのメモへのリンク（タイトルを変えるときは画面で変えると参照も直る）。`@名前` は `people.yaml` のメンバーへの言及。自分のテンプレートは `data/memos/templates/<名前>.md`（メモの一覧には出ない）。`data/memos/history/` は版の履歴（画面が書く。直さない）、`data/memos/comments/<id>.yaml` はメモへのコメント（AI がコメントを足すときは `tasks.py memo-comment <id> "<コメント>" [--quote "<本文の文字>"]`。レビューを頼まれたら本文は直さずコメントで指摘する。本人が PC の画面で本文にコメントを付けるときは見たまま編集またはプレビューで文字を選ぶ）。スマホからは新しいメモの保存と、コメントの追加・返信・解決だけ通す（`tools/remote.py`） |
| `minutes/`（各作業フォルダ・ワークスペース） | 整理した議事録（`YYYY-MM-DD_会議名.md`）。画面の「議事録」タブに一覧される。AI の会議の要約（Teams の Copilot・Google Meet の Gemini など）・会議メモの原文は `data/memos/`（整理待ち） |
| `data/weekly/YYYY-MM-DD.md` | 週報（締め日の日付。締め日は `profile.yaml` の `week_end`、既定は木曜で金〜木の1週間）。自動部分（数字・完了・待ち・期限）は `tasks.py weekly`、KPT（Keep/Problem/Try）と前回の Try の結果は `/weekly` で本人と書く。KPT は実績の一覧ではなく、本人の行動・判断・進め方を、本人の言葉から振り返る。画面のふりかえりタブに出る |
| `data/recurring.yaml` | 定常タスク（繰り返し）のルール。時期が来た回を `tasks.py recur`（serve は1日1回）がタスクにする |
| `data/jira.yaml` | 外部チケット（タスク1つ = チケット1つ）。起票文・番号・進捗コメント・完了の記録。手順は `/ticket` |
| `data/folders.yaml` | 作業フォルダの登録（パス・紐づく大枠・`role`）。`scan`（吸い上げ）と `sync`（書き戻し）が使う。`sync_tasks: false` のフォルダには TASKS.md を作らない。初回登録だけを理由に入口のファイルを追加しない。`role: 資料`（資料庫）は資料の画面で読むだけで、作業フォルダとして扱わない（TASKS.md を作らない・タスクと結ばない・`project` は無くてよい。`name` で表示名）。「資料の置き場を登録して」と頼まれたらこれで足す |

- 画面・ランチャー・チャットのデータは「3. ③ 窓」、作業フォルダは「4. ④ 外」を見る。
- バックアップ: このフォルダは Git 管理（既定はリモートなし）。`html` と画面の操作のたびに自動コミットされる。データを戻すときは `git log` で探し、対象ファイルだけ `git checkout <commit> -- <path>` で戻す（全体を reset しない）。
- DayShirube の画面のチャットでは、どのタブから始めても、終了時のワークスペースの Git バックアップをサーバーに任せる。AI は通常のバックアップのために承認を求めない。
- 外へのバックアップ: `data/profile.yaml` の `backup.offsite_dir` があれば、ワークスペースと作業フォルダ（Git・リモートなし）を `git bundle` にして PC の外へ写す（`tasks.py offsite`。`every_days` おきにセッション開始のフックが裏で実行。`tools/offsite.py`）。セッション開始時に「未コミットで写っていない」と出たら、そのフォルダの区切りでコミットを勧める。
- PC 間の同期: ワークスペースの Git に非公開のリモートがあれば、2台以上の PC で同じデータを使っている（`tasks.py pcsync` で状態。`tools/pcsync.py`）。取り込みは serve（起動時と数分おき）と会話の開始時、送り出しは自動コミットのたびに裏で行われるので、**手で `git pull`・`git push` をしない**（今すぐ合わせたいときは `tasks.py pcsync now`）。
  - パスは PC ごとに違う。`data/folders.yaml` などのパスは、読むときにその PC のものへ読み替えられる（別の PC のホームはこの PC のホームへ。それ以外は `data/local.yaml` の `paths`。同期されない）。別の PC のパスが書いてあっても直さない。この PC に無いフォルダは、そのままにする。
  - `*.private.yaml`・チャットの履歴・`data/local.yaml` は同期されない（PC ごと）。ワークスペースの `CLAUDE.md` は同期されるので、片方の PC だけのパスや決まりを書かない（書くなら「Mac では」「WSL では」と分ける）。
  - その PC だけの設定は `data/local.yaml`（`paths`＝パスの読み替え、`skip: [gcal_memo, gcal_push, recurring]`＝その PC では止める自動の処理）。片方でしか動かない拡張は `extension.yaml` の `os: mac` など。
  - リモートは本人の非公開のリポジトリだけ。公開のリポジトリや、ほかの人と共有のリポジトリにつながない。
  - セッション開始時に「🔁 PC 間の同期」で競合が出たら、本人に伝える。頼まれたら、`git merge <表示されたリモートのブランチ>` をして、競合したファイルを**両方の PC の変更が残る形**に直し（どちらかを捨てるときは本人に確認）、`tasks.py check` が通ることを見てから `git add -A && git commit` し、`tasks.py pcsync now` で送る。マージの途中は自動コミットと同期が止まるので、途中で放置しない（やめるなら `git merge --abort`）。
  - 取り込みのあとのチェックの失敗（同じ ID のタスクが両方の PC で作られた、など）が出たら、片方の ID を次の番号に振り直す（本人に確認）。
