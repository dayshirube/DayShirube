// Blue-return statement lines from posted entries and the asset register. Mirror of skills/bookkeeping/return_form.py.
// Nothing is posted here. The line definitions live once, in return-form.js.
(() => {
  const METHOD = { normal: "定額法", lump3: "一括償却", small: "少額特例" };
  const yen = n => String(n).replace(/\B(?=(\d{3})+$)/g, ",");
  const sum = (rows, key) => rows.reduce((t, r) => t + r[key], 0);
  const active = e => e.status !== "void" && !e.reverses && !e.reversed_by;
  // Code point order, as in Python.
  const compare = (a, b) => { const x=[...a], y=[...b]; for (let i=0;i<Math.min(x.length,y.length);i++) if (x[i]!==y[i]) return x[i].codePointAt(0)-y[i].codePointAt(0); return x.length-y.length; };

  function formFor(year) {
    const fit = BKForm.forms.filter(f => f.from_year <= year).sort((a, b) => b.from_year - a.from_year);
    if (!fit.length) throw new Error(`${year}年分の決算書の様式は登録されていません`);
    return fit[0];
  }

  function pick(lines, blanks, name, item) {
    if (!item) {
      const line = lines.find(x => x.accounts.includes(name));
      return line ? [line.label, false] : blanks.includes(name) ? [name, true] : null;
    }
    const field = (item.report_field || name).trim();
    const line = lines.find(x => field === x.label || x.accounts.includes(field));
    return line ? [line.label, false] : [field, true];
  }

  // Where one account goes: [section, label, is blank row], or null.
  function lineOf(form, name, kind, item) {
    if (Object.values(form.bs.owner).includes(name)) return ["owner", name, false];
    if (kind === "revenue") return item || form.pl[0].accounts.includes(name) ? ["pl", form.pl[0].label, false] : null;
    let section, found;
    if (kind === "expense") {
      section = "pl"; found = pick(form.pl.filter(x => ["cost", "expense"].includes(x.side)), form.custom.accounts, name, item);
    } else if (kind === "asset") {
      section = "assets"; found = pick(form.bs.assets, form.bs.asset_blanks.accounts, name, item);
    } else if (kind === "liability") {
      section = "liabilities"; found = pick(form.bs.liabilities, form.bs.liability_blanks.accounts, name, item);
    }
    return found ? [section, ...found] : null;
  }

  function percent(ratio) {
    return String(Number(((ratio ?? 1) * 100).toFixed(12)));
  }

  function depreciationRow(a, year) {
    const d = BK.depYear(a, year), start = a.in_service || a.acquired, kind = a.kind || "normal", life = a.life || 4;
    if (a.cost < 100000 || !(d.dep || d.opening) || (kind === "small" && !d.dep)) return null;
    return { id: a.id, name: a.name, acquired: a.acquired.slice(0, 7), cost: a.cost, method: METHOD[kind],
      life: kind === "normal" ? life : null,
      rate: kind === "normal" ? "0." + String(BK.RATE_NEW[life]).padStart(3, "0") : kind === "lump3" ? "1/3" : "",
      months: kind === "normal" ? d.months : null, opening: d.opening, dep: d.dep, ratio: percent(a.ratio), biz: d.biz, closing: d.closing,
      note: kind === "small" ? "措法28の2" : start > a.acquired ? "私用から転用" : "" };
  }

  // all: every stored entry, pending ones included. closed: months already locked (YYYY-MM).
  // record: the owner's marks for the year (group "return"); only the decision on start-up costs is read.
  function build(all, settings, year, closed = [], record = null) {
    year = Number(year);
    const form = formFor(year), accounts = BK.accountsOf(settings, year);
    const types = new Map(accounts.map(a => [a.name, a.type])), builtIn = new Set(BK.ACCOUNTS.map(a => a.name));
    const extra = new Map(accounts.filter(a => !builtIn.has(a.name)).map(a => [a.name, a]));
    const posted = all.filter(e => e.status === "ok"), es = posted.filter(e => e.date.startsWith(`${year}-`));
    const bal = BK.balances(es, settings, year, {}), sheet = BK.balanceSheet(posted, settings, year);
    const issues = [];
    const stop = (code, text) => issues.push({ level: "stop", code, text });
    const warn = (code, text) => issues.push({ level: "warn", code, text });

    // Page 3 first: equipment expensed under the small-asset rule moves from ⑰ to ⑱.
    const assets = settings?.assets || [], rows = [];
    BK.validateAssets(assets);
    let small = 0, bookedDep = 0;
    for (const a of assets) {
      const row = depreciationRow(a, year), due = BK.depYear(a, year).biz;
      const booked = sum(es.filter(e => e.ext === `dep:${a.id}:${year}:biz` && active(e)), "amount");
      if (row) {
        rows.push(row);
        if (a.kind === "small") small += booked; else bookedDep += booked;
      }
      if (booked !== due) stop("depreciation", `${a.name}の${year}年の必要経費は${yen(due)}円ですが、帳簿は${yen(booked)}円です`);
    }
    const other = (bal["減価償却費"] || 0) - bookedDep;
    if (other) stop("unlisted", `固定資産の台帳に無い減価償却費が${yen(other)}円あります`);
    const startup = sheet.assets.find(r => r.name === "開業費") || { open: 0, close: 0 }, paid = bal["開業費償却"] || 0;
    // The decision holds for the balance it was made on; a posted amount overrides it.
    const zero = record?.startup_zero, decided = Boolean(zero) && !paid && zero.balance === startup.close;
    const begin = (settings?.business?.start_date || "").slice(0, 7);
    if (startup.open || startup.close || paid) {
      rows.push({ id: "startup", name: "開業費", acquired: begin, cost: null, method: "任意償却", life: null, rate: "", months: null,
        opening: startup.close + paid, dep: paid, ratio: "100", biz: paid, closing: startup.close, note: "" });
      if (zero && !paid && !decided) warn("startup", `開業費の残高が${yen(zero.balance)}円から${yen(startup.close)}円に変わりました。今年の償却を0円のままにするか、決め直してください`);
      else if (!paid && !decided) warn("startup", "開業費の償却額がまだ決まっていません（0円でもかまいません）");
    }

    // Every account goes to exactly one line; anything left over is an error, never 雑費.
    const parts = {}, custom = [], sides = { assets: new Map(), liabilities: new Map() }, values = new Map();
    const partsOf = label => (parts[label] ||= []);
    for (const [name, amount] of Object.entries(bal))
      if (amount && ["revenue", "expense", "unknown"].includes(types.get(name) || "unknown")) values.set(name, { amount });
    const pageRows = [...sheet.assets, ...sheet.liabs];
    for (const r of pageRows) values.set(r.name, { open: r.open, close: r.close });
    const order = [...types.keys()], rank = n => types.has(n) ? order.indexOf(n) : order.length;
    for (const name of [...values.keys()].sort((a, b) => rank(a) - rank(b) || compare(a, b))) {
      const value = values.get(name), found = lineOf(form, name, types.get(name), extra.get(name));
      if (!found) { stop("unmapped", `決算書の欄が決まっていない科目があります：${name}`); continue; }
      const [section, label, blank] = found;
      if (section === "owner") continue;
      if (section === "pl") {
        partsOf(label).push({ account: name, amount: value.amount });
        if (blank && !custom.includes(label)) custom.push(label);
      } else {
        if (!sides[section].has(label)) sides[section].set(label, { label, blank, accounts: [], open: 0, close: 0 });
        const row = sides[section].get(label);
        row.accounts.push(name); row.open += value.open; row.close += value.close;
      }
    }
    if (small) {
      partsOf("消耗品費").push({ account: "少額特例の分（減価償却費へ）", amount: -small });
      partsOf("減価償却費").push({ account: "消耗品費（少額特例の分）", amount: small });
    }
    const line = (no, label, side, blank = false) => ({ no, label, side, blank, amount: sum(partsOf(label), "amount"), parts: partsOf(label) });
    const nos = form.custom.nos, fixed = form.pl.map(x => line(x.no, x.label, x.side));
    const pl = [...fixed.slice(0, -1), ...custom.map((label, i) => line(nos[i] || "", label, "expense", true)), ...fixed.slice(-1)];
    const total = side => sum(pl.filter(x => x.side === side), "amount");
    const cost = total("cost") - total("stock"), profit = total("revenue") - cost - total("expense");
    const totals = { "④": total("cost"), "⑥": cost, "⑦": total("revenue") - cost, "㉜": total("expense"), "㉝": profit, "㊸": profit };
    if (custom.length > nos.length) warn("slots", `任意の科目が${custom.length}個あります。紙の様式は${nos.length}欄です（作成コーナーでは追加できます）`);
    if (rows.length > form.depreciation_rows) warn("rows", `減価償却の明細が${rows.length}行あります。紙の様式は${form.depreciation_rows}行です`);

    // Page 2: net amounts by posting month. 雑収入 has its own line there.
    const misc = name => form.misc_income.includes(name) || form.misc_income.includes(extra.get(name)?.report_field);
    const goods = name => types.get(name) === "expense" && lineOf(form, name, "expense", extra.get(name))?.[1] === form.pl[2].label;
    const monthly = Array.from({ length: 12 }, (_, i) => ({ month: `${year}-${String(i + 1).padStart(2, "0")}`, sales: 0, purchases: 0 }));
    const reduced = { sales: 0, purchases: 0 }, partners = { sales: new Map(), purchases: new Map() };
    let miscTotal = 0;
    for (const e of es) for (const [side, sign] of [["cr", 1], ["dr", -1]]) {
      const name = e[side];
      let key, amount;
      if (types.get(name) === "revenue") {
        if (misc(name)) { miscTotal += sign * e.amount; continue; }
        key = "sales"; amount = sign * e.amount;
      } else if (goods(name)) { key = "purchases"; amount = -sign * e.amount; } else continue;
      monthly[Number(e.date.slice(5, 7)) - 1][key] += amount;
      const partner = (e.partner || "").trim();
      partners[key].set(partner, (partners[key].get(partner) || 0) + amount);
      if (/^(sale8|buy8)/.test(e.tax || "")) reduced[key] += amount;
    }
    const ranked = {};
    for (const [key, found] of Object.entries(partners)) {
      const top = [...found].filter(([n, v]) => n && v > 0).sort((a, b) => b[1] - a[1] || compare(a[0], b[0])).slice(0, 4).map(([name, amount]) => ({ name, amount }));
      ranked[key] = { top, rest: [...found.values()].reduce((t, v) => t + v, 0) - sum(top, "amount"), unnamed: found.get("") || 0 };
    }

    const page4 = (side, blanks) => {
      const listed = form.bs[side].map(x => {
        const row = sides[side].get(x.label) || { label: x.label, blank: false, accounts: [], open: 0, close: 0 };
        sides[side].delete(x.label);
        return row;
      });
      const free = [...sides[side].values()], slots = form.bs[blanks].slots;
      if (free.length > slots) warn("slots", `貸借対照表の空欄に書く科目が${free.length}個あります。紙の様式は${slots}行です`);
      return [...listed, ...free];
    };
    const closing = name => pageRows.find(r => r.name === name)?.close || 0, owner = form.bs.owner;
    const bs = { assets: page4("assets", "asset_blanks"), liabilities: page4("liabilities", "liability_blanks"),
      draw: closing(owner.draw), loan: closing(owner.loan), capital: sheet.capital, profit: sheet.profit, total: sheet.total };
    const listedAssets = sum(bs.assets, "close") + bs.draw;
    const listedRight = sum(bs.liabilities, "close") + bs.loan + bs.capital.close + bs.profit;

    const pending = all.filter(e => e.status === "pending" && e.date.startsWith(`${year}-`)).length;
    if (pending) stop("pending", `承認待ちの仕訳が${pending}件あります`);
    if (!sheet.balanced || listedAssets !== listedRight) stop("balance", "貸借対照表の左右の合計が合いません");
    if (profit !== sheet.profit) stop("profit", `損益計算書の所得${yen(profit)}円と貸借対照表の所得${yen(sheet.profit)}円が違います`);
    if (sheet.capital.open !== sheet.capital.close) stop("capital", `元入金が期首${yen(sheet.capital.open)}円・期末${yen(sheet.capital.close)}円で違います`);
    if (sum(rows, "biz") !== pl.find(x => x.label === "減価償却費").amount) stop("schedule", "減価償却費が明細の合計と違います");
    const unlocked = monthly.filter(m => m.month >= begin && !closed.includes(m.month));
    if (unlocked.length) warn("open", `締めていない月が${unlocked.length}か月あります`);
    if (!form.checked_years.includes(year)) warn("form", `${year}年分の様式は未確認です。${form.checked_years.join("・")}年分で確かめた欄を使っています`);
    return { year, form: form.id, form_name: form.name, pl, totals, monthly, misc_income: miscTotal, reduced, partners: ranked,
      depreciation: rows, startup_zero: decided ? zero : null, bs, issues, ready: !issues.some(i => i.level === "stop") };
  }

  window.BKReturn = { build, formFor, lineOf };
})();
