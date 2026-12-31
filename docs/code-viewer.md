# コードを読む

資料の一覧・ツリーからソースファイルを開くと、Monaco で表示する。

- 検索は「検索」か、エディタ内で Ctrl＋F / ⌘F。大文字小文字の区別も切り替えられる。
- 行番号を入力して Enter または「移動」で、その行へ移動する。
- 「折り返し」で長い行を画面幅に合わせる。
- エディタで範囲を選んで「選択行をコピー」。選択範囲にかかる行を丸ごとコピーする。上部の「コピー」は全文。

Terraform・HCL・Bicep・Shell・PowerShell・Python・YAML・JSON に加えて、JavaScript / JSX・TypeScript / TSX・Java・Kotlin・Go・Rust・Ruby・PHP・C / C++ / C#・CSS / SCSS・SQL・TOML・XML・Vue・Svelte に対応する。

「変更」「履歴」で Git の差分を、「構造」「AI の編集」でアウトラインや会話ごとの編集を見られる。「編集」は登録済みの作業フォルダ内で使える。登録していないフォルダのファイルは、この PC の画面で見るだけ。資料庫と `.tfstate` は読み取り専用。

対象は許可された資料のルート内。隠しファイルや `.env` は開かない。一覧では依存フォルダ・生成物・ロックファイルと、ワークスペースの `data/` のコードを除く。コードの読み込み上限は 2MB。秘密が入りうる形式は差分の表示や AI の説明作成の対象外。

- 閲覧と編集は `app/js/features/code-view.js`、資料の一覧と読み込みは `tools/parts/12_docs.py` と `/api/md`。
