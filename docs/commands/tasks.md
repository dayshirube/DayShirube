[← コマンドとバックアップ](../commands.md)

### タスクと記録

```bash
python3 tools/tasks.py set-status DEV-1 done    # 状態をコマンドで変える（log にも記録）
python3 tools/tasks.py pm set DEV-1 depends_on=OPS-2,DEV-3  # 前提課題を設定。空で解除（プロジェクト管理パック）
python3 tools/tasks.py worklog DEV-1 --log "準備ができた"  # 対応するタスクの作業ログに追記し、今の時間割の枠が同じ大枠の作業ならそこにも付ける（実績）
python3 tools/tasks.py place-log ~/scratch/idea --log "方針を決めた"  # 登録していない場所での作業を、場所ごとのメモ（メモ帳の「📍 idea の作業メモ」）に1行足す。タスクが分からないときの記録先
python3 tools/tasks.py recur                    # 時期が来た定常タスクを追加（普段は自動）
python3 tools/tasks.py health [日数]              # 計画の健康状態（計画がある日・前夜に作った・期限超過・計画どおり。既定は直近14営業日）
python3 tools/tasks.py event import <JSON|-> [--dry]  # 予定のスクショから読んだ単発の予定を schedule_exceptions に追加（docs/data.md「予定のスクショ取り込み」。event list [日付] でその日の会議）
python3 tools/tasks.py overdue                    # 期限を過ぎたタスクと新しい日付の案（docs/data.md「期限超過の振り分け」）
python3 tools/tasks.py overdue apply --all        # 案のまま反映。個別は apply ID=today|tomorrow|friday|monday|nudge|none|done|dropped|keep|YYYY-MM-DD[:target|:promise] …
python3 tools/tasks.py plan draft [日付] [--dry]  # ルールで時間割を下書き（既定は翌営業日。普段は serve が棚卸の無い夜・計画の無い朝に自動で。docs/data.md）
python3 tools/tasks.py plan midday [--done ID …] [--left ID=分 …] [--wait ID=相手 …] [--interrupt 分:種類 …] [--now HH:MM] [--apply]  # 昼に残りの時間割を組み直す（試作。--apply が無ければ案だけ）
python3 tools/tasks.py quick-review [日付]      # 時間割の棚卸候補を見る（省略時は今日）
python3 tools/tasks.py quick-review apply DEV-1=done DEV-2=carry --note "準備まで済んだ"  # 棚卸を保存。--date YYYY-MM-DD で3日前まで指定
python3 tools/tasks.py weekly                   # 今週の週報を作る・自動部分を更新（日付を付けるとその週）
python3 tools/tasks.py weekly words [日付]      # その週に本人が Claude Code・Codex のチャットに書いた言葉の抜粋（読むだけ。/weekly が KPT の場面を拾うのに使う）
python3 tools/tasks.py memo-tasks 2026-11-10_1300 DEV-12   # ふつうのメモをタスクにした印（ID なし＝タスクにしなかった）
python3 tools/tasks.py memo-comment 2026-11-10_1300 "期限は？" --quote "来月から移す"   # メモにコメント（AI のレビュー。--by の既定は AI、--quote なしでページへ、--list で一覧。本文は変えない）
python3 tools/tasks.py recap 要約.txt 2026-11-10 13:00-13:30 定例   # 会議の AI の要約をメモに取り込む（日時・会議名は省略可）
python3 tools/tasks.py minutes 2026-11-10_1300  # 議事録の保存先を確認
python3 tools/tasks.py minutes 2026-11-10_1300 --text '# 定例会
決定事項をここに書く。'                          # 整理した本文をそのまま保存
python3 tools/tasks.py minutes 2026-11-10_1300 drafts/meeting.md  # 下書きが既にある場合は minutes/ の外から渡す
```

作業の経緯は `data/projects/<大枠>.yaml` の対象タスクの `log` で確認できます。DayShirube AI の確認モードでは、`worklog <ID>` だけなら参照先を案内し、`worklog <ID> --log "本文"` で追記するときに承認を求めます。

### 決定の台帳

```bash
python3 tools/tasks.py worklog DEV-1 --log "構成を決めた" --decision "認証は自前で持たない" --why "運用の手間を減らすため"
python3 tools/tasks.py decision replace D-012 D-004   # D-012 が D-004 を置き換えた
python3 tools/tasks.py decision find 認証              # 有効なものを先に。無効なものは置き換え先も出す
python3 tools/tasks.py contact add 田中さん --date 2026-12-20 --kind call --note "予算の相談"   # 人と話した記録（メンバー画面に出る）
python3 tools/tasks.py contact list 田中さん          # その人と話した記録。contact remove <ID> で取り消す
python3 tools/tasks.py contact topic 田中さん "来期の予算を聞く"
python3 tools/tasks.py contact brief 田中さん          # open は未完の話題・約束と採用した記憶、tasks は関連する宿題、verify は要確認
python3 tools/tasks.py contact propose 田中さん memory "年間費用も併記する" "12/12 定例で本人が希望"  # 候補のみ。memory のほか topic / give / wait。末尾に任意で期限 YYYY-MM-DD
python3 tools/tasks.py decision missed 7              # 直近7日の log から、台帳に入れ忘れていそうな決定
```

