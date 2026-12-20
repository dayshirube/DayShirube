#!/usr/bin/env python3
"""Ledger helper for the bookkeeping pack. Mirrors calc.js (keep both in sync).

  ledger.py migrate [--write]     compare annual CSV files before upgrading old journals
  ledger.py chart YYYY [--freeze]   inspect or preserve the current custom accounts for old journals
  ledger.py fx-settle <payment.json> [--write]  preview or queue foreign payment
  ledger.py fx-open YYYY-MM     list outstanding foreign positions
  ledger.py accrue <contract.json> [--write]   preview or queue a contract
  ledger.py add <candidates.json>   validate and append entries as pending
  ledger.py summary <year> [--month YYYY-MM] [--json]
  ledger.py settlements YYYY-MM       list unallocated transactions and matches (JSON)
  ledger.py reconcile YYYY-MM         compare month-end balances with saved statements (JSON)
  ledger.py bs <year> [--month YYYY-MM] [--json]   balance sheet (opening carried forward from the previous year)
  ledger.py assets <year> [--book]   fixed asset schedule; --book adds the entry and year-end depreciation as pending
  ledger.py return <year> [--json]   blue-return statement lines, schedules and what to fix before copying them (read-only)
  ledger.py preopening               start-up costs before business.start_date, and the opening-day line
  ledger.py ledger <year> <account> [--json]   general ledger with the running balance
  ledger.py search [--from D] [--to D] [--min N] [--max N] [--text T] [--account A] [--status live|ok|pending|all] [--json]
  ledger.py evidence add <file> --date D --amount N --partner P [--kind receipt|invoice|statement|contract|other]
                             [--entry ID | --no-link] [--paper] [--note T]   save a receipt file and link it
  Foreign receipts: --currency USD --amount 5.50 [--jpy N | --rate R] [--basis source]
  ledger.py evidence list [--year Y] [--missing] [--json]   register, or purchase lines without a receipt
  ledger.py evidence link <evidence id> <entry id>
  ledger.py evidence unlink <evidence id> <entry id> --confirmed --subject S --reason R
  ledger.py evidence fix <evidence id> --confirmed --subject S --reason R [--date D] [--amount N] [--partner P] [--void [--replacement ID]]
  ledger.py evidence skip <entry id> --reason R   mark a line that needs no receipt (e.g. a bank fee shown on the statement)
  ledger.py evidence export --ids ID,ID   verified originals and register for the selected records
  ledger.py evidence retention ID        inspect classification and retention
  ledger.py receipt-review FILE       on-device read-only preview with field evidence
  ledger.py export YYYY [--receipts] [--pdf] [--books-only]   annual CSV files from a verified generation
  ledger.py backup init|save|verify|list|restore [generation]
  ledger.py evidence backup init|save|verify|list|protect|recover|restore [generation]
  ledger.py evidence month YYYY-MM   reconcile originals, applications, unlinked and manual files
  ledger.py evidence verify                         file present and SHA-256 unchanged
  ledger.py evidence rules [--name N] [--start YYYY-MM-DD]   write the correction/deletion rules document
  ledger.py check <year>            duplicates, unknown accounts, missing evidence, changes made outside the books
  ledger.py seal [--json]           compare posted entries and opening balances with the tamper-evident log (read-only)
  ledger.py opening <year>          opening balances used for the year and their change history (read-only)
  ledger.py procedure [--name N] [--start YYYY-MM-DD]   write the bookkeeping entry and correction procedure document
  ledger.py stripe-reconcile <YYYY-MM> [summary.csv activity.csv payouts.csv]  read-only Stripe comparison
  ledger.py stripe <YYYY-MM>        pending entries from the stripe-sales extension's saved monthly totals
  ledger.py ratio MATCH YYYY-MM-DD RATIO BASIS [--write]
  ledger.py bank <statement> [--private] [--account 普通預金] [--dry] [--rules draft.json]
                                    sort a bank statement (PDF/CSV/JSON): Stripe payouts and settings.rules
                                    become pending entries; the rest is listed for the AI

Workspace: $BRIDGE_HOME, else the current directory.
"""
import argparse
import contextlib
import io
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import chart
import closing
import return_form
import credential_text
import tax_codes
import fx_payments
import bank_rows
import journal_migration
import journal_batch
import journal_seal
import vouchers
import accruals
import matching
import fcntl
import json
import math
import os
import re
import subprocess
import sys
import tempfile
import unicodedata
from datetime import datetime, timedelta, timezone
from pathlib import Path

import evidence_audit as audit
import evidence_policy as policy
import foreign_money as money

ACCOUNTS = [
    ("現金", "asset"), ("普通預金", "asset"), ("Stripe残高", "asset"), ("Stripe係争金", "asset"), ("売掛金", "asset"), ("前払金", "asset"),
    ("工具器具備品", "asset"), ("開業費", "asset"), ("事業主貸", "asset"),
    ("買掛金", "liability"), ("未払金", "liability"), ("前受金", "liability"), ("預り金", "liability"), ("借入金", "liability"), ("事業主借", "liability"),
    ("元入金", "equity"),
    ("為替差益", "revenue"), ("為替差損", "expense"),
    ("売上高", "revenue"), ("雑収入", "revenue"),
    ("仕入高", "expense"), ("租税公課", "expense"), ("荷造運賃", "expense"), ("水道光熱費", "expense"),
    ("旅費交通費", "expense"), ("通信費", "expense"), ("広告宣伝費", "expense"), ("接待交際費", "expense"),
    ("損害保険料", "expense"), ("修繕費", "expense"), ("消耗品費", "expense"), ("減価償却費", "expense"),
    ("福利厚生費", "expense"), ("給料賃金", "expense"), ("外注工賃", "expense"), ("利子割引料", "expense"),
    ("地代家賃", "expense"), ("貸倒金", "expense"), ("支払手数料", "expense"), ("新聞図書費", "expense"),
    ("研修費", "expense"), ("雑費", "expense"), ("開業費償却", "expense"), ("固定資産除却損", "expense"),
]
TAX = tax_codes.CODES
KANI_PERCENT = {1: 90, 2: 80, 3: 70, 4: 60, 5: 50, 6: 40}
MONTH_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

WS = Path(os.environ.get("BRIDGE_HOME") or Path.cwd())
STORE = WS / "data" / "pack-store"
JOURNAL = STORE / "bookkeeping" / "group-journal"
PREOPENING = STORE / "bookkeeping" / "group-preopening" / "items.json"
EVIDENCE = STORE / "bookkeeping" / "group-evidence"
RECEIPTS = WS / "data" / "receipts"
RULES_DOC = WS / "data" / "docs" / "電子取引データの訂正及び削除の防止に関する事務処理規程.md"
PROCEDURE_DOC = WS / "data/docs/事業/事務処理規程_帳簿の入力と訂正.md"
KINDS = {"receipt": "領収書", "invoice": "請求書", "statement": "明細", "contract": "契約書", "other": "その他"}


def settings() -> dict:
    if _batch is not None and _batch.settings is not None:
        return _batch.settings
    f = STORE / "bookkeeping.json"
    data = json.loads(f.read_text(encoding="utf-8")) if f.exists() else {}
    chart.load(data, JOURNAL)
    if _batch is not None:
        _batch.settings = data
    return data


def accounts(s: dict, year=None) -> dict:
    out = dict(ACCOUNTS)
    if year is None:
        year = datetime.now().year
    for name, item in sorted(chart.select(s, year, out).items()):
        out[name] = item["type"]
    return out


_batch = None


def tax_profile(s, year, months=None):
    year = str(year)
    yearly = s.get("tax_by_year") or {}
    if year in yearly:
        return yearly[year] or {}
    used = False
    source = ((read_month(p.stem) for p in sorted(JOURNAL.glob(f"{year}-*.json")))
              if months is None else months.values())
    for month in source:
        if month.get("tax_default"):
            return month["tax_default"]
        used |= bool(month.get("entries"))
    if used:
        return {}
    b = s.get("business") or {}
    return {"tax_method": b.get("tax_method") or "menzei", "kani_type": b.get("kani_type") or 5,
            "invoice_no": b.get("invoice_no", ""), "invoice_date": b.get("invoice_date", "")}


def tax_periods(profile, year):
    periods = profile.get("periods", [profile])
    if not isinstance(periods, list) or not periods:
        return []
    out = []
    for item in periods:
        if not isinstance(item, dict) or item.get("tax_method") not in {"menzei","kani","2wari","3wari","honsoku"}:
            return []
        start = item.get("effective", f"{year}-01-01")
        if not isinstance(start, str) or not start.startswith(f"{year}-") or (out and start <= out[-1]["effective"]):
            return []
        for value in [start, item.get("invoice_date") or start]:
            try:
                if datetime.strptime(value, "%Y-%m-%d").date().isoformat() != value:
                    return []
            except (TypeError, ValueError):
                return []
        if item["tax_method"] == "kani" and str(item.get("kani_type",5)) not in "1 2 3 4 5 6".split():
            return []
        status = "exempt" if item["tax_method"] == "menzei" else "taxable"
        if item.get("tax_status",status) != status:
            return []
        out.append(dict(item,effective=start,tax_status=status))
    return out


def read_month(key: str) -> dict:
    f = JOURNAL / f"{key}.json"
    empty = {"v": 1, "schema_version": journal_migration.CURRENT, "month": key, "entries": []}
    if _batch:
        record = _batch.read(f, empty)
    else:
        record = json.loads(f.read_text(encoding="utf-8")) if f.exists() else empty
    try:
        journal_migration.version(record)
    except ValueError as exc:
        raise SystemExit(f"{key}: {exc}") from exc
    return record


def write_month(key: str, rec: dict) -> None:
    es = rec.get("entries") or []
    original = read_month(key)
    history = original.get("period_history", [])
    if history and history[-1]["action"] == "close":
        raise SystemExit(f"{key} は締め済みです。画面から理由を記録して解除してください")
    old = {x["id"]:x for x in original.get("entries", [])}
    new = {x["id"]:x for x in es}
    if len(new)!=len(es) or not old.keys() <= new.keys():
        raise SystemExit("CLI cannot delete or replace journal entries")
    for eid, row in new.items():
        prior = old.get(eid)
        if prior == row:
            continue
        credential_text.check(row)
        if row.get("status") == "pending" and (type(row.get("amount")) is not int or
                not 0 < row["amount"] <= bank_rows.MAX_YEN or row["dr"] == row["cr"]):
            raise SystemExit("Invalid pending journal posting")
        if not _batch and prior and row.get("receipt_skip"):
            # Receipt annotations cannot change the posting or truncate its audit trail.
            annotation = {k:v for k,v in row.items() if k not in ("history","receipt_skip")}
            if (annotation == {k:v for k,v in prior.items() if k not in ("history","receipt_skip")}
                    and row["history"][:-1] == prior.get("history", [])):
                continue
        if row.get("status")!="pending" or (prior and prior.get("status")!="pending"):
            raise SystemExit("CLI may only import pending entries")
    vouchers.validate(es)
    rec["index"] = {"count": sum(e.get("status") == "ok" for e in es), "pending": sum(e.get("status") == "pending" for e in es)}
    if any(row.get("fx") for row in es):
        rec["v"] = 2
    if _batch and "tax_default" not in rec:
        rec["tax_default"] = tax_profile(settings(), key[:4])
    if _batch:
        opening = opening_for(all_entries(), settings(), int(key[:4]))
        chart.freeze(settings(), key, rec, dict(ACCOUNTS), opening)
    body = json.dumps(rec, ensure_ascii=False, indent=1)
    if _batch:
        return _batch.stage(JOURNAL / f"{key}.json", body + "\n")
    if len(body.encode("utf-8")) > 256 * 1024:
        raise SystemExit(f"{key}: over 256KB")
    path = JOURNAL / f"{key}.json"
    try:
        journal_seal.protect(WS, path, rec, lambda: journal_batch.replace(path, body + "\n"))
    except PermissionError as exc:
        raise SystemExit(str(exc)) from exc


def debit_side(t: str) -> bool:
    return t in ("asset", "expense")


def balances(entries: list, s: dict, year: int, opening: dict | None = None) -> dict:
    accs, out = accounts(s, year), {}
    if opening is None:
        opening = (s.get("opening") or {}).get(str(year)) or {}
    for name, amt in opening.items():
        out[name] = out.get(name, 0) + int(amt or 0)
    for e in entries:
        a = int(e["amount"])
        out[e["dr"]] = out.get(e["dr"], 0) + (a if debit_side(accs.get(e["dr"], "expense")) else -a)
        out[e["cr"]] = out.get(e["cr"], 0) + (-a if debit_side(accs.get(e["cr"], "expense")) else a)
    return {k: v for k, v in out.items() if v}


