[← コマンドとバックアップ](../commands.md)

## tasks.py のコマンド

`python3 tools/tasks.py disk` は、「PC → ディスク」の前回の測定（大きい場所・また作れるもの・残しておく場所）を出します。`disk scan` で測り直し、`disk check <パス>…` で消す前の点検（実際に戻る容量・Git の未保存の変更とここにしか無いコミット・鍵やデータベースの名前・試験の記録）、`disk keep <パス> --note <理由>`・`disk unkeep <パス>` で残しておく場所を決めます。どれもファイルを消しません。

`python3 tools/tasks.py chat-activity` は、DayShirube が同じワークスペースで起動した AI の現在と直近の稼働を JSON で返します。`--at 2026-12-02T19:41:05+09:00` を付けると、指定時刻に稼働が記録された会話を照会できます。時差を省くと PC の現地時刻で解釈します。サーバーが止まったなどで更新が途絶えたときは `status: stale` になります。

`python3 tools/tasks.py pr-check [フォルダ]` は、人にレビューや承認を頼む前に、承認の取り直しにつながる抜けを調べます。相手のブランチ（既定はリモートの既定のブランチ。`--base` で変更）を取得し、遅れ・ぶつかり・コミットしていない変更・ぶつかりの印・鍵などのファイルの追加を問題として出します。Git に入れていないファイル、同じファイルの変更、新しい `.tfvars` は助言です。試験は流しません。

- 終了コードは、0＝問題なし、1＝問題あり、2＝確かめられず。本人がこのまま出すと決めたときは `--accept "理由"` を付けます。
- 結果はワークスペースの `.bridge/pr-check.json` に残し、同じコミットで30分有効です。画面の Claude のチャットは、有効な結果が無いか問題が残っていると、`gh pr create`・`gh pr ready` を止めて理由を AI に返します（下書きの PR と読むだけの操作は止めません）。Codex など、ほかの AI には指示だけで伝えます。
- ぶつかりの事前確認は Git 2.38 以降で働きます。

`python3 tools/tasks.py code-tests` は、DayShirube AI が試験を動かしてよいフォルダの一覧です。`code-tests forget <フォルダ>` で答えを消すと、次に動かすときにもう一度聞きます。

`python3 tools/tasks.py attention` は、本人がチャットに使った秒数と、離席後に呼び戻された回数の計測です。AI の選び方を考えるための記録で、選び方は変えません。DayShirube Dev の見本データでは初めからオン、ほかのワークスペースではオフです。

| 操作 | コマンド |
|---|---|
| 始める・止める（始めたら画面を読み込み直す） | `attention on`・`attention off` |
| 全体と AI ごとの集計 | `attention` |
| 直近の送信を1回ずつ見る（ストップウォッチとの照合用） | `attention recent 10` |
| 記録をすべて消す | `attention clear --yes` |

- 会話を前に出し、最後の操作から60秒たつまでを数えます。操作は入力・スクロール・クリックです。AI の画面操作は数えません。
- 2分以上離れたあと、終わった返事や承認のために戻って操作したら割り込み1回です。別の会話や短い離席から移った分は別に数えます。
- 「AI の実行1回」を1行にします。スマホの操作と音声会話は測りません。
- 送信の役割（新しい依頼・続き・答え・直し・取りやめ・中断のあと。いま作ったものへのやわらかい要望も「直し」）、仕事の種類（作る・調べる・考える・事務）、AI の選び方も残します（`tools/turn_work.py`）。返事の選択肢を押したら「続き」とし、ほかは送信のあとに裏で Decisions API が判定します。送るのは送信の先頭800字と直前の返事の末尾300字と、作業が途中で切れたかどうかで、秘密の値は除きます。個人の OpenAI API キーがあり、`skill_pick` がオンのときだけ送ります。AI の選び方は変えません。
- どれかのチャットを使っていた時間帯も残します。1分以内の途切れはつなぎます。AI に手を取られなかった、まとまった時間を調べるためです。
- 前の返事が終わってから次の送信までの時間から、どれかのチャットを使っていた時間を引きます。残りが60秒以上で、前の返事を読んだ記録がある場合、対象のおよそ3回に1回、次の送信から600秒以内にPCのチャットで確認・手直しの時間を聞きます。一度出た質問は、回答するか×で閉じるか、その会話で次の送信をするまで表示します。
- 保存する項目と期限は `docs/data.md` の `.bridge/attention.sqlite3`、判定は `tools/attention.py`、画面側は `app/js/features/chat-attention.js` です。

