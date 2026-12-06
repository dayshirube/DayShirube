---
name: ticket
description: 外部のチケットの起票文・番号・進捗コメント・完了を DayShirube のタスクと紐づける。「チケットの下書きを作って」「PROJ-123 で起票した」「進捗コメントを書いて」などで使う。
---

# チケット管理

手元のタスクから文面を用意し、本人が起票先に貼り付ける。発行された番号を本人から聞いて登録する。データは `data/jira.yaml` に保存する。

## チケットの下書き

1. 紐づけるタスクを決める。該当タスクがなければ `/task` で作る。1タスクに複数のチケットが必要なら、子タスクに分けて紐づける。
2. `python3 tools/tasks.py ticket new <タスクID>` で下書きを作る。
3. `data/jira.yaml` のチケットを編集する。文面の言語は既存チケットや本人の指定に合わせる。
   - `summary` は短く具体的に書く。
   - `background` に背景と前提、`details` にやること、`deliverables` に完了条件と成果物を書く。本文の書式は起票先に合わせる。
   - 情報が足りなければタスク・ログ・作業フォルダの資料を読む。不明な点は1回にまとめて本人に聞く。
4. `python3 tools/tasks.py ticket <タスクID>` で起票文を表示する。ボードの「チケット」とタスク詳細からもコピーできる。

## 番号の登録

- 本人から発行済みの番号を聞いたら、`python3 tools/tasks.py ticket key <タスクID> <番号>` で登録する。
- 対象のタスクが曖昧なら、下書き（`draft`）から候補を出して確認する。番号は `PROJ-123` や `42` のような形式。数字の先頭の `#` は省ける。

## 進捗コメントと完了

- 発行済みチケットのタスクが進んだら、`comments` に文面を下書きする（`{date: YYYY-MM-DD, text: "...", posted: false}`）。本人が投稿したら `posted: true` と `posted_on` を記録する。画面の「投稿した」でも記録できる。
- タスクが完了したら、`resolve_comment` にやったことと成果物へのリンクを書いて本人に見せる。本人が起票先でチケットを閉じたら、`python3 tools/tasks.py ticket resolved <タスクID>` で完了を記録する。

## 設定と反映

- `settings.projects` に対象の大枠の ID を入れると、「チケット未作成のタスク」に出る。
- `settings.browse_url` の末尾に番号を足すと閲覧 URL になる場合は、その番号より前の URL を設定する。
- `settings.description_format` は `markdown` または `jira_wiki`。見出しの文言は `settings.headings` で設定する。
- データを直接編集した場合は `python3 tools/tasks.py check` → `html` → `sync` で反映する。未発行・未投稿・未完了は `summary` の「🎫 チケットの要対応」に出る。
