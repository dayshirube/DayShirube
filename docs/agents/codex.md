[← いろいろな AI とつなぐ（Claude・Codex・Antigravity ほか）](../agents.md)

## Codex を使い始める手順

Mac の「会話を保存せず試す」は、App Server で一時会話を初期化してから短い返答を確認します。管理設定の同期に失敗した場合は、チャットと接続確認に［サーバーを再起動］が出ます。

画面から送った Codex のチャットは、既存のセッションも Codex App Server の標準入出力で動かします。Codex が許可を求めたコマンド・編集は、PC または登録済みスマホで承認できます。［許可］はその問い合わせの1回に適用され、［拒否］または3分経過で拒否を返します。無人の依頼処理は従来の `codex exec --json` で動きます。[出典：Codex App Server の承認仕様](https://learn.chatgpt.com/docs/app-server#approvals)

Windows・Mac アプリのチャットから外部サイトを扱うときは、デスクトップのブラウザ接続を必要としない右パネルの Web を使えます。ローカルの `dayshirube_screen` で `web-open` に HTTPS の URL、`web-look` にオリジン（例は `https://example.org`）を渡します。`web-fill` と `web-review` は、同じオリジンと直近の読み取りで得た番号・表示名を使います。対象サイト・項目・入力値をカードで提示し、許可されるまで実行しません。開く・入力・強調は操作ごと、読むのはサイトと依頼ごとに1回です（開く許可に、その依頼の間の読み取りも含む）。本人が別の会話や別のアプリにいる間も、開く・読む・入力は裏で進みます。場所の強調は、本人がその会話を開くまで待ちます。ログインとボタン操作は本人が行います。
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
