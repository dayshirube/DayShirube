"""資料で比較する同じ単位の数値を、十進数で引き算する。"""
import argparse
import re
from decimal import Decimal


def _number(text: str) -> Decimal:
    if not re.fullmatch(r"[+-]?(?:[0-9]{1,18}|[0-9]{1,3}(?:,[0-9]{3}){1,5})(?:\.[0-9]{1,6})?", text):
        raise argparse.ArgumentTypeError("整数部18桁・小数部6桁までの数値を指定してください（3桁区切りのカンマは使用可）")
    return Decimal(text.replace(",", ""))


def cli(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="tasks.py doc difference", description="同じ単位の数値の差（比較値 − 基準値）を表示")
    parser.add_argument("base", metavar="基準値", type=_number)
    parser.add_argument("compared", metavar="比較値", type=_number)
    if argv in (["--help"], ["-h"]):
        parser.print_help()
        return 0
    # カンマ付きの負数も位置引数として解釈する。
    args = parser.parse_args(["--", *argv])
    base, compared = args.base, args.compared
    difference = compared - base
    result = "0" if not difference else format(difference, "+,f")
    print(f"比較値 {compared:,f} − 基準値 {base:,f} = {result}")
    return 0
