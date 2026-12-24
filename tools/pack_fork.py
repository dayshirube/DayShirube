"""パックの派生。着せ替えの差分と、派生の CLI の入口。

派生の pack.yaml の based_on に元を書き、theme.yaml には元との差だけを持つ。
読むたびに「元の theme.yaml ＋ 差」を重ねるので、元が新しい版になると派生にもそのまま効く。
設計: ワークスペースの design/03_設計_パックの枝分かれと追従.md。約束は本体の docs/packs.md（デザインパックの「もとにして作る」）。
"""
from __future__ import annotations

from pathlib import Path
import tempfile
from urllib.parse import urlsplit

from contained_paths import child, linked
import packs
import yaml

SOURCES = ("official", "local", "catalog")
MODES = ("values", "code", "remix")   # remix: an independent copy of a framed pack (tools/pack_remix.py)
MAX_DEPTH = 4                     # 元までにたどれる派生の数
GROUPS = ("light", "dark", "shape")   # 中の鍵ごとに重ねる欄。ほかの欄は丸ごと置き換える


def catalog_address(value, *, portable: bool = False) -> bool:
    if not isinstance(value, str) or not value or len(value) > 2048 or any(c in value for c in "\0\r\n\t"):
        return False
    if value.startswith("https://"):
        try:
            url = urlsplit(value)
            return bool(url.hostname and not (url.username is not None or url.fragment or (portable and url.query)
                                               or any(c.isspace() for c in value)))
        except ValueError:
            return False
    return not portable and Path(value).is_absolute()


def based_on(manifest: dict) -> dict | None:
    """pack.yaml の based_on を確かめた形で返す。書いていなければ None。形が違えば ValueError。"""
    b = manifest.get("based_on") if isinstance(manifest, dict) else None
    if b is None:
        return None
    if not isinstance(b, dict) or not packs.ID_RE.fullmatch(str(b.get("id") or "")):
        raise ValueError("based_on には元の id を書いてください")
    out = {"id": str(b["id"]), "source": str(b.get("source") or "official"),
           "version": str(b.get("version") or ""), "mode": str(b.get("mode") or "values")}
    if out["source"] not in SOURCES:
        raise ValueError(f"based_on.source は {'・'.join(SOURCES)} にしてください")
    if out["source"] == "catalog":
        if not catalog_address(b.get("catalog")):
            raise ValueError("based_on.source が catalog のときは based_on.catalog に配布元を指定してください")
        out["catalog"] = b["catalog"]
    if out["mode"] not in MODES:
        raise ValueError("based_on.mode は values（値）・code（自分用のコード）・remix（改造版）のどれかにしてください")
    if out["mode"] == "remix":   # credit that stays readable when the original is not here
        out.update({key: " ".join(str(b.get(key) or "").split())[:80] for key in ("name", "author", "author_id", "sharing", "sha256")})
    if out["mode"] == "code":
        if out["source"] != "official" or b.get("data", "shared") != "shared":
            raise ValueError("コード派生の元は公式パックです。データは元と共有します")
        out["sha256"] = str(b.get("sha256") or "")
    return out


def _manifest(d: Path) -> dict:
    if linked(d):
        raise ValueError("元のパックにシンボリックリンクは使えません")
    m = yaml.safe_load(child(d, "pack.yaml").read_text(encoding="utf-8"))
    return m if isinstance(m, dict) else {}


def _moved_parent_root(pack_id: str, local: Path) -> Path | None:
    """Where a bundled parent went when it left the app: the workspace copy from the official catalog, or the kept files."""
    from pack_catalog import OFFICIAL
    copy = packs.pack_path(local, pack_id)
    if (copy / "pack.yaml").is_file() and _manifest(copy).get("source_catalog") == OFFICIAL:
        return local
    moved = packs.APP / "moved-packs"
    return moved if packs.pack_path(moved, pack_id).is_dir() else None


