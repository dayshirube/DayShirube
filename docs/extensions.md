# 個人の拡張（extensions/）

> 対象: 本体（共通 Core）1.0.0 以降・拡張 API 1
> 最終更新: 2026-12-21
> 変更履歴: 2026-12-20 コードは本人が画面で許可するまで動かさないようにした
> 変更履歴: 2026-12-20 約束の一覧（`extension-api.json`）と試験、更新後の点検、本体を直接直した分の控えを追加
> 変更履歴: 2026-12-16 拡張のフォルダとファイルの配置条件を追記
> 変更履歴: 2026-12-15 一覧を1行ずつにし、`description` は1文までと決めた。画面の呼び名を「自分の改造」にそろえた
> 変更履歴: 2026-12-15 `extends`（どのパックへの追加か）を追加。親のパックを止めると拡張も動かず、マイパックの親のカードに「自分の追加」と出る
> 変更履歴: 2026-12-12 本体の画面に欄を足す `Bridge.slot`、壊れたときの知らせ（止める・AI に直してもらう）、セーフモード（`?safe`）を追加

## 結論

- 自分だけの画面・API・見た目は、**ワークスペースの `extensions/<id>/`** に置く。本体を更新しても消えない。
- 本体とのつなぎ目は **`window.Bridge`（画面）と `api.py` の `handle(req, ctx)`（サーバー）だけ**。本体の内部の関数は版が上がると変わるので使わない。
- 雛形は `python3 tools/tasks.py ext new <id> "名前"`、一覧と状態は `python3 tools/tasks.py ext`。画面では「設定 → 開発者」に、読み込めたか・エラーが出る。

```mermaid
flowchart LR
  subgraph core["本体（更新で入れ替わる）"]
    js["app/js/core/extensions.js<br>window.Bridge"]
    py["tools/extensions.py<br>/api/extensions・/ext/・/api/ext/"]
  end
  subgraph ws["ワークスペース/extensions/my-board/"]
    y["extension.yaml"]
    m["main.js"]
    c["style.css"]
    a["api.py"]
  end
  y --> py
  py -- "/ext/my-board/main.js" --> m
  m -- "Bridge.registerView" --> js
  m -- "Bridge.extApi" --> py
  py -- "handle(req, ctx)" --> a
```

- 入れる・外すは、画面の「パック」の「自分の改造」か `python3 tools/tasks.py pack on|off <id>`（`extension.yaml` の `enabled` を書き換える）。人に配るものは拡張ではなくパック（`tasks.py pack new`。`docs/packs.md`）で作る。

## 置き方

`extensions/` 以下の拡張本体、設定、画面ファイル、`api.py` は実ファイル・実フォルダで置いてください。シンボリックリンク経由の読み込みや設定変更はできません。

```
extensions/my-board/
  extension.yaml   必須。id・名前・版・読み込むファイル
  main.js          画面（window.Bridge を使う）
  style.css        見た目の上書き（任意）
  api.py           サーバー側の処理（任意）
```

`extension.yaml`:

| キー | 意味 | 既定 |
|---|---|---|
| `id` | フォルダ名と同じ。英小文字・数字・ハイフン | フォルダ名 |
| `name` | 一覧に出す名前 | id |
| `version` | 拡張の版（自分用の目印） | なし |
| `api_version` | 前提にする拡張 API の版。本体より新しい・本体が対応しなくなった古い版（`API_MIN` 未満）なら読み込まず、理由を出す | 1 |
| `enabled` | `false` で読み込まない（消さずに止める） | true |
| `scripts` / `styles` | 読み込む JS / CSS（拡張のフォルダからの相対パス。書いた順） | `main.js` があればそれ |
| `description` | 何をする拡張かを1文（60字まで）。一覧には1行だけ出る。機能を足しても書き足さず、詳しいことと版ごとの変更は `README.md` に書く | なし |
| `os` | 読み込む PC の種類（`mac` / `wsl` / `linux` / `windows`。`[mac, wsl]` のように複数も）。2台で同期していて、片方でしか動かない拡張に付ける。合わない PC では無効になる | なし（どの PC でも） |
| `extends` | どのパックへの追加か（パックの id。`[cloud-costs, management-analysis]` のように複数も）。そのパックにデータを渡す・その画面を補う拡張に付ける。親のパックがすべて動いているときだけ読み込み、`api.py` も呼ばない（`enabled` は書き換えないので、親を戻すと拡張も戻る）。マイパックの親のカードに「自分の追加」、拡張のカードに「「〇〇」への追加」と出る | なし（いつも） |

