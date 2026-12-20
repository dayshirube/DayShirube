// Deterministic bookkeeping math shared by the screen. Keep in sync with skills/bookkeeping/ledger.py.
// AI only proposes entries; totals and tax are always computed here, never by the AI.
(() => {
  // type: asset | liability | equity | revenue | expense. Expense order follows the blue-return statement.
  const ACCOUNTS = [
    ["現金", "asset"], ["普通預金", "asset"], ["Stripe残高", "asset"], ["Stripe係争金", "asset"], ["売掛金", "asset"], ["前払金", "asset"],
    ["工具器具備品", "asset"], ["開業費", "asset"], ["事業主貸", "asset"],
    ["買掛金", "liability"], ["未払金", "liability"], ["前受金", "liability"], ["預り金", "liability"], ["借入金", "liability"], ["事業主借", "liability"],
    ["元入金", "equity"],
    ["為替差益", "revenue"], ["為替差損", "expense"],
    ["売上高", "revenue"], ["雑収入", "revenue"],
    ["仕入高", "expense"], ["租税公課", "expense"], ["荷造運賃", "expense"], ["水道光熱費", "expense"],
    ["旅費交通費", "expense"], ["通信費", "expense"], ["広告宣伝費", "expense"], ["接待交際費", "expense"],
    ["損害保険料", "expense"], ["修繕費", "expense"], ["消耗品費", "expense"], ["減価償却費", "expense"],
    ["福利厚生費", "expense"], ["給料賃金", "expense"], ["外注工賃", "expense"], ["利子割引料", "expense"],
    ["地代家賃", "expense"], ["貸倒金", "expense"], ["支払手数料", "expense"], ["新聞図書費", "expense"],
    ["研修費", "expense"], ["雑費", "expense"], ["開業費償却", "expense"], ["固定資産除却損", "expense"],
  ].map(([name, type]) => ({ name, type }));

  const TAX = {
    sale10: "課税売上 10%", sale8: "軽減売上 8%", buy10: "仕入 10%・全額控除", buy8: "軽減仕入 8%・全額控除",
    buy10_partial:"仕入 10%・未登録（経過措置）", buy8_partial:"軽減仕入 8%・未登録（経過措置）",
    buy10_none:"仕入 10%・控除なし", buy8_none:"軽減仕入 8%・控除なし",
    non_taxable:"不課税", zero:"免税売上",
    exempt: "非課税", out: "対象外",
  };
  function credit({tax,date,partner}) {
    if (typeof tax!=="string" || !Object.hasOwn(TAX,tax) || typeof date!=="string" ||
        !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
        new Date(date).toISOString().slice(0,10)!==date) return null;
    if (!/^(buy|sale)/.test(tax)) return 0;
    if (date<"2019-10-01") return null;
    if (!tax.endsWith("_partial")) return tax.endsWith("_none") ? 0 : 100;
    if (date<"2023-10-01" || typeof partner!=="string" || !partner.trim()) return null;
    return date<"2026-10-01" ? 80 : date<"2028-10-01" ? 70 : date<"2030-10-01" ? 50 :
      date<"2031-10-01" ? 30 : null;
  }
  // Simplified-tax deemed purchase rates by business type (1-6).
  const KANI_PERCENT = { 1: 90, 2: 80, 3: 70, 4: 60, 5: 50, 6: 40 };
  const METHODS = { "2wari": "2割特例", "3wari": "3割特例", kani: "簡易課税", honsoku: "本則課税", menzei: "免税" };

  // Never persist the derived chart cache into business settings.
  const charts=new WeakMap();
  function bindChart(settings,months) {
    const frozen={};
    for (const [key,month] of Object.entries(months)) {
      const group=frozen[key.slice(0,4)] ||= new Map();
      for (const item of month.account_profile || []) {
        if (group.has(item.name) && ["type","subaccount","report_field"].some(k=>group.get(item.name)[k]!==item[k]))
          throw new Error("同じ年度に異なる科目設定があります。"+item.name);
        group.set(item.name,item);
      }
    }
    charts.set(settings,frozen);
    return settings;
  }
  function accountsOf(settings,year=new Date().getFullYear()) {
    const extra=new Map(), defaults=new Set(ACCOUNTS.map(x=>x.name));
    for (const a of settings?.accounts || []) {
      const from=a.from_year ?? 1, until=a.to_year ?? 9999;
      if (!a.name || defaults.has(a.name)) continue;
      if (!Number.isInteger(from) || !Number.isInteger(until) || from<1 || until>9999 || from>until)
        throw new Error("科目の適用年度を確認してください。"+a.name);
      if (from>year || until<year) continue;
      if (extra.has(a.name) || !["asset","liability","equity","revenue","expense"].includes(a.type ?? "expense"))
        throw new Error("科目の重複または種別を確認してください。"+a.name);
      extra.set(a.name,{type:"expense",...a});
    }
    const fixed=charts.get(settings)?.[year] || Object.entries(settings?._profiles?.[year] || {});
    for (const [name,item] of fixed) extra.set(name,item);
    return ACCOUNTS.concat([...extra.values()]);
  }
  const typeOf = (accs, name) => (accs.find((a) => a.name === name) || {}).type || "expense";
  const debitSide = (type) => type === "asset" || type === "expense";
  const live = (entries) => entries.filter((e) => e.status === "ok");

  // Balance per account, signed so the normal side is positive.
  // `opening` overrides settings.opening[year] (see openingFor for the carried-forward balances).
  function balances(entries, settings, year, openingArg) {
    const accs = accountsOf(settings,year);
    const out = {};
    const opening = openingArg || ((settings && settings.opening) || {})[String(year)] || {};
    for (const [name, amt] of Object.entries(opening)) out[name] = (out[name] || 0) + Number(amt || 0);
    for (const e of live(entries)) {
      const a = Number(e.amount) || 0;
      out[e.dr] = (out[e.dr] || 0) + (debitSide(typeOf(accs, e.dr)) ? a : -a);
      out[e.cr] = (out[e.cr] || 0) + (debitSide(typeOf(accs, e.cr)) ? -a : a);
    }
    return out;
  }

  function trial(entries, settings, year, opening) {
    const accs = accountsOf(settings,year);
    const bal = balances(entries, settings, year, opening);
    return accs.filter((a) => bal[a.name]).map((a) => ({ ...a, balance: bal[a.name] }))
      .concat(Object.keys(bal).filter((n) => bal[n] && !accs.some((a) => a.name === n))
        .map((name) => ({ name, type: "unknown", balance: bal[name] })));
  }

  function pl(entries, settings, year) {
    const rows = trial(entries, settings, year);
    const revenue = rows.filter((r) => r.type === "revenue");
    const expense = rows.filter((r) => r.type === "expense");
    const sum = (xs) => xs.reduce((s, r) => s + r.balance, 0);
    return { revenue, expense, revenueTotal: sum(revenue), expenseTotal: sum(expense), profit: sum(revenue) - sum(expense) };
  }

  // Opening balances for a year: settings.opening[year] if given, else carried forward from the previous
  // year's closing. The owner's accounts and the year's profit fold into 元入金, as on the blue-return form.
  function openingFor(all, settings, year) {
    const manual = settings?.opening || {};
    const start = Math.max(0, ...Object.keys(manual).map(Number).filter((y) => y <= year && Object.keys(manual[y] || {}).length));
    let opening = manual[start] || {};
    const years = new Map();
    for (const e of live(all)) {
      const y = Number(e.date.slice(0, 4));
      if (y < start || y >= year) continue;
      if (!years.has(y)) years.set(y, []);
      years.get(y).push(e);
    }
    if (start && start < year && !years.has(start)) years.set(start,[]);
    const ordered = [...years.keys()].sort((a,b)=>a-b);
    for (const [i,y] of ordered.entries()) {
      const current = accountsOf(settings,y);
      opening = carry(balances(years.get(y), settings, y, opening), current);
      const end = ordered[i+1] ?? Number(year);
      const boundaries = new Set([y+1,end]);
      for (const a of settings?.accounts || []) {
        boundaries.add(a.from_year ?? 1);
        boundaries.add((a.to_year ?? 9999)+1);
      }
      for (const key of Object.keys(charts.get(settings) || settings?._profiles || {})) {
        boundaries.add(+key);
        boundaries.add(+key+1);
      }
      for (const next of [...boundaries].filter(v=>v>y && v<=end).sort((a,b)=>a-b)) {
        const target=accountsOf(settings,next);
        for (const [name,value] of Object.entries(opening)) {
          const t=current.find(a=>a.name===name)?.type;
          if (value && (!t || target.find(a=>a.name===name)?.type!==t)) {
            const error=new Error(next+"年に"+name+"の残高"+value+"円を繰り越せません。従来の科目種別を維持するか、前年末までに振替を確認してください。");
            error.carry=true;
            throw error;
          }
        }
      }
    }
    return opening;
  }

  function carry(bal, accs) {
    const out = {};
    let capital = bal["元入金"] || 0;
    for (const [name, v] of Object.entries(bal)) {
      const t = typeOf(accs, name);
      if (name === "事業主貸") capital -= v;
      else if (name === "事業主借" || t === "revenue") capital += v;
      else if (t === "expense") capital -= v;
      else if (name !== "元入金" && v) out[name] = v;
    }
    if (capital) out["元入金"] = capital;
    return out;
  }

  // Balance sheet as on the blue-return statement (page 4): opening (Jan 1) and closing (end of `month`).
  function balanceSheet(all, settings, year, month) {
    const accs = accountsOf(settings,year);
    const opening = openingFor(all, settings, year);
    const until = `${month || year + "-12"}-31`;
    const close = balances(live(all).filter((e) => e.date.startsWith(String(year)) && e.date <= until), settings, year, opening);
    const rows = (types) => accs.filter((a) => types.includes(a.type) && a.name !== "元入金" && (opening[a.name] || close[a.name]))
      .map((a) => ({ name: a.name, open: opening[a.name] || 0, close: close[a.name] || 0 }));
    const assets = rows(["asset"]), liabs = rows(["liability"]);
    const profit = accs.reduce((t, a) => t + (a.type === "revenue" ? close[a.name] || 0 : a.type === "expense" ? -(close[a.name] || 0) : 0), 0);
    const capital = { open: opening["元入金"] || 0, close: close["元入金"] || 0 };
    const sum = (xs, k) => xs.reduce((t, r) => t + r[k], 0);
    const total = { assetsOpen: sum(assets, "open"), assetsClose: sum(assets, "close"),
      rightOpen: sum(liabs, "open") + capital.open, rightClose: sum(liabs, "close") + capital.close + profit };
    const unknown = Object.keys(close).filter((n) => close[n] && !accs.some((a) => a.name === n));
    return { assets, liabs, capital, profit, total, balanced: total.assetsOpen === total.rightOpen && total.assetsClose === total.rightClose, unknown };
  }

  // General ledger for one account and year: opening, each line with the other account, running balance.
  function generalLedger(all, settings, year, account) {
    const t = typeOf(accountsOf(settings,year), account), normal = debitSide(t);
    const opening = Number(openingFor(all, settings, year)[account] || 0);
    let bal = opening, debit = 0, credit = 0;
    const rows = live(all).filter((e) => e.date.startsWith(String(year)) && (e.dr === account || e.cr === account))
      .sort((a, b) => a.date.localeCompare(b.date) || String(a.id).localeCompare(String(b.id)))
      .map((e) => {
        const a = Number(e.amount) || 0, isDr = e.dr === account;
        if (isDr) debit += a; else credit += a;
        bal += (isDr ? a : -a) * (normal ? 1 : -1);
        return { id: e.id, fx: e.fx, date: e.date, other: isDr ? e.cr : e.dr, memo: e.memo || "", partner: e.partner || "", dr: isDr ? a : 0, cr: isDr ? 0 : a, balance: bal };
      });
    return { account, type: t, opening, rows, debit, credit, closing: bal };
  }

  // Search across all months: date range, amount range, text (memo, partner, note, evidence), account, status.
  // status: "live" (approved and pending, default), "ok", "pending", "all" (includes cancelled lines).
  // Width, case, spaces and hiragana/katakana are ignored ("ぐーぐる" finds "ｸﾞｰｸﾞﾙ").
  const fold = (x) => String(x || "").normalize("NFKC").toLowerCase().replace(/\s+/g, "")
    .replace(/[\u3041-\u3096]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));
  function fxText(fx) {
    if (!fx) return "";
    return [fx.original + " " + fx.currency, fx.rate_date, fx.rate && "1 " + fx.currency + " = " + fx.rate + "円", fx.basis].filter(Boolean).join(" ・ ");
  }

  function search(all, q = {}) {
    const text = fold(q.text), status = q.status || "live";
    return all.filter((e) => {
      if (status === "live" ? e.status === "void" : status !== "all" && e.status !== status) return false;
      if (q.from && e.date < q.from) return false;
      if (q.to && e.date > q.to) return false;
      const a = Number(e.amount) || 0;
      if (q.min != null && q.min !== "" && a < Number(q.min)) return false;
      if (q.max != null && q.max !== "" && a > Number(q.max)) return false;
      if (q.account && e.dr !== q.account && e.cr !== q.account) return false;
      if (text && ![e.memo, e.partner, e.note, e.evidence, fxText(e.fx)].some((x) => fold(x).includes(text))) return false;
      return true;
    }).sort((a, b) => a.date.localeCompare(b.date) || String(a.id).localeCompare(String(b.id)));
  }

  // Receipts (証憑). The register (group "evidence") lists saved files and the journal lines they back.
  // A line needs one when it records a purchase; generated lines (depreciation, start-up total, Stripe) do not.
  const RECEIPT_ASSETS = new Set(["工具器具備品", "前払金"]);
  const NO_RECEIPT = new Set(["減価償却費", "開業費償却"]);
  function needsReceipt(e, accs) {
    if (e.status === "void" || e.reverses || e.reversed_by || e.receipt_skip || /^(dep|preopening|stripe):/.test(e.ext || "") || NO_RECEIPT.has(e.dr)) return false;
    return typeOf(accs, e.dr) === "expense" || RECEIPT_ASSETS.has(e.dr);
  }
  const linkedIds = (items) => new Set((items || []).filter((i) => i.status !== "void").flatMap((i) => i.entries || []));
  const isLinked = (e, linked) => linked.has(e.id) || Boolean(e.moved_from && linked.has(e.moved_from));
  function receiptGaps(all, settings, year, items) {
    const accs = accountsOf(settings,year), linked = linkedIds(items);
    return all.filter((e) => e.date.startsWith(String(year)) && needsReceipt(e, accs) && !isLinked(e, linked))
      .sort((a, b) => a.date.localeCompare(b.date) || String(a.id).localeCompare(String(b.id)));
  }
  // Lines a receipt could back: same amount, within 7 days, not cancelled. Closest date first, then a matching partner.
  const dayNum = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 864e5;
  function receiptMatches(all, item) {
    if (item.fx) return [];
    const p = fold(item.partner);
    return all.filter((e) => e.status !== "void" && !e.reverses && !e.reversed_by && Number(e.amount) === Number(item.amount) && Math.abs(dayNum(e.date) - dayNum(item.date)) <= 7)
      .map((e) => ({ e, gap: Math.abs(dayNum(e.date) - dayNum(item.date)), same: Boolean(p) && [e.partner, e.memo].some((x) => fold(x).includes(p) || (fold(x) && p.includes(fold(x)))) }))
      .sort((a, b) => a.gap - b.gap || Number(b.same) - Number(a.same) || String(a.e.id).localeCompare(String(b.e.id))).map((x) => x.e);
  }

  // Consumption tax estimate under tax-inclusive bookkeeping. Returns national, local and warnings.
  function taxProfile(settings, year, months = {}) {
    const keys = Object.keys(months).sort().filter(k=>k.startsWith(year+"-"));
    const key = keys.find(k=>months[k].tax_default?.tax_method || months[k].tax_default?.periods);
    if (Object.hasOwn(settings?.tax_by_year || {},year)) return settings.tax_by_year[year] || {};
    if (key) return months[key].tax_default;
    if (keys.some(k=>months[k].entries?.length)) return {};
    const b=settings?.business || {};
    return {tax_method:b.tax_method || "menzei", kani_type:b.kani_type || 5,
            invoice_no:b.invoice_no || "", invoice_date:b.invoice_date || ""};
  }
  function taxPeriods(profile,year) {
    const list=profile.periods ?? [profile], periods=[];
    if (!Array.isArray(list)) return [];
    for (const item of list) {
      if (!item || !Object.hasOwn(METHODS,item.tax_method)) return [];
      const effective=item.effective ?? year+"-01-01";
      const valid=d=>typeof d==="string" && /^\d{4}-\d{2}-\d{2}$/.test(d) &&
        Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10)===d;
      const tax_status=item.tax_method==="menzei" ? "exempt":"taxable";
      if (!valid(effective) || !effective.startsWith(year+"-") || (item.invoice_date && !valid(item.invoice_date)) ||
          (periods.length && periods.at(-1).effective>=effective) ||
          (item.tax_method==="kani" && !/^[1-6]$/.test(String(item.kani_type ?? 5))) ||
          (item.tax_status && item.tax_status!==tax_status)) return [];
      periods.push({...item,effective,tax_status});
    }
    return periods;
  }
  function ctax(entries, settings, year, months) {
    const periods=taxPeriods(taxProfile(settings,year,months),year);
    if (periods.length!==1 || periods[0].effective!==year+"-01-01")
      return {periods,method:null,methodName:"要確認",total:null,
        warn:[periods.length ? "年度内の切替・適用期間を確認してください。年全体の試算を保留しています。" :
          "この年度の税務設定が未確定です。「事業の設定」で確認してください。"]};
    const s=periods[0], method=s.tax_method;
    if (method==="3wari" && !([2027,2028].includes(year) && /^T[0-9]{13}$/.test(s.invoice_no) &&
        s.invoice_date >= "2023-10-01" && s.invoice_date <= s.effective && s.three_eligible===true &&
        Number.isSafeInteger(s.base_sales) && s.base_sales>=0 && s.base_sales<=10000000))
      return {method,methodName:METHODS[method],periods,total:null,national:null,local:null,
        warn:["3割特例は2027・2028年分のみ。登録番号・登録日・基準期間の課税売上高と適用要件を確認してください"]};
    const sum = { sale10: 0, sale8: 0, buy10: 0, buy8: 0 };
    const accs = accountsOf(settings,year);
    const credits=new Map(), suppliers=new Map(); // tax-included purchases by rate and deductible percentage
    for (const e of live(entries)) {
      if (e.reversed_by || e.reverses) continue;
      const a = Number(e.amount) || 0, pct=credit(e);
      let issue=pct===null ? "取引日・税区分・仕入先を確認してください" : "";
      if (pct!==null && e.tax.endsWith("_partial") && year>=2025) {
        const name=e.partner.normalize("NFKC").toUpperCase().replace(/\s+/g,"");
        const amount=(suppliers.get(name) || 0)+a;
        suppliers.set(name,amount);
        if (amount>(year>=2027 ? 100000000 : 1000000000)) issue="仕入先ごとの経過措置の上限を確認してください";
      }
      if (issue) return {method,methodName:METHODS[method],periods,total:null,warn:[e.date+" "+issue]};
      if (e.tax.startsWith("sale")) sum[e.tax] += (typeOf(accs, e.cr) === "revenue" || e.cr==="事業主借") ? a : -a;
      else if (e.tax.startsWith("buy")) {
        const key=e.tax.split("_")[0], signed=["expense","asset"].includes(typeOf(accs,e.dr)) ? a : -a;
        sum[key]+=signed;
        credits.set(key+":"+pct,(credits.get(key+":"+pct) || 0)+signed);
      }
    }
    // Forms 1-3, 2-3, 5-3 and 6 round each rate on its own, then add the columns.
    const floor = (n, by) => Math.floor(n / by);
    const base10 = floor(floor(sum.sale10 * 100, 110), 1000) * 1000, base8 = floor(floor(sum.sale8 * 100, 108), 1000) * 1000;
    const tax10 = floor(base10 * 78, 1000), tax8 = floor(base8 * 624, 10000);
    const base = base10 + base8, salesTax = tax10 + tax8;
    const buyTax = [...credits].reduce((total, [id, n]) => {
      const [key, pct] = id.split(":");
      return total + floor((key === "buy10" ? floor(n * 78, 1100) : floor(n * 624, 10800)) * pct, 100);
    }, 0);
    const deemed = { "2wari": 80, "3wari": 70, kani: KANI_PERCENT[s.kani_type] || 50 }[method];
    let nat = 0;
    if (deemed) nat = salesTax - floor(tax10 * deemed, 100) - floor(tax8 * deemed, 100);
    else if (method !== "menzei") nat = salesTax - buyTax;
    nat = Math.max(0, floor(nat, 100) * 100);
    const local = floor(nat * 22, 7800) * 100;
    const warn = [];
    if (method === "2wari" && year > 2026) warn.push("2割特例は2026年分まで");
    return { periods, method, methodName: METHODS[method], sum, base, salesTax, buyTax, national: nat, local, total: nat + local, warn };
  }

  const lastDay = (month) => { const [y, m] = month.split("-").map(Number); return `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}`; };

  // Journal candidates from the stripe-sales extension's monthly totals (tax-included JPY).
  // `ext` identifies the line so re-imports update instead of duplicating.
  function stripeEntries(month, t) {
    const d = lastDay(month), out = [];
    const sales = (t.plans || 0) + (t.topup || 0);
    if (sales > 0) out.push({ ext: `stripe:${month}:sales`, date: d, dr: "Stripe残高", cr: "売上高", amount: sales, tax: "sale10", partner: "Stripe",
      memo: `Stripe 売上 ${month}（月額 ${t.plans || 0}・追加枠 ${t.topup || 0}・${t.charges || 0}件）`, confidence: 0.9,
      note: "税込の決済額。国外の顧客がいれば課否を確かめる" });
    if (t.refunds > 0) out.push({ ext: `stripe:${month}:refunds`, date: d, dr: "売上高", cr: "Stripe残高", amount: t.refunds, tax: "sale10", partner: "Stripe",
      memo: `Stripe 返金 ${month}（${t.returned || 0}件）`, confidence: 0.9, note: "" });
    if (t.fees != null && t.fees !== 0) {
      const pos = t.fees > 0;
      out.push({ ext: `stripe:${month}:fees`, date: d, dr: pos ? "支払手数料" : "Stripe残高", cr: pos ? "Stripe残高" : "支払手数料",
        amount: Math.abs(t.fees), tax: "exempt", partner: "Stripe", memo: `Stripe 決済手数料 ${month}`, confidence: 0.8,
        note: "課否は Stripe の請求書で確かめる" });
    }
    return out;
  }

  // Mirror of preopening_entry in ledger.py: one opening-day line for all kept start-up cost items.
  function preopeningEntry(items, start) {
    const kept = (items || []).filter((i) => i.status !== "void");
    const total = kept.reduce((a, i) => a + Number(i.amount || 0), 0);
    if (!start || total <= 0) return null;
    const days = kept.map((i) => i.date).sort();
    return { ext: "preopening:total", date: start, dr: "開業費", cr: "事業主借", amount: total, tax: "out", partner: "",
      memo: `開業費（${kept.length}件・${days[0]}〜${days[days.length - 1]}）`, evidence: "開業費の明細", confidence: 0.9,
      note: "明細は「開業費」のタブで確かめる" };
  }

  // --- Fixed assets (straight-line). Keep in sync with ledger.py. ---
  // Statutory straight-line rates: NEW for business use (after 2007-04), OLD for the non-business period of converted assets. In thousandths.
  const RATE_NEW = { 2: 500, 3: 334, 4: 250, 5: 200, 6: 167, 7: 143, 8: 125, 9: 112, 10: 100, 11: 91, 12: 84, 13: 77, 14: 72, 15: 67, 16: 63, 17: 59, 18: 56, 19: 53, 20: 50 };
  const RATE_OLD = { 2: 500, 3: 333, 4: 250, 5: 200, 6: 166, 7: 142, 8: 125, 9: 111, 10: 100, 11: 90, 12: 83, 13: 76, 14: 71, 15: 66, 16: 62, 17: 58, 18: 55, 19: 52, 20: 50,
    21: 48, 22: 46, 23: 44, 24: 42, 25: 40, 26: 39, 27: 37, 28: 36, 29: 35, 30: 34 };
  const KINDS = { normal: "定額法", lump3: "一括償却（3年）", small: "少額特例（青色・適用要件を確認済み）" };
  const monthsBetween = (a, b) => { const [y1, m1, d1] = a.split("-").map(Number), [y2, m2, d2] = b.split("-").map(Number); return (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0); };

  // Book value when the asset entered the business. Converted personal assets lose value for the
  // non-business period at 1.5x the useful life, old straight-line (NTA No.2109); 6+ months round up to a year.
  function entryValue(a) {
    if (!a.in_service || a.acquired >= a.in_service) return { value: a.cost, years: 0, lost: 0 };
    const m = monthsBetween(a.acquired, a.in_service);
    const years = Math.floor(m / 12) + (m % 12 >= 6 ? 1 : 0);
    const life = Math.floor((a.life || 4) * 1.5);
    const lost = Math.min(Math.floor(a.cost * 95 / 100), Math.floor(a.cost * 9 * RATE_OLD[life] * years / 10000));
    return { value: a.cost - lost, years, lost };
  }

  // Depreciation for one calendar year: {opening, dep, biz, priv, closing, account}.
  function validateAssets(assets) {
    const totals = new Map();
    for (const a of assets) {
      const start=a.in_service || a.acquired;
      for (const day of [a.acquired,start,a.disposed || start])
        if (!Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0,10)!==day)
          throw new Error("取得・供用・処分日を確認してください");
      if (!Number.isSafeInteger(a.cost) || a.cost<=0 || start<a.acquired || (a.disposed && a.disposed<start))
        throw new Error("取得価額・供用日・処分日を確認してください");
      if (!Object.hasOwn(RATE_NEW, a.life || 4)) throw new Error("耐用年数は2〜20年で入力してください。建物などは対象外です");
      if (a.kind==="lump3" && (a.cost<100000 || a.cost>=200000)) throw new Error("一括償却は10万円以上20万円未満です");
      if (a.kind==="small") {
        const limit = a.acquired<"2026-04-01" ? 300000 : 400000;
        if (a.cost<100000 || a.cost>=limit || a.acquired<"2006-04-01" || a.acquired>"2029-03-31")
          throw new Error(`少額特例は取得日時点で10万円以上${limit/10000}万円未満、2029年3月末取得分までです`);
        const y=start.slice(0,4);
        totals.set(y,(totals.get(y)||0)+a.cost);
        if (totals.get(y)>3000000) throw new Error(y+"年の少額特例は年間300万円までです");
      }
      if (a.disposed ? !["sale","scrap"].includes(a.disposal) : a.disposal)
        throw new Error("処分日と売却・除却の区分を指定してください");
      if (a.disposal==="sale") {
        if (!Number.isSafeInteger(a.sale_price) || a.sale_price<=0) throw new Error("売却代金を1円以上の整数で入力してください");
        if ((a.ratio ?? 1)!==1) throw new Error("兼用資産の売却は事業分を確認して個別に仕訳してください");
      }
    }
  }
  const saleIncome = a => (a.cost<100000 || a.kind==="lump3") && !a.core_asset ? "事業所得" : "譲渡所得・別途計算";

  // Exact decimal product rounded up; 100 * 0.07 must stay 7, not 8.
  function shareUp(amount, ratio) {
    const text=String(ratio), [whole,part=""]=(text.includes("e") ? Number(ratio).toFixed(16) : text).split(".");
    const scale=10n**BigInt(part.length);
    return Number((BigInt(amount)*BigInt(whole+part)+scale-1n)/scale);
  }

  // The tax agency's return site rounds every depreciation amount up to the next yen.
  function depYear(a, year) {
    validateAssets([a]);
    const start = a.in_service || a.acquired, y0 = Number(start.slice(0, 4));
    const ratio = a.ratio ?? 1;
    if (!Number.isFinite(ratio) || ratio < 0 || ratio > 1) throw new Error("事業の割合は0〜100%で指定してください");
    let bv = entryValue(a).value, out = null, months = 0;
    const expense = a.cost < 100000 || a.kind === "small";
    for (let y = y0; y <= year; y++) {
      if (a.kind!=="lump3" && a.disposed && Number(a.disposed.slice(0, 4)) < y) { out = { opening: 0, dep: 0, months: 0 }; bv = 0; break; }
      let dep;
      if (expense) dep = y === y0 ? bv : 0;
      else if (a.kind === "lump3") dep = y - y0 < 3 ? Math.min(bv, Math.ceil(a.cost / 3)) : 0;
      else {
        const end = a.disposed?.startsWith(String(y)) ? Number(a.disposed.slice(5,7)) : 12;
        months = end - (y===y0 ? Number(start.slice(5,7)) : 1) + 1;
        dep = Math.min(Math.max(bv - 1, 0), Math.ceil(a.cost * RATE_NEW[a.life || 4] * months / 12000));
      }
      if (y === year) out = { opening: bv, dep, months };
      bv -= dep;
    }
    if (!out || year < y0) return { opening: 0, dep: 0, months: 0, biz: 0, priv: 0, closing: year < y0 ? 0 : bv, account: "" };
    const biz = shareUp(out.dep, ratio);
    const removed=a.kind!=="lump3" && a.disposed?.startsWith(String(year)) ? bv : 0;
    return { opening: out.opening, dep: out.dep, months: out.months, biz, priv: out.dep - biz, removed, closing: bv-removed, account: expense ? "消耗品費" : "減価償却費" };
  }

  // Journal candidates: entry into the business (owner-funded) and the year-end depreciation.
  function assetEntries(a, year) {
    const out = [], ev = entryValue(a), start = a.in_service || a.acquired;
    if (a.funded !== "booked" && Number(start.slice(0, 4)) === year) {
      out.push({ ext: `asset:${a.id}:in`, date: start, dr: "工具器具備品", cr: "事業主借", amount: ev.value, tax: "out", partner: "",
        memo: `${a.name}${ev.years ? `（私用から転用・取得価額 ${a.cost}円から ${ev.lost}円減価）` : ""}`, evidence: "固定資産台帳", confidence: 0.9, note: "" });
    }
    const d = depYear(a, year), day = a.kind!=="lump3" && a.disposed && a.disposed.startsWith(String(year)) ? a.disposed : `${year}-12-31`;
    if (d.biz > 0) out.push({ ext: `dep:${a.id}:${year}:biz`, date: day, dr: d.account, cr: "工具器具備品", amount: d.biz, tax: "out", partner: "",
      memo: `${a.name} の${year}年の${d.account === "消耗品費" ? "経費" : "減価償却"}（事業分 ${Number(((a.ratio ?? 1) * 100).toFixed(12))}%）`, evidence: "固定資産台帳", confidence: 0.9, note: "" });
    if (d.priv > 0) out.push({ ext: `dep:${a.id}:${year}:priv`, date: day, dr: "事業主貸", cr: "工具器具備品", amount: d.priv, tax: "out", partner: "",
      memo: `${a.name} の${year}年の減価のうち私用分`, evidence: "固定資産台帳", confidence: 0.9, note: "" });
    if (a.disposed?.startsWith(String(year))) {
      const add=(tag,dr,cr,amount,memo,tax="out")=>{
        if (amount) out.push({ext:`disposal:${a.id}:${tag}`,date:a.disposed,dr,cr,amount,tax,partner:"",
          memo:a.name+" "+memo,evidence:"固定資産台帳",confidence:0.8,note:"処分の根拠と重複を確認"});
      };
      if (a.disposal==="sale") {
        add("basis","事業主貸","工具器具備品",d.removed,"売却時の帳簿価額");
        add("sale","普通預金",saleIncome(a)==="事業所得"?"雑収入":"事業主借",a.sale_price,"売却（"+saleIncome(a)+"）","sale10");
      } else {
        const loss=Math.round(d.removed*(a.ratio ?? 1));
        add("loss","固定資産除却損","工具器具備品",loss,"除却");
        add("private","事業主貸","工具器具備品",d.removed-loss,"除却の私用分");
      }
    }
    return out;
  }

  window.BK = { RATE_NEW, credit, bindChart, taxProfile, taxPeriods, ACCOUNTS, TAX, METHODS, KANI_PERCENT, accountsOf, balances, trial, pl, ctax, stripeEntries, lastDay, preopeningEntry, KINDS, validateAssets, saleIncome, entryValue, depYear, assetEntries, openingFor, balanceSheet, generalLedger, search,
    fxText, needsReceipt, receiptGaps, receiptMatches };
})();
