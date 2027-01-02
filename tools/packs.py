"""パック（職種や仕事ごとの機能のまとまり）を入れる・外す。

本体の packs/<id>/（公式。最初から入っている）と、ワークスペースの packs/<id>/（自分や他の人のもの。最初は外れていて、
権限と動くものを本人が確かめてから入れる）を読む。パックは画面・サーバーの処理・スキル・AI へのルール・ハーネス・データの雛形を持てる。
data/packs.yaml の installed_official は本人が直接入れた標準パック・機能、enabled は入れたワークスペースのパック、
paused は持ったまま止めている標準パック・機能（マイパックに残る。パックに含まれる機能も個別に止められる）。標準パックが含む機能は同じ ID で有効になる。
旧形式の disabled は外した標準パックとして読む。アンインストールした自作のパックは packs/_uninstalled/ に移す。
詳しくは docs/packs.md。
"""
from __future__ import annotations

from contextlib import contextmanager
from functools import lru_cache
import os
import re
import tempfile
import uuid
from pathlib import Path

import json
import developer_profile
from contained_paths import check_tree, child, linked
import git_runtime
import pack_fetch
import pack_lineage
import routines
import yaml

APP = Path(__file__).resolve().parent.parent
ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,40}$")
NAME_RE = re.compile(r"^[a-z0-9_-]{1,40}$")
ICON_PATH_RE = re.compile(r"[Mm](?=[\d .+\-])(?=.*[AaCcHhLlQqSsTtVv])[0-9AaCcEeHhLlMmQqSsTtVvZz.,+\- ]{1,511}", re.ASCII)
CORE_ROUTES = {"chat", "today", "claude", "toolbox", "toolbox-rules", "settings", "start", "packs"}   # 本体の画面（パックにできない）

# README を持たない公式カタログ版の説明。別の同名パック・異なる内容の更新版には使わない。
CATALOG_GUIDE_HASHES = {
    "focus-timer": "53f7800bc24c7e405d64941dcef928e81b80fd50dc5ce65112723f2549e7833a",
    "hello": "626ef2087a13cca21d23571d65c1589bfc5ebcaa4ac9796836d680a891f7ec24",
}


# ストアの並べ方（pack.yaml の category）。work: 仕事・life: 暮らし・learn: 学び
PACK_CATEGORIES = ("work", "life", "learn")


def _names(v) -> list[str]:
    return [str(x) for x in (v or []) if isinstance(x, str) and NAME_RE.match(x)]


def icon_path(value) -> str:
    """24×24 の SVG のパスデータだけを受け付ける。設定の無い旧版は共通アイコンで表示する。"""
    if not isinstance(value, str):
        return ""
    path = " ".join(value.split())
    return path if ICON_PATH_RE.fullmatch(path) else ""


def _state_file(ws: Path) -> Path:
    return ws / "data" / "packs.yaml"


@contextmanager
def state_lock(ws: Path):
    """画面と CLI のどちらからも、パック状態の読み取りから書き戻しまでを直列化する。"""
    lock = ws / ".bridge" / "packs.lock"
    lock.parent.mkdir(parents=True, exist_ok=True)
    with lock.open("a+b") as guard:
        if os.name == "nt":
            import msvcrt
            if not guard.tell():
                guard.write(b"0")
                guard.flush()
            guard.seek(0)
            msvcrt.locking(guard.fileno(), msvcrt.LK_LOCK, 1)
        else:
            import fcntl
            fcntl.flock(guard, fcntl.LOCK_EX)
        if _state(ws).get("_invalid"):
            raise ValueError("パックの利用設定を読み込めません。data/packs.yaml を復元してください")
        yield


PERMISSIONS = {   # pack.yaml の permissions に書く権限（画面の確認に出す。枠の中の画面は、窓口がこれを見て通す・断る）
    "tasks": "タスクと大枠を読む",
    "records": "記録をグループ・件名ごとに保存する",
    "github-watch": "このPCで承認したリポジトリのDependabotと、追加したCodeQLのアラートを定期取得する",
    "osv-watch": "セキュリティ確認に登録した公開部品を、画面を閉じていてもOSVに定期照会する",
    "github-token": "秘密の保管庫に入れた GitHub のトークンで、公開リポジトリの検索・版・話題を読む（トークンはパックに渡さない）",
    "network": "インターネットに接続する（pack.yaml の network に書いた宛先だけ）",
}
# 本体の外のパックに無いもの: サーバーで動くコード（server.py は読み込まない）・秘密の保管庫・ファイルの読み書き。
# ほしいときは、公式のパックにするか、スキル（AI の手順。AI の操作は承認カードとハーネスで守る）で代わりにする。
FRAME_EXT = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
             ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
             ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".woff2": "font/woff2",
             ".webm": "video/webm", ".mp4": "video/mp4"}   # 動画はパックのフォルダの中のものだけ（<video>。外の動画は埋め込めない）
FRAME_SHARED_ASSETS = {"/pack-sdk.js", "/pack-ui.js", "/pack-ui.css", "/pack-blocks.css", "/pack-blocks.js",
                       "/ui-parts.css", "/loading.css", "/js/core/loading.js", "/js/core/select-menu.js", "/js/core/field-menu.js", "/js/core/date-menu.js", "/js/core/time-menu.js", "/js/core/tooltip.js", "/js/core/guide-runner.js", "/js/core/act-show.js", "/js/core/screen-act.js", "/js/core/key-hints.js", "/js/core/key-move.js", "/vendor/mermaid.min.js"}
_SHARED_ASSET_PATTERN = b"|".join(re.escape(path.encode("ascii")) for path in sorted(FRAME_SHARED_ASSETS))
FRAME_SHARED_REF = re.compile(rb"""(\b(?:src|href)\s*=\s*)(["'])(""" + _SHARED_ASSET_PATTERN + rb""")\2""")
# DSUI.loading draws with loading.js; select-menu.js, field-menu.js (with date-menu.js and time-menu.js)
# and tooltip.js give native <select>, date and time fields and title the app's menu, calendar, clock and tooltip.
# guide-runner.js lights up the place a chat guide points at (app/js/features/chat-guide.js); screen-act.js lets the chat AI
# read and operate the pack (app/js/features/chat-screen-act.js); key-hints.js puts letters on its controls and hands unused keys to the app;
# key-move.js moves the frame with the arrow keys.
# Pages only name pack-ui.js, so these go in just before that.
FRAME_UI_SCRIPT = re.compile(rb"""<script\b[^>]*\bsrc\s*=\s*["']/pack-ui\.js["'][^>]*>""", re.I)
# A pack's network entry: an https origin, or an origin and a path that ends with "/" (the CSP then allows only what
# is under that path, e.g. one repository's files on a shared host). Only plain path characters: the entry goes into
# the Content-Security-Policy header as it is.
URL_RE = re.compile(r"^https://[a-z0-9.-]+(:\d+)?(/(?:(?!\.\.?/)[A-Za-z0-9._~-]+/)+)?$")
# Packs that shipped always-on before workspaces recorded their own choice (record_legacy_choice). Do not add to this list:
# a pack bundled later must stay off until the user picks it.
LEGACY_DEFAULTS = frozenset({"ai-sessions", "basics", "calendar", "documents", "engineer", "learning", "pc", "pm",
                             "reading-log"})


def _state(ws: Path) -> dict:
    f = _state_file(ws)
    try:
        d = yaml.safe_load(f.read_text(encoding="utf-8"))
        legacy = not (ws / ".bridge/packs-initialized").exists()
        known = {"installed_official", "disabled", "enabled", "catalogs", "forks", "revoked", "linked", "welcome"}
        if (isinstance(d, dict) and (not d and legacy or known.intersection(d))
                and (legacy or "installed_official" in d or "disabled" in d) and all(
                isinstance(d[k], list) and all(isinstance(v, str) and ID_RE.fullmatch(v) for v in d[k])
                for k in ("installed_official", "enabled", "paused", "disabled") if k in d)):
            return d
    except FileNotFoundError:
        if not (ws / ".bridge/packs-initialized").exists():
            return {}  # Pre-selection workspaces used the legacy defaults.
    except (OSError, UnicodeError, yaml.YAMLError):
        pass
    return {"installed_official": [], "enabled": [], "_invalid": True}


def active(ws: Path, pack_id: str) -> bool:
    """Check a built-in feature at dispatch time, including parent membership."""
    try:
        off, replacements = hook_selection(ws)
        return pack_id in replacements or (pack_id not in off and (APP / "packs" / pack_id / "pack.yaml").is_file())
    except (OSError, ValueError, TypeError, AttributeError):
        return False


@lru_cache(maxsize=128)
def _builtin_manifest(path: Path, modified: int, size: int) -> dict:
    """同じ版の標準マニフェストはフックや画面の確認ごとに解析し直さない。"""
    return yaml.safe_load(path.read_text(encoding="utf-8"))


def _manifest(path: Path, official: bool) -> dict:
    if official:
        stat = path.stat()
        return _builtin_manifest(path, stat.st_mtime_ns, stat.st_size)
    return yaml.safe_load(path.read_text(encoding="utf-8"))


def _local_manifest(ws: Path, pid: str) -> dict:
    try:
        if not ID_RE.fullmatch(pid):
            return {}
        m = _manifest(child(local_root(ws), f"{pid}/pack.yaml"), False)
    except (OSError, ValueError, yaml.YAMLError):
        return {}
    return m if isinstance(m, dict) else {}


def _catalog_of(m: dict) -> str | None:
    """Where a workspace pack came from: its catalog, "" when made here, None when added outside a catalog."""
    return str(m.get("source_catalog")) if m.get("source_catalog") else None if m.get("source") else ""


def linkable_features(ws: Path, pack_id: str) -> list[str]:
    """Features a workspace pack can bring along: plain packs named in its features that come from the same catalog,
    so another author's pack with the same id is never picked up."""
    parent = _local_manifest(ws, pack_id)
    origin = _catalog_of(parent)
    if origin is None or parent.get("kind") not in (None, "pack") or parent.get("based_on"):
        return []
    out = []
    for fid in dict.fromkeys(_names(parent.get("features"))):
        m = _local_manifest(ws, fid) if ID_RE.match(fid) and fid != pack_id and not (APP / "packs" / fid).is_dir() else {}
        if m and m.get("kind") in (None, "pack", "feature") and not m.get("features") and not m.get("based_on") \
                and _catalog_of(m) == origin:
            out.append(fid)
    return out


def _legacy_builtins(ws: Path, state: dict) -> set[str]:
    """Keep these existing workspace packs until their owners switch versions."""
    return {pack for pack in ("trend-watch", "cloud-costs", "bookkeeping")
            if pack not in (state.get("installed_official") or [])
            and (local_root(ws) / pack / "pack.yaml").is_file()}


