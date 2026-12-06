"""経費の集計（評価用の小さな見本）。"""
import csv
from dataclasses import dataclass
from datetime import date


@dataclass
class Expense:
    day: date
    category: str
    amount: int
    note: str = ""


def load(path):
    rows = []
    with open(path, encoding="utf-8") as f:
        for r in csv.DictReader(f):
            rows.append(Expense(date.fromisoformat(r["day"]), r["category"], int(r["amount"]), r.get("note", "")))
    return rows


def total(rows):
    return sum(r.amount for r in rows)


def in_month(rows, year, month):
    return [r for r in rows if r.day.year == year and r.day.month == month]


def average_per_day(rows, start, end):
    """start〜end（両端を含む）の1日あたりの平均（円）。"""
    days = (end - start).days
    return total([r for r in rows if start <= r.day <= end]) / days
