[← いろいろな AI とつなぐ（Claude・Codex・Antigravity ほか）](../agents.md)

## Claude を使い始める手順

DayShirube は利用者の PC にある公式の Claude Code を呼び出します（`tasks.py` の `15_claude.py`・`16_chat.py`）。

- PC のチャットで「おまかせ（確認が必要な操作は自動で拒否）」を選ぶと、Claude Code を自動判定モードで起動し、その回の起動引数で `permissions.denyInsteadOfPrompting` を有効にします。Claude Code v2.1.319 以降が対応します。 [出典：Claude Code の設定リファレンス](https://code.claude.com/docs/en/settings-reference#permissions-denyinsteadofprompting)
- PC の Claude のチャットで「確認なし（制限なし）」（`allow-all`）を選ぶと、`--permission-mode bypassPermissions` で起動し、DayShirube が既定で付けるサンドボックスも付けません（本人の設定に `sandbox.enabled` があればそれに従います）。選ぶたびに確認を出し、その会話だけに効きます。既定値への保存、スマホからの利用、ほかの AI への引き継ぎはできません（引き継ぎ先は「編集と tasks.py だけ」）。Codex の `unrestricted` と ID を分け、AI を切り替えたときに確認なしが移らないようにしています。鍵のファイルの確認、画面操作の許可、値を伏せる処理、保護したファイルを編集ツールで書き換えるときの拒否は残ります（コマンドからの書き換えは、サンドボックスが無いので止まりません）。外の文章を読んだ記録も残し、別の許可に戻すと送信前の確認が再開します。
- ユーザー設定（`~/.claude/settings.json`）の `permissions.denyInsteadOfPrompting: true` は起動引数で打ち消せず、すべての Claude チャットで承認カードが出なくなります。この設定があると、チャットは画面と AI にその旨を出します（`16_chat.py` の `_claude_user_denies_prompts`）。自動で拒否したいときはユーザー設定ではなく許可メニューで選びます。
- Claude Code のサンドボックス（AI が実行するコマンドの書き込み先を作業フォルダ・ワークスペースなどに絞り、許可していない通信先は確認する）は、Claude Code の既定ではオフです。画面のチャットは、ユーザー・フォルダ・管理者のどの設定にも `sandbox.enabled` が無いときだけ、起動引数の `--settings` でオンにします（`tools/claude_sandbox.py`）。設定ファイルは書き換えず、`true`・`false` のどちらでも本人の指定を優先します。コマンドの自動許可（`autoAllowBashIfSandboxed`）は増やしません。Windows 単体と、`bubblewrap`・`socat` が無い Linux・WSL2 では使えず、これまでどおり制限なしで動きます。ファイルの編集ツール・フック・MCP は対象外で、悪意のある操作を完全に防ぐものではありません。[出典：Bash sandboxing overview](https://code.claude.com/docs/en/sandboxing)
- **承認カードの受け渡し**（Claude のチャットと AI bot。`tools/chat_approve_stdio.py`）: `--permission-prompt-tool stdio` で起動し、許可の問い合わせを Claude Code の標準出力で受け、答えを標準入力へ返します。MCP サーバーを使わないので、会社のポリシーで許可リストにない MCP サーバーが止められている PC でも承認カードが出ます。カードは30分待ちます。入力を閉じると Claude Code は問い合わせができなくなるため、裏のコマンドが残っている間は返事の完了（`result`）の後も入力を開けておきます。残りが画面に出している裏の作業だけなら、そこで返事のジョブを終えてプロセスを預かり、次の発言を同じ入力に書きます（`tools/chat_held.py`。設定が違うときはプロセスを終えて `--resume` で開き直す。どの返事がどの発言のものかは `--replay-user-messages` の控えで見分ける）。それ以外は最長10分で閉じます（答え待ちのカードがある間は閉じません）。返事の途中で裏のコマンドが終わっていたときも、続きの返事が始まるかを3秒だけ待ってから閉じます。AI bot の返事は1回で終わるので、完了したら閉じます。AI による画面の操作（`dayshirube_screen`）は MCP サーバーのままなので、そのような PC では使えません。
- **管理用のファイルの保護**（`tools/protected_files.py`）: スマホの登録（`.bridge/remote/`）、コード派生の控え（`.bridge/code-forks/`）、試験を動かしてよいフォルダ（`.bridge/code-tests.json`）、拡張の許可の記録（ワークスペースの外）は AI に編集させません。約束（`data/harness.yaml`）とパックの状態（`data/packs.yaml`）は承認カードで聞きます。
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
  - Codex は、聞くときの `<コマンド>` を `/bin/zsh -lc '<コマンド>'` に包んで報告します。`key_files._unwrapped` で外して同じ文字を判定し、カードを出さずに返事が止まるずれを防ぎます。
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
- **人に頼む前の確認**: 同じ PreToolUse フックで、`gh pr create`・`gh pr ready` の前に `tasks.py pr-check` の結果を見ます。今のコミットの結果が無いか問題が残っていれば拒否し、直し方を AI に返します。承認カードは出しません。「外の文章」の確認をオフにしても働きます（`tools/pr_check.py`。試験は `DAYSHIRUBE_CLAUDE_E2E=1 python3 tests/test_pr_check.py`）。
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
