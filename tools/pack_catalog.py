"""パックの置き場（catalog）の一覧と、入れたパックの更新。

置き場は catalog.json（下の形）を置いた URL（https）か手元のファイル。ワークスペースの data/packs.yaml の catalogs: に並べる。
  {"name": "置き場の名前", "packs": [{"id", "name", "description", "version", "source", "author", "author_id", "permissions": [...]}],
   "developers": [{"id", "name", "icon"（128px か 64px の PNG）, "bio", "links": [https...]}]}   # 開発者ページ（任意）
source は tools/packs.py の Fetched が読める出どころ（GitHub の URL・owner/repo[/path]・置き場からの相対パス）。
一覧は取得のたびに .bridge/pack-catalog.json に控え、つながらないときは控えを出す。

更新は、出どころから取り直して今の中身と比べ、変わったところ（ファイル・権限・通信の宛先・AI への指示）を見せてから置き換える。
手元で直したパックは、受け取ったときの控え（.base）と比べて変更を引き継ぐ（同じ箇所が変わっていれば、どちらを使うか本人が選ぶ）。
権限や宛先が増えた・AI への指示が変わったときは、入れていても外れた状態にして、もう一度確認してから入れてもらう。
詳しくは docs/packs.md。
"""
from __future__ import annotations

from contained_paths import linked, registered_source
import developer_profile

import json
from contextlib import contextmanager
from hashlib import sha256
from http.client import IncompleteRead
import re
import shutil
import subprocess
import tempfile
import urllib.request
from pathlib import Path

import pack_code_fork
import pack_fork
import pack_lineage
import packs
import catalog_signature

MAX_BYTES = 512 * 1024
SOURCE_FIELDS = {"source", "source_ref", "source_sha256", "source_catalog"}   # written by the receiving side, not by the author
OFFICIAL = "https://raw.githubusercontent.com/dayshirube/packs/main/catalog.json"   # 公式の置き場（github.com/dayshirube/packs）


def catalogs(ws: Path) -> list[str]:
    """置き場の一覧。data/packs.yaml に catalogs: が無ければ公式の置き場だけ（catalogs: [] と書くと置き場なし）"""
    st = packs._state(ws)
    if "catalogs" not in st:
        return [OFFICIAL]
    return [str(x) for x in (st.get("catalogs") or []) if isinstance(x, str) and x.strip()]


def _catalog_file(value: str) -> Path:
    path = Path(value).expanduser()
    if path.suffix.lower() != ".json" or linked(path) or not path.is_file():
        raise ValueError("手元の置き場には JSON の実ファイルを指定してください")
    return path.resolve(strict=True)


def set_screen_catalogs(ws: Path, folders, urls: list[str]) -> list[str]:
    """Keep existing local catalog identities, restrict new local sources to registered roots."""
    known = {url: url for url in catalogs(ws)}
    selected = []
    for url in urls:
        if url.startswith("https://"):
            selected.append(url)
        elif url in known:
            selected.append(known[url])
        else:
            selected.append(str(_catalog_file(str(registered_source(ws, folders, url)))))
    return _save_catalogs(ws, selected)


def set_catalogs(ws: Path, urls: list[str]) -> list[str]:
    # Keep the original spelling: source_catalog is also the distribution identity.
    for url in urls:
        if not url.startswith("https://"):
            _catalog_file(url)
    return _save_catalogs(ws, urls)


def _save_catalogs(ws: Path, urls: list[str]) -> list[str]:
    with packs.state_lock(ws):
        st = packs._state(ws)
        st["catalogs"] = list(dict.fromkeys(urls))
        packs._save_state(ws, st)
        return st["catalogs"]


def _download(url: str, limit: int) -> bytes:
    """A dropped connection raises ConnectionError. read(n) returns a short body without an error, so compare the length."""
    req = urllib.request.Request(url, headers={"User-Agent": "DayShirube-pack-catalog"})
    with urllib.request.urlopen(req, timeout=15) as r:
        try:
            body = r.read(limit + 1)
        except IncompleteRead as ex:
            raise ConnectionError("一覧の受信が途中で切れました") from ex
        size = str(r.headers.get("Content-Length") or "")
    if size.isdecimal() and len(body) < min(int(size), limit + 1):
        raise ConnectionError("一覧の受信が途中で切れました")
    return body


