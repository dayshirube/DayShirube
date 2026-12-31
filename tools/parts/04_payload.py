# tasks.py の一部: 画面のデータ（data.js）の出力。
#
# 単独では動かない。tasks.py が番号の順に、tasks.py と同じ名前空間に読み込む（どのファイルの関数・定数も、ほかのファイルからそのまま使える）。
# 新しい機能は、合うファイルに足すか、番号を付けた新しいファイルを足す（docs/code-structure.md）。
from __future__ import annotations

import ui_languages

# ---------- Web アプリ用データ出力 ----------
def _jsonable(o):
    if isinstance(o, dict):
        return {k: _jsonable(v) for k, v in o.items() if not str(k).startswith("_")}
    if isinstance(o, list):
        return [_jsonable(v) for v in o]
    if isinstance(o, (dt.date, dt.datetime)):
        return o.isoformat()
    return o


def parse_daily(path: Path) -> dict:
    """daily/YYYY-MM-DD.md から ゴール・時間割・棚卸 を抜き出す。"""
    return parse_daily_text(path.read_text(encoding="utf-8"))


def parse_daily_text(text: str) -> dict:
    sections, cur = {}, None
    for line in text.splitlines():
        if line.startswith("## "):
            cur = line[3:].strip()
            sections[cur] = []
        elif cur:
            sections[cur].append(line)
    goals = [l.split(" ", 1)[1].strip() for l in sections.get("今日のゴール", [])
             if l.strip()[:2] in ("- ",) or (l.strip()[:1].isdigit() and ". " in l)]
    blocks = []
    for l in sections.get("時間割", []):
        cells = [c.strip() for c in l.strip().strip("|").split("|")]
        if len(cells) >= 2 and "-" in cells[0] and ":" in cells[0] and cells[0][0].isdigit():
            s_, e_ = cells[0].split("-")
            blocks.append({"start": s_.strip(), "end": e_.strip(), "title": cells[1],
                           "task": cells[2] if len(cells) > 2 and cells[2] not in ("-", "") else None,
                           "action": cells[3] if len(cells) > 3 and cells[3] not in ("-", "") else None})
    notes = [l[2:].strip() for l in sections.get("⚠ 注意", []) if l.startswith("- ")]
    meta = next((l[1:].strip() for l in text.splitlines() if l.startswith("> 計画")), "")
    changes = [l[2:].strip() for l in sections.get("変更履歴", []) if l.startswith("- ") and not l.startswith("- （")]
    review = "\n".join(sections.get("棚卸", [])).strip()
    if review.startswith("（夕方"):
        review = ""
    if review.startswith("（"):
        review = ""
    return {"goals": goals, "blocks": blocks, "notes": notes, "review": review, "meta": meta, "changes": changes}


UI_FILE = DATA / "ui.yaml"   # ワークスペースごとの表示設定
UI_LANGUAGES = tuple(ui_languages.NAMES)
UI_ACCENTS = ("blue", "indigo", "violet", "pink", "red", "orange", "green", "teal", "graphite")   # 差し色（app/look.css）
UI_THEMES = ("light", "dark")   # 明るさ。空は OS に合わせる
UI_TEXT_SIZES = ("small", "standard", "large", "xlarge")   # 文字の大きさ（app/look.css の --fs）


def normalize_nav_folders(value) -> list:
    """Read valid folders without assigning a route to more than one folder."""
    folders, used = [], {"chat"}
    if not isinstance(value, list):
        return folders
    for folder in value:
        if not isinstance(folder, dict):
            continue
        name, routes = folder.get("name"), folder.get("routes")
        if not isinstance(name, str) or len(name.strip()) > 48 or not isinstance(routes, list):
            continue
        valid = dict.fromkeys(
            route for route in routes
            if isinstance(route, str) and re.fullmatch(r"[a-z0-9][a-z0-9_-]*", route) and route not in used
        )
        if len(valid) >= 2:
            folders.append({"name": name.strip(), "routes": list(valid)})
            used.update(valid)
    return folders


def normalize_nav_keys(value) -> dict:
    """Screen -> the one key that opens it. Drops anything malformed and a key given twice."""
    keys, used = {}, set()
    for route, key in (value.items() if isinstance(value, dict) else ()):
        key = str(key)   # an unquoted digit in YAML is a number
        if isinstance(route, str) and re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,63}", route) and re.fullmatch(r"[0-9a-z]", key) and key not in used:
            keys[route] = key
            used.add(key)
    return keys


