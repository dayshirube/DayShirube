# いろいろな AI とつなぐ（Claude・Codex・Antigravity ほか）

> 最終更新: 2026-12-23
> 変更履歴: 2026-12-23 Mac の右パネルの Web 操作に毎回の許可を追加
> 変更履歴: 2026-12-23 Codex でも、鍵のファイルを読む前に承認カードで聞くようにした（`tools/codex_key_files.py`）
> 変更履歴: 2026-12-22 外部の接続（MCP）の結果と、Claude の bot でも伏せるようにした
> 変更履歴: 2026-12-22 `.env` の値を項目名に関係なくすべて伏せるようにした（`tools/env_values.py`）
> 変更履歴: 2026-12-22 Claude が読んだファイルと検索の結果の秘密も伏せるようにした
> 変更履歴: 2026-12-22 コマンドの出力の秘密を、AI に渡る前に伏せるようにした（`tools/output_guard.py`）
> 変更履歴: 2026-12-22 鍵や接続情報のファイルを AI が読む前に確認するようにした（`tools/key_files.py`）
> 変更履歴: 2026-12-22 設定 → AI に「AI の更新」欄と［すべて更新］を追加
> 変更履歴: 2026-12-20 Codex のおまかせで複数工程の依頼を標準以上に補正
> 変更履歴: 2026-12-20 承認・保管庫の API を画面専用にした（`tools/screen_caller.py`）
> 変更履歴: 2026-12-20 管理用のファイルを AI の編集から守るようにした（`tools/protected_files.py`）
> 変更履歴: 2026-12-20 CLI の版を1日1回比べ、接続の引き出しから更新できるようにした（`tools/cli_updates.py`）
> 変更履歴: 2026-12-20 配布版から開いた作業コピーでも、指定すれば自動コミットできるようにした
> 変更履歴: 2026-12-18 Claude のチャットで、裏のコマンドが終わった後の応答と、60秒を過ぎた承認も受け付けるようにした
> 変更履歴: 2026-12-18 本体作業時の付属スキルの検索順を追記
> 変更履歴: 2026-12-18 自動コミットの保留分を再判定し、競合や保存済みの変更を候補から除外
> 変更履歴: 2026-12-17 スキルの候補と手順書を AI・接続・作業場所ごとに選択
> 変更履歴: 2026-12-17 外の文章を読んだ Claude の会話に印を付け、送信の前に確認するようにした（試作）
> 変更履歴: 2026-12-17 Claude のチャットで、コマンドの制限（サンドボックス）を既定でオンにした。スキルの選択の記録を30日で消すようにした
> 変更履歴: 2026-12-15 保留になった自動コミットを、次の返事で引き継ぐようにした
> 変更履歴: 2026-12-13 初回設定の一覧で複数の AI の接続を確認できるようにした
> 変更履歴: 2026-12-13 初回設定でログイン確認の後に本人が使用する AI を選ぶようにした
> 変更履歴: 2026-12-13 WSL の初回設定から AI CLI のログインを開けるようにした
> 変更履歴: 2026-12-12 開発環境の秘書回帰テストに、出席者メモと正式な訂正を見分ける4件を追加
> 変更履歴: 2026-12-12 確定議事録と出席者メモの内容が異なる場合の現方針の答え方を追記
> 変更履歴: 2026-12-12 矛盾する決議の日時と、取り消しや優先関係の確認方法を追記
> 変更履歴: 2026-12-12 決定の経緯を答えるときの解除条件と実施状況の扱いを明記
> 変更履歴: 2026-12-12 Mac の初回セットアップからも AI CLI のログインを開けるようにした
> 変更履歴: 2026-12-12 Windows 単体版の初回設定から AI CLI のサインインを開けるようにした
> 変更履歴: 2026-12-12 Windows 単体版の CLI の検出先とログイン状態の表示を明記
> 変更履歴: 2026-12-12 引き継ぎで記録から確認した次の一手と AI の追加提案を分けるようにした
> 変更履歴: 2026-12-11 dev Gateway の秘書応答を架空データで定期評価するコマンドを追加
> 変更履歴: 2026-12-11 秘書の状況報告・方針相談で新しい記録と既存の決定を照合し、子タスクの集計を CLI から取得するようにした
> 変更履歴: 2026-12-09 本体を直接編集するチャットの自動コミットを差分単位にした（開始前から変更があったファイルも今回の分だけ保存）
> 変更履歴: 2026-12-07 スキルの自動選択は接続済みの DayShirube Cloud を優先
> 変更履歴: 2026-12-07 スキルの自動選択の接続先と結果をチャットに表示
> 変更履歴: 2026-12-06 Mac の Codex 接続確認に App Server の会話初期化を追加
> 変更履歴: 2026-12-06 DayShirube AI のループで Claude（Messages API）も評価できるようにした（`tools/claude_api.py`）
> 変更履歴: 2026-12-06 Cloud でのスキルの選択を Claude・Codex のチャットにも広げた
> 変更履歴: 2026-12-06 Antigravity の追加接続（Google Cloud ADC）と共通の接続管理を追加
> 変更履歴: 2026-12-06 DayShirube AI の Cloud チャットに速度設定を追加
> 変更履歴: 2026-12-06 Claude Code の速度切り替え、アプリの速度の既定値、モデルの表示設定を追加
> 変更履歴: 2026-12-06 資料の新規保存と比較時の照合、評価で実行未完了の扱いを追記
> 変更履歴: 2026-12-06 PC・スマホの Codex チャットに速度の選択を追加
> 変更履歴: 2026-12-06 本体を直接編集するチャットの自動コミットを追加
> 変更履歴: 2026-12-06 Claude Code の複数アカウント（設定 → AI で追加・接続ごとの設定フォルダ）を追加。2026-12-05 DayShirube 本体の開発チャットに会話専用ブランチを追加
> 変更履歴: 2026-12-05 Codex の複数アカウント登録・会話ごとの接続・契約別の集計を追加
> 変更履歴: 2026-12-05 ユーザー設定の denyInsteadOfPrompting で承認カードが出ないときに知らせるようにした
> 変更履歴: 2026-12-05 Claude Code の自動判定で確認が必要な操作を自動で拒否する選択肢を追加
> 変更履歴: 2026-12-05 Claude と Codex の利用上限時の引き継ぎ先をそれぞれ選べるようにした
> 変更履歴: 2026-12-05 DayShirube AI が図を画像にして見て直せるようにした（入口は data URL の画像だけを1歩4枚まで受け付ける）
> 変更履歴: 2026-12-05 DayShirube AI が PDF・Office の文字を読めるようにし、資料の保存と直し方の決まりを足した
> 変更履歴: 2026-12-05 Cloud 経由の DayShirube AI に許可モード（データの変更は確認／おまかせ）を追加
> 変更履歴: 2026-12-05 Cloud 経由の DayShirube AI のチャットを道具つきのエージェントにした
> 変更履歴: 2026-12-04 PC の Codex チャットに確認なしモードと承認の記憶を追加
> 変更履歴: 2026-12-04 初期設定の接続確認手順への案内を追加
> 変更履歴: 2026-12-03 Codex の対話チャットを App Server につなぎ、承認カードに対応
> 変更履歴: 2026-12-03 Claude Code の公式 CLI でのログイン手順と DayShirube AI のデータ送信先を明記
> 変更履歴: 2026-12-03 スキルとルールの入口を「AI エージェント」に統合
> 変更履歴: 2026-11-17 初版（Codex 対応・つなぎ口 `tools/agents.py`）／2026-11-27 Claude デスクトップアプリ同梱の claude を使う（`tools/claude_setup.py`）／2026-11-29 Codex の会話でも作った・直した資料と差分を出す（`tools/codex_edits.py`）／2026-11-29 Google の Antigravity CLI（`agy`）に対応／2026-11-30 ハーネス: Codex・Antigravity の約束をチャットが代わりに守る（`tools/harness.py`）／2026-11-30 深さ（`efforts`）と、AI の値（キャッシュ・上限・深さ）の確かめ方／2026-11-30 Antigravity のトークンを会話ごとの DB から読む

| 項目 | 内容 |
|---|---|
| 目的 | Claude Code 以外の AI（OpenAI Codex CLI・Google Antigravity CLI）でも、DayShirube のチャット・ルール・スキルを使えるようにする |
| 対象 | DayShirube を使う人と、新しい AI をつなぎたい開発者 |
| 結論 | 画面のチャットで AI を選べる。ルールは `AGENTS.md`、スキルは `.agents/skills/` で共有する。新しい AI はアダプタのクラスを1つ足すとつながる |

