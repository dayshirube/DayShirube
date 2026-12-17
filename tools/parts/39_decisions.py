# Part of tasks.py: the decision ledger commands (logic lives in tools/decision_ledger.py).
from __future__ import annotations

DECISION_USAGE = """使い方:
  tasks.py decision add <タスクID> "決めたこと" [--why "理由"] [--replaces D-012,D-013] [--source "出典"] [--date YYYY-MM-DD]
  tasks.py decision replace <新しい決定> <前の決定>…   前の決定を無効にする
  tasks.py decision drop <決定> [--why "理由"]          代わりなしで取りやめる
  tasks.py decision find <言葉> | list [大枠id] [--all] | missed [日数]"""


def decision_command() -> str:
    from shlex import quote
    return f"BRIDGE_HOME={quote(str(ROOT))} python3 {quote(str(APP / 'tools' / 'tasks.py'))} decision"


def _option(args: list[str], name: str) -> str:
    return args[args.index(name) + 1] if name in args and args.index(name) + 1 < len(args) else ""


def _ids(text: str) -> list[str]:
    return [x for x in re.split(r"[,、\s]+", text.strip()) if x]


def decision_add(task_id: str, args: list[str], text: str) -> str:
    """Adds one decision for a task and returns the report, with similar earlier ones to judge. Caller holds worklog_lock."""
    import decision_ledger as ledger
    project, _ = _task_and_project(task_id)
    before = ledger.active(ledger.load(DATA), project["id"])
    row, created = ledger.add(DATA, text, project=project["id"], task=task_id, why=_option(args, "--why"), source=_option(args, "--source"),
                              replaces=_ids(_option(args, "--replaces")), date=_option(args, "--date"))
    out = [f"決定: {row['id']} を台帳に{'残しました' if created else '登録済みです'}" + (f"（{'・'.join(row['replaces'])} は無効）" if row.get("replaces") else "")]
    near = [r for r in ledger.rank([r for r in before if r["id"] != row["id"]], row["text"], 3) if r["id"] not in (row.get("replaces") or [])]
    if created and near:
        out += ["似た決定（まだ有効）。今回の決定で無効になるものがあれば、次を実行する: "
                f"`{decision_command()} replace {row['id']} <前の決定>`", *(ledger.line(r) for r in near)]
    return "\n".join(out)


def decision_cli(args: list[str]) -> int:
    import decision_ledger as ledger
    sub, rest = (args[0], args[1:]) if args else ("", [])
    try:
        if sub == "find" and rest:
            print(ledger.find_text(DATA, " ".join(rest)))
        elif sub == "list":
            rows, project = ledger.load(DATA), next((a for a in rest if not a.startswith("--")), None)
            gone = ledger.replaced_by(rows)
            shown = [r for r in rows if project is None or r.get("project") == project] if "--all" in rest else ledger.active(rows, project)
            print("\n".join(ledger.line(r, gone) for r in shown) or "決定はまだありません")
        elif sub == "missed":
            days = int(rest[0]) if rest else 1
            hits = ledger.missed(DATA, load_projects(), dt.date.today() - dt.timedelta(days=days - 1))
            print("\n".join(f"- {tid} {day} {note[:200]}" for tid, day, note in hits) or "台帳に入れ忘れていそうな決定はありません")
        elif sub in ("add", "replace", "drop") and rest:
            with worklog_lock():
                if sub == "add" and len(rest) > 1:
                    print(decision_add(rest[0], rest[2:], rest[1]))
                elif sub == "replace" and len(rest) > 1:
                    row = ledger.replace(DATA, rest[0], _ids(" ".join(rest[1:])))
                    print(f"決定: {row['id']} が {'・'.join(row['replaces'])} を置き換えました")
                elif sub == "drop":
                    print(f"決定: {ledger.drop(DATA, rest[0], _option(rest, '--why'))['id']} を取りやめにしました")
                else:
                    print(DECISION_USAGE)
                    return 1
                status, detail = git_backup_result("決定の台帳を更新")
                if status in ("deferred", "failed"):
                    print(f"Git バックアップ: {detail}")
        else:
            print(DECISION_USAGE)
            return 1
    except (ValueError, KeyError, StopIteration) as ex:
        print(f"決定の台帳: 失敗（{ex}）", file=sys.stderr)
        return 1
    return 0