def load_ui() -> dict:
    try:
        d = yaml.safe_load(UI_FILE.read_text(encoding="utf-8")) or {}
    except (OSError, yaml.YAMLError):
        d = {}
    if not isinstance(d, dict):
        d = {}
    language = d.get("language")
    return {
        "nav_hidden": [str(x) for x in d.get("nav_hidden") or [] if str(x) != "chat"],
        "nav_folders": normalize_nav_folders(d.get("nav_folders")),
        "nav_keys": normalize_nav_keys(d.get("nav_keys")),
        "week_show_weekends": d.get("week_show_weekends") is True,
        "nav_style": "icons" if d.get("nav_style") == "icons" else "labels",
        "skin": str(d.get("skin") or "") if re.fullmatch(r"[a-z0-9-]{1,40}", str(d.get("skin") or "")) else "",
        "accent": d.get("accent") if d.get("accent") in UI_ACCENTS else "",
        "accent_scope": "screen" if d.get("accent_scope") == "screen" else "",
        "theme": d.get("theme") if d.get("theme") in UI_THEMES else "",
        "text_size": d.get("text_size") if d.get("text_size") in UI_TEXT_SIZES else "standard",
        "language": language if language in UI_LANGUAGES else "ja",
    }


def _packs() -> list:
    """パックの一覧（tools/packs.py）。読めなくても画面は出す。"""
    try:
        import packs
        return packs.list_packs(ROOT, with_welcome=True)
    except Exception as ex:
        return [{"id": "?", "name": "?", "error": str(ex), "enabled": True, "routes": [], "skills": []}]


def _profile() -> dict:
    """サイドバーの下に出す名前とアイコン（tools/developer_profile.py）。"""
    try:
        import developer_profile
        return developer_profile.read(ROOT)
    except Exception:
        return {}


def _me_icon() -> str:
    import settings
    return settings.me_icon(DATA)


def _pack_ext() -> list:
    """自分の拡張（パックの画面の「自分の拡張」）。tools/packs.py の extension_items"""
    try:
        import packs
        return packs.extension_items(ROOT)
    except Exception:
        return []


def save_ui(req: dict) -> dict:
    """指定された表示設定だけを更新する。"""
    import tempfile

    if not isinstance(req, dict) or not {"nav_hidden", "nav_folders", "nav_keys", "nav_style", "skin", "accent", "accent_scope", "theme", "text_size", "week_show_weekends", "language"}.intersection(req):
        raise ValueError("表示設定の項目を指定してください")
    d = load_ui()
    if "nav_hidden" in req:
        hid = req["nav_hidden"]
        if not isinstance(hid, list) or not all(isinstance(x, str) and re.fullmatch(r"[a-z0-9_-]{1,40}", x) for x in hid):
            raise ValueError("nav_hidden は画面の名前（英小文字）の一覧")
        d["nav_hidden"] = sorted({x for x in hid if x != "chat"})
    if "nav_folders" in req:
        folders = normalize_nav_folders(req["nav_folders"])
        if req["nav_folders"] != folders:
            raise ValueError("Invalid sidebar tab groups")
        if req.get("nav_folders_previous", d["nav_folders"]) != d["nav_folders"]:
            raise ValueError("Sidebar tab groups changed. Reload the page and try again.")
        d["nav_folders"] = folders
    if "nav_keys" in req:
        keys = normalize_nav_keys(req["nav_keys"])
        if req["nav_keys"] != keys:
            raise ValueError("Invalid screen keys")
        if req.get("nav_keys_previous", d["nav_keys"]) != d["nav_keys"]:
            raise ValueError("Screen keys changed. Reload the page and try again.")
        d["nav_keys"] = keys
    if "nav_style" in req:
        if req["nav_style"] not in ("labels", "icons"):
            raise ValueError("nav_style は labels または icons を指定してください")
        d["nav_style"] = req["nav_style"]
    if "skin" in req:
        if not isinstance(req["skin"], str) or not re.fullmatch(r"(|[a-z0-9-]{1,40})", req["skin"]):
            raise ValueError("skin は着せ替えのパックの id（標準は空）")
        d["skin"] = req["skin"]
    if "accent" in req:
        if req["accent"] not in ("",) + UI_ACCENTS:
            raise ValueError("accent は " + "・".join(UI_ACCENTS) + " か空")
        d["accent"] = req["accent"]
    if "accent_scope" in req:
        if req["accent_scope"] not in ("", "screen"):
            raise ValueError("accent_scope must be screen or empty")
        d["accent_scope"] = req["accent_scope"]
    if "theme" in req:
        if req["theme"] not in ("",) + UI_THEMES:
            raise ValueError("theme は light・dark か空（OS に合わせる）")
        d["theme"] = req["theme"]
    if "text_size" in req:
        if req["text_size"] not in UI_TEXT_SIZES:
            raise ValueError("text_size は " + "・".join(UI_TEXT_SIZES))
        d["text_size"] = req["text_size"]
    if "week_show_weekends" in req:
        show_weekends = req["week_show_weekends"]
        if not isinstance(show_weekends, bool):
            raise ValueError("week_show_weekends は true または false を指定してください")
        d["week_show_weekends"] = show_weekends
    if "language" in req:
        if req["language"] not in UI_LANGUAGES:
            raise ValueError("Unsupported display language")
        d["language"] = req["language"]

    body = "# ワークスペースの表示設定\n" + yaml.safe_dump(d, allow_unicode=True, sort_keys=False)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=UI_FILE.parent, delete=False) as f:
        temp = Path(f.name)
        try:
            f.write(body)
            f.close()
            temp.replace(UI_FILE)
        finally:
            temp.unlink(missing_ok=True)
    return d


