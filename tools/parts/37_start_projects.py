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
        paths = []
        for raw in group["folders"]:
            if not isinstance(raw, str):
                raise ValueError("フォルダを選んでください")
            d = work_folder_path(raw)
            if d in seen or d in folders and (is_doc_folder(folders[d]) or folders[d].get("project") != pid):
                raise ValueError(f"登録先が重複しています: {d}")
            seen.add(d)
            paths.append(d)
            if raw == req.get("place"):
                selected = str(d)
        plan.append(dict(project=pid, prefix=prefix, name=name, goal=goal, due=due, paths=paths,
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
                if d not in folders:
                    append_folder({"path": str(d), "project": pid, "role": "作業", "sync_tasks": req.get("sync") is True})
            items.append({"project": pid, "task": tid, "folders": list(map(str, p["paths"]))})
        if req.get("scaffold") is True:
            for p in plan:
                for d in p["paths"]:
                    if d not in folders:
                        new_folder(str(d), p["project"], d.name, created=made)
        start_save_state(request=token, items=items, place=selected or "", deferred=False, day=dt.date.today().isoformat())
    except (Exception, SystemExit) as exc:
        for path in reversed(made):
            path.unlink(missing_ok=True)
        for path, content in before.items():
            if content is None:
                path.unlink(missing_ok=True)
            elif not path.exists() or path.read_bytes() != content:
                path.write_bytes(content)
        raise ValueError(str(exc)) from exc
