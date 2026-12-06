"""旅の計画を扱う画面と AI 用の CLI を本体へ登録する。"""
import travel_plans
import travel_album
import travel_ideas


def travel_planner_save(request):
    result = travel_plans.save(ROOT, request)
    backup("旅行計画を保存")
    return result


def travel_photo_convert(request):
    import travel_heic
    return travel_heic.convert(request)


def travel_planner_rates(query):
    import travel_rates
    return travel_rates.lookup(ROOT, (query.get("currency") or [""])[0])


def travel_album_change(req, *, remove=False):
    result = travel_album.remove(ROOT, req) if remove else travel_album.save(ROOT, req)
    backup("旅行のアルバムを更新")
    return result


def travel_album_get(query, mode):
    trip = (query.get("trip") or [""])[0]
    if mode == "list":
        return travel_album.listing(ROOT, trip, summary=query.get("summary") == ["1"])
    return travel_album.load(ROOT, trip, (query.get("id") or [""])[0], thumbnail=mode == "thumb")


def travel_idea_change(req, *, remove=False):
    result = travel_ideas.remove(ROOT, req) if remove else travel_ideas.save(ROOT, req)
    backup("旅先の候補を更新")
    return result


def travel_idea_cli_save(req):
    # AI は写真をファイルで渡す（photoFile と撮影者・出典・利用条件）。画面と同じ保存に変換する。
    if not isinstance(req, dict):
        raise ValueError("標準入力に idea と expected の JSON を渡してください")
    req = dict(req)
    path = req.pop("photoFile", None)
    if path:
        meta = {key: req.pop(key, "") for key in ("alt", "credit", "source", "licenseUrl")}
        req["photo"] = travel_ideas.photo_file(path, meta)
    return travel_idea_change(req)


def travel_planner_cli(argv):
    import argparse
    import json
    parser = argparse.ArgumentParser(prog="tasks.py travel-plan")
    commands = parser.add_subparsers(dest="operation", required=True)
    commands.add_parser("list", help="保存した旅行の一覧")
    commands.add_parser("load", help="旅行の全体と版を取得").add_argument("id")
    commands.add_parser("save", help="標準入力の JSON（trip と expected）を保存")
    commands.add_parser("rates", help="指定通貨の対円参考レートの履歴").add_argument("currency")
    commands.add_parser("ideas", help="旅先の候補の一覧")
    commands.add_parser("idea-save", help="標準入力の JSON（idea・expected・photoFile と出典）で候補を保存")
    delete = commands.add_parser("idea-delete", help="候補を消す")
    delete.add_argument("id")
    delete.add_argument("expected", type=int)
    args = parser.parse_args(argv[2:])
    try:
        if args.operation == "list":
            result = travel_plans.listing(ROOT)
        elif args.operation == "load":
            result = travel_plans.cli_view(travel_plans.load(ROOT, args.id))
        elif args.operation == "rates":
            result = travel_planner_rates({"currency": [args.currency]})
        elif args.operation == "ideas":
            result = travel_ideas.listing(ROOT)
        elif args.operation == "idea-save":
            result = travel_idea_cli_save(json.load(sys.stdin))
        elif args.operation == "idea-delete":
            result = travel_idea_change({"id": args.id, "expected": args.expected}, remove=True)
        else:
            result = travel_plans.cli_view(travel_planner_save(json.load(sys.stdin)))
        print(json.dumps(result, ensure_ascii=False, indent=2))
    except (OSError, ValueError) as error:
        print(str(error), file=sys.stderr)
        return 1
    return 0


pack_register(
    "travel-planner",
    get={"/api/travel-list": lambda q: travel_plans.listing(ROOT),
         "/api/travel-load": lambda q: travel_plans.load(ROOT, (q.get("id") or [""])[0]),
         "/api/travel-cover": lambda q: {"photo": travel_plans.load(ROOT, (q.get("trip") or [""])[0])["trip"].get("photo")},
         "/api/travel-planner/rates": travel_planner_rates,
         "/api/travel-album": lambda q: travel_album_get(q, "list"),
         "/api/travel-album-photo": lambda q: travel_album_get(q, "photo"),
         "/api/travel-album-thumb": lambda q: travel_album_get(q, "thumb"),
         "/api/travel-ideas": lambda q: travel_ideas.listing(ROOT),
         "/api/travel-idea-photo": lambda q: travel_ideas.photo(ROOT, (q.get("id") or [""])[0])},
    post={"/api/travel-save": travel_planner_save, "/api/travel-photo-convert": travel_photo_convert, "/api/travel-album-save": travel_album_change,
          "/api/travel-album-delete": lambda req: travel_album_change(req, remove=True),
          "/api/travel-idea-save": travel_idea_change,
          "/api/travel-idea-delete": lambda req: travel_idea_change(req, remove=True)},
    cli={"travel-plan": travel_planner_cli},
)