def _read_bytes(url: str, limit=MAX_BYTES) -> bytes:
    if url.startswith("https://"):
        try:
            body = _download(url, limit)
        except ConnectionError:   # cut off midway: one more try, then the caller falls back to the saved copy
            body = _download(url, limit)
    else:
        with _catalog_file(url).open("rb") as f:
            body = f.read(limit + 1)
    if len(body) > limit:
        raise ValueError("置き場の一覧が大きすぎます")
    return body


def _read(url: str) -> dict:
    d = json.loads(_read_bytes(url).decode("utf-8"))
    if not isinstance(d, dict) or not isinstance(d.get("packs"), list):
        raise ValueError("catalog.json の形が違います（{name, packs: [...]}）")
    return d


def _source(url: str, src: str) -> str:
    """手元の置き場では、source の相対パスを置き場の場所から読む（そのフォルダがあるとき）"""
    if src and not url.startswith("https://") and not src.startswith(("https://", "/", "~")):
        cand = Path(url).expanduser().parent / src
        if cand.is_dir():
            return str(cand.resolve())
    return src


def serial(value) -> int:
    """The official catalog's number (tools/catalog.py with_serial in the catalog repo); 0 when missing."""
    return value if isinstance(value, int) and not isinstance(value, bool) and value > 0 else 0


