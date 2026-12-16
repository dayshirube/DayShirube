/* クローゼットと購入候補の写真棚。見本と本人の棚は別々に絞り込む。 */
window.WardrobeCatalog = (() => {
  "use strict";

  const categories = {top:"トップス", bottom:"ボトムス", outer:"アウター", dress:"ワンピース", shoes:"シューズ", accessory:"小物"};
  const categoryOrder = ["top", "outer", "bottom", "dress", "shoes", "accessory"];
  const styles = {
    top:{short:"半袖", long:"長袖", sleeveless:"ノースリーブ"},
    bottom:{trousers:"パンツ", skirt:"スカート", shorts:"ショートパンツ"},
    outer:{jacket:"ジャケット", coat:"コート"},
    dress:{short:"ショート丈", long:"ロング丈", sleeveless:"ノースリーブ"},
    shoes:{}, accessory:{bag:"バッグ", hat:"帽子", scarf:"マフラー"}
  };
  const views = new Map();
  const html = DSUI.esc;
  const safeColor = value => /^#[a-f\d]{6}$/i.test(value || "") ? value : "#889484";
  const normalize = value => String(value ?? "").normalize("NFKC").toLocaleLowerCase("ja").trim();
  const glyphs = {
    hanger:'<path d="M9.7 7a2.4 2.4 0 1 1 3.9 1.9L12 10.2V12l8.5 5a1.5 1.5 0 0 1-.8 2.8H4.3a1.5 1.5 0 0 1-.8-2.8l8.5-5"/>',
    search:'<circle cx="10.5" cy="10.5" r="6.4"/><path d="m15.4 15.4 4.7 4.7"/>',
    sort:'<path d="M4 6h13M4 11h9M4 16h5M17 10v10m-3-3 3 3 3-3"/>',
    close:'<path d="m6 6 12 12M18 6 6 18"/>',
    photo:'<path d="m8 6 1.4-2h5.2L16 6h3.7A1.8 1.8 0 0 1 21.5 8v10a1.8 1.8 0 0 1-1.8 1.8H4.3A1.8 1.8 0 0 1 2.5 18V8A1.8 1.8 0 0 1 4.3 6z"/><circle cx="12" cy="13" r="4"/>',
    plus:'<path d="M12 5v14M5 12h14"/>', edit:'<path d="m5 15 10-10 4 4L9 19l-5 1zM13 7l4 4"/>',
    bag:'<path d="M5 8h14l1 13H4zM9 9V6a3 3 0 1 1 6 0v3"/>',
    arrow:'<path d="M4 12h15m-6-6 6 6-6 6"/>', check:'<path d="m4 12 5 5L20 6"/>',
    trash:'<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5m4-5v5"/>'
  };
  const icon = (name, size = 18) => `<svg aria-hidden="true" focusable="false" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${glyphs[name] || ""}</svg>`;

  // 写真を登録する前も、種類と色から棚の中で服を見分けられるようにする。
  const garments = {
    top:['M45 29 23 41 9 68l21 11 9-15-2 53h70l-2-53 9 15 21-11-14-27-23-12-9-3c-4 8-11 11-17 11s-13-3-17-11z','M53 28q19 28 39 0M13 65l19 10m80 0 19-10M38 111h68M40 60q5-8 5-16m59 16q-5-8-5-16'],
    outer:['M53 21 32 32l-8 9-10 68 17 4 11-43-1 52h63l-1-52 11 43 17-4-11-68-8-9-21-11-9-4H63z','m53 23 19 49 19-49M53 23l-8 15 11 3-5 6 18 24m21-48 9 15-11 3 5 6-18 24M72 72v49m-28-22 17-7m22 0 17 7M18 101l14 4m82 0 13-4'],
    bottom:['M46 18h53l4 49 5 57H79l-7-61-6 61H37l5-57z','M45 28h55m-29-8v24q8 0 8-14M52 29q0 11-10 16m50-16q1 11 10 16M51 52l-5 64m44-64 8 64m-59 2h27m12 0h29'],
    dress:['M52 17l8-2q12 13 24 0l8 2-1 16 8 12-12 19 25 56q-39 14-80 0l25-56-12-19 8-12z','M59 18q13 19 26 0M57 63q15 5 30 0m-27 6-15 49m37-49 15 49m-24-42v44M35 114q37 13 74 0'],
    shoes:['M27 51q8 3 14-4l7-8q8 0 14 12l15 18q14 9 38 12 12 2 15 11l-1 13H39q-23 0-24-8l1-19q3-13 11-27z','M18 87q17 8 38 9h73m-77-42 12-5m-7 12 12-5m-6 12 12-5m-51 8q5 7 16 8l12 2 9 9m19-18q-3 7-14 16'],
    accessory:['M34 48h77l7 68q-40 11-91 0z','M51 54V38q0-21 21-21t21 21v16M57 50V38q0-15 15-15t15 15v12m-50 61 5-60m65 60-5-60M32 110q42 7 83 0']
  };
  function drawingNode(item) {
    const drawing = Object.hasOwn(garments, item.category) ? garments[item.category] : garments.top;
    function svg(tag, attributes) {
      const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
      for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
      return node;
    }
    const label = Object.hasOwn(categories, item.category) ? categories[item.category] : "服";
    const root = svg("svg", {class:"wdc-drawing", viewBox:"0 0 144 144", role:"img", "aria-label":label + "のイメージ"});
    root.append(
      svg("ellipse", {cx:72, cy:127, rx:41, ry:3, fill:"#655e4d", opacity:".09"}),
      svg("path", {d:drawing[0], fill:safeColor(item.color), stroke:"#242421", "stroke-opacity":".28", "stroke-width":1.4, "stroke-linejoin":"round"}),
      svg("path", {d:drawing[1], fill:"none", stroke:"#242421", "stroke-opacity":".36", "stroke-linecap":"round", "stroke-linejoin":"round", "stroke-width":1.55})
    );
    return root;
  }
  function pictureNode(item) {
    const node = document.createElement("span");
    node.className = item.sampleImage ? "wdc-picture wdc-sample-picture" : "wdc-picture";
    node.dataset.wdcPhoto = item.id || "";
    node.append(drawingNode(item));
    return node;
  }
  const picture = item => pictureNode(item).outerHTML;
  const illustration = item => drawingNode(item).outerHTML;
  async function hydrate(node, item, ctx) {
    try {
      const source = await ctx.image(item);
      if (!source || !node.isConnected) return;
      const img = new Image();
      img.alt = item.name || "服の写真";
      img.decoding = "async";
      if (node.closest(".wdc-grid")) img.loading = "lazy";
      img.onerror = () => { img.remove(); node.title = "写真を読み込めませんでした"; };
      img.onload = () => node.querySelector(".wdc-drawing")?.remove();
      node.append(img);
      img.src = source;
    } catch {
      if (node.isConnected) node.title = "写真を読み込めませんでした";
    }
  }
  function normalizeWords(item) {
    return normalize([item.name, item.brand, item.store, item.note, categories[item.category], item.purchasedOn].join(" "));
  }
  function card(item) {
    return `<article class="wdc-card">
      <button class="wdc-item" type="button" data-wdc-item="${html(item.id)}" aria-label="${html(item.name)}の詳細">
        ${picture(item)}
        <span class="wdc-caption"><span class="wdc-class"><i style="--swatch:${safeColor(item.color)}"></i>${html(categories[item.category] || "服")}${item.brand ? `<span class="wdc-caption-slash">/</span><span class="wdc-brand">${html(item.brand)}</span>` : ""}</span>
          <strong>${html(item.name)}</strong></span>
      </button>
      <button type="button" class="wdc-try" aria-label="${html(item.name)}を試着" title="試着する" data-wdc-try="${html(item.id)}">${icon("hanger", 17)}</button>
    </article>`;
  }
  function mount(host, ctx) {
    const status = ctx.tab === "wishlist" ? "wishlist" : "owned";
    const items = ctx.items.filter(item => item.status === status);
    const key = [status, ctx.demo].join("-");
    const view = views.get(key) || {query:"", category:"all", sort:"recent", limit:32};
    const available = categoryOrder.filter(category => items.some(item => item.category === category));
    if (!available.includes(view.category)) view.category = "all";
    views.set(key, view);
    const itemMap = new Map(items.map(item => [item.id, item]));
    const tabTitle = status === "wishlist" ? "気になるアイテム" : "アイテム一覧";
    host.innerHTML = `<section class="wdc-catalog" aria-label="${tabTitle}">
      <div class="wdc-tools"><div class="wdc-title"><h2>${tabTitle}</h2><span data-wdc-count aria-live="polite"></span></div>
        ${items.length ? `<label class="wdc-search">${icon("search", 16)}<input type="search" value="${html(view.query)}" placeholder="服・ブランド・お店で検索" aria-label="服・ブランド・お店で検索"></label>` : ""}</div>
      ${items.length ? `<div class="wdc-toolbar"><div class="wdc-categories" role="group" aria-label="服の種類">
        ${["all", ...available].map(value => `<button type="button" data-wdc-filter="${value}" aria-pressed="${value === view.category}">${categories[value] || "すべて"}</button>`).join("")}</div>
        <label class="wdc-sort">${icon("sort", 15)}<select aria-label="並び順">
          ${[["recent","登録順"], ["purchase","購入日順"], ["name","名前順"]].map(([value,label]) => `<option value="${value}"${value === view.sort ? " selected" : ""}>${label}</option>`).join("")}</select></label></div>` : ""}
      <div data-wdc-results></div></section>`;
    const results = host.querySelector("[data-wdc-results]");
    const input = host.querySelector("input[type=search]");
    function paint() {
      const query = normalize(view.query).split(/\s+/).filter(Boolean);
      const matching = items.filter(item => (view.category === "all" || view.category === item.category) && query.every(word => normalizeWords(item).includes(word)));
      if (view.sort === "name") matching.sort((a,b) => a.name.localeCompare(b.name, "ja", {numeric:true}));
      else if (view.sort === "purchase") matching.sort((a,b) => (b.purchasedOn || "").localeCompare(a.purchasedOn || ""));
      else if (!ctx.demo) matching.sort((a,b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
      const count = host.querySelector("[data-wdc-count]");
      count.textContent = (matching.length === items.length ? "" : matching.length + " / ") + items.length + " 点";
      host.querySelectorAll("[data-wdc-filter]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.wdcFilter === view.category)));
      if (!matching.length) {
        const title = items.length ? "条件に合う服がありません" : status === "wishlist" ? "気になる服を見つけたら" : "最初の一着を登録しましょう";
        const hint = items.length ? "種類や検索する言葉を変えてみてください。" : status === "wishlist" ? "写真とお店を控えておくと、手持ちの服と合わせて試着できます。" : "写真、ブランド、買った日を一着ずつまとめられます。";
        results.innerHTML = DSUI.empty({icon:icon(items.length ? "search" : status === "wishlist" ? "bag" : "hanger", 22), title, body:hint,
          button:{label:items.length ? "絞り込みを解除" : "服を登録", primary:!items.length, data:{wdcAction:items.length ? "reset" : "add"}}});
        return;
      }
      results.innerHTML = `<div class="wdc-grid">${matching.slice(0, view.limit).map(card).join("")}</div>${matching.length > view.limit ? '<button type="button" class="wdc-button wdc-more" data-wdc-action="more">もっと見る</button>' : ""}`;
      results.querySelectorAll("[data-wdc-photo]").forEach(node => hydrate(node, itemMap.get(node.dataset.wdcPhoto), ctx));
    }
    const click = event => {
      const button = event.target.closest("button");
      if (!button) return;
      if (button.hasAttribute("data-wdc-filter")) {
        view.category = button.dataset.wdcFilter; view.limit = 32; paint();
      } else if (button.hasAttribute("data-wdc-item")) detail(ctx, itemMap.get(button.dataset.wdcItem));
      else if (button.hasAttribute("data-wdc-try")) ctx.tryOn(itemMap.get(button.dataset.wdcTry));
      else if (button.dataset.wdcAction === "reset") {
        view.query = ""; view.category = "all"; input.value = ""; paint(); input.focus();
      } else if (button.dataset.wdcAction === "add") add(ctx, status);
      else if (button.dataset.wdcAction === "more") {
        view.limit += 32; paint();
        results.querySelectorAll(".wdc-item")[view.limit - 32]?.focus({preventScroll:true});
      }
    };
    const search = () => { view.query = input.value; view.limit = 32; paint(); };
    const sort = event => { view.sort = event.target.value; view.limit = 32; paint(); };
    host.addEventListener("click", click);
    input?.addEventListener("input", search);
    const select = host.querySelector(".wdc-sort select");
    select?.addEventListener("change", sort);
    paint();
    return () => {
      host.removeEventListener("click", click);
      input?.removeEventListener("input", search);
      select?.removeEventListener("change", sort);
      window.WardrobeCatalogEditor.close(ctx);
    };
  }
  function reset(status) { views.delete([status, false].join("-")); }
  function add(ctx, status = "owned") {
    window.WardrobeCatalogEditor.open(ctx, "add", {status:status === "wishlist" ? status : "owned", name:"", category:"top", color:"#889484"});
  }
  function detail(ctx, item) { if (item) window.WardrobeCatalogEditor.open(ctx, "detail", item); }

  return {mount, add, detail, reset, html, icon, safeColor, categories, categoryOrder, styles, picture, pictureNode, hydrate, illustration};
})();
