[← いろいろな AI とつなぐ（Claude・Codex・Antigravity ほか）](../agents.md)

## DayShirube AI（個人の OpenAI API キーと Cloud）

決定の経緯を尋ねると、秘書は当時の理由と最新の方針を、記録の日付・出典とともに答えます。解除条件や実施状況についても、確認できた記録を使います。たとえば会議で実施日だけを決めた場合、回答で確認できるのはその予定までです。

同じ案件で午前と午後の決議が食い違うときは、それぞれの時刻と内容を示します。午後の議事録が午前の決議に触れておらず、ほかに優先関係を示す資料もなければ、午後の決議が記録上の最新で、午前の決議の扱いは未確認だと答えます。取り消しを明記した決議があれば、その出典を添えて現方針を説明します。

確定議事録と、後日書かれた同じ会議の出席者メモが食い違う場合は、議事録に基づく現方針を先に示し、メモとの相違と両方の出典を添えます。正式な訂正や、その後の変更決議が確認できた場合は、その内容を現方針に反映します。

個人の OpenAI API キーを読めない場合、接続済みの PC では Cloud 経由で続けます。Cloud ではモデル・指示・道具の定義を入口が決めます（`agent_step`、`gpt-6-luna`）。どちらの接続も同じ道具（`tools/bridge_ai_agent.py`）を使い、ファイルを読む・書く・`tasks.py` を動かすのはこの PC。書き換えたあとの check → html → sync も PC が自動で回す。PDF・Word・Excel・PowerPoint は、読む道具が中の文字だけを取り出して渡す（`tools/doc_text.py`。PDF は macOS の PDFKit、ほかの OS は pdftotext。中の図・スキャンした PDF は読めない）。PNG・JPEG は画像として AI に渡す（`tools/agent_images.py`。長い辺 1600px・1枚 180,000 文字までに縮め、会話に残すのは直近2枚。`drawio png`・`doc shot` が書く一時フォルダの PNG も読める）。図を作ったら画像にして見て直す。スキルは本体の `skills/` とワークスペースのものに加え、`skills-global/` の資料作成（`doc-writing`）・図（`drawio`）も使う。許可が「データの変更は確認」のときは、ファイルの書き換えと `tasks.py` のデータを変えるコマンドの前に承認カードで聞き（読むだけのコマンドは聞かない。拒否すると変更せずに続ける。承認カードを出せない依頼では変更しない）、「おまかせ」は聞かずに変える。Cloud は1依頼は呼び出し24回・$0.10・ウェブ検索3回まで、1日の依頼は試用30回・有料200回まで。入口が古い版のときは1回の呼び出しで答える。AI が読んだワークスペースの内容は中継を通って OpenAI に送られる（保存しない設定）。評価は `tests/bridge_ai_eval/`（ワークスペースの一時複製で依頼を流して採点。`--compare-to claude` で同じ依頼を Claude Code にもさせ、その仕事を手本に並べて比べる採点も付く。ランナー `agent-haiku`・`agent-sonnet` は同じループを Claude の Messages API で動かす実験用で、`tools/claude_api.py` が項目と応答を変換する。認証は `ant auth login` か ANTHROPIC_API_KEY。Cloud の中継は OpenAI のみ）。 朝の確認はタスクサマリと日誌を中継に送り、時間割を下書きする。「今なにする？」は個人キーがあれば本人契約を使い、キーがない連携済みPCでは候補とサマリを中継に送る。

**Claude API（開発版のみ）**: DayShirube Dev のチャットでは「Claude API」も選べる（`tools/claude_api_chat.py`。見分けは、見本のワークスペースの親フォルダにある `.dayshirube-dev`）。上の道具つきエージェントのループを、本人の Anthropic API アカウントで動かす従量課金の接続。認証は ANTHROPIC_API_KEY、無ければ `ant auth login` のサインイン。モデルは Opus 5.5（既定）・Sonnet 5.5・Haiku 5.5。許可は「データの変更は確認」と「おまかせ」。画像は渡せない。普段のワークスペースと配布版には出ない。開発版の保管庫に OpenAI のキーが無ければ、Codex（API キー）のログインのキーを使う。依頼は先に振り分ける（OpenAI の Decisions API。使えるキーが無ければ Haiku が判定）: 軽い質問はタスクのサマリだけを添えた1回の呼び出し（モデル未指定なら Haiku）、タスクの追加・変更はルールの基本と記録の章だけで道具を回し、ほかはいつものルールで回す。

