# Part of tasks.py: the record of who you talked to (tools/people_edit.py).
#
# Loaded into the tasks.py namespace in number order; it does not run on its own.
from __future__ import annotations

CONTACT_USAGE = """使い方:
  contact add <名前[,名前…]> [--note "話したこと"] [--date YYYY-MM-DD] [--kind meet|call|message|other]
  contact list [名前]
  contact topic <名前> <話題>
  contact brief <名前>
  contact propose <名前> memory|give|wait|topic <内容> <根拠> [期限YYYY-MM-DD]
  contact remove <記録の ID>"""


def contact_cli(argv: list[str]) -> int:
    import people_edit
    sub, rest = (argv[0] if argv else ""), argv[1:]
    try:
        if sub in ("topic", "brief", "propose"):
            import packs
            import people_followup
            if not packs.active(ROOT, "people"):
                raise ValueError("メンバーを有効にしてください")
            if sub == "brief" and len(rest) == 1:
                import json
                projects = load_projects()
                info = people_followup.detail(DATA, rest[0], list_minutes()["minutes"], projects)
                # Do not let an unapproved memory or an old source excerpt guide a draft.
                active = [{k: r[k] for k in ("kind", "text", "date", "due")} for r in info["followups"]
                          if r["state"] == "open" and not r.get("linked")]
                tasks = [{k: t.get(k) for k in ("id", "title", "status", "due")} for p in projects
                         for t in p["tasks"] if t["id"] in info["linked"]]
                print(json.dumps({"open": active, "tasks": tasks, "verify": info["homework"]},
                                 ensure_ascii=False, default=str))
                return 0
            if sub == "topic" and len(rest) == 2:
                req = dict(op="add", who=rest[0], kind="topic", text=rest[1])
            elif sub == "propose" and len(rest) in (4, 5):
                req = dict(op="propose", who=rest[0], kind=rest[1], text=rest[2],
                           source=rest[3], due=rest[4] if len(rest) == 5 else "")
            else:
                raise ValueError(CONTACT_USAGE)
            row = people_followup.change(DATA, req)
            print(f"{row['who']} [{row['id']}] {row['state']}")
            return 0
        if sub == "add" and rest and not rest[0].startswith("--"):
            req = {"who": [n for n in re.split(r"[,、，]", rest[0]) if n.strip()]}
            opts = rest[1:]
            while opts:
                if opts[0] not in ("--note", "--date", "--kind") or len(opts) < 2:
                    raise ValueError(CONTACT_USAGE)
                req[opts[0][2:]], opts = opts[1], opts[2:]
            row = people_edit.add_contact(DATA, req)
            print(f"記録しました: {row['date']} {'、'.join(row['who'])}（{people_edit.KINDS[row['kind']]}） {row['note']}\n取り消し: contact remove {row['id']}")
            return 0
        if sub == "list" and len(rest) <= 1:
            key = people_edit.resolve(DATA, rest[0]) if rest else None
            rows = [r for r in people_edit.load_contacts(DATA) if key is None or key in (r.get("who") or [])]
            for r in sorted(rows, key=lambda r: r["date"], reverse=True)[:50]:
                print(f"{r['date']} {'、'.join(r.get('who') or [])} [{r.get('id')}] {people_edit.KINDS.get(r.get('kind'), '')} {r.get('note') or ''}")
            if not rows:
                print("話した記録はまだありません")
            return 0
        if sub == "remove" and len(rest) == 1:
            row = people_edit.remove_contact(DATA, rest[0])
            print(f"取り消しました: {row['date']} {'、'.join(row.get('who') or [])}")
            return 0
    except (ValueError, OSError, yaml.YAMLError) as ex:
        print(ex)
        return 1
    print(CONTACT_USAGE)
    return 1
