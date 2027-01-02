[← パック（職種や仕事ごとの機能のまとまり）](../packs.md)

### 本体の外のパックにできること・できないこと

| | 本体のパック（公式） | 本体の外のパック（自分・他の人） |
|---|---|---|
| 画面 | 本体と同じ画面で動く JS（`scripts`・`styles`） | **枠の中の画面だけ**（`screens`。sandbox の iframe。本体の画面・API・秘密に触れない） |
| サーバーで動くコード | `server.py` | **使えない**（置いてあっても読み込まない） |
| 本体とのやりとり | 本体の関数をそのまま使う | 窓口（`/pack-sdk.js` の `DayShirube.call`）だけ。権限を窓口が確かめる |
| 通信 | 制限なし | CSP で止める。`network` の権限と `pack.yaml` の `network:` に書いた宛先（https）だけ通す |
| 外のページへ移る | - | **使えない**。枠が移り始めると本体がその枠を止める（下の「枠が外へ移ったとき」） |
| スキル・ルール | そのまま | 入れる前に全文を確認の画面に出し、危ない行に印を付ける（pack-safety.md の①。エラーは申請・置き場の CI で断る） |
| ハーネス | 全部の種類 | 文の約束（`never`）と守るファイル（`protect`）だけ。コマンドを走らせる `after_edit` などは捨てる |
| データの雛形 | 使える | 使える（上書きしない） |

- サーバーの処理が要る機能は、公式のパックにするか、スキル（AI の手順。AI の操作は承認カードとハーネスで守る）で代わりにする。

#### 枠が外へ移ったとき

枠（`sandbox="allow-scripts"`）は自分のページを別のページへ移せて、CSP では止められない。移った先のページは同じ窓（`contentWindow`）のままなので、そのままでは窓口をパックの権限で使え、読んだデータを URL に入れて外へ出せる。

- 本体は枠のページの先頭に見張り（`tools/packs.py` の `FRAME_GUARD`）を入れる。ページが離れ始めると（`beforeunload`）本体へ知らせ、本体は次のページが話しかける前に枠を外して「止めました」と出す（`app/js/core/pack-frame.js` の `packFrameStop`）。2回目の読み込みも同じく止める。開き直すと元に戻る。
- 枠を外すと、たいていは外への通信そのものも取り消される。ただし、読み込みの途中ですぐ移るものは通信が出ることがあるので、書いた時点で断る。`pack check`（本体の外のパックはエラー）・申請（`pack_propose.problems`）・置き場の CI が、`location` への代入・`location.href`／`assign`／`replace`／`reload`・`navigation.navigate`・`history.back`／`go`・meta refresh・WebRTC・HTML の外へのリンクを見つける（`tools/pack_lint.py` の `FRAME_ESCAPE`。置き場の `tools/catalog.py` も同じ形）。説明の `docs/` は見ない。
- パックの画面は1枚のページで作る。外のページは `DayShirube.call("ui.openReference", {target})` で開き、ページの中の切り替えは `location.hash` か表示の切り替えで行う。

### 枠の中の画面（screens）

本文は、対象の選択・日付・件数・操作、記事名などから始めます。画面全体の名前はサイドバー、切り替え先の名前は上部タブに表示します。本文では同じ名前や説明を繰り返さず、空いた余白を詰めます。

スマホ版の「その他」には利用中の `screens` が並び、下タブにも追加できます。スマホの窓口は記録の読み書き、タスクと大枠の基本情報、タスク詳細・資料・チャットを開く操作、チャットの下書き、色と通知、スマホへの知らせの予約（`notify.at`）、集中モード（`ui.immersive`）です。スマホの枠は画面の点灯を保つこと（`navigator.wakeLock`）も許します。PC 本体に組み込む `scripts`・`styles` の画面と、PC 専用の窓口は PC 版で使います。パック内のファイルは HTML から相対パスで読みます。共通部品の `/pack-sdk.js`・`/pack-ui.js`・`/pack-ui.css` などは、配信時に接続先のパスに合わせます。

