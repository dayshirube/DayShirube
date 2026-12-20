"""Export one accounting year from a verified backup, outside workspace sync."""
import argparse
import audit_index
import audit_tables
import csv
import credential_text
import evidence_policy as policy
import hashlib
import journal_seal
import json
import return_form
import shutil
import tempfile
import unicodedata
import zipfile
from pathlib import Path


def cell(value):
    if not isinstance(value, str):
        return value
    value = credential_text.redact(value)
    # Keep supplier-controlled text from becoming spreadsheet formulas.
    if unicodedata.normalize("NFKC", value).lstrip("\ufeff \t\n\r\v\f").startswith(("=", "+", "-", "@")):
        return "'" + value
    return value


def write(folder, name, header, rows):
    path = folder / (name + ".csv")
    with path.open("x", encoding="utf-8-sig", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(header.split())
        for row in rows:
            writer.writerow([cell(x) for x in row])
    with path.open(encoding="utf-8-sig", newline="") as f:
        if sum(1 for _ in csv.reader(f, strict=True)) != len(rows) + 1:
            raise ValueError("CSV row count mismatch")


def records(folder, key):
    for path in sorted(folder.glob("*.json")):
        yield from json.loads(path.read_text(encoding="utf-8"))[key]


def archive(ws, folder, items):
    path = folder / "証憑原本.zip"
    seen = set()
    with zipfile.ZipFile(path, "x", zipfile.ZIP_DEFLATED) as z:
        for item in items:
            rel = item["file"]
            if rel in seen:
                continue
            seen.add(rel)
            source = ws / rel
            if (not rel.startswith(("data/receipts/", "data/docs/事業/証憑/")) or
                    Path(rel).parts[:3] == ("data","receipts","filing-v1") or
                    ".." in Path(rel).parts or "\\" in rel or source.resolve() != source):
                raise ValueError("Invalid evidence path")
            digest = hashlib.sha256()
            with source.open("rb") as src, z.open(rel, "w", force_zip64=True) as dest:
                while chunk := src.read(1024 * 1024):
                    digest.update(chunk)
                    dest.write(chunk)
            if digest.hexdigest() != item["sha256"]:
                raise ValueError("Original changed during export")
    with zipfile.ZipFile(path) as z:
        if z.testzip() is not None:
            raise ValueError("ZIP verification failed")


def register(out, items):
    write(out, "証憑台帳", "日付 証憑ID 状態 取引先 金額円 通貨 外貨原額 仕訳ID 原本 SHA256 保存日時 " + " ".join(policy.LABELS),
          [[i["date"], i["id"], i.get("status"), i.get("partner"), i.get("amount"), (i.get("fx") or {}).get("currency"),
            (i.get("fx") or {}).get("original"), " ".join(i.get("entries") or []), i["file"], i["sha256"], i.get("saved_at"),
            policy.CLASSES.get(i.get("source"), "未確認"), *[i.get(k) for k in policy.FIELDS[1:]]] for i in items])


def selected(ledger, argv):
    parser = argparse.ArgumentParser(prog="ledger.py evidence export", allow_abbrev=False)
    parser.add_argument("--ids", required=True)
    args = parser.parse_args(argv)
    ids = args.ids.split(",")
    if len(ids) != len(set(ids)) or not all(ids):
        raise SystemExit("対象IDが空か重複しています")
    return export(ledger, None, True, ids=ids)


def selection(ledger, snapshot, stage, ids, generation):
    wanted = set(ids)
    items = [i for i in records(snapshot / "data/pack-store/bookkeeping/group-evidence", "items") if i["id"] in wanted]
    if len(items) != len(ids) or {i["id"] for i in items} != wanted or len({i["file"] for i in items}) != len(ids):
        raise ValueError("原本またはIDが重複・欠落しています。検索し直してください")
    register(stage, items)
    archive(ledger.WS.resolve(), stage, items)
    with zipfile.ZipFile(stage / "証憑原本.zip") as z:
        if len(z.namelist()) != len(ids):
            raise ValueError("原本件数が一致しません")
        for item in items:
            with z.open(item["file"]) as f:
                digest = hashlib.sha256()
                for chunk in iter(lambda: f.read(1024 * 1024), b""):
                    digest.update(chunk)
                if digest.hexdigest() != item["sha256"]:
                    raise ValueError("出力後の原本ハッシュが一致しません")
    info = dict(generation=generation, evidence=len(items), ids=ids,
                sha256={p.name: ledger.sha256(p) for p in sorted(stage.iterdir())})
    (stage / "manifest.json").write_text(json.dumps(info, ensure_ascii=False, indent=2), encoding="utf-8")
    return info


def check_seal(ledger, snapshot, out):
    """Refuse to export books that no longer match the tamper-evident log, and export its reviews."""
    found = journal_seal.status(snapshot)
    if found["state"] in ("mismatch", "broken"):
        raise ValueError("\n".join([journal_seal.MESSAGES[found["state"]], *map(ledger.seal_text, found["issues"])]))
    labels = {"start": "記録の開始", "accept": "食い違いを確認", "restart": "記録の取り直し"}
    write(out, "帳簿点検記録", "日時 操作者 操作 理由 食い違い",
          [[e["at"], e["actor"], labels.get(e["action"], e["action"]), e["reason"],
            "\n".join(map(ledger.seal_text, e["issues"] or []))] for e in found["events"]])
    return dict(state=found["state"], items=found["items"], since=found["since"])


def generate(ledger, snapshot, out, year, receipts, generation, pdf=False, integrity=None, books_only=False):
    store = snapshot / "data/pack-store"
    base = store / "bookkeeping"
    settings = store / "bookkeeping.json"
    s = json.loads(settings.read_text(encoding="utf-8")) if settings.exists() else {}
    ledger.chart.load(s, base / "group-journal")
    prefix = f"{year}-"
    all_rows = sorted(records(base / "group-journal", "entries"), key=lambda x: (x["date"], x["id"]))
    if len({row["id"] for row in all_rows}) != len(all_rows):
        raise ValueError("仕訳IDが重複しています")
    for row in all_rows:
        ledger.receipt_date(row["date"])
        if (row["status"] not in ("ok", "void", "pending") or type(row["amount"]) is not int
                or row["amount"] <= 0 or row["dr"] == row["cr"]):
            raise ValueError("仕訳の状態、金額、科目を確認してください")
    ledger.vouchers.validate(all_rows)
    approved = [x for x in all_rows if x["status"] == "ok"]
    current = [x for x in all_rows if x["date"].startswith(prefix)]
    lines, history, trial, detail = [], [], [], []
    for e in current:
        payment = e.get("fx_payment") or {}
        fx = e.get("fx") or (payment if e.get("part")==1 else {})
        if e["status"] == "ok":
            allocation = e.get("allocation") or {}
            lines.append([e["date"], e["id"], e["dr"], e["cr"], e["amount"], e.get("tax"), e.get("partner"),
                          e.get("memo"), fx.get("currency"), fx.get("original"), fx.get("basis"), e.get("ext"),
                          e.get("corrects"), e.get("evidence"), e.get("voucher"), e.get("part"), e.get("reverses"), e.get("reversed_by"), e.get("contract"), e.get("invoice_date"), e.get("paid_date"), e.get("service_from"), e.get("service_to"), e.get("allocation_method"),
                          fx.get("rate_date"), fx.get("rate"), fx.get("unit_price"), fx.get("quantity"),
                          payment.get("origin"), fx.get("book"), fx.get("cash"), fx.get("gain"), fx.get("remaining"), fx.get("remaining_yen"),
                          allocation.get("ratio"), allocation.get("effective"), allocation.get("basis"),
                          ledger.tax_codes.credit(e) if (e.get("tax") or "").startswith("buy") else None])
        for event in e.get("history") or [{}]:
            history.append([e["id"], e["date"], e["status"], e["dr"], e["cr"], e["amount"], e.get("partner"),
                            e.get("memo"), event.get("at"), event.get("by"), event.get("reason"), e.get("corrects"),
                            e.get("moved_to"), json.dumps(event.get("before"), ensure_ascii=False), event.get("actor"), e.get("voucher"), e.get("reverses"), e.get("reversed_by")])
    write(out, "仕訳帳", "日付 仕訳ID 借方 貸方 金額円 税区分 取引先 摘要 通貨 外貨原額 換算根拠 外部ID 訂正元 証憑 伝票ID 行番号 反対仕訳元 反対仕訳ID 契約ID 請求日 決済日 提供開始 提供終了 配分方法 換算日 レート 外貨単価 数量 外貨元仕訳ID 消込円 決済円 為替差額円 外貨残額 円残額 事業割合 適用開始日 按分根拠 仕入控除率％", lines)
    write(out, "仕訳履歴", "仕訳ID 日付 現在の状態 借方 貸方 金額円 取引先 摘要 操作日時 操作元 理由 訂正元 訂正先 変更前JSON 操作者 伝票ID 反対仕訳元 反対仕訳ID", history)
    accounts = ledger.accounts(s,year)
    profile = ledger.chart.select(s,year,dict(ledger.ACCOUNTS))
    opening = ledger.opening_for(approved, s, year)
    names = set(opening) | {x[k] for x in lines for k in (2, 3)}
    if names - accounts.keys():
        raise ValueError("未登録の勘定科目があります。科目設定を確認してください")
    for name in accounts:
        if name not in names:
            continue
        g = ledger.general_ledger(approved, s, year, name)
        debit = ledger.debit_side(g["type"])
        def split(amount):
            value = amount if debit else -amount
            return max(0, value), max(0, -value)
        trial.append([name, *split(g["opening"]), g["debit"], g["credit"], *split(g["closing"])])
        side = "借方" if debit else "貸方"
        detail.append([name, prefix+"01-01", "", "", "", "期首繰越", 0, 0, side, g["opening"]])
        for r in g["rows"]:
            detail.append([name, r["date"], r["id"], r["other"], r["partner"], r["memo"], r["dr"], r["cr"], side, r["balance"]])
    totals = [sum(r[i] for r in trial) for i in range(1, 7)]
    if totals[::2] != totals[1::2] or totals[2] != sum(x[4] for x in lines):
        raise ValueError("試算表の貸借または仕訳合計が一致しません。期首残高と仕訳を確認してください")
    write(out, "総勘定元帳", "勘定科目 日付 仕訳ID 相手科目 取引先 摘要 借方 貸方 残高の正方向 残高円", detail)
    form = return_form.form_for(year) if return_form.covers(year) else None
    for row in trial:
        account = profile.get(row[0], {})
        place = return_form.line_of(form, row[0], accounts[row[0]], profile.get(row[0])) if form else None
        row.extend([accounts[row[0]], account.get("subaccount"), account.get("report_field") or (place[1] if place else "")])
    write(out, "試算表", "勘定科目 期首借方 期首貸方 当期借方 当期貸方 期末借方 期末貸方 種別 補助科目 決算書欄",
          trial + [["合計", *totals, "", "", ""]])
    write(out, "期首残高履歴", "対象年 操作日時 操作者 理由 勘定科目 変更前円 変更後円",
          [[e.get("year"), e.get("at"), e.get("actor"), e.get("reason"), name, e["before"].get(name, 0), e["after"].get(name, 0)]
           for e in s.get("opening_history") or [] if str(e.get("year")) <= str(year)
           for name in dict.fromkeys([*e["before"], *e["after"]]) if e["before"].get(name, 0) != e["after"].get(name, 0)])
    items = [i for i in records(base / "group-evidence", "items") if i["date"].startswith(prefix)]
    register(out, items)
    if receipts:
        archive(ledger.WS.resolve(), out, items)
    if pdf:
        import annual_pdf
        annual_pdf.render(out, year)
    info = dict(year=year, generation=generation, integrity=integrity, approved=len(lines), pending=sum(x["status"]=="pending" for x in current),
                void=sum(x["status"]=="void" for x in current), evidence=len(items), turnover=totals[2],
                receipts=receipts)
    if not books_only:
        warnings = audit_tables.make(ledger, snapshot, out, year, s, write)
        if integrity and integrity["state"] == "unstarted":
            warnings.append("帳簿の点検記録はまだ開始されていません。")
        if info["pending"]:
            warnings.append("承認待ちの仕訳は仕訳履歴にのみ含めています。")
        info["warnings"] = warnings
        audit_index.render(out, info)
    info["sha256"] = {p.name: ledger.sha256(p) for p in sorted(out.iterdir())}
    (out / "manifest.json").write_text(json.dumps(info, ensure_ascii=False, indent=2), encoding="utf-8")
    return info


def export(ledger, year, receipts, pdf=False, ids=None, books_only=False):
    local = ledger.WS.resolve() / ".bookkeeping-local"
    try:
        meta = json.loads(ledger.receipt_backup("snapshot"))
        snapshot = ledger.WS.resolve() / meta["dest"]
        if snapshot.parent != local or not snapshot.name.startswith("snapshot-") or snapshot.is_symlink():
            raise ValueError("Invalid snapshot")
        try:
            with tempfile.TemporaryDirectory(dir=local) as tmp:
                stage = Path(tmp) / "output"
                stage.mkdir(mode=0o700)
                if ids is not None:
                    info = selection(ledger, snapshot, stage, ids, meta["generation"])
                else:
                    integrity = check_seal(ledger, snapshot, stage)
                    info = generate(ledger, snapshot, stage, year, receipts, meta["generation"], pdf, integrity, books_only)
                target = local / f"export-{year or 'evidence'}-{Path(tmp).name}"
                stage.rename(target)
                print(json.dumps({"folder": str(target), **info}, ensure_ascii=False))
        finally:
            shutil.rmtree(snapshot)
    except (OSError, RuntimeError, ValueError, KeyError, TypeError, zipfile.BadZipFile) as err:
        raise SystemExit(f"書き出し未完了: {err}") from err
