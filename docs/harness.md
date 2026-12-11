# ハーネス（AI の働き方を1つの元から配る）設計メモ

> 最終更新: 2026-12-11
> 変更履歴: 2026-11-30 初版（設計）／2026-11-30 ①②を実装（`tools/harness.py`・`rules/harness.yaml`・`tasks.py harness`・チャットで守る・AIの道具箱の約束の表）

## 要約

| 項目 | 内容 |
|---|---|
| 目的 | どの AI（Claude Code・Codex・DayShirube AI・Antigravity）で作業しても、同じ約束を同じ強さで守らせる。のちに、使い方から約束を育てられるようにする |
| 対象 | DayShirube 本体の開発者 |
| 結論 | 約束を **DayShirube の1ファイル（元）** に書き、各 AI の設定・ルールの文・チャットの起動オプションは、そこから **自動で作る**。守れない AI の分は **DayShirube のチャットが代わりに守る** |

- ハーネス（harness）: AI 本体の外側で「何を読ませるか・何をさせないか・いつ何を自動でやるか」を決める仕組みです。ルール・許可・フック・スキル・記憶がその部品です。
- 「① 元を1つにする」と「② DayShirube 側で守る」は実装済みです。「③ 使うほど育つ」は最後に方向だけ書きます（予定）。

## 1. 背景（今の作りと困りごと）

理由: 部品は AI ごとに書き方が違い、今は Claude 向けに書いたものを、ほかの AI に文章で伝えています。

| 約束 | Claude Code | Codex・DayShirube AI・Antigravity |
|---|---|---|
| 作業のルール | `CLAUDE.md` ＋ `.claude/rules/bridge.md` | `AGENTS.md`（「上の2つを読んで」と書いてあるだけ） |
| 自分用・秘密のファイルを読まない | `settings.json` の deny ＋ フック `guard_private.py`（**設定で止める**） | `AGENTS.md` に文章で頼む（**止められない**） |
| data/ を書き換えたら check | フック `check_after_edit.py`（自動） | `AGENTS.md` に文章で頼む |
| 開始時に今日の状況を渡す | フック `session_brief.py`（自動） | `AGENTS.md` に「summary を読んで」と頼む |
| 書ける範囲 | チャットの起動オプション（`acceptEdits`＋許可するコマンド） | チャットの起動オプション（サンドボックス・書けるフォルダ） |

困りごと:

- **元が Claude 寄り。** 約束を1つ足すと、settings.json・フック・AGENTS.md・`~/.codex/AGENTS.md` を手で直すことになります。
- **守りの強さが AI ごとに違う。** 同じ約束でも、Claude は止められ、ほかは頼むだけです。画面からはその差が見えません。
- **育てる先が無い。** 改善の案が出ても、どのファイルを直せばよいかが AI ごとに違います。

## 2. 全体像

```mermaid
flowchart TD
  A["&nbsp;本体の既定の約束&nbsp;"] --> C["&nbsp;元: 合わせた約束&nbsp;"]
  B["&nbsp;ワークスペースの約束&nbsp;"] --> C
  C --> D["&nbsp;【自動】配る（harness build）&nbsp;"]
  D --> E["&nbsp;Claude: settings.json・フック&nbsp;"]
  D --> F["&nbsp;Codex ほか: AGENTS.md の区画&nbsp;"]
  D --> G["&nbsp;チャットの起動オプション&nbsp;"]
  G --> H["&nbsp;【自動】チャットが代わりに守る&nbsp;"]
  E --> I["&nbsp;AI が作業する&nbsp;"]
  F --> I
  H --> I
  I --> J["&nbsp;記録（作業ログ・差分・止めた操作）&nbsp;"]
  J --> K["&nbsp;育てる（予定）&nbsp;"]
  K --> B
```

- 元は「本体の既定」と「ワークスペースの上書き」を合わせたものです（本体に個人の情報を入れないため）。
- 配った先のファイルは **作られる物** です。直すのは元だけにします。
- AI 自身が守れない約束は、DayShirube のチャットが返事の前後で検査します（3章）。

## 3. 元のファイル

目的: 文章のルールと、機械で守る約束を分けます。文章は今のまま `CLAUDE.md`・`rules/BRIDGE.md` に置き、元には **機械で守れる約束だけ** を書きます。

