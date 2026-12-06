"""値段の計算。まとめ買いは10個以上で1割引き。"""
TAX = 0.1
BULK_QTY = 10
BULK_RATE = 0.9


def subtotal(item, qty):
    price = item.price * qty
    if qty > BULK_QTY:
        price = price * BULK_RATE
    return int(price)


def with_tax(amount):
    return int(amount * (1 + TAX))


def order_total(lines):
    """lines: [(item, qty), ...] の税込み合計。"""
    return with_tax(sum(subtotal(item, qty) for item, qty in lines))
