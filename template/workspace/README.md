# DayShirube ワークスペース

> 最終更新: （セットアップした日）
> 変更履歴: [CHANGELOG.md](CHANGELOG.md)

DayShirube（AI 秘書と回す業務コックピット）の**データ側**のフォルダ。アプリ・スキル・共通ルールは DayShirube 本体にあり、ここには自分のデータと、自分だけのルール・拡張だけを置く。

## 読む順

1. [STATUS.yaml](STATUS.yaml) … このワークスペースの今の状況（同期している PC・気になっていること）
2. [CLAUDE.md](CLAUDE.md) … このワークスペースのルール（共通ルールより優先）
3. [AGENTS.md](AGENTS.md) … Codex など、Claude Code 以外の AI 向けの入口

## フォルダ構成

| 場所 | 中身 |
|---|---|
| `data/` | タスク・大枠（`projects/`）・時間割（`daily/`）・メモ帳（`memos/`）・週報（`weekly/`）・学習ノート・作業フォルダの登録（`folders.yaml`）など。**正はここ** |
| `minutes/` | 大枠に属さない議事録 |
| `extensions/` | 自分だけの画面・API（任意） |
| `tools/` | DayShirube 本体の `tools/` へのリンク（`python3 tools/tasks.py …` をここから使う） |
| `.bridge/` | 画面のデータ・アイコンなどの生成物（手で編集しない） |
