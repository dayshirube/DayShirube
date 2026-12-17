---
name: setup
description: DayShirube の初期設定。新しい人のワークスペース（データのフォルダ）を作り、勤務時間・固定会議・大枠・メンバーを聞いて data/ に書き、編集モードの自動起動まで整える。既存のワークスペースを本体につなぎ直すときにも使う。「セットアップ」「初期設定」「Bridge を使い始めたい」などで使う。
---

# DayShirube の初期設定（/setup）

Codex など他の AI で使うときは「DayShirube のセットアップ」と呼ぶ。旧称「Bridge のセットアップ」でもよい（`/setup` だけだと、その AI 自身の初期設定と取り違えることがある）。

Bridge は「本体（このリポジトリ）」と「ワークスペース（その人のデータ）」に分かれる。/setup はワークスペースを作り、中身を会話で埋める。考え方は本体の `docs/concept.md` の「本体とワークスペース」。

## 0. 確認（最初に1回だけ）
- 本体の場所: `readlink -f` などで、このスキルのある本体のパスを確かめる（`skills/` の1つ上）。
- 必要なもの: `python3`（3.10 以上）と `PyYAML`（`python3 -c "import yaml"`）。無ければ入れ方を伝える（`pip install pyyaml` か `sudo apt install python3-yaml`）。
- 既にワークスペースがあるか: `~/.config/bridge/home` を見る。あれば「つなぎ直す（`--link`）か、別に作るか」を聞く。
- **2台目かどうか**を聞く: 別の PC でもう Bridge を使っていて、同じデータを使いたいなら、新しく作らずに下の「2台目の PC をつなぐ」へ進む。

## 1. ワークスペースを作る
1. 置き場所を聞く（既定の提案: `~/projects/personal`。本体の中には作らない）と、呼び名（例: 「山田」）を聞く。
2. 実行する:
   ```bash
   python3 <本体>/tools/setup.py <ワークスペース> --name <呼び名>
   ```
   既存のワークスペースをつなぎ直すだけなら `--link`。
3. 結果（作ったファイル・リンク）を短く伝える。

## 2. 中身を聞いて書く（ワークスペースの data/）
質問はまとめて、1回に3〜5項目まで。分からない項目は空のままにし、あとで足せると伝える。答えはワークスペースのファイルに書き、最後に `python3 tools/tasks.py check` を**ワークスペースで**実行する。

| 順 | 聞くこと | 書く先 |
|---|---|---|
| 1 | 名前・所属・役割（自分） | `data/people.yaml` の `me` |
| 2 | 勤務時間・集中したい時間帯・週の区切り（週報を締める曜日。既定は木曜）。昼休み・出社日は任意 | `data/profile.yaml`（週の区切りは `week_end`） |
| 3 | 毎日の会議・毎週の会議・隔週の会議（任意。無ければ空のまま。報告する相手がいれば） | `profile.yaml` の `every_weekday` / `weekly_meetings` / `biweekly_meetings`（`report_to`） |
| 4 | 抱えている仕事の大きなまとまり（大枠）と、その作業フォルダ | `data/projects/<id>.yaml`（`prefix`・`color` を重ねない）、`data/folders.yaml` |
| 5 | よく一緒に働く人・報告先 | `data/people.yaml` の `people`、大枠の `members` / `report_to` |
| 6 | 今抱えているタスク（任意。期限・次の一手） | 各大枠の `tasks`（`tasks.py next-id` で採番） |
| 7 | 祝日・休暇の予定（任意） | `profile.yaml` の `holidays` |

- その人だけのルール（報告先の決まり・見積の基準・よく使うフォルダの呼び名）は、ワークスペースの `CLAUDE.md` の「このワークスペースのルール」に書く。本体の `rules/BRIDGE.md` は書き換えない。
- 作業フォルダが登録されたら、入口5点（README・CHANGELOG・CLAUDE・AGENTS・STATUS）が欠けているものは `python3 tools/tasks.py new-folder <パス> <大枠id> "<名前>"` を提案する（勝手に作らない）。