def _selections(ws: Path, d: dict) -> tuple[set[str], dict[str, list[str]], set[str]]:
    """直接追加した標準パック・機能、機能を含む利用中のパック、外れている ID を返す。"""
    manifests = {}
    for path in sorted((APP / "packs").glob("*/pack.yaml")):
        try:
            manifest = _manifest(path, True)
        except (OSError, ValueError, yaml.YAMLError):
            manifest = {}
        manifests[path.parent.name] = manifest if isinstance(manifest, dict) else {}
    for pack in _legacy_builtins(ws, d):
        manifests.pop(pack, None)
    features = {pid for pid, m in manifests.items() if m.get("kind") == "feature"}
    if "installed_official" in d:
        direct = set(d.get("installed_official") or [])
    else:
        off = set(d.get("disabled") or [])
        if "basics" in off:  # 分割前のカレンダーの状態を引き継ぐ
            off.add("calendar")
        # 旧形式では標準パックは既定でオン。そこから切り出した機能は親からだけ引き継ぐ。
        # Do not activate packs that keep books implicitly on legacy workspaces.
        direct = manifests.keys() - off - features - {"bookkeeping"}
    active = direct - set(d.get("paused") or [])   # 止めている標準パックは持ったまま動かさない
    included_by = {}
    for parent, manifest in manifests.items():
        if parent in active and parent not in features:
            for feature in dict.fromkeys(_names(manifest.get("features"))):
                if feature in features:
                    included_by.setdefault(feature, []).append(parent)
    off = manifests.keys() - active - included_by.keys()
    off |= included_by.keys() & set(d.get("paused") or [])   # パックに含まれていても、個別に止めた機能は動かさない
    on_local = {str(x) for x in (d.get("enabled") or []) if ID_RE.match(str(x))}
    local = local_root(ws)
    if local.is_dir():
        # A workspace feature runs when chosen itself, or through an enabled parent whose features the user approved.
        approved = d.get("linked") if isinstance(d.get("linked"), dict) else {}
        for parent in sorted(on_local - manifests.keys()):
            allowed = set(_names(approved.get(parent)))
            for feature in linkable_features(ws, parent) if allowed else []:
                if feature in allowed:
                    included_by.setdefault(feature, []).append(parent)
        off |= {p.name for p in local.iterdir() if p.is_dir() and p.name not in on_local and p.name not in manifests
                and p.name not in included_by}
    return direct, included_by, off


def disabled(ws: Path) -> set[str]:
    return _selections(ws, _state(ws))[2]


def local_root(ws: Path) -> Path:
    """自分や他の人のパックの置き場（ワークスペースの packs/。本体を更新しても消えない）"""
    return child(ws, "packs")


def pack_path(root: Path, pack_id: str) -> Path:
    """Only one valid, non-redirected directory below the selected pack root."""
    if not isinstance(pack_id, str) or not ID_RE.fullmatch(pack_id):
        raise ValueError("パックの id が不正です")
    return child(root, os.path.basename(pack_id))


def _public_file(base: Path, rel: str) -> Path:
    try:
        if linked(base) or not rel or any(x.startswith(".") for x in Path(rel).parts):
            raise ValueError
        file = child(base, rel)
        if file == base or not file.is_file():
            raise ValueError
        return file
    except ValueError as exc:
        raise PermissionError("パックのフォルダの外・隠しファイルは読めません") from exc


def _record(d: Path, official: bool, enabled: bool, official_ids: set, *,
            ws: Path | None = None, state: dict | None = None, code_parent: str = "", check_updates: bool = True) -> dict:
    """1つのパックのフォルダを読む（壊れていても error に理由を入れて返す）"""
    rec = {"id": d.name, "name": d.name, "description": "", "version": "", "routes": [], "skills": [], "kind": "pack", "features": [],
           "enabled": enabled, "official": official, "permissions": [], "error": None}
    try:
        if not ID_RE.fullmatch(d.name):
            raise ValueError("フォルダ名は英小文字・数字・ハイフンにしてください")
        if not official and d.name in official_ids:
            raise ValueError(f"本体のパックと同じ id です（{d.name}）。フォルダ名と pack.yaml の id を変えてください")
        if linked(d):
            raise ValueError("パックのフォルダにシンボリックリンクは使えません")
        if not official:
            for name in ("pack.yaml", "rules.md", "harness.yaml", "skills", "theme.yaml", "overrides.yaml", "data", "server.py", ".prev/pack.yaml"):
                child(d, name)
        m = _manifest(child(d, "pack.yaml"), official)
        if not isinstance(m, dict):
            raise ValueError("pack.yaml の中身が空です")
        import pack_fork
        based = pack_fork.based_on(m)
        if based and based["mode"] == "code":
            import pack_code_fork
            if official or not (code_parent == based["id"] or
                               (ws is not None and pack_code_fork.trusted(ws, d, based["id"], state or {}))):
                raise ValueError("コード派生は作成した PC で使ってください（配布できるのは values の着せ替えです）")
            code_parent = based["id"]
            rec["code_fork"] = True
            if m.get("kind") in ("skin", "feature", "customization"):
                raise ValueError("コード派生は通常のパックとして指定してください")
            for key in ("permissions", "optional_permissions", "network", "skills"):
                if key in m and (not isinstance(m[key], list) or any(not isinstance(x, str) for x in m[key])):
                    raise ValueError(f"{key} は文字列の一覧で指定してください")
        privileged = official or bool(code_parent)
        if not privileged and (m.get("scripts") or m.get("styles")):
            raise ValueError("本体の外のパックは scripts・styles を使えません。画面は screens（枠の中で動く HTML）に書いてください")
        if official:
            rec["kind"] = m["kind"] if m.get("kind") in ("feature", "skin") else "pack"   # skin: 着せ替え（設定の「見た目」で選んだときだけ読む）
            rec["features"] = list(dict.fromkeys(_names(m.get("features"))))
        elif m.get("kind") == "skin":   # ほかの人の着せ替えは theme.yaml（値だけ）で書く。CSS は本体が作る
            rec["kind"] = "skin"
        elif m.get("kind") == "customization":
            rec["kind"] = "customization"
        elif code_parent:
            rec["features"] = list(dict.fromkeys(_names(m.get("features"))))
        elif m.get("kind") == "feature":
            rec["kind"] = "feature"
        else:
            rec["features"] = list(dict.fromkeys(_names(m.get("features"))))
        if m.get("id") and m["id"] != d.name:
            raise ValueError(f"pack.yaml の id（{m['id']}）とフォルダ名（{d.name}）が違います")
        routes = _names(m.get("routes"))
        bad = CORE_ROUTES.intersection(routes)
        if bad:
            raise ValueError(f"本体の画面はパックにできません: {', '.join(sorted(bad))}")
        if not official and (d / "skills").is_dir():
            check_tree(d / "skills")
        own = sorted(s.parent.name for s in (d / "skills").glob("*/SKILL.md"))
        permissions = list(dict.fromkeys(_names(m.get("permissions")) + _names(m.get("optional_permissions"))))
        rec.update({"name": str(m.get("name") or d.name), "description": str(m.get("description") or ""),
                    "author": str(m.get("author") or ("DayShirube" if official else "")),
                    "author_icon": developer_profile.avatar(m.get("author_icon")),
                    "author_id": developer_profile.dev_id(m.get("author_id") or (developer_profile.OFFICIAL_ID if official else "")),
                    "version": str(m.get("version") or ""), "routes": routes,
                    "category": str(m.get("category")) if m.get("category") in PACK_CATEGORIES else "", "icon": icon_path(m.get("icon")),
                    "skills": sorted(set(_names(m.get("skills"))) | set(own)), "own_skills": own,
                    "skills_scope": "user" if official and m.get("skills_scope") == "user" else "",
                    "scripts": _files(d, m.get("scripts")), "styles": _files(d, m.get("styles")),
                    "server": privileged and (d / "server.py").is_file(), "rules": (d / "rules.md").is_file(),
                    "ignored_server": (not privileged) and (d / "server.py").is_file(),
                    "screens": [] if code_parent else _screens(d, m.get("screens")),
                    "cards": [] if privileged else _cards(d, m.get("cards")),
                    "network": [] if official else [str(x) for x in (m.get("network") or []) if URL_RE.match(str(x))],
                    "ai_text": "" if official else _ai_text(d),
                    "readme": _readme(d), "talk": _talk(d, m.get("talk")), "routines": routines.declared(m.get("routines")),
                    "history": pack_lineage.history(d), "sharing": pack_lineage.sharing(m, official or pack_lineage.official_catalog(m)),
                    "swatch": [str(x) for x in (m.get("swatch") or []) if re.fullmatch(r"#[0-9a-fA-F]{6}", str(x))][:4],
                    "harness": (d / "harness.yaml").is_file(), "dir": str(d),
                    "permissions": [x for x in permissions if x in PERMISSIONS],
                    "source": str(m.get("source") or ""), "source_catalog": str(m.get("source_catalog") or "")})
        value_profile = rec["kind"] == "customization"
        if value_profile:
            import pack_customize
            rec["customization"] = pack_customize.profile(d, m, ws)
        elif official and "customize" in m:
            import pack_customize
            rec["customize"] = pack_customize.schema(m)
        if not official and not code_parent:
            rec["can_undo"] = (d / ".prev" / "pack.yaml").is_file()
        if based:
            if based["mode"] == "remix" and rec["kind"] != "pack":
                raise ValueError("based_on の remix は、画面を持つ通常のパックで使えます")
            if based["mode"] == "values" and (official or rec["kind"] not in ("skin", "customization")):
                raise ValueError("based_on の values は着せ替えと値の派生で使えます")
            rec["based_on"] = pack_fork.parent_info(d, ws=ws, check_updates=check_updates, feature_values=value_profile)
        if code_parent:
            rec["can_undo"] = (d / ".prev" / "pack.yaml").is_file()
            if rec["server"]:
                server = d / "server.py"
                if server.is_symlink():
                    raise ValueError("server.py は実ファイルで指定してください")
                compile(server.read_bytes(), str(server), "exec")
        # Code forks do not inherit sandboxed screens or the source pack's private editions.
        rec["forkable"] = (official and rec["kind"] == "pack" and not rec["screens"]
                           and bool(rec["scripts"] or rec["styles"] or rec["server"]))
        # A remix stays in the frame, so only packs that live there entirely can be one (tools/pack_remix.py).
        import pack_remix
        rec["remixable"] = (rec["kind"] in ("pack", "feature") and bool(rec["screens"]) and not code_parent and not rec["features"]
                            and not (rec["routes"] or rec["scripts"] or rec["styles"] or rec["server"])
                            and d.name not in pack_remix.BLOCKED)
        if rec["kind"] == "skin":
            _skin_record(d, rec, ws=ws)
        if not rec["readme"] and not official and rec["source"] == f"dayshirube/packs/packs/{d.name}":
            rec["readme"] = catalog_readme(d.name, m.get("source_sha256"))
        unknown = [x for x in _names(m.get("permissions")) if x not in PERMISSIONS]
        if unknown:
            raise ValueError(f"不明な権限: {', '.join(unknown)}（{', '.join(PERMISSIONS)}）")
    except Exception as ex:
        rec["error"] = str(ex)
        rec["enabled"] = rec["enabled"] and official   # 壊れた他人のパックは動かさない
    rec["runs"] = _runs(rec)
    return rec


