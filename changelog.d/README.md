# changelog.d — 開発中の変更履歴

変更ごとに、このフォルダへ新しいファイルを1つ作って書きます。`CHANGELOG.md` は直接書き換えません（並行作業の会話がぶつからないように）。

- 名前: `YYYY-MM-DD-<短い英字>.md`（例: `2026-12-06-chat-image-copy.md`）
- 中身: 「- 」で始まる行（使う人から見て変わったことを1行。複数行でもよい）
- 版を作るとき（`python3 tools/release.py bump <版>`・`notes`）に、新しい順で `CHANGELOG.md` の版の見出しの下へ移り、ファイルは消えます。

詳しくは `docs/release.md`。
