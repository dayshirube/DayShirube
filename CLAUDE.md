# Bridge 本体（開発用）

このフォルダは Bridge のアプリ本体（共有・公開するリポジトリ）。ここで Claude Code を起動するのは、Bridge 自体を直すときと `/setup` のとき。
会話は日本語。結論ファースト・簡潔に。

## 最初に読むもの
- 考え方: `docs/concept.md`（4つの層・本体とワークスペース・5つの目的）
- 使い方: `README.md`
- Claude 向けの共通ルール: `rules/BRIDGE.md`（ワークスペースの `.claude/rules/bridge.md` がここへのリンク。毎回の会話で丸ごと読まれる）。画面の場所・操作・表示の説明は `rules/screens-reference.md`（必要なときだけ読む）

## ルール
- **個人の情報を本体に入れない。** 人名・社名・会議名・個人のパス（`/home/<user>`）・URL は、コード・スキル・共通ルール・README に書かない。例は「田中さん」「PROJ-123」「~/projects/personal」のような架空のものにする。人ごとの値はワークスペース（`data/` か、ワークスペースの CLAUDE.md）に置く。
- **コミットメッセージとコードは英語で書く**（OSS として公開するため）。識別子・コメント・docstring・テスト名・開発者向けのログやエラーも英語にする。画面に出る文言は今までどおり翻訳の仕組み（`app/js/locales/`）を通す。既存の日本語のコメントは、そのファイルを直すときに触った範囲だけ英語にする。会話名など個人の情報になりうる値はコミットメッセージに入れない。
- コミット前に、固有名詞が混ざっていないか `git diff --cached` で確認する。生成物（画面のデータ・アイコン）はワークスペースの `.bridge/` に出るので本体には入らない。`dist/`（配布用 ZIP）も入れない。
- **README.md は入口だけ**（要約・はじめかた・1日の流れ・画面の一覧のひとこと・注意点・資料の案内）。詳しい説明は README に足さず `docs/` に書く。README は入口が変わるときだけ直す。
- 仕様を変えたら [資料一覧](docs/README.md) から該当する詳細ファイルだけを同じ変更で直す。画面は `docs/screens/`、データは `docs/data/`、コマンドは `docs/commands/`。AI の操作案内は `rules/screens/`、業務別の行動は `rules/topics/`、全作業に必須の原則だけを `rules/BRIDGE.md` に置く。パック固有の仕様は各パックの README または docs に置く。
- 目次は項目やリンクが変わるときだけ直す。本体資料の先頭に更新日・変更履歴を追記しない。詳しくは [資料の管理](docs/development/documentation.md)。変更履歴は `changelog.d/` に変更ごとの新しいファイル（`YYYY-MM-DD-<短い英字>.md`。「- 」で始まる1行）を作って書く（`CHANGELOG.md` は直接書き換えない。並行作業でぶつかって自動コミットできなくなるため。版を作るとき `release.py` が取り込む）。配る版を作るときは `tools/release.py bump` → `build`（`docs/release.md`）。
- **push の前に必ず `python3 tools/release.py prepush` を実行する**（`tools/prepush.py`）。push するときは `prepush --push` で確認と push を1回にまとめる（サンドボックスの外で1回の承認。中ではポートを使う単体テストが飛ぶので ✗ になる）。`changelog.d/` を `CHANGELOG.md` にまとめて1コミットにし、個人の情報の混入・構文・単体テスト・Node の試験を二重チェックする。「→ push してよい」と出たときだけ push する。✗ が出たら push せず、理由を直すか本人に伝える（`--no-tests` はテストを省くとき。省いたことは報告する）。書きかけの `changelog.d/` のファイルは、まとめずに残る。
- **使う人向けの説明書は画面の「使い方」**（`app/guide/ja/*.md` と英語版の `app/guide/en/*.md`）。画面の名前・操作・頼み方を変えたら、両方の該当する章を同じ変更で直す。見た目を変えたら写真も撮り直す（`tests/guide-shots.browser.cjs`・`tests/guide-shots-more.browser.cjs`。英語版は `GUIDE_LANG=en` を付ける）。開発者向けの詳しい説明は `docs/screens/` の該当ファイル に書き、説明書には仕組み（パス・API）を書かない。
- **機能はファイルを分けて足す**（`docs/code-structure.md`）。画面は `app/js/features/` か `app/js/views/` に（新しいファイルなら `index.html` に1行）。サーバーの新しいまとまりは `tools/<名前>.py` に書き、`tasks.py` からは呼ぶだけにする。大きいファイルに足し続けない。
- **本体（共通 Core）と個人の部分を分ける。** ある人だけの画面・API は、本体ではなくその人のワークスペースの `extensions/`（`docs/extensions.md`）に、自分だけのスキルはワークスペースの `skills/` に置く。拡張に見せる約束は `window.Bridge` と `api.py` の `handle` だけ。変えるときは拡張 API の版（`app/js/core/extensions.js` と `tools/extensions.py`）と CHANGELOG を見る。
- `tools/` の Python を変えても再起動は要らない（serve が数秒で自分で起動し直す。`tools/autoreload.py`）。反映されないときは serve のログの `[自動再起動]` を見る。
- 動作確認はワークスペースで行う（`cd <ワークスペース> && python3 tools/tasks.py check`）。データの場所は `BRIDGE_HOME` → 今のフォルダ → `~/.config/bridge/home`。
- 本体を直したら、まず `python3 tests/verify.py <変えたファイル>…` を1回流す（構文と関係する試験を並行で動かし、失敗だけを出す。`docs/code-structure.md` の「まとめて試す」）。「not checked」に出た試験（端末・ダウンロード・PDF など）は、出たコマンド（`--outside`）を制限の外で流す。
- ブラウザテストは Playwright のテスト専用 Chromium を使う（`docs/code-structure.md` の「ブラウザテスト」）。macOS の Codex から、普段使いの Google Chrome をテスト用に起動すると問題レポートが出る。サンドボックスの中でそのまま流す（ポートを開けないときは試験サーバーを管でつなぐ。`tests/pipe-fixture.cjs`）。そのために制限を外さない。
- ワークスペースのテンプレートは `template/workspace/`（`tools/setup.py` が写す）。データの項目を増やしたら、テンプレートも直す。
