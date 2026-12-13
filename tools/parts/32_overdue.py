# Part of tasks.py: overdue triage (suggest new dates, apply them in one go, undo in one go).
#
# Not standalone. tasks.py loads the parts in number order into one namespace.
# The rules live in tools/overdue.py; this file reads the tasks and writes the changes.
from __future__ import annotations

TRIAGE_TAG = "期限超過の振り分け"


def overdue_list(today: dt.date | None = None) -> dict:
    """Open tasks past their due date with a suggestion each (GET /api/overdue)."""
    import overdue
    today = today or dt.date.today()
    projects = load_projects()
    idx = task_index(projects)
    rows = []
    for p, t in iter_tasks(projects):
        touched = [to_date(t.get("last_touched"))] + [to_date(k.get("last_touched")) for k in children_of(t["id"], idx)]
        rows.append((p, t, max([d for d in touched if d], default=None)))
    return overdue.items(rows, today=today, hol=holidays(load_profile()))


def overdue_apply(ops: list, req_marker: str | None = None, skip: set | None = None) -> dict:
    """Apply [{id, action, due, target}] (POST /api/task action=triage). One undo token for all of it.
    req_marker goes on each task's last write; tasks in skip were already done by an earlier send."""
    import overdue
    ops = overdue.validate(ops)
    skip = skip or set()
    if all(op["id"] in skip for op in ops):
        return {"id": f"{len(ops)}件", "done": [op["id"] for op in ops], "undo": None, "replayed": True}
    files = {}
    for op in ops:
        p, _ = _task_and_project(op["id"])
        path = PROJECTS / p["_file"]
        files.setdefault(path, path.read_text(encoding="utf-8"))
    done, tokens = [], []
    try:
        for op in ops:
            act, tid = op["action"], op["id"]
            if tid in skip:
                done.append(tid)
                continue
            if act in ("done", "dropped"):
                res = set_status(tid, act, note=TRIAGE_TAG, req_marker=req_marker)
            else:
                fields = {"due": op["due"] if act in ("date", "nudge") else None}
                if op["target"] is not None:
                    fields["due_type"] = "target" if op["target"] else None
                res = update_task(tid, fields, None if act == "nudge" else req_marker)
                if act == "nudge":   # the nudge always writes, so it carries the marker as the task's last write
                    tokens.append(res.get("undo"))
                    res = nudge_task(tid, req_marker)
            if res.get("undo"):
                tokens.append(res["undo"])
            done.append(tid)
    except Exception:
        for path, before in files.items():   # all or nothing
            _replace_task_file(path, before)
        raise
    finally:
        for tok in tokens:
            _UNDO.pop(tok, None)
    changed = [(path, before, path.read_text(encoding="utf-8")) for path, before in files.items()]
    token = f"triage:{dt.datetime.now().timestamp()}"
    _UNDO[token] = [c for c in changed if c[1] != c[2]]
    return {"id": f"{len(done)}件", "done": done, "undo": token}


OVERDUE_LABEL = {"today": "今日", "tomorrow": "明日", "friday": "今週の金曜", "monday": "来週の月曜", "nudge": "催促して延ばす",
                 "none": "期限なし", "done": "完了", "dropped": "中止", "keep": "そのまま"}


def overdue_ops(spec: list[str], res: dict) -> list[dict]:
    """CLI words -> triage items. "ID=choice[:target|:promise]"; choice "suggest" (or empty) takes the suggestion."""
    by = {x["id"]: x for x in res["items"]}
    ops = []
    for word in spec:
        tid, _, rest = word.partition("=")
        if tid not in by:
            raise ValueError(f"期限を過ぎたタスクではない: {tid}")
        x = by[tid]
        choice, _, kind = rest.partition(":")
        choice = choice or "suggest"
        if choice == "suggest":
            choice = x["suggest"]["choice"]
        target = {"target": True, "promise": False, "": None}.get(kind)
        if target is None and kind:
            raise ValueError(f"{tid}: 種類は target か promise")
        if target == x["target"]:
            target = None
        op = {"id": tid, "target": target}
        if choice == "keep":
            if target is None:
                continue
            op.update(action="date", due=x["due"])
        elif choice in ("none", "done", "dropped"):
            op["action"] = choice
        elif choice == "nudge":
            op.update(action="nudge", due=res["dates"]["nudge"])
        elif choice in res["dates"]:
            op.update(action="date", due=res["dates"][choice])
        else:
            op.update(action="date", due=dt.date.fromisoformat(choice).isoformat())
        ops.append(op)
    return ops


def overdue_cli(args: list[str]) -> int:
    res = overdue_list()
    if args[:1] == ["apply"]:
        spec = [x["id"] for x in res["items"]] if args[1:] == ["--all"] else args[1:]
        ops = overdue_ops(spec, res)
        if not ops:
            print("変更なし")
            return 0
        out = overdue_apply(ops)
        refresh_outputs()
        print(f"{len(out['done'])}件を振り分けた: " + "、".join(out["done"]))
        return 0
    if args:
        print("使い方: tasks.py overdue [apply ID=choice[:target|:promise] ... | apply --all]")
        return 2
    if not res["items"]:
        print("期限を過ぎたタスクはありません")
        return 0
    print(f"期限超過 {res['promise']}件・目安を過ぎた {res['target']}件（日付: " +
          "、".join(f"{OVERDUE_LABEL[k]} {v}" for k, v in res["dates"].items()) + "）")
    for x in res["items"]:
        s = x["suggest"]
        warn = f" ⚠{x['postponed']}回延期" if x["postponed"] >= 2 else ""
        print(f"- {x['id']} {x['title']}（{'目安' if x['target'] else '期限'} {x['due']}・{x['over_bd']}営業日超過{warn}）"
              f" → 案: {OVERDUE_LABEL[s['choice']]}{' ' + s['due'] if s['due'] else ''}（{s['reason']}）")
    return 0