初期設定で AI をつなぐときは、再ログインとデータの扱いも含めて [セットアップの手順3](../skills/setup/SKILL.md#3-画面を使えるようにする) を確認します。

チャットの AI は `tasks.py chat-activity` で、同じワークスペースで DayShirube が起動した別の会話を調べられます。会話名、AI、分かる場合はモデル、作業フォルダ、現在の処理とツール名、開始・終了時刻、PID と起動プログラムを返します。記録は `.bridge/chat-activity.json` に直近24時間、完了分は最大200実行を保持します。処理は約1秒間隔で観測し、直近40回の変化を保存します。

## 仕組み

```mermaid
flowchart TD
  A["&nbsp;画面のチャット（AI を選ぶ）&nbsp;"] --> B["&nbsp;tasks.py chat_start&nbsp;"]
  B -->|claude| C["&nbsp;claude -p（tasks.py 内）&nbsp;"]
  B -->|codex・antigravity| D["&nbsp;tools/agents.py のアダプタ&nbsp;"]
  D --> E["&nbsp;codex exec --json ／ agy -p --output-format stream-json&nbsp;"]
  C --> F["&nbsp;DayShirube 共通のイベント&nbsp;"]
  E --> F
  F --> G["&nbsp;画面に表示・会話の記録&nbsp;"]
```

- AI の CLI を「1回の依頼 = 1回のコマンド実行」で動かし、出てくる JSON の行を DayShirube 共通のイベントに直して画面に流します。
- AI が地図や生成UIを使うときは、チャットの共通指示が示す本体の `docs/chat-content.md` で該当する型を確認します。
- スキル化の提案と気づきの記録の案内は、画面のチャットではチャットの指示、通常のターミナルでは Claude Code の起動フックから渡します。起動フックの予定やタスクの要点は画面のチャットでも届きます。
- チャットの共通指示では、資料や差分は見出し・ファイル・キーワードで絞り、長くなるテストやビルドはログを保存して終了状態と失敗箇所を確認するよう伝えます。全文が必要な依頼では範囲を区切って読みます。
- DayShirube のチャットから Claude Code を起動するときは、シェルの出力を会話に直接返す上限を1回あたり1万文字にします。長い成功結果は Claude Code が保存し、短い抜粋と保存先を返します。長い失敗ログを後から調べる作業では実行時にログを保存します。Claude Code 2.1.261 以降が対象です。 [出典：Claude Code の出力上限](https://code.claude.com/docs/en/tools-reference#output-limits)
- 入力欄の AI メニューで別の AI を選ぶと、**次の発言から**その AI が同じ作業フォルダで続けます（モデルを変えるのと同じ感覚）。DayShirube が前後の履歴を同じ会話に表示します。
- 引き継ぎメモは、次の発言の頭に付けて送ります（画面の履歴には本人の発言だけを出し、メモは「ここから 〇〇」を開くと見られます）。送る前に入力欄の上の帯の「メモを見る・直す」で手直しもできます。
  - 初めての AI: 新しいセッションを作り、元の依頼・直近のやり取り・作業ログに出たファイルを伝えます。
  - 前に使った AI に戻る: その AI の最後のセッションを再開し、離れていた間のやり取りと触ったファイルだけを伝えます（前の記憶はそのまま）。
- 会話の区切りは `data/chat_sessions.json` の最初のセッションの行の `segments`（AI のセッション・その AI の履歴の何件目からか・引き継ぎメモ・本人の発言）に残します。以前の形（引き継ぎ先の行の `thread`・`handoff_note`）もそのまま読めます。
- Claude 以外の会話の記録は、DayShirube が `data/chat_logs/<会話ID>.jsonl` に残します（バックアップには入れません）。

### チャットの既定値を選ぶ

［表示するモデル］でチャットの候補を AI ごとに絞れます。既定のモデルと、すでに会話で選んでいるモデルは使用できます。Claude Code の高速は、会話か DayShirube の既定のモデルで Opus を選ぶと利用できます。通常のチャットでは送信ごとに `--settings` の `fastMode` を渡します。高速の利用には対応する Claude Code と契約が必要です。[出典：Claude Code の Fast モード](https://code.claude.com/docs/en/fast-mode)

「設定 → AI」で、チャットのモデル、深さ（Claude と Codex）、速度（Claude と Codex）、同時実行する会話数を AI ごとに選べます。会話で個別に選んだ値を優先します。 既定と同じ候補は［標準（既定）］のように一つにまとめます。モデルや深さを自動にすると、接続先の既定値を使います。

### Mac が混み合っているときのコマンド実行

Mac では直近1分の負荷平均が論理 CPU 数以上のとき、Claude Code と Codex が `tools/output_shell.py` 経由で新しく実行するコマンドの CPU 優先度を下げます。画面操作などに CPU を譲りやすくするためです。コマンドの開始時にだけ判定し、nice 値を最低 5 にします。すでに 5 以上の場合や、負荷の取得・優先度の変更ができない場合は、元の優先度で実行します。コマンドが長引くことがあります。実行中の作業や同時実行数の設定には触れません。

### Mac で複数のプロジェクトを検査するとき

Claude Code と Codex が `tools/output_shell.py` 経由で起動するコマンドのうち、次の処理は同じ Mac ユーザーのプロジェクト間で1件ずつ実行します。待機中も別のチャットで調査、編集、部分テストを進められます。

- `xcodebuild` と `xcrun xcodebuild` のビルド・テスト（バージョンや一覧などの照会は除外）
- npm・pnpm・Yarn の `test`、`test:coverage`、`build`、`export`、`typecheck`。例として `npm test` や `npm run build` が該当します。`npm run test:focused` と `npm run test:smoke`、`--watch` 付きのテスト、`npm run ios` などの開発サーバー起動はそのまま実行します。

`tools/build_queue.py` がコマンド名と引数を確認し、対象を含むシェルの実行1回をまとめて待たせます。終了・失敗・中止で次の処理が進みます。別々のビルドは別のコマンドとして依頼してください。1回の中の並列処理やバックグラウンド起動、スクリプト内部、ヒアドキュメントを含む入力、別のターミナルからの直接起動までは制御しません。順番待ちの準備に失敗した場合は警告を出して実行を続けます。

### DayShirube 本体の開発チャットを自動コミットする

この PC の Claude Code・Codex チャットで DayShirube 本体を直接編集すると、保存した変更を普段どおり画面で確認できます。AI が担当ファイルを確かめてコミット可能と報告した区切りで、DayShirube が現在のブランチにローカルコミットします。コミット番号はチャットと AI管制塔で確認できます。

会話の開始前から未コミットの変更があったファイルも、開始時の中身を控えておき、そこから増えた差分だけを HEAD の版に当ててコミットします（前からの変更は未コミットのまま残ります。`tools/chat_development.py`）。前からの変更と同じ箇所を書き換えたファイル、開始前からステージ済みだったファイル、ほかの会話が同時に編集したことが分かるファイル、確認後に内容が変わったファイルが含まれると、そのコミットを保留します。既存のステージ済み変更は保ったままです。

- **保留の引き継ぎ**。その返事で報告したファイルは一緒に保存します。1件でも競合すれば全体を保留します。次の返事に引き継ぐのは、担当分を取り出せるファイルだけです。会話別の `.bridge/chat-held/<会話>.json` に変更前と報告時のハッシュを残します。
- **再判定**。保留時、次の返事の開始時、コミット後に、現在のブランチの内容と未保存の差分を照合します。前からある変更と混ざった場合は、担当分だけを適用でき、実際に差分が残ることを確認します。保存済みの変更、前の変更と分離できない画像、内容が変わったファイル、別の会話の編集は候補から外します。作業中のファイルは消しません。
- **再報告**。AI が候補の差分と依存関係を確認し、必要なファイルがそろった機能単位で報告します。今回報告しなかった候補は、引き続き条件を満たせば次回に残ります。
- **並行編集の見分け**: ほかの会話の AI が名指しで編集したファイルだけを並行作業とみなします。Codex・Antigravity の作業フォルダの見張り（`tools/codex_edits.py`）が変化から推測しただけの変更（イベントの `guess`）は、同じフォルダで動く別の会話の編集かもしれないので使いません。シェルで同じファイルを直した場合は見分けられないため、AI が `git diff` で自分の変更だけかを確かめます。

#### 配布版から本体を開発する

配布版のアプリは Git の履歴を持たないため、自動コミットする作業コピーを `data/folders.yaml` で指定します。作業フォルダの登録に `development: true` を付けると、そのフォルダで始めたチャットが対象になります（専用ブランチも同じ）。印の無いフォルダはコミットしません。本体を Git の作業コピーから直接動かしているときは、動いている本体が対象になり、この印は使いません。

#### 専用ブランチを使う

この PC のチャットで、開始フォルダに DayShirube 本体、AI に Claude Code または Codex を選び、［専用ブランチで自動コミット］にチェックを入れて送ります。登録された本体が Git 管理されている場合に使えます。

開始時点の本体のコミットから、ワークスペース配下の `.bridge/chat-worktrees/` にその会話の作業コピーを作ります。続きも同じ作業コピーで実行します。AI が差分の検証を終え、コミット可能と報告したときに、DayShirube が `dayshirube/chat-…` にローカルコミットし、画面にコミット番号を出します。本体への取り込みは別途行います。

### 利用上限で続ける

「設定 › AI」で、利用上限に達した AI ごとに引き継ぎ先を選びます。使い始めの設定はどちらも「自動で引き継がない」です。

- Claude の上限時は Codex または Antigravity、Codex の上限時は Claude Code または Antigravity を選べます。
- 元の依頼と引き継ぎメモは同じ会話・作業フォルダで一度だけ引き継ぎます。Claude Code と Codex の間では画像も渡せます。Antigravity に渡せるのはテキストの依頼です。引き継ぎ先には、実行済みの操作と現在のファイルを確認してから進めるよう伝えます。
- 履歴には切り替えの理由と引き継ぎ先が表示され、その後の発言も同じ AI に届きます。元の AI に戻すときは PC 版の AI メニューを使います。
- 利用上限に達したときに切り替えます。選んだ AI を使えない場合はその時点で止まり、チャットに理由が出ます。

## AI ごとの対応

「AI エージェント」の「スキル」には各手順書と対応するAIが並びます。「ルール・設定」では場所を選んでAIごとの設定を確認できます。

| 機能 | Claude Code | Codex | Antigravity |
|---|---|---|---|
| ルール | `CLAUDE.md` ＋ `.claude/rules/bridge.md` | `AGENTS.md`（上の2つを読むように書いてある） | `AGENTS.md`（Codex と共通。`GEMINI.md` も読む） |
| スキル | `.claude/skills/` ・ `~/.claude/skills/` | `.agents/skills/` ・ `~/.agents/skills/`（中身は同じ。本体の `skills/` へのリンク） | `.agents/skills/`（Codex と共通） |
| 自動の仕掛け（フック） | あり（データのチェック・今日の状況の受け渡しなど） | なし。DayShirube のチャットから使うときは、チャットが代わりに守る（守るファイルに触れたら止める・data/ を書き換えたら返事のあと check・始めに今日の状況を渡す。`docs/harness.md`）。ほかは `AGENTS.md` と `~/.codex/AGENTS.md` に文章で頼む | Codex と同じ |
| 画面のチャット | 使用量のメーター・途中経過の表示 | この PC の記録から使用量を表示（返事は段落ごと） | 返事は途中経過も出る。使用量のメーターは無し |
| AI エージェントタブ（使用量） | `~/.claude` の記録から | 右上で「Codex」に切り替え。`~/.codex/sessions` の記録から（プランの5時間・7日の枠も。この PC の記録だけ） | 右上で「Antigravity」に切り替え。トークンは agy の会話ごとの記録（`conversations/<ID>.db`）から読む。ターミナルで使った分も（読めない会話だけ `.bridge/agy_usage.jsonl`。`tools/agy_stats.py`）。プランの枠は出ない |
| 接続の確認 | 設定 → AI の「AI とのつながり」の「詳細」。CLI の場所・版・ログイン状態と、未ログイン時にターミナルで実行するコマンドを表示 | 同じ（場所・版・ログイン・既定のモデル・状態 DB、「返事のテスト」「ツールのテスト」） | 同じ（場所・版・ログイン＝`agy models` が通るか。「返事のテスト」「ツールのテスト」）。確認: `python3 tools/agy_stats.py status` |
| 作った・直した資料（カード・ツールの行の差分） | Edit・Write の記録から | 返事の始めに作業フォルダの文字のファイルを覚え、コマンド・ファイル変更のたびに見直して差分を作る（`tools/codex_edits.py`。シェルで書き換えても出る。コマンドの外（Codex が考えている間）の変化は数えない。大きいフォルダは上限を超えた分はパスだけ。カードの「± 差分」用に、会話の前の中身と1回ごとの前後を `data/chat_logs/edits/<会話>.json` に残す。途中で Claude と Codex を引き継いだ会話は、両方の記録をまとめて出す＝`tools/chat_edits.py`） | Codex と同じ仕組み（編集のツールとコマンドのたびに作業フォルダを見直す） |
| 画像 | あり | あり（`-i` で渡す） | なし（非対話で渡す方法が無い） |
| 許可 | 「編集と tasks.py だけ」/「おまかせ」 | 作業フォルダとワークスペースに書き込める。ネット接続は許可メニューで選ぶ。範囲外の要求は承認カードで聞く。承認カードでは1回の許可か、同じ操作を起動中に覚える許可を選べる | 「このフォルダとデータの編集・tasks.py・読むだけのコマンド」/「おまかせ（コマンドも可）」。許可の無い操作は止まらずに飛ばされ、チャットに「許可が無いので実行しませんでした」と出る |

## Windows 単体版・WSL で CLI をつなぐ

「はじめに」または「設定 → AI」で接続画面を開くと、CLI の検出、ログイン状態、試す操作を順に確認できます。インストール済みでも CLI が未検出なら、Windows PowerShell で案内された `--version` コマンドを実行し、必要に応じて DayShirube を開き直して［CLI を探し直す］を押します。

Windows 単体版は PATH と各 CLI の標準インストール先を探します。Codex の npm 版はパッケージ内の Windows 用実行ファイルを使います。WSL で動く DayShirube は WSL 側の CLI を使います。 [出典：Codex の Windows インストーラー](https://github.com/openai/codex/blob/main/scripts/install/install.ps1) [出典：Codex の npm 起動処理](https://github.com/openai/codex/blob/main/codex-cli/bin/codex.js) [出典：Claude Code セットアップ](https://code.claude.com/docs/en/setup) [出典：Antigravity CLI のセットアップ](https://antigravity.google/docs/getting-started/?app=antigravity&tab=cli)

Mac・Windows 単体版・WSL の初回セットアップでは、該当行の［ログインを開く］で検出した CLI を別ウィンドウで起動できます。WSL の場合、Windows 側から同じディストリビューションとユーザーのターミナルを開きます。認証は本人がその画面で行います。ログインを確認すると一覧に［接続済み］と表示されます。ウィンドウを開けない場合は、画面のコマンドを同じ環境のターミナルで実行します。 [出典：Microsoft の WSL コマンド](https://learn.microsoft.com/en-us/windows/wsl/basic-commands)

## Claude を使い始める手順

DayShirube は利用者の PC にある公式の Claude Code を呼び出します（`tasks.py` の `15_claude.py`・`16_chat.py`）。

- PC のチャットで「おまかせ（確認が必要な操作は自動で拒否）」を選ぶと、Claude Code を自動判定モードで起動し、その回の起動引数で `permissions.denyInsteadOfPrompting` を有効にします。Claude Code v2.1.319 以降が対応します。 [出典：Claude Code の設定リファレンス](https://code.claude.com/docs/en/settings-reference#permissions-denyinsteadofprompting)
- PC の Claude のチャットで「確認なし（制限なし）」（`allow-all`）を選ぶと、`--permission-mode bypassPermissions` で起動し、DayShirube が既定で付けるサンドボックスも付けません（本人の設定に `sandbox.enabled` があればそれに従います）。選ぶたびに確認を出し、その会話だけに効きます。既定値への保存、スマホからの利用、ほかの AI への引き継ぎはできません（引き継ぎ先は「編集と tasks.py だけ」）。Codex の `unrestricted` と ID を分け、AI を切り替えたときに確認なしが移らないようにしています。鍵のファイルの確認、画面操作の許可、値を伏せる処理、保護したファイルを編集ツールで書き換えるときの拒否は残ります（コマンドからの書き換えは、サンドボックスが無いので止まりません）。外の文章を読んだ記録も残し、別の許可に戻すと送信前の確認が再開します。
- ユーザー設定（`~/.claude/settings.json`）の `permissions.denyInsteadOfPrompting: true` は起動引数で打ち消せず、すべての Claude チャットで承認カードが出なくなります。この設定があると、チャットは画面と AI にその旨を出します（`16_chat.py` の `_claude_user_denies_prompts`）。自動で拒否したいときはユーザー設定ではなく許可メニューで選びます。
- Claude Code のサンドボックス（AI が実行するコマンドの書き込み先を作業フォルダ・ワークスペースなどに絞り、許可していない通信先は確認する）は、Claude Code の既定ではオフです。画面のチャットは、ユーザー・フォルダ・管理者のどの設定にも `sandbox.enabled` が無いときだけ、起動引数の `--settings` でオンにします（`tools/claude_sandbox.py`）。設定ファイルは書き換えず、`true`・`false` のどちらでも本人の指定を優先します。コマンドの自動許可（`autoAllowBashIfSandboxed`）は増やしません。Windows 単体と、`bubblewrap`・`socat` が無い Linux・WSL2 では使えず、これまでどおり制限なしで動きます。ファイルの編集ツール・フック・MCP は対象外で、悪意のある操作を完全に防ぐものではありません。[出典：Bash sandboxing overview](https://code.claude.com/docs/en/sandboxing)
- **承認カードを受け付ける時間**（Claude のチャット）: カードは3分待ちます。Claude Code は MCP の応答を既定では60秒しか待たないので、起動時の `--mcp-config` に3分より長い `timeout` を渡します。裏のコマンドが終わると、Claude Code は返事の完了（`result`）の後も同じプロセスで応答を続けることがあるため、承認と「外の文章」の確認の窓口はプロセスが終わるまで閉じません。
- **管理用のファイルの保護**（`tools/protected_files.py`）: スマホの登録（`.bridge/remote/`）、コード派生の控え（`.bridge/code-forks/`）、拡張の許可の記録（ワークスペースの外）は AI に編集させません。約束（`data/harness.yaml`）とパックの状態（`data/packs.yaml`）は承認カードで聞きます。
  - Claude は編集の禁止・確認の設定と、コマンドの隔離の書き込み禁止で守ります。隔離の中で止まったコマンド（`pack on` など）は、承認を受けて隔離の外で動かします。Windows など隔離が動かない環境では、コマンドからの書き込みは止まりません。
  - Codex は、会計帳簿の保護がオンの Mac でだけ読み取り専用になります。それ以外の Codex と、ほかの AI では、ワークスペースの外にある拡張の許可の記録だけが守られます。
- **承認と保管庫は画面専用**（`tools/screen_caller.py`。Mac）: ヘッダは別のプログラムでも真似できるため、接続元のプログラムを調べ、画面（ブラウザ・DayShirube のアプリ）でなければ 403 で断ります。確認できないときも断ります。
  - 対象は書き込み（POST）: 承認と依頼（`/api/chat`・`/api/bots`）、保管庫（`/api/secrets`・`/api/passwords`）、改造の許可、ターミナル、スマホの登録、設定。承認の代わりに使えるもの（制限なしのチャットを始める、確認をオフにするなど）も含めます。
  - 通すもの: DayShirube 自身（スマホの入口はサーバーの中で動く）、サーバーを起動したプログラムから起動されたもの（アプリ、テストのブラウザ）、`/Applications`・`~/Applications`・`/System` のアプリ。サーバーの子（AI とそのコマンド、ターミナル）、AI の CLI の子、`curl`・Python・Node などは断ります。
  - 影響: ブラウザは「アプリケーション」フォルダに要ります。`tools/remote.py serve` を単独で動かす使い方では、スマホからチャットを送れません（設定の「スマホから開く」なら送れます）。
  - 限界: Windows・Linux は接続元を調べず、これまでのヘッダの検査だけです。AI が本物のブラウザを操作する場合と、許可済みの改造からの呼び出しは防げません。
- **鍵のファイルを読む前の確認**（`tools/key_files.py`）: `.env`・秘密鍵・`.tfvars`・`credentials.json` などを、ファイルを読む道具・検索・コマンドで開くときに確認します。`.env.example` などの見本、公開鍵や証明書だけの `.pem`、Keynote の `.key` は対象外です。
  - Claude: 下の「外の文章」と同じ PreToolUse フックで承認カードを出します。［この会話では許可］はファイルごとに覚えます。「外の文章」の確認をオフにしても働きます。承認カードを出せない依頼と自動拒否のモードでは拒否します。
  - Codex: PreToolUse フック（`tools/codex_key_hook.py`）が PC 内の承認窓口に問い合わせ、カードの答えが出るまでコマンドを待たせます（`tools/codex_key_files.py`）。［この会話では許可］は Claude と同じ場所にファイルごとに覚えます。Codex のフックは「聞く」という返し方に対応せず、失敗してもコマンドが動くため、フック自身が答えを待ち、失敗したら拒否を返します。[出典：Codex Hooks](https://learn.chatgpt.com/docs/hooks)。フックを使えない版、承認カードを出せない依頼、フックが見ていないコマンドは、次の「ほかの AI」と同じ扱いです。
  - ほかの AI: 実行の前に聞けないため、読む操作の開始を検知した時点で返事を止めます（`harness.py` の `ChatGuard.key_file`）。速いコマンドは止める前に終わることがあります。
  - Codex とほかの AI では、本人の発言に「<ファイル名> を読んでよい」だけの行があれば、その回は聞かずに通します。
- **コマンドの出力とファイルの秘密を伏せる**（`tools/output_guard.py`）: AI が実行したコマンドの出力と、Claude が読んだファイル・検索の結果にある秘密を、AI に渡る前に `[REDACTED]` に置き換えます。見分け方はチャットの送信前の確認と同じ `tools/secret_patterns.py` です。出力にはソースコードが多いので、`password: …` のように名前で見分ける形は、値が変数・関数の呼び出し・パス・見本の文字のときは伏せません（`hide_output`）。
  - Claude（macOS・Linux・WSL）: `CLAUDE_CODE_SHELL_PREFIX` に `output_shell.sh` を渡し、AI のコマンドだけを `output_shell.py` で包みます。失敗したコマンドの出力も伏せ、終了コードと中断はそのまま伝えます。画面へのデータと Claude Code の会話の記録にも、伏せたあとの出力だけが残ります。フックと MCP サーバーは包みません。会計帳簿の保護がオンのときは、その包みの内側で動きます。包みを起動できないときは、コマンドを実行しません。
  - Claude（Windows と、本人が `CLAUDE_CODE_SHELL_PREFIX` を設定しているとき）: PostToolUse フック（`output_hook.py`）で置き換えます。Claude Code の制約で、失敗したコマンドの出力は置き換えられません。
  - Codex（macOS・Linux・WSL）: 起動時の環境で `ZDOTDIR` と `BASH_ENV` を `tools/codex_shell/` に向け、zsh・bash が最初に読む設定から、AI のコマンドだけを `output_shell.py` で包みます。動いている途中の出力、端末つき（`tty`）のコマンド、終了コードも扱い、Codex の会話の記録にも伏せたあとの出力が残ります。承認カードに出るコマンドと許可の判定は変わりません。AI のコマンドかどうかは `CODEX_TOOL_CALL_ID` の有無で見分け、Codex が本人のシェルの設定を読むときとフックの実行は包みません。本人の `ZDOTDIR`・`BASH_ENV` は、包む前に元へ戻します。会計帳簿の保護がオンのときは、その `.zshenv` の内側で動きます。
  - Codex のフック: 包みが効かないとき（Windows、ほかのシェル、`shell_environment_policy` で環境を絞っているとき）のために、PostToolUse フックの `block` でも、終わったコマンドの結果を伏せた文に置き換えます。動いている途中の出力には呼ばれません。フックの信頼は起動時の `-c hooks.state` で自分の分だけ渡し、本人の設定とほかのフックの信頼は変えません。信頼の値は Codex の版ごとに1回、空の `CODEX_HOME` で `hooks/list` に聞きます（約1秒）。受け付けない版では、フックなしで動きます。
  - Claude の Read・Grep: PostToolUse フック（`output_hook.py claude`）の `updatedToolOutput` で、結果の形と行番号を保ったまま置き換え、伏せたことを `additionalContext` で伝えます。ノートブックのセルと出力も対象です。画像は対象外です。本人が承認カードで許可した鍵のファイル（`tools/key_files.py`）も伏せます。`.env` 以外では見分けられない形の値がそのまま渡るので、許可の確認は残します。
  - `.env` の値（`tools/env_values.py`）: `.env`・`.env.*`・`*.env`・`.envrc` の値は、項目名に関係なくすべて伏せ、項目名・コメント・行番号だけを残します（コメントにした設定と、複数行の値も）。`.env.example` などの見本は対象外です。コマンドは、文字列に `.env` のファイル名があるときに中身を読み、同じ項目名の行と、値そのもの（6文字以上はどこでも、3〜5文字はその行に値だけがあるとき）を伏せます。ファイルを読めないとき（別の機械など）は `名前=値` の行をすべて、`git` では大文字の `NAME=値` の行も伏せます。`grep -r` のように行頭に `.env` のファイル名が付く行は、コマンドに名前がなくても伏せます。
  - 伏せた印での上書き防止: `Edit`・`Write` が、伏せた値のあるファイルに `[REDACTED]` を新しく書こうとしたら、PreToolUse フック（`chat_outside.Guard` から `output_guard.marks_over_values`）で拒否します。元から `[REDACTED]` という文字があるファイルは、伏せた印と区別できないので止めません。コマンドでの書き込みは見ません。
  - 外部の接続（MCP）: Claude は `updatedToolOutput`、Codex は `block` で、成功した結果を置き換えます（`output_hook.py` の `connector`。MCP のリソースの読み取りも）。JSON は中まで見て、`password` のような項目名でも見分けます。画像はそのままです（Codex で伏せたときは、結果全体が文章に変わります）。引数に `.env` のファイル名があれば、返ってきた `名前=値` をすべて伏せます。続きを読むための印（`nextPageToken`・`syncToken` など）は、AI が使うので伏せません。
  - Claude の bot（定時・手動・別の AI からの依頼・bot との会話・Slack の DM）: 起動の直前に `output_guard.claude_bot` が、チャットと同じ設定と説明を足します。伏せた印での上書きは、`output_hook.py edit` で拒否します。
  - 限界: ほかの AI は対象外です。外部の接続がエラーで返した文には、Claude Code でも Codex でもフックが効かず、そのまま渡ります。Codex の会話の記録には、AI に渡した伏せた結果とは別に、接続が返した元の結果が残ります。チャットに添付したファイルと、編集のあとに Claude Code が自分で差し込むファイルの抜粋には、フックが効きません。知らない形の秘密は見つけられません。
  - 限界: コマンドに名前が出ない読み取り（プログラムが自分で `.env` を開く、フォルダごと検索する）は検知しません。`.env` の値を符号化・分割して出したときも、値として見分けられません。
- **見るだけのコマンドは聞かない**（Claude・Codex のチャットと AI bot。`tools/look_only.py`、PowerShell は `tools/look_powershell.py`）: 変更も送信もしないと言い切れるコマンドは、カードを出さずに通し、「操作・承認」の履歴に「許可 · 見るだけ」と残します（bot には履歴がありません）。
  - 使える文字・プログラム・オプションの一覧に載っているものだけを通す方式です。1つでも外れたらカードを出します（`$( )`・ヒアドキュメント・繰り返し・プログラムの実行・`curl`・`awk`・環境変数の表示など）。
  - 読める場所は、ホームの下の普通のフォルダと Claude の一時フォルダだけです。`~/.ssh` などの隠しフォルダ・`~/Library`・鍵のファイル・秘密らしい名前のファイルは、読むだけでも聞きます。
  - Git は、リポジトリの設定やフックが別のプログラムを動かさないと確かめたときだけ通します。
  - フォルダを探しながらリンクをたどる書き方（`rg -L`・`grep -R`・`diff -r`）は、見せない場所に届くので聞きます。
  - Codex: `/bin/zsh -lc '…'` の中身を取り出して判定します（`tools/codex_chat.py` の `_look`）。通信・追加の権限・別の環境・知らない項目を含む依頼は、コマンドを見ずに聞きます。
  - AI bot（Claude）: 今いるフォルダを、チャットと同じフックで窓口に知らせます（`chat_approve.Folder`）。
  - PowerShell: 引用符の中のワイルドカード、`Get-ChildItem | Select-String` で開かれるファイル、読み取ってよい項目名まで確かめます。オブジェクトを丸ごと出す `select *` やメソッドを呼ぶ書き方は聞きます。
  - Windows の Git Bash は今までどおり聞きます。
  - 止めるとき: Claude は `tools/parts/16_chat.py` と `tools/bots.py` の `look_from`、Codex は `tools/codex_chat.py` の `look=` を外します。
- **外の文章を読んだ会話の確認**（試作。画面の Claude チャットのみ。`preferences.outside_guard` は既定でオン）: Web 検索・ページの閲覧・メールやチャットの読み取り・`curl` などの実行直前に会話に印を付けます。取得に失敗しても印は残ります。印は別の AI への引き継ぎ後も残り、Claude で再開すると確認が働きます。push・PR・公開・データ送信・メールや投稿・制限を外した実行を検出すると「おまかせ」でも承認カードを出し、自動拒否のモードでは拒否します（`tools/chat_outside.py`）。
  - PC の「おまかせ」で［この会話では許可］を押すと、同じ会話で単純な `git push` の送信先名、または単純な `curl` 送信の HTTPS ホストが一致したときに追加の確認を省きます。ブランチ・パス・本文や Git の送信先名に対応する URL の変更は区別しません。連携ツールや制限を外した実行では毎回確認します。記録は `.bridge/chat_outside.json` に直近500会話、参照先は各20件まで。「設定 → AI → 承認の記憶」で全会話の許可を消せます。
  - 仕組み: Claude Code の PreToolUse フック（`tools/chat_outside_hook.py`）が PC 内の承認窓口に問い合わせます。接続できなければ終了コード2で操作を止めます。フック自体の起動失敗や時間切れも止める設定は Claude Code 2.1.295 以降で有効です。[出典：Claude Code Hooks reference](https://code.claude.com/docs/en/hooks#block-the-action-when-a-hook-fails)。印のファイルを編集禁止にし、印が付いた後に設定の書き換えを検出すると確認します。
  - 限界: 送信かどうかはコマンドの文字で見分けるため、プログラムの中の送信は見落とします。ページの URL に情報を載せる持ち出し、添付ファイル・貼り付けた文章・`gh` で読む PR や Issue、画面の外（デスクトップアプリ・ターミナル）や Codex で読んだ分は対象外です。
  - 試験: `DAYSHIRUBE_CLAUDE_E2E=1 python3 tests/test_chat_outside.py` は、実物の Claude Code を「おまかせ」で動かし、外の文章を取得した後に送信を止められるかを確かめます。AI の応答・取得・送信には手元の模擬 API と模擬コマンドを使います。
- 会計の帳簿を守るモード（`tools/journal_owner.py`）は macOS の制限を重ねられないため、既定のサンドボックスがオンならそれに帳簿の保護を足し、判断できないときは既定のほうを外して全体を包みます。
- 探す順: 環境変数 `BRIDGE_CLAUDE_BIN` → PATH → よく入る場所（`~/.local/bin/claude`・`~/.claude/local/claude`・`/opt/homebrew/bin`・`/usr/local/bin`・nvm）→ **Mac の Claude デスクトップアプリに同梱の claude**（`~/Library/Application Support/Claude/claude-code/<版>/<ID>/claude.app/Contents/MacOS/claude`）。
- 同梱版はアプリの更新で場所が変わるので、リンクは作らず毎回いちばん新しい版を探します。デスクトップアプリで一度 Code タブを開くと置かれます。
- 確認: `python3 tools/claude_setup.py status`（場所・版・どこで見つけたか）。画面では設定 → AI の Claude Code の「詳細」。
- 未ログインや期限切れのときは、接続の確認（設定 → AI）に出るコマンドをターミナルで実行します。PATH にある版なら `claude auth login` です。Claude Code の公式手順で本人のアカウントにログインし、DayShirube に戻って送信し直します。
- 利用量は本人の Claude 契約または本人が設定した API の契約に計上されます。[出典：Claude Code の法務・コンプライアンス](https://code.claude.com/docs/en/legal-and-compliance)
- Claude Code の回答に含まれる事実は、使う前に元の資料などで確認してください。[出典：Anthropic 商用利用規約 D.3](https://www.anthropic.com/legal/commercial-terms)

### CLI の更新

DayShirube は CLI を裏で動かすので、CLI がターミナルに出す更新の知らせは本人に見えません。代わりに `tools/cli_updates.py` が1日1回、npm の公開情報（`registry.npmjs.org`。送るのはパッケージ名だけ）と手元の版を比べます。押すまで更新はしません。

| 入れ方 | ［今すぐ更新］がすること |
|---|---|
| Claude・ChatGPT のデスクトップアプリに同梱 | アプリを開く（更新はアプリが行う） |
| Homebrew ／ npm ／ WinGet（Claude Code） | `brew upgrade` ／ 同じ場所へ `npm install -g` ／ `winget upgrade` |
| DayShirube が入れた Codex（Linux・WSL） | 確かめた版（`codex_setup.PINNED`）を入れる。比べる相手もこの版 |
| そのほか（公式インストーラ・Antigravity） | CLI 自身の `update` |

- 次の版が出てから7日たっても古いままなら、設定 → AI に印を付け、ベルに知らせます。知らせは手元の版ごとに1回です。接続の引き出しには7日を待たずに出します。
- Claude Code が `MINIMUM`（2.1.319。「おまかせ」の自動拒否に要る版）より古いときは、すぐに「更新が必要」と出します。この版に頼る機能を増やしたら `MINIMUM` も上げます。
- Antigravity は公開された版の一覧が無いので比べません。CLI が起動時に自分で更新し、引き出しの［更新を確かめる］でも確かめられます。
- ［すべて更新］（`POST /api/cli-updates` に `{all: true}`）は、その場で公開の版を調べ直し、新しい版があるものと Antigravity の更新を始めます。使用中の CLI は飛ばし、理由を行に出します。更新の実行は1つずつです（Homebrew・npm の衝突を避けるため）。
- その CLI を使うチャットが動いている間は更新しません。更新の操作はこの PC の画面からだけです。失敗したときは、理由と手で実行するコマンドを出します。

### Claude Code のアカウントを追加する

1. PC の「設定 → AI」の Claude Code のカードで「アカウントを追加」を押し、接続名を入力します。名前の変更と外すのは、その行の「詳細」から。
2. 表示されたコマンド（`CLAUDE_CONFIG_DIR=<接続の設定フォルダ> claude auth login`）をターミナルに貼り、使いたい Claude アカウントでログインします。「ログインを確かめる」で接続を確かめます。
3. 新規チャットの AI メニューで「Claude Code（仕事用）」など、登録した接続を選びます。「Claude」は既定（`~/.claude`）の接続です。会話を再開すると、開始時に使った接続で続けます。

追加した接続は、この PC の `~/.local/share/bridge/claude-accounts/<ID>/` を設定フォルダ（`CLAUDE_CONFIG_DIR`）にして、ログイン・設定・会話記録を接続ごとに分けます（`tools/claude_accounts.py`）。起動するときは `ANTHROPIC_API_KEY` などの環境変数を外し、既定のアカウントや API キーに計上されないようにします。一覧はワークスペースの `.bridge/claude-accounts.json`、使用量の上限の控えは `.bridge/<ID>_limits.json`。利用状況は接続を選んで確認します。外すと、その接続の設定フォルダ（ログインと会話の記録）を消します。
- 追加した接続も既定と同じように使えます: 利用上限に達したときの自動の引き継ぎ（設定 → AI の「Claude の利用上限に達したとき」に従う。`16_chat.py` の `chat_provider`）・「この会話の変更」（`tools/ai_edits.py` が会話の記録のある設定フォルダを探す）・今日とふりかえりの実績の列（`tools/activity.py` の `accounts`。追加した Codex 接続も読む）。
- 送る前のログインの判定は、設定フォルダの `.claude.json` に `oauthAccount` があるかで見る目安です（CLI は呼ばない）。「詳細」は `claude auth status` で確かめます。

## Codex を使い始める手順

Mac の「会話を保存せず試す」は、App Server で一時会話を初期化してから短い返答を確認します。管理設定の同期に失敗した場合は、チャットと接続確認に［サーバーを再起動］が出ます。

画面から送った Codex のチャットは、既存のセッションも Codex App Server の標準入出力で動かします。Codex が許可を求めたコマンド・編集は、PC または登録済みスマホで承認できます。［許可］はその問い合わせの1回に適用され、［拒否］または3分経過で拒否を返します。無人の依頼処理は従来の `codex exec --json` で動きます。[出典：Codex App Server の承認仕様](https://learn.chatgpt.com/docs/app-server#approvals)

Mac アプリのチャットから外部サイトを扱うときは、デスクトップのブラウザ接続を必要としない右パネルの Web を使えます。ローカルの `dayshirube_screen` で `web-open` に HTTPS の URL、`web-look` にオリジン（例は `https://example.org`）を渡します。`web-fill` と `web-review` は、同じオリジンと直近の読み取りで得た番号・表示名を使います。対象サイト・項目・入力値をカードで提示し、許可されるまで実行しません。開く・入力・強調は操作ごと、読むのはサイトと依頼ごとに1回です（開く許可に、その依頼の間の読み取りも含む）。本人が別の会話や別のアプリにいる間も、開く・読む・入力は裏で進みます。場所の強調は、本人がその会話を開くまで待ちます。ログインとボタン操作は本人が行います。
OpenAI Platform のキー発行画面を開く要求には、チャットで1回限りの承認が出ます。発行フォームを表示できないときは、案内された公式ページで本人が発行できます。キーの値はチャットに貼らず、利用先の保管機能を使います。署名や公証で通常のログイン環境が必要なときは、失敗した操作と確認済みの範囲を含む引き継ぎ文が返ります。[出典：OpenAI API キーの管理](https://help.openai.com/en/articles/4936850-where-do-i-find-my-openai-api-key)

PC・スマホ版の Codex チャットでは、入力欄の稲妻で［既定］［標準］［高速］を選べます。［既定］は DayShirube の「設定 → AI」の値を使い、初期値は［標準］です。選択した速度は次の送信の `turn/start` に `serviceTierForTurn` で渡します。高速の提供条件と利用枠の消費は、モデル・契約に従います。[出典：Codex App Server](https://learn.chatgpt.com/docs/app-server#start-a-turn) [出典：Codex の速度設定](https://learn.chatgpt.com/docs/agent-configuration/speed)

1. Codex CLI（公式の単体版）を入れ、リンクを作り、ログインします（`/setup` 済みの人も一度だけ実行）。
   ```bash
   python3 tools/setup.py <ワークスペースのパス> --link --install-codex
   codex login              # ChatGPT のプラン、または API キーでログイン
   python3 tools/codex_setup.py status   # 場所・版・ログイン・状態 DB を確認
   ```
   - 入れるのは GitHub の公式リリースの Linux 版（`codex` と、同じ版の `codex-code-mode-host`）。公開されている SHA-256 と照らし合わせてから `~/.local/opt/codex/<版>/` に置き、`~/.local/bin/codex` をそこへのリンクにします。版は DayShirube で確かめた `codex_setup.PINNED`（最新にするときは `--install-codex latest`）。
   - npm 版にしない理由: WSL では Windows 側の npm 版 `codex`（`/mnt/c/...`）が先に見つかり、Linux に node が無いと動きません。DayShirube は `/mnt/` の下の codex を使いません。
   - 状態 DB を分ける理由: Codex のデスクトップアプリと状態 DB（`state_*.sqlite`）を共有すると、版の違いで移行に失敗し（`migration … was previously applied but has been modified`）、会話の再開ができないことがあります。DayShirube が入れた単体版には `-c sqlite_home=~/.local/share/bridge/codex-state` を渡します。デスクトップアプリ側の DB には触りません。初回は履歴の索引を作るので、最初の返事に時間がかかることがあります。
   - 議事録の整理などツールを使う依頼には `codex-code-mode-host` が要ります（テキストの返事だけ試して OK でも、ツールが動かないことがある）。確かめるときは「README.md を読んで1行で要約して」のようにファイルを読ませてみます。
   - ワークスペースに `.agents/skills`（本体の `skills/` へのリンク）を作ります。
   - `~/.agents/skills/bridge-log` と、`~/.codex/AGENTS.md` の DayShirube の案内を足します。
   - ワークスペースに `AGENTS.md` が無ければ、`template/workspace/AGENTS.md` を写してください。
3. 編集モードのサービスを再起動し、チャットの AI の欄で「Codex」を選びます。
   ```bash
   systemctl --user restart bridge-serve   # 画面に Codex が出るようにする（PATH を読み直すため。コードの変更だけなら自動で起動し直す）
   ```

### Codex のアカウントを追加する

1. PC の「設定 → AI」の Codex のカードで「アカウントを追加」を押し、接続名を入力します。名前の変更と外すのは、その行の「詳細」から。
2. 表示されたコマンドをターミナルに貼り、使いたい ChatGPT アカウントで公式 CLI にログインします。「ログイン状態を確認」で接続を確かめます。
3. 新規チャットの AI メニューで「Codex（仕事用）」など、登録した接続を選びます。「Codex」はシステム既定の接続です。通常の再開では会話に記録された接続を使います。

追加した接続は、この PC の `~/.local/share/bridge/codex-accounts/` に認証・設定・会話記録・状態 DB を接続ごとに持ちます。接続名と ID の一覧はワークスペースの `.bridge/codex-accounts.json` に保存します。利用状況は接続を選んで確認します。「プラン・集計範囲」には各接続の契約区分と、使用量の記録にあるプラン名を表示します。

## DayShirube AI（個人の OpenAI API キーと Cloud）

決定の経緯を尋ねると、秘書は当時の理由と最新の方針を、記録の日付・出典とともに答えます。解除条件や実施状況についても、確認できた記録を使います。たとえば会議で実施日だけを決めた場合、回答で確認できるのはその予定までです。

同じ案件で午前と午後の決議が食い違うときは、それぞれの時刻と内容を示します。午後の議事録が午前の決議に触れておらず、ほかに優先関係を示す資料もなければ、午後の決議が記録上の最新で、午前の決議の扱いは未確認だと答えます。取り消しを明記した決議があれば、その出典を添えて現方針を説明します。

確定議事録と、後日書かれた同じ会議の出席者メモが食い違う場合は、議事録に基づく現方針を先に示し、メモとの相違と両方の出典を添えます。正式な訂正や、その後の変更決議が確認できた場合は、その内容を現方針に反映します。

個人の OpenAI API キーを読めない場合、接続済みの PC では Cloud 経由で続けます。Cloud ではモデル・指示・道具の定義を入口が決めます（`agent_step`、`gpt-6-luna`）。どちらの接続も同じ道具（`tools/bridge_ai_agent.py`）を使い、ファイルを読む・書く・`tasks.py` を動かすのはこの PC。書き換えたあとの check → html → sync も PC が自動で回す。PDF・Word・Excel・PowerPoint は、読む道具が中の文字だけを取り出して渡す（`tools/doc_text.py`。PDF は macOS の PDFKit、ほかの OS は pdftotext。中の図・スキャンした PDF は読めない）。PNG・JPEG は画像として AI に渡す（`tools/agent_images.py`。長い辺 1600px・1枚 180,000 文字までに縮め、会話に残すのは直近2枚。`drawio png`・`doc shot` が書く一時フォルダの PNG も読める）。図を作ったら画像にして見て直す。スキルは本体の `skills/` とワークスペースのものに加え、`skills-global/` の資料作成（`doc-writing`）・図（`drawio`）も使う。許可が「データの変更は確認」のときは、ファイルの書き換えと `tasks.py` のデータを変えるコマンドの前に承認カードで聞き（読むだけのコマンドは聞かない。拒否すると変更せずに続ける。承認カードを出せない依頼では変更しない）、「おまかせ」は聞かずに変える。Cloud は1依頼は呼び出し24回・$0.10・ウェブ検索3回まで、1日の依頼は試用30回・有料200回まで。入口が古い版のときは1回の呼び出しで答える。AI が読んだワークスペースの内容は中継を通って OpenAI に送られる（保存しない設定）。評価は `tests/bridge_ai_eval/`（ワークスペースの一時複製で依頼を流して採点。`--compare-to claude` で同じ依頼を Claude Code にもさせ、その仕事を手本に並べて比べる採点も付く。ランナー `agent-haiku`・`agent-sonnet` は同じループを Claude の Messages API で動かす実験用で、`tools/claude_api.py` が項目と応答を変換する。認証は `ant auth login` か ANTHROPIC_API_KEY。Cloud の中継は OpenAI のみ）。 朝の確認はタスクサマリと日誌を中継に送り、時間割を下書きする。「今なにする？」は個人キーがあれば本人契約を使い、キーがない連携済みPCでは候補とサマリを中継に送る。

**Claude API（開発版のみ）**: DayShirube Dev のチャットでは「Claude API」も選べる（`tools/claude_api_chat.py`。見分けは、見本のワークスペースの親フォルダにある `.dayshirube-dev`）。上の道具つきエージェントのループを、本人の Anthropic API アカウントで動かす従量課金の接続。認証は ANTHROPIC_API_KEY、無ければ `ant auth login` のサインイン。モデルは Opus 5.5（既定）・Sonnet 5.5・Haiku 5.5。許可は「データの変更は確認」と「おまかせ」。画像は渡せない。普段のワークスペースと配布版には出ない。開発版の保管庫に OpenAI のキーが無ければ、Codex（API キー）のログインのキーを使う。依頼は先に振り分ける（OpenAI の Decisions API。使えるキーが無ければ Haiku が判定）: 軽い質問はタスクのサマリだけを添えた1回の呼び出し（モデル未指定なら Haiku）、タスクの追加・変更はルールの基本と記録の章だけで道具を回し、ほかはいつものルールで回す。

有料プラン（こちらで AI の代金を払う形）の試作で、原価を測るための口です。ChatGPT のプランの Codex とは別の AI「DayShirube AI」としてチャットと AI エージェントタブに出ます。モデルは `data/profile.yaml` の `agents.codex-api.models`（例: `gpt-6.1-terra`・`gpt-6-luna`）。

1. OpenAI のサイトで API キーを作り、使いすぎないよう月の上限（予算）を決めておきます。
2. 画面のメモ帳にキーを貼ります。自動で秘密の保管庫に移ります（名前は `openai-api` にしておくと確実。無ければ OpenAI のキーのうち名前に open を含む、いちばん新しく保管したものを使う）。
3. チャットの AI の欄で「DayShirube AI」を選びます。作業のモデルは既定で `gpt-6.1-terra` です。`data/profile.yaml` の `agents.codex-api.models` に登録した、道具を使える OpenAI モデルをチャットで選べます。PC の予算目安に達すると `gpt-6-luna` で続けます。
4. 「AI エージェント → DayShirube AI」と「設定 → プランと利用状況」で費用を確認できます。作業途中で止まったときも、取得できた使用量と費用を記録します。単価は `tools/codex_api.py` の `PRICES` と `agents.codex-api.prices`（`モデル: [入力, キャッシュ読み込み, 書き込み, 出力]`）を使います。単価が分からない場合は「単価不明」と表示し、集計額から除きます。以前の Codex（API キー）の利用記録も集計します。

作業ではファイルの読み書きと DayShirube のコマンドが使えます。任意のコマンドの実行やテストは Codex または Claude Code に頼みます。相対パスはワークスペース、作業フォルダの順に探します。新しい相対パスのファイルはワークスペースに作ります。

メモ・文字起こし・見積書をもとに作る資料は新しいファイルへ保存します。比較表に載せる金額・日付・番号は、参照した資料ごとに照合します。評価では、利用上限などで実行が完了しなかった回答を採点と手本比較の対象から外し、有効件数を表示します。

### 決まった仕事を「1回で済ませる」試作

AI に何度もファイルを読みに行かせる代わりに、DayShirube がデータ（`tasks.py summary`・今日と前の日誌）とルール（時間割の組み方・daily の書式）を先に集め、OpenAI の API を1回だけ呼びます（`tools/oneshot.py`）。今は朝の計画だけ。結果は比べるための下書きで、`data/daily/` には書きません。

```bash
python3 tools/oneshot.py morning --model gpt-6-luna      # 朝の計画（既定は gpt-6-luna）。結果は .bridge/oneshot/
python3 tools/oneshot.py list                            # 今までの結果と代金
```

- 使った量は `.bridge/oneshot_usage.jsonl` に残し、AI エージェントタブの DayShirube AI の一覧にも「朝の計画（1回で済ませる試作）」として出します。
- Responses API の応答は `store: false` でアプリケーション状態への保存を無効にします。OpenAI の不正利用監視ログには、入力や出力が標準で最大30日保存されることがあります。[出典：OpenAI API のデータ保持](https://developers.openai.com/api/docs/guides/your-data)
- 2026-11-29 の試し: 入力 約3,200 トークンで、Luna 約 $0.002（21秒）・Terra 約 $0.011（16秒）。

### DayShirube AI を使わないワークスペース

会社の業務など、外部の AI（OpenAI）にデータを送りたくないワークスペースでは、画面の「設定」で DayShirube AI を「使わない」にします（`data/profile.yaml` の `bridge_ai: false` を書く）。

- チャットから DayShirube AI と Codex（API キー）が消え、AI エージェントタブにも出ません（続きの会話を送ろうとしても止まる）。
- 今日の「今なにする？」は、AI を使わずルールだけで選びます（`decide.rule_pick`。待ちのタスクは外す）。
- Claude Code・Codex（ChatGPT のプラン）・Antigravity は、それぞれの契約のまま使えます。

### 使える量の枠

DayShirube AI の Cloud チャットでは、稲妻の速度メニューから［高速］を選べます。高速は Cloud の対応版が必要です。GPT‑6 Luna の高速単価で利用枠を予約し、OpenAI が実際に処理した速度の単価で精算します。高速のモデル単価は標準の2倍です。[出典：GPT‑6 Luna の料金](https://developers.openai.com/api/docs/models/gpt-6-luna)

招待βのCloud中継では、同じアカウントのPCが1つの試用枠を共有します。dev の枠は初回から14日・原価合計0.50米ドルです。チャット・朝の計画・「今なにする？」の依頼が残枠に収まらないときや、試用期限の後は、AIを呼ぶ前に停止します。

AI または AI ＋ Cloud の契約で使う残高は「設定 → プランと利用状況」で確認できます。アカウントに付与された枠、付与分の残りと期限、追加購入分の残りと次の期限を米ドルの API 原価で表示します。同じアカウントの PC はこの残高を共有します。設定画面には、この PC のチャットが個人 API キーとプラン枠のどちらを使うかも表示します。

- テスト条件は契約期間ごとに $5 分、追加は1回500円で $1.50 分です。表示する金額は接続先の Cloud が返します。
- 中継は契約分、追加購入分の順に消費します。契約分は Stripe の契約期間で更新し、追加購入分は購入から6か月まで次の期間にも使え、期限の近いものから使います。依頼に必要な残高が足りないときは処理を止めます。
- 追加購入を受け付けているときは「AI利用枠を追加購入」から Cloud の購入画面を開きます。対象アカウントと金額を確認して Stripe で支払うと、入金確認後に残高が増えます。
- 個人 API キーでの利用は、この PC の予算目安（`bridge_ai_quota.monthly_usd`）と用途別の推定原価に反映します。予算に達するとチャットは軽量モデルを使います。PC で予算目安を増やす操作では契約の残高は変わりません。

### DayShirube AI（振り分けて、安く済むものは1回で）

チャットの AI「DayShirube AI」は、依頼ごとに Decisions API で行き先を選び、安く済むものは1回の呼び出しで、それ以外だけエージェントで動かします（`tools/bridge_ai.py`、アダプタは `agents.BridgeAI`）。個人の OpenAI API キーを保管するか、Cloud に接続すると選べます。

```mermaid
flowchart TD
  A["&nbsp;チャットの依頼&nbsp;"] --> B["&nbsp;Decisions API で行き先を選ぶ&nbsp;"]
  B -->|朝の計画| C["&nbsp;1回で計画の下書き（Terra）&nbsp;"]
  B -->|軽い質問| D["&nbsp;1回で答える（Terra）&nbsp;"]
  B -->|それ以外・自信 0.7 未満| E["&nbsp;DayShirube AI の道具で作業&nbsp;"]
```

- チャットには「振り分け」の行（行き先と確信度）が出ます。朝の計画は下書きで、日誌には書きません（「この計画で日誌に保存して」と頼むとエージェントが書く）。
- 軽い質問には、タスクのサマリと直前のやり取りを添えて答えます。ファイルは読めないので、調べ物が要るときはそう答えます。
- 会話と道具のやり取りは `.bridge/bridge_ai/<会話>.json` に記録します。以前 Codex に渡した会話を初めて自身の道具で再開するときは、直前のやり取りの要約を添えます。
- 1回で済ませる処理は既定で Terra を使います。処理に失敗した場合は自身の道具で続けます。
- 2026-11-29 の試し（同じ会話で3回）: 朝の計画 約 $0.009・軽い質問 約 $0.004・ファイルを読む作業（Codex・Luna）約 $0.003。振り分けは1回 約 $0.00003。

### Decisions API（選ぶだけの判断）

OpenAI の Decisions API（`POST /v1/decisions`、モデルは `gpt-6-luna` だけ）は、用意した選択肢から1つを選ぶだけの API です。文章を書かせないので速く（1秒以内）、出力の代金がかかりません（入力 $0.10／100万トークン）。`tools/decide.py` から使います。

- **今なにする？**（今日の画面）: 終わっていないタスク（最大250）と「休む」から1つ選ぶ。`/api/decide`。
- **Codex のモデルのおまかせ**　個人キーでの判定は、短い依頼でも選ばれるスキルの工程を含めて深さを見積もる。接続先によらず、前回の深さと合わせた後に `tools/chat_plan.py` の `codex_plan` が端末内で再確認する。軽い判定でも、並列作業、複数のスキル、毎日のトレンドなどの所定の手順、工程をつなぐ表現、複数項目のリスト、「続けて」などに該当すると標準に上げる。補正時は `.bridge/chat_plan_log.jsonl` の `how` が `workflow` になり、次の自動選択に補正後の深さが残る。既定は軽い依頼が Terra、標準と深い依頼が Sol。`agents.codex.auto` に設定したモデルと手動指定を優先する。返信専用モードは補正しない。
- **チャットの振り分け**（DayShirube AI）: 依頼を「朝の計画・棚卸・メモ・タスクの変更・軽い質問・本格的な作業」に振り分ける（`decide.route`）。
- **スキルの選択**（どの AI のチャットでも。設定の `skill_pick` がオンのとき）: 依頼の文と、その場所で使えるスキルの名前・説明（本文は送らない）から、合うものを 0〜2 個選び、システムの指示に「まずこれを読んで」と足す。合うものが無ければ渡さない。失敗・4秒を超えたら渡さずに進む（`tools/skill_pick.py`。選んだ記録は `.bridge/skill_picks.jsonl`。依頼の先頭120字を含むので、Mac・Linux では追記・整理の前にファイルの権限を 0600 にし、設定できない場合は追記しない。30日を過ぎた行は設定のオン・オフに関係なく1日1回消す）。Cloud に接続済みなら、どの AI のチャットでも Cloud の `skill_pick` で選び、試用枠・利用枠に計上する。未接続なら個人の OpenAI API キーを使う。Cloud の自動選択に失敗した場合も、チャットは続く。Cloud 経由で DayShirube AI にスキルを選ぶときの候補は、本体の `skills`・`skills-global` とワークスペースの `skills`。Claude・Codex の候補はその場所で使えるスキル。本体のルートで作業する場合だけ、Claude・Codex・Antigravity は各 AI のフォルダ固有候補の次、個人用候補の前に本体の `skills/` も検索する。選択・手順書の受け渡し・測定では同じ順序を使う。「続けて」「はい、お願いします」など相づちだけの返事は選ばず、記録もしない。チャットの「スキルの選択」は、選んだときと失敗したときだけ出す。
  - Claude は作業場所の `.claude/skills` と接続の設定フォルダ、Codex は作業場所とユーザーの `.agents/skills` と接続の `CODEX_HOME/skills`、Antigravity は両方の `.agents/skills` を参照する。作業場所の同名手順書を優先する。DayShirube AI は自身のスキル一覧を使う。
  - 選択先には手順書の場所を送らない。選択後に候補とファイルの存在を確かめ、ローカル AI の新規・再開時の指示にだけ手順書の場所を添える。利用上限で別の AI に引き継ぐときは元の AI 用の案内を再送しない。効果測定の版も同じ参照順で特定する。
- **会話の道具の絞り込み**（Claude Code のチャット。`skill_pick` がオンのとき）: スキルを選ぶのと同じ1回の呼び出しで、Cloud の `chat_plan` に「道具」（standard／parallel）と「外部の接続」（off／on）も選ばせる。standard なら `--disallowedTools` に Agent・Workflow（毎回約1.3万トークン）を足し、off なら環境変数 `ENABLE_CLAUDEAI_MCP_SERVERS=false` で claude.ai につないだ接続（メール・カレンダー・Slack など）だけを外す。このコンピューターの Claude Code に登録した MCP・プラグインの MCP・承認カードの MCP は残る。ワークスペースで毎回読む量が約4.5万→約3万トークンになる。外したものはシステムの指示で AI に伝え、要るなら一言言わせる。同じ会話の途中では外さない（道具の一覧はキャッシュの先頭なので、外すとキャッシュを全部書き直すことになる。足すのはよい）。選んだ構成は `.bridge/chat_plans.json`（会話ごと）と `.bridge/chat_plan_log.jsonl` に残す。入口が `chat_plan` に対応していない・失敗したときは、スキルだけ選んで全部の道具で動かす（`tools/chat_plan.py`）。同じ呼び出しで「深さ」（light／standard／deep）も選び、チャットのモデルが **おまかせ**（`auto`）のときだけ使う: light・standard＝Sonnet・medium、deep＝Opus・high（会話で深さを選んでいればそれを優先）。Codex の **おまかせ** も同じ選択の深さだけを使い、light＝Terra・medium、standard・deep＝Sol・medium（名前は `profile.yaml` の `agents.codex.auto` で深さごとに変えられる。例 `{light: gpt-6.1-terra, deep: {model: gpt-6.2-sol, effort: high}}`）。どちらも会話の途中で軽いほうへは戻さない。同じ会話では軽いほうへ戻さない（モデルを替えるとキャッシュが作り直しになる）。選べなかったときは standard。チャットに「モデルの選択（おまかせ）」と出す。
- **新しいスキルの案**（設定の `skill_seed` がオンのとき。`skill_pick` も必要）: 週に1回、`.bridge/skill_picks.jsonl` の合うスキルが無かった依頼（30日分・相づちを除く・前回送った分より後）を作業フォルダごとにまとめ、3件以上あれば依頼の文（先頭120字・日付。多いときは日ごとに均等に最大200件）と、その場所で使えるスキルの名前・説明を Claude Code（sonnet・ツールなし）に送る。同じ種類の作業を別々の機会（同じ日のひと続きのやり取りは1回）に3回以上頼まれていれば、SKILL.md の下書きを最大2件作り `.bridge/skill_seeds/` に置く（`tools/skill_seed.py`）。「スキルを育てる」に「新しいスキルの案」として出し、「スキルにする」で置き場所に追加する（ワークスペースで出た依頼は `skills/`、登録した作業フォルダは `.claude/skills/`、それ以外（本体のフォルダを含む）はユーザー共通の `skills-user/`。リンクも張り直す）。「見送る」とその名前は次から案にしない（`.bridge/skill_seed_state.json`）。
- **会話の中での提案**（`skill_grow` か `skill_seed` がオンのとき）: スキルを使わずに段取りのある作業を終えたら、AI が「この進め方をスキルにしますか」と一言添える。頼まれたら AI が下書きを書き、`tasks.py skill new <名前> --from <下書き> [--scope user|workspace|<フォルダ>]` で登録する（既定の置き場所は今のフォルダに合わせる。上と同じ）。
- DayShirube AI のチャットで個人の API キーの認証が拒否され、DayShirube Cloud が接続済みなら、返答を Cloud 経由で続けます。PC とスマホのチャットでは、送信後にスキルの自動選択に使った接続先と結果を表示します。
- 使った量は `.bridge/oneshot_usage.jsonl` に残し、AI エージェントタブの DayShirube AI に出す。
- 2026-11-29 の試し: 次のタスク選び 約2,000トークン・0.3秒・約 $0.0003。振り分け 約230トークン・0.23秒・約 $0.00002（6問とも妥当）。2026-11-30 のスキルの選択: 15個から 0.2〜0.6秒・約 $0.0002（デバッグ・朝の計画・文面・図・Jira・学び・記録・雑談の8問とも妥当）。

### dev Gateway の秘書品質を定期確認する

`tests/bridge_ai_eval/secretary_probe.py` は、配備済みの dev Gateway で、架空のタスク集計・日誌の補正と、決議の根拠を読み分ける4件の計6件を毎回確認します。決議の4件では、確定議事録と出席者メモが食い違う場合、さらに正式な訂正通知がある場合を、公開承認・延期の両方向で試します。当日の決議、担当者メモの内容、現方針を、それぞれの根拠の日付・ファイル名と組にしてJSONで採点します。書き込み承認要求や業務ファイルの変更も不合格になります。接続済みのワークスペースは dev の認証にだけ使います。結果・期待値・分かる範囲の料金を指定先に日時付き JSON で残し、不一致があれば終了コード1、接続を取得できなければ2で終了します。Gateway の試験アカウントの利用枠を使います。

```sh
python3 tests/bridge_ai_eval/secretary_probe.py --workspace <dev接続済みワークスペース> --out <評価結果のフォルダ>
```

配備後に手動で1回実行し、結果を確認してから定期実行を登録します。Mac では同じコマンドに `--plist <出力先>/com.dayshirube.secretary-eval.plist` を付けると、毎週月曜10:00（Mac の現地時刻）の LaunchAgent を生成できます。ファイルを `~/Library/LaunchAgents/` に置き、`launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.dayshirube.secretary-eval.plist` を通常のターミナルで実行します。ログインしている Mac と dev 接続が必要です。停止は `launchctl bootout gui/$(id -u)/com.dayshirube.secretary-eval` です。

失敗が続く場合は JSON の回答と期待値を比べ、事実の抽出は道具、作業手順はスキル、共通の判断は CORE で見直します。変更後は手動で同じ6件を実行し、追加の依頼でも確かめます。

## Antigravity を使い始める手順

Antigravity CLI（`agy`）は Google の Gemini CLI の後継です（2026-06-18 から、Google AI Pro・Ultra と無料の人は Gemini CLI が使えなくなった）。Google アカウントの無料枠・Google AI Plus / Pro / Ultra で動きます（Google Workspace のプランには含まれない）。

Antigravity で接続を追加する場合は、Google Cloud の対応プロジェクトと [Google Cloud CLI](https://docs.cloud.google.com/sdk/docs/install-sdk) を用意します。設定の［AI → アカウントを追加］で接続名とプロジェクト ID を入力し、表示されたコマンドをターミナルで実行します。詳細画面でログインを確かめてから、新規チャットで接続名を選びます。会話を再開するときもその接続を使います。個人向け Google OAuth は既定の Antigravity 接続で使います。追加接続では [Google Cloud の ADC](https://antigravity.google/docs/install/?tab=cli#application-default-credentials-adc) を使うため、課金と権限は指定したプロジェクトに従います。

接続の追加・名前変更・解除の処理は `tools/agent_accounts.py` に共通化しています。新しい AI は、接続ごとの認証方法・保存先・確認方法を実装して `stores()` に登録します。追加接続で必要な入力欄はストアから画面に渡します。チャットの既定値には元の AI の設定を使い、会話には追加した接続の ID を保存します。

1. 入れて、一度起動してログインします。
   ```bash
   curl -fsSL https://antigravity.google/cli/install.sh | bash
   agy        # 利用規約の画面 → Google アカウントでログイン → /exit
   ```
   - `~/.local/bin` が PATH に無いと言われたら、`echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc` を足します。DayShirube は PATH に無くても `~/.local/bin/agy` を探します。
   - 利用規約の画面の「Interactions data を Google に提供する」のチェックは、仕事の内容を送るので外しておくのがおすすめです（Enter で切り替え → ↓ で Done → Enter）。
2. `python3 tools/setup.py <ワークスペース> --link` をもう一度実行します。`~/.gemini/GEMINI.md`（どのフォルダでも読むルール）に、Codex と同じ DayShirube の案内を足します（作業フォルダで話しかけると、そのフォルダのタスクを自分で見に行く）。
3. チャットの AI の欄で「Antigravity」を選びます。ルールは `AGENTS.md`、スキルは `.agents/skills/` を Codex と共通で使います。

仕組み:
- `agy -p <依頼> --output-format stream-json --mode accept-edits --settings <許可>` を作業フォルダで動かします。続きは `--conversation <ID>`（`init` の `conversation_id`）。
- 非対話では許可を聞けないので、許可の規則（`permissions.allow`）を毎回 `--settings` で渡します（`~/.gemini/antigravity-cli/settings.json` は書き換えない）。書ける場所は作業フォルダとワークスペース。規則は前方一致（`command(ls)` で `ls -la` も通る）。
- 安全側の許可には、`~/.gemini/GEMINI.md` の案内が使う `python3 "<本体>/tools/tasks.py"` も入れています。
- ワークスペースは `--add-dir` で足します。コマンドは最後に足したフォルダで動くので、作業フォルダを最後にもう一度足します（1.5.20 で確認）。
- 出力は `init`・`step_update`（`step_type` が `agent_response` なら文章の差分 `text_delta`、`tool` ならツール。`state` は ACTIVE・DONE・ERROR）・`result`（`status`・`usage`・飛ばした操作の `denied_actions`）。

## 新しい AI をつなぐ（開発者向け）

1. `tools/agents.py` に `Agent` の子クラスを作ります。
   - `cmd`（コマンド名）・`label`・`models`・`modes`・`images` を決めます。
   - 考える深さを選べる AI は `efforts` を決め、`argv()` で `effort=` を受け取ります（画面の「深さ」に出る）。
   - `argv()`: 新しい会話と続きのコマンドを組み立てます。書ける場所はワークスペースと今のフォルダに絞ります。
   - `parse()`: 出力の1行を、ファイル冒頭に書いた共通のイベントに直します。会話の ID は `init` で返します。
   - 変更の中身を出さない AI は `watch_edits = True` にし、`edit_point()` で「どの行で作業フォルダを見直すか」を返すと、Codex と同じ仕組みで差分が出ます。
2. `AGENTS` に登録します。画面のチャットに自動で出ます（コマンドが見つからなければ「未インストール」）。
3. その AI が読むルールのファイル・スキルの場所に、`setup.py` でリンクや案内を足します。

### AI の値は手元で確かめる

キャッシュの期限・読める上限・深さの段階は、AI の版やプランで変わります。資料や覚えではなく、手元の記録とコマンドで確かめます。

| 知りたいこと | Claude Code | Codex |
|---|---|---|
| キャッシュの期限 | 会話の記録（`~/.claude/projects/*/<ID>.jsonl`）の `usage.cache_creation` が `ephemeral_1h` か `ephemeral_5m` か | 記録に残らない。`cached_input_tokens` ÷ `input_tokens` で効いた割合だけ分かる |
| 読める上限 | 過去の記録の最大の読み込み量（`input_tokens`＋`cache_read`＋`cache_creation`）。2026-11 時点で約97万トークンまで使えた（＝100万） | 記録（`~/.codex/sessions/**/rollout-*.jsonl`）の `token_count` の `model_context_window` |
| 深さの段階・渡し方 | `claude --help` の `--effort` | `~/.codex/models_cache.json` の `supported_reasoning_levels`。渡し方は `-c model_reasoning_effort="low"` |
| 効いたかの確認 | 安いモデル（`--model haiku`）で1回動かす | 1回動かし、記録に `reasoning_effort` が残るか見る |

読み取りは `tools/chat_cache.py` にまとめています。

## 注意点・制約

- Codex の出力の形（`thread.started`・`item.completed` の `agent_message`・`turn.completed`）は公開資料から作りました。実物ではまだ試していません。**要確認**: 入れたら1往復試し、ずれがあれば `parse()` を直します。
- Codex の続きの会話（`codex exec resume`）で、画像・サンドボックスのオプションが効くかは **要確認** です。
- Antigravity の出力の形は 1.5.20 で実物を確かめました（読む・編集・コマンド・続きの会話・飛ばされた操作）。版が上がって形が変わったら `parse()` を直します。
- Codex・Antigravity にはフックが無いため、`tasks.py check` などのルールは文章で頼んでいるだけです。データを書き換えたあとは、画面の表示がおかしくないか見てください。
- Codex の候補は作業フォルダの CLI 設定から、Antigravity の既定モデルの候補は `agy models` から読み取ります。候補を補う場合は `data/profile.yaml` にモデル名を書けます。
  ```yaml
  agents:
    codex:
      models: [gpt-5-codex]   # 例。Codex で使えるモデル名を書く
  ```

## 関連資料

- `docs/concept.md`（DayShirube の考え方・ロードマップ）
- `rules/BRIDGE.md`（共通ルール）
- [Codex の非対話モード](https://developers.openai.com/codex/noninteractive)・[Codex の Agent Skills](https://developers.openai.com/codex/skills)