def listing(ws: Path, refresh: bool = True) -> dict:
    """置き場の一覧。入れたパックとの照らし合わせ（installed・update）付き。"""
    cache = ws / ".bridge" / "pack-catalog.json"
    out = {"catalogs": [], "packs": [], "developers": [], "cached": False}
    import pack_revoke
    revoked, read = [], []   # withdrawn packs of the catalogs read this time (docs/pack-safety.md ③)
    try:
        old = json.loads(cache.read_text(encoding="utf-8")) if cache.exists() else {}
    except Exception:
        old = {}
    for url in catalogs(ws):
        rec = {"url": url, "name": url, "error": None}
        cached = (old.get("raw") or {}).get(url)
        saved_sig = old.get("official_signature", "")
        try:
            try:
                if not refresh:
                    raise ConnectionError("控えを使う")
                d = _read(url)
            except OSError as ex:
                if cached is None:
                    raise
                d = cached
                if refresh:
                    rec["error"] = f"つながらないので前回の一覧です（{str(ex)[:120]}）"
                out["cached"] = True
            if url == OFFICIAL:
                bundled = (catalog_signature.TRUST / "catalog.json.sig").read_text().strip()
                known = [s for s in dict.fromkeys((bundled, saved_sig)) if s]
                sig = next((s for s in known if catalog_signature.verify(d, s)), None)
                if not sig and d is not cached:
                    try:
                        candidate = _read_bytes(OFFICIAL + ".sig", 2048).decode("ascii").strip()
                    except (OSError, ValueError):
                        candidate = ""
                    if candidate and catalog_signature.verify(d, candidate):
                        sig = candidate
                    elif cached is not None:
                        # 新しい一覧の署名がまだ無い（配布側の置き忘れ・反映待ち）。前回確かめた一覧を使う
                        sig = next((s for s in known if catalog_signature.verify(cached, s)), None)
                        if sig:
                            d = cached
                            rec["notice"] = "公式の新しい一覧は署名の確認待ちです。前回確かめた一覧を出しています"
                seen = serial(old.get("official_serial"))
                if sig and serial(d.get("serial")) < seen:
                    # A signed catalog older than one seen before (rollback to before a revocation): keep the newer one
                    sig = None
                    if cached is not None and serial(cached.get("serial")) >= seen:
                        sig = next((s for s in known if catalog_signature.verify(cached, s)), None)
                        if sig:
                            d = cached
                            rec["notice"] = "公式の一覧が前に確かめたものより古いので、前回の一覧を出しています"
                if not sig:
                    rec["notice"] = rec.get("notice") or "公式の一覧は署名の確認待ちです。確かめられるまで追加・更新を止めています"
                    out["catalogs"].append(rec)
                    continue
                rec["verified"] = True
                out["official_signature"] = sig
                out["official_serial"] = max(seen, serial(d.get("serial")))
        except Exception as ex:
            rec["error"] = str(ex)[:200]
            out["catalogs"].append(rec)
            continue
        rec["name"] = str(d.get("name") or url)
        out["catalogs"].append(rec)
        revoked += pack_revoke.clean(d.get("revoked"), url, url == OFFICIAL)
        read.append(url)
        out.setdefault("raw", {})[url] = d
        for raw in d.get("developers") or [] if isinstance(d.get("developers"), list) else []:
            dev = developer_profile.entry(raw)
            if dev:
                out["developers"].append({**dev, "catalog": rec["name"], "catalog_url": url})
        for x in d["packs"]:
            if not isinstance(x, dict) or not packs.ID_RE.match(str(x.get("id") or "")):
                continue
            out["packs"].append({"id": str(x["id"]), "name": str(x.get("name") or x["id"]), "description": str(x.get("description") or ""),
                                 "version": str(x.get("version") or ""), "author": str(x.get("author") or ""),
                                 "author_icon": developer_profile.avatar(x.get("author_icon")),
                                 "author_id": developer_profile.dev_id(x.get("author_id")),
                                 "icon": packs.icon_path(x.get("icon")),
                                 "permissions": [str(p) for p in x.get("permissions") or []],
                                 "source": _source(url, str(x.get("source") or "")), "catalog": rec["name"], "catalog_url": url,
                                 "ref": str(x.get("ref") or ""), "sha256": str(x.get("sha256") or ""),
                                 # 系譜（tools/pack_lineage.py）: 種類・元・派生の公開範囲・版の履歴
                                 "kind": str(x.get("kind")) if x.get("kind") in ("skin", "customization", "feature") else "pack",
                                 "based_on": pack_lineage.clean_based_on(x.get("based_on"), packs.ID_RE),
                                 "sharing": pack_lineage.sharing(x, url == OFFICIAL and developer_profile.is_official(x)),
                                 "history": pack_lineage.clean_history(x.get("history"))})
    pack_revoke.remember(ws, revoked, read)
    have = packs.packs_by_id(ws)
    for x in out["packs"]:
        stop = pack_revoke.blocked_item(ws, x)
        if stop:
            x["revoked"] = {k: stop[k] for k in ("reason", "note", "date")}
        h = have.get(x["id"])
        x["installed"] = bool(h and (h["official"] or _matches_origin(h, x)))
        x["id_in_use"] = bool(h and not x["installed"])
        x["official"] = bool(h and h["official"])
        x["installed_version"] = h["version"] if x["installed"] else ""
        x["update"] = bool(x["installed"] and not x["official"] and x["version"] and x["version"] != h["version"])
    if out.get("raw"):
        cache.parent.mkdir(parents=True, exist_ok=True)
        pack_fork._write(cache, json.dumps({"raw": out["raw"], "official_signature": out.get("official_signature", ""),
                                            "official_serial": out.get("official_serial") or serial(old.get("official_serial"))}, ensure_ascii=False))
    out.pop("official_signature", None)
    out.pop("official_serial", None)
    out.pop("raw", None)
    return out


def _entry(data: dict, pid: str, catalog: str) -> dict:
    items = [p for p in data["packs"] if p["id"] == pid and (not catalog or p["catalog_url"] == catalog)]
    if not items:
        raise ValueError(f"登録済みの配布元に {pid} が見つかりません（{catalog or 'カタログ'}）")
    if len(items) != 1:
        raise ValueError(f"同じ ID の {pid} が複数あります。配布元を指定してください")
    return items[0]


def _check_entry(item: dict, *, dependency: bool = False) -> None:
    if not item["source"]:
        raise ValueError(f"{item['id']} の出どころ（source）が書かれていません")
    official_source = _norm(item["source"]).lower().startswith("dayshirube/packs/")
    if official_source and item["catalog_url"] != OFFICIAL:
        raise ValueError("公式の出どころは署名済みの公式一覧から追加してください")
    if official_source and not item["ref"]:
        raise ValueError("署名済みの公式一覧に対応する版がありません")
    if (official_source or dependency) and not re.fullmatch(r"[0-9a-fA-F]{64}", item["sha256"]):
        raise ValueError(f"{item['id']} の配布元にファイルの照合値（SHA-256）がありません")


