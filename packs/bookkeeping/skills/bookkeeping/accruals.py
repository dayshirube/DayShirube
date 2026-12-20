"""Allocate a yen contract to service months and route actual cash separately."""
import tax_codes
from calendar import monthrange
from datetime import date, timedelta


def day(value):
    try:
        d = date.fromisoformat(value)
        if d.isoformat() == value:
            return d
    except (ValueError, TypeError):
        pass
    raise SystemExit("Expected YYYY-MM-DD")


def yen(n):
    if type(n) is not int or not 0 < n <= 9007199254740991:
        raise SystemExit("Expected a positive integer yen amount")
    return n


def dates(row):
    values = {k: day(row[k]).isoformat() for k in ("invoice_date","paid_date","service_from","service_to")
              if row.get(k)}
    start, end = values.get("service_from"), values.get("service_to")
    if bool(start) != bool(end) or (start and start > end):
        raise SystemExit("Invalid service period")
    return values


def schedule(c, accounts):
    if not isinstance(c, dict) or c.get("kind") not in ("income","expense"):
        raise SystemExit("Specify income or expense")
    if c.get("tax","") not in tax_codes.CODES | {""}:
        raise SystemExit("Invalid tax code")
    ref = c.get("ext")
    if not isinstance(ref,str) or not ref.strip() or len(ref)>120 or "fx" in c:
        raise SystemExit("Expected a unique contract ID and yen only")
    ref = ref.strip()
    income = c["kind"]=="income"
    account = c.get("account", "売上高" if income else "")
    if accounts.get(account) != ("revenue" if income else "expense"):
        raise SystemExit("Invalid income or expense account")
    amount = yen(c.get("amount"))
    mode = c.get("allocation")
    if mode not in ("days","months"):
        raise SystemExit("Specify days or months")
    start, end = day(c.get("service_from")), day(c.get("service_to"))
    meta = dates(c)
    if "paid_date" in meta:
        raise SystemExit("List actual payments in payments")
    periods = []
    cursor = start
    while cursor <= end:
        stop = min(end, cursor.replace(day=monthrange(cursor.year,cursor.month)[1]))
        periods.append((stop.isoformat(),(stop-cursor).days+1 if mode=="days" else 1))
        if stop==end:
            break
        cursor = stop + timedelta(days=1)
    # Cumulative integer division keeps even a one-yen remainder in the contract.
    denom = sum(w for _,w in periods)
    weight = allocated = 0
    events = []
    for d,w in periods:
        weight += w
        target = amount * weight // denom
        if target>allocated:
            events.append((d,0,target-allocated,None))
        allocated = target
    payments = c.get("payments",[])
    if not isinstance(payments,list) or not all(isinstance(p,dict) for p in payments):
        raise SystemExit("Invalid payments")
    if sum(yen(p.get("amount")) for p in payments)>amount:
        raise SystemExit("Payments exceed contract amount")
    for i,p in enumerate(payments,1):
        cash = p.get("account","普通預金")
        if accounts.get(cash)!="asset" or cash in ("前払金","売掛金"):
            raise SystemExit("Invalid cash account")
        events.append((day(p.get("date")).isoformat(),i,p["amount"],cash))
    due, advance = ("売掛金","前受金") if income else ("未払金","前払金")
    result = []
    balance = 0
    for d,i,n,cash in sorted(events):
        def line(dr,cr,value):
            if not value:
                return
            if not income:
                dr,cr=cr,dr
            result.append(dict(**meta, date=d,dr=dr,cr=cr,amount=value,contract=ref,
                allocation_method=mode,ext=f"period:{ref}:{d}:{i}:{dr}:{cr}",
                partner=c.get("partner",""),memo=c.get("memo",""),source="accrual",
                tax="out" if cash else c.get("tax",""),
                **({"paid_date":d,"cash_id":f"{ref}:{i}"} if cash else {})))
        if cash:
            settled=min(n,max(balance,0))
            line(cash,due,settled)
            line(cash,advance,n-settled)
            balance-=n
        else:
            applied=min(n,max(-balance,0))
            line(advance,account,applied)
            line(due,account,n-applied)
            balance+=n
    return result
