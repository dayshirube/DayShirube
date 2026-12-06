"""設定の「見た目」で着せ替えを作る（画面の look-editor.js）。試し見の CSS・元にする着せ替えの読み込み・保存。

保存先はワークスペースの packs/<id>/（pack.yaml・theme.yaml・README。tasks.py pack new --skin と同じ形）。
CSS を作るのも点検も tools/theme.py。画面から受け取るのは theme.yaml の中身（値だけ）なので、CSS は入らない。
"""
from __future__ import annotations

from pathlib import Path

import yaml

import pack_fork
import packs
import theme

KEYS = ("page", "surface", "surface-2", "ink", "ink-2", "ink-3", "line", "accent", "orbs", "hero")


def preview(raw) -> dict:
    """書きかけの theme.yaml の中身から、試し見の CSS と点検の結果を返す（保存しない）。"""
    t, errors, warnings = theme.check(raw)
    return {"css": "" if errors else theme.css(t, "preview"), "errors": errors, "warnings": warnings}


def load(ws: Path, pack_id: str) -> dict:
    """元にする着せ替えの theme.yaml の中身。直せるのはワークスペースのもの（標準パックは写して作る）。"""
    p = packs.packs_by_id(ws).get(pack_id)
    if not p or p["kind"] != "skin" or not p.get("theme") or p["error"]:
        raise ValueError(f"theme.yaml の着せ替え {pack_id} はありません")
    raw = pack_fork.theme_raw(Path(p["dir"]))   # 派生なら元に差を重ねた見た目
    return {"id": p["id"], "name": p["name"], "theme": raw, "editable": not (p["official"] or p.get("source_catalog")),
            "official": p["official"], "based_on": p.get("based_on")}


def _new_id(ws: Path) -> str:
    taken = {p["id"] for p in packs.list_packs(ws)}
    for root in (packs.local_root(ws), packs.shelf_root(ws), ws / "extensions"):
        taken.update(d.name for d in root.glob("*"))
    n = 1
    while f"my-theme-{n}" in taken:
        n += 1
    return f"my-theme-{n}"


def _clean(raw: dict) -> dict:
    """保存する形にそろえる（知らない鍵は落とす）。"""
    out = {"version": theme.VERSION}
    for mode in theme.MODES:
        m = raw.get(mode) or {}
        out[mode] = {k: m[k] for k in KEYS if k in m}
    for k in ("shape", "texture", "font", "glass"):
        if k in raw:
            out[k] = raw[k]
    return out


def save(ws: Path, req: dict) -> dict:
    """着せ替えを保存して、入れて、選ぶ。req: {id?（直すときのワークスペースの着せ替え）, base?（もとにした着せ替え）, name, theme}
    base があれば派生（元との差だけを持ち、元の更新についていく。tools/pack_fork.py）として作る。"""
    name = str(req.get("name") or "").strip()[:40]
    if not name:
        raise ValueError("名前を入れてください")
    raw = req.get("theme")
    _, errors, _ = theme.check(raw)
    if errors:
        raise ValueError("直してから保存してください: " + errors[0])
    raw = _clean(raw)
    original = req.get("original")
    if original is not None:
        _, errors, _ = theme.check(original)
        if errors:
            raise ValueError("着せ替えを開き直してください")
        original = _clean(original)
    with packs.state_lock(ws):
        pid = _save_files(ws, req, name, raw, original)
    res = packs.set_enabled(ws, pid, True, confirm=True)   # 自分で作ったもの。入れたら選ばれる
    packs._select_skin(ws, pid)   # 直したときも、それを使う
    return {"id": pid, **res}


def _save_files(ws: Path, req: dict, name: str, raw: dict, original: dict | None) -> str:
    pid = str(req.get("id") or "")
    description = "設定の「見た目」で作った着せ替え"
    body = pack_fork.theme_body(raw, "# 色は #rrggbb、ほかは本体の docs/packs.md の「デザインパック」を参照\n")
    if pid:
        p = packs.packs_by_id(ws).get(pid)
        if not p or p["official"] or p.get("source_catalog") or p["kind"] != "skin":
            raise ValueError(f"直せる着せ替え {pid} はありません（配布された着せ替えは、もとにして新しく作ります）")
        d = Path(p["dir"])
        manifest = d / "pack.yaml"
        fields = yaml.safe_load(manifest.read_text(encoding="utf-8"))
        if pack_fork.based_on(fields):
            pack_fork.save_diff(d, raw, original)
        else:
            pack_fork._write(d / "theme.yaml", body)
        if name != fields.get("name"):
            fields["name"] = name
            pack_fork._write(manifest, yaml.safe_dump(fields, allow_unicode=True, sort_keys=False))
        return pid
    pid = _new_id(ws)
    if req.get("base"):
        pack_fork.write_fork(ws, pid, name, str(req["base"]), raw, original=original)
    else:
        packs.new_pack(ws, pid, name, skin=True, skin_fields={"description": description}, skin_body=body)
    return pid