- 読み込むのは serve 経由（http://localhost:8765）で開いたときだけ。`.bridge/index.html` を直接開いたときは読まない。
- JS・CSS を書き換えたら画面を開き直す（再読み込み）。`api.py` は書き換えると次の呼び出しで読み直す（serve の再起動は不要）。

## 画面から使える `window.Bridge`（拡張 API 1）

| 名前 | 内容 |
|---|---|
| `Bridge.registerView({ route, title, render, after?, icon?, group?, replace? })` | 画面を足す。`render()` は HTML の文字列を返す。`after({ el, quiet })` は描いた後に呼ばれる（イベントを付ける）。サイドバーの「拡張」（`group` で変更）に出る。本体と同じ `route` は `replace: true` のときだけ差し替える |
| `Bridge.on("data", fn)` / `Bridge.on("render", fn)` | データを読み直したとき / 画面を描いたとき（引数は route） |
| `Bridge.data` / `Bridge.tasks` / `Bridge.projects` | 画面のデータ（読むだけ。書き換えない）。`tasks` は整形済み（`t.project`・`t.dueD`・`t.kids` など） |
| `Bridge.version` / `Bridge.apiVersion` / `Bridge.editMode` / `Bridge.served` | 本体の版・拡張 API の版・編集モードか・serve 経由か |
| `Bridge.util` | `$` `$$` `esc`（HTML エスケープ。**文字列を HTML に入れるときは必ず通す**）`md` `mdHtml`（Markdown → 安全な HTML）`iso` `pd` `mdw` `addDays` |
| `Bridge.ui` | `toast` `copy` `drawer`（右の詳細パネル）`closeDrawer` `openTask(id)` `ask`（入力ダイアログ）`taskCard` `taskList` `rerender` |
| `Bridge.api(path, body?)` | 本体の API（`/api/...`）。`body` を渡すと POST |
| `Bridge.extApi(id, sub, body?)` | 自分の `api.py` を呼ぶ（`/api/ext/<id>/<sub>`） |
| `Bridge.reload()` | データを読み直して描き直す（`api.py` でデータを書き換えたあと） |
| `Bridge.slot(place, fn)` | 本体の画面の決まった場所（下の表）に欄を足す。`fn(...args)` は HTML の文字列を返す（空なら出さない）。画面ごと差し替えずに済み、本体の更新にも強い |

例（進行中のタスクだけの画面）:

```js
(() => {
  const { esc } = Bridge.util;
  Bridge.registerView({
    route: "doing",
    title: "進行中だけ",
    render: () => {
      const ts = Bridge.tasks.filter((t) => t.status === "doing");
      return `<h1>進行中 ${ts.length} 件</h1>${Bridge.ui.taskList(ts)}`;
    },
  });
})();
```

### 欄を足せる場所（`Bridge.slot`）

| 場所 | どこか | 引数 |
|---|---|---|
| `today.top` | 今日の画面の上（日付の帯と件数の間。横長） | 表示している日 |
| `today.side` | 今日の画面の右の列（フォーカスの上） | 表示している日 |
| `today.tasks` | 同じ列の「未整理」の下 | 表示している日 |
| `today.personal` / `today.personal.side` | 自分時間の今日の画面（横長 / 右の列） | 表示している日 |
| `task.badges` / `task.detail` | タスクの札の印 / タスクの詳細の欄 | タスク |
| `settings.integrations` | 設定の「連携」 | - |
| `chat.sidebar` | チャット左側の会話一覧への操作 | 折りたたみ中か |

