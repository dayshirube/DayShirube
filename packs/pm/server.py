# プロジェクト管理パックのサーバーの処理: タスクの開始日・担当・カテゴリ・マイルストーン・親、コメント、
# 大枠ごとのマイルストーンとカテゴリ・課題の型（data/pm.yaml）。
#
# 単独では動かない。tasks.py が parts の後に同じ名前空間へ読み込む（docs/packs.md）。
from __future__ import annotations

import json

PM_FILE = DATA / "pm.yaml"
PM_TAG = "[画面]"
PM_COMMENT = "[コメント]"
PM_FIELDS = {"start": "開始日", "assignee": "担当", "category": "カテゴリ", "milestone": "マイルストーン", "parent": "親",
             "depends_on": "前提課題"}
PM_DEFAULT_TEMPLATES = [
    {"name": "作業", "priority": "mid", "requirements": []},
    {"name": "不具合", "priority": "high", "category": "不具合",
     "requirements": ["再現の手順", "期待する動き", "実際の動き", "起きる環境"]},
    {"name": "依頼", "priority": "mid", "category": "依頼",
     "requirements": ["依頼の背景", "やってほしいこと", "いつまでに", "完了の条件"]},
    {"name": "調査", "priority": "mid", "category": "調査",
     "requirements": ["調べること", "分かったら決めること", "期限"]},
    {"name": "イベントの準備", "priority": "mid", "category": "イベント",
     "requirements": ["開催日", "場所", "対象・人数", "準備の担当"]},
]
PM_HEADER = """# プロジェクト管理パックの設定（画面とコマンドから書き換えるので、コメントはこの見出し以外残らない）
# projects.<大枠の id>.milestones: [{id, title, date, done}]  / categories: [名前]
# templates: 課題の型 [{name, priority, category, requirements: [...]}]（requirements が「要求・完了条件」に入る）
"""


def load_pm() -> dict:
    doc = (yaml.safe_load(PM_FILE.read_text(encoding="utf-8")) or {}) if PM_FILE.exists() else {}
    projects = doc.get("projects") or {}
    for v in projects.values():
        v.setdefault("milestones", [])
        v.setdefault("categories", [])
    return {"projects": projects, "templates": doc.get("templates") or PM_DEFAULT_TEMPLATES}


def save_pm(doc: dict) -> None:
    body = yaml.dump({"projects": doc["projects"], "templates": doc["templates"]}, allow_unicode=True,
                     sort_keys=False, default_flow_style=False, width=4096)
    yaml.safe_load(body)
    PM_FILE.write_text(PM_HEADER + body, encoding="utf-8")


def _pm_value(key: str, v):
    """項目ごとに値を確かめて、YAML に書く形と、log に出す形を返す（None は消す）。"""
    if key == "depends_on":
        ids = _pm_dependency_ids(v)
        return json.dumps(ids), "、".join(ids) or "なし"
    if v in (None, ""):
        return None, "なし"
    if key == "start":
        d = to_date(v)
        if not d:
            raise ValueError(f"開始日が不正: {v}")
        return d.isoformat(), d.isoformat()
    if key == "parent":
        if not BY_TASK_ID().get(v):
            raise KeyError(f"親のタスクが見つからない: {v}")
        return _yaml_str(v), v
    s = " ".join(str(v).split())[:80]
    return _yaml_str(s), s


def BY_TASK_ID() -> dict:
    return {t.get("id"): t for p in load_projects() for t in p["tasks"]}


def _pm_dependency_ids(value) -> list[str]:
    if value is None:
        return []
    if isinstance(value, str):
        value = re.split(r"[\s,、，]+", value.strip())
    if not isinstance(value, list) or any(not isinstance(item, str) for item in value):
        raise ValueError("前提課題は課題IDの一覧で指定してください")
    return list(dict.fromkeys(item.strip().upper() for item in value if item.strip()))


def _pm_check_dependencies(task_id: str, ids: list[str], tasks: dict) -> None:
    for item in ids:
        if item not in tasks:
            raise ValueError(f"前提課題が見つかりません: {item}")
    seen = set()
    pending = list(ids)
    while pending:
        current = pending.pop()
        if current == task_id:
            raise ValueError("前提課題が循環するため保存できません")
        if current not in seen and current in tasks:
            seen.add(current)
            pending.extend(_pm_dependency_ids(tasks[current].get("depends_on")))


