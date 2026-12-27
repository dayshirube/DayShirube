# 版の管理・配布・更新

> 対象: 本体 1.0.0 以降。コマンドは `tools/release.py`

## 結論

- 本体の版は `VERSION`（x.y.z）。開発中の変更点は `changelog.d/` に変更ごとの1ファイルで書き、版を作るときに `CHANGELOG.md` の版の見出しの下へ取り込む。
- 配るときは **`bump`（changelog.d/ を取り込む）→ CHANGELOG を見直す → `build`** で `dist/DayShirube-<版>.zip` を作る。ZIP に個人のデータは入らない。
- Mac 配布版は、新しい版の通知から「更新する」を押すとアプリ本体を入れ替える。
- ZIP を受け取った人は **`python3 tools/release.py update <ZIP>`**。本体のフォルダだけ入れ替わり、ワークスペース（データ・拡張・スキル・会話）はそのまま。前の版は `rollback` で戻せる。

```mermaid
flowchart LR
  dev["本体（Git）"] -- "bump / build" --> zip["dist/DayShirube-1.1.0.zip<br>VERSION・CHANGELOG<br>BUILD.json・MANIFEST.txt"]
  zip -- "update" --> core["利用者の本体"]
  core -- "前の版" --> bak[".bridge-backups/1.0.0-…"]
  bak -- "rollback" --> core
  ws["ワークスペース<br>data/ extensions/ skills/"] -. "触らない" .- core
```

## 版の上げ方

| 上げる所 | いつ | 例 |
|---|---|---|
| x（1.0.0 → 2.0.0） | 拡張の約束（`window.Bridge`・`api.py`）やデータの形を壊す。利用者が何か直す必要がある | 拡張 API の名前を変える |
| y（1.0.0 → 1.1.0） | 機能を足す（今までのものは動く） | 新しい画面・スキル |
| z（1.0.0 → 1.0.1） | 直しだけ | 表示崩れ・起動の不具合 |

## 招待制βの案内文

> DayShirube（デイシルベ）の招待制βへようこそ。AI 秘書と一緒に今日の予定を立て、作業の続きを記録できるアプリです。
>
> 初めて使う方は、配布 ZIP を展開し、中の `bridge/README.md` の「はじめかた」に沿って設定してください。画面が開いたら「はじめに」から勤務時間や担当の仕事を登録できます。

## 配る側（本体の開発者）

```bash
python3 tools/release.py bump 1.1.0      # VERSION を書き換え、CHANGELOG の先頭に「## 1.1.0（日付）」を作り、changelog.d/ の行をその下へ移す
# CHANGELOG の見出しの下を見直す（bump のあとに足した変更は release.py notes で今の版に入れる）
# リリースノートの記事を書く（下の「リリースノートの記事」）。無いと単体テストと prepush で止まる
python3 tools/release.py article         # 記事を点検し、GitHub のリリース文にして表示
python3 tools/release.py build           # dist/DayShirube-1.1.0.zip（Git で管理しているファイル＋まだ登録していない新しいファイル。.gitignore は除く）
```

- ZIP の中身: `bridge/` の下に本体のファイル、`BUILD.json`（版・作った日時・コミット・拡張 API の版）、`MANIFEST.txt`（入れたファイルの一覧。更新のときに使う）、`HASHES.json`（各ファイルの SHA-256。PC で直接直されたファイルを見分ける）。
- CHANGELOG に今の版の見出しが無いとき、`changelog.d/` に取り込んでいない変更が残っているときは `build` が止まる（何が変わったか分からない ZIP を作らないため）。

### 同梱パックの公開前検査