決定を残すと、同じ大枠の似た決定が3件まで表示されます。記録した AI が、無効になるものを `replace` で置き換えます。この仕組みは AI を呼ばず、言葉の重なりで探します。有効な決定は `folder-tasks` が会話の始めに新しい順で渡します（40件・約2,400文字まで）。

### バックログの手入れ案（backlog）

```bash
python3 tools/tasks.py backlog                             # 長く触っていないタスクの材料と、案の作り方
python3 tools/tasks.py backlog propose --from <JSON>       # 案を保存（タスクは変えない。- なら標準入力）
```

選んで反映するのはボードです（[ボード](../screens/board.md)）。

### 登録せずにやった仕事を実績に積む（achieve）

```bash
python3 tools/tasks.py achieve DEV-1 "一覧を検索できるようにした" --log "名前と日付で絞り込める。試験も追加"
python3 tools/tasks.py achieve dev "古い画像を片付けた" --log "2GB 空いた" --date 2026-12-20   # 過ぎた日の分
```

- 1つ目はタスクの ID（同じ大枠に入る）か大枠の `id`・`prefix`。状態が完了、`unplanned: true` のタスクが1件でき、ボードの「実績」と週報の「完了」に「登録なし」と出ます。親タスクは付けません（親の進み具合の分母を変えないため）。
- 同じ名前のタスクか、前後14日の実績に似た名前があると止まり、その ID を示します。続きなら `worklog <ID>`、別の成果なら `--force` を付けます。
- 取り消すときは `set-status <ID> dropped`、または画面で「中止」にします。
- 自動記録（`preferences.auto_worklog`）がオンなら、AI が仕事の区切りで1会話に原則1枚積みます。途中のもの・質問・調査・小さな直しは積みません（`worklog_guidance`）。

### worklog の結果の見方

`worklog` は、ログ保存、画面用データ、フォルダ同期、Git バックアップの結果を1行ずつ表示します。同期を保留・見送り・失敗した場合は、対象の `TASKS.md` と理由も表示します。ログ保存が済んでいれば、後続の処理が保留や失敗でも終了コードは `0` です。同じログの書き直しは不要です。

### チケット管理

```bash
python3 tools/tasks.py ticket                      # チケットの一覧
python3 tools/tasks.py ticket DEV-4                # 1件のコピー用文面（要約・説明・コメント・完了コメント）
python3 tools/tasks.py ticket new DEV-4            # タスクから下書きを作る
python3 tools/tasks.py ticket key DEV-4 PROJ-123   # 発行した番号を登録
python3 tools/tasks.py ticket resolved DEV-4       # 完了済みにする
```

従来の `tasks.py jira` も同じ操作に使えます。

### 学習ノート

```bash
python3 tools/tasks.py learn                     # 科目の理解度・章・今日の復習（learn path で置き場）
python3 tools/tasks.py learn-review azure/chapters/01_terraform-state.md ok   # 復習の結果（ok / again / new）で次の復習日を決める
python3 tools/tasks.py learn-level azure rbac 2  # 地図の項目の理解度（0〜3）
python3 tools/tasks.py learn-check [章のパス | 科目]   # 章がレッスンの型どおりかの点検（✗ 直す所・△ 気になる所。型がレッスンの章の ✗ は tasks.py check にも出る）
python3 tools/tasks.py learn-note --manual azure "NSG と Azure Firewall の違いは？" "要点…" "作業中"   # 作業中に聞いたことを未整理の学びに（どの会話からでも）
```

`learn-check` は、問い・図・解答に加え、選ぶ問題と書く問題が各1問以上あるかを点検します。選ぶ問題では、正解を1つだけ `[x]` で示します。

学習ノートの置き場が Git 管理されている場合、各操作が書いたファイルをコミットします。`learn-note --status` が `on` のときだけ自動保存できます。個別に保存を頼まれたときだけ `--manual` を使います。`learn-note` の対象は科目の受信箱と当日の学習ログです。

### フォルダと画面

