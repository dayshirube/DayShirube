[← パック（職種や仕事ごとの機能のまとまり）](../packs.md)

## 自分や他の人のパックを入れる

```bash
python3 tools/tasks.py pack add <手元のフォルダ | https://github.com/owner/repo[/tree/<枝>/<path>] | owner/repo[/path]>   # ワークスペースの packs/<id> に写す（まだ入れない）
python3 tools/tasks.py pack show <id>        # 申告している権限・動くもの・AI への指示の本文
python3 tools/tasks.py pack on <id> --yes    # 確かめたうえで入れる（画面ではスイッチ → 確認の画面）
python3 tools/tasks.py pack remove <id>      # 外して消す（data/pack-store/<id>.json の保存は残る）
python3 tools/tasks.py pack uninstall <id>   # マイパックから除く（自作は packs/_uninstalled/ へ移す）
```

### ファイルで渡す（GitHub を使わない）

```bash
python3 tools/tasks.py pack export <id> [--out <フォルダかファイル>]   # ワークスペースのパックを <id>-<版>.zip に（既定は ~/Downloads）
python3 tools/tasks.py pack add <ファイル.zip>                          # 受け取ったファイルを packs/<id> に写す（まだ入れない）
```

- 画面では、作る・マイパックの「…」の **ファイルに書き出す** と、マイパックの上の **ファイルから追加**（`app/js/features/pack-bundle.js`・`POST /api/pack-bundle {action: export|import}`・`tools/pack_bundle.py`）。Slack・メールなどで渡す。
- 書き出せるのはワークスペースのパックだけ（本体の標準パックと自分用のコード派生は出せない）。`.git`・`__pycache__`・`.DS_Store`・`.env*` は入れない。`pack.yaml` の出どころは GitHub の URL だけ残し、手元のパスは消す。
- ZIP は `<id>/` のフォルダと `dayshirube-pack.json`（`format`・`id`・`name`・`version`・`sha256`）。取り込むときは中身のハッシュ（`tree_hash`）を照らし、壊れた・書き換えられたファイルは断る。パックの外を指すパス・リンク・20MB を超えるファイル・展開後 60MB か 2000 件を超える中身も断る。ハッシュは運ぶ途中の破損の確認で、作者の証明ではない（作者の確認は置き場の審査）。
- 取り込んだパックは置き場から写したときと同じく外れた状態で並び、スイッチで入れるときに権限を確かめる。同じ ID が手元にあれば断る（外してから取り込む）。

### 置き場（catalog）と更新

```bash
python3 tools/tasks.py pack catalog add <https://…/catalog.json か手元の catalog.json>   # 置き場を足す（data/packs.yaml の catalogs）
python3 tools/tasks.py pack catalog            # 置き場の一覧（入れ済み・更新ありの印付き）
python3 tools/tasks.py pack add <id>           # 一覧の id で写す（出どころは一覧の source）
python3 tools/tasks.py pack updates            # 一覧より古い版のパック
python3 tools/tasks.py pack update <id>        # 出どころから取り直して、変わるところを見る
python3 tools/tasks.py pack update <id> --yes  # 置き換える
python3 tools/tasks.py pack revoked           # 一覧を取り直し、置き場が取り下げたパックを止める（pack-safety.md の③）
```

```json
{"name": "置き場の名前",
 "packs": [{"id": "hello-pack", "name": "あいさつ", "description": "…", "version": "2", "author": "…",
            "icon": "M4 5h16v10h-9l-5 4v-4H4z",
            "author_id": "tanaka-dev",
            "permissions": ["tasks"], "source": "https://github.com/owner/repo/tree/main/hello-pack"}],
 "developers": [{"id": "tanaka-dev", "name": "田中さん", "icon": "data:image/png;base64,…（128px か 64px）",
                 "bio": "ひとこと（160文字まで）", "links": ["https://example.com"]}]}
```

#### 手元で直したパックの更新

