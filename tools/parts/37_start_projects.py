"""Initial projects, optional work folders and the handoff to Today and Chat."""
from __future__ import annotations


def start_state():
    state = _json_load(GEN / "start.json", {})
    return state if isinstance(state, dict) else {}


def start_save_state(**patch):
    GEN.mkdir(parents=True, exist_ok=True)
    temp = GEN / "start.json.tmp"
    _json_save(temp, {**start_state(), **patch})
    temp.replace(GEN / "start.json")


def start_folder_files(raw):
    """Check only the six entry points. Never follow a link or return file contents."""
    d = work_folder_path(raw)
    folder = next((f for f in load_folders() if Path(f["path"]).resolve() == d), None)
    if folder and is_doc_folder(folder):
        raise ValueError("資料庫として登録済みです")
    files = {}
    for name in ENTRY_FILES:
        f = d / name
        if f.is_symlink() or f.exists() and not f.is_file():
            files[name] = "blocked"
        elif name == "TASKS.md":
            if f.is_file():
                try:
                    with f.open("rb") as stream:
                        generated = GEN_MARK.encode() in stream.read(8192)
                except OSError:
                    generated = False
                if not generated:
                    files[name] = "protected"
                    continue
            files[name] = "syncing" if folder and folder.get("sync_tasks") is not False else "sync"
        else:
            files[name] = "existing" if f.is_file() else "missing"
    return files


def start_enable_sync(d):
    """Change one opt-out in place, retaining comments and paths from other PCs."""
    path = DATA / "folders.yaml"
    text = path.read_text(encoding="utf-8")
    before = yaml.safe_load(text)
    rows = next(v for k, v in yaml.compose(text).value if k.value == "folders")
    for index, entry in enumerate(load_folders()):
        if Path(entry["path"]).resolve() != d:
            continue
        if entry.get("sync_tasks") is not False:
            return
        for key, value in rows.value[index].value:
            if key.value == "sync_tasks":
                updated = text[:value.start_mark.index] + "true" + text[value.end_mark.index:]
                before["folders"][index] = {**before["folders"][index], "sync_tasks": True}
                if yaml.safe_load(updated) == before:
                    path.write_text(updated, encoding="utf-8")
                    return
    raise ValueError("タスクの同期設定を変更できませんでした")


def start_create_entries(d, selected, project, made):
    """Standalone starter documents must also work with a partial selection."""
    today = dt.date.today().isoformat()
    name, goal, task = project["name"], project["goal"], project["task"]
    present = {n for n in ENTRY_FILES if n in selected or (not (d / n).is_symlink() and (d / n).is_file())}
    labels = {"CHANGELOG.md": "変更履歴", "CLAUDE.md": "作業ルール", "AGENTS.md": "AI の作業ルール",
              "STATUS.yaml": "状況と次の一手", "TASKS.md": "タスク一覧"}
    links = "".join(f"- [{label}]({n})\n" for n, label in labels.items() if n in present)
    rules = ["作業前に、依頼の目的と変更する範囲を確認する。"]
    for n, rule in [("README.md", "最初に `README.md` で目的を確認する。"),
                    ("STATUS.yaml", "作業の区切りで `STATUS.yaml` の summary・next・updated を更新する。"),
                    ("CHANGELOG.md", "変更内容は `CHANGELOG.md` に日付とともに追記する。")]:
        if n in present:
            rules.append(rule)
    if "TASKS.md" in selected or project["syncing"].get(d):
        rules.append("`TASKS.md` は DayShirube が同期する。直接編集しない。")
    common = "".join(f"- {rule}\n" for rule in rules)
    content = {
        "README.md": f"# {name}\n\n## 目的\n\n{goal or '（このプロジェクトの目的）'}\n"
                     + (f"\n## 関連資料\n\n{links}" if links else ""),
        "CHANGELOG.md": f"# {name} 変更履歴\n\n## {today}\n\n- DayShirube で作業用の資料を準備。\n",
        "CLAUDE.md": f"# {name} 作業ルール\n\n{common}",
        "AGENTS.md": f"# {name} — AI の作業ルール\n\n" +
                     ("作業前に `CLAUDE.md` を読み、フォルダの共通ルールに従う。\n" if "CLAUDE.md" in present else common),
        "STATUS.yaml": yaml.safe_dump(dict(schema=1, updated=today, summary=project["summary"] or goal or name, artifacts=[], blockers=[],
                                           next=task or "", sources=[], extra={}), allow_unicode=True, sort_keys=False),
    }
    for filename, body in content.items():
        if filename in selected:
            target = d / filename
            try:
                with target.open("x", encoding="utf-8") as stream:
                    made.append(target)
                    stream.write(body)
            except FileExistsError:
                continue


