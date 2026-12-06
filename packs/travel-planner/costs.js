/* 費用：予定に入れた見積と、旅行中に記録した実費を、日ごと・種類ごとに並べて比べる。 */
window.TravelCosts = (() => {
  "use strict";
  const { esc } = DSUI;   // エスケープ・日付は部品（DSUI）から
  const M = TravelModel;
  const {other, ...planned} = M.kinds;
  const kinds = {...planned, shop: "買い物", other};
  let missingOnly = false, fxOpen = null, fxTrip = "";
  const rateOf = t => t.currency === "JPY" ? 1 : t.fx?.currency === t.currency && t.fx.rate > 0 ? t.fx.rate : null;
  const pair = () => ({local: 0, jpy: 0, n: 0});
  function add(target, row) {
    if (row.amount == null) return;
    if (row.priceCurrency === "JPY") target.jpy += row.amount; else target.local += row.amount;
    target.n++;
  }
  // 円にそろえた額。現地通貨の分があってレートが無ければ null。
  function yen(t, p) {
    const rate = rateOf(t);
    if (t.currency === "JPY") return p.local + p.jpy;
    return p.local && rate == null ? null : p.jpy + p.local * (rate || 0);
  }
  function show(t, p) {
    const y = yen(t, p);
    if (y != null) return (t.currency !== "JPY" && p.local ? "約 " : "") + M.money(Math.round(y));
    return [M.money(p.local, t.currency), p.jpy ? M.money(p.jpy) : ""].filter(Boolean).join(" ＋ ");
  }
  function diff(t, plan, real) {
    const a = yen(t, plan), b = yen(t, real);
    if (a == null || b == null || !real.n) return "";
    const d = Math.round(b - a);
    return d === 0 ? "±0" : (d > 0 ? "+" : "−") + M.money(Math.abs(d)).replace(/^[−-]/, "");
  }
  function compute(t) {
    const plan = pair(), real = pair(), days = new Map(), byKind = new Map();
    const slot = (map, key) => map.get(key) || (map.set(key, {plan: pair(), real: pair()}), map.get(key));
    let missing = 0;
    for (const i of t.items.filter(i => i.day > 0)) {
      if (i.amount == null) { missing++; continue; }
      add(plan, i); add(slot(days, i.day).plan, i); add(slot(byKind, i.kind).plan, i);
    }
    for (const s of t.spend || []) { add(real, s); add(slot(days, s.day).real, s); add(slot(byKind, s.kind).real, s); }
    // 旅行の途中でも比べられるよう、支出を記録した日の見積だけを足す。
    const recorded = pair();
    for (const v of days.values()) if (v.real.n) { recorded.local += v.plan.local; recorded.jpy += v.plan.jpy; recorded.n += v.plan.n; }
    return {plan, real, days, byKind, missing, recorded};
  }
  function cards(t, c) {
    const base = c.real.n ? c.real : c.plan, left = t.budget != null ? yen(t, base) : null;
    const remain = t.budget == null ? "予算は基本情報で決められます" : left == null ? "レートを選ぶと予算と比べられます"
      : (c.real.n ? "実費で" : "見積で") + (t.budget >= left ? "残り " : "超過 ") + M.money(Math.round(Math.abs(t.budget - left)));
    const per = p => { const y = yen(t, p); return y == null ? "" : "1人あたり " + (t.currency !== "JPY" && p.local ? "約 " : "") + M.money(Math.round(y / t.travelers)); };
    const gap = diff(t, c.recorded, c.real);
    return '<div class="tr-budget-cards"><section class="tr-finance-main"><small>見積 ・ 予定に入れた費用（全員分）</small><strong>'+esc(show(t, c.plan))+'</strong>'+
      '<span>'+esc(per(c.plan))+'</span>'+(c.missing ? '<button type="button" class="tr-cost-missing" data-tr="cost-missing" aria-pressed="'+missingOnly+'">未入力 '+c.missing+' 件'+(missingOnly ? 'だけ表示中' : 'を見る')+'</button>' : '<span>すべての予定に金額あり</span>')+'</section>'+
      '<section class="tr-actual-card"><small>実費 ・ 記録した支出</small><strong>'+(c.real.n ? esc(show(t, c.real)) : '記録なし')+'</strong>'+
      '<span>'+(c.real.n ? c.real.n+'件'+(gap ? ' ・ 記録した日の見積と比べて '+esc(gap) : '') : '旅行中に「支出を記録」から残せます')+'</span></section>'+
      '<section><small>旅行全体の予算</small><strong>'+(t.budget == null ? '未設定' : esc(M.money(t.budget)))+'</strong><span>'+esc(remain)+'</span></section></div>';
  }
  function dayTable(t, c) {
    const rows = [...(c.days.has(0) ? [0] : []), ...M.dayList(t)].map(n => {
      const v = c.days.get(n) || {plan: pair(), real: pair()};
      return '<tr><th>'+(n ? n+'日目 <small>'+esc(M.dayName(t, n))+'</small>' : '出発前・日付なし')+'</th><td>'+(v.plan.n ? esc(show(t, v.plan)) : '—')+'</td><td>'+(v.real.n ? esc(show(t, v.real)) : '—')+'</td><td class="tr-gap">'+esc(diff(t, v.plan, v.real))+'</td></tr>';
    }).join("");
    return '<section class="tr-panel tr-day-costs"><h3>'+M.icon("calendar")+'日ごとの見積と実費</h3><table><thead><tr><th>日</th><th>見積</th><th>実費</th><th title="実費のある日だけを比べます">差</th></tr></thead><tbody>'+rows+
      '</tbody><tfoot><tr><th>合計</th><td>'+esc(show(t, c.plan))+'</td><td>'+(c.real.n ? esc(show(t, c.real)) : '—')+'</td><td class="tr-gap">'+esc(diff(t, c.recorded, c.real))+'</td></tr></tfoot></table></section>';
  }
  function kindBars(t, c) {
    const value = p => p.n ? yen(t, p) : 0;
    const entries = Object.entries(kinds).filter(([k]) => c.byKind.has(k));
    if (!entries.length) return '<section class="tr-panel"><h3>'+M.icon("wallet")+'種類ごと</h3><p class="tr-muted">費用を入れると種類ごとに比べられます。</p></section>';
    const values = entries.flatMap(([k]) => [value(c.byKind.get(k).plan), value(c.byKind.get(k).real)]);
    if (values.some(v => v == null)) return '<section class="tr-panel"><h3>'+M.icon("wallet")+'種類ごと</h3><p class="tr-muted">換算レートを選ぶと、円と現地通貨の支払いを合わせて比べられます。</p></section>';
    const top = Math.max(1, ...values);
    return '<section class="tr-panel tr-kind-costs"><h3>'+M.icon("wallet")+'種類ごとの見積と実費</h3><p class="tr-kind-key"><i class="plan"></i>見積<i class="real"></i>実費</p>'+
      entries.map(([k, label]) => { const v = c.byKind.get(k), a = value(v.plan), b = value(v.real);
        return '<div class="tr-kind-row"><span>'+M.icon(k)+esc(label)+'</span><div><i class="plan" style="width:'+(100*a/top).toFixed(1)+'%"></i><i class="real" data-kind="'+k+'" style="width:'+(100*b/top).toFixed(1)+'%"></i></div><small>'+esc(M.money(Math.round(a)))+'<br><b>'+esc(M.money(Math.round(b)))+'</b></small></div>'; }).join("")+'</section>';
  }
  function spendList(t, editable) {
    const rows = (t.spend || []).map((s, n) => ({s, n})).sort((a, b) => b.s.day - a.s.day || b.n - a.n);
    const name = id => t.items.find(i => i.id === id)?.name || "";
    return '<section class="tr-panel tr-spend"><div class="tr-mini-head"><h3>'+M.icon("list")+'記録した支出 <small>'+rows.length+'</small></h3>'+(editable ? '<button type="button" class="tr-btn tr-text" data-tr="spend-add">'+M.icon("plus")+'記録</button>' : '')+'</div>'+
      (rows.length ? '<ul>'+rows.map(({s}) => '<li><span class="tr-type-icon" data-kind="'+s.kind+'">'+M.icon(s.kind)+'</span><div><small>'+esc([s.day ? s.day+'日目' : '出発前', kinds[s.kind], name(s.item), s.paidBy ? s.paidBy+'が支払い'+(s.split?.length ? '（'+s.split.join('・')+'で割る）' : '') : ''].filter(Boolean).join(' · '))+'</small><strong>'+esc(s.title)+'</strong></div><b>'+esc(M.money(s.amount, s.priceCurrency || t.currency))+'</b>'+
        (editable ? '<button type="button" class="tr-icon-btn" data-tr="spend-edit" data-value="'+esc(s.id)+'" aria-label="'+esc(s.title)+'を編集">'+M.icon("edit")+'</button>' : '')+'</li>').join("")+'</ul>'
        : '<p class="tr-muted">旅行中に払ったお金を記録すると、見積と比べられます。</p>')+'</section>';
  }
  function ledger(t, editable) {
    const items = t.items.filter(i => i.day > 0 && (!missingOnly || i.amount == null)).sort((a, b) => a.day - b.day || (a.time || "99").localeCompare(b.time || "99"));
    return '<section class="tr-panel tr-ledger"><div class="tr-mini-head"><h3>見積の内訳</h3>'+(missingOnly ? '<button type="button" class="tr-btn tr-text" data-tr="cost-missing">すべて表示</button>' : '')+'</div>'+
      (items.length ? items.map(i => '<button type="button" data-tr="'+(editable ? "item" : "place")+'" data-value="'+esc(i.id)+'"'+(i.amount == null ? ' data-missing="true"' : '')+'><span><small>'+i.day+'日目</small> '+esc(i.name)+'</span><strong>'+(i.amount == null ? '未入力' : esc(M.money(i.amount, i.priceCurrency || t.currency)))+'</strong></button>').join("")
        : '<p class="tr-muted">旅程に入れた予定がここに並びます。</p>')+'</section>';
  }
  function fx(t, editable) {
    if (t.currency === "JPY") return "";
    if (fxTrip !== (t.id || t.cover)) { fxTrip = t.id || t.cover; fxOpen = null; }
    const open = fxOpen ?? !t.fx;
    const label = t.fx ? "為替 1 " + t.currency + " = " + t.fx.rate + " 円（" + t.fx.date + "）" : "為替 · 換算レートを選ぶ";
    return '<details class="tr-fx-fold"'+(open ? ' open' : '')+'><summary>'+M.icon("wallet")+esc(label)+'</summary>'+TravelRates.render(t)+
      (editable ? '<button type="button" class="tr-btn tr-text" data-tr="manual-rate">'+M.icon("edit")+'換算レートを手入力</button>' : '')+'</details>';
  }
  function render(t, editable) {
    const c = compute(t);
    return '<div class="tr-section-head"><h2 tabindex="-1">旅の費用</h2><div class="tr-actions">'+
      (editable ? '<button type="button" class="tr-btn tr-text" data-tr="settings">'+M.icon("edit")+'予算を編集</button><button type="button" class="tr-btn tr-primary" data-tr="spend-add">'+M.icon("plus")+'支出を記録</button>' : '')+'</div></div>'+
      cards(t, c)+'<div class="tr-cost-grid">'+dayTable(t, c)+kindBars(t, c)+spendList(t, editable)+TravelSplit.render(t, editable)+ledger(t, editable)+'</div>'+fx(t, editable);
  }
  function bind(root) {
    const fold = root.querySelector(".tr-fx-fold");
    if (fold) fold.ontoggle = () => { fxOpen = fold.open; };
  }
  return {kinds, render, bind, compute, yen,
    toggleMissing(){ missingOnly = !missingOnly; },
    reset(){ missingOnly = false; }};
})();