```js
Bridge.slot("today.top", (day) => {
  const n = Bridge.tasks.filter((t) => t.status === "waiting").length;
  return n ? `<section class="panel">返事待ち ${n} 件</section>` : "";
});
```

- 欄の中のボタンは `document` にイベントを付けて受ける（`Bridge.on("render", …)` でも描いた後を受けられる）。
- `fn` が例外を出すと、その欄だけ出さず、拡張のエラーとして知らせる（下の「壊れたとき」）。

## サーバー側の `api.py`

```python
def handle(req: dict, ctx: dict) -> dict:
    # req = {"method": "GET"|"POST", "path": "<sub>", "query": {...}, "body": {...}|None}
    # ctx = {"workspace": Path, "data": Path, "dir": 拡張のフォルダ, "bridge": tasks.py のモジュール, "api_version": 1}
    if req["path"] == "count":
        return {"n": len(list((ctx["data"] / "projects").glob("*.yaml")))}
    return {"error": "知らない path"}
```

- 戻り値の dict がそのまま JSON で画面に返る。`{"error": ...}` を返すと画面側の `extApi` は例外になる。
- タスクのデータを書き換えるときは、`ctx["bridge"]` の関数（`set_status`・`update_task`・`task_action` など）を使い、最後に `ctx["bridge"].refresh_outputs()` と `ctx["bridge"].backup("…")` を呼ぶ。YAML を直接書き換えない（検査と元に戻す仕組みを通すため）。`ctx["bridge"]` の関数は本体の内部なので、版が上がって動かなくなったら CHANGELOG を見て直す。
- 守ること: localhost からの、`X-Focus` ヘッダ付きの呼び出しだけ届く（本体と同じ）。

## 安全

- 拡張は本体と同じ権限で動く。AI のチャットもワークスペースに書けるので、**コードは本人がこの PC の画面で許可するまで動かない**（`tools/extension_approval.py`）。**人からもらった拡張は、中身を読んでから許可する。**
  - 許可するのは、フォルダの中の動くファイル全部（`.py`・`.js`・`.html`・`.svg`・シェルや Swift など、実行権限のあるファイル、`scripts` に書いたもの）の中身。1つでも変わる・増える・消えると、もう一度許可が要る。CSS・画像・JSON・`extension.yaml` の変更では聞かない。CSS だけの拡張は許可なしで動く。
  - テスト（`test_*.py`）も聞かない。ただし、ほかのコードにその名前が出てくるテストは、読み込まれうるので対象に入れる。フォルダの `.py` をまとめて読み込む作りにはしない（テストまで動いてしまうため）。
  - 続けて直すときは、許可の画面で **1時間は、変更しても聞かない** を拡張ごとに選べる。その間は、その拡張の変更が AI のものも含めて確認なしで動く。1時間で自動で終わり、変わっていればまた許可を聞く。「パック → 作る」の **今すぐ終える** で早く終えられる。
  - 画面の下の帯か「パック → 作る」の **コードを確かめる** で、前に許可した版から変わった行（控えが無ければ全文）と「新しい・変更あり」を見て許可する。表示した後に中身が変わっていたら受け付けない。許可するコマンドは無い。
  - 記録はワークスペースの外の `~/.config/bridge/approved-extensions/`（ワークスペースごと・PC ごと。同期しない）。許可の API は、この PC の画面からの依頼だけ受け付ける。
  - 限界: 許可済みの拡張が別の拡張を許可することは防げない。別のプログラムが画面のふりをすることは Mac では断る（`docs/agents.md` の「承認と保管庫は画面専用」）が、Windows・Linux では防げない。コード派生（`server.py`）の中身の変更は対象外。
  - 実行時に作るファイルは、拡張のフォルダではなく `.bridge/` に置く（動くファイルが増えると、また許可が要るため）。
- `/ext/<id>/` で配るのは、拡張のフォルダの中の JS・CSS・画像・JSON・HTML だけ。`api.py`・隠しファイル・フォルダの外は返さない。
- 拡張が例外を出しても、本体の他の画面は動く（その画面にエラーを出す）。

