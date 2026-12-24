"""個人の拡張（ワークスペースの extensions/<id>/）。本体を更新しても消えない、自分だけの画面・API・見た目。

置き方（例: extensions/my-board/）:
  extension.yaml   id・名前・版・読み込むファイル（下の MANIFEST_KEYS）
  main.js          画面を足す / 本体の画面を差し替える（window.Bridge.registerView）
  style.css        見た目の上書き（任意）
  api.py           サーバー側の処理（任意）。def handle(req: dict, ctx: dict) -> dict

本体とのつなぎ目はここと app/js/core/extensions.js（window.Bridge）だけ。詳しくは docs/extensions.md。
Extensions run with the same rights as the app, so their code waits until the person approves it on this PC, and again
after every change (extension_approval.py).
"""
from __future__ import annotations

import importlib.util
import json
import re
import sys
from pathlib import Path

import yaml

from contained_paths import child, linked

API_MIN = 1              # the oldest version still accepted. Raise it together with API_VERSION when a promise is broken
API_VERSION = 1          # window.Bridge と api.py の約束の版（app/js/core/extensions.js の BRIDGE_API_VERSION と同じ）
ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,40}$")
STATIC_MIME = {
    ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8", ".html": "text/html; charset=utf-8", ".svg": "image/svg+xml",
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".ico": "image/x-icon",
}


def ext_root(workspace: Path) -> Path:
    return workspace / "extensions"


def _files(v) -> list[str]:
    return [str(x) for x in (v or []) if isinstance(x, str) and x and not x.startswith("/") and ".." not in Path(x).parts]


def list_extensions(workspace: Path) -> list[dict]:
    """extensions/*/extension.yaml を読む。壊れていても一覧には出す（error に理由）。"""
    out = []
    root = ext_root(workspace)
    if linked(root) or not root.is_dir():
        return out
    for d in sorted(p for p in root.iterdir() if p.is_dir() and not p.name.startswith((".", "_"))):
        rec = {"id": d.name, "name": d.name, "version": "", "enabled": True, "scripts": [], "styles": [], "api": False,
               "api_version": API_VERSION, "description": "", "error": None, "path": str(d)}
        mf = d / "extension.yaml"
        try:
            if not ID_RE.fullmatch(d.name):
                raise ValueError("フォルダ名は英小文字・数字・ハイフンにしてください")
            child(root, d.name + "/extension.yaml")
            child(d, "api.py")
            m = yaml.safe_load(mf.read_text(encoding="utf-8")) if mf.exists() else None
            if not isinstance(m, dict):
                raise ValueError("extension.yaml がありません（または中身が空です）")
            if m.get("id") and m["id"] != d.name:
                raise ValueError(f"extension.yaml の id（{m['id']}）とフォルダ名（{d.name}）が違います")
            rec.update({
                "name": str(m.get("name") or d.name), "version": str(m.get("version") or ""),
                "description": str(m.get("description") or ""), "enabled": m.get("enabled", True) is not False,
                "scripts": _files(m.get("scripts")), "styles": _files(m.get("styles")),
                "api": (d / "api.py").exists(), "api_version": int(m.get("api_version") or 1),   # not written = made for the first version
            })
            rec["background"] = m.get("background") is True   # works while the app is open, so Settings > Automatic lists it
            parents = m.get("extends")   # extends: <pack id> or a list — an add-on of that pack; runs only while it is on
            parents = [parents] if isinstance(parents, str) else parents if isinstance(parents, list) else []
            rec["extends"] = [str(x) for x in parents if ID_RE.match(str(x))]
            rec["own_enabled"] = rec["enabled"]
            only = m.get("os")   # os: mac / [mac, wsl] … その種類の PC でだけ読み込む（2台で同期していて、片方でしか動かない拡張）
            if only:
                import pcsync
                here = pcsync.this_os()
                if here not in ([only] if isinstance(only, str) else [str(x) for x in only]):
                    rec["enabled"] = False
                    rec["description"] = (rec["description"] + " " if rec["description"] else "") + f"（この PC（{here}）では使わない）"
            if not rec["scripts"] and (d / "main.js").exists():
                rec["scripts"] = ["main.js"]
            for f in rec["scripts"] + rec["styles"]:
                if not child(d, f).is_file():
                    raise ValueError(f"{f} がありません")
            if rec["api_version"] > API_VERSION:
                raise ValueError(f"拡張 API {rec['api_version']} 用です（本体は {API_VERSION}）。本体を更新してください")
            if rec["api_version"] < API_MIN:
                raise ValueError(f"古い拡張 API {rec['api_version']} 用です（本体は {API_VERSION}）。AI に直してもらうと使えます")
        except Exception as ex:
            rec["error"] = str(ex)
        out.append(rec)
    _parents(workspace, out)
    import extension_approval
    extension_approval.status(workspace, out)
    return out


