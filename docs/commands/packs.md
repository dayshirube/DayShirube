[← コマンドとバックアップ](../commands.md)

### 英会話

標準パック `english` を入れたワークスペースでは、`python3 tools/tasks.py english` で記録の一覧（会話の全文は発言数に置き換え）、`python3 tools/tasks.py english stats` で今週の集計を JSON で取得できます。`python3 tools/tasks.py english apply` には、動画や表現帳を更新する JSON を標準入力で渡します。会話と振り返りはパック画面を使います。[操作別の入力項目](../../packs/english/skills/english/SKILL.md)

### 勤怠

標準パック `attendance` を入れたワークスペースでは、`python3 tools/tasks.py attendance show` で今日の打刻・在席の状態・場所・有給の残り・これからの休暇を JSON で取得できます。打刻は `attendance in|out|break|back [HH:MM] [--date YYYY-MM-DD]`、状態は `attendance status <auto|working|meeting|focus|break|away|off> [--note …]`、場所は `attendance place <office|home|out|trip> [--note 行き先]`。休暇は `attendance leave add <種類> <開始日> [終了日] [--hours N] [--reason …]`・`leave set <ID> <状態>`・`leave list`、有給の付与は `attendance grant <付与日> <日数>`、月の集計は `attendance month [YYYY-MM]`。`attendance apply` は標準入力で画面と同じ操作（`{"action": …}`）を受け付けます。手順は[勤怠スキル](../../packs/attendance/skills/attendance/SKILL.md)。

### 読書記録

標準パック `reading-log` を入れたワークスペースでは `python3 tools/tasks.py reading-log` で本棚と週目標を JSON で取得できます。`python3 tools/tasks.py reading-log apply` は標準入力から、取得した版と一件分の変更を受け付けます（本の追加・読書の記録・抜き書きの追加は版がずれていても保存し、同じ本や週目標が先に変わっていたときだけ断ります）。`python3 tools/tasks.py reading-log search "<書名か ISBN>"` は Open Library と openBD から書誌の候補を返します。操作別の項目は[読書記録スキル](../../packs/reading-log/skills/reading-log/SKILL.md)で確認できます。

### 資料の自動整理

標準パック `document-organizer` を有効にしたワークスペースのコマンドです。AI は提案を登録し、本人はパック画面で適用・見送り・復元を選びます。

```sh
python3 tools/tasks.py organize-docs guide                  # AI が使う提案手順と JSON 項目
python3 tools/tasks.py organize-docs folders                # 対象フォルダの ID を確認
python3 tools/tasks.py organize-docs scan <ID> --days 90    # 候補、判定理由、既存の確認待ち
python3 tools/tasks.py organize-docs scan <ID> --all        # 新しい資料を含む診断一覧、重複の手掛かり、既存の指摘
python3 tools/tasks.py organize-docs inspect <ID> <相対パス>  # 対象の版と読める本文の抜粋
python3 tools/tasks.py organize-docs layout <ID>             # 現在と整理後のツリーに使う相対パス・配置例・固定パス
python3 tools/tasks.py organize-docs selection <ID> <選択ID> # 画面で構成案を依頼したパスと版
python3 tools/tasks.py organize-docs inspect <ID> <相対パス> --layout  # 構成案用の種類・版・配置例
python3 tools/tasks.py organize-docs propose <ID> < 案.json  # 一件の提案を標準入力から登録
```

### 毎日のトレンドの標準パック

標準版の追加後、ワークスペースで `python3 tools/tasks.py trends` に次の操作を続ける。手元版がある間はそちらのスキルを使う。

- `check --history YYYY-MM-DD` で過去の号を確認。`check YYYY-MM-DD` でその号を検査し、合格した号だけ一覧に反映する。号は実行可能な JavaScript なので、出所不明のファイルは扱わない。
- `voice` は感想の集計、`voice --stories` は記事の本文と出典、`deep context 日付/id -` は深掘りの元記事の確認。ここまでの操作には Node.js が必要。
- `study` は学ぶリストの確認、`study send` は学習ノートへの移動。`commons search 検索語` は素材候補の検索。素材の取得・深掘りの保存形式はパックの `skills/trend/SKILL.md` を参照。

### クラウド運用室の標準パック

`python3 tools/tasks.py cloud` に続けて指定する。どれも読み取りだけで、Azure CLI のログインを使う。

- `subscriptions` は契約の一覧、`groups <契約ID>` はグループごとのアプリ・ジョブ・ログなどの名前。環境を登録するときに使う。
- `check` は費用の更新の確認、`operations <環境ID>` は稼働、`errors <環境ID>` は直近24時間の HTTP 5xx。結果の `state` は `setup`（設定の不足）・`auth`（ログインか権限）・`cli`（Azure CLI が無い）など。

### スライドの標準パック

パックを有効にしたワークスペースで `python3 tools/tasks.py slides` に続けて指定する。

- `check <ID>` は構成の検査と一覧の更新、`review <ID>` は読み取り専用の見直し。
- `build <ID> [--out 保存先.pptx]` で書き出す。書き出しや写真・アイコンの準備には Node.js 20.9.0 以上と npm を使う（Mac・Windows の配布版には同梱）。初回と部品の変更時は同梱の版とチェックサムに従い、ワークスペースの `.bridge/slide-deck/` にインストールする。
- `thumbs <ID> [ページ番号 …]` で既存の .pptx から縮小画像を作る。Node.js は不要。PC の Chrome または Edge と同梱の PowerPoint 表示部品を使う。テストでは `BRIDGE_BROWSER` に Chromium の実行ファイルを指定できる。前回とページの並びが異なる場合は全ページを作り直し、失敗時は前回の画像を残す。

Windows での動作確認には、日本語と空白を含む一時ワークスペースで標準パックを有効にし、編集グラフと非表示の補足ページを含む見本を使う。初回の `build` で部品を取得し、2回目は再取得しないこと、`thumbs` で全ページが出ること、`thumbs <ID> 2` で他のページの画像が変わらないことを確認する。