def _present(path: Path) -> bool:
    return path.exists() or path.is_symlink()


def _stage(ws: Path, root: Path, data: dict, item: dict, folders: list[Path], *,
           parents: tuple = (), update: bool = False, feature: bool = False) -> None:
    pid, catalog = item["id"], item["catalog_url"]
    if pid in parents or len(parents) > pack_fork.MAX_DEPTH:
        raise ValueError("着せ替えの元が輪になっているか、派生の段数が上限を超えています")
    dest = packs.local_root(ws) / pid
    if not update:
        if not parents and _present(dest):
            raise FileExistsError(f"{pid} は既にあります（新しい版にするときは pack update {pid}）")
        if parents and _present(dest):
            pack_fork.parent_dir(root / parents[-1], {"id": pid, "source": "catalog", "catalog": catalog,
                                                      "mode": "values"}, ws=ws)
            return
        if _present(packs.shelf_root(ws) / pid) or _present(ws / "extensions" / pid):
            raise FileExistsError(f"同じ ID の {pid} が既にあります")
    _check_entry(item, dependency=bool(parents))
    staged = root / pid
    with packs.Fetched(item["source"], item["ref"], item["sha256"]) as fx:
        if fx.id != pid:
            raise ValueError(f"出どころのパックの id が違います（{fx.id}）")
        based = pack_fork.based_on(fx.manifest)
        kind = fx.manifest.get("kind")
        if based and based["mode"] == "remix":   # stands on its own: the original is only named for credit
            based = None
        if feature and (kind not in (None, "pack", "feature") or based or fx.manifest.get("features")):
            raise ValueError(f"{pid} は一緒に使うパックにできません（features を持たない通常のパックを指定してください）")
        if not feature and (parents or based) and kind not in ("skin", "customization"):
            raise ValueError(f"{pid} は着せ替えか値の派生を指定してください")
        if (parents or based) and (fx.base.is_symlink() or any(p.is_symlink() for p in fx.base.rglob("*"))):
            raise ValueError(f"{pid} にシンボリックリンクが含まれています")
        if based and based["source"] == "local":
            raise ValueError(f"{pid} の元がワークスペース内に指定されています。公開された配布元を指定してください")
        # 配布元の記録を受け取る側で付け、元を照合してから有効なフォルダへ移す。
        fx.copy_to(staged, catalog=catalog)
    _keep_original(staged)
    if based and based["source"] == "catalog" and not _present(packs.local_root(ws) / based["id"]):
        parent = _entry(data, based["id"], based["catalog"])
        _stage(ws, root, data, parent, folders, parents=(*parents, pid))
    if parents or based:
        if problem := packs.list_packs_in(staged, ws).get("error"):
            raise ValueError(f"{pid}: {problem}")
    if not based and not feature and kind in (None, "pack"):
        _stage_features(ws, root, data, pid, catalog, packs._names(fx.manifest.get("features")), folders, parents)
    folders.append(staged)


def _keep_original(folder: Path) -> None:
    """Keep the files as received, so a later update can tell the user's edits from the author's."""
    pack_code_fork._populate(folder / ".base", pack_code_fork._files(folder))


def pristine(folder: Path) -> dict[str, bytes] | None:
    """The files as received: the copy kept here, or the pinned version fetched again. None when it cannot be told."""
    if (folder / ".base" / "pack.yaml").is_file():
        return pack_code_fork._files(folder / ".base")
    m = pack_fork._manifest(folder)
    if not (m.get("source") and m.get("source_ref") and m.get("source_sha256")):
        return None
    try:
        with packs.Fetched(str(m["source"]), str(m["source_ref"]), str(m["source_sha256"])) as fx, tempfile.TemporaryDirectory() as tmp:
            copy = Path(tmp) / fx.id
            fx.copy_to(copy, catalog=str(m.get("source_catalog") or ""))
            return pack_code_fork._files(copy)
    except (OSError, ValueError, subprocess.SubprocessError):
        return None