def list_packs_in(d: Path, ws: Path) -> dict:
    """本体の外のパックとして、任意のフォルダ（更新の取り直しなど）を読む"""
    ids = {x.name for x in (APP / "packs").iterdir() if x.is_dir()} if (APP / "packs").is_dir() else set()
    return _record(d, False, False, ids, ws=ws)


def list_packs(ws: Path, *, with_welcome: bool = False, check_updates: bool = True) -> list[dict]:
    """本体の packs/*/pack.yaml と、ワークスペースの packs/*/pack.yaml を読む。壊れていても一覧には出す（error に理由）。"""
    state = _state(ws)
    direct, included_by, off = _selections(ws, state)
    out = []
    roots = [(APP / "packs", True), (local_root(ws), False)]
    official_ids = {p.name for p in roots[0][0].iterdir() if p.is_dir()} if roots[0][0].is_dir() else set()
    official_ids.difference_update(_legacy_builtins(ws, state))
    import pack_switch
    legacy_offers = pack_switch.offers(ws)
    dirs = [(d, official) for root, official in roots if root.is_dir()
            for d in sorted(p for p in root.iterdir() if p.is_dir() and not p.name.startswith((".", "_")))]
    for d, official in dirs:
        if official and d.name not in official_ids:
            continue
        item = _record(d, official, d.name not in off, official_ids,
                       ws=ws, state=state, check_updates=check_updates)
        item["direct"] = d.name in direct if official else item["enabled"] and d.name in (state.get("enabled") or [])
        item["owned"] = d.name in direct if official else True   # マイパックに出す（持っている）
        item["included_by"] = included_by.get(d.name, [])
        if not official and d.name in legacy_offers:   # a standard pack can replace this personal copy (pack_switch.py)
            item["standard_version"] = legacy_offers[d.name]
        revoked = (state.get("revoked") or {}).get(d.name) if not official else None
        if isinstance(revoked, dict):   # withdrawn from its catalog (tools/pack_revoke.py)
            item["revoked"] = revoked
        out.append(item)
    by_id = {item["id"]: item for item in out if not item["official"]}
    for item in by_id.values():   # what enabling this pack also turns on, for the confirmation dialog
        linked = [by_id[f] for f in linkable_features(ws, item["id"]) if f in by_id] if item["features"] else []
        if linked:
            item["linked_features"] = [{k: f.get(k) for k in ("id", "name", "permissions", "network", "runs", "ai_text")}
                                       for f in linked]
    replacements = _code_replacements(out)
    for item in out:
        if item["official"] and item["id"] in replacements:
            item["enabled"] = False
            item["replaced_by"] = replacements[item["id"]]["id"]
        elif item.get("code_fork") and item["enabled"]:
            item["enabled"] = replacements.get(item["based_on"]["id"]) is item
        elif replacements and item["official"] and item["kind"] == "feature":
            original = [pid for pid in item["included_by"] if pid not in replacements]
            forked = [fork["id"] for fork in replacements.values() if item["id"] in fork["features"]]
            item["included_by"] = original + forked
            item["enabled"] = (bool(item["included_by"]) or item["direct"]) and item["id"] not in (state.get("paused") or [])
    originals = {item["id"]: item for item in out if item["official"]}
    for item in out:
        profile = item.get("customization")
        if not (profile and item["enabled"] and not item["error"]):
            continue
        parent = originals.get(profile["root"], {})
        item["enabled"] = bool(parent.get("enabled") and not parent.get("error") and not parent.get("customized_by"))
        if item["enabled"]:
            parent["custom_values"] = profile["values"]
            parent["customized_by"] = item["id"]
    if with_welcome:
        import pack_welcome
        pack_welcome.attach(ws, out, state.get("welcome", {}))
    return out


def _code_replacements(items: list[dict]) -> dict:
    return {item["based_on"]["id"]: item for item in items if item.get("code_fork") and item["enabled"] and not item["error"]}


def hook_selection(ws: Path) -> tuple[set[str], dict]:
    state = _state(ws)
    forks = state.get("forks")
    if not isinstance(forks, dict) or not set(state.get("enabled") or []).intersection(forks):
        off, replacements = _selections(ws, state)[2], {}
    else:
        items = list_packs(ws, check_updates=False)
        off = {p["id"] for p in items if p["official"] and not p["enabled"]}
        replacements = _code_replacements(items)
    off.update(_legacy_builtins(ws, state))
    return off, replacements


def packs_by_id(ws: Path) -> dict:
    """同名の不正なワークスペース側の控えがあっても、操作は本体の ID に結び付ける。"""
    by_id = {}
    for pack in list_packs(ws):
        if pack["official"] or pack["id"] not in by_id:
            by_id[pack["id"]] = pack
    return by_id


def _runs(p: dict) -> list[str]:
    """そのパックが PC で動かすもの（確認の画面に出す）。権限の申告とは別に、ファイルから分かること"""
    out = []
    if p.get("server"):
        out.append("サーバーで動くコード（server.py。この PC の権限で動く）")
    if p.get("ignored_server"):
        out.append("server.py は読み込まない（本体の外のパックはサーバーで動くコードを使えない）")
    if p.get("scripts"):
        out.append("画面で動くコード（" + "・".join(p["scripts"]) + "）")
    if p.get("screens"):
        out.append("枠の中の画面（" + "・".join(s["file"] for s in p["screens"]) + "。本体の画面・API には触れない）")
    if p.get("cards"):
        out.append("今日の画面の欄（" + "・".join(c["file"] for c in p["cards"]) + "。枠の中で動く）")
    if p.get("network"):
        out.append("通信する宛先（" + "・".join(p["network"]) + "）")
    if p.get("own_skills"):
        out.append("AI のスキル（" + "・".join(p["own_skills"]) + "）")
    if p.get("rules") or p.get("harness"):
        out.append("AI へのルール・約束")
    if p.get("theme"):
        out.append("見た目の色を変える（theme.yaml の色と決まった言葉だけ。CSS は本体が作る）")
    if p.get("customization"):
        out.append("公式パックの表示や初期設定を変更する（データは元と共有）")
    return out


def _files(d: Path, v) -> list[str]:
    """pack.yaml の scripts / styles。パックのフォルダの中のファイルだけ。"""
    out = []
    for x in v or []:
        if not isinstance(x, str) or not x or Path(x).is_absolute() or ".." in Path(x).parts:
            raise ValueError(f"ファイルの指定が不正です: {x}")
        if not child(d, x).is_file():
            raise ValueError(f"{x} がありません")
        out.append(x)
    return out


NAV_GROUPS = {"plan", "work", "record", "info"}   # サイドバーの目的（計画・業務・記録・情報）。無ければ「パック」の見出しの下


def _screens(d: Path, v) -> list[dict]:
    """本体の外のパックの画面（枠の中で動く HTML）。[{route, title, file, after?, group?, key?}]"""
    out = []
    for x in v or []:
        if not isinstance(x, dict):
            raise ValueError("screens は {route, title, file} の並びにしてください")
        route, file = str(x.get("route") or ""), str(x.get("file") or "")
        if not NAME_RE.match(route) or route in CORE_ROUTES:
            raise ValueError(f"screens の route が不正です（{route}）")
        if not file.endswith(".html") or file.startswith("/") or ".." in Path(file).parts or not child(d, file).is_file():
            raise ValueError(f"screens の file が不正か、ありません（{file}）")
        group, key = str(x.get("group") or ""), str(x.get("key") or "")
        out.append({"route": route, "title": str(x.get("title") or route), "file": file,
                    "after": str(x.get("after") or "") if NAME_RE.match(str(x.get("after") or "")) else "",
                    "group": group if group in NAV_GROUPS else "",
                    "key": key if re.fullmatch(r"[a-z]", key) else ""})
    return out


CARD_SLOTS = {"today.top", "today.side", "today.personal", "today.personal.side"}   # 枠のパックが欄を出せる場所（docs/packs.md）


TALK_SHOT_EXT = (".png", ".jpg", ".jpeg", ".webp", ".gif")


def _talk(d: Path, v) -> list[dict]:
    """「話すとこうなる」の例（pack.yaml の talk）。チャットでの一言（say）と、その結果（then）、結果の画面写真（shot・任意）。3つまで"""
    out = []
    for x in v if isinstance(v, list) else []:
        if not isinstance(x, dict):
            continue
        say, then = str(x.get("say") or "").strip()[:80], str(x.get("then") or "").strip()[:140]
        if not say or not then:
            continue
        shot = str(x.get("shot") or "").strip()
        if shot:
            try:
                if not shot.lower().endswith(TALK_SHOT_EXT):
                    shot = ""
                else:
                    _public_file(d, shot)
            except PermissionError:
                shot = ""
        out.append({"say": say, "then": then, "shot": shot})
        if len(out) >= 3:
            break
    return out


def _cards(d: Path, v) -> list[dict]:
    """本体の外のパックが本体の画面に出す小さな欄（枠の中の HTML）。[{slot, file, title?, height?}]"""
    out = []
    for x in v or []:
        if not isinstance(x, dict):
            raise ValueError("cards は {slot, file} の並びにしてください")
        slot, file = str(x.get("slot") or ""), str(x.get("file") or "")
        if slot not in CARD_SLOTS:
            raise ValueError(f"cards の slot は {'・'.join(sorted(CARD_SLOTS))} のどれかにしてください（{slot}）")
        if not file.endswith(".html") or file.startswith("/") or ".." in Path(file).parts or not child(d, file).is_file():
            raise ValueError(f"cards の file が不正か、ありません（{file}）")
        try:
            height = min(480, max(60, int(x.get("height") or 160)))
        except (TypeError, ValueError):
            height = 160
        out.append({"slot": slot, "file": file, "title": str(x.get("title") or d.name)[:60], "height": height})
    return out


def _readme(d: Path, limit: int = 8000) -> str:
    """パックの説明（README.md）。画面の「パック」でカードを押すと資料として開く"""
    f = d / "README.md"
    if linked(d) or linked(f) or not f.is_file():
        return ""
    t = f.read_text(encoding="utf-8").strip()
    return t if len(t) <= limit else t[:limit] + "\n\n…（続きはパックのフォルダの README.md）"


def catalog_readme(pack_id: str, sha256: str | None) -> str:
    if not sha256 or CATALOG_GUIDE_HASHES.get(pack_id) != sha256:
        return ""
    return _readme(APP / "docs" / "pack-catalog" / pack_id)


def catalog_guides() -> dict:
    """本体が同梱する説明。画面で署名済み一覧の id と中身のハッシュを照合する。"""
    return {pid: {"sha256": digest, "readme": catalog_readme(pid, digest)}
            for pid, digest in CATALOG_GUIDE_HASHES.items()}


def _ai_text(d: Path, limit: int = 2400) -> str:
    """AI への指示（rules.md・スキル）の本文。入れる前の確認に出す（他人のパックは AI に何を頼むかを本人が読む）"""
    parts = []
    for f in [d / "rules.md", *sorted((d / "skills").glob("*/SKILL.md"))]:
        if f.is_file():
            parts.append(f"【{f.relative_to(d)}】\n" + f.read_text(encoding="utf-8").strip())
    t = "\n\n".join(parts)
    return t if len(t) <= limit else t[:limit] + "\n…（続きはパックのフォルダで）"


