# Bridge 本体 — AI エージェント向けの作業ルール

> 最終更新: 2026-11-29

Codex など、Claude Code 以外の AI エージェントが読む入口。作業ルールの正は `CLAUDE.md`（このフォルダの共通・固有のルール）。最初に `README.md`、次に `CLAUDE.md` を読み、それに従う。

- 作業したら `STATUS.yaml` を更新し、変更履歴は `changelog.d/` に変更ごとの新しいファイルを作って1行書く（`CHANGELOG.md` は直接書き換えない。`CLAUDE.md` を参照）。
- `TASKS.md` は Bridge が自動生成する。**手で編集しない**。
- ルールを足すときは `CLAUDE.md` に書き、ここには重ねて書かない。
