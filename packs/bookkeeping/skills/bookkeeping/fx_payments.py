"""Settle a posted FX receivable or payable with an atomic yen voucher."""
from decimal import Decimal, ROUND_HALF_UP, localcontext
import re

import accruals
import foreign_money as money
import vouchers


def account(e):
    if e["dr"] == "売掛金":
        return "売掛金"
    if e["cr"] in ("未払金", "買掛金"):
        return e["cr"]


def positions(entries, month):
    active = [e for e in entries if vouchers.active(e) and e["date"][:7] <= month]
    out = []
    for e in active:
        if not e.get("fx") or e["status"] != "ok" or not account(e):
            continue
        fx = e["fx"]
        remaining, book = Decimal(fx["original"]), e["amount"]
        for row in active:
            pay = row.get("fx_payment")
            if pay and pay["origin"] == e["id"] and row["part"] == 1 and row["status"]=="ok":
                remaining -= Decimal(pay["original"])
                book -= pay["book"]
        if remaining or book:
            out.append(dict(origin=e["id"], account=account(e), currency=fx["currency"],
                            remaining=format(remaining,"f"), book=book))
    return out


def prepare(data, entries, links):
    if not isinstance(data,dict) or not isinstance(data.get("ext"),str) or not re.fullmatch(r"[A-Za-z0-9_.:-]{1,100}",data["ext"]):
        raise SystemExit("Expected a unique FX settlement ext")
    ref = "fx:"+data["ext"]
    day = accruals.day(data.get("date")).isoformat()
    vouchers.validate(entries)
    active = [e for e in entries if vouchers.active(e)]
    origin = next((e for e in active if e["id"]==data.get("origin")),None)
    if not origin or origin["status"]!="ok" or not origin.get("fx") or not account(origin) or day < origin["date"]:
        raise SystemExit("Expected an approved foreign receivable or payable before settlement")
    if any(x.get("origin")==origin["id"] and not x.get("cancelled") for x in links):
        raise SystemExit("Review existing manual settlements first")
    fx = origin["fx"]
    if data.get("currency",fx["currency"])!=fx["currency"]:
        raise SystemExit("Settlement currency differs from the original")
    quote = {k:data[k] for k in ("original","rate","rate_date","basis") if k in data}
    try:
        money.total(fx["currency"],fx["original"])
        quote, cash = money.resolve(dict(quote,currency=fx["currency"]), data.get("amount"), day)
    except ValueError as err:
        raise SystemExit(str(err))
    if not cash or cash<0 or Decimal(quote["original"])<=0:
        raise SystemExit("Positive settlement value required")
    bank = data.get("bank","普通預金")
    if bank not in ("普通預金","現金","Stripe残高"):
        raise SystemExit("Unsupported FX payment account")
    info = dict(**quote, origin=origin["id"],cash=cash,bank=bank,date=day,account=account(origin))
    existing = [r for r in active if r.get("voucher")==ref]
    if existing:
        if all(all(r.get("fx_payment",{}).get(k)==v for k,v in info.items()) for r in existing):
            return None
        raise SystemExit("Conflicting settlement ID")
    previous = [r for r in active if r.get("fx_payment",{}).get("origin")==origin["id"]]
    if any(r["status"]!="ok" or r["date"]>day for r in previous):
        raise SystemExit("Review pending payments and add settlements in date order")
    paid = sum(Decimal(r["fx_payment"]["original"]) for r in previous if r["part"]==1)
    used = sum(r["fx_payment"]["book"] for r in previous if r["part"]==1)
    original = Decimal(fx["original"])
    paid += Decimal(quote["original"])
    if paid > original:
        raise SystemExit("Settlement exceeds outstanding foreign amount")
    # Round cumulative carrying value, so the final payment clears every yen.
    with localcontext() as ctx:
        ctx.prec = 55
        book = int((origin["amount"]*paid/original).to_integral_value(rounding=ROUND_HALF_UP))-used
    if book <= 0 or (paid<original and used+book>=origin["amount"]):
        raise SystemExit("Payment or remaining carrying value below one yen; combine payments")
    receive = account(origin)=="売掛金"
    gain = cash-book if receive else book-cash
    info.update(book=book,gain=gain,remaining=format(original-paid,"f"),remaining_yen=origin["amount"]-used-book)
    debits = [dict(account=bank,amount=cash)]
    credits = [dict(account=account(origin),amount=book)]
    if not receive:
        debits, credits = credits, debits
    if gain>0:
        credits.append(dict(account="為替差益",amount=gain))
    if gain<0:
        debits.append(dict(account="為替差損",amount=-gain))
    return dict(ext=ref, date=day, paid_date=day, source="fx", tax="out", partner=origin.get("partner",""),
                memo=f"外貨決済 {origin['id']} {money.label(quote)} 為替差額 {gain:+}円 残 {info['remaining']} {fx['currency']}",
                debits=debits, credits=credits, fx_payment=info, cash_id=ref)


def automatic_links(entries):
    for row in entries:
        p = row.get("fx_payment")
        if p and p["account"] in (row["dr"],row["cr"]):
            yield dict(id="auto:"+row["id"], origin=p["origin"], payment=row["id"],
                       amount=row["amount"],account=p["account"],automatic=True)