`python3 tools/tasks.py dev-backlog` は、DayShirube 本体に溜まった未コミットの変更を、最後に直した会話（Claude Code の記録と Codex の編集記録）ごとにまとめて表示します。`--commit` で会話ごとに1つずつコミットします（ファイル単位。push はしない）。稼働中の会話が直したファイルと、10分以内に書き換わったファイルは作業中として残します。会話の記録が無い変更（シェルで書き換えたものなど）は `--include-unknown` を付けたときだけまとめてコミットします。`--only <会話ID>` で会話を絞れます（`tools/dev_backlog.py`）。

### ワードローブ

標準パックを入れたワークスペースで `python3 tools/tasks.py wardrobe list` を実行すると、服の購入記録と保存したコーデを読めます。`wardrobe apply` は標準入力に操作と読み込んだ版を受け取り、該当する記録を更新します。[入力項目](../../packs/wardrobe/skills/wardrobe/SKILL.md)

### 旅のしおり

`python3 tools/tasks.py pack on travel-split` で割り勘だけを追加し、`python3 tools/tasks.py pack on travel-planner` で旅のしおり全体を追加できます。単独で追加した割り勘は `pack off travel-planner` の後も有効です。

標準パックを入れたワークスペースで `python3 tools/tasks.py travel-plan list`（一覧）、`load <旅行ID>`（計画と版）、`rates <通貨コード>`（対円レートの履歴）が使えます。`save` は標準入力で旅の全体 `trip` と読み込み時の版 `expected` を受け取ります。新規は `expected: 0` です。旅先の候補は `ideas`（一覧）・`idea-save`（標準入力の `idea`・`expected` と、写真のファイル `photoFile` と出典）・`idea-delete <ID> <版>` です。[入力項目](../../packs/travel-planner/skills/travel-plan/SKILL.md)

### 確認する

