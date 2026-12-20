// General ledger and search tab. The ledger shows one account for the selected year with a running balance;
// search filters every stored entry by date, amount, text, account and status (e-book search requirement).
window.BKLedger = (ctx) => {
  const { esc, yen, date } = DSUI;
  let mode = "ledger", account = "", q = { status: "live" };
  const LIMIT = 300;
  const STATUS = [{ value: "live", label: "承認済みと承認待ち" }, { value: "ok", label: "承認済み" },
    { value: "pending", label: "承認待ち" }, { value: "all", label: "取り消しも含む" }];
  const STATUS_NAME = { pending: "承認待ち", void: "取り消し" };
  const delta = (n) => esc(n > 0 ? `+${yen(n)}` : n < 0 ? `−${yen(-n)}` : "0");
  const day = (d) => esc(d.slice(0, 4) === date.today().slice(0, 4) ? date.md(d) : d.replaceAll("-", "/"));

  // Accounts that have a balance or activity in the year, in chart order.
  function activeAccounts() {
    const y = ctx.year(), all = ctx.allEntries(), s = ctx.settings();
    const opening = BK.openingFor(all, s, y);
    const used = new Set(all.filter((e) => e.status === "ok" && e.date.startsWith(String(y))).flatMap((e) => [e.dr, e.cr]));
    return BK.accountsOf(s,y).filter((a) => used.has(a.name) || opening[a.name]);
  }

  function view() {
    return `<div class="ds-bar bk-mode"><div id="bkLedgerMode"></div><span class="ds-spacer"></span>${mode === "ledger" ? `<div id="bkLedgerAcc"></div>` : ""}</div>
      <div id="bkLedgerBody">${mode === "ledger" ? ledgerHtml() : searchHtml()}</div>`;
  }

  function ledgerHtml() {
    const y = ctx.year(), accs = activeAccounts();
    if (!accs.length) return `<div class="ds-card">${DSUI.empty({ title: `${y}年の元帳はまだありません`, body: "承認した仕訳から、科目ごとの動きと残高を出します" })}</div>`;
    if (!accs.some((a) => a.name === account)) account = (accs.find((a) => a.name === "普通預金") || accs[0]).name;
    const g = BK.generalLedger(ctx.allEntries(), ctx.settings(), y, account);
    return `<div class="ds-kpis"><div class="ds-kpi"><span>前年から繰越</span><b>${esc(yen(g.opening))}</b></div>
        <div class="ds-kpi"><span>借方の計</span><b>${esc(yen(g.debit))}</b></div>
        <div class="ds-kpi"><span>貸方の計</span><b>${esc(yen(g.credit))}</b></div>
        <div class="ds-kpi"><span>残高</span><b>${esc(yen(g.closing))}</b></div></div>
      <div class="ds-card bk-scroll"><div class="ds-h">${esc(account)}（${y}年）</div>
      <table class="ds-table"><thead><tr><th>日付</th><th>相手科目</th><th class="bk-hide-sm">摘要</th><th class="bk-num bk-hide-sm">借方</th><th class="bk-num bk-hide-sm">貸方</th><th class="bk-num bk-cell-sm">増減</th><th class="bk-num">残高</th></tr></thead><tbody>
        <tr><td>1/1</td><td>前年から繰越</td><td class="bk-hide-sm"></td><td class="bk-hide-sm"></td><td class="bk-hide-sm"></td><td class="bk-cell-sm"></td><td class="bk-num">${esc(yen(g.opening))}</td></tr>
        ${g.rows.map((r, i) => `<tr class="bk-row" data-act="edit" data-id="${esc(r.id)}"><td class="bk-date">${esc(date.md(r.date))}</td>
          <td>${esc(r.other)}<div class="bk-memo bk-show-sm">${esc(r.partner || r.memo)}</div></td>
          <td class="bk-hide-sm">${esc(r.memo)}${r.fx ? `<div class="bk-memo">${esc(BK.fxText(r.fx))}</div>` : ""}${r.partner ? `<div class="bk-memo">${esc(r.partner)}</div>` : ""}</td>
          <td class="bk-num bk-hide-sm">${r.dr ? esc(yen(r.dr)) : ""}</td><td class="bk-num bk-hide-sm">${r.cr ? esc(yen(r.cr)) : ""}</td>
          <td class="bk-num bk-cell-sm">${delta(r.balance - (i ? g.rows[i - 1].balance : g.opening))}</td><td class="bk-num">${esc(yen(r.balance))}</td></tr>`).join("")}
        <tr class="bk-total"><td></td><td>計</td><td class="bk-hide-sm"></td>
          <td class="bk-num bk-hide-sm">${esc(yen(g.debit))}</td><td class="bk-num bk-hide-sm">${esc(yen(g.credit))}</td>
          <td class="bk-num bk-cell-sm">${delta(g.closing - g.opening)}</td><td class="bk-num">${esc(yen(g.closing))}</td></tr>
      </tbody></table><p class="bk-note">承認した仕訳だけを数えます。行を押すと仕訳を直せます。</p></div>`;
  }

  function searchHtml() {
    const accs = BK.accountsOf(ctx.settings(),ctx.year());
    const more = Boolean(q.from || q.to || q.min != null && q.min !== "" || q.max != null && q.max !== "" || (q.status && q.status !== "live"));
    return `<div class="ds-card" id="bkSearchForm">${DSUI.fields([
      { row: [{ name: "text", label: "取引先・摘要", placeholder: "例：グーグル" },
        { name: "account", label: "科目", type: "select", options: [{ value: "", label: "すべて" }, ...accs.map((a) => ({ value: a.name, label: a.name }))] }] },
      { group: "期間・金額・状態", open: more || matchMedia("(min-width: 521px)").matches, fields: [
        { row: [{ name: "from", label: "日付（から）", type: "date" }, { name: "to", label: "日付（まで）", type: "date" }] },
        { row: [{ name: "min", label: "金額（以上）", type: "number", min: 0, inputmode: "numeric" }, { name: "max", label: "金額（以下）", type: "number", min: 0, inputmode: "numeric" }] },
        { name: "status", label: "状態", type: "select", options: STATUS }] },
    ], q)}</div><div id="bkSearchHits">${hitsHtml()}</div>`;
  }

  function hitsHtml() {
    const hits = BK.search(ctx.allEntries(), q);
    if (!hits.length) return `<div class="ds-card">${DSUI.empty({ title: "見つかりません", body: "条件を減らすか、期間を広げてください" })}</div>`;
    const total = hits.reduce((t, e) => t + (Number(e.amount) || 0), 0), shown = hits.slice(0, LIMIT);
    return `<div class="ds-card bk-scroll"><div class="ds-bar"><div class="ds-h">${hits.length}件</div><span class="ds-spacer"></span><span class="ds-muted">合計 ${esc(yen(total))}</span></div>
      <table class="ds-table"><thead><tr><th>日付</th><th class="bk-hide-sm">借方／貸方</th><th>摘要</th><th class="bk-num">金額</th></tr></thead><tbody>
      ${shown.map((e) => `<tr class="bk-row${e.status === "void" ? " void" : ""}" data-act="edit" data-id="${esc(e.id)}"><td class="bk-date">${day(e.date)}</td>
        <td class="bk-hide-sm"><span class="bk-pair">${esc(e.dr)}<span class="bk-arrow">／</span>${esc(e.cr)}</span>${STATUS_NAME[e.status] ? `<div class="bk-memo bk-low">${esc(STATUS_NAME[e.status])}</div>` : ""}</td>
        <td><div class="bk-memo bk-show-sm">${esc(e.dr)}／${esc(e.cr)}${STATUS_NAME[e.status] ? `・${esc(STATUS_NAME[e.status])}` : ""}</div>${esc(e.memo || "")}${e.fx ? `<div class="bk-memo">${esc(BK.fxText(e.fx))}</div>` : ""}${e.partner ? `<div class="bk-memo">${esc(e.partner)}</div>` : ""}</td>
        <td class="bk-num">${esc(yen(e.amount))}</td></tr>`).join("")}
      </tbody></table>${hits.length > LIMIT ? `<p class="bk-note">先頭の${LIMIT}件を表示しています。条件を足して絞ってください。</p>` : ""}</div>`;
  }

  // Called after view() is in the page: segmented switch, account picker, live search.
  function mount() {
    DSUI.seg(document.getElementById("bkLedgerMode"), { items: [{ value: "ledger", label: "元帳" }, { value: "search", label: "検索" }], value: mode,
      onChange: (v) => { mode = v; ctx.draw(); } });
    const accEl = document.getElementById("bkLedgerAcc");
    if (accEl && account) DSUI.pick(accEl, { items: activeAccounts().map((a) => ({ value: a.name, name: a.name })), value: account, label: "科目", right: true,
      onChange: (v) => { account = v; ctx.draw(); } });
    const form = document.getElementById("bkSearchForm");
    if (!form) return;
    let timer = 0;
    // Re-render only when the query changed: the blur "change" fired by clicking a result must not replace the row under the click.
    const run = () => { const next = DSUI.values(form); if (JSON.stringify(next) === JSON.stringify(q)) return; q = next; document.getElementById("bkSearchHits").innerHTML = hitsHtml(); };
    form.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(run, 200); });
    form.addEventListener("change", run);
  }

  return { view, mount };
};