カタログから写したときの中身を、パックの `.base/` に残します（この控えが無い古いパックは、記録した版を取り直して比べる）。

| 手元の状態 | 更新したとき |
|---|---|
| 直していない | そのまま置き換える |
| 直した | 3者マージで引き継ぐ。同じ箇所が変わっていれば、どちらを使うか選ぶ |
| 確かめられない | そのことを伝えて置き換え、前の版を残す |

直前の版は `.prev/` に残り、「…」の **前の版に切り替える** で戻せます。CLI は `pack update <id>`（確認）・`--yes`（取り込む）・`pack rebase <id> --undo`（戻す）。`.base/`・`.prev/` は配布候補と書き出すファイルに入りません。

#### 同梱から置き場へ移すパック

同梱をやめるパックは、置き場と同じ中身を `moved-packs/<id>/` に数版のあいだ残します。ここにあるものは一覧に出ず、動きません。更新後の最初の起動で、`tools/pack_handoff.py` が使っている人のワークスペースへ写します（通信なし）。

| 更新前 | 更新後 |
|---|---|
| 利用中・停止中 | `packs/<id>/` に置き、利用中・停止中の状態を保つ。公式の置き場から追加したものとして扱う |
| 着せ替えを元にした自分の版がある | 元の着せ替えも写す（使っていなければ停止中） |
| 使っていない | 何もしない。必要なら置き場から追加する |
| 同じ ID の自分のパックがある | 自分のパックを残し、上書きも有効化もしない |

記録（`data/pack-store/<id>/`）は動かしません。写せなかったパックは、次の起動でもう一度試します。移したパックのコード派生は、元が無くなるので動きません。

### 開発者ページ

- どのカードにも作者と出どころの札を出す。**公式**＝本体の標準パックと、公式の置き場の DayShirube 作／**公式カタログ**＝ほかの人が公式の置き場に出したもの／置き場の名前／**手元**＝ワークスペースの `packs/`／自分の拡張。作者が無ければ「作者の記載なし」（利用者の名前で補わない）。
- パックのカード・説明の作者名を押すと、その人のページ（アイコン・名前・`@ID`・ひとこと・リンク・置き場に出ているパック）が開く。中身は置き場の `developers` と、パックの `author_id`（`features/developer-page.js`）。
- **公式の名義**は作者 ID `dayshirube`（`author: DayShirube`・`author_id: dayshirube`）。公式の札は、署名を確かめた公式の置き場でこの ID のパックだけに付ける（`author_id` の無い古い一覧は作者名 DayShirube でも可）。本体の標準パックの作者 ID も `dayshirube`。
  - 置き場の CI は、この名義のパックと `developers/dayshirube.json` を足す・変える・消す PR を、置き場に書き込める管理者の PR だけに許す（CI がリポジトリの権限を API で確かめる。組織のメンバーを非公開にしていても判定できる）（`tools/catalog.py` の `official_gate`）。ほかの開発者ページは名前に DayShirube を使えない。
  - 申請（`tools/pack_propose.py`）は、この名義のパックなら開発者プロフィールの ID と比べず、GitHub で `dayshirube` のメンバーかを確かめる。開発者プロフィールの ID・名前には `dayshirube`・DayShirube を使えない（`tools/developer_profile.py`）。
- `author_id` の無い古い置き場は、作者名が同じパックをまとめる。`developers` の ID は英小文字・数字・ハイフンの2〜32文字、リンクは https だけ（ほかは読まない）。
- 自分の情報は「設定 → アカウント → 開発者プロフィール」で入れる（開発者 ID・ひとこと・リンク）。「開発者ページを見る」で手元の内容のまま確かめ、「置き場用にコピー」で `developers` の1件を JSON でコピーする。公式の置き場では `developers/<id>.json` に置いて PR を出す。
- アイコンは画像を選ぶと 256px（自分の画面）・128px（置き場）・64px（パック）の PNG にする。パックには古い版の本体も読める 64px を写す。

