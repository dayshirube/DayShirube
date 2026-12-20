"""Printable summaries. Read the exact CSVs included in this generation."""
import csv
import json
from pathlib import Path
import subprocess
import tempfile

# Column widths are relative. Only text fields can be abridged.
TABLES = [
    ("試算表", "勘定科目 期首借方 期首貸方 当期借方 当期貸方 期末借方 期末貸方", [155,100,100,100,100,100,100]),
    ("仕訳帳", "日付 仕訳ID 借方 貸方 金額円 税区分 取引先 摘要", [65,95,84,84,92,56,100,185]),
    ("総勘定元帳", "勘定科目 日付 仕訳ID 相手科目 借方 貸方 残高の正方向 残高円 摘要", [85,67,94,82,87,87,66,89,112]),
    ("証憑台帳", "日付 証憑ID 状態 取引先 金額円 仕訳ID 原本", [65,110,55,105,92,110,220]),
    ("仕訳履歴", "仕訳ID 日付 現在の状態 借方 貸方 金額円 操作日時 操作元 理由", [95,65,65,82,82,90,115,50,115]),
]


def tables(folder):
    for title, names, widths in TABLES:
        keys = names.split()
        numeric = [i for i,k in enumerate(keys) if k.endswith("円") or title == "試算表" and i
                   or title == "総勘定元帳" and k in ("借方", "貸方")]
        rows = []
        with (folder / (title + ".csv")).open(encoding="utf-8-sig", newline="") as f:
            for record in csv.DictReader(f):
                row = []
                for i,k in enumerate(keys):
                    value = " ".join(record[k].split())
                    if i in numeric and value:
                        value = format(int(value), ",d")
                    elif len(value) > 120:
                        value = value[:119] + "…"
                    row.append(value)
                rows.append(row)
        yield dict(title=title, headers=keys, weights=widths, numeric=numeric, rows=rows)


def render(folder, year):
    output = folder / "会計帳簿.pdf"
    data = dict(year=year, tables=list(tables(folder)))
    try:
        subprocess.run(["/usr/bin/swift", "-module-cache-path", str(Path(tempfile.gettempdir()) / "bk024-module-cache"),
                        str(Path(__file__).with_suffix(".swift")), str(output)],
                       input=json.dumps(data, ensure_ascii=False).encode(), capture_output=True, check=True, timeout=180)
        with output.open("rb") as f:
            if f.read(5) != b"%PDF-":
                raise ValueError("PDFの検証に失敗しました")
    except (OSError, subprocess.SubprocessError) as err:
        raise RuntimeError("PDFを出力できません。MacのSwift環境を確認するか、--pdf を外してください") from err
