---
name: attendance
description: DayShirube の勤怠パックで、出勤・退勤・休憩の打刻、在席の状態（会議中・集中・離席など）、今いる場所（出社・在宅・外出・出張）を記録し、有給の残りと休暇の申請（下書き・申請文・状態）を扱う。「出勤」「今から休憩」「外出する」「有給を取りたい」「申請文を作って」「今月の残業は？」などで使う。
---

ワークスペースで `python3 tools/tasks.py attendance show` を実行すると、今日の打刻・状態・場所、有給の残り、これからの休暇が JSON で返る。画面（サイドバーの「勤怠」）と同じ記録（`data/attendance.json`）を使う。

## 打刻・状態・場所

| 本人の言葉の例 | コマンド |
|---|---|
| 出勤・始業 | `tasks.py attendance in [HH:MM] [--place office\|home\|out\|trip]`（場所を省くと profile の `office_days` から出社か在宅） |
| 退勤・終業 | `tasks.py attendance out [HH:MM]`（開いている休憩も閉じる） |
| 休憩・昼休み／戻った | `tasks.py attendance break [HH:MM]`／`back [HH:MM]` |
| 会議に入る・集中したい・席を外す | `tasks.py attendance status meeting\|focus\|away [--note "ひと言"]`。自動に戻すのは `status auto` |
| 外出・出張・出社・在宅 | `tasks.py attendance place out\|trip\|office\|home [--note "行き先"]` |
| 昨日の打刻を忘れた | `--date YYYY-MM-DD` と時刻を付けて `in`・`out`。まとめて直すときは `apply` の `day`（下の表） |

- 時刻は本人が言ったものを使う。言わなければ今の時刻（省く）。「さっき」「10分前」は本人に時刻を確かめる。
- 手で選んだ状態はその日だけ有効で、出勤・休憩・退勤の打刻で自動に戻る。
- スマホのチャットから「今から外出、15時戻り」と言われたら `place out --note "15時戻り"` で記録する。

## 休暇

1. 種類・日付・理由を聞く。種類は `paid`（有給1日）・`am`／`pm`（半休）・`hourly`（時間休。`--hours`）・`special`（特別休暇）・`comp`（代休）。
2. `tasks.py attendance leave add <種類> <開始日> [終了日] [--hours N] [--reason "…"]` で**下書き**を作る（有給の残りは減らない）。
3. 申請文が要るときは `draft` スキルで、勤怠の設定の宛名（`settings.approver`）と相手との関係に合わせて書く。**送るのは本人**（会社の勤怠システム・メール・Teams）。DayShirube から送らない。
4. 本人が申請したと言ったら `leave set <ID> requested`、承認されたら `approved`、却下は `rejected`、取りやめは `cancelled`。

- 有給の残りは、付与（`tasks.py attendance grant <付与日> <日数>`）から、申請中と承認済みの有給を古い付与から引いた数。付与は2年で失効する。会社の勤怠システムの残日数と違うときは、本人に付与の記録を確かめてもらう（勝手に付与を足さない）。
- 年5日の取得義務（いちばん新しい付与日から1年）に届いていないと `show` の `balance.year.used` で分かる。棚卸や朝の計画で触れるのは、残り3か月を切ったときだけ。

## 月の勤怠

`tasks.py attendance month [YYYY-MM]` で日ごとの出勤・退勤・休憩・実働と、月の出勤日数・実働・残業（1日の勤務時間 `settings.dayHours` を超えた分）が返る。会社の勤怠システムに転記・照合するときに使う。

## 画面と同じ操作（apply）

`tasks.py attendance apply` の標準入力に `{"action": …}` を1件渡す。

| action | 欄 |
|---|---|
| `day` | `date`・`in`・`out`（空で消す）・`breaks: [{start, end}]`・`place`・`note`。その日の打刻を丸ごと置き換える |
| `leave-add` | `kind`・`from`・`to`・`hours`・`reason`・`status`（既定 `draft`） |
| `leave-set` | `id`・`status`・`reason` |
| `leave-delete` | `id`（下書きを消す） |
| `grant-add`／`grant-delete` | `grantDate`・`days`／`id` |
| `settings` | `dayHours`（1〜12）・`approver`（申請文の宛名） |