`python3 tools/release.py check-packs --previous <前回配布した本体のbridgeフォルダ>` で、変更されたパックの版案、要確認の内容、停止理由を確認する。組み立て後は ZIP を展開して `--built <展開先のbridgeフォルダ>` も付け、パックの過不足とファイルの内容・実行権限を照合する。比較元に照合用のハッシュがなければ停止する。公開や署名は行わない。既存の build には自動で組み込まれない。[出典：同梱パックの検査手順](pack-release-design.md#全同梱パックをまとめて確認する)

### push の前（prepush）

```bash
python3 tools/release.py prepush [--no-tests] [--push]   # --push: すべて通ったらそのまま git push
```

1. `changelog.d/` のうち、コミット済みで変更のないファイルを `CHANGELOG.md` の今の版にまとめ、「Collect changelog entries」の1コミットにする。書きかけ（未コミット）のファイルは残す。`CHANGELOG.md` に未コミットの変更がある・書式（「- 」で始まる行）が違う・同じ行が重なるときは、まとめずに止まる。
2. 二重チェック（push に含まれる `origin/<ブランチ>..HEAD` のすべてのコミットの追加行が対象。あとのコミットで消した行も、履歴として公開されるため調べる）: 個人の情報（`/Users/<名前>/`・`/home/<名前>/`、メールアドレス、この PC の Git のユーザー名・メール・ホームのフォルダ名。例の名前 `<user>`・`user`・`example.com` は通す。値はコードに書かず実行時に取る）／公開しないパス（`git config --add dayshirube.privatePath packs/<id>` でこの PC だけに登録する。途中のコミットで触れていれば止める）／Python と JS の構文（JS は node で確かめる。PATH に無ければ nvm・Homebrew・Windows の標準の場所から探し、見つからなければ JS だけ飛ばして知らせる）／単体テスト（`tests/test_*.py`。自分のワークスペースは使わず、毎回 `template/workspace` を写した新しいワークスペースで流す）／Node の試験（`tests/*.test.cjs`。node が無ければ飛ばして知らせる。`--no-tests` では単体テストと一緒に省く）／push 先に自分にない変更がないこと。未コミットの変更が残っていれば、push に含まれないことを知らせる。
3. すべて通ると「→ push してよい」。✗ が1つでもあれば、理由を出して push しない。
4. AI のコマンドのサンドボックスの中では、単体テストのうちローカルのポート・入れ子のサンドボックス・`/tmp` などを使うものが飛ばされる（`tests/sandbox_skip.py` の `@outside_sandbox`）。飛ばしたまま push しないよう、ポートを開けない環境では単体テストを ✗ にする。AI はサンドボックスの外で `prepush --push` を実行し、確認と push を1回の承認で済ませる。送るのは確認を始めた時点のコミットまでで、途中で増えたコミットは次の push に回す。開発中に単体テストだけ流すときは、サンドボックスの中でよい。
5. git の pre-push フックにはしていない（push の最中にコミットを作ると、押した内容と送られる内容がずれるため）。AI も人も、push の前にこのコマンドを実行する（`CLAUDE.md`）。

### 開発中の変更履歴（changelog.d/）

- 変更ごとに `changelog.d/YYYY-MM-DD-<短い英字>.md` を新しく作り、「- 」で始まる行で書く（例: `changelog.d/2026-12-06-chat-image-copy.md`）。
- `CHANGELOG.md` を直接書き換えない。並行して作業する会話がどれも同じファイルの先頭に足すと、ほかの会話の変更が混ざり、チャットの自動コミットから外れるため。
- `bump` と `notes` が、新しいファイル名の順に `CHANGELOG.md` の版の見出しのすぐ下へ移し、取り込んだファイルを消す。`changelog.d/README.md` は説明なので取り込まない。
- 配る前に、固有名詞（人名・社内の URL）が混ざっていないか確かめる。

## 受け取る側（利用者）

```bash
python3 ~/projects/bridge/tools/release.py version                      # 今の版
python3 ~/projects/bridge/tools/release.py update ~/Downloads/DayShirube-1.1.0.zip
python3 ~/projects/bridge/tools/release.py rollback                     # 1つ前の版に戻す
```

`update` がすること:

1. ZIP の形と版を確かめる（今より古い・同じ版なら止める。入れ直すときは `--force`）。
2. 本体の隣の一時フォルダに展開し、必要なファイルと Python の構文を確かめる。
3. 本体の中に自分で足したファイル（前の版の `MANIFEST.txt` に無いもの。例: `STATUS.yaml`）を新しい版へ写す。
4. 今の本体を `.bridge-backups/<版>-<日時>/` に移し、新しい版をその場所に置く（前の版は3つまで残す）。
5. ワークスペースのリンクを張り直し（`setup.py --link`）、編集モード（`bridge-serve`）がこの本体を動かしていれば再起動する。

- 本体が Git の作業コピー（開発者）のときは止める。`git pull` で更新する。
- 本体のファイルを直接書き換えていた場合、その変更は新しい版で消える（ワークスペースの `.bridge/core-edits/` に控えが残り、更新後に画面で知らせる。[extensions.md](extensions.md)）。自分だけの変更は `extensions/`・`skills/`・`CLAUDE.md` に置く。

## WSL 専用ウィンドウの試験版

`python3 tools/wsl_installer.py` で `dist/wsl/DayShirube-WSL-Setup.zip` と照合用の `.zip.sha256` を作ります。配布ファイルの一覧は `tools/wsl_installer.py` で指定しています。開発用ワークスペースやインストール済みの実行環境は含めません。

新規導入時の本体は `tools/wsl_desktop/install.py` の公開タグとコミットで固定します。変更時は両方と README を更新します。Qt 関連の部品は Ubuntu 側でハッシュを照合して取得します。Ubuntu 24.04 で新規起動、既存の本体との接続、再導入、Windows 単体版との共存を確認します。

GitHub Releases では安定版と異なるタグ（例 `v1.12.0-wsl.1`）を使い、プレリリースとして ZIP と SHA-256 の両方を添付します。ホームページの変更は別作業です。

## Windows 単体用 ZIP

Windows または WSL の Git の作業コピーで `python3 tools/windows_app.py` を実行すると、`dist/DayShirube-<版>-windows-x64.zip` を作れます。作成側では `curl`・`zstd`・Windows の .NET Framework の C# コンパイラを使います。CPython・PyYAML・WebView2 SDK の版と SHA-256 は `tools/windows_app.py` に固定してあり、取得物を確認してから同梱します。変更履歴の取り込み前に起動を試す場合は `--preview` を付けると `-windows-x64-preview.zip` になります。

利用者は ZIP をすべて展開して `DayShirube.exe` を開きます。起動したサーバーは専用ウィンドウの終了と一緒に止まるため、別の版に切り替えるときは終了してから新しい ZIP を別のフォルダに展開します。ワークスペースは本体とは別のフォルダにあります。

## Windows インストーラー

`python tools/windows_installer.py --makensis <NSIS コンパイラ>` で `dist/windows/DayShirube-Setup.exe` と SHA-256 を作ります。`--preview` を付けると、別の製品名で入れられる試験版を `dist/windows-preview/` に作ります。公開用のビルド、署名、復旧、公開前の試験は [Windows のインストールと配布](windows-release.md) を参照してください。

## Mac のアプリ（DayShirube.app・`tools/mac_app.py`）

配布 ZIP と同じ本体を `DayShirube.app` に入れ、署名・公証した DMG にします。ダウンロードした人が警告なしで開けるようにするためです。

```bash
python3 tools/mac_app.py identities                       # 署名に使える証明書
python3 tools/mac_app.py build --notarize <プロファイル名>   # dist/DayShirube.app と dist/DayShirube-<版>.dmg
python3 tools/mac_app.py build --sign -                    # 自分の Mac で試すだけ（仮の署名・公証なし）
```

| 準備（1回だけ） | やり方 |
|---|---|
| Developer ID Application の証明書 | Xcode → 設定 → Accounts → Manage Certificates → ＋ → Developer ID Application（アカウント所有者の権限が要る。App Store 用の Apple Distribution では公証できない） |
| 公証の認証情報 | `xcrun notarytool store-credentials <プロファイル名> --apple-id <ID> --team-id <チーム ID>`（App 用パスワードを聞かれる。キーチェーンに保存され、以後はプロファイル名だけ） |

- 起動すると、本体を `~/Library/Application Support/DayShirube/bridge` に写してそこで動かします（アプリの中は署名で固めるので書き換えない。アプリのほうが新しい版のときだけ写し直す）。初回は `~/DayShirube` を作って「はじめに」を開きます（`tools/first_run.py --from-app`）。
- **アプリは自分の窓を持ちます**（`tools/mac_desktop/DayShirube.swift`。`mac_app.py` が swiftc で Apple シリコンと Intel の両方を組み立てて1つにまとめる。Xcode のコマンドラインツールが要る）。起動すると同梱の Python で `first_run.py --from-app --window` を動かし、標準出力の `DAYSHIRUBE_READY=<アドレス>`（失敗は `DAYSHIRUBE_ERROR=<JSON の文字列>`）を窓（WKWebView）で開きます。ブラウザは開きません。
  - ユニバーサル版は `LSRequiresNativeExecution` でネイティブ起動を指定します。Apple シリコン搭載 Mac では `arm64`、Intel 搭載 Mac では `x86_64` のアプリと同梱 Python が動きます。
  - Finder の「アプリケーション」から `DayShirube.app` を開くと、Terminal を使わずに起動できます。ソース版の `DayShirube.command` と、ワークスペースに残っている旧 `Bridge.command` は Terminal で開きます。新規ワークスペースを Mac アプリで作るときは、旧ショートカットの作成を省きます。
  - serve は今までどおり LaunchAgent で裏に残ります。窓（アプリ）を閉じてもスマホからの接続・通知・自動の処理は止まらず、アプリを開き直すと同じ serve に窓がつながります。
  - 窓には Dock のアイコンが出ます。移動できるのは DayShirube 自身（localhost の同じポート）と、その中の枠だけで、ほかのアドレスと `target=_blank` は普段のブラウザで開きます。ダウンロード（`a[download]`・添付）は `~/Downloads` に保存して Finder で示します。マイクは DayShirube 自身の画面にだけ許します（`Info.plist` の `NSMicrophoneUsageDescription`・署名の権限 `tools/mac_desktop/DayShirube.entitlements`）。
  - **チャットの右パネルの Web は、本物のページを重ねて出します**（段階2。画面は `app/js/features/chat-web-native.js`、アプリ側は `DayShirube.swift` の `Panel`）。アプリの窓の中でだけ動き（`window.webkit.messageHandlers.dsWeb` があるとき）、ブラウザでは今までどおり（サーバーが本文を取る）です。
    - 右パネルのタブには場所（`.chat-web-native`）だけ置き、画面が毎フレーム位置（右パネルの枠いっぱい・下の角の丸み）をアプリへ送ります。アプリはタブごとに2枚目の WKWebView を DayShirube の画面の上に重ね、メニューやダイアログがかぶるときは隠します。埋め込みの禁止（`X-Frame-Options`・CSP）はこの重ね方には関係せず、ログインの画面・Google の検索・PDF もそのまま使えます。
    - 画面→アプリの知らせは `dsWeb` の `show`（アドレス・位置）・`hide`・`back`・`forward`・`reload`・`sync`（開いているタブの一覧。閉じたタブのページを捨てる）。受けるのは DayShirube 自身の最上位の枠だけ。アプリ→画面は `DayShirubeHost.webEvent`（アドレス・題・戻る／進む・読み込み中）で、アドレス欄・タブの名前・ボタンに反映します。
    - 右パネルのクッキー・ログインは DayShirube の画面とは別の置き場（macOS 14 以降。13 は共通）に残ります。名乗りは Safari と同じ。新しい窓（`target=_blank`・ログインのポップアップ）は同じ右パネルで開き、メールなどのリンクは Mac のアプリへ。外のサイトのマイク・カメラはそのつど確認します。拡大／縮小は窓と同じ倍率にそろいます。
    - 右パネルのバーの「AI に渡す」（`dsWeb` の `extract`）: アプリがそのページの選択範囲（なければ表示中の本文。3万字まで）を読み、`DayShirubeHost.webExtract` でチャットの入力欄に下書きとして入れる（送るのは本人）。リンクの `target=_blank`（大きさ指定のないクリック）は `DayShirubeHost.webOpen` で右パネルの新しいタブに開く。ログインなどのスクリプトのポップアップは今のタブのまま。
    - 表示メニューの「ページ内を検索（⌘F）」「アドレス欄へ移動（⌘L）」は、右パネルのページが出ているときだけ働く（`findInPage`・`focusAddress`）。検索の箱はバーのアドレス欄と入れ替わり、入力で検索・Enter で次・Shift+Enter で前・Esc で閉じて選択を消す（`find` は `WKWebView.find`）。読み込み中はバーの下に細い線が流れ、読み込めないページは「ページを開けませんでした」と再読み込みのボタンを出す（`Panel.showError`。取り消し・ダウンロードへの切り替えは出さない）。
    - 印刷・PDF 保存・切り抜き・ファビコン: 表示メニューの「ページを印刷…（⌘P）」は印刷の画面（そこから PDF にもできる）、「ページを PDF で保存（⇧⌘P）」は `~/Downloads` に保存して Finder で示す（`printPage`・`savePDF`。右パネルのページが出ているときだけ）。バーの「メモに切り抜く」は `extract` を `mode: "memo"` で頼み、選択範囲（なければリンクだけ）を出典つきの新しいメモに保存する。タブのアイコンは、アプリがページの `<link rel=icon>`（なければ `/favicon.ico`）を `webEvent` の `icon` で知らせ、画面がタブの地球儀と入れ替える（読み込めなければ地球儀に戻る）。
    - 画面側の吹き出し（ツールチップ）は下のページに隠れるので、バーのボタンの吹き出しは上に出す（`data-tip-above`。`tooltip.js`）。
    - 試験用: `--demo-web <URL>` と `--snapshot <png>`（右パネルでそのページを開き、重ねた窓の画像を保存して終わる。環境変数 `DAYSHIRUBE_DEMO_PDF` があれば PDF の保存も試す）。確かめていないこと: パスキーでのログイン（署名なしのアプリでは通らない見込み）・音声認識の実使用・署名済みの DMG での動き。
  - 対応は macOS 13 以降です（Xcode のコマンドラインツールの Swift は、これ未満だと Intel 用をリンクできないため。`mac_app.py` の `MIN_MACOS`）。
  - 表示メニュー: 再読み込み・拡大／縮小（倍率は覚える）・ブラウザで開く・ログを表示。
  - 画面の設定（`localStorage`）は、アプリの窓とブラウザで別々です。ブラウザで使っていた人がアプリに移ると、一部の画面の設定（開いていた会話の並びなど）が初期に戻ります（データはワークスペースにあるので消えません）。
  - 試験用の引数: `--url <URL>`（Python を動かさず画面だけ開く）・`--snapshot <png>`（開いて窓の画像を保存して終わる）・`--features`（音声・マイク・クリップボードなどが使えるかを出す）。`--workspace`・`--port` は `first_run.py` へそのまま渡す。
  - アプリを更新しても、動いている窓のプログラムは次に開き直すまで古いままです（画面は serve の更新に合わせて読み込み直す）。
- ログは `~/Library/Logs/DayShirube.log` と `<ワークスペース>/.bridge/serve.log`。うまくいかないときは窓のダイアログで知らせます。
- **Node.js と npm も同梱します**（会計帳簿の点検・バックアップと、スライドの書き出しで使う）。版と SHA-256 は `tools/node_runtime.py` に固定し、Windows 版と共通です。
  - 起動時に `first_run.py` が `PATH` の最後に足すので、本人が入れた Node.js があればそちらが先に使われます。
  - 公式の署名は公証で断られる権限（`get-task-allow`）を含むため、自分の証明書で署名し直します。権限は `tools/mac_desktop/Node.entitlements` の2つ（高速化のための JIT と、npm の部品の読み込み）だけです。
- **Python を同梱します**（Mac に最初から入る `/usr/bin/python3` は 3.9 で足りないため）。[python-build-standalone](https://github.com/astral-sh/python-build-standalone) の 3.13 を Apple シリコン用と Intel 用の両方入れ、起動時に選びます。版は `mac_app.py` の `PY_RELEASE`・`PY_VERSION` で固定し、SHA256SUMS で確かめます。PyYAML も先に入れておくので、初回にネットは要りません（版と SHA-256 は `tools/requirements-pyyaml.txt` で固定）。
  - 1.7.3 のビルド指定は、OpenSSL 3.5.10 を含む [python-build-standalone 20261201](https://github.com/astral-sh/python-build-standalone/releases/tag/20261201) です。
  - 取ってきたものは `dist/cache/`（Git の対象外）に置いて使い回します。ダウンロードは curl（pip・urllib はプロキシ越しで失敗・途中で切れることがあったため）。
  - 使わない部品（Tcl/Tk・pip・試験用）は外し、標準ライブラリの .pyc は組み立て時に作って入れます（起動中にアプリの中へ書くと署名が壊れるため）。中の実行ファイルは1つずつ署名します。
  - 大きさ: アプリ約 150MB、DMG 約 70MB。`--arch arm64` で片方だけにすると半分ほど。
- **Git を使う処理**（初回のバックアップ設定、自動バックアップ、資料の変更表示、PC 間同期、外へのバックアップ）は、`tools/git_runtime.py` で利用できる Git を確認します。`/usr/bin/git` が見つかったときは、選択中の開発者ツールにある Git の実体を使います。Git が使えない Mac でも、通常の保存は使えます。新規導入試験では「ようこそ」の背面と Dock にも追加要求がないか確認します。
- **AI からも同梱の Python を使う**（`tools/python_shim.py`）: アプリを開くたびに同梱の Python の場所を `~/.config/bridge/python-path` に書きます。開発者ツールのインストールを求められないよう、Python の探索では macOS の `/usr/bin/python3` とそれを指すシンボリックリンクを実行しません。3.10 以上の `python3` がほかに無い Mac だけ、`~/.local/bin/python3` に中継ファイル（印付きのスクリプト）を置き、ルール・スキルの `python3 tools/tasks.py …` を同梱の Python で動かします。
  - 自分の印が無いファイルは上書きしません。消せば元に戻ります。アプリを動かしても、次に開いたときに場所が追いつきます。
  - フック（`setup.py` の SessionStart・`harness.py` の各フック）は、中継ファイルがあればその絶対パスで書きます（フックは PATH が短いことがあるため）。無ければ今までどおり `python3`。

### Mac 版の初回導入を試す

Mac 版の公開前に毎回、DayShirube を入れる前に停止して保存した Tart の原本 `dayshirube-clean` から、新しい試験用のコピーを作ります。原本は停止した状態で保存します。

1. 事業フォルダの `tools/macos-first-install.sh` に、今回公開する Developer ID 署名・公証済み DMG のパスと公開用の SHA-256 を渡します。スクリプトが DMG を照合し、原本の新しいコピーを起動します。
2. 試験用のコピーで DMG を開き、DayShirube を「アプリケーション」にコピーします。Finder から起動し、通常の操作で Gatekeeper の審査を通って対象版の初回設定が開くことを確認します。
3. AI 接続を「スキップ」し、「今日」が表示されることを確認します。初回起動後にアプリの背面や Dock も確認し、コマンドラインデベロッパツールのインストール要求が出ていないことを確かめます。対象版・DMG の SHA-256・結果を公開前の総合テスト記録に残します。

DMG を作り直した場合も、原本から新しいコピーを作って確認します。実行コマンドと共有フォルダの場所は、事業フォルダの `12_記録_公開前の総合テスト.md` の「仮想 Mac で初回導入を繰り返す」にあります。

### リリースノートの記事

使う人は「設定 → アプリ情報 → リリースノート」で読みます。記事は配布物に入るので、**配布物を作る前に**書いてコミットします。

| ファイル | 中身 |
|---|---|
| `app/releases/index.json` | 版・公開日・日英の題と要約。新しい版を先頭に足す |
| `app/releases/ja/<版>.md`・`en/<版>.md` | 本文。題は書かず、書き出しの段落から始める。見出しは `##` |

- 使う人ができるようになることを書きます。変更が多い版でも、記事は伸ばさずに選びます。

| 段 | 載せるもの | 量 |
|---|---|---|
| 見どころ（`##` の見出しごと） | できるようになったこと。写真つき | 3つまで。大きな版でも5つ。書き出しと合わせて日本語1,500字・英語3,000字まで |
| 「そのほか」「直したこと」（英語は Also new・Fixed） | 使っていて気づく変更を1行ずつ | 各20行まで。似た変更は1行にまとめる。画面では6行を超えると5行だけ見せ、残りを折りたたむ |
| すべての変更 | 記事には書かない。画面の末尾と GitHub のリリース文から、その版の `CHANGELOG.md` へリンクする | 制限なし |

- 操作が変わった、なくなった、更新の前に準備が要る、という変更は省かず、見どころに書きます。
- 量を超えると `release.py article` と単体テストが止めます。
- 写真は `../../guide/ja/images/<名前>.png` のように、説明書のものを使えます。
- GitHub のリリース文は同じ記事から作ります（`release.py article <版> > <ファイル>` を `gh release create --notes-file` に渡す）。英語・`## 日本語`・日本語の順で、写真は除きます。
- まだ入れていない版の変更点は、アプリがこのリリース文から今の言語の部分を取り出して見せます。`## 日本語` の見出しと、`SHA256SUMS` を含む配布物の段落（画面では省く）の形を変えないでください。

### 安全のための更新を出す

利用者には部品を選ばせません。開発側で試した版を、アプリの更新として届けます。安全上の問題を直した版は、木曜のリリースを待たずに出します。

1. `python3 tools/deps.py check` で対象を確かめ、`python3 tools/deps.py update <名前>` で1件だけ上げます。本体のコードの問題なら、その直しだけを入れます。
2. テストと画面の確認を済ませ、z を上げます。
3. `app/releases/index.json` のその版に `"security": true` を足し、記事に直したことを書きます。
4. いつもの手順で公開します。リリース文は `release.py article` で作ります。末尾に `<!-- dayshirube-security: <版> -->` が入り、アプリはこれを見て知らせます。手で消さないでください。

- 今の版より新しい版に1つでも印があれば知らせます。印のある版を飛ばした人にも、次の版で届きます。古い行の印は消しません。
- 知らせは「あとで」と「更新する」だけです。自動では入れません。「あとで」を押すと1日後か、画面を開き直したときにまた出ます。その間はサイドバーの下に「要更新」が残ります。
- 「前の版に戻す」で離れた版は、カードでは勧めず「要更新」だけを出します。
- この知らせが出るのは、この仕組みが入った版からの更新です。
- Git の作業コピーには、安全のための更新だけを知らせます。ふだんの新しい版は知らせません。ボタンは `git pull` のコマンドをコピーするだけで、アプリが取り込むことはありません。`VERSION` が修正の入った版以上になると消えます。
- Windows 版・配布 ZIP・Git の作業コピーは、調べた結果をワークスペースの `.bridge/update-check.json` に保存し、起動し直しても6時間は聞き直しません（GitHub が受け付けるのは1時間に60回まで。失敗したときは1時間後）。
- Windows 版と配布 ZIP も、同じカードと「要更新」で知らせます（`tools/update_notice.py`）。ボタンは GitHub のその版のページを開くだけで、アプリの中では入れ替えません。
- **公開する版に、その PC 用のファイルが無いと知らせません。** Windows は `DayShirube-Setup.exe`、ZIP は `DayShirube-<版>.zip` を見ます。安全のための版では、Mac の DMG と一緒に添付します。

### Mac アプリの更新を配る

1. 版を上げ、Developer ID で署名・公証した `DayShirube-<版>.dmg` を作ります。更新に使う DMG には Apple シリコンと Intel の両方を含めます。
2. 「Mac 版の初回導入を試す」の手順で、公開する DMG の初回導入が通ることを確認します。
3. `dayshirube/DayShirube` の公開 GitHub Releases に、版と同じ `v<版>` タグで、`release.py article` のリリース文を付けて安定版を公開し、試験済みの DMG を添付します。更新は最新の安定版リリースを参照します。
4. 更新機能入りの旧版をインストールした試験用 Mac で、通知、チャット終了待ち、更新・再起動、同じワークスペースが開くことを通しで確認します。

「設定 → アプリ情報」か「設定 → 開発者」に「アプリの更新を確認」が出ます。Mac 配布版は起動中に6時間ごとにも確認します。更新を押すと、DMG とアプリが同じ開発チームの Developer ID で署名されていることを確認し、アプリを macOS の Gatekeeper に照会します。実行中のチャットなどが終わってから、本体とアプリを入れ替えて再起動します。

#### 前の版に戻す（Mac）

- 更新が終わると、入れ替えた前のアプリを `~/Library/Application Support/DayShirube/previous/` に1つだけ残します（約 250MB。次の更新で入れ替わる）。DMG から手で入れ直した場合は残りません。
- 戻す入口は2つです。「設定 → アプリ情報」の「前の版（…）に戻す」と、アプリを開けなかったときの警告の「前の版に戻す」（`mac_update.py restore`。サーバーが起動しなくても動く）。
- 戻すときも、更新と同じ署名・公証の確認を通し、アプリと本体を一緒に入れ替えます。本体は前のアプリの中のものを使うので、直接書き換えた分は含みません（控えは `.bridge/core-edits/`）。
- 戻した元の版は `skipped-update` に書き、更新のカードで勧めません。「設定 → アプリ情報」からは更新できます。
- ワークスペースのデータは戻しません。**データの形を変えるときは、1つ前の版でも読めるようにします。**
- 公開前に、更新と「前の版に戻す」の両方を試験用 Mac で通します。

公開前や仮署名版では、実際の配布アップデートを通しで確認できません。アプリの置き場所に書き込み権限がない場合は、配布 DMG から通常の方法でアプリを入れ直します。

## 他者の部品のライセンス表示

- 同梱している他者の部品と、そのライセンスは [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) にまとめています。配布 ZIP にもアプリにも入ります。
- 画面のライブラリのライセンス文は `app/vendor/<名前>.LICENSE.txt` です。`VENDOR.json` に書いておくと、`tools/deps.py fetch` が本体と一緒に取り寄せます。部品を足すときは、ライセンス文と THIRD_PARTY_NOTICES.md の表も直します。`deps.py update` で上げた版は、表にも自動で入ります。
- パックに入れるデータ・写真・生成したデータも、同じ THIRD_PARTY_NOTICES.md の「パックと画面に同梱しているデータ・写真」に、出典・条件・加工を書きます。生成したデータのファイルは、先頭のコメントに出典と条件を英語で書きます（点検がこれを目印にします）。
- `python3 tools/notices.py` が、版のずれ・ライセンス文の案内漏れ・出典のない同梱ファイルを出します。単体テスト（`tests/test_notices.py`）でも確かめるので、抜けがあると push 前の確認で止まります。
- Mermaid・draw.io が実際に取り込んだ依存のライセンス文を `app/vendor/<名前>.DEPENDENCIES.LICENSE.txt` にまとめます。Mermaid は公式 npm 配布物のソースマップを使います。draw.io は公開タグのビルド設定と同梱ファイルを照合して `tools/deps.py` の収録版を更新します。版を上げたら `python3 tools/deps.py bundle-licenses mermaid drawio` で作り直します。
- 画面では、「設定 → アプリ情報 → ライセンス」で THIRD_PARTY_NOTICES.md を開けます。
- Mac のアプリは、同梱の Python に組み込まれた部品のライセンス文（python-build-standalone の完全版の `python/licenses/`）と PyYAML のライセンス文を、`Contents/Resources/licenses/` に入れます（`mac_app.py` の `add_licenses`）。

## 本体とワークスペースの分け方（何が更新で入れ替わるか）

| 置き場所 | 中身 | 更新で |
|---|---|---|
| 本体 | `app/` `tools/` `skills/` `skills-global/` `rules/` `docs/` `template/` `VERSION` `CHANGELOG.md` | 入れ替わる |
| ワークスペース | `data/` `minutes/` `CLAUDE.md` `AGENTS.md` `extensions/` `skills/` | 残る |
| ワークスペースの生成物 | `.bridge/`（画面のデータ・アイコン・表示専用の index.html）、`data/chat_logs/` など | 残る（作り直せる） |
| ホーム | `~/.config/bridge/home`（ワークスペースの場所）、`~/.claude/settings.json` のフック、`~/.codex/AGENTS.md` の案内 | 残る（`setup.py --link` が張り直す） |

## 使っている部品の版と脆弱性（`tools/deps.py`）

Three.js は npm のアーカイブを照合したあと、`tools/deps.py` の `_three_uuid` で UUID 用の乱数を Web Crypto に置き換える。`VENDOR.json` には置き換え後のファイルのハッシュを記録する。更新時に元の処理が変わっていたら、上書き前に停止する。新しい版の乱数生成を確認して置き換えの要否を見直す。

Toast UI Editor は配布元の開発が終わったため、`third_party/toastui-editor/` のソースを DayShirube で管理する。直したら `npm ci --ignore-scripts && npm run build` で `app/vendor/` と `VENDOR.json` を作り直し、ソースと一緒にコミットする（`node build.mjs --check` で一致を確かめる）。`tools/deps.py check` は本体と中の部品の既知の脆弱性を調べる。`update`・`fetch` の対象にはならない。`third_party/` は配布 ZIP に入れない。変えた点と手入れの手順は `third_party/toastui-editor/README.md`。

PowerPoint の図表設定は継承した値に書き込まず、配置の書き戻しを幅・高さと上下左右に限定する。Monaco は同梱の TypeScript だけを使い、外部ワーカーの指定を拒否する。どちらもアーカイブの照合後に `tools/deps.py` で変更し、変更後のハッシュを記録する。元の処理が変わったときやワーカーが一つに定まらないときは更新が止まる。新版の処理を確認し、変更の要否を見直してから `tests/test_deps_viewers.py` と `node --test tests/vendor-security.test.cjs` で再取得と動作を確かめる。

画面のライブラリ（`app/vendor/` の marked・DOMPurify・Mermaid・Toast UI Editor・Monaco・draw.io の表示用）と、配布版に入るもの（Python と中の OpenSSL・SQLite など、PyYAML、truststore、WebView2 SDK、NSIS、Codex CLI）の版を調べ、既知の脆弱性があれば知らせる。

```bash
python3 tools/deps.py check              # 新しい版と、今の版の既知の脆弱性
python3 tools/deps.py check --strict     # 未対応の脆弱性か、調べられなかったものがあれば失敗で終わる
python3 tools/deps.py update             # 画面のライブラリを、同じ大きな版（x）の中で上げる
python3 tools/deps.py update --major     # 大きな版も上げる（画面が壊れることがあるので、確かめてから）
python3 tools/deps.py update --now <名前> # 待ち期間をすべて飛ばす（手で確かめたうえで急ぐとき）
```

- **毎日の確認**: GitHub の `.github/workflows/dependency-watch.yml` が毎朝7時台に `check --strict` を走らせます。PC を開いていなくても動きます。失敗すると、この予定を最後に変えた人へ GitHub が通知します（GitHub の通知設定で Actions の失敗を受け取る設定が要ります）。対応するまで毎日失敗します。公開リポジトリに60日動きがないと、GitHub が予定を止めます。
- **知らせが来たら**: ①直した版があれば上げる ②読んで DayShirube に影響しないと確かめたら、`tools/deps_reviewed.json` に告知の番号・部品・版・理由・期限（100日以内）を書く。版が変わるか期限が過ぎると、また出ます。「たぶん大丈夫」では書きません。③影響すると確かめたら、同じ形に `"affected": true` を付けて書き、版を上げるか使い方を変える。未対応のまま残り、画面で赤くなります。「設定 → 自動」の「部品の告知の影響を確かめる」をオンにすると、②と③の記録を AI が行います（[自動で始める仕事](routines.md)）。
- **未確認**: 調べる先が無いもの（NSIS）と、中の版を確かめられない部品は「未確認」と出します。毎日の確認は失敗にしません。通信の失敗などで調べられなかったときは「未確認」と出し、失敗にします。
- 出る場所: Git の作業コピーだけです。配布版では一覧を出さず、調べる通信もしません。`/api/deps` の更新と `deps.py update` も断ります（試していない組み合わせを利用者の PC で作らないため）。
- 画面: 設定の左の欄の「開発者」に、まだ読んでいない告知があれば控えめな「確認待ち n」、影響すると確かめたもの（`affected`）があれば赤い「⚠ 脆弱性 n」、どちらも無く上げられる部品があれば「↑n」が付く（↑以外はサイドバーの下にも出る）。告知の多くは使っていない機能の話なので、確かめる前は赤くしない。対応不要と書くと、開いたままの画面からも1分ほどで消える。開くと一覧と「今すぐ調べる」「上げる」。serve が1日1回だけ調べる（結果はワークスペースの `.bridge/deps.json`）。
- 調べ方: 版は npm の公式レジストリ（draw.io は npm に公式の版が無いので、GitHub の jgraph/drawio のリリース）、脆弱性は OSV（api.osv.dev）。送るのは部品の名前と版だけ。OSV は載っていない部品にも「0件」と答えるので、次のものは `tools/deps_watch.py` が別に調べる。
  - draw.io: 開発元の GitHub の告知を読み、版の範囲と比べる。
  - 部品の中の部品: Mermaid と draw.io は `*.DEPENDENCIES.LICENSE.txt` の一覧、ほかは npm の依存の情報と、ファイルに残る DOMPurify の版を使う。
  - Python: 公式の版のコミットと、版の番号の両方で調べ、同じ 3.13 系で直ったと記録のあるものだけを除く。中の OpenSSL などの版は python-build-standalone の一覧、告知は Alpine Linux のものを使う。
  - Node.js: Node.js 公式の告知（`nodejs/security-wg` の `vuln/core`）で同じ系列の直った版と比べ、npm 本体は OSV で調べる。npm の中の部品は「未確認」と表示する。
- 待ち期間: 出てから7日たっていない版は上げない（乗っ取られた版の多くは数日で見つかって取り下げられる）。ただし今の版に既知の脆弱性があるときは、それを直す最小の版（OSV の修正された版以上で一番小さい版）だけは待たずに上げる（`fix_version`）。それより新しい版は待つ。
- PyYAML は版を固定し、自動では上げない。`tools/requirements-pyyaml.txt`（版と PyPI の全ファイルの SHA-256）を、初回起動（`first_run.py` が `pip --require-hashes` で入れる）と Mac アプリの作成（`mac_app.py`）が使う。上げるときは脆弱性の知らせを見てから、このファイルの版とハッシュを差し替える。Windows の同梱分（`windows_app.py` の `YAML_WHEEL`・`YAML_SHA256`）も同じ版にそろえる（`tests/test_pyyaml_pin.py` で確かめる）。
- 取り寄せ: npm の公式レジストリ（公開されている sha512 と照らし合わせる）と、draw.io の公式リポジトリのリリースの印の中身（`raw.githubusercontent.com/jgraph/drawio/v<版>/`）だけ。中身と版・sha256 は `app/vendor/VENDOR.json`。
- 守り: npm で取り下げられた版（乗っ取りなどで非推奨にされた版）は使わない。出てから7日たっていない版は待つ（乗っ取られた版の多くは数日で見つかって取り下げられるため）。
- 上げると `changelog.d/<日付>-deps-update.md` に1行残る（版を作るときに取り込む）。画面を再読み込みして、資料の図・メモ帳のエディタ・Markdown の表示を確かめてからコミットする。

