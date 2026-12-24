# Part of tasks.py: looking after the backlog. The rules and the saved suggestions are in tools/backlog_review.py.
#
# Does not run on its own. tasks.py loads the parts in order into one namespace (docs/code-structure.md).
from __future__ import annotations

GROOM_TAG = "バックログの手入れ"


def backlog_payload(projects: list[dict]) -> dict:
    """For the board: open suggestions, and how many old tasks have none yet."""
    import backlog_review
    state = backlog_review.load(DATA)
    items = backlog_review.pending(projects, state)
    have = {x["id"] for x in items}
    old = [x for x in backlog_review.candidates(projects, state["kept"], dt.date.today()) if x["task"]["id"] not in have]
    return {"items": items, "old": len(old)}


def backlog_routine() -> dict:
    """The core's item in Settings > Automatic. Nothing starts while suggestions wait for the person."""
    import backlog_review

    def needed() -> bool:
        now = backlog_payload(load_projects())
        return bool(now["old"]) and not now["items"]
    return {**backlog_review.ITEM, "needed": needed}


def backlog_apply(choices) -> dict:
    """Apply what the person chose: [{id, action}] (POST /api/task action=backlog). All or nothing, with one undo."""
    import backlog_review
    if not isinstance(choices, list) or not choices or not all(isinstance(c, dict) and c.get("action") in backlog_review.ACTIONS for c in choices):
        raise ValueError("手入れの選び方が不正です")
    projects, state = load_projects(), backlog_review.load(DATA)
    items = {x["id"]: x for x in backlog_review.pending(projects, state)}
    ids = [str(c.get("id")) for c in choices]
    if len(set(ids)) != len(ids) or any(i not in items for i in ids):
        raise ValueError("案が変わりました。ボードを開き直して選んでください")
    if sum(c["action"] == "next" for c in choices) > backlog_review.slots(projects):
        raise ValueError(f"「次にやる」に選べるのは{backlog_review.NEXT_MAX}件までです。先に1件をバックログへ戻してください")
    files, tokens, today = {}, [], dt.date.today().isoformat()
    for tid in ids:
        p, _ = _task_and_project(tid)
        path = PROJECTS / p["_file"]
        files.setdefault(path, path.read_text(encoding="utf-8"))
    try:
        for tid, action in zip(ids, (c["action"] for c in choices)):
            item, done = items[tid], []
            if action == "next":
                fields = {"next_up": True}
                if item.get("next_action"):
                    fields["next_action"] = item["next_action"]
                done = [update_task(tid, fields)]
            elif action == "split":
                if not item.get("parts"):
                    raise ValueError(f"{tid}: 分ける案がありません")
                p, _ = _task_and_project(tid)
                done = [add_task({"project": p["id"], "parent": tid, "note": f"{SCREEN_TAG} {tid} を分けて追加（{GROOM_TAG}）", **part}) for part in item["parts"]]
            elif action in ("done", "drop"):
                done = [set_status(tid, "dropped" if action == "drop" else "done", note=GROOM_TAG)]
            else:
                state["kept"][tid] = today
            tokens += [r["undo"] for r in done if r.get("undo")]
        state["items"] = [x for x in state["items"] if x["id"] not in ids]
        # Only what still holds a task back; old marks would pile up.
        state["kept"] = {k: v for k, v in state["kept"].items() if (to_date(v) or dt.date.min) > dt.date.today() - dt.timedelta(days=backlog_review.KEEP_DAYS)}
        backlog_review.save(DATA, state)
    except Exception:
        for path, before in files.items():
            _replace_task_file(path, before)
        raise
    finally:
        for token in tokens:
            _UNDO.pop(token, None)
    changed = [(path, before, path.read_text(encoding="utf-8")) for path, before in files.items()]
    changed = [c for c in changed if c[1] != c[2]]
    token = f"backlog:{dt.datetime.now().timestamp()}" if changed else None
    if token:
        _UNDO[token] = changed
    return {"id": f"{len(ids)}件", "done": ids, "undo": token}


def _backlog_material() -> str:
    import backlog_review
    projects, state = load_projects(), backlog_review.load(DATA)
    waiting = {x["id"] for x in backlog_review.pending(projects, state)}
    rows = [x for x in backlog_review.candidates(projects, state["kept"], dt.date.today()) if x["task"]["id"] not in waiting]
    out = [f"# {backlog_review.OLD_DAYS}日以上触っていないバックログ（{len(rows)}件。「次にやる」の空き {backlog_review.slots(projects)}件）"]
    if waiting:
        out.append(f"選ぶのを待っている案が {len(waiting)}件あります（{'、'.join(sorted(waiting))}）。")
    if not rows:
        return "\n".join([*out, "手入れが要るタスクはありません。案は作らずに終えてください。"])
    for x in rows[:backlog_review.MAX_ITEMS]:
        t, p = x["task"], x["project"]
        out += ["", f"## {t['id']}「{_one_line(t.get('title'))}」（{x['days']}日前）", f"- 大枠: {p.get('name')}" + (f" / 親: {t['parent']}" if t.get("parent") else "")]
        out += [f"- {name}: {_one_line(t.get(key))[:300]}" for name, key in (("次の一手", "next_action"), ("再開メモ", "resume_note")) if t.get(key)]
        out += [f"- 記録 {row.get('date')}: {_one_line(row.get('note'))[:200]}" for row in (t.get("log") or [])[-4:] if isinstance(row, dict)]
    if len(rows) > backlog_review.MAX_ITEMS:
        out += ["", f"ほか {len(rows) - backlog_review.MAX_ITEMS}件は次の回に出します。"]
    return "\n".join([*out, "", backlog_review.GUIDE])


def backlog_cli(args: list[str]) -> int:
    """backlog: old tasks and how to look after them. backlog propose --from <file>: save suggestions for the board."""
    import json
    import backlog_review
    if not args:
        print(_backlog_material())
        return 0
    source = _option(args, "--from")
    if args[0] != "propose" or not source:
        print("使い方: tasks.py backlog ／ tasks.py backlog propose --from <JSON のファイル。- なら標準入力>")
        return 1
    try:
        value = json.loads(sys.stdin.read() if source == "-" else Path(source).read_text(encoding="utf-8"))
        with worklog_lock():
            projects, state = load_projects(), backlog_review.load(DATA)
            rows = backlog_review.checked(value, projects)
            new = {x["id"] for x in rows}
            state["items"] = [x for x in backlog_review.pending(projects, state) if x["id"] not in new] + rows
            state["at"] = dt.datetime.now().isoformat(timespec="seconds")
            backlog_review.save(DATA, state)
            build_app()
    except (OSError, ValueError) as ex:
        print(f"手入れ案: 保存できませんでした（{ex}）", file=sys.stderr)
        return 1
    print(f"手入れ案: {len(rows)}件を保存しました。ボードのバックログで選べます（タスクはまだ変えていません）")
    return 0
