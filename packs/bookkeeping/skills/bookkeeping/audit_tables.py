"""Year-specific schedules for the local audit package. Read only the verified snapshot."""
import json
from datetime import date, timedelta
import evidence_audit
import return_form

METHODS = {"menzei":"免税", "honsoku":"本則課税", "kani":"簡易課税", "2wari":"2割特例", "3wari":"3割特例"}


def asset_rows(L, settings, year, months, warnings):
    assets = [a for a in settings.get("assets") or [] if (a.get("in_service") or a["acquired"])[:4] <= str(year)]
    L.validate_assets(assets)
    booked = {}
    for month in months.values():
        for e in month["entries"]:
            if e["status"] == "ok" and e.get("ext") and L.vouchers.active(e):
                booked[e["ext"]] = booked.get(e["ext"], 0) + e["amount"]
    differences = 0
    rows = []
    for a in assets:
        start = a.get("in_service") or a["acquired"]
        disposed = a.get("disposed") or ""
        kind = a.get("kind") or "normal"
        d = L.dep_year(a, year)
        if disposed and disposed[:4] < str(year) and not d["opening"]:
            continue
        if not d["opening"] and start[:4] != str(year):
            continue
        method = "少額（消耗品）" if a["cost"] < 100000 else return_form.METHOD[kind]
        sold = disposed[:4] == str(year)
        ev = L.entry_value(a)
        amount = booked.get(f"dep:{a['id']}:{year}:biz", 0)
        differences += int(amount != d["biz"])
        rows.append([a["id"], a["name"], a["acquired"], start, a["cost"], ev["lost"], ev["value"],
                     method, (a.get("life") or 4) if kind == "normal" and a["cost"] >= 100000 else "",
                     L.percent(a.get("ratio")), d["opening"], d["months"], d["dep"], d["biz"], d["priv"],
                     d.get("removed", 0), d["closing"], disposed if sold else "",
                     {"sale":"売却", "scrap":"除却"}.get(a.get("disposal"), "") if sold else "",
                     a.get("sale_price") if sold else "", amount, amount - d["biz"]])
    if differences:
        warnings.append(f"固定資産{differences}件で、事業分と資産IDで照合した承認済みの額が違います。固定資産台帳を確認してください。")
    return rows


def end_before(periods, i, year):
    if i + 1 == len(periods):
        return f"{year}-12-31"
    return min(f"{year}-12-31", (date.fromisoformat(periods[i+1]["effective"]) - timedelta(days=1)).isoformat())


def tax_rows(L, settings, months, year, warnings):
    profile = L.tax_profile(settings, year, months)
    source = ("年別設定" if str(year) in (settings.get("tax_by_year") or {}) else
              "月別帳簿" if any(m.get("tax_default") for m in months.values()) else
              "事業設定の初期値" if profile else "未設定")
    periods = L.tax_periods(profile, year)
    if not periods:
        warnings.append("対象年の消費税設定が未登録または不正です。免税とは判定していません。")
    rows = []

    def add(items, which, at=""):
        if not items:
            rows.append([which, at, source if not at else "", "", "", "未確認"] + [""] * 7)
        for i, t in enumerate(items):
            method = t["tax_method"]
            rows.append([which, at, source if not at else "", t["effective"], end_before(items,i,year),
                         "免税" if t["tax_status"]=="exempt" else "課税", method, METHODS[method],
                         t.get("kani_type", 5) if method=="kani" else "",
                         "あり" if t.get("invoice_no") else "なし", t.get("invoice_date"),
                         t.get("base_sales"), {True:"確認済み", False:"未確認"}.get(t.get("three_eligible"),"")])
    add(periods, "適用設定")
    for h in settings.get("tax_history") or []:
        if str(h.get("year")) == str(year):
            for key, label in [("before","変更前"),("after","変更後")]:
                add(L.tax_periods({"periods":h.get(key)}, year), label, h.get("at"))
    return rows


def allocation_rows(L, settings, year):
    rows = []
    for r in settings.get("rules") or []:
        if r.get("personal") or not r.get("account") or not ("ratio" in r or "ratio_history" in r):
            continue
        base = [r.get("match"), r.get("kind"), r["account"], r.get("tax")]
        if "ratio_history" not in r:
            L.checked_ratio(r["ratio"])
            rows.append([*base, "", "", L.percent(r["ratio"]), r.get("note"), "開始日未記録"])
            continue
        history = r["ratio_history"]
        if not history:
            raise ValueError("按分履歴が空です。適用期間を確認してください")
        L.allocation_period(r, "9999-12-31")
        for i, h in enumerate(history):
            end = end_before(history, i, year)
            if h["effective"] <= f"{year}-12-31" and end >= f"{year}-01-01":
                rows.append([*base, h["effective"], end, L.percent(h["ratio"]), h["basis"], "履歴あり"])
    return rows


def make(L, snapshot, out, year, settings, write):
    journal = snapshot / "data/pack-store/bookkeeping/group-journal"
    months = {p.stem: json.loads(p.read_text(encoding="utf-8")) for p in sorted(journal.glob(f"{year}-*.json"))}
    warnings, rows, open_months = [], [], []
    for key, month in months.items():
        history = month.get("period_history") or []
        if not history or history[-1]["action"] != "close":
            open_months.append(key)
        for event in history:
            rows.append([key, event.get("at"), {"close":"締め","reopen":"解除"}[event["action"]],
                         event.get("actor") or event.get("by"), event.get("reason")])
    if open_months:
        warnings.append("記録があり未締めの月　" + "、".join(open_months))
    write(out, "月締め履歴", "対象月 操作日時 操作 操作者 理由・確認内容", rows)
    write(out, "固定資産台帳", "資産ID 名称 取得日 供用開始日 取得価額円 転用前減価円 供用時価額円 償却方法 耐用年数 事業割合％ 償却前残高円 月数 償却・経費化額円 事業分円 私用分円 処分時残高円 期末残高円 処分日 処分区分 売却代金円 承認済み事業分円 差額円",
          asset_rows(L,settings,year,months,warnings))
    write(out, "消費税設定", "区分 変更日時 設定元 適用開始日 年内の適用末日 課税区分 方式コード 計算方法 簡易課税事業区分 登録番号の記録 登録日 基準期間課税売上高円 3割特例の確認",
          tax_rows(L,settings,months,year,warnings))
    write(out, "家事按分ルール", "照合語 入出金 科目 税区分 適用開始日 年内の適用末日 事業割合％ 根拠 履歴",
          allocation_rows(L,settings,year))
    docs = [("帳簿の入力と訂正",snapshot / L.PROCEDURE_DOC.relative_to(L.WS)),
            ("電子取引データの訂正及び削除の防止",evidence_audit.document(snapshot / L.RULES_DOC.relative_to(L.WS)))]
    rules = []
    for title, path in docs:
        body = path.read_text(encoding="utf-8-sig") if path.is_file() else ""
        if not body.strip():
            warnings.append("事務処理規程が見つかりません　" + title)
            rules.append([title,"未保存","",""])
        else:
            # One source line per row avoids oversized cells and preserves blank lines.
            rules.extend([title,"保存済み",n,line] for n,line in enumerate(body.splitlines(),1))
    write(out, "事務処理規程", "規程 保存状態 行番号 本文", rules)
    return warnings
