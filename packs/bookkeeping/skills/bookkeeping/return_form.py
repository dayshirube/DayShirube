"""Blue-return statement lines from posted entries and the asset register. Mirror of return-calc.js.

Nothing is posted here. The line definitions live once, in return-form.js, for both the screen and this file.
"""
import json
from collections import defaultdict
from pathlib import Path

FORMS = Path(__file__).resolve().parents[2] / "return-form.js"
METHOD = {"normal": "定額法", "lump3": "一括償却", "small": "少額特例"}


def load():
    return json.loads(FORMS.read_text(encoding="utf-8").split("=", 1)[1])["forms"]


def covers(year):
    return any(f["from_year"] <= year for f in load())


def form_for(year):
    fit = [f for f in load() if f["from_year"] <= year]
    if not fit:
        raise SystemExit(f"{year}年分の決算書の様式は登録されていません")
    return max(fit, key=lambda f: f["from_year"])


def pick(lines, blanks, name, item):
    """Return (line label, is blank row); None when a built-in account has no place on the form."""
    if item is None:  # built-in account
        line = next((x for x in lines if name in x["accounts"]), None)
        return (line["label"], False) if line else (name, True) if name in blanks else None
    field = (item.get("report_field") or name).strip()
    line = next((x for x in lines if field == x["label"] or field in x["accounts"]), None)
    return (line["label"], False) if line else (field, True)


def line_of(form, name, kind, item=None):
    """Where one account goes: (section, label, is blank row), or None."""
    owner = form["bs"]["owner"]
    if name in owner.values():
        return ("owner", name, False)
    if kind == "revenue":
        line = form["pl"][0]
        return ("pl", line["label"], False) if item or name in line["accounts"] else None
    if kind == "expense":
        found = pick([x for x in form["pl"] if x["side"] in ("cost", "expense")], form["custom"]["accounts"], name, item)
        return found and ("pl", *found)
    if kind in ("asset", "liability"):
        side, blanks = ("assets", "asset_blanks") if kind == "asset" else ("liabilities", "liability_blanks")
        found = pick(form["bs"][side], form["bs"][blanks]["accounts"], name, item)
        return found and (side, *found)
    return None


def depreciation_row(L, a, year):
    """One row of the page 3 schedule, or None when the asset does not appear in this year."""
    d, start = L.dep_year(a, year), a.get("in_service") or a["acquired"]
    kind = a.get("kind") or "normal"
    if a["cost"] < 100000 or not (d["dep"] or d["opening"]) or (kind == "small" and not d["dep"]):
        return None
    life = a.get("life") or 4
    return {"id": a["id"], "name": a["name"], "acquired": a["acquired"][:7], "cost": a["cost"], "method": METHOD[kind],
            "life": life if kind == "normal" else None,
            "rate": f"0.{L.RATE_NEW[life]:03}" if kind == "normal" else "1/3" if kind == "lump3" else "",
            "months": d["months"] if kind == "normal" else None, "opening": d["opening"], "dep": d["dep"],
            "ratio": L.percent(a.get("ratio")), "biz": d["biz"], "closing": d["closing"],
            "note": "措法28の2" if kind == "small" else "私用から転用" if start > a["acquired"] else ""}


