# Windows 版のインストールと配布

Windows 11 x64 では、NSIS で作る **DayShirube-Setup.exe** を使います。専用ウィンドウと同梱の Python を使い、ローカル利用はアカウントなしで始められます。公開前にクリーンな Windows で試験し、コード署名と公開の承認を得ます。

## 着手時の状況

| 項目 | 状況 |
|---|---|
| WebView2、アイコン、Python・PyYAML 同梱、黒い窓なし | 単体 ZIP で実装済み。Windows 実機で初回起動を確認済み |
| ポート競合、外部ネットワークからのアクセス | 単体 ZIP はポート競合時にループバックの空きポートを使います。サーバーは `127.0.0.1` に限定し、Host と書き込みの専用ヘッダー・要求元を検査しています |
| インストール、標準のアンインストール、二重起動、終了管理 | 着手時点では ZIP の手動展開です。起動したサーバーはウィンドウ終了後も動いていました |
| Windows の更新通知、インストーラーの署名検証、配布 CI | 着手時点では未実装です。macOS は独立した更新機構を使っています |
| Cloud、DayShirube AI、新規ユーザー・別バージョンでの通し試験 | 追加検証が必要です |

## 技術選定

| 候補 | 保守・セキュリティ・利用体験 | 判断 |
|---|---|---|
| NSIS | OSS のライセンスで導入できます。圧縮された単一 EXE、ユーザー単位のインストール、日英のウィザードに対応します。入れ替え失敗時の復旧はスクリプトで扱います | 採用。[NSIS のライセンス](https://nsis.sourceforge.io/License) · [NSIS スクリプト参照](https://nsis.sourceforge.io/Docs/Chapter4.html) |
| Inno Setup | ユーザー単位のインストールとウィザードを少ない記述で作れます。開発元は商用ユーザーにライセンス購入を求めています | 購入前の相談が必要です。[非管理者インストール](https://jrsoftware.org/inno-setup/documentation/topic_admininstallmode.htm) · [商用ライセンス](https://jrsoftware.org/inno-setup/purchase) |
| WiX と Burn | MSI の企業配布と前提部品を扱うブートストラッパーに適します。今回のユーザー単位の EXE では MSI と EXE の定義を管理します | 企業配布が必要になったときに再評価します。[WiX 公式資料](https://docs.firegiant.com/wix/using-wix/) |
| MSIX | Windows のアプリパッケージとして配布・更新できます。直販では署名と信頼の配布、既存のローカル構成の互換性確認が必要です | Microsoft Store 用に使います（下の「Microsoft Store 版」）。直接配る版は NSIS のままです。[Microsoft の配布方式比較](https://learn.microsoft.com/windows/apps/package-and-deploy/choose-distribution-path) |

WebView2 は Evergreen を使います。インストーラーは Microsoft の公式ブートストラッパーを同梱し、ランタイムが欠けている PC だけで実行します。その場合はインターネット接続が必要です。[WebView2 Runtime の配布](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution)

## 実装と試験の順番

~~~mermaid
flowchart LR
    bundle["&nbsp;WebView2・Python を同梱&nbsp;"] --> setup["&nbsp;インストーラーを作る&nbsp;"]
    setup --> smoke["&nbsp;導入・終了・復旧を試験&nbsp;"]
    smoke --> sign["&nbsp;署名と更新を確認&nbsp;"]
    sign --> publish["&nbsp;承認後に Releases と公式サイトへ&nbsp;"]
~~~

1. **インストールとデータ分離**。ユーザー単位で `%LOCALAPPDATA%\Programs\DayShirube\app` に本体を置きます。スタートメニュー、任意のデスクトップショートカット、完了画面からの起動、Windows の「インストールされているアプリ」からの削除に対応します。
2. **アプリとサーバーの管理**。ウィンドウを閉じると、サイズと位置を保存して画面を隠します。有効な PC 負荷監視とスマホ連携は続きます。通知領域のアイコンかスタートメニューから既存のウィンドウを表示できます。通知領域または画面上部のメニューで「終了」を選ぶと、アプリが起動したサーバーに終了を伝えます。アプリの異常終了時も同じ終了経路を使います。
3. **更新と配布**。GitHub の安定版リリースから新しい Windows インストーラーを探し、メニューに更新を表示します。画面の上にも Mac 版と同じカードを出し、［ダウンロードページを開く］でその版のページを開きます（`tools/update_notice.py`）。メニューの更新では、署名の設定後は利用者が同意するとダウンロードし、SHA-256 と Authenticode の発行元を検証してからセットアップを開きます。セットアップ完了画面の「DayShirube を開く」で再起動できます。[GitHub Releases API](https://docs.github.com/en/rest/releases/releases)
4. **リリース判定**。タグで Windows 成果物を作り、承認後に GitHub Release と公式サイトに配布先を反映します。利用者への公開はリポジトリ管理者が操作します。

## データと復旧

| 保存するもの | 保存先と扱い |
|---|---|
| 新規ワークスペース | `%LOCALAPPDATA%\DayShirube\Workspace`。タスク・メモ・設定・議事録を保存します |
| 既存ワークスペース | 登録済みのフォルダを優先し、旧 ZIP の `%USERPROFILE%\DayShirube` も使えます。既存データを別の場所に移す場合は、先にバックアップし、フォルダを指定して開きます |
| ウィンドウと表示エンジンの設定 | ユーザーのレジストリと `%LOCALAPPDATA%\DayShirube\WebView2` に置きます |
| サーバーログ | ワークスペースの `.bridge/serve.log` に記録し、起動時に 5 MiB 以上なら直前のログを 1 世代残します |
| 更新直前の本体 | `%LOCALAPPDATA%\Programs\DayShirube\previous` に 1 世代残します |

インストールは全ファイルを一時領域に展開してから本体を切り替えます。切り替え中に失敗した場合は旧本体への復元を試みます。中断された場合はセットアップを開き直すと旧本体を確認してから再試行します。互換性が確認できている旧版に戻すには、その版の検証済みインストーラーを使います。先にワークスペースをバックアップしてください。

アンインストールはプログラムとショートカットを削除します。ワークスペースは保持されます。データの削除を希望する場合は、アンインストール後に保存先を確認してエクスプローラーで削除します。

「はじめに」の［あとから設定］で登録したログイン時の自動起動は、現在の Windows ユーザーのスタートアップに記録します。更新時は登録を引き継ぎ、アンインストール時はスタートアップのショートカットも削除します。

## Windows 単体版の追加確認

- テスト用の「パスワード」保管庫を作り、［開き方］で Windows Hello を登録します。再度開くときの本人確認、キャンセル時の合言葉、登録解除、画面を閉じたときのロックを確認します。HTTPS のテストページで、選んだ登録だけが空欄に入り、送信されないことを確認します。
- 日本語の Windows 単体版では、［声と速さ］→［高音質の声を準備する（約460 MB）］で Supertonic 3 をダウンロードできます。準備が済むと F1〜F5、M1〜M5 の10種類から選んで試聴できます。読み上げる本文は PC 内で処理します。 取得先とハッシュは `tools/windows_speech_assets.json` にあります。通信を止めた後も準備済みの声で再生できることを確認します。
- 別々の AI チャットから重い npm スクリプトを起動し、先の処理を中止すると次が進むこと、部分テストは待たないことを確認します。CPU 使用率と起動優先度の条件は `docs/agents/architecture.md` にあります。

## ビルドと署名

Windows 上の開発環境では Python、curl、zstd、NSIS、.NET Framework の C# コンパイラを使います。WSL からも Windows の C# コンパイラと WSL の NSIS を使って組み立てられます。利用者はセットアップを実行するだけです。

~~~powershell
# 別の製品名で導入するローカル試験版
python tools/windows_installer.py --preview --makensis "${env:ProgramFiles(x86)}\NSIS\makensis.exe"

# 試験用 Windows ユーザーで、試験版を導入・更新・削除
powershell.exe -NoProfile -File tests/windows-setup-smoke.ps1 -Setup dist/windows-preview/DayShirube-Setup.exe
~~~

- 導入の試験は、画面の上端がアプリのメニューの下端より下にあるかも調べます。窓を開く試験なので、`-SkipDesktop` を付ける CI では動きません。
- 安定版は版と変更履歴を確定して `--preview` を外します。`dist/windows/` に EXE と `.exe.sha256` が出ます。
- 公開試験版は実機で確認した EXE と SHA-256 を GitHub Releases のプレリリースに添付します。公式サイトの日英ページにはその版のタグを含む EXE と SHA-256 のリンクを掲載します。公開後に両ページのリンクと取得したファイルを照合します。
- Authenticode を導入したら、許可する署名証明書の SHA-256 を `DAYSHIRUBE_UPDATE_CERT_SHA256` に設定してアプリをビルドします。更新に使うセットアップを署名・タイムスタンプし、署名後の最終ファイルからチェックサムを作り直します。実行直前にも SHA-256 と署名を再検証します。証明書の交代時は新旧の SHA-256 をカンマ区切りで含めた版を先に配ります。
- 未署名の試験版では、更新の詳細と公式リリースページへのリンクを表示します。署名付きインストーラーを用意した段階で、検証から再起動までを通しで確認します。
- 初期 CI はタグの Windows ビルドと成果物を作ります。明示的に `attach_draft` を選んだタグの実行は `windows-release-review` の下で草稿を作ります。別途その GitHub Environment に承認者を設定してください。
- 公式サイトの日本語・英語の「Windows 11 x64」ボタンには、公開承認後に `dayshirube/DayShirube` の `releases/latest/download/DayShirube-Setup.exe` を設定します。最新安定版を切り替える前に、同じリリースに Windows の EXE と SHA-256 が揃っていることを確かめます。[公開リリースの一覧](https://github.com/dayshirube/DayShirube/releases)
- 版と SHA-256 はビルドのソースに、第三者ライセンスは `THIRD_PARTY_NOTICES.md` と添付文書に記録します。SBOM は Python に組み込まれたネイティブ部品と画面の依存物も対象に含める必要があるため、CycloneDX の生成と実体照合を別途行います。

## Microsoft Store 版（MSIX）

`tools/windows_store.py` が、NSIS 版と同じ中身にマニフェスト（`tools/windows_desktop/AppxManifest.xml`）とアイコンを足し、Windows SDK の MakeAppx で包みます。署名は審査のあとに Store が付けます。[Store のパッケージ要件](https://learn.microsoft.com/windows/apps/publish/publish-your-app/msix/app-package-requirements)

~~~powershell
# 試験用の識別情報で作り、使い捨ての証明書で署名して、導入・起動・削除を試す（試験用 Windows ユーザーの管理者 PowerShell）
python tools/windows_store.py --test
powershell.exe -NoProfile -File tests/windows-store-smoke.ps1 -Package dist/windows-store-test/DayShirube.msix

# 提出用。Partner Center の「製品 ID」の値をそのまま入れる
$env:DAYSHIRUBE_STORE_NAME = '…'
$env:DAYSHIRUBE_STORE_PUBLISHER = 'CN=…'
$env:DAYSHIRUBE_STORE_PUBLISHER_DISPLAY_NAME = '…'
python tools/windows_store.py
~~~

CI では GitHub の変数に同じ名前の値を入れると、タグのビルドで提出用のパッケージもできます。

| 項目 | NSIS 版との違い |
|---|---|
| ワークスペース | `%USERPROFILE%\DayShirube`。AppData に新しく作ったファイルは、[Windows がアプリ専用の場所に分け、アンインストールで消します](https://learn.microsoft.com/windows/msix/desktop/flexible-virtualization) |
| AppData にある既存のワークスペース | 開かずに、`%USERPROFILE%\DayShirube` へ移す案内を出します。移したあとは NSIS 版からも同じデータを開けます |
| 更新 | Store が行います。アプリの更新確認とメニューの項目は出しません |
| 通知 | 同梱の通知プログラムを直接起動します。PowerShell は使わず、通知センターに残すリンク付きの控えは出しません |
| ログイン時の自動起動 | 未対応です。「はじめに」に項目を出しません |
| 本体のフォルダ | 読み取り専用です。Python のバイトコードは組み立て時に作ります |

提出前に Windows 11 の実機で確認すること:

- 通知の表示とクリック、Windows Hello、通知領域のアイコン、チャット内ターミナル
- アプリの中から入れた AI CLI が、アプリの外でも使えるか（AppData への書き込みが分かれるため）
- パックの追加と、Node.js を使うパックの動作
- Windows App Certification Kit の結果
- S モード相当の制限で止まる機能。Store は [S モードで動くこと](https://learn.microsoft.com/windows/msix/desktop/desktop-to-uwp-test-windows-s)を求めますが、S モードは PowerShell を止めます。チャット内ターミナルやフォルダの選択などが対象です

## Windows 単体版で確認する機能

- チャットの右パネルは WebView2 の専用 InPrivate プロファイルで外部サイトを開きます。アプリ本体との通信は起動したローカル画面のみに限ります。許可されたサイトの読み取り・空欄への入力は会話を切り替えても進み、ボタンの強調はその会話を開くまで待ちます。ログインと送信は本人が行います。
- ［準備する］を押すと、必要に応じて [whisper.cpp の Windows x64 版](https://github.com/ggml-org/whisper.cpp/releases/tag/v1.9.2) と音声モデルを取得し、SHA-256 を照合します。Windows 版では自分で起動した音声処理のハンドルを使って稼働を確認します。
- ［PC］のディスク集計では OneDrive の登録先とジャンクション、クラウドのプレースホルダーをたどりません。選んだ場所はエクスプローラーに表示できます。
- Codex 会話の［…］で PowerShell 用の再開コマンドをコピーできます。作業フォルダとアカウントの設定を子プロセスに渡します。
- セットアップ中のフォルダ切り替えが一時的に失敗した場合、250 ミリ秒間隔で最大 20 回試みます。失敗が続いた場合は以前の版の復元を試みます。

## 公開前に確認する項目

開発用 Windows 実機では、昇格なしで試験インストーラーを実行し、1.7.3 から公開ソースに適用した 1.8.0 への更新を確認しました。日本語と英語のインストール画面、アプリの初回画面と日英の設定保存、二重起動、通常終了と強制終了後の復旧、ループバックの待ち受けと不正な要求の拒否、アンインストールと再インストール後のデータ保持を試験しました。試験時はアプリの `PATH` から外部の Python・Git・Node.js・WSL を外しました。

| 試験環境 | 確認すること |
|---|---|
| Windows 11 x64 の標準ユーザー。Python、Git、Node.js、WSL が未導入 | 日英のウィザード、デスクトップショートカットの選択、UAC なしの導入、完了後の起動、アカウント登録なしのローカル操作 |
| WebView2 未導入の試験環境 | ランタイムの自動導入と、ネット未接続時の案内 |
| Windows の拡大率が 150% の画面 | 専用ウィンドウが画面の DPI で描画され、初回設定の文字が鮮明に見えることを確認します。ランチャーのマニフェストで `PerMonitorV2` を指定します |
| Windows 11 x64 の試験アカウント | Cloud 接続、DayShirube AI のチャット、スキル選択 |
| Windows 11 x64 のインストール済みアプリ | 「設定 → 通知 → テスト通知を送る」で、Windows のバナーに DayShirube の名前とロゴが表示されることを確認します。リンク付きの通知は Windows の通知センターにも残ります |
| 版の異なるインストーラー 2 本 | 更新通知と変更内容、破損・誤署名の拒否、同意後の再起動、既存データの保持、失敗からの復旧 |
| 既存の WSL 版と Windows 単体版を使う PC | ポート競合、二重起動、通常終了・異常終了、アンインストールと再インストール |

Windows 単体版のチャット内ターミナルは Windows の疑似コンソールで PowerShell を動かします。［PC］の負荷監視では CPU と物理メモリを記録します。WSL 用の AI CLI 自動準備は WSL 版で使います。画像変換や PDF 本文の読み取りには Windows 用の追加部品が必要です。[Windows の使い方](commands.md#windows-単体で始める)