def pm_set_fields(task_id: str, fields: dict) -> dict:
    """課題の項目を書き換え、変えた点を log に残す。"""
    with worklog_lock():
        return _pm_set_fields(task_id, fields)


def _pm_set_fields(task_id: str, fields: dict) -> dict:
    p, old = _task_and_project(task_id)
    if "depends_on" in fields:
        ids = _pm_dependency_ids(fields["depends_on"])
        if ids:
            _pm_check_dependencies(task_id, ids, BY_TASK_ID())
    if fields.get("parent"):
        tasks = BY_TASK_ID()
        cur = fields["parent"]
        while cur:   # 自分や子孫を親にしない
            if cur == task_id:
                raise ValueError("自分か子孫を親にはできません")
            cur = (tasks.get(cur) or {}).get("parent")
    path = PROJECTS / p["_file"]
    before = path.read_text(encoding="utf-8")
    lines = before.split("\n")
    s, e, ind = _find_task_block(lines, task_id)
    changes, expected = [], {}
    norm = lambda x: x.isoformat() if hasattr(x, "isoformat") else (str(x) if x not in (None, "") else None)
    for key, label in PM_FIELDS.items():
        if key not in fields:
            continue
        out, shown = _pm_value(key, fields[key])
        prev = (old.get(key) or []) if key == "depends_on" else old.get(key)
        expected[key] = norm(yaml.safe_load(out) if out is not None else None)
        if expected[key] == norm(prev):
            continue
        e += _set_field(lines, s, e, ind, key, out) if out is not None else _del_field(lines, s, e, ind, key)
        previous = "、".join(_pm_dependency_ids(prev)) if key == "depends_on" else norm(prev)
        changes.append(f"{label} {previous or 'なし'} → {shown}")
    if not changes:
        return {"id": task_id, "changed": []}
    _log_append(lines, s, e, ind, dt.date.today().isoformat(), f"{PM_TAG} " + "、".join(changes))
    after = "\n".join(lines)
    got = next(t for t in yaml.safe_load(after)["tasks"] if t.get("id") == task_id)
    for key, value in expected.items():
        if norm(got.get(key)) != value:
            raise RuntimeError(f"書き換えの検証に失敗（{key}）")
    return {"id": task_id, "changed": changes, "undo": _save_checked(path, before, after, task_id)}


def pm_comment(task_id: str, text: str, author: str = "") -> dict:
    """コメントを log に `[コメント] 名前: 本文` で足す（複数行は1行にまとめる）。"""
    body = " ".join(str(text or "").split())
    if not body:
        raise ValueError("コメントが空")
    p, _ = _task_and_project(task_id)
    path = PROJECTS / p["_file"]
    before = path.read_text(encoding="utf-8")
    lines = before.split("\n")
    s, e, ind = _find_task_block(lines, task_id)
    who = " ".join(str(author or "").split())[:40]
    today = dt.date.today().isoformat()
    _log_append(lines, s, e, ind, today, f"{PM_COMMENT} {who + ': ' if who else ''}{body}")
    s, e, ind = _find_task_block(lines, task_id)
    _set_field(lines, s, e, ind, "last_touched", today)
    return {"id": task_id, "undo": _save_checked(path, before, "\n".join(lines), task_id)}


