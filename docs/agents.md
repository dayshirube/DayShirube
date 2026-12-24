# いろいろな AI とつなぐ（Claude・Codex・Antigravity ほか）

| 項目 | 内容 |
|---|---|
| 目的 | Claude Code 以外の AI（OpenAI Codex CLI・Google Antigravity CLI）でも、DayShirube のチャット・ルール・スキルを使えるようにする |
| 対象 | DayShirube を使う人と、新しい AI をつなぎたい開発者 |
| 結論 | 画面のチャットで AI を選べる。ルールは `AGENTS.md`、スキルは `.agents/skills/` で共有する。新しい AI はアダプタのクラスを1つ足すとつながる |

初期設定で AI をつなぐときは、再ログインとデータの扱いも含めて [セットアップの手順3](../skills/setup/SKILL.md#3-画面を使えるようにする) を確認します。

チャットの AI は `tasks.py chat-activity` で、同じワークスペースで DayShirube が起動した別の会話を調べられます。会話名、AI、分かる場合はモデル、作業フォルダ、現在の処理とツール名、開始・終了時刻、PID と起動プログラムを返します。記録は `.bridge/chat-activity.json` に直近24時間、完了分は最大200実行を保持します。処理は約1秒間隔で観測し、直近40回の変化を保存します。

[資料一覧](README.md) · [分割前の更新記録](history.md#agents)

## 詳細資料

目的に合う項目を開き、リンク先の本文を編集してください。

- [仕組み・対応表・WindowsとWSL](agents/architecture.md)
- [Claude Code](agents/claude.md)
- [Codex](agents/codex.md)
- [DayShirube AI・個人キー・Cloud・Decisions API](agents/dayshirube-ai.md)
- [Antigravity](agents/antigravity.md)
- [新しいAIの接続・制約・関連資料](agents/integration.md)

## 見出しから探す

### [仕組み](agents/architecture.md#仕組み)

### [チャットの既定値を選ぶ](agents/architecture.md#チャットの既定値を選ぶ)

### [Mac が混み合っているときのコマンド実行](agents/architecture.md#mac-が混み合っているときのコマンド実行)

### [Mac で複数のプロジェクトを検査するとき](agents/architecture.md#mac-で複数のプロジェクトを検査するとき)

### [DayShirube 本体の開発チャットを自動コミットする](agents/architecture.md#dayshirube-本体の開発チャットを自動コミットする)

### [配布版から本体を開発する](agents/architecture.md#配布版から本体を開発する)

### [専用ブランチを使う](agents/architecture.md#専用ブランチを使う)

### [利用上限で続ける](agents/architecture.md#利用上限で続ける)

### [AI ごとの対応](agents/architecture.md#ai-ごとの対応)

### [Windows 単体版・WSL で CLI をつなぐ](agents/architecture.md#windows-単体版wsl-で-cli-をつなぐ)

### [Claude を使い始める手順](agents/claude.md#claude-を使い始める手順)

### [CLI の更新](agents/claude.md#cli-の更新)

### [Claude Code のアカウントを追加する](agents/claude.md#claude-code-のアカウントを追加する)

### [Codex を使い始める手順](agents/codex.md#codex-を使い始める手順)

### [Codex のアカウントを追加する](agents/codex.md#codex-のアカウントを追加する)

### [DayShirube AI（個人の OpenAI API キーと Cloud）](agents/dayshirube-ai.md#dayshirube-ai個人の-openai-api-キーと-cloud)

### [決まった仕事を「1回で済ませる」試作](agents/dayshirube-ai.md#決まった仕事を1回で済ませる試作)

### [DayShirube AI を使わないワークスペース](agents/dayshirube-ai.md#dayshirube-ai-を使わないワークスペース)

### [使える量の枠](agents/dayshirube-ai.md#使える量の枠)

### [DayShirube AI（振り分けて、安く済むものは1回で）](agents/dayshirube-ai.md#dayshirube-ai振り分けて安く済むものは1回で)

### [Decisions API（選ぶだけの判断）](agents/dayshirube-ai.md#decisions-api選ぶだけの判断)

### [dev Gateway の秘書品質を定期確認する](agents/dayshirube-ai.md#dev-gateway-の秘書品質を定期確認する)

### [Antigravity を使い始める手順](agents/antigravity.md#antigravity-を使い始める手順)

### [新しい AI をつなぐ（開発者向け）](agents/integration.md#新しい-ai-をつなぐ開発者向け)

### [AI の値は手元で確かめる](agents/integration.md#ai-の値は手元で確かめる)

### [注意点・制約](agents/integration.md#注意点制約)

### [関連資料](agents/integration.md#関連資料)
