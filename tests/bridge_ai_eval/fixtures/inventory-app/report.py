"""在庫の報告の文を作る。"""


def stock_value(items):
    return sum(i.price * i.stock for i in items)


def stock_report(items):
    lines = ["在庫の一覧"]
    for i in items:
        lines.append(f"{i.sku} {i.name}: {i.stock}個（単価 {i.price}円）")
    lines.append(f"在庫の金額: {stock_value(items)}円")
    return "\n".join(lines)
