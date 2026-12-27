"""Local action templates, run receipts and the fixed offline weekly report."""
import datetime as dt
import json
import re
import secrets
import threading
from pathlib import Path

import yaml
import secrets_vault

LOCK = threading.RLock()
WEEKLY = "pc/action-weekly"
STANDARD = {
    "meeting": ("宿題を拾う", "board"),
    "slides": ("スライド構成案を作る", "slide-deck"),
    "minutes": ("議事録に整える", "memo"),
    "summary": ("要点をまとめる", ""),
    "share": ("共有文を作る", ""),
    "receipt": ("仕訳候補を作る", "bookkeeping"),
    "weekly": ("週報案を作る", ""),
    "custom": ("自由に依頼", ""),
}
FLOW = {"pending": {"draft", "paused", "failed"}, "draft": {"sent", "paused", "failed"},
        "sent": {"review", "interrupted", "failed"}, "review": {"closed"}}


def routine():
    import routines
    return dict(key=WEEKLY, pack="pc", pack_name="ランチャー", title="週報案を作る",
                note="直近7日間の作業記録をPC内で集計します。結果はランチャーの履歴で確認できます。",
                official=True, ask="local-weekly-v1", done=None,
                when=routines.schedule(dict(every="week", week=["fri"], at="17:00")))


def _write(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(path)


def _clean(value, limit, required=False):
    if not isinstance(value, str) or len(value) > limit or (required and not value.strip()):
        raise ValueError("入力内容を確認してください")
    if secrets_vault.redact(value) != value or "[REDACTED]" in value:
        raise ValueError("秘密の値は保存できません")
    return value.strip()


def _rows(path):
    if not path.exists():
        return []
    items = yaml.safe_load(path.read_text(encoding="utf-8"))
    if not isinstance(items, list) or not all(
            isinstance(item, dict) and isinstance(item.get("id"), str)
            and re.fullmatch("[0-9a-f]{32}", item["id"]) and isinstance(item.get("revision"), int)
            and item.get("operation") in STANDARD and item["operation"] != "weekly"
            and item.get("follow", "") in ("", *STANDARD)
            and all(isinstance(item.get(k), str) for k in ("name", "project", "instruction"))
            for item in items):
        raise ValueError("アクションの一覧を読み込めません")
    return items


def _report(projects, today):
    start = today - dt.timedelta(days=6)
    lines = [f"{start} 〜 {today}"]
    for project in projects:
        entries = []
        for task in project.get("tasks", []):
            for row in task.get("log") or []:
                if isinstance(row, dict) and str(start) <= str(row.get("date")) <= str(today) and row.get("note"):
                    entries.append(f"{row['date']} · {task.get('title', '')} — {row['note']}")
        if entries:
            lines.extend(["", str(project.get("name", "")), *sorted(entries)])
    if len(lines) == 1:
        lines.append("この期間に作業記録はありません")
    return secrets_vault.redact("\n".join(lines))


def item_matches(rows, run):
    return any(row["id"] == run["action"] and row["revision"] == run["revision"] for row in rows)


def execute(data, gen, req, projects, enabled, now=None):
    now = now or dt.datetime.now()
    path, history = data / "launcher-actions.yaml", gen / "launcher-action-runs.json"
    with LOCK:
        rows = _rows(path)
        cutoff = (now - dt.timedelta(days=30)).isoformat()
        runs = json.loads(history.read_text(encoding="utf-8")) if history.exists() else []
        recent = [x for x in runs if x["at"] >= cutoff]
        for x in runs:
            if x["at"] < cutoff and re.fullmatch("[0-9a-f]{32}", x["id"]):
                (gen / "launcher-reports" / (x["id"] + ".txt")).unlink(missing_ok=True)
        if len(runs) != len(recent):
            _write(history, json.dumps(recent, ensure_ascii=False))
        runs = recent
        cmd, key = req["action"], req.get("id", "")
        item = next((x for x in rows if x["id"] == key), None)
        if cmd in ("action_save", "action_delete"):
            if key and (not item or item["revision"] != req.get("revision")):
                raise ValueError("別の画面で変更されました。読み直してください")
            if cmd == "action_delete":
                if not item:
                    raise ValueError("アクションがありません")
                rows.remove(item)
            else:
                op = req.get("operation")
                if op not in STANDARD or op == "weekly":
                    raise ValueError("操作を確認してください")
                follow = req.get("follow", "")
                if not isinstance(follow, str) or follow and (follow not in STANDARD or follow in ("weekly", "custom", op)):
                    raise ValueError("次の操作を確認してください")
                row = dict(follow=follow, id=key or secrets.token_hex(16), revision=item["revision"]+1 if item else 1,
                           name=_clean(req.get("name"), 80, True), operation=op,
                           instruction=_clean(req.get("instruction", ""), 2000, op == "custom"),
                           project=_clean(req.get("project", ""), 100), pinned=req.get("pinned") is True)
                if item:
                    rows[rows.index(item)] = row
                else:
                    rows.append(row)
            _write(path, yaml.safe_dump(rows, allow_unicode=True, sort_keys=False))
        elif cmd == "action_begin":
            if item and item["revision"] != req.get("revision"):
                raise ValueError("手順が変わりました。読み直してください")
            op = item["operation"] if item else key
            if op not in STANDARD or (STANDARD[op][1] and STANDARD[op][1] not in enabled):
                raise ValueError("利用できない操作です")
            if item and item.get("follow") and STANDARD[item["follow"]][1] and STANDARD[item["follow"]][1] not in enabled:
                raise ValueError("必要なパックが停止しています")
            rid = secrets.token_hex(16)
            row = dict(follow=item.get("follow", "") if item else "", id=rid, action=key, operation=op, revision=item["revision"] if item else 1,
                       name=item["name"] if item else STANDARD[op][0], at=now.isoformat(timespec="seconds"),
                       state="pending")
            if op == "weekly":
                _write(gen / "launcher-reports" / (rid + ".txt"), _report(projects(), now.date()))
                row["state"] = "ready"
            runs.insert(0, row)
            _write(history, json.dumps(runs, ensure_ascii=False))
            return row
        elif cmd in ("action_event", "action_report", "action_follow"):
            run = next((x for x in runs if x["id"] == key), None)
            if not run or not re.fullmatch("[0-9a-f]{32}", key):
                raise ValueError("履歴がありません")
            if cmd == "action_follow":
                op = run.get("follow")
                if run["state"] != "review" or not op or not run.get("session") or not item_matches(rows, run):
                    raise ValueError("手順または状態が変わりました")
                if STANDARD[op][1] and STANDARD[op][1] not in enabled:
                    raise ValueError("必要なパックが停止しています")
                return {"operation": op, "session": run["session"]}
            if cmd == "action_report":
                return {"text": (gen / "launcher-reports" / (key + ".txt")).read_text(encoding="utf-8")}
            state = req.get("state")
            if state not in FLOW.get(run["state"], set()):
                raise ValueError("履歴の状態が変わりました")
            run["state"] = state
            if req.get("session"):
                run["session"] = str(req["session"])[:256]
            _write(history, json.dumps(runs, ensure_ascii=False))
            return run
        elif cmd != "action_list":
            raise ValueError("操作が不明です")
        return {"actions": rows, "runs": runs, "available": sorted(enabled)}
