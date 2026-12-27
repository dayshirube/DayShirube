// Where the numbers of a page come from: the card beside the slide (rows and the way back to the material: app/js/features/number-origin.js).
// The comparison itself runs on the server (skills/slide-deck/proof.py); nothing here changes the deck.
window.slideProof = (() => {
  "use strict";
  const { t: tr, esc } = DSUI;
  const FRESH = 60_000;   // compare again after this time: the material may have changed
  const P = { key: null, text: "", at: 0, data: null, busy: false };
  const of = id => P.data?.slides?.[id];
  const needs = entry => !!entry && (entry.refs.some(r => !numberOrigin.fine(r)) || entry.open.length > 0 || entry.values > 0);

  // Ask for the comparison when the deck changed or the last answer is old. `done` runs only when there is something new to show.
  async function load(key, rec, done) {
    if (!key || !rec) return;
    const text = JSON.stringify(rec.deck);
    if (P.key !== key) Object.assign(P, { key, text: "", at: 0, data: null });
    if (P.busy || (P.text === text && Date.now() - P.at < FRESH)) return;
    P.busy = true;
    let data = null;
    try { data = await api("/api/slide-deck/proof", { key }); }
    catch (err) { console.warn("Could not compare the numbers", err); }
    P.busy = false;
    if (P.key !== key) return done(true);   // another deck was opened meanwhile
    const changed = JSON.stringify(data) !== JSON.stringify(P.data);
    Object.assign(P, { text, at: Date.now(), data });
    if (changed) done(false);
  }

  // The card of one page, or "" when the deck has nothing to compare.
  function card(pages, page, number) {
    const data = P.data, mine = of(page.id);
    if (!data?.used) return "";
    const others = pages.filter(s => s.id !== page.id && needs(of(s.id)));
    if (!mine?.refs.length && !needs(mine) && !others.length) return "";
    const loose = [...(mine?.open || []), ...(mine?.values ? [tr("図・表の数字 {0}個", { 0: mine.values })] : [])];
    return `<div class="ds-h">${tr("数字の出どころ")}<small>${tr(needs(mine) || others.length ? "押すと元の資料が開きます" : "すべて確認済み")}</small></div>
      ${numberOrigin.rows(mine?.refs || [], n => `data-act="origin" data-n="${n}"`)}
      ${loose.length ? `<div class="num-loose"><span>${tr("出どころなし")}</span>${loose.map(x => `<span class="ds-tag warn">${esc(x)}</span>`).join("")}</div>` : ""}
      ${others.length ? `<div class="num-loose"><span>${tr("ほかの要確認")}</span>${others.map(s => `<button type="button" class="ds-btn sm ghost" data-act="open" data-id="${esc(s.id)}">${esc(number(s))}</button>`).join("")}</div>` : ""}
      ${data.bad + data.open ? `<button type="button" class="ds-btn sm" data-act="prove">${tr("AI に確かめてもらう")}</button>` : ""}`;
  }

  const open = (id, n) => numberOrigin.open(of(id)?.refs[n]);
  const counts = () => ({ bad: P.data?.bad || 0, open: P.data?.open || 0 });
  return { load, card, open, counts };
})();
