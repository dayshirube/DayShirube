"""Reconcile a statement before handing rows to ledger.py bank. No posting here."""
import csv
import datetime as dt
import io
import json
from pathlib import Path
import re
import unicodedata

from intake import BOOK, PRIVATE, ROOT, Hold, fingerprint, original, read, require, safe, save, sha
import bank_rows


def options(p):
    p.add_argument("statement", type=Path)
    p.add_argument("--account", required=True, help="帳簿の口座科目。口座番号は不要")
    p.add_argument("--opening", required=True, type=int)
    p.add_argument("--closing", required=True, type=int)
    p.add_argument("--reverse", action="store_true")


def norm(s):
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", s).upper())


def yen(value):
    s = norm(str(value)).removesuffix("円")
    require(re.fullmatch(r"-?(?:\d{1,16}|\d{1,3}(?:,\d{3})+)", s), "円額の形式を確認してください")
    n = int(s.replace(",", ""))
    require(abs(n) <= bank_rows.MAX_YEN, "円額が範囲外です")
    return n


def parse_csv(data):
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = data.decode("cp932")
    table = csv.reader(io.StringIO(text, newline=""), strict=True)
    cols = [norm(x).removesuffix("(円)") for x in next(table, [])]

    def column(*aliases, optional=False):
        hits = [i for i, name in enumerate(cols) if name in aliases]
        require(len(hits) == 1 or (optional and not hits), "CSV列を確認してください（" + aliases[0] + "）")
        return hits[0] if hits else None

    day = column("日付", "取引日", "取引年月日", "お取引日", "年月日", "取扱日", "お取扱日")
    debit = column("出金", "出金額", "支払金額", "お支払金額", "お支払い金額", "支払い金額", "お支払い")
    credit = column("入金", "入金額", "預り金額", "お預り金額", "お預かり金額", "預かり金額", "お預かり")
    memo = column("摘要", "取引内容", "お取引内容", "お取扱内容")
    extra = column("メモ", "摘要内容", optional=True)
    balance = column("残高", "お取引後残高", "取引後残高", "現在高", "差引残高", optional=True)
    tid = column("取引ID", "明細ID", "TRANSACTION_ID", optional=True)
    for row in table:
        require(len(row) == len(cols), "CSVの列数が一致しません")
        d = norm(row[day])
        if re.fullmatch(r"\d{8}", d):
            d = f"{d[:4]}-{d[4:6]}-{d[6:]}"
        y, m, n = map(int, re.sub(r"[./年月]", "-", d.removesuffix("日")).split("-"))
        out, inc = [yen(row[i]) if row[i].strip() else 0 for i in (debit, credit)]
        require(min(out, inc) == 0 and max(out, inc) > 0, "入出金の両方または負の金額があります")
        desc = " ".join(filter(None, [row[memo], row[extra] if extra is not None else ""]))
        x = dict(d=dt.date(y, m, n).isoformat(), raw=desc, k="in" if inc else "out", amt=inc+out)
        if tid is not None:
            x["transaction_id"] = row[tid].strip()
        if balance is not None:
            x["bal"] = yen(row[balance])
        yield x