def start_projects(req):
    """Validate the whole batch before creating projects. Replays return the same handoff."""
    import onboarding_edit
    import settings

    token = req.get("request")
    if not isinstance(token, str) or not re.fullmatch(r"[\w-]{8,80}", token):
        raise ValueError("保存の識別子を確認してください")
    if token == start_state().get("request"):
        return
    groups = req.get("groups")
    if not isinstance(groups, list) or not 1 <= len(groups) <= 30:
        raise ValueError("プロジェクトを選んでください")
    projects = load_projects()
    existing = {p["id"]: p for p in projects}
    names = {p.get("name") for p in projects}
    folders = {Path(f["path"]).resolve(): f for f in load_folders()}
    people = {p.get("name") for p in load_people_doc().get("people") or []}
    seen, plan, selected = set(), [], None
    for group in groups:
        if not isinstance(group, dict) or not isinstance(group.get("folders"), list):
            raise ValueError("フォルダの指定を確認してください")
        def field(key, limit=40):
            value = str(group.get(key) or "").strip()
            if len(value) > limit or "\n" in value or "\r" in value:
                raise ValueError("入力が長すぎるか、改行が含まれています")
            return value
        name, goal, task = field("name"), field("goal", 200), field("task", 120)
        due, deadline, pid = field("due"), field("deadline"), field("project", 100)
        for date in (due, deadline):
            if date:
                try:
                    if dt.date.fromisoformat(date).isoformat() != date:
                        raise ValueError
                except ValueError:
                    raise ValueError("日付を確認してください") from None
        if deadline and not task:
            raise ValueError("期限を設定するタスクを入力してください")
        if pid:
            if pid not in existing or any(x["project"] == pid for x in plan):
                raise ValueError("登録済みのプロジェクトを確認してください")
            name = existing[pid]["name"]
            prefix = None
        else:
            if not name or name in names:
                raise ValueError("新しいプロジェクトには重複しない名前を入力してください")
            names.add(name)
            pid, prefix = onboarding_edit._next_id(projects)
            if (PROJECTS / f"{pid}.yaml").exists():
                raise ValueError("プロジェクトの保存先を確認してください")
            projects.append({"id": pid, "prefix": prefix})
        choices = group.get("entries", {})
        if not isinstance(choices, dict) or any(k not in group["folders"] for k in choices):
            raise ValueError("資料を作るフォルダを確認してください")
        paths, entries, syncing = [], {}, {}
        for raw in group["folders"]:
            if not isinstance(raw, str):
                raise ValueError("フォルダを選んでください")
            d = work_folder_path(raw)
            if d in seen or d in folders and (is_doc_folder(folders[d]) or folders[d].get("project") != pid):
                raise ValueError(f"登録先が重複しています: {d}")
            selected_files = choices.get(raw, [])
            if not isinstance(selected_files, list) or any(not isinstance(n, str) or n not in ENTRY_FILES for n in selected_files):
                raise ValueError("作成するファイルを確認してください")
            entries[d] = set(selected_files)
            syncing[d] = d in folders and folders[d].get("sync_tasks") is not False
            if "TASKS.md" in entries[d] and start_folder_files(raw)["TASKS.md"] in ("protected", "blocked"):
                raise ValueError(f"既存の TASKS.md を保護しました。同期を外して保存してください: {d}")
            seen.add(d)
            paths.append(d)
            if raw == req.get("place"):
                selected = str(d)
        plan.append(dict(project=pid, prefix=prefix, name=name, summary=field("summary", 200), goal=goal, due=due, paths=paths, entries=entries, syncing=syncing,
                         task=task, deadline=deadline, member=field("member")))
    if seen and not selected:
        raise ValueError("最初に開くフォルダを選んでください")

    # Restore only the files touched by this request if any write or task check fails.
    before, made, items = {}, [], []
    def remember(path):
        before.setdefault(path, path.read_bytes() if path.exists() else None)
    try:
        remember(DATA / "folders.yaml")
        for p in plan:
            pid = p["project"]
            path = PROJECTS / (f"{pid}.yaml" if p["prefix"] else existing[pid]["_file"])
            remember(path)
            if p["prefix"]:
                new_project(pid, p["prefix"], p["name"], p["goal"])
                if p["summary"]:
                    settings.set_value(path, ["notes"], settings.q(p["summary"]))
                if p["due"]:
                    settings.set_value(path, ["due"], p["due"])
                if p["member"]:
                    if p["member"] not in people:
                        remember(DATA / "people.yaml")
                        onboarding_edit.add_person(DATA, {"name": p["member"]})
                        people.add(p["member"])
                    settings.set_value(path, ["members"], onboarding_edit._flow([p["member"]]))
            tid = ""
            if p["task"]:
                tid = add_task({"project": pid, "title": p["task"], "next_action": p["task"], "due": p["deadline"]})["id"]
            for d in p["paths"]:
                enable = "TASKS.md" in p["entries"][d]
                if d not in folders:
                    append_folder({"path": str(d), "project": pid, "role": "作業", "sync_tasks": enable or req.get("sync") is True})
                elif enable:
                    start_enable_sync(d)
                if p["entries"][d] - {"TASKS.md"}:
                    start_create_entries(d, p["entries"][d], p, made)
            items.append({"project": pid, "task": tid, "folders": list(map(str, p["paths"]))})
        if req.get("scaffold") is True:
            for p in plan:
                for d in p["paths"]:
                    if d not in folders:
                        new_folder(str(d), p["project"], d.name, created=made)
        start_save_state(request=token, first_day="", items=items, place=selected or "", deferred=False, day=dt.date.today().isoformat())
    except (Exception, SystemExit) as exc:
        for path in reversed(made):
            path.unlink(missing_ok=True)
        for path, content in before.items():
            if content is None:
                path.unlink(missing_ok=True)
            elif not path.exists() or path.read_bytes() != content:
                path.write_bytes(content)
        raise ValueError(str(exc)) from exc
