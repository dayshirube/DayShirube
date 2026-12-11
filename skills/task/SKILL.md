---
name: task
description: タスク・大枠（プロジェクト）・固定会議の追加や更新、一覧表示、親タスクの進捗集計。「〜のタスク追加して」「JIRA-2の期限を変えて」「〇〇のタスク見せて」などで使う。
---

# タスクの追加・更新・参照

## 追加

1. どの大枠に属するか判断する（`data/projects/*.yaml`）。どれにも当たらない・大枠に作業フォルダが無くて資料の置き場が要る、ときは、共通ルールの「置き場が無い仕事」の表で **大枠・作業フォルダ・話題のフォルダを作るか1回だけ提案** し、OK なら `tasks.py new-project` / `new-topic` で作ってからタスクを入れる（タスクの `links` に作ったフォルダを付ける）。
2. `python3 tools/tasks.py next-id <project-id>` で ID を採番。
3. CLAUDE.md のスキーマに沿って追記する。ユーザーが言っていない項目は空 / null でよいが、以下は必ず埋める（分からなければ1回だけまとめて聞く）:
   - `title`、`due`（なければ null と明示）、`next_action`
   - `priority` は期限と内容から推定してよい（推定したと報告する）
4. 30分〜1日で終わらない大きなタスクは、サブタスクへの分割案を出す。分けるときは親子タスクにする（子に `parent: <親のID>`。子のタイトルに親の名前を繰り返さない。CLAUDE.md の「親子タスク」）。
   - 期限が数週間以上先の長期タスク（`kind: long-term`）は、分割の代わりに `milestones`（途中の区切り2〜3個）と `resume_note`（今どこまで・次に何を考えるか）を埋める。優先度が high でなければ、画面の「今日のフォーカス」から外れて「長期・バックグラウンド」欄に出る
5. `last_touched` は今日の日付にする。

## 更新

- 期限変更・状態変更・リンク追加などは該当箇所を書き換え、`log` に「期限 11/20→11/27（先方都合）」のように理由付きで残す。

## メンバー

- 「〇〇さんは△△の人」と言われたら `data/people.yaml` に追加・更新する（team / role / relation / handles / report_for / notes）。
- タスクの `people` や大枠の `members` / `report_to` には `people.yaml` の name をそのまま使う。

## チケット管理

- 「チケットの下書きを作って」「番号は PROJ-123」「起票先で閉じた」などは、チケット管理パックの `/ticket` の手順で `data/jira.yaml` を更新する（タスク1つ = チケット1つ）。

## 固定会議

- 毎日は `every_weekday`、毎週は `weekly_meetings`、隔週は `biweekly_meetings`（anchor=開催日）、それ以外の不定期は `other_recurring` に追加（すべて `data/profile.yaml`）。

## 参照

- 「〇〇のタスク見せて」には、該当大枠の未完了タスクを表で返す（ID / タスク / 状態 / 期限 / 次の一手 / リンク）。
- 親タスクの進捗と残りは `python3 tools/tasks.py children <親ID>` で取得する。直下の集計を示し、残り全件を期限・優先度順に並べる。最新の log が次の一手と食い違うときは、記録を照合して現時点の一手を書く。待ちの理由も添える。
- 全体を見たいと言われたら `python3 tools/tasks.py html` を実行して Webアプリ（`app/index.html`）を案内する。

## 最後に

`python3 tools/tasks.py check` → `python3 tools/tasks.py html` を実行し、反映内容を1〜3行で報告する。
