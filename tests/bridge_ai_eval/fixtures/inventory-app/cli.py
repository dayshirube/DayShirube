"""使い方: python3 cli.py report <items.csv> / python3 cli.py take <items.csv> <sku> <個数>"""
import sys

import report
import store


def main(argv):
    if argv[0] == "report":
        print(report.stock_report(store.load(argv[1])))
    elif argv[0] == "take":
        items = store.load(argv[1])
        item = store.take(items, argv[2], int(argv[3]))
        store.save(argv[1], items)
        print(f"{item.name} の在庫: {item.stock}個")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
