"""Fetch the public figures of this pack: python3 -B update.py flow lands world town price   (no name: all of them)

flow   the energy flow of Japan since 1990 (about 6 minutes: the site is asked slowly)
lands  the energy flow of 27 countries (about 2 minutes)      world  the electricity mix of every country (seconds)
town   renewables per municipality and the plants (minutes)   price  day-ahead prices of the last 13 months (seconds)
--cache <folder> keeps the downloads for another run.
"""
import argparse
import importlib
import sys

import common

PARTS = {"price": "price", "world": "world", "lands": "lands", "town": "town", "flow": "balance"}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("parts", nargs="*", metavar="part", help=" ".join(PARTS))
    ap.add_argument("--cache")
    ap.add_argument("--map", action="store_true", help="with town: rewrite the outlines of the municipalities (development)")
    a = ap.parse_args()
    if set(a.parts) - set(PARTS):
        ap.error("unknown part: " + " ".join(sorted(set(a.parts) - set(PARTS))))
    common.workspace()
    common.use_cache(a.cache)
    failed = []
    for part in a.parts or PARTS:
        print(f"== {part}", flush=True)
        try:
            importlib.import_module(PARTS[part]).main()
        except Exception as error:   # one source being away must not stop the others; the saved records stay
            print(f"{part} failed: {type(error).__name__}: {error}", file=sys.stderr)
            failed.append(part)
    print("Done." if not failed else "Not updated: " + " ".join(failed))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