有料プラン（こちらで AI の代金を払う形）の試作で、原価を測るための口です。ChatGPT のプランの Codex とは別の AI「DayShirube AI」としてチャットと AI エージェントタブに出ます。モデルは `data/profile.yaml` の `agents.codex-api.models`（例: `gpt-6.1-terra`・`gpt-6-luna`）。

1. OpenAI のサイトで API キーを作り、使いすぎないよう月の上限（予算）を決めておきます。
2. 画面のメモ帳にキーを貼ります。自動で秘密の保管庫に移ります（名前は `openai-api` にしておくと確実。無ければ OpenAI のキーのうち名前に open を含む、いちばん新しく保管したものを使う）。
3. チャットの AI の欄で「DayShirube AI」を選びます。作業のモデルは既定で `gpt-6.1-terra` です。`data/profile.yaml` の `agents.codex-api.models` に登録した、道具を使える OpenAI モデルをチャットで選べます。PC の予算目安に達すると `gpt-6-luna` で続けます。
4. 「AI エージェント → DayShirube AI」と「設定 → プランと利用状況」で費用を確認できます。作業途中で止まったときも、取得できた使用量と費用を記録します。単価は `tools/codex_api.py` の `PRICES` と `agents.codex-api.prices`（`モデル: [入力, キャッシュ読み込み, 書き込み, 出力]`）を使います。単価が分からない場合は「単価不明」と表示し、集計額から除きます。以前の Codex（API キー）の利用記録も集計します。

作業ではファイルの読み書きと DayShirube のコマンドが使えます。任意のコマンドの実行やテストは Codex または Claude Code に頼みます。相対パスはワークスペース、作業フォルダの順に探します。新しい相対パスのファイルはワークスペースに作ります。

メモ・文字起こし・見積書をもとに作る資料は新しいファイルへ保存します。比較表に載せる金額・日付・番号は、参照した資料ごとに照合します。評価では、利用上限などで実行が完了しなかった回答を採点と手本比較の対象から外し、有効件数を表示します。

### 決まった仕事を「1回で済ませる」試作

AI に何度もファイルを読みに行かせる代わりに、DayShirube がデータ（`tasks.py summary`・今日と前の日誌）とルール（時間割の組み方・daily の書式）を先に集め、OpenAI の API を1回だけ呼びます（`tools/oneshot.py`）。今は朝の計画だけ。結果は比べるための下書きで、`data/daily/` には書きません。

```bash
python3 tools/oneshot.py morning --model gpt-6-luna      # 朝の計画（既定は gpt-6-luna）。結果は .bridge/oneshot/
python3 tools/oneshot.py list                            # 今までの結果と代金
```

