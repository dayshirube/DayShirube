/* 割り勘：立て替えた支出と負担分から一人ずつの差を出し、受け渡しの回数が少ない精算を作る。 */
window.TravelSplit = (() => {
  "use strict";
  const M = TravelModel;
  // 既存旅行の精算履歴は、当時の小数の負担額と照合する。
  const settle = trip => SplitSettlement.settle(trip, {roundShares: false});
  const show = (n, cur) => cur === "JPY" ? M.money(Math.round(n)) : M.money(n, cur);
  function groupLink() {
    return '<a class="tr-btn tr-text" href="#/travel-split">'+M.icon("people")+esc(tr("割り勘グループ"))+'</a>';
  }
  function render(t, editable) {
    const s = settle(t);
    const head = '<div class="tr-mini-head"><h3>'+M.icon("people")+tr("精算（立て替え）")+'</h3><div class="tr-actions">'+groupLink()+(editable ? '<button type="button" class="tr-btn tr-text" data-tr="members">'+M.icon("edit")+tr("メンバー")+'</button>' : '')+'</div></div>';
    if (!s.ready) return '<section class="tr-panel tr-split">'+head+'<p class="tr-muted">'+tr("一緒に行く人を登録すると、支出に「払った人」を付けて立て替えを精算できます。")+'</p></section>';
    if (!s.cur) return '<section class="tr-panel tr-split">'+head+'<p class="tr-muted">'+tr("円払いと現地通貨払いが混ざっています。換算レートを選ぶと精算できます。")+'</p></section>';
    const sign = n => Math.abs(n) < SplitSettlement.step(s.cur) / 2 ? "±0" : tr(n > 0 ? "受け取る {0}" : "払う {0}", {0: show(Math.abs(n), s.cur)});
    const table = '<table><thead><tr><th>'+tr("メンバー")+'</th><th>'+tr("立て替え")+'</th><th>'+tr("負担")+'</th><th>'+tr("差")+'</th></tr></thead><tbody>'+
      s.rows.map(r => '<tr><th>'+esc(r.name)+'</th><td>'+esc(show(r.paid, s.cur))+'</td><td>'+esc(show(r.share, s.cur))+'</td><td class="'+(r.balance > 0 ? 'plus' : r.balance < 0 ? 'minus' : '')+'">'+esc(sign(r.balance))+'</td></tr>').join("")+'</tbody></table>';
    const moves = s.transfers.length ? '<ul class="tr-transfers">'+s.transfers.map((m, n) => '<li><span><strong>'+esc(m.from)+'</strong>'+M.icon("arrow")+'<strong>'+esc(m.to)+'</strong></span><b>'+esc(show(m.amount, s.cur))+'</b>'+
        (editable ? '<button type="button" class="tr-btn tr-text" data-tr="settle" data-value="'+n+'">'+M.icon("check")+tr("精算した")+'</button>' : '')+'</li>').join("")+'</ul>'
      : '<p class="tr-split-done">'+M.icon("check")+(s.paid ? tr("精算は済んでいます") : tr("支出に「払った人」を付けると精算を計算します"))+'</p>';
    const done = s.done.length ? '<details class="tr-settled"><summary>'+tr("精算済み {0}件", {0: s.done.length})+'</summary><ul>'+s.done.map(d => '<li>'+esc(d.from)+' → '+esc(d.to)+' '+esc(M.money(d.amount, d.priceCurrency || t.currency))+(d.date ? ' <small>'+esc(d.date)+'</small>' : '')+
        (editable ? '<button type="button" class="tr-btn tr-text" data-tr="settle-undo" data-value="'+esc(d.id)+'">'+tr("取り消す")+'</button>' : '')+'</li>').join("")+'</ul></details>' : '';
    return '<section class="tr-panel tr-split">'+head+table+moves+(s.unpaid ? '<p class="tr-muted">'+tr("払った人が未入力の支出 {0}件は精算に入りません。", {0: s.unpaid, count: s.unpaid})+'</p>' : '')+done+'</section>';
  }
  // 「精算した」：その受け渡しを、計算に使った通貨のまま記録する。
  function record(t, index) {
    const s = settle(t), m = s.transfers?.[index];
    if (!m) return null;
    return {id: crypto.randomUUID(), from: m.from, to: m.to, amount: m.amount, priceCurrency: s.cur === t.currency ? null : "JPY", date: iso(new Date())};
  }
  return {settle, render, record, groupLink};
})();