| 置き場 | 中身 | 誰が直すか |
|---|---|---|
| 本体 `rules/harness.yaml` | 全員共通の既定（秘密のファイル・編集後の check・開始時の状況） | 本体の開発 |
| ワークスペース `data/harness.yaml`（無くてもよい。テンプレートに書き方の例） | その人の追加・上書き（守るファイルを足す・ある約束を切る） | 本人（AI に頼んでもよい） |

形（既定。ワークスペースの同じ項目は既定に足されます）:

```yaml
# rules/harness.yaml（本体の既定）
protect:            # 読む・書く・コマンドで触ることを止めるファイル
  - data/launcher.private.yaml
  - data/secrets.private.yaml
after_edit:         # このパスを書き換えたら走らせるもの
  - when: data/**
    run: python3 tools/tasks.py check
    note: 書き換えのあとは html と backup を実行する   # 文で頼むだけ（ルールの文に入る）
on_start:           # 会話の始めに渡すもの
  - brief           # 今日の予定・期限（session_brief.py と同じ中身）
on_done:            # 返事が終わったら
  - notify          # 3分以上かかったら OS の通知（Claude のフック）
never:              # 文章でしか頼めない約束（全 AI のルールの文に入れる）
  - Jira・Teams・メールには自動で書き込まない
  - 個人情報・社内の情報を外部のサービスに送らない
```

- やめるときは `data/harness.yaml` に `disable:` を書きます。種類の名前（`notify`・`after_edit` など）か、項目そのもの（protect のパス・never の文）を並べます。`off:` は YAML では「偽」と読まれるので使いません。

## 4. 配り方（約束 × AI）

目的: 約束ごとに「どの強さで守れるか」を決めておくと、画面で正直に見せられます。

守りの強さは3段階です。

| 強さ | 意味 |
|---|---|
| 設定で止める | AI の設定・フック・サンドボックスが止める。どこから起動しても効く |
| チャットで守る | DayShirube のチャットから使ったときだけ、DayShirube が検査する |
| 文で頼む | ルールの文に書くだけ。守るかは AI 次第 |

| 約束 | Claude Code | Codex・DayShirube AI | Antigravity |
|---|---|---|---|
| `protect` | 設定で止める（deny ＋ guard フック。今と同じ） | チャットで守る（コマンドの行を見て、触れたら止めて知らせる）＋文で頼む | Codex と同じ |
| `after_edit` | 設定で止める（PostToolUse フック） | チャットで守る（返事ごとに差分を見て、data/ が変わっていたら check を走らせ、失敗を AI に返す） | Codex と同じ |
| `on_start` | 設定で止める（SessionStart フック） | チャットで守る（最初の発言の前に状況を付ける） | Codex と同じ |
| `never` | 文で頼む（CLAUDE.md の区画） | 文で頼む（AGENTS.md の区画） | 文で頼む |

- Codex のチャットは、返事ごとの差分をすでに取っています（`tools/codex_edits.py`）。`after_edit` はそれに相乗りできます。
- 起動時のワークスペースの要点は、期限超過・期限間近・待ちの各欄を先頭3件まで出します。作業フォルダのフックは `folder-tasks --brief` で、今日の予定にあるタスクや進行中のタスクを優先して最大5件出します。詳細は `tasks.py summary` または `folder-tasks` を使います。
- `protect` の「止める」は、Codex・Antigravity がコマンドを始めた知らせ（イベント）を見た時点で、返事ごと止めます（プロセスを終わらせる）。実行前に止める仕組みではないので、短いコマンドは走り終わっている場合があります（**要確認**: Codex・Antigravity に実行前のフックがあるか）。
- `after_edit` が失敗したら、画面に知らせ、次の発言の頭に「先に直してください」と失敗の内容を付けて渡します（Codex は返事の途中で結果を返せないため）。

## 5. 作られるファイルの書き方

目的: 本人が手で書いた部分を消さないためです。

1. 文のファイル（`AGENTS.md`・`CLAUDE.md`・`~/.codex/AGENTS.md`）は、`<!-- dayshirube:harness:begin -->` 〜 `end` の区画だけを書き換えます（`setup.py` の Codex の案内と同じやり方）。
2. `settings.json` は、DayShirube が足した行だけを入れ替えます（目印はフックのコマンドのパス・deny の行）。本人が足した許可やフックは残します。
3. 書き換える前に、今のファイルを `.bak` に残します。