def _content(files: dict[str, bytes]) -> tuple[dict, dict]:
    """Files and pack.yaml values without the record of where they came from."""
    fields = {k: v for k, v in pack_code_fork._settings(files).items() if k not in SOURCE_FIELDS}
    return {k: v for k, v in files.items() if k != "pack.yaml"}, fields


def _stage_features(ws: Path, root: Path, data: dict, pid: str, catalog: str, features: list[str],
                    folders: list[Path], parents: tuple) -> None:
    """Fetch the features a pack names from its own catalog. One already here is shared, not copied again."""
    for fid in dict.fromkeys(features):
        if not packs.ID_RE.match(fid) or any(f.name == fid for f in folders):
            continue
        if _present(packs.local_root(ws) / fid):
            if packs._local_manifest(ws, fid).get("source_catalog") != catalog:
                raise FileExistsError(f"{pid} が使うパック {fid} と同じ ID の別の出どころのパックがあります")
            continue
        _stage(ws, root, data, _entry(data, fid, catalog), folders, parents=(*parents, pid), feature=True)


def _install_staged(ws: Path, folders: list[Path], *, replacing: bool = False) -> None:
    """点検済みの一式を置く。途中で失敗したら前のフォルダに戻す。"""
    dest_root = packs.local_root(ws)
    installed = []
    old = None
    try:
        if replacing:
            dest = dest_root / folders[-1].name
            old = folders[-1].parent / ".previous"
            dest.rename(old)
        for folder in folders:
            dest = dest_root / folder.name
            if _present(dest):
                raise FileExistsError(f"{folder.name} は既にあります")
            folder.rename(dest)
            installed.append((folder, dest))
    except OSError:
        for folder, dest in reversed(installed):
            dest.rename(folder)
        if old is not None and old.is_dir():
            old.rename(dest_root / folders[-1].name)
        raise


def add_from_catalog(ws: Path, pack_id: str, catalog: str = "") -> dict:
    """一覧のパックと必要な元を写す。有効化はマイパックで行う。"""
    with packs.state_lock(ws):
        data = listing(ws)
        item = _entry(data, pack_id, catalog)
        if item.get("revoked"):
            raise PermissionError(f"{pack_id} は置き場が取り下げたパックです（{item['revoked']['note'] or item['revoked']['reason']}）")
        dest = packs.local_root(ws)
        dest.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix=".catalog-", dir=dest) as tmp:
            folders = []
            _stage(ws, Path(tmp), data, item, folders)
            _install_staged(ws, folders)
    return packs.packs_by_id(ws)[pack_id]


# ---------- 更新 ----------

def _wanted(p: dict) -> dict:
    return {"permissions": set(p.get("permissions") or []), "network": set(p.get("network") or []),
            "screens": {s["file"] for s in (p.get("screens") or []) + (p.get("cards") or [])}, "ai_text": p.get("ai_text") or ""}


def _changes(cur: dict, new: dict, folders: list[Path], item: dict) -> dict:
    a, b = packs.file_hashes(Path(cur["dir"])), packs.file_hashes(folders[-1])
    snapshots = [(path.name, packs.tree_hash(path)) for path in folders]
    token = sha256(json.dumps([a, snapshots], sort_keys=True).encode()).hexdigest()
    # 取得した版の記録だけが異なる場合は利用者に差分として出さない。
    metadata = SOURCE_FIELDS - {"source_catalog"}
    before, after = map(pack_fork._manifest, (Path(cur["dir"]), folders[-1]))
    if {k: v for k, v in before.items() if k not in metadata} == {k: v for k, v in after.items() if k not in metadata}:
        a.pop("pack.yaml", None)
        b.pop("pack.yaml", None)
    w0, w1 = _wanted(cur), _wanted(new)
    more_features = sorted(set(new.get("features") or []) - set(cur.get("features") or []))
    ch = {
        "id": cur["id"], "from": cur["version"], "to": new["version"],
        **packs.file_changes(a, b),
        "more_permissions": sorted(w1["permissions"] - w0["permissions"]),
        "more_network": sorted(w1["network"] - w0["network"]),
        "ai_text_changed": w0["ai_text"] != w1["ai_text"],
        "more_features": more_features,
        "error": new.get("error"), "ref": item["ref"], "sha256": item["sha256"], "token": token,
        "dependencies": [path.name for path in folders[:-1]],
    }
    ch["same"] = not (ch["added"] or ch["removed"] or ch["changed"] or ch["from"] != ch["to"] or w0 != w1 or ch["dependencies"])
    ch["needs_confirm"] = bool(ch["more_permissions"] or ch["more_network"] or ch["ai_text_changed"] or more_features)
    return ch