## 壊れたとき（止める・セーフモード）

- 読み込みや欄の関数で例外が出ると、画面の下に「自分の改造「〇〇」でエラーが出ました」と出る。**AI に直してもらう**（エラー文入りの下書きを新しい会話に入れる）・**止める**（`extension.yaml` の `enabled: false`）を選べる。
- 「パック → 作る」の「自分の改造」に拡張が1行ずつ並ぶ（アイコンは追加先のパックのもの。押すと説明の全文と README）。スイッチで止める・入れる、**AI と直す**、「…」の **パックにして人に渡す**（`/make-pack` で同じ働きのパックに作り直す下書き）。
- 画面が開けないほど壊れたら、URL に `?safe` を付けて開く（例: `http://localhost:8765/?safe`）。セーフモードでは、自分の拡張・自作のコード派生（公式の元のコードで動く）・着せ替えを読み込まない。サーバーは同じオリジンの `Referer` で判定する（`/packs.js`・`/packs.css`・`/skin/`）。**通常に戻す** で外れる。
- 拡張の `api.py` と、コード派生の `server.py` はセーフモードでも動く（画面から呼ばれたときだけ）。

## 本体の更新と拡張

- 本体を更新しても `extensions/` は消えない（ワークスペースにあるため）。
- 拡張 API の版（`Bridge.apiVersion`）は、上の約束を壊すときだけ上げる。上がったら CHANGELOG に直し方を書く。
- 拡張が本体の内部（`window.Bridge` 以外のクラス名・関数など）に頼っていると、更新で壊れることがある。下の点検で知らせる。

### 出す側: 約束を壊さない

- 拡張とパックに約束している名前（`window.Bridge`・欄の場所・CSS の変数・`DSUI` など）の一覧は [`extension-api.json`](extension-api.json)。
- `tests/test_extension_contract.py` が、一覧と実物、一覧と前に公開した版を比べる。名前を消すと失敗し、`release.py prepush` も通らない。
- 消すときは、まず古い名前も動くように残す。残せないときだけ `API_VERSION` と `API_MIN`（`tools/extensions.py`）、`BRIDGE_API_VERSION`（`app/js/core/extensions.js`）、一覧の `api_version` を上げ、`changelog.d/` に直し方を書く。

### 使う側: 更新のあとの点検

| 見つけるもの | 方法 |
|---|---|
| 読み込み・描画のエラー | 更新後の最初の起動で、拡張の画面を裏で1回ずつ描く |
| 効かなくなった見た目の指定・関数 | 拡張が使う本体のクラス・属性・CSS の変数・関数の名前を版ごとに覚え、新しい版から消えたものを探す（`tools/extension_check.py`。`api.py` の `ctx["bridge"]` も見る） |

- 合わないものがあると、画面の下に「〇〇 への更新で「△△」が合わなくなったかもしれません」と出る。**AI に直してもらう**（前後の版と、無くなった名前入りの下書き）・**止める**・× を選ぶまで、開くたびに出る。問題がなければ一言だけ出す。
- 名前で調べるので、名前は同じまま意味や配置が変わったものは見つからない。`.slot` と約束の名前だけを使うのがいちばん壊れにくい。

### 本体を直接書き換えていたとき

- 更新は本体を丸ごと入れ替えるので、直接の変更は残らない。配布版は、同梱の `HASHES.json` と違うファイルを10分おきと更新の直前に `.bridge/core-edits/<版>/files/` へ写す（`tools/core_edits.py`。新しい5版まで）。
- 更新後に「本体を直接直した N ファイルが元に戻りました」と出る。**AI に作り直してもらう** で、控えをもとに拡張として作り直す下書きが入る。
- 対象は `HASHES.json` が入った版（1.11.2 以降）から。Git の作業コピーでは何もしない。1ファイル 4MB・合計 40MB を超える分は写さない。
- みんなに役立つ拡張は、本体の機能（`app/js/features/`）に取り込むことを提案する。