AI_REVIEW_LIMIT = 400_000


def ai_review(ws: Path, pack_id: str) -> dict:
    """Everything a non-official pack gives the AI (rules, harness, all text under skills/), in full, with the lines
    pack_lint marks (docs/pack-safety.md ①). Shown before the pack is enabled."""
    import pack_lint
    p = next((x for x in list_packs(ws) if x["id"] == pack_id and not x["official"]), None)
    if not p or not p.get("dir"):
        raise ValueError("本体の外のパックではありません")
    d = Path(p["dir"])
    parts, size = [], 0
    for f in pack_lint.ai_files(d):
        try:
            body = f.read_text(encoding="utf-8").strip()
        except (OSError, UnicodeDecodeError):
            continue
        size += len(body)
        if size > AI_REVIEW_LIMIT:
            parts.append(f"【{f.relative_to(d).as_posix()}】\n…（長すぎるので、続きはパックのフォルダで読んでください）")
            break
        parts.append(f"【{f.relative_to(d).as_posix()}】\n{body}")
    return {"id": pack_id, "text": "\n\n".join(parts), "findings": pack_lint.ai_findings(d, p.get("network") or [])}


DOC_EXT = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
           ".svg": "image/svg+xml", ".drawio": "application/xml; charset=utf-8", ".html": "text/html; charset=utf-8"}


def doc_file(ws: Path, pack_id: str, rel: str) -> tuple[bytes, str, str]:
    """/pack-doc/<id>/<rel>: パックの説明（README.md）に載せる画像・SVG・draw.io・HTML。入れる前にも読める。
    HTML は枠（CSP の sandbox）の中だけで動き、通信はできない。中身・種類・CSP を返す。"""
    p = next((x for x in list_packs(ws) if x["id"] == pack_id), None)
    if not p or not p.get("dir"):
        raise PermissionError("パックがありません")
    f = _public_file(Path(p["dir"]), rel)
    mime = DOC_EXT.get(f.suffix.lower())
    if not mime:
        raise PermissionError(f"説明に載せられないファイルです（{f.name}）")
    csp = ("default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; "
           "connect-src 'none'; form-action 'none'; base-uri 'none'; sandbox allow-scripts")
    return f.read_bytes(), mime, csp


def frame_file(ws: Path, pack_id: str, rel: str) -> tuple[bytes, str, str]:
    """Serve enabled sandboxed screens, including built-ins with explicit screens."""
    p = next((x for x in enabled_packs(ws) if x["id"] == pack_id and (not x["official"] or x["screens"])), None)
    if not p:
        raise PermissionError("このパックの画面は利用できません")
    base = Path(p["dir"])
    empty_index = False
    if p["official"] and pack_id == "trend-watch" and rel.startswith("editions/"):
        if not re.fullmatch(r"editions/(?:index\.js|[0-9]{4}-[0-9]{2}-[0-9]{2}/(?:edition\.js|[\w-][\w.-]*\.(?:png|jpe?g|gif|webp|webm|mp4)))", rel, re.I):
            raise PermissionError("号のファイルを確認してください")
        try:
            base = child(ws, "data/trend-watch")
            empty_index = rel == "editions/index.js" and not child(base, rel).exists()
        except ValueError as exc:
            raise PermissionError("号の保存先を確認してください") from exc
    f = base / rel if empty_index else _public_file(base, rel)
    if f.name == "server.py":
        raise PermissionError("パックのフォルダの外・隠しファイルは読めません")
    mime = FRAME_EXT.get(f.suffix.lower())
    if not mime:
        raise PermissionError(f"{f.suffix} は配れません")
    connect = " ".join(p["network"]) if "network" in p["permissions"] else "'none'"
    csp = ("default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
           f"media-src 'self'; font-src 'self'; connect-src {connect}; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; sandbox allow-scripts")
    body = b"TREND.index([]);" if empty_index else f.read_bytes()
    if f.suffix.lower() == ".html":
        # Cloud・Relay では画面と共通部品が接続先ごとのパスの下にある。
        prefix = b"../" * (len(Path(rel).parts) + 1)
        body = FRAME_UI_SCRIPT.sub(lambda m: b'<script src="/js/core/loading.js"></script><script src="/js/core/select-menu.js"></script>'
                                 b'<script src="/js/core/field-menu.js"></script><script src="/js/core/date-menu.js"></script><script src="/js/core/time-menu.js"></script>'
                                 b'<script src="/js/core/tooltip.js" defer></script><script src="/js/core/guide-runner.js" defer></script>'
                                 b'<script src="/js/core/act-show.js" defer></script><script src="/js/core/screen-act.js" defer></script>'
                                 b'<script src="/js/core/key-hints.js" defer></script><script src="/js/core/key-move.js" defer></script>' + m[0], body, count=1)
        body = FRAME_SHARED_REF.sub(lambda m: m[1] + m[2] + prefix + m[3][1:] + m[2], body)
        body = frame_guard(body)
    return body, mime, csp


# Runs before any pack script. When the page starts to leave (the pack navigated the frame), it tells the app,
# which stops the frame before the next page can use the broker (app/js/core/pack-frame.js packFrameStop).
FRAME_GUARD = (b'<script>(()=>{const p=parent;addEventListener("beforeunload",()=>p.postMessage({dayshirube:1,left:1},"*"))})()'
               b'</script>')
_DOCTYPE_HEAD = re.compile(rb"^(\xef\xbb\xbf)?\s*<!doctype[^>]*>", re.I)


def frame_guard(body: bytes) -> bytes:
    """Put FRAME_GUARD first in a pack page (after the doctype only when nothing comes before it)."""
    m = _DOCTYPE_HEAD.match(body)
    at = m.end() if m else (3 if body.startswith(b"\xef\xbb\xbf") else 0)
    return body[:at] + FRAME_GUARD + body[at:]


def mobile_screen_pack(ws: Path, pack_id: str) -> bool:
    return any(p["id"] == pack_id and p["screens"] for p in enabled_packs(ws))


STORE_MAX = 256 * 1024


def _store_root(ws: Path, pack_id: str, named: bool = False) -> Path:
    pack = next((p for p in enabled_packs(ws) if p["id"] == pack_id), None)
    if not ID_RE.fullmatch(pack_id) or not pack:
        raise PermissionError("入っていないパックです")
    if named and "records" not in pack["permissions"]:
        raise PermissionError("名前付き記録には records 権限が必要です")
    try:
        return child(ws, "data/pack-store")
    except ValueError as exc:
        raise PermissionError("保存先を確認してください") from exc


def _record_dir(root: Path, pack_id: str, group: str) -> Path:
    from urllib.parse import quote
    if not isinstance(group, str) or not group or len(group.encode("utf-8")) > 70:
        raise ValueError("保存するグループを確認してください")
    try:
        return child(pack_path(root, pack_id), "group-" + quote(group, safe=""))
    except ValueError as exc:
        raise PermissionError("保存先を確認してください") from exc


def store_records(ws: Path, pack_id: str, group: str) -> dict:
    if pack_id == "bookkeeping":
        import journal_store
        with journal_store.access(ws):
            return _store_records(ws, pack_id, group)
    return _store_records(ws, pack_id, group)


def _store_records(ws: Path, pack_id: str, group: str) -> dict:
    """指定グループの名前付き記録。名前なしの従来データは含まない。"""
    import json
    folder = _record_dir(_store_root(ws, pack_id, named=True), pack_id, group)
    records = {}
    for f in sorted(folder.glob("*.json")):
        if not linked(f) and NAME_RE.fullmatch(f.stem):
            value = json.loads(f.read_text(encoding="utf-8"))
            records[f.stem] = value.get("index") if isinstance(value, dict) else None
    return records


def _read_snapshot(ws: Path, pack_id: str):
    """Read only this enabled pack's short-lived, non-backed-up summary."""
    import time
    _store_root(ws, pack_id)
    path = child(ws, f".bridge/pack-snapshots/{pack_id}.json")
    if not path.is_file():
        return None
    if path.stat().st_size > STORE_MAX:
        raise ValueError("Snapshot too large")
    data = json.loads(path.read_bytes())
    captured = data.get("captured") if isinstance(data, dict) else None
    if type(captured) is not int or not 0 <= time.time() - captured < 26 * 3600:
        path.unlink(missing_ok=True)
        return None
    return data


def store(ws: Path, pack_id: str, value=None, write: bool = False, *, group=None, key=None,
          screen_expected=..., reviewed=False):
    if group is None and key == "@snapshot":
        if write:
            raise PermissionError("Snapshots are read-only")
        return _read_snapshot(ws, pack_id)
    if pack_id == "bookkeeping":
        import journal_store
        with journal_store.access(ws):
            # Only the audited bookkeeping workflow may change retained originals' records.
            if write and group == "evidence":
                raise PermissionError("Evidence records require the audited bookkeeping workflow")
            if group == "seal":
                import journal_seal
                # The log itself is never written as a plain record.
                if not write:
                    return journal_seal.status(ws) if key == "status" else None
                if key != "review":
                    raise PermissionError("The seal log is append-only")
                return journal_store.review_seal(ws, value, reviewed)
            if write and (group == "journal" or group is None and key is None):
                import journal_seal
                current = _store(ws, pack_id, group=group, key=key)
                root = _store_root(ws, pack_id)
                if group == "journal":
                    if screen_expected is ... or current != screen_expected:
                        raise PermissionError("Journal changed or missing screen snapshot")
                    journal_store.validate(key, current, value, reviewed)
                    path = _record_dir(root, pack_id, group) / (key + ".json")
                else:
                    journal_store.validate_settings(ws, current, value, reviewed)
                    path = root / f"{pack_id}.json"
                return journal_seal.protect(
                    ws, path, value, lambda: _store(ws, pack_id, value, write, group=group, key=key))
            return _store(ws, pack_id, value, write, group=group, key=key)
    return _store(ws, pack_id, value, write, group=group, key=key)


def _store(ws: Path, pack_id: str, value=None, write: bool = False, *, group=None, key=None):
    """既定の JSON または、グループ内の1件を原子的に読み書きする。"""
    import json
    named = key is not None or group is not None
    root = _store_root(ws, pack_id, named)
    if named and (not isinstance(key, str) or not NAME_RE.fullmatch(key)):
        raise ValueError("記録の名前を確認してください")
    folder = _record_dir(root, pack_id, group) if named else root
    try:
        f = child(folder, os.path.basename(key if named else pack_id) + ".json")
    except ValueError as exc:
        raise PermissionError("保存先を確認してください") from exc
    if f.exists() and not f.is_file():
        raise PermissionError("保存先を確認してください")
    if not write:
        return json.loads(f.read_text(encoding="utf-8")) if f.exists() else None
    body = json.dumps(value, ensure_ascii=False, indent=1)
    size = len(body.encode("utf-8"))
    if size > STORE_MAX:
        raise ValueError("大きすぎます（256KB まで）")
    if named:
        other_bytes = sum(path.stat().st_size for group_dir in pack_path(root, pack_id).glob("group-*")
                          if not linked(group_dir) and group_dir.is_dir()
                          for path in group_dir.glob("*.json") if path != f and not linked(path) and path.is_file())
        if other_bytes + size + 1 > 64 * 1024 * 1024:
            raise ValueError("名前付きの記録の合計が64MBを超えます")
    folder.mkdir(parents=True, exist_ok=True)
    tmp = tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=folder, delete=False, suffix=".tmp")
    staged = Path(tmp.name)
    try:
        with tmp:
            tmp.write(body + "\n")
        staged.replace(f)
    finally:
        staged.unlink(missing_ok=True)
    return value


