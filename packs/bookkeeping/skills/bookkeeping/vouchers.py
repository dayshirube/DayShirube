"""Translate balanced vouchers to existing journal pairs without changing amounts."""
from collections import defaultdict


def active(e):
    return e.get("status") != "void" and not (e.get("reverses") or e.get("reversed_by"))


def expand(items):
    if not isinstance(items, list):
        raise SystemExit("expected an array of entries")
    for item in items:
        if not isinstance(item, dict):
            raise SystemExit("invalid entry")
        if "debits" not in item and "credits" not in item:
            if any(k in item for k in ("voucher","parts","part")) or str(item.get("ext", "")).startswith("voucher:"):
                raise SystemExit("reserved voucher identifier")
            yield item
            continue
        ref = item.get("ext")
        if not isinstance(ref, str) or not ref.strip() or len(ref)>150 or any(k in item for k in ("fx","dr","cr","amount")):
            raise SystemExit("voucher requires a unique ext and yen legs only")
        ref = ref.strip()
        sides = []
        for side in ("debits", "credits"):
            legs = item.get(side)
            if not isinstance(legs, list) or not legs or len(legs)>100:
                raise SystemExit("expected 1-100 legs on each side")
            if any(not isinstance(x,dict) or set(x) != {"account","amount"} or
                   not isinstance(x["account"],str) or type(x["amount"]) is not int or x["amount"]<=0 for x in legs):
                raise SystemExit("each leg requires account and positive integer amount")
            sides.append([[x["account"],x["amount"]] for x in legs])
        dr, cr = sides
        total = sum(x[1] for x in dr)
        if total>9007199254740991 or total!=sum(x[1] for x in cr):
            raise SystemExit("unbalanced voucher or unsafe total")
        if {x[0] for x in dr} & {x[0] for x in cr}:
            raise SystemExit("same account on both sides")
        parts = []
        i = j = 0
        while i < len(dr):
            a,b = dr[i], cr[j]
            amount = min(a[1], b[1])
            parts.append((a[0],b[0],amount))
            a[1] -= amount
            b[1] -= amount
            i += a[1]==0
            j += b[1]==0
        for n,(debit,credit,amount) in enumerate(parts,1):
            yield dict(item, ext=f"voucher:{ref}:{n}", voucher=ref, part=n, parts=len(parts),
                       dr=debit, cr=credit, amount=amount)


def validate(entries):
    groups = defaultdict(list)
    for e in entries:
        if e.get("voucher") and active(e):
            groups[e["voucher"]].append(e)
    for ref,rows in groups.items():
        if (sorted(e.get("part",0) for e in rows)!=list(range(1,len(rows)+1)) or
                any(e.get("parts")!=len(rows) for e in rows) or
                len({(e.get("status","pending"),e["date"]) for e in rows})!=1):
            raise SystemExit(f"incomplete voucher: {ref}")