def parent_dir(pack_dir: Path, b: dict, *, ws: Path | None = None, staged: Path | None = None,
               feature_values: bool = False) -> Path:
    """カタログの元は登録済みの取得元と照合する。描画時にネットには接続しない。"""
    root = pack_dir.parent.parent if pack_dir.parent.name == "_uninstalled" else pack_dir.parent
    if b["source"] == "official":
        local, root = packs.local_root(ws) if ws is not None else root, packs.APP / "packs"
        if not packs.pack_path(root, b["id"]).is_dir():
            root = _moved_parent_root(b["id"], local) or root
    elif b["source"] == "catalog" or feature_values:
        root = packs.local_root(ws) if ws is not None else root
        if staged is not None and staged.name != "_uninstalled" and packs.pack_path(staged, b["id"]).is_dir():
            root = staged
    d = packs.pack_path(root, b["id"])
    if not child(d, "pack.yaml").is_file():
        raise ValueError(f"元のパック {b['id']} が見つかりません")
    parent = _manifest(d)
    if b["source"] == "catalog" and (d.is_symlink() or parent.get("source_catalog") != b["catalog"]):
        raise ValueError(f"元のパック {b['id']} の配布元が一致しません")
    if parent.get("id", d.name) != d.name:
        raise ValueError(f"元のパック {b['id']} の ID が一致しません")
    if b["mode"] == "values" and not feature_values and parent.get("kind") != "skin":
        raise ValueError(f"元のパック {b['id']} は着せ替えではありません")
    return d


def merge(base: dict, over: dict) -> dict:
    """元の theme.yaml に差を重ねる。light・dark・shape は中の鍵ごと、ほかは丸ごと。"""
    out = {k: (dict(v) if isinstance(v, dict) else v) for k, v in (base or {}).items()}
    for k, v in (over or {}).items():
        if k in GROUPS and isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = {**out[k], **v}
        else:
            out[k] = v
    return out


def diff(base: dict, full: dict) -> dict:
    """重ねると full になる、元との差（version は残す）。消した鍵は表せないので、元の値のままになる。"""
    out = {"version": full.get("version", (base or {}).get("version", 1))}
    for k, v in full.items():
        if k == "version":
            continue
        b = (base or {}).get(k)
        if k in GROUPS and isinstance(v, dict) and isinstance(b, dict):
            d = {kk: vv for kk, vv in v.items() if b.get(kk) != vv}
            if d:
                out[k] = d
        elif b != v:
            out[k] = v
    return out


def chain(pack_dir: Path, *, ws: Path | None = None, staged: Path | None = None) -> list[Path]:
    """自分から元へたどったフォルダの並び（先頭が自分）。"""
    out, d = [pack_dir], pack_dir
    seen = {d.resolve()}
    for _ in range(MAX_DEPTH + 1):
        b = based_on(_manifest(d))
        if not b:
            return out
        if b["mode"] != "values":
            raise ValueError("着せ替えの元には、値の派生を指定してください")
        d = parent_dir(d, b, ws=ws, staged=staged or pack_dir.parent)
        resolved = d.resolve()
        if resolved in seen:
            raise ValueError("based_on が輪になっています")
        seen.add(resolved)
        out.append(d)
    raise ValueError(f"派生の派生は {MAX_DEPTH} 段までです")


def _theme(d: Path) -> dict:
    f = child(d, "theme.yaml")
    if not f.is_file():
        raise ValueError(f"{d.name} に theme.yaml がありません（値の段で派生できるのは theme.yaml の着せ替えだけ）")
    raw = yaml.safe_load(f.read_text(encoding="utf-8"))
    if not isinstance(raw, dict):
        raise ValueError(f"{d.name} の theme.yaml の中身はマッピングにしてください")
    return raw


def theme_raw(pack_dir: Path, *, ws: Path | None = None, staged: Path | None = None) -> dict:
    """元から順に重ねた theme.yaml の中身（派生でなければ自分のまま）。"""
    raw: dict = {}
    for d in reversed(chain(pack_dir, ws=ws, staged=staged)):
        raw = merge(raw, _theme(d))
    return raw


def value_dependents(ws: Path, pack_id: str) -> list[dict]:
    """入っている派生で、この元をたどるもの。"""
    base = packs.pack_path(packs.local_root(ws), pack_id)
    out = []
    for item in packs.list_packs(ws, check_updates=False):
        if item["kind"] == "skin" and item.get("based_on", {}).get("mode") == "values" and not item["error"]:
            if base in chain(Path(item["dir"]), ws=ws)[1:]:
                out.append(item)
        elif pack_id in item.get("customization", {}).get("ancestors", []) and not item["error"]:
            out.append(item)
    return out


