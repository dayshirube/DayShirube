"""標準パックの画面と AI の CLI から同じクローゼットを開く。"""
import sys

import wardrobe_store


def wardrobe_get(query=None):
    return wardrobe_store.load(ROOT)


def wardrobe_save(req):
    return wardrobe_store.save(ROOT, req)


def wardrobe_cli(argv):
    import argparse
    import json
    parser = argparse.ArgumentParser(prog="tasks.py wardrobe")
    parser.add_argument("operation", choices=("list", "apply"), nargs="?", default="list",
                        help="list は服とコーデの一覧、apply は標準入力の JSON で更新")
    args = parser.parse_args(argv[2:])
    try:
        state = wardrobe_store.save(ROOT, json.load(sys.stdin)) if args.operation == "apply" else wardrobe_store.load(ROOT)
        # AI は服の台帳と写真の有無だけで作業できる。
        rows = [{**{k: v for k, v in item.items() if k != "photo"}, "hasPhoto": bool(item["photo"])}
                for item in state["items"]]
        summary = {"revision": state["revision"], "items": rows, "looks": state["looks"],
                   "photoAngles": list(state["photos"])}
        print(json.dumps(summary, ensure_ascii=False, indent=2))
    except (ValueError, OSError) as error:
        print(error, file=sys.stderr)
        return 1
    return 0


pack_register("wardrobe", get={"/api/wardrobe": wardrobe_get},
              post={"/api/wardrobe": wardrobe_save},
              jpeg={"/api/pack-image/wardrobe": lambda q: wardrobe_store.image(ROOT, (q.get("id") or [""])[0])},
              cli={"wardrobe": wardrobe_cli})
