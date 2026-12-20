"""Read bank exports locally without loading workspace code or classification rules."""
import csv
from io import StringIO
from datetime import date
import json
from pathlib import Path
import re
import subprocess
import unicodedata


def norm(value):
    text = unicodedata.normalize("NFKC", str(value)).upper()
    return re.sub(r"\s+", "", text).translate(str.maketrans("‐‑−", "---"))


def money(value):
    text = norm(value).replace(",", "").removesuffix("円")
    if not re.fullmatch(r"\d+", text):
        raise ValueError("金額欄を確認してください")
    return int(text)


def describe(raw, kind):
    text = norm(raw)
    if text.startswith("デビット") and re.match(r"デビット\d", text):
        # Reference digits can wrap onto the next PDF line after the merchant.
        name = re.sub(r"(?:\s+\d+)+\s*$", "", unicodedata.normalize("NFKC", raw))
        name = re.sub(r"^デビット\d+", "", norm(name))
        return ("デビット決済" if kind == "out" else "デビット入金", name or "デビット")
    if text.startswith("口座振替"):
        return "口座振替", text
    if text.startswith("振込"):
        return ("振込出金" if kind == "out" else "振込入金"), "振込"
    if text.startswith("カ-ド"):
        return ("カード扱いの出金" if kind == "out" else "カード扱いの入金"), "カード"
    if text.startswith("ことら送金"):
        return "ことら送金", "ことら送金"
    if kind == "in":
        for prefix, name in [("給料", "給与"), ("給与", "給与"), ("賞与", "賞与"), ("D現金還元", "デビット現金還元"), ("利息", "利息")]:
            if text.startswith(prefix):
                return name, name
    return ("出金" if kind == "out" else "入金"), raw.strip()


def pdf_rows(path):
    reader = Path(__file__).with_name("read_mufg.swift")
    proc = subprocess.run(["swift", str(reader), str(path)], stdout=subprocess.PIPE, check=True)
    result = []
    for row in json.loads(proc.stdout):
        # Collapsing spaces in monetary cells also joins numbers wrapped across lines.
        text = unicodedata.normalize("NFKC", row["whole"])
        compact = norm(text)
        head = re.match(r"(\d{4})年(\d+)月(\d+)日([\d,]+)円", compact)
        balance = re.match(r"^(-?[\d,]+)円", norm(row["balance"]))
        debit, credit = [bool(re.search(r"\d", norm(row[k]))) for k in ("outgoing", "incoming")]
        if not head or not balance or debit == credit:
            raise ValueError(f'p.{row["page"]} の取引行を確認してください')
        day = date(*map(int, head.groups()[:3])).isoformat()
        amount = money(head[4])
        kind = "out" if debit else "in"
        column = norm(row["outgoing" if debit else "incoming"])
        cell_amount = re.search(r"[\d,]+", column)
        if not cell_amount or money(cell_amount[0]) != amount:
            raise ValueError(f"{day} の入出金欄が一致しません")
        after = int(balance[1].replace(",", ""))
        # Use the independently read balance cell to locate the end of the memo.
        match = re.match(r"^\s*\d{4}\s*年\s*\d+\s*月\s*\d+\s*日[\d,\s]+円", text)
        tail = re.search(r"\s*".join(map(re.escape, balance[0])) + r"\s*[^\d円]*$", text)
        if not match or not tail or tail.start() < match.end():
            raise ValueError(f'{day} の摘要欄を確認してください')
        raw = text[match.end():tail.start()].strip()
        category, memo = describe(raw, kind)
        result.append(dict(d=day, k=kind, amt=amount, cat=category, memo=memo, bal=after,
                           page=row["page"], source=path.name, raw=raw))
    def reconciles(ordered):
        return all(a["bal"] + (b["amt"] if b["k"] == "in" else -b["amt"]) == b["bal"]
                   for a, b in zip(ordered, ordered[1:]))

    if not reconciles(result):
        if not reconciles(result[::-1]):
            raise ValueError("差引残高が一致しません。並び順と金額を確認してください")
        result.reverse()
    return result


def csv_rows(path):
    raw = path.read_bytes()
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw.decode("cp932")
    table = csv.DictReader(StringIO(text, newline=""))
    cols = {norm(n).removesuffix("(円)"): n for n in table.fieldnames or []}
    def field(*names, required=True):
        for name in names:
            if norm(name) in cols:
                return cols[norm(name)]
        if required:
            raise ValueError("CSVの列を確認してください: " + names[0])
    day = field("日付", "取引日")
    debit = field("お支払い金額", "支払い金額", "支払金額", "お支払い", "出金額", "出金")
    credit = field("お預かり金額", "預かり金額", "預り金額", "お預かり", "入金額", "入金")
    desc = field("摘要", "取引内容", "お取引内容")
    extra = field("摘要内容", "メモ", required=False)
    rows = []
    for i, r in enumerate(table, 2):
        d = re.sub(r"[./年]|月", "-", norm(r[day])).removesuffix("日")
        y, m, n = map(int, d.split("-"))
        amounts = [money(r[key]) if (r.get(key) or "").strip() else 0 for key in (debit, credit)]
        if sum(v > 0 for v in amounts) != 1:
            raise ValueError(f"CSVの{i}行目の入出金を確認してください")
        kind = "out" if amounts[0] else "in"
        description = r[desc]
        details = r.get(extra, "") if extra else ""
        cat, memo = describe(" ".join(filter(None, [description, details])), kind)
        if details and norm(description) in {"デビット", "デビット決済", "カード利用"}:
            memo = details.strip()
            cat = "デビット決済" if kind == "out" else "デビット入金"
        rows.append(dict(d=date(y, m, n).isoformat(), k=kind, amt=sum(amounts), cat=cat, memo=memo,
                         source=path.name, line=i, raw=" ".join(filter(None, [description, details]))))
    return rows