def _screen_holidays(profile: dict) -> list[str]:
    """The profile's days off, plus the public holidays around this year (the screens treat both as days off)."""
    import public_holidays
    year = dt.date.today().year
    own = {str(h) for h in profile.get("holidays") or []}
    near = public_holidays.days(year - 2, year + 3) if public_holidays_on(profile) else ()
    return sorted(own | {day.isoformat() for day in near})


def build_app() -> Path:
    import packs
    import personal_schedule

    profile, projects = load_profile(), load_projects()
    folders = load_folders()
    for project in projects:
        project["links"] = project_links(project, folders)
    try:
        schedule, schedule_error = personal_schedule.load(DATA), None
    except (ValueError, OSError, yaml.YAMLError):
        schedule, schedule_error = {}, "自分時間の予定を読み込めませんでした。personal_schedule.yaml を確認してください。"
    daily = {}
    for f in sorted((DATA / "daily").glob("*.md")):
        try:
            daily[f.stem] = parse_daily(f)
        except Exception as ex:  # 壊れた日報があってもビルドは止めない
            daily[f.stem] = {"error": str(ex)}
    setup = start_state()
    initial_tasks = {x["task"]: (setup.get("place") if setup.get("place") in x["folders"] else next(iter(x["folders"]), ""))
                     for x in setup.get("items", []) if x.get("task")}
    import people_followup
    people_on = packs.active(ROOT, "people")
    people = load_people() if people_on else []
    payload = {
        "backlog_review": backlog_payload(projects),
        "initial_work": {"day": setup.get("day"), "tasks": initial_tasks},
        "generated_at": dt.datetime.now().isoformat(timespec="minutes"),
        "profile": {**_jsonable(profile), "holidays": _screen_holidays(profile)},
        "projects": _jsonable(projects),
        "people": _jsonable(people),
        **(people_followup.screen(DATA, projects, people) if people_on else {"people_topics": []}),
        "contacts": _jsonable(load_contacts()) if people_on else [],
        "me": _jsonable(load_people_doc().get("me") or {}) if people_on else {},
        "me_icon": _me_icon(),   # the picture under the sidebar (Settings > General > Profile)
        "orgs": _jsonable(load_people_doc().get("orgs") or {}) if people_on else {},
        "daily": daily,
        "personal_schedule": schedule,
        "personal_schedule_error": schedule_error,
        "ui": _jsonable(load_ui()),
        "packs": _jsonable(_packs()),
        "quiet_network": net_quiet(),
        "pack_extensions": _jsonable(_pack_ext()),
        "pack_shelf": _jsonable(packs.shelved(ROOT)),
        "pack_catalog_guides": packs.catalog_guides(),
        **{k: fn() for k, fn in pack_hooks("payload")},   # 入っているパックのデータ（learning など）
        "capacity": _jsonable(capacity(dt.date.today(), now=True)),
        "reports": _jsonable(reports(dt.date.today())),
        "retro": _jsonable({**retro(dt.date.today(), now=True), "health": plan_health()}),   # parts/33_plan_health.py
        "habits": _jsonable(habits(dt.date.today())),
        "recurring": _jsonable(load_recurring()),
        "repo_status": _jsonable(load_repo_status()),
        "folder_health": _jsonable(folder_health()),
        "sync_problem": pcsync_problem(),   # PC 間の同期が止まっているときの1行（今日の画面に出す）
        "task_sync_waiting": task_sync_waiting(),   # differences between the PCs to choose from (parts/54_task_sync.py)
        "launcher": _jsonable(load_launcher()),
        "launcher_icons": load_icons(),
        "weekly": list_weekly(),
        "weekly_facts": weekly_facts(dt.date.today()),
        "meeting_notes": meeting_notes(),
        "root": str(ROOT),
        "wsl_distro": os.environ.get("WSL_DISTRO_NAME") or None,   # 画面がパスをコピーするとき、WSL なら \\wsl.localhost\<名前>\… にする
        "bridge": _core_info(),
        "developer_profile": _profile(),   # サイドバーの下の名前とアイコン（"profile" はワークスペースの profile.yaml。上書きしない）
        "folders": [{"path": f["path"], "project": f.get("project"), "role": f.get("role") or "作業", "name": f.get("name") or Path(f["path"]).name} for f in folders],
    }
    import json
    import threading
    GEN.mkdir(parents=True, exist_ok=True)
    out = GEN / "data.js"
    # Write to a temporary file and swap it in, so the server never serves a half-written data.js
    tmp = out.with_name(f".data.js.{os.getpid()}.{threading.get_ident()}.tmp")
    tmp.write_text("// 自動生成ファイル（python3 tools/tasks.py html）。手で編集しない\nwindow.TASK_DATA = "
                   + json.dumps(payload, ensure_ascii=False, indent=1) + ";\n", encoding="utf-8")
    os.replace(tmp, out)
    _write_offline_index()
    return out