## 3. 画面を使えるようにする
1. ワークスペースで `python3 tools/tasks.py html` と `python3 tools/tasks.py sync`。
2. 開き方を聞く（両方選んでよい）:
   - **デスクトップから開く**（WSL の PC）: `python3 <本体>/tools/setup.py <ワークスペース> --link --desktop-shortcut`。Windows のデスクトップ（OneDrive に移したものも）に「Bridge」ができ、ダブルクリックで WSL の serve を起動し、このワークスペースの Bridge が応答してからブラウザで開く。
   - **ログオン時に自動で起動**（WSL・Mac）: `BRIDGE_HOME=<ワークスペース> bash <本体>/tools/autostart.sh install`。Mac は launchd に登録する（管理者の権限は不要。登録したときの Python と PATH を使うので、普段のターミナルで実行する）。
   - **Finder から開く**（Mac）: `python3 <本体>/tools/setup.py <ワークスペース> --link --mac-launcher`。ワークスペースに「Bridge.command」ができ、ダブルクリックで serve を起動してブラウザで開く。
   - どちらも使わないなら、手動で `python3 tools/tasks.py serve`（ワークスペースで）→ http://localhost:8765/ 。
3. チャットで使う AI を決める。まず「契約している AI で動かす（無料）」か「AI を契約せず DayShirube AI を使う（有料プラン・招待の試用）」かを聞く。前者ならどれを契約しているか聞き、表から選ぶ（複数でもよい。どれも無く課金もしないなら、無料で始められる Antigravity をすすめる）。
   | 契約しているもの | つなぐ AI | 入れ方・ログイン |
   |---|---|---|
   | Claude（Pro・Max・Team など） | Claude Code | Claude Code を入れ、`claude` を起動して `/login`（Mac はデスクトップアプリ同梱の版も使える） |
   | ChatGPT（Plus・Pro など）か OpenAI の API キー | Codex | `setup.py` に `--install-codex` も付けて実行し（公式の単体版を入れる）、本人に `codex login` を頼む |
   | Google アカウント（無料・Google AI Plus / Pro / Ultra） | Antigravity | 本人にターミナルで `curl -fsSL https://antigravity.google/cli/install.sh \| bash` → `agy` を頼む（利用規約の画面の「データを Google に提供する」チェックは外すのをすすめる → Google アカウントでログイン → `/exit`）。そのあと `setup.py <ワークスペース> --link` をもう一度（`~/.gemini/GEMINI.md` に Bridge の案内を足す） |
   - 入れる・ログインするコマンドは本人に打ってもらう（ブラウザでのログインが要る）。1行ずつ渡し、コメント（`# …`）は付けない（貼り付けるとコマンドの一部になることがある）。
   - 確かめるのは、画面の AI エージェントタブの「接続設定」（場所・版・ログイン）と、チャットで「その AI が選べる」「新しい会話で返事が来る」「同じ会話を続けて前の話を覚えている」「ファイルを読むなどツールが動く」まで（「接続設定」の「返事のテスト」「ツールのテスト」。`docs/agents.md`）。
   - Codex の起動時の案内（`~/.codex/AGENTS.md`）だけを新しくするなら、全体をつなぎ直さず `tools/setup.py` の `install_codex_note()` を呼ぶ。`bridge:begin`〜`bridge:end` の外が変わっていないことを確かめる。
   - ログインが切れたら、AI エージェントタブの「接続設定」に出るコマンドを本人がターミナルで実行して入り直す。
   - DayShirube AI を使う人は、画面の「設定 → アカウント」で「はじめて使う」（2台目なら「アカウントを持っている」）を押してもらい、この PC をアカウントにつなぐ（ブラウザでのログインが要る。本体の `docs/commands.md` の「DayShirube Cloud でつなぐ」）。つないだあと、「設定 → AI とデータ」で送信先とデータの保存のされ方を見てもらう。スマホからも使うなら「設定 → スマホ」。