def pm_add(req: dict) -> dict:
    """課題を足す（型を選ぶと、優先度・カテゴリ・要求の見出しが入る）。"""
    doc = load_pm()
    tpl = next((x for x in doc["templates"] if x.get("name") == req.get("template")), None) or {}
    r = add_task({"project": req.get("project"), "title": req.get("title"), "priority": req.get("priority") or tpl.get("priority") or "mid",
                  "due": req.get("due"), "estimate_h": req.get("estimate_h"), "next_action": req.get("next_action"),
                  "note": f"{PM_TAG} 課題を追加" + (f"（型: {tpl['name']}）" if tpl.get("name") else "")})
    fields = {k: req.get(k) for k in ("start", "assignee", "milestone", "parent") if req.get(k)}
    if tpl.get("category") or req.get("category"):
        fields["category"] = req.get("category") or tpl.get("category")
    if fields:
        pm_set_fields(r["id"], fields)
    reqs = [x for x in tpl.get("requirements") or [] if x]
    if reqs:
        p, _ = _task_and_project(r["id"])
        path = PROJECTS / p["_file"]
        before = path.read_text(encoding="utf-8")
        lines = before.split("\n")
        s, e, ind = _find_task_block(lines, r["id"])
        e += _set_field(lines, s, e, ind, "requirements", json.dumps([f"{x}: " for x in reqs], ensure_ascii=False))
        _save_checked(path, before, "\n".join(lines), r["id"])
    return r


def pm_save_project(pid: str, milestones=None, categories=None) -> dict:
    if not any(p.get("id") == pid for p in load_projects()):
        raise KeyError(f"大枠が見つからない: {pid}")
    doc = load_pm()
    cur = doc["projects"].setdefault(pid, {"milestones": [], "categories": []})
    if milestones is not None:
        out = []
        for m in milestones:
            title = " ".join(str(m.get("title") or "").split())
            if not title:
                continue
            d = to_date(m.get("date"))
            out.append({"id": str(m.get("id") or f"M{len(out) + 1}"), "title": title,
                        "date": d.isoformat() if d else None, "done": bool(m.get("done"))})
        cur["milestones"] = out
    if categories is not None:
        cur["categories"] = [c for c in dict.fromkeys(" ".join(str(x).split()) for x in categories) if c]
    save_pm(doc)
    return cur


# ---------- Wiki（プロジェクトの資料ページ） ----------
# 置き場は、その大枠の作業フォルダの docs/wiki/（無ければワークスペースの wiki/<大枠>/）。中身はふつうの Markdown なので、
# 資料の画面でそのまま読める・直せる（図・HTML・draw.io・Mermaid の埋め込みも同じ）。
WIKI_TEMPLATES = {
    "空のページ": "",
    "仕様・設計": "## 目的\n\n## 決めたこと\n\n## 画面・動き\n\n## 決めていないこと\n\n## 関連する課題\n\n",
    "議事録": "- 日時: {date}\n- 参加: \n\n## 決まったこと\n\n## 宿題（担当・期限）\n\n## 次回に回すこと\n\n",
    "手順書": "## この手順でできること\n\n## 前に用意するもの\n\n## 手順\n\n1. \n\n## うまくいかないとき\n\n",
    "決定の記録": "- 日付: {date}\n- 決めた人: \n\n## 決めたこと\n\n## 理由\n\n## ほかに考えた案\n\n## 影響する課題\n\n",
}
WIKI_TASK_RE = re.compile(r"\b[A-Z][A-Z0-9]+-\d+\b")


def wiki_root(pid: str) -> Path:
    if not any(p.get("id") == pid for p in load_projects()):
        raise KeyError(f"大枠が見つからない: {pid}")
    folder = next((Path(f["path"]) for f in work_folders() if f.get("project") == pid and Path(f["path"]).exists()), None)
    return (folder / "docs" / "wiki") if folder else (ROOT / "wiki" / pid)


def _wiki_title(text: str, fallback: str) -> str:
    m = re.search(r"^#\s+(.+)$", text, re.M)
    return m.group(1).strip() if m else fallback


