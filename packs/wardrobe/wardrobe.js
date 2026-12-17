/* DayShirube の画面にクローゼット・試着室・コーデ帳をつなぐ。 */
(() => {
  "use strict";
  const { esc } = DSUI;   // エスケープ・知らせ・確かめる・空のときは部品（DSUI。docs/packs.md の「部品（pack-ui）」）
  const page = "wardrobe";
  const tabs = {closet:["hanger","クローゼット"], wishlist:["heart","気になる服"], studio:["cube","試着室"], looks:["book","コーデ帳"]};
  const paths = {
    hanger:'<path d="M9.6 6.5a2.4 2.4 0 1 1 3.9 1.9c-1 .7-1.5 1.1-1.5 2.3v1L3.7 17a1.45 1.45 0 0 0 .8 2.7h15a1.45 1.45 0 0 0 .8-2.7L12 11.7"/>',
    heart:'<path d="M20.5 5.8a5.4 5.4 0 0 0-8.5 1 5.4 5.4 0 0 0-8.5-1C-1 10.5 6 16 12 20c6-4 13-9.5 8.5-14.2Z"/>',
    cube:'<path d="m12 2.8 8.2 4.6v9.2L12 21.2l-8.2-4.6V7.4zM3.8 7.4l8.2 4.7 8.2-4.7M12 12v9"/>',
    book:'<path d="M3 5.4c3.5-1.3 6.4-.7 9 1.1 2.6-1.8 5.5-2.4 9-1.1v14c-3.4-1.3-6.3-.8-9 1-2.7-1.8-5.6-2.3-9-1zM12 6.5v14"/>',
    plus:'<path d="M12 5v14M5 12h14"/>', arrow:'<path d="M4 12h15m-6-6 6 6-6 6"/>',
    trash:'<path d="M3 7h18M9 7V4h6v3M6 7l1 13h10l1-13"/>'
  };
  const icon = (name,size=18) => `<svg class="wd-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || ""}</svg>`;
  const asset = file => "/pack-doc/wardrobe/" + file.split("/").map(encodeURIComponent).join("/");
  const sampleImages = new Map(WardrobeSamples.items.map(item => [item.id,asset(item.sampleImage)]));
  const image = item => item?.sampleImage ? (sampleImages.get(item.id) || "") : WardrobeData.src(item?.photo);
  const notify = (message, kind) => DSUI.toast(message, kind ? {kind} : undefined);
  let state = {revision:0, items:[], looks:[], photos:{}};
  let tab = "closet", mode = "", ready = false, error = "", serial = 0;
  let root, cleanup, mountedCtx, previousFocus;
  try {
    const saved = JSON.parse(sessionStorage.getItem("wardrobe-view") || "{}");
    if (Object.hasOwn(tabs,saved.tab)) tab = saved.tab;
    if (["mine","demo"].includes(saved.mode)) mode = saved.mode;
  } catch {}
  function remember() {
    try { sessionStorage.setItem("wardrobe-view", JSON.stringify({tab, mode})); } catch {}
  }
  function leaveSection() {
    cleanup?.();
    cleanup = null;
    if (mountedCtx?.tab === "studio") WardrobeFitting.destroy();
    mountedCtx = null;
  }
  function go(next) {
    if (!Object.hasOwn(tabs,next)) return;
    const inTabs = root?.querySelector("[data-wd-tabs]")?.contains(document.activeElement);
    tab = next; remember(); paint();
    if (inTabs) root.querySelector('[data-wd-tabs] [aria-selected=true]')?.focus({preventScroll:true});
  }
  function mine(next = tab) { mode = "mine"; go(next); }
  function tryOn(item) {
    WardrobeFitting.wear(item);
    go("studio");
  }
  function openLook(look) {
    WardrobeFitting.openLook(look);
    go("studio");
  }
  function context() {
    const demo = mode === "demo", snapshot = state;
    let revision = snapshot.revision;
    return {
      state:snapshot, tab, demo, editable:EDIT && ready, items:demo ? WardrobeSamples.items : state.items,
      looks:demo ? WardrobeSamples.looks : state.looks, asset, icon, image, notify, go, mine, tryOn, openLook,
      changed:mine,
      async save(command) {
        if (!EDIT || !ready) throw Error("右上のペンで編集をオンにしてください。");
        const next = await WardrobeData.save(revision, command);
        revision = next.revision;
        ++serial;
        state = next;
        return next;
      }
    };
  }
  function navigation(ctx) {
    return `<div class="wd-navigation"><nav data-wd-tabs aria-label="ワードローブの画面"></nav>
      <div class="wd-actions"><div class="wd-mode" role="group" aria-label="表示するコレクション">
        <button type="button" data-wd-mode="mine" aria-pressed="${!ctx.demo}">自分の服</button><button type="button" data-wd-mode="demo" aria-pressed="${ctx.demo}">見本</button>
      </div><button type="button" class="wd-add" data-wd-add>${icon("plus",16)}服を登録</button></div></div>`;
  }
  function cover(ctx) {
    const count = ctx.items.filter(i => i.status === "owned").length;
    return `<header class="wd-cover">
      <img src="${asset("assets/rail.webp")}" alt="" fetchpriority="high">
      <div class="wd-cover-body"><div class="wd-collection">${icon("hanger",19)}${ctx.demo ? "見本のクローゼット" : "私のクローゼット"}</div>
      <p>手持ちの服 <strong>${count}</strong> 点 <span aria-hidden="true">/</span> コーデ <strong>${ctx.looks.length}</strong> 組</p>
      <button type="button" class="wd-cover-link" data-wd-tab="studio">${icon("cube",16)}360° 試着室を開く ${icon("arrow",17)}</button></div>
      </header>`;
  }
  function paint() {
    if (!root?.isConnected) return;
    leaveSection();
    if (error || (!ready && SERVED)) {
      root.innerHTML = error ? `<div class="wd-state" role="alert"><h2>クローゼットを開けませんでした</h2><p>${esc(error)}</p><button class="btn" data-wd-retry>読み直す</button></div>`
        : '<div class="wd-state" role="status">クローゼットを開いています…</div>';
      return;
    }
    const ctx = context();
    root.innerHTML = navigation(ctx) + (tab === "closet" ? cover(ctx) : "") + '<div class="wd-content"></div>';
    const container = root.querySelector(".wd-content");
    DSUI.tabs(root.querySelector("[data-wd-tabs]"), { value: tab, onChange: go,   // 部品のタブ（アイコンつき）
      items: Object.entries(tabs).map(([value,[glyph,label]]) => ({ value, label, icon: icon(glyph, 16) })) });
    mountedCtx = ctx;
    if (tab === "studio") WardrobeFitting.mount(container,ctx);
    else if (tab === "looks") cleanup = WardrobeLookbook.mount(container,ctx);
    else cleanup = WardrobeCatalog.mount(container,ctx);
  }
  async function load(forcePaint = false) {
    const request = ++serial;
    try {
      const next = SERVED ? await WardrobeData.load() : state;
      if (request !== serial || route() !== page) return;
      const changed = !ready || error || state.revision !== next.revision;
      state = next; ready = true; error = "";
      if (!mode) mode = next.items.length || next.looks.length || Object.keys(next.photos).length ? "mine" : "demo";
      if (changed || forcePaint) paint();
    } catch (e) {
      if (request !== serial || route() !== page) return;
      error = e.message; paint();
    }
  }
  function click(event) {
    const button = event.target.closest("[data-wd-tab],[data-wd-mode],[data-wd-add],[data-wd-retry]");
    if (!button) return;
    if (button.hasAttribute("data-wd-retry")) { load(true); return; }
    if (button.hasAttribute("data-wd-add")) { WardrobeCatalog.add(mountedCtx,tab === "wishlist" ? "wishlist" : "owned"); return; }
    if (button.dataset.wdMode) {
      if (mode === button.dataset.wdMode) return;
      mode = button.dataset.wdMode; remember(); paint();
    } else go(button.dataset.wdTab);
  }
  // 本体の定期描画で、入力中の項目・回転角・スクロール位置を保つ。
  function placeholder() {
    const active = document.activeElement;
    previousFocus = root?.contains(active) ? active : null;
    return '<div class="wd-app" data-wd-root></div>';
  }
  packView({route:page,title:"ワードローブ",group:"record",icon:paths.hanger,render:placeholder});
  VIEW_AFTER[page] = ({el, quiet}) => {
    const node = el.querySelector("[data-wd-root]");
    if (quiet && root && root !== node) {
      node.replaceWith(root);
      previousFocus?.focus({preventScroll:true});
      previousFocus = null;
      return;
    }
    previousFocus = null;
    leaveSection();
    root = node;
    root.addEventListener("click", click);
    paint(); load();
  };
  addEventListener("hashchange", () => {
    if (route() !== page) { ++serial; leaveSection(); root = null; }
  });
})();