def parent_info(pack_dir: Path, *, ws: Path | None = None, check_updates: bool = True,
                feature_values: bool = False) -> dict | None:
    """画面に出す元の情報（名前・版・元が新しい版になっているか）。"""
    b = based_on(_manifest(Path(pack_dir)))
    if not b:
        return None
    if b["mode"] == "remix":
        import pack_remix
        return pack_remix.parent_info(pack_dir, b, ws, check_updates)
    parent = parent_dir(pack_dir, b, ws=ws, staged=pack_dir.parent, feature_values=feature_values)
    m = _manifest(parent)
    now = str(m.get("version") or "")
    updated = check_updates and bool(b["version"] and now and now != b["version"])
    if check_updates and b["mode"] == "code":
        import pack_code_fork
        updated = pack_code_fork.upstream_hash(parent) != b["sha256"]
    catalog = b.get("catalog") or (m.get("source_catalog") if b["source"] == "local" else "")
    return {"id": b["id"], "source": b["source"], "name": str(m.get("name") or b["id"]), "mode": b["mode"],
            **({"catalog": catalog} if catalog else {}),
            "version": b["version"], "current": now, "updated": updated}


# ================= 作る・切り離す =================
def _write(f: Path, body: str) -> None:
    if linked(f.parent) or linked(f):
        raise ValueError("保存先にシンボリックリンクは使えません")
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=f.parent, delete=False) as t:
        t.write(body)
    Path(t.name).replace(f)


def theme_body(raw: dict, note: str) -> str:
    return note + yaml.safe_dump(raw, allow_unicode=True, sort_keys=False, width=1000)


DIFF_NOTE = ("# 元（pack.yaml の based_on）との差だけを書いています。書いていない値は元のものを使い、元の更新にもついていきます。\n"
             "# 色は #rrggbb、ほかは決まった言葉（本体の docs/packs.md の「デザインパック」）\n")


def write_fork(ws: Path, new_id: str, name: str, parent_id: str, full: dict | None = None, *,
               original: dict | None = None) -> Path:
    """parent_id の着せ替えをもとにした派生を packs/<new_id>/ に作る（入れるのは呼ぶ側）。full を渡すと、その見た目との差を持つ。"""
    import theme
    p = packs.packs_by_id(ws).get(parent_id)
    if not p:
        raise ValueError(f"元のパック {parent_id} はありません")
    if p["kind"] != "skin" or not p.get("theme"):
        raise ValueError("今は theme.yaml の着せ替えだけを、もとにして作れます（画面のあるパックは次の段階）")
    if p.get("error"):
        raise ValueError(f"元のパック {parent_id} が壊れています: {p['error']}")
    pdir = Path(p["dir"])
    source = "official" if p["official"] else "catalog" if p.get("source_catalog") else "local"
    parents = chain(pdir)
    if len(parents) > MAX_DEPTH:
        raise ValueError(f"派生の派生は {MAX_DEPTH} 段までです")
    base = theme_raw(pdir)
    overrides = {"version": theme.VERSION} if full is None else _edited_overrides(base, {}, full, original)
    fields = {
        "description": f"「{p['name']}」をもとにした着せ替え。",
        "based_on": {"id": parent_id, "source": source, "version": p["version"],
                     **({"catalog": p["source_catalog"]} if source == "catalog" else {}),
                     "sha256": packs.tree_hash(pdir), "mode": "values"},
    }
    return packs.new_pack(ws, new_id, name or f"{p['name']}をもとに", skin=True,
                          skin_fields=fields, skin_body=theme_body(overrides, DIFF_NOTE))


def _edited_overrides(base: dict, saved: dict, full: dict, original: dict | None) -> dict:
    """画面を開いた後の変更だけを現在の差に反映し、元と同じ値に直した項目を差から外す。"""
    import theme

    if original is None:
        overrides = diff(base, full)
    else:
        overrides = merge({}, saved)
        for key, value in diff(original, full).items():
            if key in GROUPS and isinstance(value, dict):
                group = {**(overrides.get(key) or {}), **value}
                inherited = base.get(key) or {}
                for field in value:
                    if value[field] == inherited.get(field):
                        group.pop(field, None)
                if group:
                    overrides[key] = group
                else:
                    overrides.pop(key, None)
            elif value == base.get(key):
                overrides.pop(key, None)
            else:
                overrides[key] = value
        overrides["version"] = theme.VERSION
    _, errors, _ = theme.check(merge(base, overrides))
    if errors:
        raise ValueError("直してから保存してください: " + errors[0])
    return overrides