def _norm(src: str) -> str:
    """出どころの書き方をそろえる（https://github.com/o/r/tree/<枝>/p → o/r/p）"""
    s = re.sub(r"^https://github\.com/", "", (src or "").strip(), flags=re.IGNORECASE)
    s = re.sub(r"^([\w.-]+/[\w.-]+?)(?:\.git)?(?=/tree/|$)(?:/tree/[^/]+)?", r"\1", s)
    return s.strip("/")


def _matches_origin(cur: dict, item: dict) -> bool:
    if cur.get("source_catalog"):
        return cur["source_catalog"] == item["catalog_url"]
    return bool(cur.get("source") and _norm(cur["source"]) == _norm(item["source"]))


def _update_entry(data: dict, cur: dict) -> dict:
    pid = cur["id"]
    if cur.get("source_catalog"):
        return _entry(data, pid, cur["source_catalog"])
    source = _norm(cur["source"])
    if source.lower().startswith("dayshirube/packs/"):
        item = _entry(data, pid, OFFICIAL)
        if not _matches_origin(cur, item):
            raise ValueError("署名済みの公式一覧に対応する版がありません")
        return item
    matches = [item for item in data["packs"] if item["id"] == pid and _matches_origin(cur, item)]
    if len(matches) == 1:
        return matches[0]
    return {"id": pid, "source": cur["source"], "catalog_url": "", "ref": "", "sha256": ""}


@contextmanager
def _staged_update(ws: Path, pack_id: str):
    cur = packs.packs_by_id(ws).get(pack_id)
    if not cur or cur["official"] or not cur.get("source"):
        raise ValueError(f"更新元のあるワークスペースのパック {pack_id} が見つかりません")
    data = listing(ws)
    item = _update_entry(data, cur)
    with tempfile.TemporaryDirectory(prefix=".catalog-", dir=packs.local_root(ws)) as tmp:
        folders = []
        _stage(ws, Path(tmp), data, item, folders, update=True)
        new = packs.list_packs_in(folders[-1], ws)
        if (cur.get("customization", {}).get("root") != new.get("customization", {}).get("root")
                and (cur.get("customization") or new.get("customization"))):
            raise ValueError("値の派生の元の公式パックが変わっています。別の ID で追加してください")
        if cur.get("source_catalog") and cur["kind"] == "skin":
            import theme
            for dependent in pack_fork.value_dependents(ws, pack_id):
                raw = pack_fork.theme_raw(Path(dependent["dir"]), ws=ws, staged=Path(tmp))
                _, errors, _ = theme.check(raw)
                if errors:
                    raise ValueError(f"着せ替え {dependent['id']} が更新後に使えなくなります: {errors[0]}")
        change = _changes(cur, new, folders, item)
        change["base"] = pristine(Path(cur["dir"]))   # dropped before the change leaves this module
        change["edited"] = (None if change["base"] is None
                            else _content(pack_code_fork._files(Path(cur["dir"]))) != _content(change["base"]))
        yield cur, change, folders