4. 最初のバックアップ: `python3 tools/tasks.py backup`。

## 4. 締め
- 次からは**ワークスペースで** AI（Claude Code・`codex`・`agy`）を起動するか、画面のチャットを使うこと、終業時に `/review`、朝に `/morning` を伝える。
- 自分だけの画面はワークスペースの `extensions/`、自分だけのスキルは `skills/` に置けば、本体を更新しても消えないことを伝える（本体の `docs/extensions.md`）。
- 空のまま残した項目を一覧で伝える。

## 2台以上の PC で使う（PC 間の同期）
詳しくは本体の `docs/commands.md` の「PC 間の同期」。始める前に、次を本人に伝えて確かめる。

- 置き場は**本人の、非公開の**リポジトリにする。`people.yaml`・議事録には一緒に働く人や仕事の情報が入るので、仕事で使うワークスペースを個人の GitHub などに置いてよいかは、会社の決まりを本人に確かめてもらう（だめなら同期しない）。
- 同期されないもの（PC ごとに入れ直す）: 秘密の保管庫・自分用のランチャー（`*.private.yaml`）、チャットの履歴、Google カレンダーの認証、Python の部品。
- 2台を同時に使わないのが基本。同時に serve を動かすなら、片方の `data/local.yaml` に `skip: [gcal_memo, gcal_push, recurring]` を書いて、同じ自動の処理を両方でしないようにする。

### 1台目（今のデータを置く）
1. 非公開のリポジトリを作る（本人が作るか、頼まれたら `gh repo create <名前> --private`。公開になっていないことを確かめる）。
2. ワークスペースで `python3 tools/tasks.py pcsync init <URL>`。`python3 tools/tasks.py pcsync` で送れたことを見る。

### 2台目の PC をつなぐ
1. 本体を置く（1台目と同じ版にする。Git なら `git pull`）。`python3`・`PyYAML`・Git の認証（`gh auth login` など。裏で送り出すので、聞かれずに push できること）を確かめる。
2. その PC に既にワークスペースがあれば、消さずに名前を変えて退避する（例: `mv <ワークスペース> <ワークスペース>.old`）。
3. 参加する（clone・認証の確認・`data/local.yaml`・本体へのリンク・前のワークスペースからの切り替えの知らせ・自動起動の付け替えまで。`tools/join.py`）:
   ```bash
   python3 <本体>/tools/setup.py <ワークスペース> --join <URL>
   ```
   手で `git clone` と `--link` を打たない（前のワークスペースで serve が動き続けたり、認証が保存されていなかったりして、同期に参加しないまま気づけない）。`✗` で止まったら、出た案内（`gh auth setup-git` など）に従ってからやり直す。
4. 退避したワークスペースにしか無いものを本人と確かめて戻す（`data/*.private.yaml`、その PC で作ったタスク・メモ、ランチャー）。同じファイルが両方にあるときは、どちらを残すか本人に聞く。
5. パス: ホームの下の置き方が1台目と同じなら何もしない。違うなら `data/local.yaml` に `paths: [{from: <1台目のパス>, to: <この PC のパス>}]`。その PC でしか動かない拡張には `extension.yaml` に `os: mac` などを付ける。
6. ワークスペースの `CLAUDE.md` に、どちらかの PC だけのパスが書かれていたら、PC によらない書き方に直す。
7. 「3. 画面を使えるようにする」の開き方を整え、Google カレンダーを使っていれば `python3 tools/tasks.py gcal auth` をやり直す。
8. `python3 tools/tasks.py check` と `python3 tools/tasks.py pcsync` で確かめる。

## 守ること
- ワークスペースは公開しない（個人・会社の情報が入る）。本体のリポジトリには入れない。2台以上で使うために外へ置くときも、本人の非公開のリポジトリだけにする。
- 既存のファイルは上書きしない（`setup.py` も上書きしない）。直すときは中身を見せてから。