def save_diff(pack_dir: Path, full: dict, original: dict | None = None) -> None:
    """派生の見た目を full にする（元との差だけを書く）。"""
    b = based_on(_manifest(pack_dir))
    base = theme_raw(parent_dir(pack_dir, b))
    overrides = _edited_overrides(base, _theme(pack_dir), full, original)
    _write(pack_dir / "theme.yaml", theme_body(overrides, DIFF_NOTE))


def detach(ws: Path, pack_id: str) -> Path:
    """元から切り離す: 今の見た目を theme.yaml に全部書き、based_on を外す（元の更新にはついていかなくなる）。"""
    with packs.state_lock(ws):
        return _detach(ws, pack_id)


def _detach(ws: Path, pack_id: str) -> Path:
    p = packs.packs_by_id(ws).get(pack_id)
    if not p or p["official"]:
        raise ValueError(f"ワークスペースのパック {pack_id} はありません")
    if p.get("source_catalog"):
        raise ValueError("配布された着せ替えは、もとにして新しく作ってください")
    d = Path(p["dir"])
    m = _manifest(d)
    if p.get("code_fork"):
        raise ValueError("元から切り離せるのは着せ替えの派生です")
    if p["kind"] != "skin" or not based_on(m):
        raise ValueError(f"{pack_id} は派生ではありません")
    if p["error"]:
        raise ValueError(p["error"])
    full = theme_raw(d)
    m.pop("based_on")
    old_theme = (d / "theme.yaml").read_text(encoding="utf-8")
    _write(d / "theme.yaml", theme_body(full, "# 色は #rrggbb、ほかは決まった言葉（本体の docs/packs.md の「デザインパック」）\n"))
    try:
        _write(d / "pack.yaml", yaml.safe_dump(m, allow_unicode=True, sort_keys=False, width=1000))
    except OSError:
        _write(d / "theme.yaml", old_theme)
        raise
    return d


def cli(args: list[str], ws: Path) -> int:
    """pack fork / pack detach / pack rebase"""
    import argparse
    import pack_code_fork

    parser = argparse.ArgumentParser(prog="tasks.py pack")
    subs = parser.add_subparsers(dest="action", required=True)
    create = subs.add_parser("fork")
    create.add_argument("parent")
    create.add_argument("id")
    create.add_argument("name", nargs="*")
    create.add_argument("--mode", choices=MODES)
    subs.add_parser("detach").add_argument("id")
    rebase = subs.add_parser("rebase")
    rebase.add_argument("id")
    choice = rebase.add_mutually_exclusive_group()
    choice.add_argument("--yes", action="store_true")
    choice.add_argument("--undo", action="store_true")
    opts = parser.parse_args(args)
    try:
        if opts.action == "fork":
            name = " ".join(opts.name)
            record = packs.packs_by_id(ws).get(opts.parent, {})
            if opts.mode == "remix" or (opts.mode is None and record.get("remixable")):
                import pack_remix
                result = pack_remix.create(ws, opts.parent, name, opts.id)
                print(pack_remix.describe_created(result))
                return 0
            if opts.mode == "code":
                d = pack_code_fork.create(ws, opts.parent, opts.id, name)
            else:
                with packs.state_lock(ws):
                    target = packs.packs_by_id(ws).get(opts.parent, {})
                    if target.get("customize") or target.get("customization"):
                        import pack_customize
                        d = pack_customize.create(ws, opts.parent, opts.id, name or f"{target['name']}（自分用）")
                    else:
                        d = write_fork(ws, opts.id, name, opts.parent)
            print(f"作りました（まだ入れていません）: {d}\n"
                  f"tasks.py pack on {opts.id} --yes で入れて試す")
            return 0
        if opts.action == "detach":
            detach(ws, opts.id)
            print(f"{opts.id} を元から切り離しました（今の見た目を theme.yaml に全部書きました）")
            return 0
        import pack_remix
        if opts.undo:
            pack_remix.undo_any(ws, opts.id)
            print(f"{opts.id} を取り込む前に戻しました")
            return 0
        change = pack_remix.merge_any(ws, opts.id, apply=opts.yes)
        print("\n".join(pack_code_fork.describe(change)))
        if opts.yes and (change["conflicts"] or change["error"]):
            return 1
        if not opts.yes and change["available"] and not change["conflicts"] and not change["error"]:
            print(f"確認後に tasks.py pack rebase {opts.id} --yes で取り込む")
        return 0
    except (OSError, ValueError, yaml.YAMLError) as ex:
        print(f"エラー: {ex}")
        return 1