def enabled_packs(ws: Path) -> list[dict]:
    return [p for p in list_packs(ws, check_updates=False) if p["enabled"] and not p["error"]]


def bundle(ws: Path, kind: str, *, safe: bool = False) -> str:
    """入っているパックの画面の JS（kind=scripts）か CSS（styles）をつないだもの。/packs.js・/packs.css で配る。
    本体の画面と同じ名前空間で動く（公式のパックは本体と一緒に版を上げるので、本体の関数を使ってよい）。
    safe=True (the app was opened with ?safe) runs the official code in place of the user's code forks,
    so a broken fork cannot keep the app from opening."""
    if safe:
        items = [p for p in list_packs(ws, check_updates=False)
                 if not p["error"] and not p.get("code_fork") and (p["enabled"] or p.get("replaced_by"))]
        return _bundle_items(items, kind)
    items = enabled_packs(ws)
    if any(p.get("code_fork") for p in items):
        with state_lock(ws):
            return _bundle_items(enabled_packs(ws), kind)
    return _bundle_items(items, kind)


def _bundle_items(items: list[dict], kind: str) -> str:
    out = []
    for p in items:
        if p.get("screens") or not (p["official"] or p.get("code_fork")):
            if kind == "scripts":
                for s in p["screens"]:
                    screen = {"pack": p["id"], **s, "icon": p["icon"]}
                    out.append(f"packFrame({json.dumps(screen, ensure_ascii=False)});\n")
                for c in p.get("cards") or []:
                    out.append(f"packSlotFrame({json.dumps({'pack': p['id'], **c}, ensure_ascii=False)});\n")
            if not p["official"]:
                continue
        if kind == "styles" and p["kind"] == "skin":   # 着せ替えは選んだものだけ（skin_css）
            continue
        for rel in p[kind]:
            body = (Path(p["dir"]) / rel).read_text(encoding="utf-8")
            if kind == "scripts":
                out.append(f"/* pack {p['id']}: {rel} */\n{body}\n//# sourceURL=pack/{p['id']}/{rel}\n")
            else:
                out.append(f"/* pack {p['id']}: {rel} */\n{body}\n")
    return "\n".join(out)


def _skin_record(d: Path, rec: dict, *, ws: Path | None = None) -> None:
    """着せ替え: theme.yaml（値だけの形。tools/theme.py が CSS を作る）か、公式パックの styles（自由な CSS）。"""
    import theme
    rec["theme"] = (d / "theme.yaml").is_file()
    rec["theme_warnings"] = []
    if not rec["theme"]:
        if not rec["styles"]:
            raise ValueError("着せ替え（kind: skin）には theme.yaml を置いてください")
        return
    t, errors, warnings = theme.load_dir(d, ws=ws)   # 派生（based_on）なら元に差を重ねた形
    if errors:
        raise ValueError("theme.yaml: " + errors[0] + (f"（ほか {len(errors) - 1} 件。tasks.py pack check で一覧）" if len(errors) > 1 else ""))
    rec["theme_warnings"] = warnings
    if len(rec.get("swatch") or []) != 3:   # 見た目の欄のカードの見本（背景・文字・差し色）
        c = t["modes"]["light"]
        rec["swatch"] = [c["page"], c["ink"], c["accent"]]


def skin_css(ws: Path, pack_id: str) -> str:
    """設定の「見た目」で選んだ着せ替え（kind: skin の標準パック）の CSS。/skin/<id>.css で配る。入っていなければ空。
    theme.yaml があれば本体が作った CSS、無ければ公式パックの styles。"""
    for p in enabled_packs(ws):
        if p["id"] == pack_id and p["kind"] == "skin" and (p["official"] or p.get("theme")):
            if p.get("theme"):
                import theme
                return theme.css_for(Path(p["dir"]), p["id"])
            return "\n".join((Path(p["dir"]) / rel).read_text(encoding="utf-8") for rel in p["styles"])
    return ""


def link_rules(ws: Path) -> list[str]:
    """入っているパックの AI へのルール（packs/<id>/rules.md）を .claude/rules/pack-<id>.md にリンクする。外したパックのは外す。"""
    d = ws / ".claude" / "rules"
    d.mkdir(parents=True, exist_ok=True)
    want = {f"pack-{p['id']}.md": Path(p["dir"]) / "rules.md" for p in enabled_packs(ws) if p["rules"]}
    made = []
    for e in d.glob("pack-*.md"):
        if e.is_symlink() and e.name not in want:
            e.unlink()
            made.append(f"外した: {e.name}")
    for name, src in want.items():
        f = d / name
        if f.is_symlink() and f.resolve() == src.resolve():
            continue
        if f.is_symlink() or f.exists():
            f.unlink()
        f.symlink_to(src)
        made.append(f"リンク: {name}")
    made += _agents_block(ws, sorted(want))
    made += install_data(ws)
    return made


def install_data(ws: Path) -> list[str]:
    """入っているパックのデータの雛形（packs/<id>/data/）を、ワークスペースの data/ に無いものだけ写す（上書きしない）。"""
    import shutil
    made = []
    for p in enabled_packs(ws):
        src = child(Path(p["dir"]), "data")
        if not src.is_dir():
            continue
        check_tree(src)
        for f in sorted(src.rglob("*")):
            if not f.is_file():
                continue
            dst = child(ws, Path("data") / f.relative_to(src))
            if dst.exists():
                continue
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(f, dst)
            made.append(f"雛形: data/{f.relative_to(src)}（{p['id']}）")
    return made


AG_BEGIN = "<!-- dayshirube:packs:begin（tools/packs.py が書く。パックを入れる・外すと書き直す） -->"
AG_END = "<!-- dayshirube:packs:end -->"


def _agents_block(ws: Path, names: list[str]) -> list[str]:
    """Codex など AGENTS.md を読む AI にも、入っているパックのルールを読ませる（AGENTS.md の区画を書き直す）。"""
    f = ws / "AGENTS.md"
    if not f.exists():
        return []
    s = f.read_text(encoding="utf-8")
    body = ("## 入れているパックのルール\n"
            + "".join(f"- `.claude/rules/{n}` も会話の最初に読み、そのとおりに動く。\n" for n in names)
            if names else "")
    block = f"{AG_BEGIN}\n{body}{AG_END}"
    if AG_BEGIN in s and AG_END in s:
        a = s.index(AG_BEGIN)
        new = s[:a] + block + s[s.index(AG_END) + len(AG_END):]
    else:
        at = s.find("<!-- dayshirube:harness:begin")
        new = (s[:at] + block + "\n\n" + s[at:]) if at >= 0 else s.rstrip("\n") + "\n\n" + block + "\n"
    if new == s:
        return []
    f.write_text(new, encoding="utf-8")
    return ["AGENTS.md の「入れているパックのルール」を更新"]


def hidden_skills(ws: Path) -> set[str]:
    """外したパックのスキル（AI に渡さない）。"""
    installed = list_packs(ws, check_updates=False)
    off = {s for p in installed if not p["enabled"] for s in p["skills"]}
    return off - {s for p in installed if p["enabled"] for s in p["skills"]}


def set_enabled(ws: Path, pack_id: str, on: bool, confirm: bool = False) -> dict:
    """パックを入れる / 外す。data/packs.yaml を書き、スキル・ルール・ハーネスを配り直す。
    本体の外（ワークスペースの packs/）のパックを入れるときは、権限と動くものを本人が確かめた印（confirm）が要る。"""
    with state_lock(ws):
        packs = packs_by_id(ws)
        if pack_id not in packs:
            raise ValueError(f"パック {pack_id} はありません（{', '.join(packs) or 'なし'}）")
        p = packs[pack_id]
        if on and not p["official"]:
            if p["error"]:
                raise ValueError(f"パック {pack_id} は壊れているので入れられません: {p['error']}")
            import pack_revoke   # withdrawn by the official catalog (docs/pack-safety.md ③)
            stop = pack_revoke.blocked(ws, p)
            if stop:
                raise PermissionError(f"{p['name']} は置き場が取り下げたパックなので入れられません（{stop['note'] or stop['reason']}）。外してください")
            if not confirm:
                extra = "・".join(f["name"] for f in p.get("linked_features") or [])
                raise PermissionError("本体の外のパックです。権限と動くものを確かめてから入れてください（画面の確認か tasks.py pack on <id> --yes）"
                                      + (f"。一緒に使う機能: {extra}" if extra else ""))
        d = _state(ws)
        enabled = set(d.get("enabled") or [])
        if p["official"]:
            installed = set(d.get("installed_official", [k for k, row in packs.items() if row["official"] and row["direct"]]))
            paused = set(d.get("paused") or [])
            if on:
                installed.add(pack_id)
                paused.discard(pack_id)
                enabled.difference_update(pid for pid, fork in packs.items()
                                          if fork.get("based_on", {}).get("id") == pack_id and fork.get("code_fork"))
            elif p["kind"] == "feature" or pack_id not in installed:   # 個別の機能は外すと持たなくなる
                installed.discard(pack_id)
            else:
                paused.add(pack_id)   # 外す＝持ったまま止める（マイパックに残る）
            d.pop("disabled", None)
            d["installed_official"] = sorted(installed)
            d["paused"] = sorted(paused & (installed | {f for parent in installed for f in packs.get(parent, {}).get("features", [])}))
        else:
            if on:
                enabled.add(pack_id)
                if p.get("customization"):
                    parent = p["customization"]["root"]
                    installed = set(d.get("installed_official", [k for k, row in packs.items() if row["official"] and row["direct"]]))
                    d["installed_official"] = sorted(installed | {parent})
                    d["paused"] = sorted(set(d.get("paused") or []) - {parent})
                    d.pop("disabled", None)
                    enabled.difference_update(pid for pid, fork in packs.items() if pid != pack_id and (
                        fork.get("customization", {}).get("root") == parent
                        or (fork.get("code_fork") and fork["based_on"]["id"] == parent)))
                if p.get("code_fork"):
                    parent = p["based_on"]["id"]
                    enabled.difference_update(pid for pid, fork in packs.items() if pid != pack_id
                                              and (fork.get("customization", {}).get("root") == parent
                                                   or (fork.get("code_fork") and fork["based_on"]["id"] == parent)))
            else:
                enabled.discard(pack_id)
            linked = {k: [f for f in _names(v) if on or f != pack_id]   # turning a feature off also ends its links
                      for k, v in (d.get("linked") or {}).items() if k != pack_id}
            if on and p.get("linked_features"):
                linked[pack_id] = [f["id"] for f in p["linked_features"]]
            d["linked"] = {k: v for k, v in linked.items() if v}
            if not d["linked"]:
                d.pop("linked")
        if not p["official"] or enabled != set(d.get("enabled") or []):
            d["enabled"] = sorted(enabled)
        if on and not p["enabled"] and not p.get("customization") and pack_id not in d.get("welcome", {}):
            d.setdefault("welcome", {})[pack_id] = {"installation": uuid.uuid4().hex}
        elif not on and p["official"] and p["kind"] == "feature":
            _forget_welcome(d, packs, p)
        _save_state(ws, d)
        if on and not p["enabled"] and p["kind"] == "skin" and not p["error"]:
            _select_skin(ws, pack_id)   # 着せ替えは入れたらすぐ使う（設定の「見た目」で戻せる）
        _redeploy(ws)
        return {"packs": list_packs(ws, with_welcome=True)}


