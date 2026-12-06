"""品目を CSV に読み書きする。"""
import csv
from pathlib import Path

from models import Item

FIELDS = ["sku", "name", "price", "stock", "min_stock"]


def load(path):
    with open(path, encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    return [Item(r["sku"], r["name"], int(r["price"]), int(r["stock"]), int(r["min_stock"])) for r in rows]


def save(path, items):
    with open(path, "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS)
        w.writeheader()
        for i in items:
            w.writerow({"sku": i.sku, "name": i.name, "price": i.price, "stock": i.stock, "min_stock": i.min_stock})


def find(items, sku):
    for i in items:
        if i.sku == sku:
            return i
    return None


def take(items, sku, qty):
    """出荷: 在庫を減らす。"""
    item = find(items, sku)
    item.stock -= qty
    return item