- 使った量は `.bridge/oneshot_usage.jsonl` に残し、AI エージェントタブの DayShirube AI の一覧にも「朝の計画（1回で済ませる試作）」として出します。
- Responses API の応答は `store: false` でアプリケーション状態への保存を無効にします。OpenAI の不正利用監視ログには、入力や出力が標準で最大30日保存されることがあります。[出典：OpenAI API のデータ保持](https://developers.openai.com/api/docs/guides/your-data)
- 2026-11-29 の試し: 入力 約3,200 トークンで、Luna 約 $0.002（21秒）・Terra 約 $0.011（16秒）。

### DayShirube AI を使わないワークスペース

会社の業務など、外部の AI（OpenAI）にデータを送りたくないワークスペースでは、画面の「設定」で DayShirube AI を「使わない」にします（`data/profile.yaml` の `bridge_ai: false` を書く）。

- チャットから DayShirube AI と Codex（API キー）が消え、AI エージェントタブにも出ません（続きの会話を送ろうとしても止まる）。
- 今日の「今なにする？」は、AI を使わずルールだけで選びます（`decide.rule_pick`。待ちのタスクは外す）。
- Claude Code・Codex（ChatGPT のプラン）・Antigravity は、それぞれの契約のまま使えます。

### 使える量の枠

DayShirube AI の Cloud チャットでは、稲妻の速度メニューから［高速］を選べます。高速は Cloud の対応版が必要です。GPT‑6 Luna の高速単価で利用枠を予約し、OpenAI が実際に処理した速度の単価で精算します。高速のモデル単価は標準の2倍です。[出典：GPT‑6 Luna の料金](https://developers.openai.com/api/docs/models/gpt-6-luna)

招待βのCloud中継では、同じアカウントのPCが1つの試用枠を共有します。dev の枠は初回から14日・原価合計0.50米ドルです。チャット・朝の計画・「今なにする？」の依頼が残枠に収まらないときや、試用期限の後は、AIを呼ぶ前に停止します。

AI または AI ＋ Cloud の契約で使う残高は「設定 → プランと利用状況」で確認できます。アカウントに付与された枠、付与分の残りと期限、追加購入分の残りと次の期限を米ドルの API 原価で表示します。同じアカウントの PC はこの残高を共有します。設定画面には、この PC のチャットが個人 API キーとプラン枠のどちらを使うかも表示します。

- テスト条件は契約期間ごとに $5 分、追加は1回500円で $1.50 分です。表示する金額は接続先の Cloud が返します。
- 中継は契約分、追加購入分の順に消費します。契約分は Stripe の契約期間で更新し、追加購入分は購入から6か月まで次の期間にも使え、期限の近いものから使います。依頼に必要な残高が足りないときは処理を止めます。
- 追加購入を受け付けているときは「AI利用枠を追加購入」から Cloud の購入画面を開きます。対象アカウントと金額を確認して Stripe で支払うと、入金確認後に残高が増えます。
- 個人 API キーでの利用は、この PC の予算目安（`bridge_ai_quota.monthly_usd`）と用途別の推定原価に反映します。予算に達するとチャットは軽量モデルを使います。PC で予算目安を増やす操作では契約の残高は変わりません。

### DayShirube AI（振り分けて、安く済むものは1回で）

チャットの AI「DayShirube AI」は、依頼ごとに Decisions API で行き先を選び、安く済むものは1回の呼び出しで、それ以外だけエージェントで動かします（`tools/bridge_ai.py`、アダプタは `agents.BridgeAI`）。個人の OpenAI API キーを保管するか、Cloud に接続すると選べます。

```mermaid
flowchart TD
  A["&nbsp;チャットの依頼&nbsp;"] --> B["&nbsp;Decisions API で行き先を選ぶ&nbsp;"]
  B -->|朝の計画| C["&nbsp;1回で計画の下書き（Terra）&nbsp;"]
  B -->|軽い質問| D["&nbsp;1回で答える（Terra）&nbsp;"]
  B -->|それ以外・自信 0.7 未満| E["&nbsp;DayShirube AI の道具で作業&nbsp;"]
```

- チャットには「振り分け」の行（行き先と確信度）が出ます。朝の計画は下書きで、日誌には書きません（「この計画で日誌に保存して」と頼むとエージェントが書く）。
- 軽い質問には、タスクのサマリと直前のやり取りを添えて答えます。ファイルは読めないので、調べ物が要るときはそう答えます。
- 会話と道具のやり取りは `.bridge/bridge_ai/<会話>.json` に記録します。以前 Codex に渡した会話を初めて自身の道具で再開するときは、直前のやり取りの要約を添えます。
- 1回で済ませる処理は既定で Terra を使います。処理に失敗した場合は自身の道具で続けます。
- 2026-11-29 の試し（同じ会話で3回）: 朝の計画 約 $0.009・軽い質問 約 $0.004・ファイルを読む作業（Codex・Luna）約 $0.003。振り分けは1回 約 $0.00003。

### Decisions API（選ぶだけの判断）

OpenAI の Decisions API（`POST /v1/decisions`、モデルは `gpt-6-luna` だけ）は、用意した選択肢から1つを選ぶだけの API です。文章を書かせないので速く（1秒以内）、出力の代金がかかりません（入力 $0.10／100万トークン）。`tools/decide.py` から使います。

- **今なにする？**（今日の画面）: 終わっていないタスク（最大250）と「休む」から1つ選ぶ。`/api/decide`。
- **Codex のモデルのおまかせ**　個人キーでの判定は、短い依頼でも選ばれるスキルの工程を含めて深さを見積もる。接続先によらず、前回の深さと合わせた後に `tools/chat_plan.py` の `codex_plan` が端末内で再確認する。軽い判定でも、並列作業、複数のスキル、毎日のトレンドなどの所定の手順、工程をつなぐ表現、複数項目のリスト、「続けて」などに該当すると標準に上げる。補正時は `.bridge/chat_plan_log.jsonl` の `how` が `workflow` になり、次の自動選択に補正後の深さが残る。既定は軽い依頼が Terra、標準と深い依頼が Sol。`agents.codex.auto` に設定したモデルと手動指定を優先する。返信専用モードは補正しない。
- **チャットの振り分け**（DayShirube AI）: 依頼を「朝の計画・棚卸・メモ・タスクの変更・軽い質問・本格的な作業」に振り分ける（`decide.route`）。
- **スキルの選択**（どの AI のチャットでも。設定の `skill_pick` がオンのとき）: 依頼の文と、その場所で使えるスキルの名前・説明（本文は送らない）から、合うものを 0〜2 個選び、システムの指示に「まずこれを読んで」と足す。合うものが無ければ渡さない。失敗・4秒を超えたら渡さずに進む（`tools/skill_pick.py`。選んだ記録は `.bridge/skill_picks.jsonl`。依頼の先頭120字を含むので、Mac・Linux では追記・整理の前にファイルの権限を 0600 にし、設定できない場合は追記しない。30日を過ぎた行は設定のオン・オフに関係なく1日1回消す）。Cloud に接続済みなら、どの AI のチャットでも Cloud の `skill_pick` で選び、試用枠・利用枠に計上する。未接続なら個人の OpenAI API キーを使う。Cloud の自動選択に失敗した場合も、チャットは続く。Cloud 経由で DayShirube AI にスキルを選ぶときの候補は、本体の `skills`・`skills-global` とワークスペースの `skills`。Claude・Codex の候補はその場所で使えるスキル。本体のルートで作業する場合だけ、Claude・Codex・Antigravity は各 AI のフォルダ固有候補の次、個人用候補の前に本体の `skills/` も検索する。選択・手順書の受け渡し・測定では同じ順序を使う。「続けて」「はい、お願いします」など相づちだけの返事は選ばず、記録もしない。チャットの「スキルの選択」は、選んだときと失敗したときだけ出す。
  - Claude は作業場所の `.claude/skills` と接続の設定フォルダ、Codex は作業場所とユーザーの `.agents/skills` と接続の `CODEX_HOME/skills`、Antigravity は両方の `.agents/skills` を参照する。作業場所の同名手順書を優先する。DayShirube AI は自身のスキル一覧を使う。
  - 選択先には手順書の場所を送らない。選択後に候補とファイルの存在を確かめ、ローカル AI の新規・再開時の指示にだけ手順書の場所を添える。利用上限で別の AI に引き継ぐときは元の AI 用の案内を再送しない。効果測定の版も同じ参照順で特定する。
- **会話の道具の絞り込み**（Claude Code のチャット。`skill_pick` がオンのとき）: スキルを選ぶのと同じ1回の呼び出しで、Cloud の `chat_plan` に「道具」（standard／parallel）と「外部の接続」（off／on）も選ばせる。standard なら `--disallowedTools` に Agent・Workflow（毎回約1.3万トークン）を足し、off なら環境変数 `ENABLE_CLAUDEAI_MCP_SERVERS=false` で claude.ai につないだ接続（メール・カレンダー・Slack など）だけを外す。このコンピューターの Claude Code に登録した MCP・プラグインの MCP・承認カードの MCP は残る。ワークスペースで毎回読む量が約4.5万→約3万トークンになる。外したものはシステムの指示で AI に伝え、要るなら一言言わせる。同じ会話の途中では外さない（道具の一覧はキャッシュの先頭なので、外すとキャッシュを全部書き直すことになる。足すのはよい）。選んだ構成は `.bridge/chat_plans.json`（会話ごと）と `.bridge/chat_plan_log.jsonl` に残す。入口が `chat_plan` に対応していない・失敗したときは、スキルだけ選んで全部の道具で動かす（`tools/chat_plan.py`）。同じ呼び出しで「深さ」（light／standard／deep）も選び、チャットのモデルが **おまかせ**（`auto`）のときだけ使う: light・standard＝Sonnet・medium、deep＝Opus・high（会話で深さを選んでいればそれを優先）。Codex の **おまかせ** も同じ選択の深さだけを使い、light＝Terra・medium、standard・deep＝Sol・medium（名前は `profile.yaml` の `agents.codex.auto` で深さごとに変えられる。例 `{light: gpt-6.1-terra, deep: {model: gpt-6.2-sol, effort: high}}`）。どちらも会話の途中で軽いほうへは戻さない。同じ会話では軽いほうへ戻さない（モデルを替えるとキャッシュが作り直しになる）。選べなかったときは standard。チャットに「モデルの選択（おまかせ）」と出す。
- **新しいスキルの案**（設定の `skill_seed` がオンのとき。`skill_pick` も必要）: 週に1回、`.bridge/skill_picks.jsonl` の合うスキルが無かった依頼（30日分・相づちを除く・前回送った分より後）を作業フォルダごとにまとめ、3件以上あれば依頼の文（先頭120字・日付。多いときは日ごとに均等に最大200件）と、その場所で使えるスキルの名前・説明を Claude Code（sonnet・ツールなし）に送る。同じ種類の作業を別々の機会（同じ日のひと続きのやり取りは1回）に3回以上頼まれていれば、SKILL.md の下書きを最大2件作り `.bridge/skill_seeds/` に置く（`tools/skill_seed.py`）。「スキルを育てる」に「新しいスキルの案」として出し、「スキルにする」で置き場所に追加する（ワークスペースで出た依頼は `skills/`、登録した作業フォルダは `.claude/skills/`、それ以外（本体のフォルダを含む）はユーザー共通の `skills-user/`。リンクも張り直す）。「見送る」とその名前は次から案にしない（`.bridge/skill_seed_state.json`）。
- **会話の中での提案**（`skill_grow` か `skill_seed` がオンのとき）: スキルを使わずに段取りのある作業を終えたら、AI が「この進め方をスキルにしますか」と一言添える。頼まれたら AI が下書きを書き、`tasks.py skill new <名前> --from <下書き> [--scope user|workspace|<フォルダ>]` で登録する（既定の置き場所は今のフォルダに合わせる。上と同じ）。
- DayShirube AI のチャットで個人の API キーの認証が拒否され、DayShirube Cloud が接続済みなら、返答を Cloud 経由で続けます。PC とスマホのチャットでは、送信後にスキルの自動選択に使った接続先と結果を表示します。
- 使った量は `.bridge/oneshot_usage.jsonl` に残し、AI エージェントタブの DayShirube AI に出す。
- 2026-11-29 の試し: 次のタスク選び 約2,000トークン・0.3秒・約 $0.0003。振り分け 約230トークン・0.23秒・約 $0.00002（6問とも妥当）。2026-11-30 のスキルの選択: 15個から 0.2〜0.6秒・約 $0.0002（デバッグ・朝の計画・文面・図・Jira・学び・記録・雑談の8問とも妥当）。

### dev Gateway の秘書品質を定期確認する

`tests/bridge_ai_eval/secretary_probe.py` は、配備済みの dev Gateway で、架空のタスク集計・日誌の補正と、決議の根拠を読み分ける4件の計6件を毎回確認します。決議の4件では、確定議事録と出席者メモが食い違う場合、さらに正式な訂正通知がある場合を、公開承認・延期の両方向で試します。当日の決議、担当者メモの内容、現方針を、それぞれの根拠の日付・ファイル名と組にしてJSONで採点します。書き込み承認要求や業務ファイルの変更も不合格になります。接続済みのワークスペースは dev の認証にだけ使います。結果・期待値・分かる範囲の料金を指定先に日時付き JSON で残し、不一致があれば終了コード1、接続を取得できなければ2で終了します。Gateway の試験アカウントの利用枠を使います。

```sh
python3 tests/bridge_ai_eval/secretary_probe.py --workspace <dev接続済みワークスペース> --out <評価結果のフォルダ>
```

配備後に手動で1回実行し、結果を確認してから定期実行を登録します。Mac では同じコマンドに `--plist <出力先>/com.dayshirube.secretary-eval.plist` を付けると、毎週月曜10:00（Mac の現地時刻）の LaunchAgent を生成できます。ファイルを `~/Library/LaunchAgents/` に置き、`launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.dayshirube.secretary-eval.plist` を通常のターミナルで実行します。ログインしている Mac と dev 接続が必要です。停止は `launchctl bootout gui/$(id -u)/com.dayshirube.secretary-eval` です。

失敗が続く場合は JSON の回答と期待値を比べ、事実の抽出は道具、作業手順はスキル、共通の判断は CORE で見直します。変更後は手動で同じ6件を実行し、追加の依頼でも確かめます。
