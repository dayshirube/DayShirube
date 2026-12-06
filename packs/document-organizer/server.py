"""資料整理パックの画面と、AI が棚卸・提案を行うための CLI。"""
from __future__ import annotations

import document_organizer
import organizer_layout
from organizer_files import inspect as organizer_inspect


def organizer_service():
    return document_organizer.Organizer(ROOT, load_folders(), ENTRY_FILES | TOP_FILES)


def organizer_get(query):
    svc = organizer_service()
    key = (query.get("root") or [""])[0]
    if not key:
        return {"folders": svc.folders()}
    if query.get("impact"):
        return {"impacts": svc.layout_impacts(key, query["impact"][0])}
    data = svc.board(key, int((query.get("days") or ["90"])[0]), int((query.get("offset") or ["0"])[0]),
                     all_documents=query.get("documents") == ["all"])
    data["viewable_types"] = sorted(DOC_EXT | PDF_EXT | OFFICE_EXT | HTML_EXT | CODE_VIEW_EXT | {".xlsx"})
    if query.get("view") == ["layout"]:
        data["layout"] = organizer_layout.inventory(svc.folder(key), LEGACY_DIRS)
    return data


def organizer_decide(req):
    svc = organizer_service()
    if req.get("action") == "select-layout":
        return svc.select_layout(req.get("root"), req.get("paths"))
    row = svc.decide(req.get("root"), req.get("id"), req.get("action"), req.get("confirmed"), req.get("review_token"))
    if row["status"] in {"applied", "undone"} and (row["kind"] in {"update", "move", "relocate"}
            or (row["kind"] == "editorial" and row["mode"] == "edit")):
        docs_invalidate()
    return {"row": row}


def organizer_cli(argv):
    import argparse
    import json
    parser = argparse.ArgumentParser(prog="tasks.py organize-docs")
    subs = parser.add_subparsers(dest="operation", required=True)
    subs.add_parser("folders")
    subs.add_parser("guide", help="パックに同梱した AI の提案手順を読む")
    scan = subs.add_parser("scan")
    scan.add_argument("root")
    scan.add_argument("--days", type=int, default=90)
    scan.add_argument("--offset", type=int, default=0)
    scan.add_argument("--all", action="store_true", help="新しい資料を含め、本文を診断できる全資料を取得する")
    read = subs.add_parser("inspect")
    read.add_argument("root")
    read.add_argument("path")
    read.add_argument("--layout", action="store_true", help="構成案用に種類・配置の目安・版を確認する")
    layout = subs.add_parser("layout", help="登録した作業フォルダの配置候補と固定パス")
    layout.add_argument("root")
    selected = subs.add_parser("selection", help="画面で構成案を依頼したファイルと版")
    selected.add_argument("root")
    selected.add_argument("id")
    draft = subs.add_parser("propose", help="標準入力の JSON を確認待ちの提案として保存")
    draft.add_argument("root")
    args = parser.parse_args(argv[2:])
    svc = organizer_service()
    try:
        if args.operation == "guide":
            print((pack_source_dir("document-organizer") / "skills/organize-documents/SKILL.md").read_text(encoding="utf-8"))
            return 0
        if args.operation == "folders":
            result = svc.folders()
        elif args.operation == "layout":
            result = organizer_layout.inventory(svc.folder(args.root), LEGACY_DIRS)
        elif args.operation == "selection":
            result = svc.selection(args.root, args.id)
        elif args.operation == "scan":
            board = svc.board(args.root, args.days, args.offset, all_documents=args.all)
            result = {k: v for k, v in board.items() if k != "rows"}
            result["pending"] = [{k: r[k] for k in ("id", "path", "kind", "focus", "headline") if k in r}
                                 for r in board["rows"] if r["status"] == "pending"]
        elif args.operation == "inspect":
            lib = svc.folder(args.root)
            result = organizer_layout.inspect_file(lib, args.path, LEGACY_DIRS) if args.layout else organizer_inspect(lib, args.path)
        else:
            row = svc.propose(args.root, json.load(sys.stdin))
            result = {"id": row["id"], "path": row["path"], "status": row["status"]}
        print(json.dumps(result, ensure_ascii=False, indent=2))
    except (ValueError, OSError) as error:
        print(str(error), file=sys.stderr)
        return 1
    return 0


pack_register("document-organizer", cli={"organize-docs": organizer_cli},
              get={"/api/document-organizer": organizer_get}, post={"/api/document-organizer": organizer_decide})