```yaml
# pack.yaml
screens:
  - {route: hello, title: あいさつ, file: index.html, group: record, key: k}   # サイドバーの「記録」の最後に出し、k で開く
cards:                        # 今日の画面に出す小さな欄（枠の中の HTML。窓口は screens と同じ）
  - {slot: today.personal.side, title: あいさつ, file: card.html, height: 150}   # slot: today.top・today.side・today.personal・today.personal.side。height: 60〜480
talk:                         # 説明の「話すとこうなる」（3つまで）。say: チャットでの一言 / then: AI がすること / shot: 結果の画面（パックのフォルダの png・jpg・webp・gif。任意）
  - {say: "今週の動画を探して", then: "字幕のある動画を3本選び、「動画」に並べます", shot: docs/videos.webp}
routines:                     # 「設定 → 自動」で本人が入れられる AI の仕事（3件まで。書き方は docs/routines.md）
  - {id: today, title: 今日の分を作る, when: {every: daily, at: "07:00"}, done: "data/x/{date}.json", ask: "今日（{date}）の分を作ってください"}
permissions: [tasks]          # tasks: タスクと大枠を読む / network: 通信（network: に宛先）
network: [https://api.example.com]   # 宛先は https のホスト。共用のホストは https://raw.example.com/owner/repo/ のように「/」で終わるパスまで書くと、その下だけに絞れる
```

```html
<script src="/pack-sdk.js"></script>
<script>
  const tasks = await DayShirube.call("tasks.list");          // 権限 tasks
  await DayShirube.call("store.set", { value: { n: 1 } });    // パックごとの保存先（data/pack-store/<id>.json。256KB まで）
</script>
```