def build(L, all_, s, year, closed=(), record=None):
    """all_: every stored entry, pending ones included. closed: months already locked (YYYY-MM).
    record: the owner's marks for the year (group "return"); only the decision on start-up costs is read."""
    form, accs = form_for(year), L.accounts(s, year)
    extra = L.chart.select(s, year, dict(L.ACCOUNTS))
    posted = [e for e in all_ if e.get("status") == "ok"]
    es = [e for e in posted if e["date"].startswith(f"{year}-")]
    bal, sheet = L.balances(es, s, year, {}), L.balance_sheet(posted, s, year)
    issues = []

    def stop(code, text):
        issues.append({"level": "stop", "code": code, "text": text})

    def warn(code, text):
        issues.append({"level": "warn", "code": code, "text": text})

    # Page 3 first: equipment expensed under the small-asset rule moves from ⑰ to ⑱.
    assets = s.get("assets") or []
    L.validate_assets(assets)
    rows, small, booked_dep = [], 0, 0
    for a in assets:
        row = depreciation_row(L, a, year)
        booked = sum(e["amount"] for e in es if e.get("ext") == f"dep:{a['id']}:{year}:biz" and L.vouchers.active(e))
        if row:
            rows.append(row)
            if a.get("kind") == "small":
                small += booked
            else:
                booked_dep += booked
        due = L.dep_year(a, year)["biz"]
        if booked != due:
            stop("depreciation", f"{a['name']}の{year}年の必要経費は{due:,}円ですが、帳簿は{booked:,}円です")
    other = bal.get("減価償却費", 0) - booked_dep
    if other:
        stop("unlisted", f"固定資産の台帳に無い減価償却費が{other:,}円あります")
    startup = next((r for r in sheet["assets"] if r["name"] == "開業費"), {"open": 0, "close": 0})
    paid, zero = bal.get("開業費償却", 0), (record or {}).get("startup_zero")
    # The decision holds for the balance it was made on; a posted amount overrides it.
    decided = bool(zero) and not paid and zero["balance"] == startup["close"]
    if startup["open"] or startup["close"] or paid:
        rows.append({"id": "startup", "name": "開業費", "acquired": ((s.get("business") or {}).get("start_date") or "")[:7],
                     "cost": None, "method": "任意償却", "life": None, "rate": "", "months": None,
                     "opening": startup["close"] + paid, "dep": paid, "ratio": "100", "biz": paid, "closing": startup["close"], "note": ""})
        if zero and not paid and not decided:
            warn("startup", f"開業費の残高が{zero['balance']:,}円から{startup['close']:,}円に変わりました。今年の償却を0円のままにするか、決め直してください")
        elif not paid and not decided:
            warn("startup", "開業費の償却額がまだ決まっていません（0円でもかまいません）")

    # Every account goes to exactly one line; anything left over is an error, never 雑費.
    parts, custom = defaultdict(list), []
    sides = {"assets": {}, "liabilities": {}}
    values = {n: {"amount": v} for n, v in bal.items() if v and accs.get(n, "unknown") in ("revenue", "expense", "unknown")}
    values.update({r["name"]: {"open": r["open"], "close": r["close"]} for r in sheet["assets"] + sheet["liabs"]})
    order = list(accs)
    for name in sorted(values, key=lambda n: (order.index(n) if n in accs else len(order), n)):
        value, found = values[name], line_of(form, name, accs.get(name), extra.get(name))
        if not found:
            stop("unmapped", f"決算書の欄が決まっていない科目があります：{name}")
            continue
        section, label, blank = found
        if section == "owner":
            continue
        if section == "pl":
            parts[label].append({"account": name, "amount": value["amount"]})
            if blank and label not in custom:
                custom.append(label)
        else:
            row = sides[section].setdefault(label, {"label": label, "blank": blank, "accounts": [], "open": 0, "close": 0})
            row["accounts"].append(name)
            row["open"] += value["open"]
            row["close"] += value["close"]
    if small:
        parts["消耗品費"].append({"account": "少額特例の分（減価償却費へ）", "amount": -small})
        parts["減価償却費"].append({"account": "消耗品費（少額特例の分）", "amount": small})

    def line(no, label, side, blank=False):
        return {"no": no, "label": label, "side": side, "blank": blank, "amount": sum(p["amount"] for p in parts[label]), "parts": parts[label]}

    nos = form["custom"]["nos"]
    blanks = [line(nos[i] if i < len(nos) else "", label, "expense", True) for i, label in enumerate(custom)]
    fixed = [line(x["no"], x["label"], x["side"]) for x in form["pl"]]
    pl = fixed[:-1] + blanks + fixed[-1:]
    total = {side: sum(x["amount"] for x in pl if x["side"] == side) for side in ("revenue", "cost", "stock", "expense")}
    cost = total["cost"] - total["stock"]
    totals = {"④": total["cost"], "⑥": cost, "⑦": total["revenue"] - cost, "㉜": total["expense"],
              "㉝": total["revenue"] - cost - total["expense"], "㊸": total["revenue"] - cost - total["expense"]}
    if len(custom) > len(nos):
        warn("slots", f"任意の科目が{len(custom)}個あります。紙の様式は{len(nos)}欄です（作成コーナーでは追加できます）")
    if len(rows) > form["depreciation_rows"]:
        warn("rows", f"減価償却の明細が{len(rows)}行あります。紙の様式は{form['depreciation_rows']}行です")

    # Page 2: net amounts by posting month. 雑収入 has its own line there.
    def misc(name):
        return name in form["misc_income"] or (name in extra and extra[name].get("report_field") in form["misc_income"])

    def goods(name):
        found = line_of(form, name, accs.get(name), extra.get(name)) if accs.get(name) == "expense" else None
        return bool(found) and found[1] == form["pl"][2]["label"]

    monthly = [{"month": f"{year}-{m:02}", "sales": 0, "purchases": 0} for m in range(1, 13)]
    misc_total, reduced = 0, {"sales": 0, "purchases": 0}
    partners = {"sales": defaultdict(int), "purchases": defaultdict(int)}
    for e in es:
        for side, sign in (("cr", 1), ("dr", -1)):
            name = e[side]
            if accs.get(name) == "revenue":
                if misc(name):
                    misc_total += sign * e["amount"]
                    continue
                key, amount = "sales", sign * e["amount"]
            elif goods(name):
                key, amount = "purchases", -sign * e["amount"]
            else:
                continue
            monthly[int(e["date"][5:7]) - 1][key] += amount
            partners[key][(e.get("partner") or "").strip()] += amount
            if str(e.get("tax")).startswith(("sale8", "buy8")):
                reduced[key] += amount
    ranked = {}
    for key, found in partners.items():
        named = sorted(((n, v) for n, v in found.items() if n and v > 0), key=lambda x: (-x[1], x[0]))[:4]
        ranked[key] = {"top": [{"name": n, "amount": v} for n, v in named],
                       "rest": sum(found.values()) - sum(v for _, v in named), "unnamed": found.get("", 0)}

    def page4(side, blanks_key):
        listed = [sides[side].pop(x["label"], {"label": x["label"], "blank": False, "accounts": [], "open": 0, "close": 0})
                  for x in form["bs"][side]]
        free = list(sides[side].values())
        if len(free) > form["bs"][blanks_key]["slots"]:
            warn("slots", f"貸借対照表の空欄に書く科目が{len(free)}個あります。紙の様式は{form['bs'][blanks_key]['slots']}行です")
        return listed + free

    owner, by_name = form["bs"]["owner"], {r["name"]: r for r in sheet["assets"] + sheet["liabs"]}
    nothing = {"open": 0, "close": 0}
    bs = {"assets": page4("assets", "asset_blanks"), "liabilities": page4("liabilities", "liability_blanks"),
          "draw": by_name.get(owner["draw"], nothing)["close"], "loan": by_name.get(owner["loan"], nothing)["close"],
          "capital": sheet["capital"], "profit": sheet["profit"], "total": sheet["total"]}
    listed_assets = sum(r["close"] for r in bs["assets"]) + bs["draw"]
    listed_right = sum(r["close"] for r in bs["liabilities"]) + bs["loan"] + bs["capital"]["close"] + bs["profit"]

    pending = sum(e.get("status") == "pending" and e["date"].startswith(f"{year}-") for e in all_)
    if pending:
        stop("pending", f"承認待ちの仕訳が{pending}件あります")
    if not sheet["balanced"] or listed_assets != listed_right:
        stop("balance", "貸借対照表の左右の合計が合いません")
    if totals["㊸"] != sheet["profit"]:
        stop("profit", f"損益計算書の所得{totals['㊸']:,}円と貸借対照表の所得{sheet['profit']:,}円が違います")
    if sheet["capital"]["open"] != sheet["capital"]["close"]:
        stop("capital", f"元入金が期首{sheet['capital']['open']:,}円・期末{sheet['capital']['close']:,}円で違います")
    if sum(r["biz"] for r in rows) != next(x["amount"] for x in pl if x["label"] == "減価償却費"):
        stop("schedule", "減価償却費が明細の合計と違います")
    begin = ((s.get("business") or {}).get("start_date") or "")[:7]
    unlocked = [m["month"] for m in monthly if m["month"] >= begin and m["month"] not in closed]
    if unlocked:
        warn("open", f"締めていない月が{len(unlocked)}か月あります")
    if year not in form["checked_years"]:
        checked = "・".join(str(y) for y in form["checked_years"])
        warn("form", f"{year}年分の様式は未確認です。{checked}年分で確かめた欄を使っています")
    return {"year": year, "form": form["id"], "form_name": form["name"], "pl": pl, "totals": totals, "monthly": monthly,
            "misc_income": misc_total, "reduced": reduced, "partners": ranked, "depreciation": rows, "startup_zero": zero if decided else None, "bs": bs,
            "issues": issues, "ready": not any(i["level"] == "stop" for i in issues)}