def ctax(entries: list, s: dict, year: int) -> dict:
    b, accs = tax_profile(s, year), accounts(s, year)
    periods = tax_periods(b, year)
    if len(periods) != 1 or periods[0]["effective"] != f"{year}-01-01":
        msg = "年度内の切替・適用期間を確認してください" if periods else "年度の税務設定を確認してください"
        return dict(method=None, total=None, national=None, local=None, periods=periods, warn=[msg])
    b = periods[0]
    method = b["tax_method"]
    if method == "3wari" and not (
            year in (2027, 2028) and isinstance(b.get("invoice_no"), str)
            and re.fullmatch(r"T[0-9]{13}", b["invoice_no"])
            and "2023-10-01" <= (b.get("invoice_date") or "") <= periods[0]["effective"]
            and type(b.get("base_sales")) is int and 0 <= b["base_sales"] <= 10000000
            and b.get("three_eligible") is True):
        return dict(method=method, total=None, national=None, local=None, periods=periods,
                    warn=["3割特例は2027・2028年分のみ。登録番号・登録日・基準期間の課税売上高と適用要件を確認してください"])
    sm = {"sale10": 0, "sale8": 0, "buy10": 0, "buy8": 0}
    credits = {}  # tax-included purchases by (rate, deductible percentage)
    suppliers = {}
    for e in entries:
        if not vouchers.active(e):
            continue
        t, a = e.get("tax"), int(e["amount"])
        credit = tax_codes.credit(e)
        issue = "取引日・税区分・仕入先を確認してください" if credit is None else ""
        if t in tax_codes.PARTIAL and credit is not None and year >= 2025:
            name = norm(e["partner"])
            suppliers[name] = suppliers.get(name,0) + a
            if suppliers[name] > (100000000 if year >= 2027 else 1000000000):
                issue = "仕入先ごとの経過措置の上限を確認してください"
        if issue:
            return dict(method=method,total=None,national=None,local=None,periods=periods,
                        warn=[e["date"]+" "+issue])
        if t in tax_codes.NEUTRAL:
            continue
        if t.startswith("sale"):
            sm[t] += a if accs.get(e["cr"]) == "revenue" or e["cr"] == "事業主借" else -a
        else:
            key = t.split("_")[0]
            signed = a if accs.get(e["dr"]) in ("expense", "asset") else -a
            sm[key] += signed
            credits[key, credit] = credits.get((key, credit), 0) + signed
    # Forms 1-3, 2-3, 5-3 and 6 round each rate on its own, then add the columns.
    base10, base8 = (sm["sale10"] * 100 // 110 // 1000 * 1000, sm["sale8"] * 100 // 108 // 1000 * 1000)
    base = base10 + base8
    tax10, tax8 = base10 * 78 // 1000, base8 * 624 // 10000
    sales_tax = tax10 + tax8
    buy_tax = sum((n * 78 // 1100 if key == "buy10" else n * 624 // 10800) * pct // 100 for (key, pct), n in credits.items())
    deemed = {"2wari": 80, "3wari": 70, "kani": KANI_PERCENT.get(int(b.get("kani_type") or 5), 50)}.get(method)
    if method == "menzei":
        nat = 0
    elif deemed:
        nat = sales_tax - tax10 * deemed // 100 - tax8 * deemed // 100
    else:
        nat = sales_tax - buy_tax
    nat = max(0, nat // 100 * 100)
    local = nat * 22 // 7800 * 100
    warn = []
    if method == "2wari" and year > 2026:
        warn.append("2割特例は2026年分まで")
    return {"method": method, "periods": periods, "sum": sm, "base": base, "sales_tax": sales_tax, "buy_tax": buy_tax,
            "national": nat, "local": local, "total": nat + local, "warn": warn}


def contract_schedule(data, s):
    if not isinstance(data,dict):
        raise SystemExit("Expected a contract object")
    start = accruals.day(data.get("service_from")).year
    end = accruals.day(data.get("service_to")).year
    name = data.get("account", "売上高")
    initial = accounts(s,start)
    for year in range(start+1,end+1):
        if accounts(s,year).get(name)!=initial.get(name):
            raise SystemExit("Account type changes during the contract")
    return accruals.schedule(data,initial)


def same_fx(old, proposed):
    # Before v0.20 a quote had no structured rate date.
    previous = old.get("fx")
    if previous and not previous.get("rate_date"):
        previous = dict(previous, rate_date=old["date"])
    return previous == proposed.get("fx")


def cmd_add(path: str, contract=False, payment=False, preview=False) -> None:
    s = settings()
    items = json.loads(Path(path).read_text(encoding="utf-8"))
    credential_text.check(items)
    if payment:
        path = STORE / "bookkeeping/group-settlements/links.json"
        links = json.loads(path.read_text(encoding="utf-8"))["links"] if path.exists() else []
        voucher = fx_payments.prepare(items,stored_entries(),links)
        if voucher is None:
            print("added 0 entries (same settlement)")
            return
        if preview:
            print(json.dumps(voucher, ensure_ascii=False, indent=2))
            return
        items = [voucher]
    if contract:
        items = contract_schedule(items,s)
    errors, by_month = [], {}
    stored = stored_entries()
    known = [e for e in stored if vouchers.active(e)]
    if contract:
        existing = {e["ext"] for e in known if e.get("contract")==items[0]["contract"]}
        proposed = {e["ext"] for e in items}
        if existing and (not existing.issubset(proposed) or
                         any(e["ext"] not in existing and not e.get("cash_id") for e in items)):
            raise SystemExit("Contract schedule changed; review existing postings first")
    replaced = [e for e in stored if not vouchers.active(e) and e.get("moved_to")]
    external = {x["ext"]: x for x in known if x.get("ext")}
    for i, e in enumerate(vouchers.expand(items)):
        where = f"#{i + 1}"
        if not payment and ("fx_payment" in e or str(e.get("voucher","")).startswith("fx:")):
            raise SystemExit("Reserved FX payment identifier")
        if not isinstance(e.get("date"), str) or not DATE_RE.fullmatch(e["date"]):
            errors.append(f"{where}: date must be YYYY-MM-DD")
            continue
        accs = accounts(s,e["date"][:4])
        if e.get("dr") not in accs or e.get("cr") not in accs:
            errors.append(f"{where}: unknown account {e.get('dr')} / {e.get('cr')} (add it to settings.accounts first)")
        if e.get("dr") == e.get("cr"):
            errors.append(f"{where}: debit and credit are the same")
        if "fx" in e:
            receipt_date(e["date"])
            try:
                e["fx"], e["amount"] = money.resolve(e["fx"], e.get("amount"), e["date"])
            except ValueError as exc:
                errors.append(f"{where}: {exc}")
                continue
        if type(e.get("amount")) is not int or not 0 < e["amount"] <= 9007199254740991:
            errors.append(f"{where}: amount must be a positive integer (yen, tax included)")
        if e.get("tax", "") not in TAX | {""}:
            errors.append(f"{where}: tax must be one of {sorted(TAX)}")
        receipt_date(e["date"])
        accruals.dates(e)
        if not contract and str(e.get("ext","")).strip().startswith("period:"):
            raise SystemExit("Reserved contract identifier")
        ext = e.get("ext")
        if ext is not None and (not isinstance(ext, str) or not ext.strip() or len(ext) > 200):
            raise SystemExit(f"{where}: invalid external ID")
        if ext:
            ext = e["ext"] = ext.strip()
        def similar(x):
            return (x["date"] == e["date"] and x["amount"] == e["amount"] and
                    norm(x.get("partner") or "") == norm(e.get("partner") or "") and
                    (norm(e.get("partner") or "") or (x["dr"], x["cr"]) == (e["dr"], e["cr"])))
        def identical(x):
            return (similar(x) and accruals.dates(x)==accruals.dates(e)
                    and x.get("allocation_method")==e.get("allocation_method") and x.get("parts")==e.get("parts") and x.get("voucher")==e.get("voucher") and x["dr"] == e["dr"] and x["cr"] == e["cr"]
                    and x.get("tax", "") == e.get("tax", "") and same_fx(x, e)
                    and norm(x.get("memo") or "") == norm(e.get("memo") or ""))
        if ext in external:
            if not identical(external[ext]):
                errors.append(f"{where}: external ID conflict: {ext}")
            continue
        if not ext and (any(identical(x) for x in known) or any(identical(x) for x in replaced)):
            print(f"{where}: skipped duplicate; use a distinct external ID for a separate transaction")
            continue
        repeated = closing.clash(e, known, accs)
        if repeated:
            errors.append(f"{where}: {closing.message(e, repeated)}")
            continue
        if closing.suspect(e, known, accs, norm) or any(x["date"] == e["date"] and x["amount"] == e["amount"] and
               not (e.get("voucher") and e["voucher"] == x.get("voucher")) and
               (similar(x) or x["dr"] == e["dr"] or x["cr"] == e["cr"] or
                x.get("source","chat") != e.get("source","chat")) for x in known):
            print(f"{where}: possible duplicate; review on screen")
        if ext:
            external[ext] = e
        known.append(dict(e,status="pending",reversed_by=None,reverses=None))
        by_month.setdefault(e["date"][:7], []).append(e)
    if errors:
        raise SystemExit("\n".join(errors))
    vouchers.validate(known)
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    added = 0
    for key, es in sorted(by_month.items()):
        rec = read_month(key)
        rec.setdefault("entries", [])
        ids = {x["id"] for x in rec["entries"]}
        for e in es:
            n = 1
            while (eid := f"j-{e['date'].replace('-', '')}-{n:03d}") in ids:
                n += 1
            ids.add(eid)
            rec["entries"].append({
                **accruals.dates(e),
                **({"cash_id":e["cash_id"],"fx_payment":e["fx_payment"]} if payment else {}),
                **({k:e[k] for k in ("contract","cash_id","allocation_method") if k in e} if contract else {}),
                **({k:e[k] for k in ("voucher","part","parts")} if e.get("voucher") else {}),
                **({"ext": e["ext"]} if e.get("ext") else {}),
                "id": eid, "date": e["date"], "dr": e["dr"], "cr": e["cr"], "amount": e["amount"],
                "tax": e.get("tax", ""), "partner": e.get("partner", ""), "memo": e.get("memo", ""),
                **({"fx": e["fx"]} if "fx" in e else {}),
                "evidence": e.get("evidence", ""), "source": e.get("source", "chat"),
                "confidence": e.get("confidence", 0.5), "note": e.get("note", ""),
                "status": "pending", "history": [{"at": now, "by": "ai", "before": None}],
            })
            added += 1
        write_month(key, rec)
    print(f"added {added} entries (pending) to {', '.join(sorted(by_month))}")


def last_day(month: str) -> str:
    y, m = map(int, month.split("-"))
    nxt = datetime(y + (m == 12), m % 12 + 1, 1)
    return f"{month}-{(nxt - timedelta(days=1)).day:02d}"


def stripe_entries(month: str, t: dict) -> list:
    """Mirror of BK.stripeEntries in calc.js."""
    d, out = last_day(month), []
    sales = (t.get("plans") or 0) + (t.get("topup") or 0)
    if sales > 0:
        out.append({"ext": f"stripe:{month}:sales", "date": d, "dr": "Stripe残高", "cr": "売上高", "amount": sales, "tax": "sale10",
                    "partner": "Stripe", "memo": f"Stripe 売上 {month}（月額 {t.get('plans') or 0}・追加枠 {t.get('topup') or 0}・{t.get('charges') or 0}件）",
                    "confidence": 0.9, "note": "税込の決済額。国外の顧客がいれば課否を確かめる"})
    if (t.get("refunds") or 0) > 0:
        out.append({"ext": f"stripe:{month}:refunds", "date": d, "dr": "売上高", "cr": "Stripe残高", "amount": t["refunds"], "tax": "sale10",
                    "partner": "Stripe", "memo": f"Stripe 返金 {month}（{t.get('returned') or 0}件）", "confidence": 0.9, "note": ""})
    fees = t.get("fees")
    if fees:
        pos = fees > 0
        out.append({"ext": f"stripe:{month}:fees", "date": d, "dr": "支払手数料" if pos else "Stripe残高", "cr": "Stripe残高" if pos else "支払手数料",
                    "amount": abs(fees), "tax": "exempt", "partner": "Stripe", "memo": f"Stripe 決済手数料 {month}",
                    "confidence": 0.8, "note": "課否は Stripe の請求書で確かめる"})
    return out


def same_allocation(old, new):
    if old == new:
        return True
    if not old or not new:
        return False
    # Re-importing after the initial history registration must not rewrite old facts.
    a, b = dict(old), dict(new)
    if "effective" not in a:
        b.pop("effective",None)
    return checked_ratio(a.pop("ratio",None)) == checked_ratio(b.pop("ratio",None)) and a == b


def merge_ext(month: str, cands: list, source: str = "stripe") -> list:
    """Add or refresh candidates keyed by `ext`. Approved lines are never changed; differences are reported."""
    if not MONTH_RE.fullmatch(month):
        raise SystemExit("month must be YYYY-MM")
    rec = read_month(month)
    rec.setdefault("entries", [])
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    ids = {x["id"] for x in rec["entries"]}
    report = []
    for c in cands:
        c["amount"] = bank_rows.yen(c["amount"])
        cur = next((x for x in rec["entries"] if x.get("ext") == c["ext"] and vouchers.active(x)), None)
        if cur and cur.get("voucher"):
            raise SystemExit("reserved voucher identifier")
        if cur is None:
            n = 1
            while (eid := f"j-{c['date'].replace('-', '')}-{n:03d}") in ids:
                n += 1
            ids.add(eid)
            rec["entries"].append({"evidence": "", **c, "id": eid, "source": source, "status": "pending",
                                   "history": [{"at": now, "by": source, "before": None}]})
            report.append(("added", c))
        elif not same_allocation(cur.get("allocation"), c.get("allocation")):
            raise SystemExit(f"{month}: 按分の内訳が変わりました。元の仕訳を確認・取消してから再取込してください")
        elif cur["amount"] == c["amount"]:
            report.append(("same", c))
        elif cur["status"] == "pending":
            cur["history"] = (cur.get("history") or []) + [{"at": now, "by": source, "before": {"amount": cur["amount"], "memo": cur.get("memo")}}]
            cur.update(amount=c["amount"], memo=c["memo"])
            report.append(("updated", c))
        else:
            report.append(("differs", {**c, "approved": cur["amount"]}))
    write_month(month, rec)
    return report


def cmd_stripe(month: str) -> None:
    f = WS / ".bridge" / f"stripe-sales-{month}.json"
    if not f.exists():
        raise SystemExit(f"no saved Stripe totals for {month} (open the management screen on the Mac to fetch them)")
    cache = json.loads(f.read_text(encoding="utf-8"))
    if cache.get("state") != "ok":
        raise SystemExit(f"Stripe totals for {month} are not usable: state={cache.get('state')}")
    if month >= datetime.now(timezone(timedelta(hours=9))).strftime("%Y-%m"):
        raise SystemExit(f"{month} is not closed yet; import after the month ends")
    t = cache.get("totals") or {}
    if t.get("fees") is None:
        print("! fees are still pending in Stripe; the fee line is skipped (run again later)")
    candidates = stripe_entries(month, t)
    expected = {c["ext"]: c for c in candidates}
    for row in read_month(month)["entries"]:
        if not vouchers.active(row) or not (row.get("ext") or "").startswith(f"stripe:{month}:"):
            continue
        target = expected.get(row["ext"])
        if (not target or any(row[k] != target[k] for k in ("dr", "cr"))
                or (row["status"] == "ok" and row["amount"] != target["amount"])):
            raise SystemExit("Stripeの既存仕訳と集計が異なります。元の仕訳を確認してください")
    for kind, c in merge_ext(month, candidates):
        extra = f" (approved {c['approved']:,})" if kind == "differs" else ""
        print(f"{kind:<8} {c['dr']} / {c['cr']} {c['amount']:,}{extra}  {c['memo']}")
    print(f"checked at {cache.get('checked')} (JST)")


STRIPE_PAYOUT = ("STRIPE", "ストライプ")


def norm(text: str) -> str:
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", str(text)).upper())


def statement_rows(path: Path) -> list:
    """Read a MUFG PDF, bank CSV or normalized JSON from the user."""
    if path.suffix.lower() == ".json":
        return json.loads(path.read_text(encoding="utf-8"))
    import statement_reader
    try:
        if path.suffix.lower() == ".pdf":
            return statement_reader.pdf_rows(path)
        return bank_rows.with_ids(path, statement_reader.csv_rows(path), norm)
    except (ValueError, TypeError, KeyError) as exc:
        raise SystemExit(f"Invalid bank statement: {exc}") from exc


def rule_hits(r: dict, row: dict, text: str) -> bool:
    if not r.get("match") or norm(r["match"]) not in text:
        return False
    if r.get("kind") and r["kind"] != row["k"]:
        return False
    amt = int(row["amt"])
    return not (r.get("min") is not None and amt < r["min"] or r.get("max") is not None and amt > r["max"])


def checked_ratio(value):
    try:
        ratio = Decimal(str(value))
    except InvalidOperation:
        raise SystemExit("按分率は0〜1の数値を指定してください")
    if not ratio.is_finite() or not 0 <= ratio <= 1 or ratio.as_tuple().exponent < -16:
        raise SystemExit("按分率は0〜1の小数16桁以内で指定してください")
    return ratio


def allocation_period(rule, day):
    if "ratio_history" not in rule:
        return {"ratio":rule.get("ratio", 1), "basis":rule.get("note") or rule["match"]}
    history = rule["ratio_history"]
    if not isinstance(history, list):
        raise SystemExit("按分履歴の形式を確認してください")
    previous, selected = "", None
    for item in history:
        if not isinstance(item, dict) or not isinstance(item.get("basis"), str) or not item["basis"].strip():
            raise SystemExit("按分の根拠が必要です")
        start = receipt_date(item.get("effective"))
        checked_ratio(item.get("ratio"))
        if start <= previous:
            raise SystemExit("按分履歴は適用開始日の昇順で指定してください")
        previous = start
        if start <= day:
            selected = item
    if not selected:
        raise SystemExit(day+" に有効な按分率がありません。適用開始日と根拠を確認してください")
    return selected


def cmd_ratio(args):
    if len(args) not in (4,5) or args[4:] not in ([],["--write"]):
        raise SystemExit("ratio MATCH YYYY-MM-DD RATIO BASIS [--write]")
    match, start, rate, basis = args[:4]
    path = STORE / "bookkeeping.json"
    original = path.read_bytes() if path.exists() else b"{}"
    data = json.loads(original)
    rules = [r for r in data.get("rules",[]) if r.get("match") and norm(r["match"]) == norm(match)]
    if len(rules)!=1 or rules[0].get("personal") or not rules[0].get("account"):
        raise SystemExit("対象となる事業用ルールを1件に絞ってください")
    rule = rules[0]
    history = rule.setdefault("ratio_history", [])
    if not isinstance(history,list):
        raise SystemExit("按分履歴の形式を確認してください")
    rate = checked_ratio(rate)
    if not history and "ratio" in rule and rate != checked_ratio(rule["ratio"]):
        raise SystemExit("先に従来の割合と適用開始日・根拠を登録してください")
    history.append(dict(effective=start, ratio=str(rate), basis=basis.strip()))
    allocation_period(rule, start)
    rule.pop("ratio",None)
    if args[4:]:
        if path.is_symlink() or not path.exists() or path.read_bytes()!=original:
            raise SystemExit("事業の設定が変わりました。読み直してください")
        journal_batch.replace(path,json.dumps(data,ensure_ascii=False,indent=2)+"\n")
    print(json.dumps(dict(written=bool(args[4:]),match=match,ratio_history=history),ensure_ascii=False))


def bank_candidates(row: dict, rules: list, bank: str, private: bool):
    """Journal candidates for a statement row; None when it needs the AI or a person, [] when it is personal."""
    text = norm(row.get("raw") or row.get("memo") or "")
    if row["k"] not in ("in", "out"):
        raise SystemExit("Invalid bank direction")
    incoming, amt = row["k"] == "in", bank_rows.yen(row["amt"])
    # A private account only touches the books through the owner's accounts.
    side_in, side_out = ("事業主貸", "事業主借") if private else (bank, bank)
    if incoming and any(k in text for k in STRIPE_PAYOUT):
        return [{"dr": side_in, "cr": "Stripe残高", "amount": amt, "tax": "out", "partner": "Stripe",
                 "memo": "Stripe からの入金", "confidence": 0.95, "note": "", "rule": "stripe"}]
    for r in rules:
        if not rule_hits(r, row, text):
            continue
        if r.get("personal"):
            if private:
                return []
            dr, cr = (bank, "事業主借") if incoming else ("事業主貸", bank)
            return [dict(dr=dr, cr=cr, amount=amt, tax="out", partner=r.get("partner", ""),
                         memo=r.get("memo") or "私用分", confidence=float(r.get("confidence", 0.9)),
                         note="", rule=r["match"])]
        other = r.get("account")
        if not other:
            continue
        period = allocation_period(r, row["d"])
        ratio = checked_ratio(period["ratio"])
        part = int((amt * ratio).to_integral_value(rounding=ROUND_HALF_UP))
        memo = r.get("memo") or (row.get("raw") or row.get("memo") or "").strip()
        if ratio < 1:
            pct = format((ratio * 100).normalize(), "f")
            memo += f"（事業分 {pct}%・{amt:,}円のうち）"
        dr, cr = (side_in, other) if incoming else (other, side_out)
        out = [{"dr": dr, "cr": cr, "amount": part, "tax": r.get("tax", ""), "partner": r.get("partner", ""),
                "memo": memo, "confidence": float(r.get("confidence", 0.9)), "note": r.get("note", ""), "rule": r["match"]}]
        if ratio < 1 and not private:
            # On a business account the personal share is the owner's draw (or contribution).
            own = (side_in, "事業主借") if incoming else ("事業主貸", side_out)
            out.append({"dr": own[0], "cr": own[1], "amount": amt - part, "tax": "out", "partner": r.get("partner", ""),
                        "memo": f"{memo}の私用分", "confidence": out[0]["confidence"], "note": "", "rule": r["match"]})
        if sum(c["amount"] for c in out) + (amt - part if private else 0) != amt:
            raise SystemExit("按分額が元の金額に一致しません")
        if "ratio" in r or "ratio_history" in r:
            for c in out:
                c["allocation"] = dict(original=amt, ratio=str(ratio), date=row["d"],
                                       business=part, personal=amt-part, basis=period["basis"])
                if "effective" in period:
                    c["allocation"]["effective"] = period["effective"]
        return [c for c in out if c["amount"] > 0]
    return None


def read_preopening() -> dict:
    if _batch:
        return _batch.read(PREOPENING, {"v": 1, "items": []})
    return json.loads(PREOPENING.read_text(encoding="utf-8")) if PREOPENING.exists() else {"v": 1, "items": []}


def write_preopening(rec: dict) -> None:
    items = rec.get("items") or []
    credential_text.check(items)
    rec["index"] = {"count": sum(i.get("status") != "void" for i in items)}
    if _batch:
        return _batch.stage(PREOPENING, json.dumps(rec, ensure_ascii=False, indent=1) + "\n")
    PREOPENING.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=PREOPENING.parent, delete=False, suffix=".tmp") as tmp:
        tmp.write(json.dumps(rec, ensure_ascii=False, indent=1) + "\n")
    Path(tmp.name).replace(PREOPENING)


def to_preopening(c: dict, accs: dict) -> dict:
    """A pre-opening journal candidate becomes one start-up cost item (expense side, signed)."""
    owner = {"事業主貸", "事業主借"}
    if accs.get(c["dr"]) == "expense" or c["cr"] in owner:
        return {"account": c["dr"], "amount": c["amount"]}
    return {"account": c["cr"], "amount": -c["amount"]}


def preopening_entry(items: list, start: str) -> dict | None:
    """Mirror of BK.preopeningEntry: one line on the opening day for all kept items."""
    kept = [i for i in items if i.get("status") != "void"]
    total = sum(int(i["amount"]) for i in kept)
    if total <= 0:
        return None
    days = sorted(i["date"] for i in kept)
    return {"ext": "preopening:total", "date": start, "dr": "開業費", "cr": "事業主借", "amount": total, "tax": "out",
            "partner": "", "memo": f"開業費（{len(kept)}件・{days[0]}〜{days[-1]}）", "evidence": "開業費の明細",
            "confidence": 0.9, "note": "明細は「開業費」のタブで確かめる"}


def sync_preopening(s: dict) -> None:
    start = (s.get("business") or {}).get("start_date")
    entry = preopening_entry(read_preopening()["items"], start) if start else None
    if entry:
        for kind, c in merge_ext(start[:7], [entry], source="preopening"):
            extra = f" (approved {c['approved']:,})" if kind == "differs" else ""
            print(f"{kind:<8} {c['date']} 開業費 / 事業主借 {c['amount']:,}{extra}  {c['memo']}")


def cmd_preopening() -> None:
    s = settings()
    if not (s.get("business") or {}).get("start_date"):
        raise SystemExit("set business.start_date (YYYY-MM-DD) first")
    items = read_preopening()["items"]
    by = {}
    for i in items:
        if i.get("status") != "void":
            by[i["account"]] = by.get(i["account"], 0) + int(i["amount"])
    for k, v in sorted(by.items(), key=lambda x: -x[1]):
        print(f"  {k:<10} {v:>10,}")
    print(f"{sum(i.get('status') != 'void' for i in items)} items kept, {sum(i.get('status') == 'void' for i in items)} excluded")
    sync_preopening(s)


def adopted_rules():
    path = JOURNAL.parent / "group-insights" / "register.json"
    if not path.exists():
        return {}
    data = json.loads(path.read_text(encoding="utf-8"))
    if data.get("v") != 1 or not isinstance(data.get("rules"), list):
        raise SystemExit("分析のルールを確認してください")
    rules = {}
    for item in data["rules"]:
        key = norm(item["partner"])
        if not key or key in rules:
            raise SystemExit("分析の取引先名が空欄または重複しています")
        credential_text.check(item)
        rules[key] = dict(match=item["partner"], partner=item["partner"], kind="out",
                          account=item["account"], effective=receipt_date(item["from"]),
                          confidence=0.6, note="採用した分類案。税区分と用途を確認")
    return rules


def cmd_bank(path: str, private: bool, bank: str, dry: bool = False, rules_file: str | None = None) -> None:
    s = settings()
    rules = json.loads(Path(rules_file).read_text(encoding="utf-8")) if rules_file else (s.get("rules") or [])
    learned = {} if rules_file else adopted_rules()
    rows = statement_rows(Path(path))
    start = (s.get("business") or {}).get("start_date") or ""
    by_month, rest, personal, hits, pre = {}, [], 0, {}, []
    existing = stored_entries() + read_preopening()["items"]
    known_ids = {e.get("ext") for e in existing}
    identities = bank_rows.Identities([e for e in existing if vouchers.active(e)])
    for row in rows:
        receipt_date(row.get("d"))
        accs = accounts(s,row["d"][:4])
        row["amt"] = bank_rows.yen(row["amt"])
        cands = bank_candidates(row, rules, bank, private)
        learned_hit = False
        if cands is None and learned and row["k"] == "out" and row["d"] >= start:
            rule = learned.get(norm(row.get("raw") or row.get("memo") or ""))
            if rule and row["d"] >= rule["effective"] and accs.get(rule["account"]) == "expense":
                history = read_month(row["d"][:7]).get("period_history", [])
                if not history or history[-1]["action"] != "close":
                    cands = bank_candidates(row, [rule], bank, private)
                    learned_hit = True
        if cands is None:
            rest.append(row)
            continue
        if not cands:
            personal += 1
            continue
        source = str(row.get("source", Path(path).name)) + (f" p.{row['page']}" if row.get("page") else "")
        ext, fingerprint = identities.choose(row, "private" if private else bank,
            norm(row.get("raw") or row.get("memo") or ""), cands, source)
        if learned_hit and ext in known_ids:
            continue
        for i, c in enumerate(cands):
            if c["dr"] not in accs or c["cr"] not in accs:
                raise SystemExit(f"rule {c['rule']}: unknown account {c['dr']} / {c['cr']}")
            h = hits.setdefault(c.pop("rule"), [0, 0])
            h[0] += 1
            h[1] += c["amount"]
            identity = dict(bank_id=ext, bank_fingerprint=fingerprint, bank_has_id=bool(row.get("transaction_id")),
                            bank_has_balance=row.get("bal") is not None)
            line = {**c, **identity, "ext": ext + (f":{i}" if i else ""),
                    "date": row["d"], "evidence": source}
            owner_transfer = not private and (line["dr"] == "事業主貸" or line["cr"] == "事業主借")
            if row["d"] < start and not owner_transfer and "Stripe残高" not in (line["dr"], line["cr"]):
                # Before the opening day: keep as a start-up cost item, booked later as one line.
                pre.append({**identity, **({"allocation": line["allocation"]} if "allocation" in line else {}),
                            "ext": line["ext"], "date": line["date"], **to_preopening(line, accs), "tax": line["tax"],
                            "partner": line["partner"], "memo": line["memo"], "evidence": line["evidence"],
                            "note": line.get("note", ""), "confidence": line["confidence"]})
            else:
                by_month.setdefault(row["d"][:7], []).append(line)
    if pre:
        rec = read_preopening()
        known = {i["ext"] for i in rec["items"]}
        new = []
        for item in pre:
            if item["ext"] not in known:
                new.append(dict(item, status="ok"))
                known.add(item["ext"])
        print(f"start-up costs before {start}: {len(pre)} lines ({sum(i['amount'] for i in pre):,} yen), {len(new)} new")
        if not dry and new:
            rec["items"] += new
            write_preopening(rec)
        if not dry:
            sync_preopening(s)
    if dry:
        print("dry run (nothing written):")
        for month, cands in sorted(by_month.items()):
            for c in cands:
                print(f"  {c['date']} {c['dr']} / {c['cr']} {c['amount']:,}  {c['memo']}")
    else:
        for month, cands in sorted(by_month.items()):
            for kind, c in merge_ext(month, cands, source="bank"):
                extra = f" (approved {c['approved']:,})" if kind == "differs" else ""
                print(f"{kind:<8} {c['date']} {c['dr']} / {c['cr']} {c['amount']:,}{extra}  {c['memo']}")
    for name, (n, total) in hits.items():
        print(f"rule {name}: {n} lines, {total:,} yen booked")
    if private:
        print(f"{len(rest) + personal} other lines treated as personal (not booked)")
    else:
        print(f"{personal} lines marked personal by rules; {len(rest)} lines need a decision:")
        for r in rest:
            print(f"  {r['d']} {r['k']:<3} {int(r['amt']):>10,}  {norm(r.get('raw') or r.get('memo') or '')}")


# --- Fixed assets (mirror of calc.js) ---
# Straight-line rates in thousandths: the current method, then the pre-2007 one for private use.
RATE_NEW = {2: 500, 3: 334, 4: 250, 5: 200, 6: 167, 7: 143, 8: 125, 9: 112, 10: 100, 11: 91, 12: 84, 13: 77, 14: 72,
            15: 67, 16: 63, 17: 59, 18: 56, 19: 53, 20: 50}
RATE_OLD = {2: 500, 3: 333, 4: 250, 5: 200, 6: 166, 7: 142, 8: 125, 9: 111, 10: 100, 11: 90, 12: 83, 13: 76, 14: 71,
            15: 66, 16: 62, 17: 58, 18: 55, 19: 52, 20: 50, 21: 48, 22: 46, 23: 44, 24: 42, 25: 40,
            26: 39, 27: 37, 28: 36, 29: 35, 30: 34}


def months_between(a: str, b: str) -> int:
    y1, m1, d1 = map(int, a.split("-"))
    y2, m2, d2 = map(int, b.split("-"))
    return (y2 - y1) * 12 + (m2 - m1) - (1 if d2 < d1 else 0)


def entry_value(a: dict) -> dict:
    if not a.get("in_service") or a["acquired"] >= a["in_service"]:
        return {"value": a["cost"], "years": 0, "lost": 0}
    m = months_between(a["acquired"], a["in_service"])
    years = m // 12 + (1 if m % 12 >= 6 else 0)
    life = math.floor((a.get("life") or 4) * 1.5)
    lost = min(a["cost"] * 95 // 100, a["cost"] * 9 * RATE_OLD[life] * years // 10000)
    return {"value": a["cost"] - lost, "years": years, "lost": lost}


def validate_assets(assets):
    totals = {}
    for a in assets:
        cost, acquired = a["cost"], a["acquired"]
        start = a.get("in_service") or acquired
        end = a.get("disposed") or ""
        for day in (acquired, start, end or start):
            try:
                if datetime.strptime(day, "%Y-%m-%d").date().isoformat() != day:
                    raise ValueError()
            except (TypeError, ValueError):
                raise SystemExit("取得・供用・処分日を確認してください")
        if type(cost) is not int or not 0 < cost <= bank_rows.MAX_YEN or start < acquired or (end and end < start):
            raise SystemExit("取得価額・供用日・処分日を確認してください")
        if (a.get("life") or 4) not in RATE_NEW:
            raise SystemExit("耐用年数は2〜20年で入力してください。建物などは対象外です")
        if a.get("kind") == "lump3" and not 100000 <= cost < 200000:
            raise SystemExit("一括償却は10万円以上20万円未満です")
        if a.get("kind") == "small":
            limit = 300000 if acquired < "2026-04-01" else 400000
            if not 100000 <= cost < limit or not "2006-04-01" <= acquired <= "2029-03-31":
                raise SystemExit(f"少額特例は取得日時点で10万円以上{limit//10000}万円未満、2029年3月末取得分までです")
            y = start[:4]
            totals[y] = totals.get(y, 0) + cost
            if totals[y] > 3000000:
                raise SystemExit(f"{y}年の少額特例は年間300万円までです")
        if (end and a.get("disposal") not in ("sale","scrap")) or (not end and a.get("disposal")):
            raise SystemExit("処分日と売却・除却の区分を指定してください")
        if a.get("disposal") == "sale":
            if type(a.get("sale_price")) is not int or not 0 < a["sale_price"] <= bank_rows.MAX_YEN:
                raise SystemExit("売却代金を1円以上の整数で入力してください")
            if a.get("ratio") is not None and a["ratio"] != 1:
                raise SystemExit("兼用資産の売却は事業分を確認して個別に仕訳してください")


def percent(ratio) -> str:
    return format(round(checked_ratio(1 if ratio is None else ratio) * 100, 12).normalize(), "f")  # same digits as the screen


def dep_year(a: dict, year: int) -> dict:
    # The tax agency's return site rounds every depreciation amount up to the next yen.
    validate_assets([a])
    start = a.get("in_service") or a["acquired"]
    y0, life = int(start[:4]), a.get("life") or 4
    ratio = 1 if a.get("ratio") is None else checked_ratio(a["ratio"])
    bv, out, months = entry_value(a)["value"], None, 0
    expense = a["cost"] < 100000 or a.get("kind") == "small"
    for y in range(y0, year + 1):
        if a.get("kind") != "lump3" and a.get("disposed") and int(a["disposed"][:4]) < y:
            out, bv = {"opening": 0, "dep": 0, "months": 0}, 0
            break
        if expense:
            dep = bv if y == y0 else 0
        elif a.get("kind") == "lump3":
            dep = min(bv, -(-a["cost"] // 3)) if y - y0 < 3 else 0
        else:
            end_month = int(a["disposed"][5:7]) if (a.get("disposed") or "")[:4] == str(y) else 12
            months = end_month - (int(start[5:7]) if y == y0 else 1) + 1
            dep = min(max(bv - 1, 0), -(-a["cost"] * RATE_NEW[life] * months // 12000))
        if y == year:
            out = {"opening": bv, "dep": dep, "months": months}
        bv -= dep
    if out is None or year < y0:
        return {"opening": 0, "dep": 0, "months": 0, "biz": 0, "priv": 0, "closing": 0 if year < y0 else bv, "account": ""}
    biz = math.ceil(out["dep"] * ratio)
    removed = bv if a.get("kind") != "lump3" and (a.get("disposed") or "")[:4] == str(year) else 0
    return {**out, "biz": biz, "priv": out["dep"] - biz, "removed": removed, "closing": bv - removed, "account": "消耗品費" if expense else "減価償却費"}


def asset_entries(a: dict, year: int) -> list:
    out, ev, start = [], entry_value(a), a.get("in_service") or a["acquired"]
    if a.get("funded") != "booked" and int(start[:4]) == year:
        note = f"（私用から転用・取得価額 {a['cost']}円から {ev['lost']}円減価）" if ev["years"] else ""
        out.append({"ext": f"asset:{a['id']}:in", "date": start, "dr": "工具器具備品", "cr": "事業主借", "amount": ev["value"],
                    "tax": "out", "partner": "", "memo": a["name"] + note, "evidence": "固定資産台帳", "confidence": 0.9, "note": ""})
    d = dep_year(a, year)
    day = a["disposed"] if a.get("kind") != "lump3" and (a.get("disposed") or "").startswith(str(year)) else f"{year}-12-31"
    pct = percent(a.get("ratio"))
    if d["biz"] > 0:
        kind = "経費" if d["account"] == "消耗品費" else "減価償却"
        out.append({"ext": f"dep:{a['id']}:{year}:biz", "date": day, "dr": d["account"], "cr": "工具器具備品", "amount": d["biz"],
                    "tax": "out", "partner": "", "memo": f"{a['name']} の{year}年の{kind}（事業分 {pct}%）",
                    "evidence": "固定資産台帳", "confidence": 0.9, "note": ""})
    if d["priv"] > 0:
        out.append({"ext": f"dep:{a['id']}:{year}:priv", "date": day, "dr": "事業主貸", "cr": "工具器具備品", "amount": d["priv"],
                    "tax": "out", "partner": "", "memo": f"{a['name']} の{year}年の減価のうち私用分",
                    "evidence": "固定資産台帳", "confidence": 0.9, "note": ""})
    if (a.get("disposed") or "")[:4] == str(year):
        def add(tag, dr, cr, amount, memo, tax="out"):
            if amount:
                out.append(dict(ext=f"disposal:{a['id']}:{tag}", date=a["disposed"], dr=dr, cr=cr,
                                amount=amount, tax=tax, partner="", memo=a["name"]+" "+memo,
                                evidence="固定資産台帳", confidence=0.8, note="処分の根拠と重複を確認"))
        removed = d["removed"]
        if a["disposal"] == "sale":
            business = (a["cost"] < 100000 or a.get("kind") == "lump3") and not a.get("core_asset")
            add("basis", "事業主貸", "工具器具備品", removed, "売却時の帳簿価額")
            add("sale", "普通預金", "雑収入" if business else "事業主借", a["sale_price"],
                "売却（事業所得）" if business else "売却（譲渡所得・別途計算）", "sale10")
        else:
            loss = math.floor(removed * checked_ratio(1 if a.get("ratio") is None else a["ratio"]) + Decimal("0.5"))
            add("loss", "固定資産除却損", "工具器具備品", loss, "除却")
            add("private", "事業主貸", "工具器具備品", removed-loss, "除却の私用分")
    return out


def cmd_assets(year: int, write: bool) -> None:
    assets = settings().get("assets") or []
    validate_assets(assets)
    if not assets:
        print("no assets in settings.assets")
        return
    print(f"{'name':<16} {'entry':>9} {'opening':>9} {'dep':>8} {'biz':>8} {'closing':>9}")
    by_month = {}
    for a in assets:
        d, ev = dep_year(a, year), entry_value(a)
        print(f"{a['name'][:16]:<16} {ev['value']:>9,} {d['opening']:>9,} {d['dep']:>8,} {d['biz']:>8,} {d['closing']:>9,}")
        for c in asset_entries(a, year):
            by_month.setdefault(c["date"][:7], []).append(c)
    if not write:
        return
    expected = {c["ext"]: c for group in by_month.values() for c in group}
    existing = set()
    for e in stored_entries():
        if not vouchers.active(e):
            continue
        if e.get("ext") not in expected and (e.get("source") != "assets" or e["date"][:4] != str(year)):
            continue
        c = expected.get(e.get("ext"))
        if not c or e.get("ext") in existing or any(c[k] != e.get(k) for k in ("date", "dr", "cr", "amount", "tax")):
            raise SystemExit("登録済みの資産仕訳を確認・取消してから再作成してください: "+e["id"])
        existing.add(c["ext"])
    for month, cands in sorted(by_month.items()):
        missing = [c for c in cands if c["ext"] not in existing]
        if not missing:
            continue
        for kind, c in merge_ext(month, missing, source="assets"):
            extra = f" (approved {c['approved']:,})" if kind == "differs" else ""
            print(f"{kind:<8} {c['date']} {c['dr']} / {c['cr']} {c['amount']:,}{extra}  {c['memo']}")


def cmd_return(year: int, as_json: bool) -> None:
    closed = []
    for f in JOURNAL.glob(f"{year}-*.json"):
        history = json.loads(f.read_text(encoding="utf-8")).get("period_history") or []
        if history and history[-1].get("action") == "close":
            closed.append(f.stem)
    marks = STORE / "bookkeeping/group-return" / f"{year}.json"
    record = json.loads(marks.read_text(encoding="utf-8")) if marks.exists() else None
    result = return_form.build(sys.modules[__name__], stored_entries(), settings(), year, closed, record)
    # As in the annual export, a log that was never started is only a reminder.
    level = "warn" if journal_seal.status(WS)["state"] == "unstarted" else "stop"
    for problem in seal_problems():
        result["issues"].append({"level": level, "code": "seal", "text": problem})
    result["ready"] = not any(i["level"] == "stop" for i in result["issues"])
    print(json.dumps(result, ensure_ascii=False, indent=1) if as_json else return_form.text(result))


def all_entries() -> list:
    out = []
    for f in sorted(JOURNAL.glob("*.json")):
        out += json.loads(f.read_text(encoding="utf-8")).get("entries") or []
    vouchers.validate(out)
    return [e for e in out if e.get("status") == "ok"]


def opening_for(all_: list, s: dict, year: int) -> dict:
    """Roll forward from the most recent explicit opening, skipping inactive years."""
    manual = s.get("opening") or {}
    start = max((int(k) for k, v in manual.items() if k.isdigit() and int(k) <= year and v), default=0)
    opening = manual.get(str(start), {})
    years = {}
    for entry in all_:
        y = int(entry["date"][:4])
        if start <= y < year:
            years.setdefault(y, []).append(entry)
    # A dormant year still matters when a custom account expires.
    if start and start < year:
        years.setdefault(start, [])
    ordered = sorted(years)
    for y, following in zip(ordered, ordered[1:] + [year]):
        current = accounts(s, y)
        opening = carry(balances(years[y], s, y, opening), current)
        if opening.keys() - dict(ACCOUNTS).keys():
            for target in chart.boundaries(s, y, following):
                chart.require_carry(opening, current, accounts(s, target), target)
    return opening


def carry(bal: dict, accs: dict) -> dict:
    out, capital = {}, bal.get("元入金", 0)
    for name, v in bal.items():
        t = accs.get(name, "expense")
        if name == "事業主貸":
            capital -= v
        elif name == "事業主借" or t == "revenue":
            capital += v
        elif t == "expense":
            capital -= v
        elif name != "元入金" and v:
            out[name] = v
    if capital:
        out["元入金"] = capital
    return out


def balance_sheet(all_: list, s: dict, year: int, month: str | None = None) -> dict:
    """Mirror of BK.balanceSheet."""
    accs = accounts(s, year)
    opening = opening_for(all_, s, year)
    until = f"{month or f'{year}-12'}-31"
    close = balances([e for e in all_ if e["date"].startswith(str(year)) and e["date"] <= until], s, year, opening)
    def rows(types):
        return [{"name": n, "open": int(opening.get(n, 0)), "close": close.get(n, 0)} for n, t in accs.items()
                if t in types and n != "元入金" and (opening.get(n) or close.get(n))]
    assets, liabs = rows(["asset"]), rows(["liability"])
    profit = sum(v if accs.get(n) == "revenue" else -v for n, v in close.items() if accs.get(n) in ("revenue", "expense"))
    capital = {"open": int(opening.get("元入金", 0)), "close": close.get("元入金", 0)}
    total = {"assetsOpen": sum(r["open"] for r in assets), "assetsClose": sum(r["close"] for r in assets),
             "rightOpen": sum(r["open"] for r in liabs) + capital["open"],
             "rightClose": sum(r["close"] for r in liabs) + capital["close"] + profit}
    return {"assets": assets, "liabs": liabs, "capital": capital, "profit": profit, "total": total,
            "balanced": total["assetsOpen"] == total["rightOpen"] and total["assetsClose"] == total["rightClose"],
            "unknown": [n for n in close if n not in accs]}


def cmd_bs(year: int, month: str | None, as_json: bool) -> None:
    b = balance_sheet(all_entries(), settings(), year, month)
    if as_json:
        print(json.dumps(b, ensure_ascii=False, indent=1))
        return
    print(f"balance sheet {year} (opening / until {month or f'{year}-12'})")
    for title, rows in (("assets", b["assets"]), ("liabilities", b["liabs"])):
        print(f" {title}")
        for r in rows:
            print(f"  {r['name']:<10} {r['open']:>12,} {r['close']:>12,}")
    print(f"  {'元入金':<10} {b['capital']['open']:>12,} {b['capital']['close']:>12,}")
    print(f"  {'所得（控除前）':<10} {'':>12} {b['profit']:>12,}")
    t = b["total"]
    print(f" total assets {t['assetsOpen']:,} / {t['assetsClose']:,}   right side {t['rightOpen']:,} / {t['rightClose']:,}   "
          + ("balanced" if b["balanced"] else "NOT BALANCED"))


def stored_entries() -> list:
    out = []
    for f in sorted(JOURNAL.glob("*.json")):
        out += json.loads(f.read_text(encoding="utf-8")).get("entries") or []
    return out


def general_ledger(all_: list, s: dict, year: int, account: str) -> dict:
    """Mirror of BK.generalLedger (all_ = approved entries)."""
    t = accounts(s, year).get(account, "expense")
    sign = 1 if debit_side(t) else -1
    opening = int(opening_for(all_, s, year).get(account, 0) or 0)
    bal, debit, credit, rows = opening, 0, 0, []
    hits = [e for e in all_ if e["date"].startswith(str(year)) and account in (e["dr"], e["cr"])]
    for e in sorted(hits, key=lambda e: (e["date"], str(e.get("id", "")))):
        a, is_dr = int(e["amount"]), e["dr"] == account
        debit += a if is_dr else 0
        credit += 0 if is_dr else a
        bal += (a if is_dr else -a) * sign
        rows.append({"id": e.get("id"), "date": e["date"], "other": e["cr"] if is_dr else e["dr"], "memo": e.get("memo") or "",
                     "partner": e.get("partner") or "", "dr": a if is_dr else 0, "cr": 0 if is_dr else a, "balance": bal})
    return {"account": account, "type": t, "opening": opening, "rows": rows, "debit": debit, "credit": credit, "closing": bal}


HIRA_TO_KATA = {c: c + 0x60 for c in range(0x3041, 0x3097)}


def fold(x) -> str:
    """Mirror of the JS fold: width, case, spaces and hiragana/katakana are ignored."""
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", str(x or "")).lower()).translate(HIRA_TO_KATA)


def search(all_: list, q: dict) -> list:
    """Mirror of BK.search (all_ = every stored entry, any status)."""
    text, status = fold(q.get("text")), q.get("status") or "live"
    def hit(e):
        st = e.get("status")
        if (st == "void") if status == "live" else (status != "all" and st != status):
            return False
        if q.get("from") and e["date"] < q["from"]:
            return False
        if q.get("to") and e["date"] > q["to"]:
            return False
        a = int(e.get("amount") or 0)
        if q.get("min") not in (None, "") and a < float(q["min"]):
            return False
        if q.get("max") not in (None, "") and a > float(q["max"]):
            return False
        if q.get("account") and q["account"] not in (e.get("dr"), e.get("cr")):
            return False
        if text and text not in fold(money.label(e.get("fx"))) and not any(text in fold(e.get(k)) for k in ("memo", "partner", "note", "evidence")):
            return False
        return True
    return sorted(filter(hit, all_), key=lambda e: (e["date"], str(e.get("id", ""))))


def cmd_ledger(year: int, account: str, as_json: bool) -> None:
    s = settings()
    if account not in accounts(s, year):
        raise SystemExit(f"unknown account: {account}")
    g = general_ledger(all_entries(), s, year, account)
    if as_json:
        print(credential_text.redact(json.dumps(g, ensure_ascii=False, indent=1)))
        return
    print(f"general ledger {year} {account}  opening {g['opening']:,}")
    for r in g["rows"]:
        print(credential_text.redact(f" {r['date']}  {r['other']:<8} {r['dr'] or '':>10} {r['cr'] or '':>10} {r['balance']:>12,}  {r['partner']} {r['memo']}"))
    print(f" debit {g['debit']:,}  credit {g['credit']:,}  closing {g['closing']:,}")


def cmd_search(q: dict, as_json: bool) -> None:
    hits = search(stored_entries(), q)
    if as_json:
        print(credential_text.redact(json.dumps(hits, ensure_ascii=False, indent=1)))
        return
    for e in hits:
        mark = "" if e.get("status") == "ok" else f" [{e.get('status')}]"
        print(credential_text.redact(f" {e['date']}  {e['dr']}／{e['cr']}  {int(e['amount']):>10,}  {e.get('partner') or ''} {e.get('memo') or ''}{mark}"))
    print(f" {len(hits)} entries, total {sum(int(e['amount']) for e in hits):,}")


def cmd_settlements(month: str) -> None:
    path = STORE / "bookkeeping/group-settlements/links.json"
    data = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {"v": 1, "links": []}
    if data.get("v") != 1:
        raise SystemExit("Unsupported allocation version")
    entries = [e for e in all_entries() if vouchers.active(e)]
    result = {}
    s = settings()
    start = max((k for k,v in (s.get("opening") or {}).items() if k<=month[:4] and v), default="")
    prior = {e["id"] for e in entries if e["date"][:4]<start}
    entries = [e for e in entries if e["id"] not in prior]
    for name, side in (("売掛金","dr"),("未払金","cr"),("買掛金","cr"),("前受金","cr"),("前払金","dr")):
        rows = {e["id"]: {"id": e["id"], "date": e["date"], "partner": e.get("partner", ""),
                "memo": e.get("memo", ""), "origin": e[side] == name, "amount": e["amount"],
                "left": e["amount"], "available": e["amount"]} for e in entries if name in (e["dr"], e["cr"])}
        initial = (s.get("opening") or {}).get(start,{}).get(name,0)
        details = data.get("opening",{}).get(start,{}).get(name,[])
        if initial and not details:
            details = [dict(amount=initial,partner="期首残高")]
        if (any(type(x.get("amount")) is not int or x["amount"]*initial<=0 or not x.get("partner") for x in details)
                or sum(x["amount"] for x in details)!=initial):
            raise SystemExit(f"Opening details do not match: {name}")
        for i,x in enumerate(details):
            ident=f"opening:{start}:{name}:{i}"
            value=abs(x["amount"])
            rows[ident]=dict(id=ident,date=start+"-01-01",partner=x["partner"],memo="期首残高",
                             origin=x["amount"]>0,amount=value,left=value,available=value)
        shown, invalid = [], []
        for a in [*fx_payments.automatic_links(entries), *data["links"]]:
            if a.get("cancelled") or a.get("account") != name:
                continue
            o, pay, value = rows.get(a["origin"]), rows.get(a["payment"]), a["amount"]
            if a["payment"] in prior and (a["origin"] in prior or a["origin"].startswith("opening:")):
                continue
            if (not o or not pay or not o["origin"] or pay["origin"] or o["date"] > pay["date"]
                    or type(value) is not int or not 0 < value <= min(o["available"], pay["available"])):
                invalid.append(a["id"])
                continue
            for row in (o, pay):
                row["available"] -= value
            if pay["date"][:7] <= month:
                shown.append(a)
                for row in (o, pay):
                    row["left"] -= value
        outstanding = [r for r in rows.values() if r["date"][:7] <= month and r["left"]]
        result[name] = {"open": outstanding, "matches": shown, "invalid": invalid,
                        "balance": sum(r["left"] if r["origin"] else -r["left"] for r in outstanding)}
    print(json.dumps(result, ensure_ascii=False, indent=1))


def cmd_reconcile(month: str) -> None:
    """Read the same statement snapshots as the screen. Never create adjustment entries."""
    year, s = int(month[:4]), settings()
    path = STORE / "bookkeeping/group-reconcile" / f"{month}.json"
    snapshot = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {"v": 1, "month": month}
    if snapshot.get("v") != 1 or snapshot.get("month") != month:
        raise SystemExit("Invalid statement month or version")
    items = snapshot.get("items", {})
    entries = [e for e in stored_entries() if e["date"][:7] <= month]
    approved = [e for e in entries if e["status"] == "ok"]
    pending = [e for e in entries if e["status"] == "pending"]
    opening = opening_for(approved, s, year)
    book = balances([e for e in approved if e["date"].startswith(f"{year}-")], s, year, opening)
    rows = []
    for name in reconciliation_accounts(s, year):
        item = items.get(name, {})
        actual = item.get("amount")
        if name in items and (type(actual) is not int or abs(actual) > 9007199254740991):
            raise SystemExit(f"Invalid statement amount: {name}")
        value = book.get(name, 0)
        rows.append({"name": name, "book": value, "actual": actual, "basis": item.get("basis", ""),
                     "diff": None if actual is None else actual - value,
                     "pending": sum(name in (e["dr"], e["cr"]) for e in pending)})
        if "lines" in item:
            rows[-1]["matching"] = matching.match(approved,name,month,debit_side(accounts(s, year)[name]),item["lines"])
    print(json.dumps({"month": month, "rows": rows, "unmapped": sorted(set(items) - {r["name"] for r in rows})},
                     ensure_ascii=False, indent=1))


def reconciliation_accounts(s: dict, year=None) -> list:
    names = ["普通預金", "Stripe残高", "未払金", "売掛金", "買掛金", "現金", "前受金", "前払金"]
    defaults = dict(ACCOUNTS)
    return names + [n for n, t in accounts(s, year).items() if n not in defaults and t in ("asset", "liability")]


def cmd_summary(year: int, month: str | None, as_json: bool) -> None:
    s = settings()
    all_ = all_entries()
    es = [e for e in all_ if e["date"].startswith(f"{year}-") and (not month or e["date"][:7] <= month)]
    bal = balances(es, s, year, opening_for(all_, s, year))
    accs = accounts(s, year)
    rev = {k: v for k, v in bal.items() if accs.get(k) == "revenue"}
    exp = {k: v for k, v in bal.items() if accs.get(k) == "expense"}
    out = {"year": year, "until": month or f"{year}-12", "entries": len(es), "balances": bal,
           "revenue": sum(rev.values()), "expense": sum(exp.values()),
           "profit": sum(rev.values()) - sum(exp.values()), "ctax": ctax(es, s, year)}
    if as_json:
        print(json.dumps(out, ensure_ascii=False, indent=1))
        return
    print(f"{year} (until {out['until']}): {len(es)} entries")
    for k, v in bal.items():
        print(f"  {k:<10} {accs.get(k, '?'):<9} {v:>12,}")
    print(f"revenue {out['revenue']:,}  expense {out['expense']:,}  profit {out['profit']:,}")
    c = out["ctax"]
    if c["total"] is None:
        print("消費税の試算を保留中", *c["warn"])
        return
    print(f"consumption tax ({c['method']}): national {c['national']:,} + local {c['local']:,} = {c['total']:,}")
    for w in c["warn"]:
        print("  ! " + w)


# --- receipts (証憑) -------------------------------------------------------------

RECEIPT_ASSETS = {"工具器具備品", "前払金"}
NO_RECEIPT = {"減価償却費", "開業費償却"}


def needs_receipt(e: dict, accs: dict) -> bool:
    """Mirror of BK.needsReceipt."""
    if not vouchers.active(e) or e.get("receipt_skip") or re.match(r"^(dep|preopening|stripe):", e.get("ext") or "") or e["dr"] in NO_RECEIPT:
        return False
    return accs.get(e["dr"], "expense") == "expense" or e["dr"] in RECEIPT_ASSETS


def linked_ids(items: list) -> set:
    return {i for it in items if it.get("status") != "void" for i in it.get("entries") or []}


def receipt_gaps(all_: list, s: dict, year: int, items: list) -> list:
    """Mirror of BK.receiptGaps."""
    accs, linked = accounts(s, year), linked_ids(items)
    hits = [e for e in all_ if e["date"].startswith(str(year)) and needs_receipt(e, accs)
            and e.get("id") not in linked and not (e.get("moved_from") and e["moved_from"] in linked)]
    return sorted(hits, key=lambda e: (e["date"], str(e.get("id", ""))))


def day_num(d: str) -> int:
    return datetime(int(d[:4]), int(d[5:7]), int(d[8:10])).toordinal()


def receipt_matches(all_: list, item: dict) -> list:
    """Mirror of BK.receiptMatches."""
    if item.get("fx"):
        return []
    p = fold(item.get("partner"))
    def same(e):
        return bool(p) and any(p in fold(x) or (fold(x) and fold(x) in p) for x in (e.get("partner"), e.get("memo")))
    hits = [e for e in all_ if vouchers.active(e) and int(e.get("amount") or 0) == int(item["amount"])
            and abs(day_num(e["date"]) - day_num(item["date"])) <= 7]
    return sorted(hits, key=lambda e: (abs(day_num(e["date"]) - day_num(item["date"])), not same(e), str(e.get("id", ""))))


def read_evidence(key: str) -> dict:
    f = EVIDENCE / f"{key}.json"
    return json.loads(f.read_text(encoding="utf-8")) if f.exists() else {"v": 1, "month": key, "items": []}


def write_evidence(key: str, rec: dict) -> None:
    items = rec.get("items") or []
    rec["index"] = {"count": sum(i.get("status") != "void" for i in items), "linked": sum(bool(i.get("entries")) for i in items if i.get("status") != "void")}
    if any(row.get("policy_v") for row in items):
        rec["v"] = 3
    elif any(row.get("fx") for row in items):
        rec["v"] = 2
    body = json.dumps(rec, ensure_ascii=False, indent=1)
    if len(body.encode("utf-8")) > 256 * 1024:
        raise SystemExit(f"evidence {key}: over 256KB")
    EVIDENCE.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=EVIDENCE, delete=False, suffix=".tmp") as tmp:
        tmp.write(body + "\n")
    Path(tmp.name).replace(EVIDENCE / f"{key}.json")


def all_evidence() -> list:
    out = []
    for f in sorted(EVIDENCE.glob("*.json")) if EVIDENCE.exists() else []:
        out += json.loads(f.read_text(encoding="utf-8")).get("items") or []
    return out


def find_evidence(eid: str) -> tuple:
    for f in sorted(EVIDENCE.glob("*.json")) if EVIDENCE.exists() else []:
        rec = json.loads(f.read_text(encoding="utf-8"))
        for it in rec.get("items") or []:
            if it["id"] == eid:
                return f.stem, rec, it
    raise SystemExit(f"no evidence {eid}")


def sha256(path: Path) -> str:
    import hashlib
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def safe_name(text: str) -> str:
    t = re.sub(r'[\\/:*?"<>|\s]+', "", unicodedata.normalize("NFKC", str(text or "")))
    return t[:30] or "取引先不明"


def opt(argv: list, name: str, default=None):
    return argv[argv.index(name) + 1] if name in argv and argv.index(name) + 1 < len(argv) else default


def stamp(obj: dict, before, reason: str = "") -> None:
    obj["history"] = (obj.get("history") or []) + [{"at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "by": "ai",
                                                     **({"reason": reason} if reason else {}), "before": before}]


def receipt_entries():
    """Include individual preparation expenses only in the receipt view, never in financial totals."""
    rows = stored_entries()
    for i in read_preopening()["items"]:
        if i.get("ext"):
            rows.append({**i, "id": "pre:" + i["ext"], "ext": "", "dr": i["account"], "cr": "開業準備"})
    return rows


def validate_entry(entry_id, fx, amount):
    e = next((e for e in receipt_entries() if e.get("id") == entry_id and vouchers.active(e)), None)
    if not e:
        raise SystemExit(f"no entry {entry_id}")
    if fx and (amount is None or amount != e["amount"]):
        raise SystemExit("外貨証憑は円額を確認し、同額の仕訳を指定してください")
    if fx and e.get("fx") and (fx["currency"] != e["fx"]["currency"] or
                               money.number(fx["original"], "外貨額") != money.number(e["fx"]["original"], "外貨額")):
        raise SystemExit("仕訳と証憑の通貨または外貨額が一致しません")


def validate_split(entry_ids, amount) -> None:
    """A foreign receipt settled in several bank lines: the lines must add up to the receipt's yen amount."""
    if amount is None:
        raise SystemExit("外貨証憑の円額が未確定です。先に円額を確認してください")
    rows = {e.get("id"): e for e in receipt_entries() if vouchers.active(e)}
    missing = [x for x in entry_ids if x not in rows]
    if missing:
        raise SystemExit(f"no entry {missing[0]}")
    total = sum(rows[x]["amount"] for x in entry_ids)
    if total != amount:
        raise SystemExit(f"分割決済の仕訳の合計 {total}円 が証憑の円額 {amount}円 と一致しません")


def link_split(item: dict, entry_ids: list) -> None:
    if item.get("source") in ("book", "internal"):
        raise SystemExit("電子帳簿・内部資料は取引の証憑にできません")
    if not item.get("fx"):
        raise SystemExit("複数の仕訳への連携は外貨証憑だけです。円の証憑は1件ずつ連携してください")
    if item.get("entries"):
        raise SystemExit("既に連携済みです。複数の仕訳へつなぐときは、先に連携を外してください")
    if len(set(entry_ids)) != len(entry_ids):
        raise SystemExit("同じ仕訳を重ねて指定できません")
    validate_split(entry_ids, item.get("amount"))
    stamp(item, {"entries": []})
    item["entries"] = list(entry_ids)


def link(item: dict, entry_id: str, *, initial=True) -> None:
    if item.get("source") in ("book", "internal"):
        raise SystemExit("電子帳簿・内部資料は取引の証憑にできません")
    validate_entry(entry_id, item.get("fx"), item.get("amount"))
    if entry_id not in (item.get("entries") or []):
        if initial:
            stamp(item, {"entries": list(item.get("entries") or [])})
        item["entries"] = (item.get("entries") or []) + [entry_id]


def receipt_date(value):
    try:
        if DATE_RE.fullmatch(value or ""):
            return datetime.strptime(value, "%Y-%m-%d").date().isoformat()
    except ValueError:
        pass
    raise SystemExit("実在する取引日を YYYY-MM-DD で指定してください")


def receipt_amount(value):
    if not re.fullmatch(r"-?[0-9]{1,16}", value or "") or abs(int(value)) > 9007199254740991:
        raise SystemExit("円額は整数、外貨は --currency USD などと原額を指定してください")
    return int(value)


def cmd_evidence_add(argv: list) -> None:
    parser = argparse.ArgumentParser(prog="ledger.py evidence add", allow_abbrev=False)
    parser.add_argument("file")
    parser.add_argument("--date", required=True)
    parser.add_argument("--amount")
    parser.add_argument("--partner", default="")
    parser.add_argument("--currency", default="JPY")
    for field in ("jpy", "rate", "basis", "rate-date"):
        parser.add_argument("--" + field)
    parser.add_argument("--kind", default="receipt", choices=list(KINDS))
    parser.add_argument("--note", default="")
    parser.add_argument("--paper", action="store_true")
    policy.options(parser)
    links = parser.add_mutually_exclusive_group()
    links.add_argument("--entry")
    links.add_argument("--no-link", action="store_true")
    args = parser.parse_args(argv)
    src = Path(args.file).expanduser()
    if not src.is_file():
        raise SystemExit(f"not a file: {src}")
    d, partner = receipt_date(args.date), args.partner.strip()
    kind, entry, note = args.kind, args.entry, args.note
    document = args.source in ("book", "internal")
    meta = dict(date=d, policy_v=1)
    policy.apply(meta, args)
    if not partner or args.amount is None:
        raise SystemExit("取引先と金額が必要です。電子帳簿・内部資料では作成者と対象額（該当なしは0）を指定してください")
    fx = None
    if args.currency.upper() == "JPY":
        if any(v is not None for v in (args.jpy, args.rate, args.basis, args.rate_date)):
            raise SystemExit("円の証憑には換算を指定できません")
        amt = 0 if document and args.amount == "0" else receipt_amount(args.amount)
    else:
        fx, amt = money.receipt(args.currency, args.amount, args.jpy, args.rate, args.basis, d, args.rate_date)
    if entry:
        validate_entry(entry, fx, amt)
    digest = sha256(src)
    for it in all_evidence():
        if it.get("sha256") == digest:
            print(f"already saved as {it['id']} ({it.get('status')}): {it['file']}")
            return
    manual = (WS / "data/docs/事業/証憑").resolve()
    if src.resolve().is_relative_to(manual):
        dest = src.resolve()
        if src.is_symlink() or manual != (WS.resolve() / "data/docs/事業/証憑"):
            raise SystemExit("手動保存した原本はリンクを使わずに指定してください")
    else:
        folder = RECEIPTS / d[:4] / d[5:7]
        if document:
            folder /= args.source
        if folder.resolve() != WS.resolve() / folder.relative_to(WS):
            raise SystemExit("原本保存先にリンクを使えません")
        folder.mkdir(parents=True, exist_ok=True)
        token = fx["original"] + fx["currency"] if fx else str(amt)
        stem = f"{d.replace('-', '')}_{safe_name(partner)}_{token}"
        dest, n = folder / f"{stem}{src.suffix.lower()}", 2
        while dest.exists():
            dest, n = folder / f"{stem}_{n}{src.suffix.lower()}", n + 1
        import shutil
        with src.open("rb") as source, dest.open("xb") as target:
            shutil.copyfileobj(source, target)
        if sha256(dest) != digest:
            dest.unlink()
            raise SystemExit("copy check failed")
    eid = f"ev-{d.replace('-', '')}-{digest[:6]}"
    if any(i["id"] == eid for i in all_evidence()):
        eid += digest[6:18]
    item = {"id": eid, "amount": amt, "partner": partner, "kind": kind,
            **meta, "file": str(dest.resolve().relative_to(WS.resolve())), "abs": str(dest.resolve()),
            "sha256": digest, "size": dest.stat().st_size, "original": src.name, "entries": [], "note": note, "status": "ok",
            "saved_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "history": []}
    if fx:
        item["fx"] = fx
    msg = "not linked"
    if entry:
        link(item, entry)
        msg = f"linked to {entry}"
    elif not args.no_link and not fx and not document:
        taken = linked_ids(all_evidence())
        cands = [e for e in receipt_matches(receipt_entries(), item)
                 if e["id"] not in taken and e.get("moved_from") not in taken and not e.get("receipt_skip")
                 and not re.match(r"^(dep|preopening|stripe):", e.get("ext") or "")]
        if len(cands) == 1:
            link(item, cands[0]["id"])
            msg = f"linked to {cands[0]['id']} ({cands[0]['date']} {cands[0]['dr']}／{cands[0]['cr']} {cands[0].get('memo', '')})"
        elif cands:
            msg = "several candidates, link one with `evidence link`:\n" + "\n".join(
                f"  {e['id']}  {e['date']}  {e['dr']}／{e['cr']}  {e.get('partner') or ''} {e.get('memo') or ''}" for e in cands[:5])
    key = d[:7]
    rec = read_evidence(key)
    rec["items"].append(item)
    write_evidence(key, rec)
    print(f"saved {item['id']}: {item['file']} ({item['size']:,} bytes, sha256 {digest[:12]}…) — {msg}")


def cmd_evidence_list(argv: list) -> None:
    year = int(opt(argv, "--year", datetime.now().year))
    items = all_evidence()
    if "--missing" in argv:
        gaps = receipt_gaps(receipt_entries(), settings(), year, items)
        if "--json" in argv:
            print(json.dumps(gaps, ensure_ascii=False, indent=1))
            return
        for e in gaps:
            print(f" {e['id']}  {e['date']}  {e['dr']}／{e['cr']}  {int(e['amount']):>9,}  {e.get('partner') or ''} {e.get('memo') or ''}"
                  + (" [pending]" if e.get("status") == "pending" else ""))
        print(f" {len(gaps)} purchase lines without a receipt in {year}")
        return
    mine = [i for i in items if i["date"].startswith(str(year))]
    if "--json" in argv:
        print(json.dumps(mine, ensure_ascii=False, indent=1))
        return
    for i in mine:
        yen = f"{i['amount']:,}円" if i["amount"] is not None else "円額未確定"
        print(f" {i['id']}  {i['date']}  {money.label(i.get('fx'))} {yen}  {i.get('partner') or ''}  {KINDS.get(i.get('kind'), '')}  "
              f"{','.join(i.get('entries') or []) or 'not linked'}  {i['file']}" + (" [void]" if i.get("status") == "void" else ""))
    print(f" {len(mine)} receipts in {year}")


def correct(sub, argv):
    parser = argparse.ArgumentParser(prog=f"ledger.py evidence {sub}", allow_abbrev=False)
    parser.add_argument("eid")
    parser.add_argument("--confirmed", action="store_true")
    for name in ("subject", "reason", "operator"):
        parser.add_argument("--" + name, default="")
    if sub == "fix":
        for name in ("date", "amount", "partner", "replacement", "currency", "jpy", "rate", "basis", "rate-date"):
            parser.add_argument("--" + name)
        parser.add_argument("--void", action="store_true")
        policy.options(parser)
    elif sub == "link":
        parser.add_argument("entry", nargs="+")
    else:
        parser.add_argument("entry")
    args = parser.parse_args(argv)
    key, rec, it = find_evidence(args.eid)
    if it.get("status") == "void" and not (sub == "fix" and (args.extend_until or args.filing_deadline) and
            not any(getattr(args, k) is not None for k in ("date","amount","partner","replacement","currency",
                    "jpy","rate","basis","rate_date","received_at","received_basis","source","reference")) and not args.void):
        raise SystemExit("無効にした証憑は保存期間の延長のみ可能です")
    before = audit.snapshot(it)
    if sub == "fix":
        if args.source in ("paper", "electronic") and it.get("source") in ("book", "internal"):
            raise SystemExit("帳簿や内部資料を取引証憑へ転用できません。受領した原本を登録してください")
        if args.date is not None:
            it["date"] = receipt_date(args.date)
        if any(x is not None for x in (args.amount, args.currency, args.jpy, args.rate, args.basis, args.rate_date)):
            old_fx = it.get("fx", {})
            code = args.currency if args.currency is not None else old_fx.get("currency", "JPY")
            if code.upper() == "JPY":
                if any(x is not None for x in (args.jpy, args.rate, args.basis, args.rate_date)):
                    raise SystemExit("円の証憑には換算を指定できません")
                it["amount"] = receipt_amount(args.amount)
                it.pop("fx", None)
            else:
                original = args.amount if args.amount is not None else old_fx.get("original")
                if it.get("amount") is not None and old_fx and args.jpy is None and args.rate is None:
                    raise SystemExit("外貨の訂正時は円額と根拠も再確認してください")
                it["fx"], it["amount"] = money.receipt(code, original, args.jpy, args.rate, args.basis, it["date"], args.rate_date)
                if len(it.get("entries", [])) > 1:
                    validate_split(it["entries"], it["amount"])
                else:
                    for entry in it.get("entries", []):
                        validate_entry(entry, it["fx"], it["amount"])
        if args.partner is not None:
            if not args.partner.strip():
                raise SystemExit("取引先を空欄にはできません")
            it["partner"] = args.partner.strip()
        policy.apply(it, args)
        it["policy_v"] = 1
        if args.replacement is not None:
            if not args.void or args.replacement == args.eid:
                raise SystemExit("訂正版は --void と別の証憑IDを指定してください")
            new = find_evidence(args.replacement)[2]
            if new.get("status") == "void" or new.get("sha256") == it.get("sha256"):
                raise SystemExit("有効な別の訂正版が必要です")
            it["replacement"] = new["id"]
        if args.void:
            it["status"] = "void"
    elif sub == "unlink":
        if args.entry not in it["entries"]:
            raise SystemExit(f"{args.eid} is not linked to {args.entry}")
        it["entries"] = [x for x in it["entries"] if x != args.entry]
    elif len(args.entry) > 1:
        link_split(it, args.entry)
        write_evidence(key, rec)
        print(f"linked {args.eid} to {len(args.entry)} entries: {', '.join(args.entry)}")
        return
    else:
        args.entry = args.entry[0]
        if args.entry in it["entries"]:
            raise SystemExit("既に結び付いています")
        initial = not it["entries"] and not any(
            (h.get("before") or {}).get("entries") or (h.get("after") or {}).get("entries")
            for h in it.get("history", []))
        link(it, args.entry, initial=initial)
        if initial:
            write_evidence(key, rec)
            print(f"linked {args.eid} to {args.entry}")
            return
    with audit.application(RULES_DOC, it, before, args.reason, args.subject, args.operator, args.confirmed):
        new_key = it["date"][:7]
        if new_key != key:
            rec["items"].remove(it)
            other = read_evidence(new_key)
            other["items"].append(it)
            write_evidence(new_key, other)
        write_evidence(key, rec)
    print(f"updated {args.eid} 申請 {it['history'][-1]['request']}（原本は保持）")


def cmd_evidence_skip(argv: list) -> None:
    eid, reason = argv[0], opt(argv, "--reason")
    if not reason:
        raise SystemExit("--reason is required")
    for f in sorted(JOURNAL.glob("*.json")):
        rec = json.loads(f.read_text(encoding="utf-8"))
        for e in rec.get("entries") or []:
            if e.get("id") == eid:
                stamp(e, {"receipt_skip": e.get("receipt_skip")}, reason)
                e["receipt_skip"] = reason
                write_month(f.stem, rec)
                print(f"{eid}: no receipt needed ({reason})")
                return
    raise SystemExit(f"no entry {eid}")


def evidence_problems(refresh: bool = False) -> tuple:
    """Missing or changed receipt files. With refresh, store the current absolute path when the workspace moved."""
    problems, moved, n = [], 0, 0
    for f in sorted(EVIDENCE.glob("*.json")) if EVIDENCE.exists() else []:
        rec, dirty = json.loads(f.read_text(encoding="utf-8")), False
        for it in rec.get("items") or []:
            n += 1
            p = WS / it["file"]
            if not p.is_file():
                problems.append(f"missing file: {it['id']} {it['file']}")
            elif sha256(p) != it.get("sha256"):
                problems.append(f"changed since saved (sha256 differs): {it['id']} {it['file']}")
            elif refresh and it.get("abs") != str(p.resolve()):
                it["abs"], dirty, moved = str(p.resolve()), True, moved + 1
        if dirty:
            write_evidence(f.stem, rec)
    items = all_evidence()
    problems.extend(audit.check(RULES_DOC, items))
    known = {it["file"] for it in items}
    for file in RECEIPTS.rglob("*"):
        # Only filing records and their paired originals have a separate register.
        if re.fullmatch(r"filing-v1/[0-9]{4}/[0-9a-f]{24}/(record[.]json|original)", file.relative_to(RECEIPTS).as_posix()) and (file.parent / "record.json").is_file():
            continue
        if file.is_file() and not file.name.startswith(".") and str(file.relative_to(WS)) not in known:
            problems.append(f"台帳未登録 {file.relative_to(WS)}")
    return problems, moved, n


def cmd_evidence_verify() -> None:
    problems, moved, n = evidence_problems(refresh=True)
    print("\n".join(problems) if problems else f"all {n} receipts present and unchanged" + (f" ({moved} paths refreshed)" if moved else ""))


def cmd_evidence_rules(argv: list) -> None:
    if audit.document(RULES_DOC).exists():
        print(f"already exists: {audit.document(RULES_DOC).relative_to(WS)}")
        return
    s = settings().get("business") or {}
    name = (opt(argv, "--name") or "").strip()
    if not name or "|" in name or "\n" in name:
        raise SystemExit("--name に処理担当者本人の氏名を指定してください")
    start = opt(argv, "--start") or s.get("start_date") or datetime.now().date().isoformat()
    y, m, d = (int(x) for x in receipt_date(start).split("-"))
    wareki = f"令和{y - 2018}年{m}月{d}日" if y >= 2019 else start
    tpl = (Path(__file__).parent / "rules-template.md").read_text(encoding="utf-8")
    RULES_DOC.parent.mkdir(parents=True, exist_ok=True)
    RULES_DOC.write_text(tpl.replace("{name}", name).replace("{start}", wareki), encoding="utf-8")
    print(f"wrote {RULES_DOC.relative_to(WS)}")


def cmd_procedure(argv: list) -> None:
    if PROCEDURE_DOC.exists():
        print(f"already exists: {PROCEDURE_DOC.relative_to(WS)}")
        return
    name = (opt(argv, "--name") or "").strip()
    if not name or "|" in name or "\n" in name:
        raise SystemExit("--name に処理担当者本人の氏名を指定してください")
    start = opt(argv, "--start") or (settings().get("business") or {}).get("start_date")
    if not start:
        raise SystemExit("--start に施行日を指定してください")
    y, m, d = (int(x) for x in receipt_date(start).split("-"))
    wareki = f"令和{y - 2018}年（{y}年）{m}月{d}日"
    tpl = (Path(__file__).parent / "procedure-template.md").read_text(encoding="utf-8")
    PROCEDURE_DOC.parent.mkdir(parents=True, exist_ok=True)
    PROCEDURE_DOC.write_text(tpl.replace("{name}", name).replace("{start}", wareki), encoding="utf-8")
    print(f"wrote {PROCEDURE_DOC.relative_to(WS)}")


SEAL_KINDS = {"changed": "内容が変わっています", "missing": "消えています", "added": "記録にない追加です"}


def seal_text(issue: dict) -> str:
    kind, _, rest = issue["item"].partition(":")
    label = {"entry": "仕訳", "period": "締めの履歴", "opening": "期首残高"}[kind] + " " + rest.replace(":", " ")
    before, after = issue["before"] or {}, issue["after"] or {}
    parts = [f"{k} {before.get(k, 'なし')} → {after.get(k, 'なし')}" for k in dict.fromkeys([*before, *after])
             if before.get(k) != after.get(k)] if before and after else []
    if issue["kind"] == "changed" and not parts:
        parts = ["日付・科目・金額・状態以外（摘要・取引先・履歴など）"]
    elif not parts:
        parts = [" ".join(str(v) for v in (before or after).values())]
    return f"{label} が{SEAL_KINDS[issue['kind']]}（{'、'.join(parts)}）"


def seal_problems() -> list:
    found = journal_seal.status(WS)
    if found["state"] in ("ok", "empty"):
        return []
    return [journal_seal.MESSAGES[found["state"]], *map(seal_text, found["issues"])]


def cmd_seal(as_json: bool) -> None:
    found = journal_seal.status(WS)
    if as_json:
        print(json.dumps({k: v for k, v in found.items() if k != "token"}, ensure_ascii=False, indent=1))
        return
    print("\n".join(seal_problems()) or f"一致 {found['items']}件（記録の開始 {found['since'] or 'まだ確定した仕訳がありません'}）")


def cmd_opening(year: int) -> None:
    s = settings()
    history = [e for e in s.get("opening_history") or [] if str(e.get("year")) == str(year)]
    print(json.dumps({"year": year, "explicit": (s.get("opening") or {}).get(str(year)) or None,
                      "used": opening_for(all_entries(), s, year), "history": history}, ensure_ascii=False, indent=1))


def backup_enabled():
    return (WS / "data/receipt-backups").exists() or (WS / ".bookkeeping-local").exists()


def receipt_backup(*args):
    tool = Path(__file__).resolve().with_name("receipt_backup.cjs")
    try:
        proc = subprocess.run(["node", str(tool), *args], cwd=WS, text=True, capture_output=True)
    except OSError as error:
        raise RuntimeError("証憑バックアップには Node.js が必要です") from error
    if proc.returncode:
        raise RuntimeError(proc.stderr.strip() or "証憑バックアップ失敗")
    return proc.stdout.strip()


def cmd_evidence(argv: list) -> None:
    if argv and argv[0] == "export":
        import annual_export
        return annual_export.selected(sys.modules[__name__], argv[1:])
    if argv and argv[0] in ("retention", "delete"):
        if len(argv) != 2:
            raise SystemExit("evidence retention ID")
        item = find_evidence(argv[1])[2]
        if argv[0] == "delete":
            raise SystemExit(policy.protection(item))
        print(json.dumps({**{k: item.get(k) for k in policy.FIELDS}, "protection": policy.protection(item)}, ensure_ascii=False))
        return
    if not argv or argv[0] not in {"add", "fix", "link", "unlink", "verify", "rules", "skip", "backup", "month"}:
        return evidence_command(argv)
    try:
        if argv[0] == "backup":
            if argv[1:2] in (["guard"], ["snapshot"]):
                raise SystemExit(__doc__)
            print(receipt_backup(*argv[1:]))
            return
        active = backup_enabled()
        if active and argv[0] not in {"verify", "month"}:
            receipt_backup("guard")
        evidence_command(argv)
        if active:
            try:
                print(receipt_backup("save"))
            except RuntimeError as error:
                raise SystemExit(f"証憑処理後のバックアップ未完了。登録操作を繰り返さず台帳を確認してください。{error}")
    except RuntimeError as error:
        raise SystemExit(str(error)) from error


def evidence_command(argv: list) -> None:
    sub, rest = (argv[0] if argv else ""), argv[1:]
    if sub == "add" and rest:
        return cmd_evidence_add(rest)
    if sub == "list":
        return cmd_evidence_list(rest)
    if sub in ("link", "unlink", "fix"):
        return correct(sub, rest)
    if sub == "skip" and rest:
        return cmd_evidence_skip(rest)
    if sub == "month":
        if len(rest) != 1 or not MONTH_RE.fullmatch(rest[0]):
            raise SystemExit("evidence month YYYY-MM")
        month = rest[0]
        problems, _, total = evidence_problems()
        items = all_evidence()
        gaps = receipt_gaps(receipt_entries(), settings(), int(month[:4]), items)
        print(f"{month} 台帳 {sum(i['date'].startswith(month) for i in items)}件（無効を含む） / 全期間の原本点検 {total}件 / 異常 {len(problems)}件")
        for problem in problems:
            print(problem)
        for e in gaps:
            if e["date"].startswith(month):
                print(f"証憑なし {e['id']} {e['date']} {e['amount']}円 {e.get('partner', '')}")
        for i in items:
            if i["date"].startswith(month):
                label = policy.CLASSES.get(i.get("source"), "区分未確認")
                print(f"{i['id']} {label} 受領 {i.get('received_at') or '未確認'} 期限 {i.get('retain_until') or '未設定'} {policy.protection(i)}")
            if i["date"].startswith(month) and i.get("status") != "void" and i.get("fx") and i["amount"] is None:
                print(f"円額未確定 {i['id']} {money.label(i['fx'])}")
            if (i["date"].startswith(month) and i.get("status") != "void" and not i.get("entries")
                    and i.get("source") not in ("book", "internal")):
                print(f"仕訳未連携 {i['id']} {i['file']}")
        manual = WS / "data/docs/事業/証憑"
        indexed = {WS / i["file"] for i in items}
        for p in sorted(manual.rglob("*")):
            if p in indexed:
                continue
            if p.is_file() and not p.name.startswith(".") and (p.name.startswith((month, month.replace("-", ""))) or not re.match(r"^\d{4}-?\d{2}", p.name)):
                print(f"手動で原本を確認 {p.relative_to(WS)}")
        print("メール・決済サービスとの照合、手動保存分の内容確認は別途必要です。")
        return
    if sub == "verify":
        return cmd_evidence_verify()
    if sub == "rules":
        return cmd_evidence_rules(rest)
    raise SystemExit(__doc__)


def stripe_reports(months, files=()):
    folder = STORE / "bookkeeping/group-stripe"
    reports = {f.stem: json.loads(f.read_text(encoding="utf-8")) for f in folder.glob("*.json")}
    tool = Path(__file__).with_name("stripe_report.cjs")
    try:
        proc = subprocess.run(["node", str(tool), *(str(Path(f).resolve()) for f in files)],
                              input=json.dumps(dict(months=months, reports=reports, settings=settings(),
                                                    entries=stored_entries()), ensure_ascii=False),
                              text=True, capture_output=True)
    except FileNotFoundError:
        raise SystemExit("Stripe照合にはNode.jsが必要です")
    if proc.returncode:
        raise SystemExit(proc.stderr.strip())
    return json.loads(proc.stdout)


def cmd_check(year: int) -> None:
    accs = accounts(settings(),year)
    seen, issues = {}, []
    for f in sorted(JOURNAL.glob(f"{year}-*.json")):
        for e in json.loads(f.read_text(encoding="utf-8")).get("entries") or []:
            if not vouchers.active(e):
                continue
            key = e["date"], e["amount"]
            prior = next((x for x in seen.get(key,[]) if not (e.get("voucher") and e["voucher"] == x.get("voucher"))
                          and (x["dr"]==e["dr"] or x["cr"]==e["cr"] or x.get("source")!=e.get("source") or
                               (e.get("partner") and norm(e["partner"])==norm(x.get("partner") or "")))),None)
            if prior:
                issues.append(f"possible duplicate: {e['id']} = {prior['id']}")
            seen.setdefault(key,[]).append(e)
            if tax_codes.credit(e) is None:
                issues.append(f"tax missing: invalid date, supplier or code for {e['id']}")
            for side in ("dr", "cr"):
                if e[side] not in accs:
                    issues.append(f"unknown account: {e['id']} {e[side]}")
            if e.get("status") == "pending":
                issues.append(f"pending: {e['id']} {e['date']} {e['memo']}")
    issues += seal_problems()
    issues += evidence_problems()[0]
    if backup_enabled():
        try:
            print(receipt_backup("verify"))
        except RuntimeError as error:
            issues.append(str(error))
    gaps = receipt_gaps(receipt_entries(), settings(), year, all_evidence())
    if gaps:
        issues.append(f"{len(gaps)} purchase lines without a receipt (ledger.py evidence list --year {year} --missing)")
    saved = sorted(p.stem for p in (STORE / "bookkeeping/group-stripe").glob(f"{year}-*.json"))
    if saved:
        for result in stripe_reports(saved):
            issues.extend(f"Stripe {result['month']} {msg}" for msg in result["issues"])
    # Payouts are booked against Stripe残高 when they arrive; a negative month end means sales are missing.
    s = settings()
    approved = all_entries()
    opening = opening_for(approved, s, year)
    for m in range(1, 13):
        key = f"{year}-{m:02d}"
        if not (JOURNAL / f"{key}.json").exists():
            continue
        es = [e for e in approved if e["date"].startswith(f"{year}-") and e["date"][:7] <= key]
        bal = balances(es, s, year, opening).get("Stripe残高", 0)
        if bal < 0:
            issues.append(f"Stripe残高 is {bal:,} at the end of {key}: review opening balances, payouts, refunds and sales")
    print("\n".join(issues) if issues else "no issues")


def validate_startup(batch):
    paths = set(JOURNAL.glob("*.json")) | {p for p in batch.after if p.parent == JOURNAL}
    deltas = {}
    for path in paths:
        for e in batch.read(path, {}).get("entries", []):
            if vouchers.active(e) and "開業費" in (e["dr"], e["cr"]):
                day = e["date"]
                deltas[day] = deltas.get(day, 0) + (e["amount"] if e["dr"] == "開業費" else -e["amount"])
    opening = {y:v.get("開業費", 0) for y,v in (settings().get("opening") or {}).items() if v}
    balance = 0
    for day in sorted(set(deltas) | set(opening)):
        balance = opening.get(day, balance) + deltas.get(day, 0)
        if balance < 0:
            raise SystemExit(day + " 開業費の残高を超えています")


def main(argv: list) -> None:
    global _batch
    # Receipt text must never reach dispatcher arguments or acquire a write lock.
    if argv[:1] == ["receipt-review"]:
        if len(argv) != 2:
            raise SystemExit("receipt-review FILE")
        import receipt_reader
        print(json.dumps(receipt_reader.preview(argv[1], fields=True), ensure_ascii=False))
        return
    batch = journal_batch.Batch(JOURNAL.parent)
    importing = argv and argv[0] in {"migrate", "chart", "add", "fx-settle", "accrue", "bank", "assets", "stripe", "preopening"}
    # Readers, exports and backups must check for interruption AFTER waiting.
    protected = os.path.lexists(WS / ".bridge/journal-owner-mode")
    fd = os.open(WS, os.O_RDONLY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        if protected and batch.undo.exists():
            fcntl.flock(fd, fcntl.LOCK_UN)
            batch.request({})
            fcntl.flock(fd, fcntl.LOCK_EX)
            if batch.undo.exists():
                raise SystemExit("中断した仕訳の復旧が必要です")
        else:
            batch.recover()
        if not importing:
            if protected and argv[:2] == ["evidence", "skip"]:
                raise SystemExit("本人確認モードでは確定仕訳への直接追記はできません")
            return dispatch(argv)
        _batch = batch
        with contextlib.redirect_stdout(io.StringIO()) as output:
            dispatch(argv)
        if batch.after:
            validate_startup(batch)
        if protected and batch.after:
            # The trusted writer rechecks every before-image under its own lock.
            fcntl.flock(fd, fcntl.LOCK_UN)
            batch.request(batch.changes())
        else:
            try:
                batch.commit()
            except (OSError,RuntimeError,ValueError,KeyError,TypeError) as exc:
                if argv[0]!="migrate":
                    raise
                raise SystemExit(f"移行を中止しました。復旧状況を確認してください。{exc}") from exc
        print(credential_text.redact(output.getvalue()), end="")
    finally:
        _batch = None
        os.close(fd)


def dispatch(argv: list) -> None:
    if argv[:1] == ["filing"]:
        import filing
        try:
            return filing.main(sys.modules[__name__], argv[1:])
        except (OSError, ValueError, KeyError, TypeError, RuntimeError) as exc:
            raise SystemExit("申告記録: " + (str(exc) if isinstance(exc, RuntimeError) else "資料・保存先・記録の形式を確認してください")) from None
    if argv[:1]==["migrate"]:
        if argv[1:] not in ([],["--write"]):
            raise SystemExit("migrate [--write]")
        try:
            result = journal_migration.prepare(sys.modules[__name__],_batch,bool(argv[1:]))
        except (OSError, RuntimeError, ValueError, KeyError, TypeError) as exc:
            raise SystemExit(f"移行前検査で停止しました。{exc}") from exc
        print(json.dumps(result,ensure_ascii=False))
        return
    if argv[:1]==["ratio"]:
        return cmd_ratio(argv[1:])
    if len(argv) in (2,3) and argv[0]=="chart" and re.fullmatch("[1-9][0-9]{3}",argv[1]) and argv[2:] in ([],["--freeze"]):
        year = argv[1]
        s = settings()
        profile = chart.select(s,year,dict(ACCOUNTS))
        if len(argv)==3:
            opening = opening_for(all_entries(), s, int(year))
            paths = sorted(JOURNAL.glob(f"{year}-*.json"))
            for path in paths or [JOURNAL / f"{year}-01.json"]:
                record = read_month(path.stem)
                old = record.get("account_profile",[])
                names = {e[k] for e in record["entries"] for k in ("dr","cr")}
                if names - accounts(s,year).keys():
                    raise SystemExit("Unknown account in "+path.stem)
                chart.freeze(s,path.stem,record,dict(ACCOUNTS),opening)
                if record.get("account_profile",[]) != old:
                    body = json.dumps(record,ensure_ascii=False,indent=1)
                    _batch.stage(path,body+"\n")
        print(json.dumps(profile,ensure_ascii=False,indent=2))
        return
    if len(argv)==2 and argv[0]=="fx-open" and MONTH_RE.fullmatch(argv[1]):
        print(json.dumps(fx_payments.positions(stored_entries(),argv[1]),ensure_ascii=False,indent=2))
        return
    if len(argv) in (2,3) and argv[0]=="fx-settle" and argv[2:] in ([],["--write"]):
        return cmd_add(argv[1],payment=True,preview=len(argv)==2)
    if argv[:1]==["accrue"]:
        if len(argv) not in (2,3) or argv[2:] not in ([],["--write"]):
            raise SystemExit("accrue contract.json [--write]")
        if len(argv)==3:
            return cmd_add(argv[1],contract=True)
        data = json.loads(Path(argv[1]).read_text(encoding="utf-8"))
        print(json.dumps(contract_schedule(data,settings()),ensure_ascii=False,indent=1))
        return
    if argv[:1] == ["backup"]:
        return cmd_evidence(["backup", *argv[1:]])
    if argv[:1] == ["export"]:
        flags = set(argv[2:])
        if (len(argv) < 2 or not re.fullmatch(r"[1-9][0-9]{3}", argv[1])
                or len(flags) != len(argv[2:]) or flags - {"--receipts", "--pdf", "--books-only"}):
            raise SystemExit("export YYYY [--receipts] [--pdf] [--books-only]")
        import annual_export
        return annual_export.export(sys.modules[__name__], int(argv[1]), "--receipts" in flags, "--pdf" in flags, books_only="--books-only" in flags)
    if len(argv) >= 2 and argv[0] == "add":
        if len(argv) != 2:
            raise SystemExit("add は承認待ち専用です。--ok は使えません。画面で承認してください")
        return cmd_add(argv[1])
    if len(argv) == 2 and argv[0] == "settlements" and MONTH_RE.fullmatch(argv[1]):
        return cmd_settlements(argv[1])
    if len(argv) == 2 and argv[0] == "reconcile" and MONTH_RE.fullmatch(argv[1]):
        return cmd_reconcile(argv[1])
    if len(argv) >= 2 and argv[0] == "summary":
        m = argv[argv.index("--month") + 1] if "--month" in argv else None
        if m and not MONTH_RE.match(m):
            raise SystemExit("--month must be YYYY-MM")
        return cmd_summary(int(argv[1]), m, "--json" in argv)
    if len(argv) in (2, 5) and argv[0] == "stripe-reconcile" and MONTH_RE.fullmatch(argv[1]):
        print(json.dumps(stripe_reports([argv[1]], argv[2:])[0], ensure_ascii=False, indent=2))
        return
    if len(argv) >= 2 and argv[0] == "stripe" and MONTH_RE.match(argv[1]):
        return cmd_stripe(argv[1])
    if len(argv) >= 2 and argv[0] == "bank":
        bank = argv[argv.index("--account") + 1] if "--account" in argv else "普通預金"
        rules_file = argv[argv.index("--rules") + 1] if "--rules" in argv else None
        return cmd_bank(argv[1], "--private" in argv, bank, "--dry" in argv, rules_file)
    if len(argv) >= 2 and argv[0] == "bs":
        m = argv[argv.index("--month") + 1] if "--month" in argv else None
        return cmd_bs(int(argv[1]), m, "--json" in argv)
    if len(argv) >= 2 and argv[0] == "assets":
        return cmd_assets(int(argv[1]), "--book" in argv)
    if len(argv) in (2, 3) and argv[0] == "return" and re.fullmatch(r"[1-9][0-9]{3}", argv[1]) and argv[2:] in ([], ["--json"]):
        return cmd_return(int(argv[1]), len(argv) == 3)
    if len(argv) >= 3 and argv[0] == "ledger":
        return cmd_ledger(int(argv[1]), argv[2], "--json" in argv)
    if argv[:1] == ["search"]:
        q = {k: argv[argv.index(f"--{k}") + 1] for k in ("from", "to", "min", "max", "text", "account", "status") if f"--{k}" in argv}
        if q.get("status", "live") not in ("live", "ok", "pending", "all"):
            raise SystemExit("--status must be live, ok, pending or all")
        return cmd_search(q, "--json" in argv)
    if argv[:1] == ["evidence"]:
        return cmd_evidence(argv[1:])
    if argv[:1] == ["preopening"]:
        return cmd_preopening()
    if argv[:1] == ["seal"] and argv[1:] in ([], ["--json"]):
        return cmd_seal(bool(argv[1:]))
    if len(argv) == 2 and argv[0] == "opening" and re.fullmatch(r"[1-9][0-9]{3}", argv[1]):
        return cmd_opening(int(argv[1]))
    if argv[:1] == ["procedure"]:
        return cmd_procedure(argv[1:])
    if len(argv) >= 2 and argv[0] == "check":
        return cmd_check(int(argv[1]))
    raise SystemExit(__doc__)


if __name__ == "__main__":
    main(sys.argv[1:])
