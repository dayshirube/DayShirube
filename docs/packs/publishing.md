[← パック（職種や仕事ごとの機能のまとまり）](../packs.md)

## みんなに公開を申請する（公式の置き場への PR）

「作る」の自分のパックの「…」→ **みんなに公開を申請**（`features/pack-propose.js`・`tools/pack_propose.py`・`POST /api/pack-catalog {action: propose-check|propose}`）。GitHub のアカウントと、ログイン済みの GitHub CLI（`gh auth login --web`）が要る。

| 段階 | すること |
|---|---|
| 確かめる（`propose-check`） | 配布候補を作り（`pack publish --preview` と同じ）、置き場の CI（`dayshirube/packs` の `tools/catalog.py validate`）が断るものを先に出す: `author_id` が設定の開発者 ID と同じか（人から受け取ったパックは申請できない）・`listed: false`・`screens`・`author_icon` が 64px の正方形の PNG か・CHANGELOG.md の今の版・置けない種類と 512KB を超えるファイル・`skills/` の外の Python（スキルの道具は Node.js でも Python でもよい。AI がいつもの承認を通して動かし、Python の無い PC では本体に同梱のものを使う。`server.py` のような本体で動くコードは置けない）。ログイン中なら、同じ id が別の作者で出ていないか・同じ版が公開済みでないかも見る。何も送らない |
| 申請（`propose`） | 本人が中身を確かめて［申請する］を押すと、公式の置き場への承認を記録し（`--approve` と同じ）、照合した候補を自分の fork の `dayshirube/publish/<候補ID>` に送り、`dayshirube/packs` へ PR を作る。開発者ページ（`developers/<ID>.json`）が置き場に無ければ、設定の開発者プロフィールから一緒に入れる。同じ候補をもう一度申請すると、送ったコミットと開いている PR を使い直す |
| 審査・掲載 | 管理者が PR を審査してマージ（観点は置き場の CONTRIBUTING.md）。CI が `catalog.json` を作り直し、管理者が手元で署名を置く（下の「置き場（catalog）と更新」） |

- 結果は候補フォルダの隣の `proposal.json`（PR の URL・番号・fork・コミット）。ダイアログは最後の申請を「申請済み」として出す。
- 直すものがあると［AI に直してもらう］で、直す項目を入れた下書きを新しい会話に入れる。

## 出典と利用条件

パックは仕事でも使われます。申請する人は、自分が作っていないものすべてについて、**商用でも使えることを提供元の利用条件で確かめ**、`pack.yaml` の `sources` に書きます。改良版を公開するときも同じです。

```yaml
sources:
  - {name: Natural Earth, license: Public domain, terms: "https://www.naturalearthdata.com/about/terms-of-use/", commercial: true, files: [map.js]}
  - {name: Frankfurter, license: Free for commercial use, terms: "https://frankfurter.dev/", commercial: true, network: ["https://api.frankfurter.dev"]}
  - {name: 自作, own: true, files: [assets/]}
```

| 項目 | 書くこと |
|---|---|
| `name` | 提供元か作者 |
| `license`・`terms` | ライセンスか利用条件の名前と、そのページ（https） |
| `commercial` | 商用でも使えると確かめたら `true`。確かめられないものは外す |
| `files` | 当てはまるファイル。`assets/` のように書くとフォルダごと |
| `network` | 当てはまる通信先 |
| `own` | 自分で作ったものは `true`（`license`・`terms`・`commercial` は要らない） |

次のどれかがあると申請できません（`tools/pack_sources.py`）。

- 出典のない画像・音声・動画・フォント・CSV・大きな JSON、`vendor/` のファイル、先頭のコメントに出典がある生成データ（`docs/` の画面写真は除く）
- 利用条件のない通信先（`network:`）
- `commercial: true` がないものと、`license` に非商用（NC など）と書かれたもの

公式の置き場の CI（`tools/catalog.py validate`）でも、PR で変えたパックに同じ点検をします。決まりを変えるときは両方を直します。

点検できるのは申告の有無までです。書かれた条件が本当に正しいかは、PR に載る表のリンクを開いて審査で確かめます。スキルが取り込むデータのように `network:` に出ない取得元は、自動では見つかりません。出典の表を README に書き、同じように確かめます。本体に同梱するパックは単体テスト（`tests/test_pack_sources.py`）で同じ点検をします。