def text(r):
    """Plain listing for the chat; amounts are the ones to copy."""
    out = [f"{r['year']}年分　{r['form_name']}", "", "損益計算書"]
    out += [f"  {x['no'] or '追加'} {x['label']}　{x['amount']:,}" for x in r["pl"] if x["amount"] or x["no"] == "①"]
    out += [f"  {no} {name}　{r['totals'][no]:,}" for no, name in (("㉜", "経費の計"), ("㊸", "青色申告特別控除前の所得"))]
    out += ["", "月別の売上・仕入"] + [f"  {m['month']}　{m['sales']:,}　{m['purchases']:,}" for m in r["monthly"] if m["sales"] or m["purchases"]]
    out += [f"  雑収入　{r['misc_income']:,}", "", "減価償却費の計算"]
    out += [f"  {d['name']}　{d['method']}　償却 {d['dep']:,}　事業 {d['ratio']}%　必要経費 {d['biz']:,}　未償却 {d['closing']:,}" for d in r["depreciation"]]
    if r["startup_zero"]:
        out += ["  開業費の今年の償却は0円に決定済み（「申告」タブの記録）"]
    out += ["", "貸借対照表（期首／期末）"]
    out += [f"  {x['label']}　{x['open']:,}／{x['close']:,}" for side in ("assets", "liabilities") for x in r["bs"][side] if x["open"] or x["close"]]
    out += [f"  事業主貸　{r['bs']['draw']:,}", f"  事業主借　{r['bs']['loan']:,}",
            f"  元入金　{r['bs']['capital']['open']:,}／{r['bs']['capital']['close']:,}"]
    out += ["", "転記できます" if r["ready"] else "転記の前に直すことがあります"]
    out += [f"  {'要修正' if i['level'] == 'stop' else '注意'}：{i['text']}" for i in r["issues"]]
    return "\n".join(out)