def set_paused(ws: Path, pack_id: str, paused: bool) -> dict:
    """持っている標準パック・機能（パックに含まれる機能も）を、持ったまま止める／再開する。外す（uninstall）とは別。"""
    with state_lock(ws):
        packs = packs_by_id(ws)
        p = packs.get(pack_id)
        if not p or not p["official"] or not (p.get("owned") or p.get("included_by")):
            raise ValueError(f"パック {pack_id} は入っていません")
        d = _state(ws)
        d.setdefault("installed_official", sorted(k for k, row in packs.items() if row["official"] and row["direct"]))
        d.pop("disabled", None)
        now = set(d.get("paused") or [])
        d["paused"] = sorted(now | {pack_id} if paused else now - {pack_id})
        _save_state(ws, d)
        _redeploy(ws)
    return {"packs": list_packs(ws, with_welcome=True)}


def _select_skin(ws: Path, pack_id: str) -> None:
    """data/ui.yaml の skin を入れた着せ替えにする（ほかの表示設定はそのまま）。"""
    f = ws / "data" / "ui.yaml"
    try:
        d = yaml.safe_load(f.read_text(encoding="utf-8")) or {}
    except (OSError, yaml.YAMLError):
        d = {}
    if not isinstance(d, dict):
        d = {}
    d["skin"] = pack_id
    f.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=f.parent, delete=False) as t:
        t.write("# ワークスペースの表示設定\n" + yaml.safe_dump(d, allow_unicode=True, sort_keys=False))
    Path(t.name).replace(f)


def _forget_welcome(d: dict, packs: dict, p: dict) -> None:
    welcome = d.get("welcome", {})
    if not p["included_by"]:
        welcome.pop(p["id"], None)
    for feature in p["features"]:
        child = packs.get(feature)
        if child and not child["direct"] and child["included_by"] == [p["id"]]:
            welcome.pop(feature, None)


def shelf_root(ws: Path) -> Path:
    """アンインストールした自作のパックの置き場（list_packs は _ で始まるフォルダを読まない）"""
    return child(local_root(ws), "_uninstalled")


def uninstall(ws: Path, pack_id: str) -> dict:
    """マイパックから除く。標準パックは持たない状態に戻し、置き場から入れたパックは消す（置き場から入れ直せる）。
    自作のパック（出どころが無い）は消さずに packs/_uninstalled/ へ移す（見つけるの「手元のパック」から戻せる）。"""
    import shutil
    p = packs_by_id(ws).get(pack_id)
    if not p or not p.get("owned"):
        raise ValueError(f"パック {pack_id} は入っていません")
    if not p["official"] and p.get("source"):
        remove(ws, pack_id)
        return {"packs": list_packs(ws, with_welcome=True)}
    with state_lock(ws):
        packs = packs_by_id(ws)
        d = _state(ws)
        if p["official"]:
            installed = set(d.get("installed_official", [k for k, row in packs.items() if row["official"] and row["direct"]]))
            d.pop("disabled", None)
            d["installed_official"] = sorted(installed - {pack_id})
            only_here = {f for f in p["features"] if not packs.get(f, {}).get("direct") and packs.get(f, {}).get("included_by") == [pack_id]}
            d["paused"] = sorted(set(d.get("paused") or []) - {pack_id} - only_here)
            _forget_welcome(d, packs, p)
        else:
            if p.get("customization"):
                import pack_fork
                if dependents := pack_fork.value_dependents(ws, pack_id):
                    raise ValueError("次の派生がこのパックを使っています: " + "・".join(item["name"] for item in dependents))
            dst = pack_path(shelf_root(ws), pack_id)
            if dst.exists():
                shutil.rmtree(dst)   # 前にアンインストールした古い版
            dst.parent.mkdir(parents=True, exist_ok=True)
            Path(p["dir"]).rename(dst)
            d["enabled"] = sorted(set(d.get("enabled") or []) - {pack_id})
            d.get("welcome", {}).pop(pack_id, None)
        _save_state(ws, d)
        _redeploy(ws)
    return {"packs": list_packs(ws, with_welcome=True)}


def shelved(ws: Path) -> list[dict]:
    """アンインストールした自作のパック（見つけるの「手元のパック」に出す）"""
    root, ids = shelf_root(ws), {p["id"] for p in list_packs(ws)}
    if not root.is_dir():
        return []
    official_ids = {x.name for x in (APP / "packs").iterdir() if x.is_dir()}
    out = []
    state = _state(ws)
    for d in sorted(x for x in root.iterdir() if x.is_dir() and x.name not in ids):
        rec = _record(d, False, False, official_ids, ws=ws, state=state)
        rec.update(owned=False, shelved=True, direct=False, included_by=[])
        out.append(rec)
    return out


def restore(ws: Path, pack_id: str, confirm: bool = False) -> dict:
    """アンインストールした自作のパックを packs/ に戻して入れる"""
    src = pack_path(shelf_root(ws), pack_id)
    if not src.is_dir():
        raise ValueError(f"アンインストールしたパック {pack_id} はありません")
    if not confirm:
        raise PermissionError("本体の外のパックです。権限と動くものを確かめてから入れてください")
    dest = pack_path(local_root(ws), pack_id)
    if dest.exists():
        raise FileExistsError(f"packs/{pack_id} が既にあります")
    src.rename(dest)
    return set_enabled(ws, pack_id, True, confirm=True)


def welcome_info(ws: Path, pack_id: str, installation: str) -> dict:
    info = next((p.get("welcome") for p in list_packs(ws, with_welcome=True) if p["id"] == pack_id), None)
    if not info or info["installation"] != installation:
        raise ValueError("パックの導入状況が変わりました。マイパックを開き直してください")
    return info


def confirm_welcome(ws: Path, pack_id: str, installation: str) -> None:
    with state_lock(ws):
        welcome_info(ws, pack_id, installation)
        d = _state(ws)
        d.setdefault("welcome", {}).setdefault(pack_id, {})["ready"] = True
        _save_state(ws, d)


def initialize_workspace(ws: Path) -> None:
    """新規作成時だけ、最初の画面に使う標準パックを入れる。"""
    with state_lock(ws):
        if not _state_file(ws).exists():
            starter = ["basics", "calendar", "browser"]
            _save_state(ws, {"installed_official": starter, "enabled": [],
                             "welcome": {pid: {"ready": True} for pid in starter}, "forks": {}})


def record_legacy_choice(ws: Path) -> bool:
    """Write down the choice of a workspace older than data/packs.yaml's installed_official when it is linked to this app.

    Without a record every standard pack counts as chosen, so packs bundled since would all appear after an update.
    Keep the packs that were always on and those that already hold records; the rest can be added from the pack screen."""
    with state_lock(ws):
        d = _state(ws)
        if (ws / ".bridge/packs-initialized").exists() or d.get("_invalid") or "installed_official" in d:
            return False
        store = ws / "data/pack-store"
        used = {p.name.removesuffix(".json") for p in store.iterdir()} if store.is_dir() else set()
        direct = _selections(ws, d)[0]
        d["installed_official"] = sorted(direct & (LEGACY_DEFAULTS | used))
        d.pop("disabled", None)
        _save_state(ws, d)
        return True


def _save_state(ws: Path, state: dict) -> None:
    if _state(ws).get("_invalid"):
        raise ValueError("パックの利用設定を読み込めません。data/packs.yaml を復元してください")
    f = _state_file(ws)
    f.parent.mkdir(parents=True, exist_ok=True)
    body = yaml.safe_dump(state, allow_unicode=True, sort_keys=False)
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=f.parent, delete=False, suffix=".tmp") as t:
        t.write(body)
    Path(t.name).replace(f)
    if "installed_official" in state:
        (ws / ".bridge").mkdir(parents=True, exist_ok=True)
        (ws / ".bridge/packs-initialized").touch()


def _redeploy(ws: Path) -> None:
    import setup
    setup.link_skills(ws)   # パックのスキルとルールも張り直す
    try:
        import pack_user_skills
        if pack_user_skills.is_default(ws):
            pack_user_skills.link(ws)
    except Exception as ex:
        print(f"どのフォルダでも使うパックのスキルをリンクできませんでした: {ex}")
    try:   # パックの約束（harness.yaml）を各 AI の設定へ配り直す
        import harness
        harness.build(ws)
    except Exception as ex:
        print(f"ハーネスを配り直せませんでした: {ex}")


def _copy_pinned_tree(git: list[str], sub: str, dest: Path) -> None:
    """コミット固定の配布パックは、チェックアウトによる改行やフィルターの変換を通さない。"""
    import subprocess

    entries = subprocess.run(git + ["ls-tree", "-rz", "--full-tree", "FETCH_HEAD", "--", sub],
                             capture_output=True, timeout=60)
    if entries.returncode:
        raise ValueError("配布パックのコミットのファイル一覧を取得できません")
    prefix = sub.encode("ascii") + b"/"
    dest.mkdir(parents=True)
    for entry in filter(None, entries.stdout.split(b"\0")):
        metadata, name = entry.split(b"\t", 1)
        mode, kind, oid = metadata.split()
        if not name.startswith(prefix) or kind != b"blob" or mode not in (b"100644", b"100755"):
            raise ValueError("配布パックに通常のファイル以外が含まれています")
        parts = os.fsdecode(name[len(prefix):]).split("/")
        if any(part.lower() in {"", ".", "..", ".git"} or (os.name == "nt" and any(c in part for c in ":\\")) for part in parts):
            raise ValueError("配布パックに無効なファイル名が含まれています")
        path = dest.joinpath(*parts)
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("xb") as stream:
            result = subprocess.run(git + ["cat-file", "blob", oid.decode("ascii")], stdout=stream,
                                    stderr=subprocess.PIPE, timeout=60)
        if result.returncode:
            raise ValueError("配布パックのコミットからファイルを取得できません")
        if mode == b"100755":
            path.chmod(path.stat().st_mode | 0o111)


