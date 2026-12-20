// Shared by the filing screen and the offline snapshot check. No network or storage.
window.BKFiling = (() => {
  function canonical(v) {
    if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
    if (v && typeof v === "object") return "{" + Object.keys(v).sort().map(k => JSON.stringify(k) + ":" + canonical(v[k])).join(",") + "}";
    return JSON.stringify(v);
  }
  async function token(year, settings, months, marks) {
    const bytes = new TextEncoder().encode(canonical([year, settings, months, marks, BKReturn.formFor(year)]));
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, "0")).join("");
  }
  // Keep stable keys independent of table positions. Only financial figures go into the screen cache.
  function fields(r, saved) {
    const out = {};
    const put = (name, n) => { if (Number.isSafeInteger(n)) out[name] = n; };
    put("控除前所得", r.totals["㊸"]);
    put("期末資産合計", r.bs.total.assetsClose);
    put("選んだ控除の上限", saved.deduction);
    for (const x of r.pl) put("損益・" + x.label, x.amount);
    for (const [k, n] of Object.entries(r.totals)) if (k !== "㊸") put("損益・計 " + k, n);
    for (const m of r.monthly) {
      put(m.month + " 売上", m.sales);
      put(m.month + " 仕入", m.purchases);
    }
    put("雑収入", r.misc_income);
    for (const d of r.depreciation) {
      const label = d.id === "startup" ? "開業費" : "固定資産 " + d.id;
      for (const [k, name] of Object.entries({cost:"取得価額",opening:"償却前",dep:"償却額",biz:"必要経費",closing:"期末"}))
        put(label + " " + name, d[k]);
    }
    for (const [side, rows] of [["資産", r.bs.assets], ["負債", r.bs.liabilities], ["資本", [{...r.bs.capital, label:"元入金"}]]])
      for (const x of rows) for (const k of ["open", "close"])
        put(side + "・" + x.label + (k === "open" ? " 期首" : " 期末"), x[k]);
    put("事業主貸", r.bs.draw);
    put("事業主借", r.bs.loan);
    return out;
  }
  function changes(a, b) {
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => a[k] !== b[k])
      .map(k => ({label:k, before:a[k] ?? null, after:b[k] ?? null, delta:(b[k] ?? 0) - (a[k] ?? 0)}));
  }
  return { token, fields, changes };
})();
