[← いろいろな AI とつなぐ（Claude・Codex・Antigravity ほか）](../agents.md)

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
