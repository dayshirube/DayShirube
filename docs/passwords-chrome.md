# Chrome からパスワードを使う（Mac・DayShirube Dev）

> 最終更新 2026-12-20。開発版 0.1.0。Chrome ウェブストアでの公開、配布版 DayShirube との接続は未実施です。

## 試す前に

- 見本用アカウントを使います。Dev の保管庫は普段使いのアプリとは別です。
- Dev を開き直して「パスワード」パックで合言葉を設定します。ログインを試すときは、サイトの HTTPS URL を含む見本の項目を登録します。
- DayShirube のチャットで「Chrome と Dev の接続を登録して」と頼みます。Mac 側の登録だけを行います。
- Chrome の拡張機能の管理画面でデベロッパーモードを有効にし、「パッケージ化されていない拡張機能を読み込む」から本体の `chrome/passwords` フォルダを選びます。ツールバーに「DayShirube Dev · Passwords」を固定します。[出典：Chrome の拡張機能を読み込む](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)

## 入力する

1. Chrome で HTTPS のログイン画面を開き、パスワード欄を空にして鍵を押します。小窓のサイト名を確認して［Dev でパスワードを選ぶ］を押します。
2. Dev の保管庫が閉じていれば、Touch ID か合言葉で開きます。サイト名とアカウントを見て［入力］を押します。候補が1件でも確認を省きません。ホスト名とポートが一致する HTTPS の登録だけが候補です。`www.` の有無も区別します。
3. Chrome に戻り、内容を確認して自分で送信します。ID が入力済みの場合、保管庫の ID と異なるときは処理を中止します。
4. 新規登録や変更の画面では新しいパスワードを作れます。確認欄があれば同じ値を入れます。現在のパスワード欄には入力しません。

**生成しただけでは保存されません。** サイトで手続きが完了したことを確認し、Dev の「パスワード」画面でサイト名の横の［保存する］を押します。直近の候補1件だけを保持し、保管庫が閉じると消えます。入力が中断されても候補が残る場合があります。変更が成功していない候補は保存しないでください。

タブやページが切り替わった場合、欄が置き換わった場合、手入力が始まった場合は中止します。鍵の印が「!」になったら、もう一度鍵を押すと状況が分かります。別フレーム内のフォーム、ID だけのページ、判別できない複数フォームは対象外です。

## 開発・登録

- `python3 tools/dev_app.py create` で Dev 専用の接続処理を含むアプリを組み立てます。起動中のアプリは開き直します。
- `python3 tools/dev_app.py chrome` はユーザーの Google Chrome の NativeMessagingHosts に `com.dayshirube.dev.passwords.json` だけを登録します。接続をやめるときは `python3 tools/dev_app.py chrome-remove` で同じ登録を外し、Chrome 側でも拡張を削除します。登録内容の異なるファイルは変更しません。
- 権限は `activeTab`、`scripting`、`nativeMessaging`。全サイトの常時アクセス権は求めません。タブ ID、文書 ID、URL、入力欄の参照を入力直前にも確認します。[出典：Chrome の activeTab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab) [出典：Chrome の scripting](https://developer.chrome.com/docs/extensions/reference/api/scripting)
- Chrome が同じ Dev 実行ファイルを1回限りの中継役として起動します。拡張 ID と親プロセスの Google Chrome 署名を確認します。起動中の Dev とはユーザー専用のローカルソケットを使い、両端で相手のユーザーと実行コードの署名ハッシュを照合します。Dev は開発用の仮署名です。配布用署名での確認は別途必要です。[出典：Chrome の Native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)
- Chrome から Mac に渡すのはオリジン、ログインか生成か、対象の欄数、生成長です。Mac 側で選んだ1件の入力値だけが拡張を通ります。拡張は保管庫の一覧や合言葉を受け取らず、入力値を保存せず、フォームを送信しません。入力先のサイトは入力した値を読み取れるので、表示されたサイト名を確認してください。

## 試験の範囲

`tests/chrome-passwords.browser.cjs` は Chrome for Testing の一時プロファイルでツールバーから小窓を開き、試験専用の `tests/ChromeFixture.swift` と通信します。試験専用アプリは別のソケットを使い、保管庫と接続せず見本だけを返します。Dev 側の保管庫の選択・キャンセル・ロック・生成は `tests/passwords.browser.cjs` で別途試験します。通常の署名付き Chrome と起動中の Dev を接続する通し試験は未実施です。