def _parents(workspace: Path, items: list[dict]) -> None:
    """Turn off add-ons whose pack is off or missing (extension.yaml keeps its own enabled, so they come back with it)."""
    if not any(x.get("extends") for x in items):
        return
    try:
        import packs
        have = packs.packs_by_id(workspace)
    except Exception:
        return
    for x in items:
        names = [{"id": pid, "name": (have.get(pid) or {}).get("name") or pid} for pid in x.get("extends") or []]
        x["extends"] = names
        off = [n for n in names if not (have.get(n["id"]) or {}).get("enabled")]
        if off:
            x["parent_off"] = off
            x["enabled"] = False


def set_enabled(workspace: Path, ext_id: str, on: bool) -> None:
    """extension.yaml の enabled を書き換える（パックの画面・tasks.py pack on|off から。ほかの行はそのまま）"""
    import re as _re
    if not ID_RE.fullmatch(ext_id):
        raise ValueError("拡張の id が不正です")
    f = child(workspace, f"extensions/{ext_id}/extension.yaml")
    if not f.is_file():
        raise ValueError(f"拡張 {ext_id} はありません")
    s = f.read_text(encoding="utf-8")
    line = f"enabled: {'true' if on else 'false'}"
    s2, n = _re.subn(r"(?m)^enabled:.*$", line, s)
    f.write_text(s2 if n else s.rstrip("\n") + "\n" + line + "\n", encoding="utf-8")


def _enabled(workspace: Path, ext_id: str) -> bool:
    return any(x["id"] == ext_id and x["enabled"] and not x["error"] and not x["pending"] for x in list_extensions(workspace))


def _waits(workspace: Path, ext_id: str) -> dict | None:
    """The extension when its code still needs the person's approval."""
    return next((x for x in list_extensions(workspace) if x["id"] == ext_id and x["pending"]), None)


def static_file(workspace: Path, ext_id: str, rel: str) -> tuple[bytes, str]:
    """/ext/<id>/<rel> の中身と Content-Type。拡張のフォルダの外・api.py・隠しファイルは返さない。"""
    if not ID_RE.fullmatch(ext_id):
        raise PermissionError("拡張の id が不正です")
    try:
        base = child(workspace, f"extensions/{ext_id}")
        f = child(base, rel)
    except ValueError as exc:
        raise PermissionError("拡張のフォルダの外は読めません") from exc
    if base not in f.parents or any(p.startswith(".") for p in f.relative_to(base).parts):
        raise PermissionError("拡張のフォルダの外は読めません")
    mime = STATIC_MIME.get(f.suffix.lower())
    if not mime:
        raise PermissionError(f"{f.suffix} は配れません")
    waits = _waits(workspace, ext_id)
    import extension_approval
    if waits and (f.suffix.lower() in extension_approval.CODE or f.relative_to(base).as_posix() in waits["scripts"]):
        raise PermissionError(f"拡張 {ext_id} のコードは、画面で許可すると動きます")
    return f.read_bytes(), mime


_MODS: dict[str, tuple[float, object]] = {}


def _load_api(workspace: Path, ext_id: str):
    """api.py を読み込む（書き換えたら読み直す）。"""
    if not ID_RE.fullmatch(ext_id):
        raise FileNotFoundError("拡張の id が不正です")
    f = child(workspace, f"extensions/{ext_id}/api.py")
    if not f.is_file():
        raise FileNotFoundError(f"拡張 {ext_id} に api.py がありません")
    mt = f.stat().st_mtime
    hit = _MODS.get(ext_id)
    if hit and hit[0] == mt:
        return hit[1]
    spec = importlib.util.spec_from_file_location(f"bridge_ext_{ext_id.replace('-', '_')}", f)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    if not callable(getattr(mod, "handle", None)):
        raise AttributeError(f"{f} に handle(req, ctx) がありません")
    _MODS[ext_id] = (mt, mod)
    return mod


