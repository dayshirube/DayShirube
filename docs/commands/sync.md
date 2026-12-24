[← コマンドとバックアップ](../commands.md)

### PC 間の同期（2台以上で使う）

目的: 家の Mac と Windows（WSL）のように、2台で同じタスク・時間割・メモを使うためです。

ワークスペースの Git に、**非公開の**リモート（GitHub の非公開リポジトリなど）を1つ付けます。あとは Bridge が自動で取り込み・送り出しをします。リモートを付けなければ、これまでどおり PC の中だけです。

| いつ | 動き |
|---|---|
| serve の起動時と 5 分おき（`sync.every_min`） | ほかの PC の変更を取り込み、画面のデータを作り直す。送り残しがあれば送る |
| 会話の開始時（SessionStart のフック） | 取り込んでから、今日の状況とタスクの要点を Claude に渡す。全件と詳細は `tasks.py summary` または `tasks.py folder-tasks [パス]` で確認できる。作業フォルダの要点だけなら `folder-tasks [パス] --brief` |
| 自動コミットのたび | 裏で送り出す（圏外なら、次につながったときに送る） |
| 同じ所を両方の PC で変えたとき（競合） | 混ぜずに元へ戻し、OS の通知と、会話の開始時の1行で知らせる。Claude に「同期の競合を直して」と頼む |
| 同期が止まっているとき | 今日の画面の上と `tasks.py check` の警告に1行で出す（競合・GitHub に未ログイン・圏外やプロキシなど通信の失敗が1時間以上続く・コミットしていない変更で15分以上取り込めない・まだ一度も同期していない）。直ると消える。git の生の出力は出さず、`tasks.py pcsync` で見る（`pcsync.py` の `problem`） |

```bash
python3 tools/tasks.py pcsync                # 状態（リモート・最後の取り込みと送り出し・競合）
python3 tools/tasks.py pcsync init <URL>     # 1台目: リモートをつなぎ、最初の送り出しをする
python3 tools/tasks.py pcsync now            # 今すぐ取り込んで送る（pull・push で片方だけ）
```

2台目は、次の手順で参加させます。`git clone` と `--link` を手で打つ方法は使いません。前のワークスペースが動き続けたり、認証が保存されていなかったりして、同期に参加しないまま気づけないことがあるからです。

1. 準備（WSL か Mac のターミナルで）: `git`・`python3`（`python3-yaml`）・`gh`・Claude Code を入れ、`gh auth login` と `gh auth setup-git` で GitHub の認証を保存する
2. 本体を取ってくる: `git clone https://github.com/<本体>.git ~/Developer/bridge`
3. 参加する（1台目の `git remote get-url origin` の URL を渡す。置き場所は1台目と同じにすると、パスの読み替えが要らない）:

```bash
python3 ~/Developer/bridge/tools/setup.py ~/Developer/bridge-workspace --join <URL> [--desktop-shortcut]
```

`--join` がすること（`tools/join.py`）:

| すること | 内容 |
|---|---|
| clone | ワークスペースが無ければ clone する。既にあって別のリモートなら、何もせずに止める |
| 認証の確認 | 入力を求めない形で取り込みを試す（裏の同期と同じ条件）。だめなら `gh auth setup-git` を案内して止める |
| `data/local.yaml` | 無ければ `skip: [gcal_memo, gcal_push, recurring, plan_draft, routines]` を書く（1台目と二重に動かさない） |
| つなぐ | `--link` と同じ（本体へのリンク・`~/.config/bridge/home`） |
| 切り替えの知らせ | 前のワークスペースがあれば、その場所を出す（前のデータは残る） |
| 自動起動 | WSL の `bridge-serve` が前のワークスペースを指していれば、付け替える |

4. 確かめる: serve を起動し直す → `python3 tools/tasks.py pcsync` にリモートが出る → 片方でタスクを変えて、もう片方に数分で届く

| 項目 | 内容 |
|---|---|
| 同期されないもの | `.gitignore` のもの。`*.private.yaml`（自分用のランチャー・秘密の保管庫）、チャットの履歴、`.bridge/`（生成物）、`data/local.yaml`（その PC だけの設定）、会計帳簿の原本・台帳（`data/receipts/` など。暗号化した `data/receipt-backups/` は同期される）。必要なら PC ごとに入れ直す |
| PC ごとに違うパス | `data/folders.yaml` などのパスは、読むときにその PC のものへ読み替える。別の PC のホーム（`/Users/<名前>/…`・`/home/<名前>/…`・`C:\Users\<名前>\…`）は、その PC のホームに読み替える（Mac・Linux・WSL・Windows のどれで書いたパスでも）ので、ホームの下の置き方が同じなら設定は要らない。違うときは `data/local.yaml` に `paths: [{from: /Users/you/Developer, to: /home/you/dev}]` と書く（同期されない） |
| その PC に無いフォルダ | 登録だけ残り、資料の一覧などには出ない（エラーにはしない） |
| 片方でしか動かない拡張 | `extension.yaml` に `os: mac`（`wsl`・`linux`・`windows`）を書くと、合わない PC では読み込まない |
| PC ごとに入れ直すもの | Google カレンダーの認証（`tasks.py gcal auth`）、Python の部品、Git の認証（裏で送り出すので、聞かれずに push できること）、画面の開き方（WSL はショートカット・自動起動、Mac は `setup.py --mac-launcher`） |
| 2台で serve を同時に動かす | 同じ自動の処理を両方でしないように、片方の `data/local.yaml` に `skip: [gcal_memo, gcal_push, recurring, plan_draft, routines]`（スマホのメモの取り込み・カレンダーへの書き出し・定常タスクの自動生成・計画の自動下書きを、その PC では止める）。定常タスクは、作る前にほかの PC の変更を取り込むので、同時でなければ二重にはならない |
| 自動を止める | `data/profile.yaml` の `sync.auto: false`（手で `pcsync now`） |
| 外へのバックアップとの関係 | リモートがあるリポジトリは、リモートが外の写しなので `offsite` の対象から外れる |

- **置き場は、本人の非公開のリポジトリにします。** メンバーの情報（`people.yaml`）や議事録が入るので、仕事で使うワークスペースを個人のリポジトリに置いてよいかは、会社の決まりを確かめます。
- 2台を同時に使うと、同じファイル（その日の計画など）で競合しやすくなります。使う PC を替える前に、前の PC の変更が送られていること（`pcsync` の「まだ送っていない」が無いこと）を確かめます。
- 競合を直している途中（マージの途中）は、自動コミットと同期は止まります。直してコミットすると再開します。