- **公式の置き場**は [github.com/dayshirube/packs](https://github.com/dayshirube/packs)（`https://raw.githubusercontent.com/dayshirube/packs/main/catalog.json`）。`data/packs.yaml` に `catalogs:` が無ければこれを使う（`catalogs: []` と書くと置き場なし）。
- 一覧の各パックには `ref`（取り込んだコミット）と `sha256`（中身のハッシュ。公式の置き場の `tools/catalog.py` と本体の `packs.tree_hash` で同じ作り方）がある。写す・更新のときはそのコミットを取り、ハッシュが合わなければ入れない。入れたパックの `pack.yaml` に `source_ref`・`source_sha256` を残す。
- 取るのは選んだパックのフォルダだけで、Git は要らない（`tools/pack_fetch.py`）。GitHub の API でそのフォルダのファイル一覧を1回読み、各ファイルを `raw.githubusercontent.com` から取って一覧の番号と照合する。API の回数制限（同じ接続元から1時間60回）などで読めないときは、`codeload.github.com` の圧縮ファイルを読みながら、選んだパックだけを取り出す。どちらでも読めないとき（非公開のリポジトリなど）だけ、Git があればその認証で取る。`pack add` に GitHub の URL を渡したときも同じ。
- 画面は「パック」→「見つける」の「カタログ」。一覧の「追加」で写し、「マイパック」で確認して有効にする。新しい版があれば「更新（2 → 3）」が出る。見出し横の「配布元」を開くと、カタログの URL を足したり外したりできる。
- 試す版は公式一覧を RSA-3072/SHA-256 で検証する。現行一覧の署名と公開鍵は `tools/catalog-trust/` に同梱。更新版は一覧の隣の `catalog.json.sig` を使う。配布者は置き場の一覧が変わったら（main に入ると CI が作り直す）、手元で `git pull` → `python3 tools/catalog_signature.py catalog.json --key <試す版の署名用秘密鍵>` → `catalog.json.sig` をコミットして push する。署名がまだ合わないあいだは、前回確かめた一覧の控えを出し、画面には「署名の確認待ち」とだけ控えめに出す（控えも無ければ追加・更新を止める）。控えから読むときも署名を検証する。利用者が登録した独自の置き場はこの署名の対象外。
- 公式の一覧は通し番号 `serial` を持つ（置き場の CI が中身の変わったときだけ1つ上げる。各パックの `ref` はそのフォルダを最後に変えたコミットなので、資料だけのコミットでは一覧も署名も変わらない）。アプリは確かめた番号を `.bridge/pack-catalog.json` の `official_serial` に残し、それより小さい一覧は署名が合っていても使わず、前回の一覧を出す（控えも無ければ追加・更新を止める）。
- 一覧は取るたびに `.bridge/pack-catalog.json` に控え、つながらないときは控えを出す。受信が途中で切れたとき（`Content-Length` より短い）は1回だけ取り直し、だめなら同じく控えを出す。手元の置き場では `source` の相対パスを置き場の場所から読む。
- 更新は、出どころから取り直して比べ、足される・消える・変わるファイル、増える権限・通信の宛先、AI への指示（スキル・ルール）が変わるかを見せてから置き換える。
- **権限・宛先が増えた／AI への指示が変わった更新は、入れていても外した状態にする**（中身を確かめて入れ直す）。パックの保存先（`data/pack-store/`）はそのまま残る。
- 一覧の版（`version`）と入れたパックの版が違うと「更新あり」になる。
- 本体の外のパックは、マイパックの「…」→［問題を知らせる］で置き場に通報できる（GitHub の issue のテンプレートを、id・版・ハッシュ・出どころを入れて開く。手元のパスは入れない。pack-safety.md の④）。
- 一覧の `revoked` は取り下げたパック。署名した公式の一覧が `stop` にしたものは手元で止めて入れ直せず、ほかの一覧のものは知らせるだけ（`tools/pack_revoke.py`。毎日1回と「パック」の画面を開いたときに確かめる）。