def _merge(ws: Path, cur: dict, folders: list[Path], base: dict, source: str = "", choices: dict | None = None) -> tuple[dict, dict]:
    """The user's edits carried onto the new version. Nothing is written outside the staging folder."""
    own, upstream = pack_code_fork._files(Path(cur["dir"])), pack_code_fork._files(folders[-1])
    before, new = pack_code_fork._settings(base), pack_code_fork._settings(upstream)

    def mark(fields):
        for key in ("id", "version", "based_on", *SOURCE_FIELDS):
            fields.pop(key, None)
            if key in new:
                fields[key] = new[key]
        if fields.get("name") == before.get("name"):
            fields["name"] = new.get("name", fields.get("name"))
    merged, review = pack_code_fork.preview_merge(base, own, upstream, choices, source, mark)
    review.update(available=_content(base) != _content(upstream), applied=False)
    if review["available"] and not review["conflicts"] and not review["error"]:
        with tempfile.TemporaryDirectory(dir=folders[-1].parent) as tmp:
            stage = Path(tmp) / cur["id"]
            pack_code_fork._populate(stage, merged)
            review["error"] = packs.list_packs_in(stage, ws).get("error") or ""
    return merged, review


def check_update(ws: Path, pack_id: str) -> dict:
    """取り直した候補と比べる。ファイルは置き換えない。"""
    with packs.state_lock(ws), _staged_update(ws, pack_id) as (cur, change, folders):
        if change["edited"]:
            change["merge"] = _merge(ws, cur, folders, change["base"])[1]
            change["same"] = not change["merge"]["available"]
        change.pop("base")
        return change


def merge_update(ws: Path, pack_id: str, *, apply: bool = False, expected: str = "", source: str = "",
                 choices: dict | None = None) -> dict:
    """Update a pack the user has edited: review first, then replace it with the merged files."""
    with packs.state_lock(ws), _staged_update(ws, pack_id) as (cur, change, folders):
        base = change["base"]
        if base is None:
            raise ValueError("受け取ったときの内容を確かめられないため、変更を引き継げません")
        merged, review = _merge(ws, cur, folders, base, source, choices)
        if expected and review["token"] != expected:
            raise ValueError("確認後に内容が変わりました。もう一度差分を確認してください")
        if not apply or not review["available"] or review["conflicts"] or review["error"]:
            return review
        original = pack_code_fork._files(folders[-1])
        own = pack_code_fork._files(Path(cur["dir"]))
        shutil.rmtree(folders[-1])
        pack_code_fork._populate(folders[-1], merged)
        pack_code_fork._populate(folders[-1] / ".base", original)
        pack_code_fork.keep_previous(folders[-1], own, base)
        review["disable"] = review["disable"] or change["needs_confirm"]
        _replace(ws, cur, folders, review["disable"])
        review["applied"] = True
    packs._redeploy(ws)
    return review


def _replace(ws: Path, cur: dict, folders: list[Path], disable: bool) -> bool:
    """Swap the staged folders in. A pack whose permissions or AI instructions change is turned off first."""
    pack_id = cur["id"]
    state = packs._state(ws)
    disabled = bool(cur["enabled"] and disable)
    if disabled:
        linked = {k: [f for f in v if f != pack_id] for k, v in (state.get("linked") or {}).items() if k != pack_id}
        packs._save_state(ws, {**state, "enabled": sorted(set(state.get("enabled") or []) - {pack_id}),
                               "linked": {k: v for k, v in linked.items() if v}})
    try:
        _install_staged(ws, folders, replacing=True)
    except OSError:
        if disabled:
            packs._save_state(ws, state)
        raise
    return disabled


def apply_update(ws: Path, pack_id: str, *, expected: str = "") -> dict:
    """点検した版を取り込む。権限などが変わる場合は先に停止する。"""
    with packs.state_lock(ws), _staged_update(ws, pack_id) as (cur, change, folders):
        base = change.pop("base")
        if change["edited"]:
            raise ValueError("このパックは手元で直してあります。変更を引き継ぐ更新を確認してください")
        if change["error"]:
            raise ValueError(f"新しい版が壊れています: {change['error']}")
        if expected and change["token"] != expected:
            raise ValueError("確認した後に内容が変わりました。差分を開き直してください")
        if change["same"]:
            return {**change, "updated": False, "disabled": False}
        if base is None:   # cannot tell whether it was edited, so keep the version being replaced
            pack_code_fork.keep_previous(folders[-1], pack_code_fork._files(Path(cur["dir"])), None)
        disabled = _replace(ws, cur, folders, change["needs_confirm"])
    packs._redeploy(ws)
    return {**change, "updated": not change["same"], "disabled": disabled}


