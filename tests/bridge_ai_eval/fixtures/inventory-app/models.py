"""在庫の品目（架空の見本）。"""
from dataclasses import dataclass


@dataclass
class Item:
    sku: str
    name: str
    price: int        # 税抜きの単価（円）
    stock: int
    min_stock: int    # これを下回ったら補充する