```bash
python3 tools/tasks.py summary              # 今日のサマリ（期限・空き時間・放置気味）
python3 tools/tasks.py summary 2026-11-13   # 指定日のサマリ
python3 tools/tasks.py children PROJ-1     # 直下の子の状態別件数と残り（期限・優先度順、取り下げ除外、JSON）
python3 tools/tasks.py check                # データの書式チェック
python3 tools/tasks.py notify test          # OS のテスト通知を1件送る。Windows・WSL・Linux デスクトップ・Mac アプリ版では DayShirube 名義で届く
python3 tools/tasks.py capacity             # 負荷（期限までの見積合計と空き時間）
python3 tools/tasks.py report               # 次の会議で報告すること（文面）
python3 tools/tasks.py retro                # 今週のふりかえり（時間の使い方・見積と実績・計画と実績・週報の下書き）
python3 tools/tasks.py memos                # 未整理のメモ（--all で全部）
python3 tools/tasks.py next-id <大枠id>      # 次のタスクIDを表示
python3 tools/tasks.py harness              # AI に守らせる約束と、AI ごとの守りの強さ（docs/harness.md）
python3 tools/tasks.py harness build        # 約束（rules/harness.yaml ＋ data/harness.yaml）を settings.json と AGENTS.md・CLAUDE.md の区画へ配る
python3 tools/tasks.py harness check        # 配った先が元とずれていれば一覧（終了コード 1）
python3 tools/tasks.py pack                 # パック（職種ごとの画面とスキルのまとまり）の一覧。pack on|off <id> で入れる・止める、pack pause|resume <id> で標準パック・パックに含まれる機能を持ったまま止める・再開、pack uninstall <id> でマイパックから除く（docs/packs.md）
python3 tools/tasks.py pack check <id>      # 作成したパックの定義とアイコンの設定を点検する（px の文字の大きさ・CHANGELOG.md に今の版が無いことは助言で知らせる）
# --previous は直近の公開版。1.11.1 以前で HASHES.json を同梱していない版は、開発元のローカルタグ v<本体版> と自動照合する。--built は常に HASHES.json 必須。
python3 tools/release.py pack-card example.json  # check-packs --json の保存先 dist/pack-reports/example.json を参照する packrelease ブロックを出力。検査の合否は元の報告で確認する
python3 tools/release.py pack-review example.json --auto --sha256 <照合値>  # 同じ検査の続きから優先項目を最大15件。--pack <ID> で限定、--all-media で前版と同じ画像なども含める
python3 tools/release.py pack-review <返されたreport> --auto --from -  # 標準入力の sha256 と results を照合・保存し、次の組を返す。対象指定も引き継いで実行する
python3 tools/release.py pack-review example.json --sha256 <照合値> [--pack <ID>]  # 個別に進める場合の未レビューの一覧と回答条件
python3 tools/release.py pack-review example.json --from answers.json  # 回答を検証し、別の公開判断カードを出力。標準入力なら --from -。回答形式は docs/chat-content.md の packrelease
python3 tools/tasks.py pack check --all --release --previous <前回配布物のbridgeフォルダ> [--built <組み立て後のbridgeフォルダ>] [--impact ID=fix] [--first-release ID] [--rehearse] [--json]  # 全同梱パックを検査。単体は --all を ID に変更
python3 tools/tasks.py pack check bookkeeping --release --previous <前回配布物のbridgeフォルダ> [--impact fix|feature|breaking] [--json]  # 開発用。配布対象を前回と比較する。公開はしない
python3 tools/tasks.py pack check bookkeeping --release --previous <前回配布物のbridgeフォルダ> --first-release  # 全配布履歴で初回同梱と確認できた場合だけ指定する。比較元の省略・不備は停止
python3 tools/tasks.py pack check bookkeeping --release --previous <前回配布物のbridgeフォルダ> --rehearse [--built <組み立て後のbridgeフォルダ>] [--json]  # 信頼できる開発版のみ。架空の帳簿で更新と復元を試す（POSIX、Node.js）
python3 tools/tasks.py pack sharing <id> [open|personal]  # 自分のパックをもとにした派生を、配ってよいか（open）自分用までか（personal）
python3 tools/tasks.py pack add <id> --catalog <カタログURL>  # 指定した置き場から写す。着せ替えの派生は必要な元も写す
python3 tools/tasks.py pack export <id> [--out <場所>]  # パックをファイル1つ（ZIP）に書き出す。pack add <ファイル.zip> で取り込む（docs/packs.md の「ファイルで渡す」）
python3 tools/tasks.py pack fork <元のid> <新しいid> [名前]  # 元の更新に追従する着せ替え・値の派生を作る。pack on <新しいid> --yes で使う
python3 tools/tasks.py pack detach <id>     # 今の見た目を保って、着せ替えを元から切り離す
python3 tools/tasks.py pack fork reading-log my-reading "自分の本棚" --mode code  # 自分用のコード派生を作る。pack on my-reading --yes で切り替える
python3 tools/tasks.py pack rebase my-reading        # 元の更新と、取り込む差分・競合を確認する
python3 tools/tasks.py pack rebase my-reading --yes  # 3者マージで取り込む。競合があれば止まる
python3 tools/tasks.py pack rebase my-reading --undo # 前のコードに切り替える
python3 tools/tasks.py pack publish <id> --preview  # 配布候補を作り、差分・公開前点検・SHA-256 を確認（比較元を選ぶなら --compare <候補ID>）
python3 tools/tasks.py pack publish <id> --approve <候補ID> --to <OWNER/REPO> --visibility private  # 確認した本人が承認を記録
python3 tools/tasks.py pack publish <id> --verify <候補ID> --to <OWNER/REPO> --visibility private   # 承認の範囲と配布ファイルを手元で照合
python3 tools/tasks.py pack publish <id> --submit <候補ID> --to <OWNER/REPO> --visibility private   # GitHub 上で公開範囲を確認してから作業ブランチへ送信
python3 tools/tasks.py pack publish <id> --catalog-entry <候補ID> --to <OWNER/REPO> --visibility public  # 公開済みの版を照合して配布一覧の項目を出力
python3 tools/tasks.py skill                # 外から取り込んだスキルの一覧（置き場所・出どころ・版）。画面は「AI エージェント → スキル → スキルを入れる」
python3 tools/tasks.py skill add <出どころ> [--to user|workspace|<作業フォルダ>]  # GitHub などのスキルを取り込みリンク（owner/repo[/path]・GitHub の URL・手元のフォルダ。複数あれば一覧、--all で全部、--name で改名。既定は user＝どのフォルダからも）
python3 tools/tasks.py skill update [名前]  # 出どころから取り直す。採用した改善と重なれば取り直しを保留する
python3 tools/tasks.py skill move <名前> --to <置き場所>  # 置き場所を変える
python3 tools/tasks.py skill remove <名前>  # 取り込んだスキルを外す
python3 tools/tasks.py skill note <名前> "<気づき>"  # 気づきを記録
python3 tools/tasks.py skill proposals              # 気づきと改善案の ID・差分を表示
python3 tools/tasks.py skill grow <名前>            # Claude Code で改善案を作る
python3 tools/tasks.py skill verify <名前> <案ID>   # 反映せず比較。試験後の案IDと結果を表示
python3 tools/tasks.py skill adopt <名前> <案ID>    # 比較に合格した案を試験後のIDで採用
python3 tools/tasks.py skill dismiss <名前> <案ID>  # 表示した改善案を見送る
python3 tools/tasks.py skill done <名前> [--id <気づきの ID>]  # 手順書に手で反映した気づきを閉じる（省くと全部。待っていた改善案も消える）
python3 tools/tasks.py skill revert <ID>            # 自動で採用した小さな直しを元に戻す（ID は proposals に出る）
python3 tools/tasks.py skill new <名前> --from <下書き> [--scope user|workspace|<作業フォルダ>]  # SKILL.md の下書きを新しいスキルとして登録しリンク（既定の置き場所は今のフォルダに合わせる）。proposals には新しいスキルの案も出る
python3 tools/tasks.py bots                 # AI bot の一覧と、今日動いた回数・次に動く時刻（docs/bots.md）
python3 tools/tasks.py spare                # 空いたらやる（余った枠で読むだけの仕事）の一覧。add・show・decide・remove は docs/spare.md
python3 tools/tasks.py routines             # 自動で始める仕事の一覧。on・off・set（日時と AI）は docs/routines.md
python3 tools/tasks.py loose-ends           # 途中で止まっている話の一覧。task・later・drop は docs/loose-ends.md
python3 tools/tasks.py bots run <id>        # bot を今すぐ1回動かす
python3 tools/tasks.py bots inbox           # bot の案のうち、まだ決めていないもの
python3 tools/tasks.py bots brief           # 朝のまとめに出す bot の結果と案（最大3件）
python3 tools/tasks.py bots decide <run> <番号> yes|no|never   # bot の案を決める（no・never は同じ件を控える）
python3 tools/tasks.py bots tune <id> off|keep                 # 反応のない bot を止める／このまま続ける
```

`pack rebase` で競合したら、マイパックの **元の更新を取り込む** から解消する版を選び、差分を確認して取り込みます。