def wiki_list(pids: list[str] | None = None) -> dict:
    """大枠ごとの Wiki のページ（タイトル・更新日・冒頭・出てくる課題の ID）"""
    out = []
    known = {t.get("id") for p in load_projects() for t in p["tasks"]}
    for p in load_projects():
        if pids and p["id"] not in pids:
            continue
        root = wiki_root(p["id"])
        pages = []
        if root.is_dir():
            for f in sorted(root.rglob("*.md")):
                rel = f.relative_to(root)
                if any(x.startswith(".") for x in rel.parts):
                    continue
                text = f.read_text(encoding="utf-8", errors="replace")
                body = [l.strip() for l in text.split("\n") if l.strip() and not l.startswith(("#", ">", "---"))]   # 見出し・引用（最終更新）・区切りは冒頭に使わない
                pages.append({"path": str(f), "rel": str(rel), "title": _wiki_title(text, f.stem), "home": rel.name == "README.md" and len(rel.parts) == 1,
                              "folder": str(rel.parent) if str(rel.parent) != "." else "",
                              "mtime": dt.datetime.fromtimestamp(f.stat().st_mtime).strftime("%Y-%m-%d"),
                              "snippet": (body[0] if body else "")[:120], "tasks": sorted(set(WIKI_TASK_RE.findall(text)) & known)})
        out.append({"project": p["id"], "root": str(root), "exists": root.is_dir(), "pages": pages})
    return {"projects": out, "templates": list(WIKI_TEMPLATES)}


def _wiki_slug(title: str) -> str:
    s = re.sub(r"[\\/:*?\"<>|#\s]+", "-", title.strip()).strip("-.")
    return s[:60] or "page"


def wiki_new(pid: str, title: str, template: str = "空のページ", folder: str = "") -> dict:
    """ページを作る（最初の1枚のときは、ホーム README.md も作る）。作ったファイルのパスを返す。"""
    title = " ".join(str(title or "").split())
    if not title:
        raise ValueError("ページの名前が空")
    root = wiki_root(pid).resolve()
    sub = Path(*[_wiki_slug(x) for x in str(folder or "").split("/") if x.strip()]) if folder else Path()
    d = (root / sub).resolve()
    if root not in [d, *d.parents]:
        raise PermissionError("Wiki の外には作れません")
    d.mkdir(parents=True, exist_ok=True)
    today = dt.date.today().isoformat()
    pname = next(p.get("name") or pid for p in load_projects() if p["id"] == pid)
    home = root / "README.md"
    if not home.exists():
        home.write_text(f"# {pname} の Wiki\n\nこのプロジェクトの資料の入口です。ページはこのフォルダに Markdown で置きます。\n\n## ページ\n\n", encoding="utf-8")
    f = d / f"{_wiki_slug(title)}.md"
    n = 2
    while f.exists():
        f = d / f"{_wiki_slug(title)}-{n}.md"
        n += 1
    body = WIKI_TEMPLATES.get(template, "").replace("{date}", today)
    f.write_text(f"# {title}\n\n> 最終更新: {today}\n\n{body}", encoding="utf-8")
    rel = f.relative_to(root)
    if f != home:   # ホームの「ページ」に1行足す
        txt = home.read_text(encoding="utf-8")
        line = f"- [{title}]({rel.as_posix()})"
        if line not in txt:
            base = txt.rstrip("\n")
            home.write_text(base + ("\n\n" if base.split("\n")[-1].startswith("#") else "\n") + line + "\n", encoding="utf-8")
    return {"path": str(f), "rel": str(rel)}


def pm_action(req: dict) -> dict:
    act = req.get("action")
    if act == "fields":
        return pm_set_fields(req["id"], req.get("fields") or {})
    if act == "comment":
        return pm_comment(req["id"], req.get("text"), req.get("author") or "")
    if act == "add":
        return pm_add(req)
    if act == "wiki_new":
        return wiki_new(req["project"], req.get("title"), req.get("template") or "空のページ", req.get("folder") or "")
    if act == "project":
        return pm_save_project(req["project"], req.get("milestones"), req.get("categories"))
    raise ValueError(f"不明な操作: {act}")


def _pm_post(req: dict) -> dict:
    """POST /api/pm（画面のプロジェクト管理の操作。取り消しは本体の undo）"""
    if req.get("undo") and not isinstance(req.get("undo"), bool):
        res, msg = undo(req["undo"], req.get("fallback")), "画面: 直前の変更を元に戻す"
    else:
        res, msg = pm_action(req), f"画面: プロジェクト {req.get('id') or req.get('project') or ''} {req.get('action')}"
    refresh_outputs()
    backup(msg)
    return {"result": res, "data": app_payload()}


