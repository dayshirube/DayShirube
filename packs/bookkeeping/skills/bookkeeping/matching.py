"""Compare signed statement movements one to one. Never post adjustments."""
from accruals import day, yen


def match(entries, name, month, debit, lines):
    book = {}
    for e in entries:
        if (not e["date"].startswith(month) or e.get("reverses") or e.get("reversed_by")
                or name not in (e["dr"],e["cr"])):
            continue
        bank = e.get("bank_id")
        if not bank and e.get("source")=="bank" and e.get("allocation") and e.get("ext"):
            split = e["allocation"]
            bank = e["ext"]
            if split["business"] and split["personal"] and (e["dr"]=="事業主貸" or e["cr"]=="事業主借"):
                bank = bank.removesuffix(":1")
        key = ("row",e["id"])
        if bank:
            key = ("bank",bank,e["date"])
        elif e.get("cash_id"):
            key = ("payment",e["cash_id"],e["date"])
        row = book.setdefault(key,dict(date=e["date"],amount=0,ids=[]))
        row["amount"] += e["amount"] if (e["dr"]==name)==debit else -e["amount"]
        row["ids"].append(e["id"])
    unmatched = list(book.values())
    missing, shifted, exact = [], [], []
    for line in lines:
        if not day(line["date"]).isoformat().startswith(month) or type(line["amount"]) is not int:
            raise SystemExit("Invalid statement line")
        yen(abs(line["amount"]))
        hit=next((b for b in unmatched if b["amount"]==line["amount"] and b["date"]==line["date"]),None)
        if hit:
            unmatched.remove(hit)
            exact.append(dict(statement=line,book=hit))
        else:
            missing.append(line)
    # Pair date differences only after reserving all exact matches.
    for line in missing.copy():
        choices=[b for b in unmatched if b["amount"]==line["amount"]]
        if len(choices)==1 and sum(x["amount"]==line["amount"] for x in missing)==1:
            shifted.append(dict(statement=line,book=choices[0]))
            unmatched.remove(choices[0])
            missing.remove(line)
    return dict(exact=exact,date_diff=shifted,statement_only=missing,book_only=unmatched)
