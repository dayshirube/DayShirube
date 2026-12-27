[← コマンドとバックアップ](../commands.md)

### 選んだ大枠だけを PC 間でそろえる（試作）

目的: 同じ人の2台以上の PC で、タスクを DayShirube Cloud を通してそろえるためです。[Git を使う同期](sync.md)と違い、GitHub の準備は要らず、選んだ大枠のタスクだけを送ります。

> [!NOTE]
> 開発中です。`task-sync start` を実行するまで、何も送りません。画面は「設定 → アカウント」の[ほかの PC とそろえるもの](../screens/settings.md#ほかの-pc-とそろえるもの)です。Cloud 側で有効になっていない環境では「まだ使えません」と出ます。

```bash
python3 tools/tasks.py task-sync                     # 状態
python3 tools/tasks.py task-sync preview <大枠>      # 始めると何を送るか（送らない）
python3 tools/tasks.py task-sync start <大枠>        # 1台目: この大枠を預けて同期を始める
python3 tools/tasks.py task-sync list                # 預けてある大枠
python3 tools/tasks.py task-sync join <大枠>         # 2台目: 受け取って同期を始める
python3 tools/tasks.py task-sync now                 # 今すぐそろえる
python3 tools/tasks.py task-sync choose <大枠> <タスク> <項目> mine|theirs <符号>   # 食い違いを選ぶ（状態に出る行をそのまま使う）
python3 tools/tasks.py task-sync leave <大枠>        # この PC だけやめる（ファイルは残る）
python3 tools/tasks.py task-sync end <大枠>          # すべての PC でやめ、預けた内容を消す（ファイルは残る）
```

| 項目 | 動き |
|---|---|
| 送るもの | 選んだ大枠の名前・タスクの項目・進捗の記録。始めるときの古い記録と、PC 内のファイルへのリンクは送らない |
| 送らないもの | 選んでいない大枠、メモ・計画・資料・チャット。パスワードやトークンらしい文字を含むタスクは、送らずに知らせる |
| 別々の項目を変えた | 両方を残す |
| 同じ項目を変えた | どちらも消さず、選ぶまで各 PC の値のままにする。表示したあとにどちらかの値が変わっていたら、選んでも反映せず、新しい値を見せて選び直してもらう |
| 記録（`log`） | 両方の PC の分を足し合わせる |
| 片方で消し、もう片方で直した | 消さずに、どちらにするかを聞く |
| タスクが一度に5件以上消えた | 壊れたファイルかもしれないので、送らずに止める |
| 新しいタスクの番号 | PC ごとに取り置いた番号を使う。重なったら片方の番号を替え、タスクの記録に残す |
| 確かめる間隔 | ファイルを保存したら数秒以内。ほかの PC の変更は、使っている間は1分、離れている間は10分おき |
| つながらない・契約が切れた | PC のファイルはそのまま使える。つながったら続きを送る |
| Git を使う同期との併用 | できない（二重に合わせることになるため） |

### しくみ（開発者向け）

| 部品 | 役割 |
|---|---|
| `tools/task_sync.py` | 1つの大枠の1回分の同期。前回そろった値・今のファイル・預けた値の3つを項目ごとに比べる |
| `tools/task_sync_file.py` | 大枠の YAML を、並びやコメントを変えずに書き換える |
| `tools/task_sync_gate.py` | 入口とのやり取り、共有中の大枠を順に回す処理、待ち時間 |
| `tools/parts/54_task_sync.py` | `serve` の裏の処理と `task-sync` のコマンド |
| `.bridge/task-sync/` | PC ごとの状態（前回そろった値・途中の送信・取り置いた番号）。バックアップと Git の対象外 |

入口には `POST /sync/tasks` に JSON を1つ送る。`do` が操作の名前で、共有したもの（まとまり）は `unit` で指す。`unit` は共有を始めるたびに入口が新しく付ける印で、大枠の名前とは別。やめて始め直すと変わるので、前の共有の続きと取り違えない。

| `do` | ほかの項目 | 答え |
|---|---|---|
| `units` | なし | `units`（`unit` ごとの `kind`・`format`・`id`・`name`・`prefix`・`seq`）。変化の確認はこれ1回だけ |
| `open` | `kind`・`format`・`id`・`prefix`・`name`・`number` | `unit` |
| `pull` | `since`・`after` | `seq`・`tasks`・`more`。`more` なら、`since` は変えずに `after` を `seq` にして続きを聞く |
| `reserve` | なし | `numbers`（この PC に取り置いた番号） |
| `commit` | `device`・`op` | `status`（`ok`・`taken`・`missing`・`deleted`・`edited`）と、確定した変更番号・食い違い |
| `close` | なし | 空。預けた内容を消す |

`op.op` は1回の操作の印で、返事を受け取れずに送り直しても二重に入らない。断るときは 401（接続切れ）・402（契約なし）・404（この入口では使えない）・409（`error` に理由の語: `no_project`・`already_there`・`too_many_projects`・`unknown_kind`・`too_large`・`full`・`bad_request`）。

`kind` は種類、`format` はその種類の形式の版。いまは `tasks` の1だけで、`id` は大枠の id。PC は、自分の版で読めない種類や形式には触れず、`task-sync list` で件数を知らせる。

試験: `tests/test_task_sync.py`（2台の場面と、通信切れ・途中停止を混ぜたでたらめな操作。`FIRST`・`SEEDS` で回数を変える）、`tests/test_task_sync_gate.py`（やり取りとコマンド）。