class Fetched:
    """出どころ（手元のフォルダ・GitHub）から取ってきたパック。with で使い、抜けると一時フォルダを消す。"""
    def __init__(self, src: str, ref: str = "", sha256: str = ""):
        self.src, self.tmp, self.base = src.strip(), None, None
        self.ref, self.sha256 = ref.strip(), sha256.strip().lower()   # 置き場の一覧に書かれたコミットと中身のハッシュ（改ざんの確かめ）

    def __enter__(self):
        try:
            return self._fetch()
        except BaseException:
            self.__exit__()
            raise

    def _fetch(self):
        p = Path(self.src).expanduser()
        if p.is_dir():
            self.base = p
        else:
            m = re.match(r"^(?:https://github\.com/)?([\w.-]+)/([\w.-]+?)(?:\.git)?(?:/tree/[^/]+)?(?:/(.+))?$", self.src)
            if not m:
                raise ValueError("手元のフォルダ・GitHub の URL・owner/repo[/path] のどれかを指定してください")
            owner, repo, sub = m.group(1), m.group(2), (m.group(3) or "").strip("/")
            if self.ref and not re.fullmatch(r"[0-9a-f]{7,40}", self.ref):
                raise ValueError(f"ref はコミットの番号にしてください（{self.ref}）")
            if ".." in Path(sub).parts:
                raise ValueError("パスが不正です")
            fixed = bool(self.ref and self.sha256 and re.fullmatch(
                r"https://github\.com/[\w.-]+/[\w.-]+/tree/[0-9a-f]{40}/packs/[a-z0-9][a-z0-9-]{0,40}", self.src))
            self.tmp = Path(tempfile.mkdtemp(prefix="dayshirube-pack-"))
            self.base = self.tmp / "pack" / (Path(sub).name or repo)
            try:   # only the chosen folder, no Git needed
                pack_fetch.download(owner, repo, sub, self.ref, self.base)
            except pack_fetch.FetchError:   # private repositories need the Git sign-in of this PC
                git = git_runtime.find()
                if not git:
                    raise
                self._clone(git, owner, repo, sub, fixed)
            self.src = f"https://github.com/{owner}/{repo}" + (f"/tree/{self.ref if fixed else 'HEAD'}/{sub}" if sub else "")
        check_tree(self.base, skip=(".git", "__pycache__", ".DS_Store"))
        mf = self.base / "pack.yaml"
        if not mf.is_file():
            raise ValueError(f"{self.src} に pack.yaml がありません")
        if self.sha256 and tree_hash(self.base) != self.sha256:
            raise ValueError("取ってきた中身が、置き場の一覧のハッシュと合いません（書き換えられた恐れがあるので入れません）")
        self.manifest = yaml.safe_load(mf.read_text(encoding="utf-8")) or {}
        # 外から届いた定義で、この PC のコード実行を有効にはしない。
        import pack_fork
        based = pack_fork.based_on(self.manifest)
        if based and based["mode"] == "code":
            raise ValueError("自分用のコード派生は取り込めません")
        self.id = str(self.manifest.get("id") or self.base.name)
        if not ID_RE.fullmatch(self.id):
            raise ValueError(f"pack.yaml の id が不正です（{self.id}）")
        if (APP / "packs" / self.id).exists():
            raise ValueError(f"本体のパックと同じ id です（{self.id}）")
        return self

    def _clone(self, git: str, owner: str, repo: str, sub: str, fixed: bool) -> None:
        import subprocess
        clone = [git, "clone", "--depth", "1"] + (["--no-checkout"] if fixed else [])
        r = subprocess.run(clone + [f"https://github.com/{owner}/{repo}.git", str(self.tmp / "repo")],
                           capture_output=True, text=True, timeout=120)
        g = [git, "-C", str(self.tmp / "repo")]
        if not r.returncode and self.ref:   # 一覧が指すコミットの中身にする（main がその後に書き換わっていても、確かめた版を取る）
            r = subprocess.run(g + ["fetch", "--depth", "1", "origin", self.ref], capture_output=True, text=True, timeout=120)
            if not r.returncode and not fixed:
                r = subprocess.run(g + ["checkout", "-q", "FETCH_HEAD"], capture_output=True, text=True, timeout=60)
        if r.returncode:
            raise ValueError(f"取得できませんでした: {r.stderr.strip()[:200]}")
        if fixed:
            self.base = self.tmp / "pack" / Path(sub).name
            _copy_pinned_tree(g, sub, self.base)
        else:
            self.base = self.tmp / "repo" / sub
            if not self.base.resolve().is_relative_to((self.tmp / "repo").resolve()):
                raise ValueError("パスが不正です")

    def __exit__(self, *exc):
        import shutil
        if self.tmp:
            shutil.rmtree(self.tmp, ignore_errors=True)

    def copy_to(self, dst: Path, *, catalog: str = "") -> None:
        import shutil
        shutil.copytree(self.base, dst, symlinks=True, ignore=shutil.ignore_patterns(".git", "__pycache__", ".DS_Store", ".base", ".prev"))
        check_tree(dst)
        manifest = dst / "pack.yaml"
        if catalog or "source_catalog" in self.manifest:
            # 配布元の記録は受け取る側で付ける。作者のファイルに書かれた値は引き継がない。
            fields = {k: v for k, v in self.manifest.items() if k != "source_catalog"}
            if catalog:
                for key in ("source", "source_ref", "source_sha256"):
                    fields.pop(key, None)
                fields.update(source=self.src, source_catalog=catalog)
                fields.update({k: v for k, v in (("source_ref", self.ref), ("source_sha256", self.sha256)) if v})
            manifest.write_text(yaml.safe_dump(fields, allow_unicode=True, sort_keys=False), encoding="utf-8")
            if catalog:
                return
        extra = {k: v for k, v in (("source", self.src), ("source_ref", self.ref), ("source_sha256", self.sha256)) if v and k not in self.manifest}
        if extra:   # 出どころ（と確かめた版）を残す（更新・確認用）
            manifest.write_text(manifest.read_text(encoding="utf-8").rstrip("\n") + "\n"
                                + yaml.safe_dump(extra, allow_unicode=True, sort_keys=False), encoding="utf-8")


def tree_hash(d: Path) -> str:
    """パックのフォルダの中身のハッシュ（相対パスの順に「パス・中身」をつないだ SHA-256）。公式の置き場の tools/catalog.py と同じ"""
    import hashlib
    check_tree(d, skip=(".git", ".DS_Store"))
    h = hashlib.sha256()
    for f in sorted(p for p in d.rglob("*") if ".git" not in p.relative_to(d).parts and p.name != ".DS_Store" and p.is_file()):
        h.update(f.relative_to(d).as_posix().encode("utf-8") + b"\0" + f.read_bytes() + b"\0")
    return h.hexdigest()


def file_hashes(d: Path) -> dict[str, str]:
    """比較用に、パックのファイルを一つずつハッシュにする。"""
    import hashlib
    check_tree(d, skip=(".git", "__pycache__", ".DS_Store"))
    out = {}
    for f in sorted(d.rglob("*")):
        rel = f.relative_to(d)
        if not any(x in (".git", "__pycache__", ".base", ".prev") for x in rel.parts) and f.name != ".DS_Store" and f.is_file():
            digest = hashlib.sha256()
            with f.open("rb") as stream:
                for chunk in iter(lambda: stream.read(262144), b""):
                    digest.update(chunk)
            out[str(rel)] = digest.hexdigest()
    return out


def file_changes(before: dict[str, str], after: dict[str, str]) -> dict[str, list[str]]:
    return {
        "added": sorted(after.keys() - before.keys()),
        "removed": sorted(before.keys() - after.keys()),
        "changed": sorted(k for k in before.keys() & after.keys() if before[k] != after[k]),
    }


def add(ws: Path, src: str, ref: str = "", sha256: str = "") -> dict:
    """パックを置き場から写す（入れはしない。入れるのは確認のあと）。src: 手元のフォルダ・GitHub の URL・owner/repo[/path]
    ref・sha256 は置き場の一覧に書かれたコミットと中身のハッシュ（あれば、その版を取って中身を確かめる）"""
    with Fetched(src, ref, sha256) as fx:
        dst = pack_path(local_root(ws), fx.id)
        if dst.exists():
            raise FileExistsError(f"{dst} は既にあります（新しい版にするときは tasks.py pack update {fx.id}）")
        dst.parent.mkdir(parents=True, exist_ok=True)
        fx.copy_to(dst)
        pid = fx.id
    return next(x for x in list_packs(ws) if x["id"] == pid)


def remove(ws: Path, pack_id: str) -> None:
    """ワークスペースのパックを外して消す（本体のパックは消せない。外すだけ）"""
    import shutil
    d = pack_path(local_root(ws), pack_id)
    if not d.is_dir():
        raise ValueError(f"ワークスペースのパック {pack_id} はありません")
    with state_lock(ws):
        import pack_fork
        try:
            manifest = pack_fork._manifest(d)
        except (OSError, yaml.YAMLError):
            manifest = {}
        if manifest.get("source_catalog") or manifest.get("kind") == "customization":
            if dependents := pack_fork.value_dependents(ws, pack_id):
                raise ValueError("次の派生がこのパックを使っています: " + "・".join(p["name"] for p in dependents))
        st = _state(ws)
        st["enabled"] = sorted(set(st.get("enabled") or []) - {pack_id})
        if not child(pack_path(APP / "packs", pack_id), "pack.yaml").is_file():
            st.get("welcome", {}).pop(pack_id, None)
        if isinstance(st.get("forks"), dict) and st["forks"].pop(pack_id, None):
            import pack_code_fork
            pack_code_fork._receipt(ws, pack_id).unlink(missing_ok=True)
        _save_state(ws, st)
        shutil.rmtree(d)
        _redeploy(ws)


def extension_items(ws: Path) -> list[dict]:
    """自分の拡張（ワークスペースの extensions/）を、パックの画面・一覧に並べる形にする。
    拡張は自分で置いたコードとして、本体と同じ画面・権限で動く（枠の中ではない）。配るものはパック（screens）で作る。"""
    try:
        import extensions
        xs = extensions.list_extensions(ws)
    except Exception:
        return []
    out = []
    for x in xs:
        runs = []
        if x.get("scripts"):
            runs.append("本体と同じ画面で動くコード（" + "・".join(x["scripts"]) + "）")
        if x.get("styles"):
            runs.append("本体の見た目を変える（" + "・".join(x["styles"]) + "）")
        if x.get("api"):
            runs.append("サーバーで動くコード（api.py。この PC の権限で動く）")
        try:
            readme = _readme(Path(x["path"]))
        except (OSError, UnicodeError):
            readme = ""
        out.append({"id": x["id"], "name": x["name"], "description": x.get("description") or "", "version": x.get("version") or "", "readme": readme,
                    "enabled": x["enabled"], "error": x.get("error"), "kind": "extension", "runs": runs, "path": x.get("path", ""),
                    "own_enabled": x.get("own_enabled", x["enabled"]), "extends": x.get("extends") or [], "parent_off": x.get("parent_off") or []})
    return out