```bash
python3 tools/tasks.py scan 7               # 登録フォルダの直近7日の更新を表示（吸い上げ候補）
python3 tools/tasks.py sync                 # 作業フォルダに TASKS.md を書き出す（sync_tasks: false を除く）
python3 tools/tasks.py html                 # Webアプリ用データを作り直す
python3 tools/tasks.py icons                # ランチャーのアイコンを取得（--force で取り直し）
python3 tools/tasks.py new-project dev DEV "開発" --folder ~/projects/dev   # 大枠と作業フォルダを一度に作る（Git にもするなら --git）
python3 tools/tasks.py new-folder <パス> <大枠id> "<名前>"                  # 作業フォルダだけを作る
python3 tools/tasks.py new-topic dev <話題> "<名前>"                       # 作業フォルダの docs/ の下に話題を作る
python3 tools/tasks.py drawio assets [図のパス]   # draw.io の素材庫（diagram-assets/）にある素材の名前
python3 tools/tasks.py drawio logo search <語>   # ロゴを Simple Icons から探す（初回に約7MB を取り寄せ）
python3 tools/tasks.py drawio logo add <名前…> [--for 図]   # 素材庫の brand/ に足す。ロゴごとの条件を表示し、brand/SOURCES.json に残す
python3 tools/tasks.py drawio build <図.drawio>   # 図の image=asset:<名前> に素材を埋め込み、作り（id・線のつなぎ先）を確かめる（AI が図を書いたあと）
python3 tools/tasks.py drawio check <図>          # 作りを確かめるだけ（ページの枠 pageWidth・pageHeight からはみ出す図形も知らせる）
python3 tools/tasks.py doc shot <資料> [--out パス] [--width 1000] [--scale 2] [--url URL]   # 資料を資料の画面の見た目で PNG にする（AI が仕上げに見直す。編集モードが動いているとき。描けない図・読めない画像は「問題:」で出す。tools/doc_shot.py）
python3 tools/tasks.py doc slides <資料.md> [--out フォルダ]   # スライドの素材を用意する。見出しごとの骨組み（slides.json）と、埋め込みを余白を切った画像に（SVG は元の SVG も・draw.io は2倍・Mermaid・HTML は見た目）。組むのは AI（pptx スキル）。既定の置き場は一時フォルダ。Chrome か Edge を使う（tools/doc_slides.py）
python3 tools/tasks.py doc word <資料.md> [--overwrite] [--url URL]   # 資料の画面の［Word］と同じ .docx を同じフォルダに保存する。同じ名前があると止まる（tools/doc_shot.py。doc shot と同じく編集モードが動いているとき）
python3 tools/tasks.py doc material <資料・フォルダ・タスク番号・URL> … [--find 語 …]   # 文書を作る前に、材料を行番号と場所つきでまとめて読む（Word・Excel・PDF も。tools/number_proof.py）
python3 tools/tasks.py doc check <資料.md>   # 文書の数字を、末尾の <!-- doc --> の refs と照らし合わせる。食い違い・出どころのない数字があれば終了コード 1（tools/doc_proof.py）
python3 tools/tasks.py doc sync <資料.md|ファイル.xlsx> [--dry]   # refs に cell・cells のある数字を、今の Excel の値に直す（書き方は保つ）。Excel を渡すと、同じフォルダでつながる文書を全部。前のファイルは .bridge/doc-backup/（最新50個）。人が決めることが残れば終了コード 1（tools/doc_link.py）
python3 tools/tasks.py sheet make <内容.yaml|-> <保存先.xlsx> [--overwrite]   # 数式入りの Excel を作る。書き方は skills-global/doc-writing/sheets.md。全部の式を計算し（tools/sheet_calc.py）、エラーなら作らない（tools/sheet_make.py）
python3 tools/tasks.py sheet show <ファイル.xlsx> [--sheet <名前>]   # 全部のセルを、番地・値・式で出す（tools/sheet_read.py）
python3 tools/tasks.py sheet set <ファイル.xlsx> 期間=4 見積もり!B5=95000 …   # 値を変えて、つながる式を計算し直す。書式や図はそのまま。前のファイルは .bridge/sheet-backup/（最新30個）。計算できない式がつながるときは変えない
python3 tools/tasks.py sheet check <ファイル.xlsx>   # 式の計算し直し・エラー・式に隠れた数字・出どころを確かめる。直す所があれば終了コード 1（tools/sheet_book.py）
python3 tools/tasks.py doc cites <資料>   # 資料の出典（リンク）を1つずつ開き、開けるか（404 など）・ページの題名を一覧にする。「出典」「参考」の章の URL の無い項目も NG にする。PC の中・内側のネットワークのアドレスは開かない。問題があれば終了コード 1（tools/doc_cites.py）
python3 tools/tasks.py doc difference 9800 10500  # 同じ単位の「比較値 − 基準値」を表示。小数・3桁区切りのカンマに対応。入力が数値でなければ終了コード 2
python3 tools/tasks.py drawio png <図> [--page N] [--out パス] [--scale 2]   # 画像にする（AI が見た目を見直す。Chrome か Edge を画面を出さずに使う。既定の置き場は一時フォルダ。tools/drawio_png.py）
```
