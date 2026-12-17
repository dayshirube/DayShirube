"""パックの系譜: 版の履歴（CHANGELOG.md）と、派生の公開範囲（pack.yaml の sharing）。

- 版の履歴はパック直下の CHANGELOG.md に「## 1.2.0 — 2026-12-05」と箇条書きで書く。画面の「版の履歴」に出す。
- sharing は、このパックをもとにした派生を他の人に配ってよいか。
    open     … 改造して公開してよい（公式パックの既定）
    personal … 自分用の改造まで。派生は作れるが配れない（公式以外の既定。書いていなければこちら）
- 置き場（catalog.json）の各パックにも同じ形の history・sharing・based_on を載せられる。
docs/packs.md の「版の履歴と派生」。
"""
from __future__ import annotations

import re
from pathlib import Path

import yaml

from contained_paths import child, linked

import developer_profile

SHARING = ("open", "personal")
MAX_VERSIONS = 40
MAX_NOTES = 12
MAX_NOTE = 200
_HEAD = re.compile(r"^##\s+v?([0-9A-Za-z][0-9A-Za-z.\-+]{0,31})\s*(?:[—–\-:：（(]\s*(\d{4}-\d{2}-\d{2})\s*[)）]?)?\s*$")
_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")
_VER = re.compile(r"[0-9A-Za-z][0-9A-Za-z.\-+]{0,31}")


def sharing(manifest: dict, official: bool) -> str:
    v = str((manifest or {}).get("sharing") or "")
    return v if v in SHARING else ("open" if official else "personal")


def official_catalog(manifest: dict) -> bool:
    """公式の置き場から受け取った DayShirube 作のパック（公式と同じく改造して公開してよい）。"""
    m = manifest or {}
    src = str(m.get("source") or "").removeprefix("https://github.com/").lower()
    return developer_profile.is_official(m) and src.startswith("dayshirube/packs/")


def first_changelog(version: str = "0.1.0") -> str:
    """新しいパックの CHANGELOG.md（pack new が置く）。"""
    from datetime import date
    return (f"# 変更履歴\n\n版を上げたら、使う人から見て変わったことを上に足します（パックの説明の「版の履歴」に出ます）。\n\n"
            f"## {version} — {date.today().isoformat()}\n\n- 初版\n")


def parse_history(text: str) -> list[dict]:
    """CHANGELOG.md を [{version, date, notes}] にする（新しい順。書いた順のまま）。"""
    out: list[dict] = []
    for line in str(text or "").splitlines():
        m = _HEAD.match(line.strip())
        if m:
            if len(out) >= MAX_VERSIONS:
                break
            out.append({"version": m.group(1), "date": m.group(2) or "", "notes": []})
            continue
        s = line.strip()
        if out and s[:2] in ("- ", "* ") and len(out[-1]["notes"]) < MAX_NOTES:
            out[-1]["notes"].append(s[2:].strip()[:MAX_NOTE])
    return out


def history(d: Path) -> list[dict]:
    f = Path(d) / "CHANGELOG.md"
    if linked(Path(d)) or linked(f) or not f.is_file():
        return []
    try:
        return parse_history(f.read_text(encoding="utf-8")[:60000])
    except (OSError, UnicodeDecodeError):
        return []


def clean_history(raw) -> list[dict]:
    """置き場から来た history を確かめた形にする（ほかの人の一覧なので形と長さを絞る）。"""
    out = []
    for x in raw if isinstance(raw, list) else []:
        if not isinstance(x, dict) or not _VER.fullmatch(str(x.get("version") or "")):
            continue
        date = str(x.get("date") or "")
        notes = [str(n)[:MAX_NOTE] for n in (x.get("notes") or []) if isinstance(n, str) and n.strip()][:MAX_NOTES] \
            if isinstance(x.get("notes"), list) else []
        out.append({"version": str(x["version"]), "date": date if _DATE.fullmatch(date) else "", "notes": notes})
        if len(out) >= MAX_VERSIONS:
            break
    return out


def clean_based_on(raw, id_re) -> dict | None:
    """置き場の based_on（元の id・出どころ・元の版）。形が違えば無いものとする。"""
    if not isinstance(raw, dict) or not id_re.fullmatch(str(raw.get("id") or "")):
        return None
    src = str(raw.get("source") or "official")
    if src not in ("official", "catalog"):
        return None
    out = {"id": str(raw["id"]), "source": src, "mode": raw["mode"] if raw.get("mode") in ("code", "remix") else "values"}
    if src == "catalog":
        import pack_fork
        cat = raw.get("catalog")
        if not pack_fork.catalog_address(cat):   # https か、手元の置き場の絶対パス
            return None
        out["catalog"] = cat
    if _VER.fullmatch(str(raw.get("version") or "")):
        out["version"] = str(raw["version"])
    if out["mode"] == "remix":   # credit, shown even when the original is in none of the registered catalogs
        out.update({k: " ".join(raw[k].split())[:80] for k in ("name", "author") if isinstance(raw.get(k), str)})
    return out


def check_publish(parent: dict, official: bool, name: str) -> None:
    """派生を配る前に、元の作者が公開を許しているかを確かめる。"""
    if sharing(parent, official) != "open":
        raise ValueError(f"元のパック「{name}」の作者は、派生の公開を許可していません（自分用の改造まで）")


def set_sharing(ws: Path, pack_id: str, value: str) -> str:
    """自分で作ったパック（ワークスペースの packs/<id>）の公開範囲を pack.yaml に書く。"""
    import packs
    import pack_fork
    if value not in SHARING:
        raise ValueError("公開範囲は open か personal にしてください")
    if not packs.ID_RE.fullmatch(pack_id):
        raise ValueError("パック ID が正しくありません")
    d = packs.pack_path(packs.local_root(ws), pack_id)
    f = child(d, "pack.yaml")
    if not f.is_file():
        raise ValueError(f"ワークスペースの packs/{pack_id} に自分のパックがありません")
    m = yaml.safe_load(f.read_text(encoding="utf-8")) or {}
    if m.get("source_catalog") or m.get("source"):
        raise ValueError("受け取ったパックの公開範囲は作者が決めます")
    m["sharing"] = value
    pack_fork._write(f, yaml.safe_dump(m, allow_unicode=True, sort_keys=False, width=1000))
    return value


def cli(ws: Path, args: list[str]) -> int:
    """tasks.py pack sharing <id> [open|personal]"""
    import packs
    if not args:
        print("使い方: tasks.py pack sharing <id> [open|personal]")
        return 2
    if len(args) > 1:
        set_sharing(ws, args[0], args[1])
    p = packs.packs_by_id(ws).get(args[0])
    if not p:
        print(f"パック {args[0]} が見つかりません")
        return 1
    label = {"open": "改造して公開してよい", "personal": "自分用の改造まで（派生は配れない）"}
    print(f"{args[0]}: {label[p.get('sharing', 'personal')]}")
    return 0