def new_pack(ws: Path, pack_id: str, name: str = "", skin: bool = False, *,
             skin_fields: dict | None = None, skin_body: str | None = None) -> Path:
    """配れるパックの雛形をワークスペースの packs/<id> に作る（枠の中の画面・スキル。入れるのは確認のあと）。
    skin=True なら着せ替え（pack.yaml・theme.yaml・README だけ）。"""
    if not ID_RE.fullmatch(pack_id):
        raise ValueError("id は英小文字・数字・ハイフンで（例: my-board）")
    if (APP / "packs" / pack_id).exists() or (ws / "extensions" / pack_id).exists():
        raise ValueError(f"本体のパックか自分の拡張と同じ id です（{pack_id}）")
    d = local_root(ws) / pack_id
    if d.exists():
        raise FileExistsError(f"{d} は既にあります")
    title = name or pack_id
    profile = developer_profile.read(ws)
    byline = {"author": profile.get("author", ""), "author_id": profile.get("id", ""), "author_icon": profile.get("pack_icon", "")}
    byline = "".join(f"{key}: {json.dumps(value, ensure_ascii=False)}\n" for key, value in byline.items())
    if skin:
        d.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix=".new-skin-", dir=d.parent) as tmp:
            draft = _new_skin(Path(tmp) / pack_id, pack_id, title, byline)
            if skin_fields:
                manifest = draft / "pack.yaml"
                fields = yaml.safe_load(manifest.read_text(encoding="utf-8"))
                fields.update(skin_fields)
                manifest.write_text(yaml.safe_dump(fields, allow_unicode=True, sort_keys=False), encoding="utf-8")
            if skin_body is not None:
                (draft / "theme.yaml").write_text(skin_body, encoding="utf-8")
            if not (draft / "CHANGELOG.md").exists():
                (draft / "CHANGELOG.md").write_text(pack_lineage.first_changelog(
                    str(yaml.safe_load((draft / "pack.yaml").read_text(encoding="utf-8")).get("version") or "0.1.0")), encoding="utf-8")
            draft.rename(d)
        return d
    (d / "skills" / pack_id).mkdir(parents=True)
    (d / "pack.yaml").write_text(
        f"# パック（配れる形）。書き方は本体の docs/packs.md・公式の置き場 github.com/dayshirube/packs の README\n"
        f"id: {pack_id}\nname: {title}\ndescription: （一言で）\nversion: \"0.1.0\"\n{byline}"
        'icon: ""   # 完成前に用途が伝わる線画を作り、24×24 の SVG の path の d を入れる\n'
        f"screens:\n  - {{route: {pack_id}, title: {title}, file: index.html}}   # group: plan|work|record|info（サイドバーの置き場）、key: 開く文字キー\n"
        f"permissions: []   # tasks（タスクと大枠を読む）・network（network: の宛先に通信）\n"
        "# sharing: open   # 改造して公開してよいか（open・personal）。公開を申請するときに選ぶ\n", encoding="utf-8")
    (d / "CHANGELOG.md").write_text(pack_lineage.first_changelog(), encoding="utf-8")
    (d / "index.html").write_text(
        "<!doctype html>\n<meta charset=\"utf-8\">\n"
        "<!-- 本体と同じ見た目の部品（ボタン・切り替え・タブ・札・選ぶメニュー・月を選ぶ・空のとき・知らせ・確かめる・入力つきの枠・コピー・AI に頼む）。docs/packs.md の「部品（pack-ui）」 -->\n"
        "<link rel=\"stylesheet\" href=\"/pack-ui.css\">\n<script src=\"/pack-sdk.js\"></script>\n<script src=\"/pack-ui.js\"></script>\n"
        "<div class=\"ds-bar\"><div id=\"month\"></div><span class=\"ds-spacer\"></span><button type=\"button\" class=\"ds-btn primary\" id=\"hi\">押す</button></div>\n"
        "<div class=\"ds-card\" id=\"out\"></div>\n"
        "<!-- 読み込み中の画面。届く中身の形を選ぶ: rows・list・cards・photos・stats・form・doc・lines。待つ所ごとに同じように出す -->\n"
        "<script>document.getElementById(\"out\").innerHTML = DSUI.loading(\"lines\");</script>\n<script>\n(async () => {\n"
        "  await DSUI.theme();   // 本体の色（ライト・ダーク）を当てる\n"
        "  const out = document.getElementById(\"out\");\n"
        "  try {\n"
        "    const saved = await DayShirube.call(\"store.get\");   // このパックの保存先\n"
        "    out.textContent = \"保存されている値: \" + JSON.stringify(saved);\n"
        "  } catch (e) { out.innerHTML = DSUI.empty({ title: \"読み込めませんでした\", body: e.message }); }   // 読み込み中のまま残さない\n"
        "  DSUI.month(document.getElementById(\"month\"), { onChange: (v) => DSUI.toast(v) });\n"
        "  document.getElementById(\"hi\").addEventListener(\"click\", () => DSUI.toast(\"押しました\"));\n})();\n</script>\n", encoding="utf-8")
    (d / "README.md").write_text(
        f"# {title}\n\n（このパックで何ができるかを1〜2文で）\n\n## できること\n\n| 画面 | 中身 |\n|---|---|\n| {title} | （説明） |\n\n"
        "## 作るときの注意\n\n- 画面は枠の中（sandbox）で動く。`<form>` の送信と `alert()`・`confirm()` は使えないので、ボタンの click と Enter で受ける。\n"
        f"- 用途を表す線画を作って `pack.yaml` の `icon` に入れる。`tasks.py pack check {pack_id}` を通し、サイドバーとパックカードで表示を確認する。\n"
        "- 保存は `DayShirube.call(\"store.set\")`（256KB まで）。ファイルの書き出しはスキル（AI）に任せる。\n", encoding="utf-8")
    (d / "skills" / pack_id / "SKILL.md").write_text(
        f"---\nname: {pack_id}\ndescription: {title}のパックで AI にしてほしいこと（いつ使うかを1文で）\n---\n\n# 手順\n\n1. ここに AI の手順を書く。\n", encoding="utf-8")
    return d


def check_problem(p: dict) -> str | None:
    if p["error"]:
        return p["error"]
    if not p["icon"]:
        return "pack.yaml の icon に、用途を表す 24×24 の SVG パスデータ（d 属性の値）を設定してください"
    return None


def _new_skin(d: Path, pack_id: str, title: str, byline: str) -> Path:
    """着せ替えの雛形。色は本体の標準と同じ値から始める（tools/theme.py が点検し、CSS を作る）"""
    d.mkdir(parents=True)
    (d / "pack.yaml").write_text(
        f"# 着せ替えのパック。色は theme.yaml に書く（書き方は本体の docs/packs.md の「デザインパック」）\n"
        f"id: {pack_id}\nname: {json.dumps(title, ensure_ascii=False)}\ndescription: （どんな雰囲気の見た目かを一言で）\nversion: \"0.1.0\"\n{byline}"
        'icon: "M12 3a9 9 0 1 0 0 18c1.1 0 2-.9 2-2 0-.5-.2-1-.5-1.3-.3-.4-.5-.8-.5-1.3 0-1.1.9-2 2-2h2.4A5.6 5.6 0 0 0 21 8.8C21 5.6 17 3 12 3ZM7.5 12a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Zm3-4a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Zm5 0a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Z"   # 絵の具のパレット。好きな線画に変えてよい\n'
        "kind: skin\n", encoding="utf-8")
    (d / "theme.yaml").write_text(
        "# 色は #rrggbb、ほかは書いてある言葉から選ぶ。必須は page・surface・ink・accent（明るい・暗いの両方）\n"
        "version: 1\nlight:\n  page: \"#f4f4f1\"      # 背景\n  surface: \"#fcfcfb\"   # カード\n  ink: \"#0b0b0b\"       # 文字\n  accent: \"#2a78d6\"    # 差し色\n"
        "dark:\n  page: \"#0d0d0d\"\n  surface: \"#1a1a19\"\n  ink: \"#f0efec\"\n  accent: \"#3987e5\"\n"
        "shape:\n  radius: standard   # small・standard・large\n  shadow: standard   # none・soft・standard\n"
        "texture: none       # none, paper, dots, grain, aurora\nfont: standard       # standard・rounded・serif\nglass: true          # サイドバー・上バーを半透明に\n", encoding="utf-8")
    (d / "README.md").write_text(
        f"# {title}\n\n（どんな見た目になるかを1〜2文で）\n\n## 作るときの注意\n\n"
        "- 色は `theme.yaml` に書く。CSS は書けない（本体が作る）。\n"
        f"- `tasks.py pack check {pack_id}` で、明るい・暗いの文字の見やすさを確かめる。配る前は警告も直す。\n"
        f"- `tasks.py pack on {pack_id} --yes` で入れると、そのまま選ばれる。設定の「見た目」で明暗を切り替えて確かめる。\n"
        "- 配るときは、明るい・暗いの画面写真を `docs/` に置いて README に載せる。\n", encoding="utf-8")
    return d


def describe(p: dict) -> str:
    """確認用の説明（CLI）"""
    lines = [f"{p['name']}（{p['id']}）{'' if p['official'] else '  ※本体の外のパック'}", f"  {p['description']}"]
    if p.get("source"):
        lines.append(f"  出どころ: {p['source']}")
    lines.append("  申告している権限: " + ("、".join(PERMISSIONS[x] for x in p["permissions"]) or "なし"))
    lines += [f"  動くもの: {x}" for x in p["runs"]] or ["  動くもの: なし"]
    if p.get("ai_text"):
        lines += ["  AI への指示（入れると AI が読む）:", *("    " + x for x in p["ai_text"].split("\n"))]
    if p.get("revoked"):
        r = p["revoked"]
        lines.append(f"  置き場が取り下げ: {'止めた' if r.get('action') == 'stop' else '知らせ'} · {r.get('reason')} · {r.get('note')} · {r.get('date')}")
    if not p.get("official") and p.get("dir"):
        import pack_lint
        marks = pack_lint.ai_findings(Path(p["dir"]), p.get("network") or [])
        if marks:
            lines.append("  AI への指示で確かめてほしい所:")
            lines += [f"    {'危ない' if x['level'] == 'error' else '注意'}  {x['file']}:{x['line']}（{x['what']}）{x['text']}" for x in marks]
    return "\n".join(lines)


def text(ws: Path) -> str:
    lines = []
    for p in list_packs(ws):
        mark = "×" if p["error"] else ("入" if p["enabled"] else "外")
        lines.append(f"[{mark}] {p['id']:<10} {p['name']}{'' if p['official'] else '（ワークスペース）'}  画面: {', '.join(p['routes'] or [s['route'] for s in p.get('screens') or []]) or '-'}  スキル: {', '.join(p['skills']) or '-'}"
                     + (f"\n      エラー: {p['error']}" if p["error"] else ""))
    for x in extension_items(ws):
        mark = "×" if x["error"] else ("入" if x["enabled"] else "外")
        add = f"「{'・'.join(n['name'] for n in x['extends'])}」への追加" if x["extends"] else "自分の拡張"
        off = f"\n      「{'・'.join(n['name'] for n in x['parent_off'])}」を止めているので動きません" if x["parent_off"] and x["own_enabled"] else ""
        lines.append(f"[{mark}] {x['id']:<10} {x['name']}（{add}）  {'・'.join(x['runs']) or '-'}" + off + (f"\n      エラー: {x['error']}" if x["error"] else ""))
    return "\n".join(lines) or "パックはありません（本体の packs/・ワークスペースの packs/）"