## 配布するファイルを手元で確認する

```bash
python3 tools/tasks.py pack publish <id> --preview
python3 tools/tasks.py pack publish <id> --preview --compare <候補ID>
```

ワークスペースの `packs/<id>/` をもとに、`.bridge/pack-publish/` の下に配布候補を作ります。候補の保存先、配布ファイルの一覧、版、作者、申告した権限と通信先、カタログと同じ方式の SHA-256 を表示します。配布候補は実行ごとに別フォルダに保存し、元のパックを編集しても以前の候補は残ります。

- 隠しファイルやフォルダ、依存関係のキャッシュ、ログ・鍵ファイル、パック直下の `data/`・`server.py` は候補から外し、除外した項目を表示します。候補にシンボリックリンクがあれば作成を中止します。
- 同じパックの直近の候補と比べ、追加・削除・変更したファイルと、権限・通信先の増減を表示します。別の候補と比べるときは、表示された候補 ID を `--compare` に指定します。
- 定義・画面ファイル・アイコン・版を点検します。既知の形式の秘密らしい値と、候補の外や不足ファイルを指す Markdown・HTML・SVG のリンクは、該当するファイルと行を表示します。秘密らしい値の本文は表示しません。大きなファイルやバイナリなど、本文を自動点検できなかったものも表示します。
- スキル・ルール、素材、出典・ライセンスの記載箇所を示します。スキルとルールの内容、配布する個人情報や秘密、出典と再配布条件は候補上で確認してください。点検結果は候補フォルダの隣の `preview.json` に保存します。

### 承認した候補を照合する

```bash
python3 tools/tasks.py pack publish <id> --approve <候補ID> --to <OWNER/REPO> --visibility private
python3 tools/tasks.py pack publish <id> --verify <候補ID> --to <OWNER/REPO> --visibility private
```

プレビューを確認した本人が `--approve` を実行します。候補 ID、GitHub のリポジトリ、公開範囲（`private` または `public`）、プレビューのハッシュを候補横の `approval.json` に記録します。承認をやり直すと、その候補の前の承認は新しい指定に置き換わります。

`--verify` は承認時の送り先と公開範囲を照合し、候補から作った一時コピーのファイル一覧とファイル別のハッシュを確かめます。承認後にファイルや点検結果が変わった場合は、プレビューからやり直します。`--approve` と `--verify` は手元で完結します。

### GitHub の作業ブランチに送る

```bash
python3 tools/tasks.py pack publish <id> --submit <候補ID> --to <OWNER/REPO> --visibility private
```

`--submit` は GitHub にファイルを送ります。既定ブランチのあるリポジトリと、書き込み権限がある GitHub CLI のログインが必要です。GitHub 上の送り先と公開範囲を確認し、送信直前にも照合します。公開リポジトリでは作業ブランチも公開されます。 [出典：GitHub CLI のリポジトリ情報](https://cli.github.com/manual/gh_repo_view)

照合済みのファイルを `packs/<id>/` に入れたコミットを `dayshirube/publish/<候補ID>` に送ります。既定ブランチへの反映とカタログの更新は別の操作です。送信が途中で切れた場合は、同じ候補で再実行すると作業ブランチを確認します。既に送った同じコミットは再利用し、作業ブランチに異なるコミットがある場合はエラーを返します。

### 公開済みの版から配布一覧の項目を作る

```bash
python3 tools/tasks.py pack publish <id> --catalog-entry <候補ID> --to <OWNER/REPO> --visibility public
```

承認済みの配布候補が公開リポジトリの既定ブランチに反映されたら、上のコマンドで `catalog.json` の `packs` に入れる JSON 1件を出力できます。既定ブランチにあるパックの全ファイルを候補と照合し、そのときのコミットを `ref` と `source` に固定します。作者名・開発者 ID・作者画像・版・権限と SHA-256 も含みます。コミットを固定したパックは、後から既定ブランチが進んでも同じ版を取り込みます。 [出典：GitHub のコミットを指定した固定リンク](https://docs.github.com/en/repositories/working-with-files/using-files/getting-permanent-links-to-files)

この操作で出力されるのは項目の JSON です。置き場の `catalog.json` を編集し、掲載する操作は別途行います。
