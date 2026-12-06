# AI bot

> 最終更新: 2026-12-06
> 変更履歴: [CHANGELOG.md](../CHANGELOG.md)

## 要約

| 項目 | 内容 |
|---|---|
| 何か | 役割ごとの AI（bot）が、決めた時刻に自分で動き、結果と「やってよいか」の案を受信箱に出す仕組み |
| 安全の考え方 | bot は**読むだけ**。書き込み・送信は、本人が案を承認したときだけ DayShirube が実行する |
| 置き場所 | 定義はワークスペースの `data/bots/<id>.yaml`（1体1枚）。結果は `.bridge/bots/`（生成物） |
| 画面 | サイドバーの AI › **AI bot**（`#/bots`）。左に「確認待ち」（全 bot の決めていない案）と bot の一覧、選ぶとその bot との会話（定期の結果と案もそこに流れる） |
| 外とつなぐ | Slack（任意。設定 › 連携）。設定後は連携の欄に表示。結果を DM に送り、DM で話しかけると AI が返事をする |

## 流れ

```mermaid
flowchart LR
  T[きっかけ<br>決めた時刻・今すぐ・Slack] --> R[bot が動く<br>Claude Code・読むだけ]
  R --> I[受信箱<br>結果と案]
  I -->|承認| X[DayShirube が実行<br>tasks.py の決まったコマンド]
  I -->|見送る| D[何もしない]
  R -.->|つないでいれば| S[Slack の DM]
```

- serve が 30 秒ごとに見て、時刻が来た bot を**1体ずつ**動かします。決めた時刻から 30 分を過ぎた回は飛ばします（PC を後から起こしても、まとめて動かさない）。
- 1日に動く回数の上限（`max_runs_per_day`）を超えたら動きません。「今すぐ実行」も数えます。
- 1回の上限は 15 分です。

## 話しかける

- bot を選ぶと、その bot との会話が出ます。定期の結果（と案）も、その bot の発言として同じ流れに出ます。
- 通常のチャットと同じく、入力欄の下の「AI」メニューで Claude または Codex を選べます。この設定は bot ごとに保存され、次の送信から適用されます。Claude の利用上限が出たときは、Codex を選んで続きから話せます。
- その隣でモデルと「深さ」を選べます。会話用の選択は bot と AI の組み合わせごとに保存し、次の送信から適用します。Claude の「既定」は bot 定義の `model`（省略時は Claude Code の既定）です。Codex の「既定」と両方の「深さ」の既定は、それぞれの CLI 設定に従います。
- 下の欄から話しかけると、bot は自分の役割のまま返事をします。本人と話しているあいだは、チャットの「安全」モードと同じ権限で、頼めばデータを直します（自分で動くときは読むだけ）。それ以外の許可が要る操作（push・外部への通信など）は、チャットと同じ承認カード（［許可］［拒否］。`tools/chat_approve.py`）が会話に出て、答えるまで bot が待ちます（3分で拒否。Claude・Codex とも。Codex は Codex App Server でチャットと同じく動かす。答えた結果は会話に1行で残る）。通知をオンにしていれば、許可待ちを OS の通知でも知らせ、押すとその bot の会話を開きます。
- 入力欄はチャットと同じく、画像（貼り付け・ドラッグ＆ドロップ・＋ボタン。1回に5枚まで）、Word・PDF・Excel などのファイル（`data/chat_logs/files/` に置き、場所を発言に書き足す）、＋ボタンからの登録フォルダの挿入、マイクボタンか Ctrl+M（入力していないときは M）の音声入力が使えます。貼った画像の控えは `data/chat_logs/images/` に残ります。
- 会話は bot ごとに1本です。AI を切り替えると、bot の役割と直近のやり取りの本文を引き継ぎます。定時と「今すぐ実行」は Claude Code で動き、前回の会話以降に出した結果を次の発言と一緒に渡します。
- 「bot を作る」で役割の見本か「自分で決める」を選ぶと、チャットで役割を相談しながら新しい定義を作れます（見本は `app/js/features/bots-home.js` の `BOT_STARTERS`）。
- `#/bots?<id>` でその bot を開きます（OS の通知を押したときも）。会話は `.bridge/bots/chat/<id>.json`。