| 窓口 | 要る権限 | 中身 |
|---|---|---|
| `tasks.list` | tasks | タスク（id・題・状態・優先度・期限・次の一手・大枠）。`{projectIds: ["大枠のID"]}` を渡すと指定した大枠だけを返し、担当 `assignee`・開始日 `start`・親の ID `parent` が加わる。空の配列は0件。同時に `history: true` を指定すると、実際に完了へ変更した日付の一覧 `completedDates` と、待ちタスクの開始日 `waitingSince` を返す。 |
| `projects.list` | tasks | 大枠（id・名前・色） |
| `ui.showReport` | - | この端末で画面に関連付けた HTML 資料を開く。引数なし。設定は `data/pack-reports/<id>.json` に置く。資料とパックの切り替えは本体が表示する。 |
| `ui.openReference` | - | 利用者が押した参照を本体側で開く `{target}`。登録資料の絶対パス、`chat:会話ID`、Web資料のURLに対応し、資料や会話の中身はパックに返さない。URL はすぐには開かず、行き先のアドレスと［ブラウザで開く］を出す（パックが読んだ内容を URL に入れて外へ出すのを防ぐため）。 |
| `ui.openTask` | tasks | タスクの詳細を開く `{id}` |
| 案件の情報 | tasks | `projects.list({cases:true})` は目的・期限とWikiの利用可否を追加。`tasks.list({projectIds, caseNotes:true})` は完了条件・待ち先・直近の作業記録・再開メモ・タスクの節目・関連資料を追加。 |
| 案件の詳細を開く | tasks | `ui.openTask({id, detail:"issue"})` はプロジェクト管理の課題詳細（単体では通常の詳細）。`ui.openProjectWiki({projectId})` はプロジェクト管理が有効なときに大枠のWikiを開きます。 |
| `chat.draft` | 毎回本人が確認 | `{text}`（4000文字まで）。本文を確認すると、ワークスペースで始める新しい会話に下書きを作る。PC でそのパックを開いていれば右下に表示する。戻り値は追加なら true、キャンセルなら false。送信は本人がチャットで行う。 |
| 画面の横で話す `chat.draft` | 利用者が押した操作の中だけ | `{text, beside:true}`。開いているパックの画面の横にチャットを出し、入力欄に `text` を入れる。全文が見え、送信は本人が押すため、確認の画面は出ない。本人が書きかけた文は残し、その下に足す。横に出せないとき（スマホ・ほかの画面など）は通常の `chat.draft` と同じ確認になる。この操作で開いたチャットの間は、返事が届いてもパックの画面を読み直さない（読んでいた場所と書きかけを保つため。データの変化はパックが自分で読み直す）。標準パックでは `DSUI.chat(text, {draft: true, beside: true})` で同じ画面の小窓を再利用する。部品では `DSUI.chat(text, {beside: true})`。 |
| 写真付きの `chat.draft` | 毎回本人が写真を選択 | `{text, choosePhotos:true}`。本体の確認画面で本人が選んだ写真を添えて、ワークスペースで新しいチャットの下書きを開く。パックに返すのは追加できたかどうかだけ。 |
| `ui.toast` | - | 下に一言出す `{text}` |
| `ui.style` | - | 本体の色（`--ink`・`--surface`・`--accent` など） |
| `ui.resize` | - | 欄（`cards`）の高さを変える `{height}`（60〜480px）。出すものが無いときは `0` で欄ごと隠せる。隠れている間も動き続け、高さを渡すとまた出る |
| `ui.openScreen` | - | 同じパックの画面を開く `{route}`（欄から画面へ） |
| `notify.at` | - | この時刻にスマホへ知らせる `{tag, at, title, body}`。`at` はミリ秒の時刻（今から24時間以内）、`title` は80字・`body` は200字まで。同じ `tag`（40字まで。本体が頭にパックの id を付ける）は置き換え、`at: null` で取り消す。送るのは PC の入口（`tools/webpush.py`）で、届くのはスマホの「設定 → 通知」をオンにした端末だけ。時刻が来た分は、置き換えても取り消さずに送る。PC・スマホの画面の両方で使える |
| `ui.immersive` | - | スマホの画面で、下のタブと AI のボタンを隠す `{on}`（`false` で戻す）。いま見えているパックの画面からだけ効き、ほかの画面に移ると本体が戻す。隠している間も、パックの画面の中に戻るボタンを置く。PC の画面には無い（呼ぶと断られる） |
| `githubWatch.list`・`githubWatch.change` | github-watch | セキュリティ確認専用。ローカルPCの `POST /api/security-github` で承認済み連携の状態取得、連携・再取得・解除。開始と解除は本体で本人に確認する。GitHub CLI で既定ブランチの未解決 Dependabot アラートを毎日／毎週、最新の更新順で80件まで読み取る。別途承認した CodeQL は同じ頻度で最大500件（500件到達時も一部取得）。取得状況と再試行は独立。台帳が224 KiBを超える場合は CodeQL の反映を保留する。認証情報は枠に渡さない |
| `github.status`・`github.get`・`github.setToken`・`github.clearToken` | github-token | GitHub の動き（`github-pulse`）専用で、`network` に `https://api.github.com` があるときだけ。ローカルPCの `POST /api/pack-github`（`tools/pack_github_token.py`）で、秘密の保管庫の `github-public-read` のトークンを付けて GitHub を読む。読めるのはリポジトリの検索・1つのリポジトリの話題の検索・版の一覧だけ（GET）。返すのは公開リポジトリの分だけで、非公開のリポジトリも読める従来型のトークンは断る。トークンの入力と削除は本体のダイアログで受け、枠にはトークンを渡さない（返すのは入っているかと種類だけ）。トークンが無いときはログインなしで読む |
| `osvWatch.available` | osv-watch | セキュリティ確認専用。編集サーバーによる定期照会を使えるかを返す。対象は登録した公開部品と固定版、宛先は `https://api.osv.dev`。利用には network と records の宣言も必要 |
| `store.list` | records | `{group}` でグループの個別記録を一覧にする。戻り値はキーから各記録の `index` への対応表 |
| `store.get`（一時集計） | - | `{key:"@snapshot"}` は有効なパック自身の `.bridge/pack-snapshots/<id>.json` 専用。更新処理が `{captured: 集計時のUnix秒, value: 集計値}` を書く。画面は読み取り専用。通常バックアップ外で最大256 KiB。26時間経過後の次の読み込みで消し、未取得時と同じく `null` を返す。秘密は置かない。 |
| `store.get` / `store.set`（個別記録） | records | `{group,key}` を添えて1件を読む・書く。書き込みには `value`、競合検出には `expected` を渡す。各記録256 KiB、パック合計64 MiB。グループはUTF-8で70バイトまで、キーは英小文字・数字・ハイフン・アンダースコアで1〜40文字 |
| `store.get` / `store.set` | - | パックごとの保存先を読む・書く `{value}`。読み込んだ値を `expected` に添えると、別の画面が先に更新した場合は保存を止める。初回の値は `null` |

