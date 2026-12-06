/* 保存した組み合わせを服の写真で見比べ、同じ服を試着室に戻す。 */
window.WardrobeLookbook = (() => {
  "use strict";
  const { esc } = DSUI;
  function mount(host, ctx) {
    const itemsById = new Map(ctx.items.map(item => [item.id,item]));
    const looksById = new Map(ctx.looks.map(look => [look.id,look]));
    const order = !ctx.demo ? [...ctx.looks].reverse() : ctx.looks;
    function card(look) {
      const items = look.itemIds.map(id => itemsById.get(id)).filter(Boolean);
      const hero = items.find(i => i.category === "outer") || items.find(i => ["dress","top"].includes(i.category)) || items[0];
      const featured = hero ? [hero,...items.filter(i => i !== hero)].slice(0,4) : [];
      const wishlist = items.filter(i => i.status === "wishlist").length;
      return `<article class="wd-look" data-look-card="${esc(look.id)}">
        <button type="button" class="wd-look-open" data-open-look="${esc(look.id)}" aria-label="${esc(look.name)}を試着室で開く">
        <span class="wd-look-board" data-count-items="${featured.length}">${featured.map(item => {
          const url = ctx.image(item);
          return `<span class="wd-look-piece">${url ? `<img loading="lazy" src="${esc(url)}" alt="${esc(item.name)}">` : WardrobeCatalog.illustration(item)}</span>`;
        }).join("")}</span>
        <span class="wd-look-meta"><span>${items.length} 点${wishlist ? ` ・ 購入候補 ${wishlist} 点` : ""}</span>
        <span class="wd-look-colors" aria-hidden="true">${items.map(item => `<i style="--swatch:${WardrobeCatalog.safeColor(item.color)}"></i>`).join("")}</span></span>
        <strong>${esc(look.name)}</strong><span class="wd-look-open-text">試着室で開く ${ctx.icon("arrow",15)}</span></button>
        ${!ctx.demo && ctx.editable ? `<div class="wd-look-remove"><button type="button" data-remove-look="${esc(look.id)}" aria-label="${esc(look.name)}を削除">${ctx.icon("trash",15)}</button></div>` : ""}
        </article>`;
    }
    host.innerHTML = `<section class="wd-lookbook"><header class="wd-section-head"><div><h1>コーデ帳</h1>
      <p>${ctx.demo ? "見本のコーデ" : "保存したコーデ"} <b>${ctx.looks.length}</b> 組</p></div>
      <button type="button" class="wd-add" data-wd-tab="studio">${ctx.icon("plus",16)} コーデを組む</button></header>
      ${order.length ? `<div class="wd-look-grid">${order.map(card).join("")}</div>` :
      DSUI.empty({icon:ctx.icon("book",22), title:"気に入ったコーデをここに。", body:"試着室で服を組み合わせて、名前を付けて保存できます。",
        button:{label:"試着室を開く", primary:false, data:{wdTab:"studio"}}})}</section>`;
    async function click(event) {
      const button = event.target.closest("button");
      if (!button) return;
      const look = looksById.get(button.dataset.openLook || button.dataset.removeLook);
      if (button.hasAttribute("data-open-look") && look) { ctx.openLook(look); return; }
      if (button.hasAttribute("data-remove-look") && look) {
        if (!await DSUI.confirm(`「${look.name || "このコーデ"}」を削除しますか？`, {ok:"削除する", danger:true})) return;
        button.disabled = true;
        try {
          await ctx.save({action:"look.remove",id:look.id});
          ctx.changed("looks");
          ctx.notify("コーデを削除しました");
        } catch (e) { button.disabled = false; ctx.notify(e.message, "err"); }
      }
    }
    host.addEventListener("click",click);
    return () => host.removeEventListener("click",click);
  }
  return {mount};
})();