def _pm_cli(argv: list[str]) -> int:
    """tasks.py pm <操作> …（AI が使う）
    pm show [大枠]                                  マイルストーンとカテゴリ
    pm set <タスクID> key=値 …                       start / assignee / category / milestone / parent / depends_on（空で消す）
    pm comment <タスクID> "<本文>" [--author 名前]
    pm milestone <大枠> "<名前>" <YYYY-MM-DD>         マイルストーンを足す
    pm add <大枠> "<件名>" [--template 型] [key=値 …]
    pm wiki [大枠]                                   Wiki のページの一覧（置き場・出てくる課題）
    pm wiki-new <大枠> "<ページ名>" [--template 仕様・設計|議事録|手順書|決定の記録] [--folder 下のフォルダ]"""
    argv = argv[2:]   # tasks.py pm <操作> …
    if not argv:
        print(_pm_cli.__doc__)
        return 1
    cmd, rest = argv[0], argv[1:]
    try:
        if cmd == "show":
            doc = load_pm()
            for pid, v in doc["projects"].items():
                if rest and pid != rest[0]:
                    continue
                print(f"[{pid}] カテゴリ: {'・'.join(v['categories']) or '-'}")
                for m in v["milestones"]:
                    print(f"  {'✓' if m.get('done') else '・'} {m.get('date') or '日付未定'} {m['title']}（{m['id']}）")
            print("型: " + "・".join(t["name"] for t in doc["templates"]))
            return 0
        if cmd == "set":
            r = pm_set_fields(rest[0], dict(x.split("=", 1) for x in rest[1:]))
            print("変更: " + ("、".join(r["changed"]) or "なし"))
        elif cmd == "comment":
            author = rest[rest.index("--author") + 1] if "--author" in rest else ""
            pm_comment(rest[0], rest[1], author)
            print("コメントを足しました")
        elif cmd == "milestone":
            doc = load_pm()
            ms = doc["projects"].get(rest[0], {}).get("milestones", [])
            pm_save_project(rest[0], milestones=[*ms, {"id": f"M{len(ms) + 1}", "title": rest[1], "date": rest[2] if len(rest) > 2 else None}])
            print("マイルストーンを足しました")
        elif cmd == "wiki":
            for x in wiki_list(rest[:1] or None)["projects"]:
                if not x["pages"] and rest[:1] != [x["project"]]:
                    continue
                print(f"[{x['project']}] {x['root']}")
                for pg in x["pages"]:
                    print(f"  {pg['rel']}  {pg['title']}（{pg['mtime']}）" + (f"  課題: {' '.join(pg['tasks'])}" if pg["tasks"] else ""))
            return 0
        elif cmd == "wiki-new":
            tpl = rest[rest.index("--template") + 1] if "--template" in rest else "空のページ"
            fd = rest[rest.index("--folder") + 1] if "--folder" in rest else ""
            r = wiki_new(rest[0], rest[1], tpl, fd)
            print(f"作りました: {r['path']}")
            return 0
        elif cmd == "add":
            tpl = rest[rest.index("--template") + 1] if "--template" in rest else None
            kv = dict(x.split("=", 1) for x in rest[2:] if "=" in x)
            r = pm_add({"project": rest[0], "title": rest[1], "template": tpl, **kv})
            print(f"足しました: {r['id']}")
        else:
            print(_pm_cli.__doc__)
            return 1
    except (KeyError, ValueError, RuntimeError, IndexError, PermissionError) as ex:
        print(f"エラー: {ex}")
        return 1
    refresh_outputs()
    backup(f"pm {cmd}")
    return 0


def _pm_check(errors: list, warnings: list) -> None:
    if not PM_FILE.exists():
        return
    pids = {p["id"] for p in load_projects()}
    for pid in load_pm()["projects"]:
        if pid not in pids:
            warnings.append(f"pm.yaml: 不明な大枠 {pid}")


pack_register(
    "pm",
    payload={"pm": load_pm},
    get={"/api/pm/wiki": lambda q: wiki_list([x for x in (q.get("project") or [""])[0].split(",") if x] or None)},
    post={"/api/pm": _pm_post},
    cli={"pm": _pm_cli},
    check=[_pm_check],
)
