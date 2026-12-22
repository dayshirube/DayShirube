# DayShirube Diagram

VS Code の標準 Markdown プレビューで、DayShirube の構成図とユースケース図を表示します。DayShirube の起動や外部サービスへの接続は不要です。

拡張機能の「VSIX からのインストール」で配布ファイルを選び、Markdown ファイルのプレビューを開きます。

```diagram
title 予約管理システム
layout flow
web "Webアプリ" @browser
api "予約 API" @api : 空き枠を確認して予約を登録します。
db "予約 DB" @database
mail "メール配信" @mail
group "CLIENT" web
group "CLOUD" api db mail
web -> api -> db
api -> mail
```

部品を押すと接続と説明を確認できます。配置は auto、flow、layers、hub、network、isometric、swimlane、free に対応します。自由配置での移動やシナリオ選択はプレビュー内だけに反映され、原文は変わりません。拡張機能がない環境ではコードとして読めます。

## Building locally

With Node.js 22 and the VS Code extension packaging tool installed, run these commands from the DayShirube repository root. Choose an empty output directory outside the source tree.

```sh
node tools/vscode-diagram/build.cjs /tmp/dayshirube-diagram
cd /tmp/dayshirube-diagram
vsce_version=4.1.1
npx --yes "@vscode/vsce@${vsce_version}" package --no-dependencies --allow-missing-repository
```

The extension uses the same renderer, translations and artwork as DayShirube. It runs in the built-in Markdown preview. No document content is sent to a server.

[Microsoft Azure Architecture Icons](https://learn.microsoft.com/azure/architecture/icons/#icon-terms) are included for use in architecture diagrams. Microsoft reserves all other rights. The MIT license applies to DayShirube code.

## Preview test

`python3 tests/verify.py --fetch` once, then `python3 tests/verify.py --outside vscode-diagram` prepares everything and runs it. By hand: copy `diagram.md` from this directory to a disposable folder. Start `@vscode/test-web` with `--quality stable --browser none --extensionDevelopmentPath` followed by the build directory and the disposable folder. From the repository, run `node tests/vscode-diagram.browser.cjs <playwright-core> <chromium> http://localhost:3000/`. The test edits the sample in memory and checks the updated preview.
