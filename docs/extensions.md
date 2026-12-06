# 個人の拡張（extensions/）

> 対象: 本体（共通 Core）1.0.0 以降・拡張 API 1

## 結論

- 自分だけの画面・API・見た目は、**ワークスペースの `extensions/<id>/`** に置く。本体を更新しても消えない。
- 本体とのつなぎ目は **`window.Bridge`（画面）と `api.py` の `handle(req, ctx)`（サーバー）だけ**。本体の内部の関数は版が上がると変わるので使わない。
- 雛形は `python3 tools/tasks.py ext new <id> "名前"`、一覧と状態は `python3 tools/tasks.py ext`。画面ではサイドバー下の「Bridge x.y.z」を押すと、読み込めたか・エラーが出る。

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

- 入れる・外すは、画面の「パック」の「自分の拡張」か `python3 tools/tasks.py pack on|off <id>`（`extension.yaml` の `enabled` を書き換える）。人に配るものは拡張ではなくパック（`tasks.py pack new`。`docs/packs.md`）で作る。

## 置き方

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
| `api_version` | 前提にする拡張 API の版。本体より大きいと読み込まない | 1 |
| `enabled` | `false` で読み込まない（消さずに止める） | true |
| `scripts` / `styles` | 読み込む JS / CSS（拡張のフォルダからの相対パス。書いた順） | `main.js` があればそれ |
| `description` | 一言の説明 | なし |
| `os` | 読み込む PC の種類（`mac` / `wsl` / `linux` / `windows`。`[mac, wsl]` のように複数も）。2台で同期していて、片方でしか動かない拡張に付ける。合わない PC では無効になる | なし（どの PC でも） |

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

- 拡張は、自分のワークスペースに自分で置いたコードとして、本体と同じ権限で動く。**人からもらった拡張は、中身を読んでから置く。**
- `/ext/<id>/` で配るのは、拡張のフォルダの中の JS・CSS・画像・JSON・HTML だけ。`api.py`・隠しファイル・フォルダの外は返さない。
- 拡張が例外を出しても、本体の他の画面は動く（その画面にエラーを出す）。

## 本体の更新と拡張

- 本体を更新しても `extensions/` は消えない（ワークスペースにあるため）。
- 拡張 API の版（`Bridge.apiVersion`）は、上の約束を壊すときだけ上げる。上がったら CHANGELOG に直し方を書く。
- 拡張が本体の内部（`window.Bridge` 以外）に頼っていると、更新で壊れることがある。困ったら `enabled: false` で止めて、本体だけで動くか確かめる。
- みんなに役立つ拡張は、本体の機能（`app/js/features/`）に取り込むことを提案する。
