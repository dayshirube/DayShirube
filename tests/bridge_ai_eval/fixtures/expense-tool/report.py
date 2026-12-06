"""月ごとの経費の報告（評価用の小さな見本）。"""
from expense import in_month, total


def monthly_text(rows, year, month):
    xs = in_month(rows, year, month)
    lines = [f"{year}年{month}月の経費"]
    lines.append(f"合計: {total(xs):,}円")
    lines.append(f"件数: {len(xs)}件")
    if xs:
        lines.append(f"最大: {max(x.amount for x in xs):,}円")
    return "\n".join(lines)


def monthly_markdown(rows, year, month):
    xs = in_month(rows, year, month)
    lines = [f"# {year}年{month}月の経費"]
    lines.append(f"- 合計: {total(xs):,}円")
    lines.append(f"- 件数: {len(xs)}件")
    if xs:
        lines.append(f"- 最大: {max(x.amount for x in xs):,}円")
    return "\n".join(lines)


if __name__ == "__main__":
    import sys
    from expense import load
    print(monthly_text(load(sys.argv[1]), int(sys.argv[2]), int(sys.argv[3])))