コマンドの案:

```bash
python3 tools/tasks.py harness build   # 元から各 AI の設定・区画を作り直す（setup --link からも呼ぶ）
python3 tools/tasks.py harness check   # 元と配った先がずれていないか（tasks.py check からも呼ぶ）
```

- 中身は `tools/harness.py` に書き、`tasks.py` からは呼ぶだけにします（`docs/code-structure.md` の決まり）。

## 6. 画面の変わり方

AIの道具箱の「ルール・設定」の行を、AI の部品（ルール・許可・フック…）から **元の約束** に変えます。

| 約束 | Claude Code | Codex | DayShirube AI | Antigravity |
|---|---|---|---|---|
| 秘密のファイルを守る | 設定で止める | チャットで守る | チャットで守る | チャットで守る |
| 編集後の check | 設定で止める | チャットで守る | ← | ← |
| 外部に送らない | 文で頼む | 文で頼む | ← | ← |

- 「配った先が元とずれている」（`harness check` の結果）を、表の上の警告に出します。
- 今の部品ごとの表（ルール・スキル・MCP・記憶など）は「詳しく」として下に残します。

## 7. 進め方

| 段階 | 状態 | 場所 |
|---|---|---|
| 元のファイルと、合わせて読む処理 | 済み | `rules/harness.yaml`・`tools/harness.py` の `load` |
| `harness build`（settings.json は今と同じに作れることを確認） | 済み | `tools/harness.py` の `build`・`tasks.py harness` |
| フックが元を読む | 済み | `tools/hooks/guard_private.py`・`check_after_edit.py` |
| チャットで守る（`protect`・`after_edit`・`on_start`） | 済み | `tools/harness.py` の `ChatGuard`・`tools/parts/16_chat.py` |
| 画面の「約束 × AI」の表・配り直す | 済み | `app/js/features/toolbox.js`・`/api/harness` |
| テンプレート・`setup.py`・資料 | 済み | `template/workspace/`（AGENTS.md の区画・`data/harness.yaml` の例） |
| 作業フォルダへの配布 | 予定 | 今はワークスペースだけ |
| ③ 使うほど育つ | 予定 | 9章 |

## 8. 注意点・制約

- **本体に個人の情報を入れない。** 守るファイルの追加など、人ごとの値は `data/harness.yaml` に置きます。
- **「チャットで守る」は、DayShirube の外から起動した AI には効きません。** ターミナルで直接 `codex` を使ったときは「文で頼む」だけになります。画面でもそう見せます。
- **ユーザー共通（`~/.claude`・`~/.codex`）は、今どおり `setup.py` のときだけ書き換えます。** `harness build` はワークスペースと作業フォルダの中だけを扱います。
- Mac と WSL で同じワークスペースを使うため、作るファイルに PC ごとの絶対パスを書きません（今のフックと同じく `$CLAUDE_PROJECT_DIR` などを使う）。

## 9. この先（③ 使うほど育つ。方向だけ）

元が1つになると、改善の提案を **元への変更** として出せます。

| 材料 | 提案の例 |
|---|---|
| チャットで止めた操作・許可の確認 | 「この操作は毎回許可しているので、許可に足しては？」 |
| 本人の言い直し・作業ログ | 「同じ注意を3回しているので、`never` に足しては？」 |
| スキルの使用回数 | 「このスキルは30日使われていない」 |

- 提案は本人が承認してから元に入れ、`harness build` で全 AI に配ります。

## 要確認

- Codex・Antigravity に、実行前にコマンドを止める仕組み（フック）があるか。あれば「チャットで守る」から「設定で止める」に上げる

## 関連資料

- `docs/agents.md`（AI ごとの対応・チャットのつなぎ口）
- `docs/concept.md`（4つの層）
- `docs/screens.md`（AIの道具箱）
- `docs/code-structure.md`（ファイルの分け方）
- `rules/BRIDGE.md`（共通ルール）

## パックの約束

入っているパックの `packs/<id>/harness.yaml` も、本体の既定の後・`data/harness.yaml` の前に重ねる（`docs/packs.md`）。パックを入れる・外すと配り直す。