## 定義（data/bots/<id>.yaml）

```yaml
name: 見張り役
icon: 🔭
description: 一覧に出す一言
enabled: false          # true で、下の時刻に自分で動く（画面のスイッチでも切り替え）
when:
  - at: "10:00"
    days: workdays      # workdays（営業日）/ daily / mon,wed,fri
max_runs_per_day: 3
chat_agent: claude      # 会話に使う AI。claude / codex。省くと claude
model: sonnet           # Claude のモデル（sonnet / opus / haiku / fable）。省くと Claude Code の既定
max_proposals: 5        # 1回に出す案の上限
auto_approve: [worklog] # 「次回も許可」したコマンド。この種類の案は聞かずに実行する（画面の「次回も許可」で足し、上の帯の印で外す）
slack: true             # Slack をつないでいれば、結果を DM に送る
role: |
  役割（何を見て、何を案にするか）を文で書く
```

- 新しい bot は、このファイルを1枚足すだけです。初期設定では「秘書」「見張り役」の2体が入ります（どちらもオフ）。
- 役割を変えたいときは `role` を書き換えます（チャットで「見張り役の役割に〇〇を足して」と頼めます）。

## bot ができること

| 種類 | できること |
|---|---|
| 読む | ワークスペースのファイル（`Read`・`Grep`・`Glob`）、`tasks.py` の読むだけのコマンド（`summary`・`capacity`・`report`・`search` など）、`git log`・`git diff` |
| できないこと | ファイルの書き換え、Web、秘密の保管庫を読むこと、外への送信 |

案は3種類です。

| 案 | 承認すると |
|---|---|
| 実行（`command`） | `tasks.py worklog`・`set-status`・`learn-note` のどれかを実行する。これ以外のコマンドは「実行できない案」になる。「次回も許可」で承認すると、そのコマンドを `auto_approve` に足し、次の結果からは同じ種類の案を聞かずに実行する（チャットの承認カードと同じ考え方） |
| 下書き（`draft`） | 文面をコピーする（催促・報告など） |
| チャットで頼む（`ask`） | 新しいチャットに依頼を送り、実行状況と結果を元の bot の会話に返す |

### チャットに頼んだ結果を見る

```mermaid
flowchart LR
  A["&nbsp;本人が依頼を承認&nbsp;"] --> B["&nbsp;順番待ち&nbsp;"]
  B --> C["&nbsp;新しいチャットで実行&nbsp;"]
  C --> D["&nbsp;元の bot に結果を表示&nbsp;"]
```

- 「チャットで頼む」を押すと元の bot の会話に依頼カードが出ます。チャットの実行枠が空くと、ワークスペースで「安全」モードのチャットを始めます。
- 会話が作られたら「チャットを開く」で進捗を確認できます。チャットの上部にある「依頼元」から bot へ戻れます。結果の本文と、返答に含まれる成果物のリンクは元のカードに表示します。画面を閉じていてもサーバーが依頼を処理します。
- サーバーの再起動後も順番待ちの依頼は残ります。実行中に止まった依頼や失敗した依頼は、カードの「再試行」で新しいチャットを始められます。

### 別のチャットや AI bot に分担を頼む