def updates(ws: Path) -> list[dict]:
    """置き場の一覧で、新しい版があるパック"""
    return [x for x in listing(ws)["packs"] if x["update"]]


def text_change(ch: dict) -> str:
    lines = [f"{ch['id']}: {ch['from'] or '?'} → {ch['to'] or '?'}" + ("（変わりなし）" if ch["same"] else "")]
    for k, label in (("added", "足されるファイル"), ("removed", "消えるファイル"), ("changed", "変わるファイル")):
        if ch[k]:
            lines.append(f"  {label}: " + "・".join(ch[k][:12]) + (" ほか" if len(ch[k]) > 12 else ""))
    if ch["more_permissions"]:
        lines.append("  増える権限: " + "・".join(packs.PERMISSIONS.get(x, x) for x in ch["more_permissions"]))
    if ch["more_features"]:
        lines.append("  一緒に増えるパック: " + "・".join(ch["more_features"]))
    if ch["more_network"]:
        lines.append("  増える通信の宛先: " + "・".join(ch["more_network"]))
    if ch["ai_text_changed"]:
        lines.append("  AI への指示（スキル・ルール）が変わる")
    if ch["dependencies"]:
        lines.append("  一緒に追加する元のパック: " + "・".join(ch["dependencies"]))
    if ch["needs_confirm"]:
        lines.append("  ※ 更新すると外れます。中身を確かめてから入れ直してください")
    return "\n".join(lines)


def cli(args: list[str], ws: Path) -> int:
    """tasks.py pack catalog [add|remove <URL か catalog.json>] | pack updates | pack update <id> [--yes]"""
    sub = args[0]
    if sub == "catalog":
        if len(args) > 2 and args[1] in ("add", "remove"):
            cur = catalogs(ws)
            u = args[2] if args[2].startswith("https://") else str(Path(args[2]).expanduser().resolve())
            set_catalogs(ws, cur + [u] if args[1] == "add" else [x for x in cur if x != u])
        if not catalogs(ws):
            print("置き場がありません（tasks.py pack catalog add <https://…/catalog.json か手元の catalog.json>）")
            return 0
        d = listing(ws)
        for c in d["catalogs"]:
            print(f"■ {c['name']}（{c['url']}）" + (f"\n  ※ {c['error']}" if c["error"] else ""))
        for x in d["packs"]:
            mark = "更新あり" if x["update"] else ("入れ済み" if x["installed"] else "")
            print(f"- {x['id']:<16} {x['name']} {x['version']}  {x['description']}" + (f"  [{mark}]" if mark else ""))
        print("\n写すときは tasks.py pack add <id>（入れるのは確認のあと）")
        return 0
    if sub == "updates":
        us = updates(ws)
        print("\n".join(f"- {x['id']}: {x['installed_version'] or '?'} → {x['version']}" for x in us) or "新しい版はありません")
        return 0
    if sub == "update" and len(args) > 1:
        pid = args[1]
        ch = check_update(ws, pid)
        if ch["edited"] and not ch["same"]:
            if "--yes" in args:
                ch["merge"] = merge_update(ws, pid, apply=True, expected=ch["merge"]["token"])
            print("手元で直した内容を引き継いで更新します")
            print("\n".join(pack_code_fork.describe(ch["merge"])))
            if ch["merge"]["conflicts"]:
                print(f"どちらを使うかは、画面の「パック」→「マイパック」の「更新を確認」で選べます。"
                      f"自分の版を別のパックに残すなら tasks.py pack fork {pid} <新しいid>")
                return 1
            if "--yes" not in args and not ch["merge"]["error"]:
                print(f"\n取り込むときは tasks.py pack update {pid} --yes")
            return 1 if ch["merge"]["error"] else 0
        if "--yes" not in args:
            print(text_change(ch))
            if not ch["same"]:
                print(f"\n置き換えるときは tasks.py pack update {pid} --yes")
            return 0
        r = apply_update(ws, pid)
        print(text_change(r) + ("\n更新しました" if r["updated"] else "") + ("。外したので、確かめてから tasks.py pack on <id> --yes で入れ直してください" if r["disabled"] else ""))
        return 0
    print(cli.__doc__)
    return 1
