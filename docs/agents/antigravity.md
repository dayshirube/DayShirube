[← いろいろな AI とつなぐ（Claude・Codex・Antigravity ほか）](../agents.md)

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