1. PC 版のチャットまたは AI bot で「別の相手に頼む」を押します。bot の案から始めるときは「依頼先を選ぶ」を押します。
2. 新しいチャット（使う AI を選ぶ）・既存のチャット・AI bot から選び、相手に渡す依頼を書きます。「依頼先を追加」で1回に最大5件まで、相手ごとに違う依頼を送れます。チャットから頼んだ新しいチャットは、依頼元の会話と同じフォルダで動きます。
   - チャットの AI が返事に依頼カード（```delegate）を書いたときは、カードの［依頼する］を押すだけで新しいチャットに頼めます（結果がそろうと元の会話が自動で再開）。AI が自分で依頼を送ることはありません。
3. 「依頼する」を押すと、元の画面に各相手の進捗と結果が出ます。依頼カードから依頼先や依頼元の画面を開けます。

- 既存のチャットへの依頼は Claude Code・Codex に対応します。相手は会話の文脈を使って返答します。bot は Claude Code で読み取り・検索を行い、依頼も1日の実行上限に数えます。定時のスイッチをオフにしている bot にも依頼できます。
- 自動再開を選ぶと、全件の結果がそろったあと、元の Claude Code・Codex の会話で一度だけ返事を作ります。依頼元が bot の場合は、元の bot で結果をまとめるよう指定できます。ブラウザーを閉じていてもサーバーが処理を続けます。
- 失敗や中断があれば、その依頼をカードから再試行できます。bot がファイルの書き換えや外部送信を提案した場合は、案を本人が確認します。チャットでは結果を入力欄に入れて、手動でも続けられます。
- 相手に共有するのは入力した依頼文です。bot に資料を読ませたい場合は、登録済みのフォルダやワークスペース内のパスを依頼文に入れます。

## Slack

Socket Mode で PC から外向きにつなぐので、公開の URL もサーバーも要りません。アプリは本人が自分の Slack ワークスペースに作ります。

1. DayShirube の URL の `#` 以降を `#/settings?tab=integrations&setup=slack` に変え、Slack の「つなぐ」を開く。[Slack のアプリ管理画面](https://api.slack.com/apps)で「Create New App」→「From a manifest」を選び、DayShirube の「manifest をコピー」で写した内容を貼る（`python3 tools/slack_link.py manifest` でも出せる）。
2. Basic Information › App-Level Tokens で、`connections:write` のトークン（`xapp-…`）を作る。
3. Install App でワークスペースに入れ、Bot User OAuth Token（`xoxb-…`）をコピーする。
4. Slack の自分のプロフィールで「メンバー ID をコピー」（`U…`）。
5. DayShirube の設定 › 連携の Slack で3つを入れて「つなぐ」。鍵は秘密の保管庫（`slack-bot`）に入ります。

- 自分のワークスペースだけに入れるアプリ（社内用）は、Slack の審査は要りません。会社のワークスペースでは、管理者の許可が要ることがあります。
- 話しかけてよいのは、登録したメンバー ID の本人だけです。DM の「bot」で一覧、「bot <id>」で今すぐ動かす、「新しく」で会話を始め直します。ほかの言葉は、チャットの「安全」モードと同じ権限の AI に渡して返事をします。
- 案の承認は DayShirube の画面でします（Slack には案の見出しだけを送ります）。

## コマンド

```bash
python3 tools/tasks.py bots              # bot の一覧と、今日動いた回数・次に動く時刻
python3 tools/tasks.py bots run <id>     # 今すぐ1回動かして、結果を出す
python3 tools/tasks.py bots inbox        # まだ決めていない案
python3 tools/slack_link.py manifest     # Slack のアプリの manifest
```

## コード

| ファイル | 役割 |
|---|---|
| `tools/bots.py` | 定義の読み込み・いつ動くか・実行（Claude Code を読むだけの権限で）・受信箱・案の承認 |
| `tools/slack_link.py` | Slack の Socket Mode・DM に送る・manifest |
| `tools/parts/27_bots.py` | serve の裏の実行・API（`/api/bots`）・CLI・Slack の DM への返事 |
| `tools/chat_requests.py`・`tools/parts/28_chat_requests.py` | チャットと bot の依頼を保存・起動し、結果を依頼元に返す。分担した依頼の完了を待ち、自動再開や bot のまとめを起動する |
| `app/js/features/bots.js` | 画面（bot の一覧と、bot ごとの会話・案の承認） |
| `app/js/features/bots-approve.js` | 話している最中の承認カード（チャットの承認カードと同じ見た目。`/api/bots` の `approve`・`approval-command`） |
| `app/js/features/bots-home.js` | 「確認待ち」（全 bot の決めていない案）・「bot を作る」の役割の見本・会話が空のときの話しかけの例 |
| `app/js/features/slack.js` | 設定 › 連携の Slack のカード（`/api/slack`） |