- 会計帳簿の `store.set`（`journal`・`seal`・グループ指定なし）では、Mac の本人確認（最長90秒）と保存のため、結果を最大120秒待ちます。その他の保存は従来どおり15秒です。時間切れの後に保存が完了することがあるため、再送する前に帳簿を開き直して内容を確認してください。
- 古い本体でその機能以外も使うパックは、権限を `optional_permissions` に宣言できます。対応する本体では権限の確認画面に表示されます。パック側で、その機能を使えないときの表示を用意します。
- 枠は `sandbox="allow-scripts"` と `allow="clipboard-write"`（クリップボードへの書き込み。表を他のアプリに貼る用）だけなので、**`<form>` の送信（submit イベントも起きない）と `alert()`・`confirm()` は使えない**。登録はボタンの click と Enter キーで受け、消す確認は画面の中（2回押す・「元に戻す」）で行う。ファイルのダウンロードもできないので、書き出しはスキル（AI）に任せる。
- サイドバーの置き場は `group`（`plan` 計画・`work` 業務・`record` 記録・`info` 情報）か `after`（その画面の後ろ）。どちらも無ければ「拡張」の見出しの下（AI の後）。`key` は開く文字キー（英小文字1字）。本体の画面のキー（c・p・a・t・b）と画面の中の操作のキー（n・m・s・v・x）に重なると振らない。`key` が無く、数字（1〜0）も埋まっている画面には、route の文字から空いている文字キーを自動で振る。
- 窓口に無いもの（秘密・ファイル・チャットなど）は断る。足すときは `app/js/features/packs.js` の `PACK_BROKER` に、要る権限と一緒に足す（`notify.at` は `app/js/features/pack-notify.js`）。スマホの窓口は `app/js/mobile/pack.js`。
- 窓口が無い画面（PC の `ui.immersive` など）で呼ぶと「使えない窓口です」で断られる。パックは `catch` して、無いときはその機能を使わない作りにする。
- 枠のファイルは `/pack-frame/<id>/<file>` で配る（html・js・css・json・画像・woff2・動画の webm / mp4）。
- **写真・動画はパックのフォルダの中のものだけ**を `<img>`・`<video>` で出せる（CSP の `img-src 'self'`・`media-src 'self'`。動画は範囲の指定に応えるのでシークできる）。外のサイトの画像・動画の埋め込み（iframe）はできないので、外の動画は `ui.openReference` でリンクとして開く。
- 図を Mermaid で描くときは、本体と同じもの（`/vendor/mermaid.min.js`）を枠から読める。

画面の初期表示にローカルのレポートを使う場合、スキルはワークスペースの `data/pack-reports/<id>.json` にルート名と `data/docs/` からの相対パスを保存する。私用の資料の関連付けはその端末の Git 管理外に置く。

```json
{"summary": {"file": "サンプル/月別集計.html", "title": "月別集計", "screen_title": "入力"}}
```

画面が `DayShirube.call("ui.showReport")` を呼ぶと、登録されたレポートを先に表示する。資料の中身は本体側の独立した iframe で読み込む。登録やファイルがないときは通常のパック画面が開く。配色に追従する HTML は親からの `message` の `dayshirubeReportTheme`（`light` または `dark`）を受け取る。

### カードを開いたときの説明

標準パックと手元のパックは各パック直下の `README.md` を表示する。マイパックの「自分の改造」も、各拡張直下の `README.md` にある文章・手順・表を読める。本文が無いときは概要と中身の表が出る。

公式カタログの「あいさつ（見本）」「集中タイマー」の初版には、本体の `docs/pack-catalog/<id>/README.md` に操作ガイドがある。署名済みの一覧で中身のハッシュがガイドの対象版と一致したときに表示する。追加後は各パックの README を優先し、同じ公式版で README が無ければ同じガイドが開く。

### パックの説明（README.md）に載せる図

- 画像（png・jpg・gif・webp）と SVG は `![説明](docs/x.png)`、draw.io は `![図](docs/x.drawio "高さ")`、HTML は `![見本](docs/x.html "高さ")`（枠の中で動く。通信できない）、Mermaid は ```mermaid のコードで書く。
- ファイルは `/pack-doc/<id>/<path>` で配る（`tools/packs.py` の `doc_file`）。入れる前のパックも読める。配るのは上の種類だけで、パックのフォルダの外・隠しファイルは読めない。HTML と SVG は CSP の sandbox の中で動き、本体の画面や API に触れない。
- 画面の写真は試験用のデータで撮る（本人のタスク・人名を写さない）。絵が要るときは画像生成（Codex など）で作ってもよい。