def _core_info() -> dict:
    import extensions
    import release
    i = release.info()
    return {"version": i["version"], "api_version": extensions.API_VERSION, "core": i["path"],
            "native_linux": wsl_env.native_linux(),
            "git": i["git"], "workspace": str(ROOT), "native_windows": sys.platform == "win32"}


def _file_url(p: Path) -> str:
    """Windows のブラウザから開ける file:// の URL（WSL のときは wsl.localhost 経由）。"""
    from urllib.parse import quote
    if sys.platform == "win32":
        return p.resolve().as_uri()
    distro = os.environ.get("WSL_DISTRO_NAME")
    return (f"file://wsl.localhost/{distro}" if distro else "file://") + quote(str(p))


def _write_offline_index() -> None:
    """serve を使わずに開く（表示専用）ための index.html を .bridge/ に置く。本体の app/ を参照し、data.js だけ手元のものを読む。"""
    try:
        src = (APP / "app" / "index.html").read_text(encoding="utf-8")
        html = src.replace("<head>", f'<head>\n  <base href="{_file_url(APP / "app")}/">', 1).replace(
            '<script type="module" src="data.js"></script>', f'<script src="{_file_url(GEN / "data.js")}"></script>')
        # オフラインでも、入っている標準パックの画面を同じ順序で読み込む。
        import packs
        from html import escape
        installed = [p for p in packs.enabled_packs(ROOT) if p["official"] or p.get("code_fork")]
        for key, tag, url in (("scripts", '<script defer src="{}"></script>', "/packs.js"),
                              ("styles", '<link rel="stylesheet" href="{}">', "/packs.css")):
            skin = load_ui()["skin"]   # 着せ替えは選んだものだけ
            tags = [tag.format(escape(_file_url(Path(p["dir"]) / rel), quote=True))
                    for p in installed if key == "scripts" or p["kind"] != "skin" or p["id"] == skin for rel in p[key]]
            html = html.replace(tag.format(url), "\n".join(tags))
        (GEN / "index.html").write_text("<!-- 自動生成（tasks.py html）。serve を使わずに表示だけするとき用 -->\n" + html, encoding="utf-8")
    except Exception as ex:
        sys.stderr.write(f"offline index 失敗: {ex}\n")