def call_api(workspace: Path, ext_id: str, method: str, sub: str, query: dict, body: dict | None, bridge) -> dict:
    """/api/ext/<id>/<sub> → api.py の handle(req, ctx)。戻り値（dict）をそのまま JSON で返す。
    req = {method, path, query, body}、ctx = {workspace, data, dir, bridge（tasks.py のモジュール）, api_version}"""
    waits = _waits(workspace, ext_id)
    if waits:
        raise PermissionError(f"拡張 {ext_id} のコードは、画面で許可すると動きます")
    if not _enabled(workspace, ext_id):   # 外した拡張の api.py は呼ばない
        raise PermissionError(f"拡張 {ext_id} は外しています")
    mod = _load_api(workspace, ext_id)
    req = {"method": method, "path": sub, "query": {k: v[0] if isinstance(v, list) and len(v) == 1 else v for k, v in (query or {}).items()},
           "body": body}
    ctx = {"workspace": workspace, "data": workspace / "data", "dir": ext_root(workspace) / ext_id, "bridge": bridge,
           "api_version": API_VERSION}
    res = mod.handle(req, ctx)
    return res if isinstance(res, dict) else {"result": res}


def scaffold(workspace: Path, ext_id: str, name: str = "") -> Path:
    """雛形を作る（tasks.py ext new <id>）。既にあれば何もしない。"""
    if not ID_RE.fullmatch(ext_id):
        raise ValueError("id は英小文字・数字・ハイフンで（例: my-board）")
    d = child(workspace, f"extensions/{ext_id}")
    if d.exists():
        raise FileExistsError(f"{d} は既にあります")
    d.mkdir(parents=True)
    title = name or ext_id
    (d / "extension.yaml").write_text(
        f"# Bridge の個人拡張（本体を更新しても消えない）。説明は本体の docs/extensions.md\n"
        f"id: {ext_id}\nname: {title}\nversion: 0.1.0\napi_version: {API_VERSION}\nenabled: true\n"
        "# extends: my-pack   # an add-on of that pack: runs only while it is on\n"
        "# description: one sentence (up to 60 characters); details and version notes go to README.md\n"
        f"description: \"\"\nscripts: [main.js]\nstyles: [style.css]\n", encoding="utf-8")
    (d / "main.js").write_text(f"""// {title}: 画面を1つ足す例。使えるのは window.Bridge だけ（docs/extensions.md）
(() => {{
  const {{ esc }} = Bridge.util;
  Bridge.registerView({{
    route: "{ext_id}",
    title: {json.dumps(title, ensure_ascii=False)},
    render: () => {{
      const mine = Bridge.tasks.filter((t) => t.status === "doing");
      return `<section class="ext-{ext_id}"><h1>{title}</h1>
        <p>進行中のタスク ${{mine.length}} 件</p>
        ${{Bridge.ui.taskList(mine)}}
        <button class="btn" data-ext-ping>サーバーに聞く</button></section>`;
    }},
    after: ({{ el }}) => {{
      el.querySelector("[data-ext-ping]")?.addEventListener("click", async () => {{
        const r = await Bridge.extApi("{ext_id}", "hello");
        Bridge.ui.toast(r.message);
      }});
    }},
  }});
}})();
""", encoding="utf-8")
    (d / "style.css").write_text(f".ext-{ext_id} h1 {{ margin: 0 0 12px; }}\n", encoding="utf-8")
    (d / "api.py").write_text('''"""サーバー側の処理（任意）。画面から Bridge.extApi(id, "hello") で呼ばれる。"""


def handle(req: dict, ctx: dict) -> dict:
    if req["path"] == "hello":
        n = len(list((ctx["data"] / "projects").glob("*.yaml")))
        return {"message": f"大枠は {n} 個あります"}
    return {"error": f"{req['path']} は知りません"}
''', encoding="utf-8")
    return d


def text(workspace: Path) -> str:
    xs = list_extensions(workspace)
    if not xs:
        return f"拡張はありません（置き場所: {ext_root(workspace)}/<id>/。雛形は tasks.py ext new <id>）"
    rows = []
    for x in xs:
        st = "エラー: " + x["error"] if x["error"] else ("無効" if not x["enabled"] else "許可待ち（画面で許可すると動きます）" if x["pending"] else "有効")
        rows.append(f"- {x['id']} {x['version']}（{x['name']}）: {st}  scripts={x['scripts']} styles={x['styles']} api={'あり' if x['api'] else 'なし'}")
    return "\n".join(rows)


if __name__ == "__main__":
    print(text(Path(sys.argv[1] if len(sys.argv) > 1 else ".").resolve()))