def run(a):
    src = original(a.statement)
    require(a.statement.suffix.lower() in (".csv", ".json"), "CSVか共通明細JSONを指定してください")
    rows = json.loads(src) if a.statement.suffix.lower() == ".json" else list(parse_csv(src))
    require(isinstance(rows, list) and rows and all(isinstance(x, dict) for x in rows), "明細の行がありません")
    if a.reverse:
        rows.reverse()
    import ledger
    require(ledger.accounts(ledger.settings(), a.month[:4]).get(a.account) == "asset", "口座科目を確認してください")
    book = read(BOOK / "group-journal" / (a.month+".json"), {})
    require(not book.get("period_history") or book["period_history"][-1]["action"] != "close", "締め済みの月です")
    require(all(isinstance(x.get("d"),str) and re.fullmatch(r"20[0-9]{2}-[0-9]{2}-[0-9]{2}",x["d"]) for x in rows), "日付の形式を確認してください")
    require(not (ledger.settings().get("business") or {}).get("start_date", "") > min(x["d"] for x in rows),
            "開業前の明細は開業準備で確認してください")
    active = [e for e in ledger.stored_entries() if ledger.vouchers.active(e)]
    prior = {e.get("bank_id"): e.get("bank_fingerprint") for e in active if e.get("bank_id")}
    existing = {e.get("bank_fingerprint") for e in active}
    index = PRIVATE / "bank" / (fingerprint(a.account)+".json")
    state = read(index, {"ids": {}, "batches": {}})
    ids = state["ids"]
    previous = {v["fp"] for v in ids.values() if not v["identified"]}
    by_id = {v["fp"] for v in ids.values() if v["identified"]}
    balances = {v["fp"] for v in ids.values() if not v["identified"] and "source" not in v}
    unnumbered = {v["fp"]: v["source"] for v in ids.values() if "source" in v}
    source = sha(src)
    running = yen(a.opening)
    totals = {"in": 0, "out": 0}
    identity, ready, last, seen = bank_rows.Identities([]), [], "", set()
    no_id = set()
    for x in rows:
        d, k, amt, text = x["d"], x["k"], yen(x["amt"]), x["raw"]
        require(dt.date.fromisoformat(d).isoformat() == d and d.startswith(a.month+"-") and d >= last,
                "対象月と日付順を確認してください")
        last = d
        require(k in totals and amt > 0 and isinstance(text, str) and text.strip(), "摘要・入出金区分・金額を確認してください")
        r = dict(d=d, k=k, amt=amt, raw=text, memo=text.strip(), source="statement-"+source[:16])
        if "transaction_id" in x:
            require(isinstance(x["transaction_id"], str) and x["transaction_id"].strip(), "明細番号が空欄です")
            r["transaction_id"] = x["transaction_id"].strip()
        if "bal" in x:
            r["bal"] = yen(x["bal"])
        try:
            ref, fp = identity.choose(r, a.account, norm(text), [{"memo": text}], r["source"])
        except SystemExit:
            raise Hold("明細番号・残高の重複または不一致です") from None
        identified = "transaction_id" in r
        require(ref not in seen, "取引IDがファイル内で重複しています")
        seen.add(ref)
        require(fp not in (previous if identified else by_id), "取引IDあり・なしの重複候補を確認してください")
        (by_id if identified else previous).add(fp)
        running += amt if k == "in" else -amt
        totals[k] += amt
        require(r.get("bal", running) == running, "途中残高が一致しません")
        sig = dict(fp=fp, identified=identified, balance=r.get("bal"))
        if not identified and "bal" not in r:
            require(fp not in no_id, "同日同額・同摘要の明細です。取引IDか残高で確認してください")
            no_id.add(fp)
            sig["source"] = source
            require(fp not in balances and unnumbered.get(fp, source) == source,
                    "取引ID・残高なしの重複候補を確認してください")
            unnumbered[fp] = source
        elif not identified:
            balances.add(fp)
            require(fp not in unnumbered,
                    "残高欄の有無が異なる重複候補です")
        require(ids.get(ref, sig) == sig, "同じ明細番号の内容が変わっています")
        require(prior.get(ref, fp) == fp, "仕訳と明細の内容が異なります")
        if ref not in prior:
            require(not (fp in existing and any(e.get("bank_fingerprint") == fp and
                    (e.get("bank_has_id") != identified or not identified and
                     (e.get("bank_has_balance") != ("bal" in r) or "bal" not in r)) for e in active)),
                    "既存の仕訳と重複する可能性があります")
        if ref not in ids and ref not in prior:
            ready.append(r)
        ids[ref] = sig
    require(running == yen(a.closing), "終了残高が一致しません")
    batches = state["batches"]
    key = fingerprint(source, a.opening, a.closing, a.reverse)
    for batch, meta in batches.items():
        if meta["month"] == a.month and meta["pending"]:
            require(re.fullmatch("[0-9a-f]{64}", batch), "保存した明細の番号を確認してください")
            saved = safe(index.parent / (batch+".rows.json"))
            require(saved.is_file() and sha(original(saved)) == meta["digest"], "取込候補の欠落・変更を確認してください")
    if key not in batches:
        batches[key] = dict(month=a.month, count=len(rows), last=last, pending=len(ready))
        if ready and a.commit:
            dest = index.parent / (key+".rows.json")
            save(dest, ready)
            batches[key]["digest"] = sha(original(dest))
    if a.commit:
        save(index, state, True)
    files = [str((index.parent / (i+".rows.json")).relative_to(ROOT))
             for i, b in batches.items() if b["month"] == a.month and b["pending"]]
    return dict(count=len(rows), incoming=totals["in"], outgoing=totals["out"], closing=running,
                added=len(ready), skipped=len(rows)-len(ready), first=rows[0]["d"], last=last), dict(batches=files)
