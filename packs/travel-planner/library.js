/* 行き先を横にめくり、日程を終えた旅行は年ごとのアルバムとして並べる。 */
window.TravelLibrary = (() => {
  "use strict";
  const { esc } = DSUI, { iso, parse: pd, addDays } = DSUI.date;   // エスケープ・日付は部品（DSUI）から
  const M = TravelModel;
  let filter = "";
  let comparing = false;
  let railOffset = 0, railWidth = 0;
  let layoutObserver, cardObserver;
  let previews = new Map();

  function isPast(trip, today = new Date()) {
    if (trip.collection === "past") return true;
    if (trip.collection === "planned" || !trip.start) return false;
    return iso(addDays(pd(trip.start), trip.days - 1)) < iso(today);
  }
  function period(trip) {
    if (!trip.start) return tr("日程未定");
    const start = pd(trip.start), end = addDays(start, trip.days - 1);
    const format = (d, year) => (year ? d.getFullYear() + "." : "") + (d.getMonth() + 1) + "." + d.getDate();
    return format(start, true) + (trip.days === 1 ? "" : " — " + format(end, start.getFullYear() !== end.getFullYear()));
  }
  function image(photo, alt = "", eager = false) {
    return photo ? '<img class="tr-photo" loading="'+(eager ? "eager" : "lazy")+'" decoding="async" src="'+esc(photo.url || M.asset(photo))+'" alt="'+esc(alt)+'" draggable="false">' : "";
  }
  function comparison(city) {
    const intro = M.dayItems(city, 1).find(i => i.kind === "sight")?.name;
    const estimate = M.expenses(city);
    return `<div class="tr-city-facts"><p>${esc(city.description)}</p><dl>
      <div><dt>${tr("最初の観光地")}</dt><dd>${esc(intro || tr("未定"))}</dd></div>
      <div><dt>${tr("現地通貨")}</dt><dd>${esc(city.currency)}</dd></div>
      <div><dt>${tr("見本の旅費")}</dt><dd>${esc(estimate.originalAmounts())}<small>${tr("未入力 {0}件", {0: estimate.unknown})}</small></dd></div>
    </dl></div>`;
  }
  function cityCard(city, index) {
    const days = M.templateDays(city);
    const scheduled = city.items.filter(i => i.day > 0).length;
    return `<section class="tr-edition"><button type="button" class="tr-postcard" data-tr="preview" data-value="${esc(city.id)}" aria-label="${esc(tr("{0}の{1}日間の旅程を見る", {0: city.name, 1: days}))}">
      <span class="tr-city-image">${image(city, city.alt, index === 0)}<span class="tr-shade"></span>
        <span class="tr-city-title"><small>${M.icon("pin")}${esc(city.country)}${tr(" ／ ")}${esc(city.name)}</small><strong lang="en">${esc(city.english)}</strong></span>
      </span><span class="tr-city-caption"><span><strong>${esc(city.theme)}</strong><small>${M.text.days(days)}${tr(" ・ ")}${M.text.plans(scheduled)}</small></span><span class="tr-city-arrow">${M.icon("arrow")}</span></span>
      </button>${comparing ? comparison(city) : ""}</section>`;
  }
  function gallery(ideas = []) {
    const cities = window.TravelDestinations, count = cities.length + ideas.length;
    const controls = ["prev", "next"].map((direction, index) => `<button type="button" aria-label="${tr(index ? "次の旅先" : "前の旅先")}" data-tr-page="${direction}" aria-controls="tr-city-rail">${M.icon("back")}</button>`).join("");
    return `<section class="tr-discover"><header class="tr-section-head"><h2 tabindex="-1">${tr("旅先を探す")}</h2>
      <div class="tr-actions"><button type="button" class="tr-btn tr-text" data-tr="consult" data-value="ideas">${M.icon("spark")}${tr("AIに候補を探してもらう")}</button><button type="button" class="tr-btn tr-text" data-tr="compare" aria-expanded="${comparing}">${M.icon("compare")}${comparing ? tr("比較を閉じる") : tr("{0}件を比べる", {0: count})}</button>
      <span class="tr-rail-controls" hidden>${controls}</span></div></header>
      <div id="tr-city-rail" class="tr-gallery${comparing ? " tr-comparison" : ""}" role="region" aria-label="${tr("旅先の写真")}" tabindex="0">${ideas.map(i => TravelIdeas.card(i, comparing)).join("")}${cities.map(cityCard).join("")}</div></section>`;
  }
  function savedCard(trip, past, knownCovers) {
    const known = knownCovers.get(trip.id);
    const picture = trip.hasPhoto ? (known?.revision === trip.revision ? known : null) : M.dest(trip.cover);
    return `<button type="button" class="tr-library-card" data-tr="${past ? "past-trip" : "open"}" data-value="${esc(trip.id)}"
      data-cover="${!!trip.hasPhoto}" data-revision="${trip.revision}">
      <span class="tr-library-photo">${M.icon(past ? "camera" : "map")}${image(picture)}<span class="tr-photo-count" hidden></span></span>
      <span class="tr-library-caption"><small>${esc(period(trip))}</small><strong>${esc(trip.title)}</strong>
      <span>${M.icon("pin")}${esc(trip.destination || tr("行き先未定"))}<i>·</i>${M.text.days(trip.days)}</span></span>
    </button>`;
  }
  function shelf(trips, loaded, knownCovers) {
    const past = [], planned = [];
    for (const trip of trips) (isPast(trip) ? past : planned).push(trip);
    const current = filter || (planned.length === 0 && past.length ? "past" : "planned");
    const history = current === "past";
    let groups;
    if (history) {
      groups = new Map();
      past.sort((a,b) => b.start.localeCompare(a.start));
      for (const trip of past) {
        const year = trip.start ? tr("{0}年", {0: trip.start.slice(0,4)}) : tr("日付未定");
        if (!groups.has(year)) groups.set(year, []);
        groups.get(year).push(trip);
      }
    } else {
      groups = new Map([["", planned]]);
    }
    const cards = [...groups].map(([label, rows]) => rows.length ? `${label ? '<h3 class="tr-year">' + esc(label) + '</h3>' : ""}
      <div class="tr-library-grid">${rows.map(t => savedCard(t, history, knownCovers)).join("")}</div>` : "").join("");
    const tabs = [["planned",tr("旅の予定"),planned.length], ["past",tr("過去の旅"),past.length]].map(([key,name,count]) =>
      DSUI.chip({label: name, count, data: {tr: "collection", value: key}}, key === current)).join("");   // 札（部品 DSUI.chip）
    // 空のとき（部品 DSUI.empty）。読み込み中はカードの形（DSUI.loading）
    const empty = !loaded ? DSUI.loading("cards", tr("旅を読み込み中…")) : DSUI.empty({
      icon: M.icon(history ? "camera" : "book"),
      title: history ? tr("まだ過去の旅はありません") : trips.length ? tr("予定している旅はありません") : tr("まだ保存した旅はありません"),
      body: history ? tr("最終日を過ぎた旅行が並びます。日付未定の旅も、基本情報で「過去の旅」に移せます。") : tr("旅先の見本か、白紙から始められます。"),
      button: history ? null : {label: tr("白紙からつくる"), icon: M.icon("plus"), primary: false, data: {tr: "new"}}});
    return `<section class="tr-library"><header class="tr-section-head"><h2 tabindex="-1">${tr("保存した旅")}</h2>
      <div class="tr-actions"><div class="ds-chips tr-library-filter" role="group" aria-label="${tr("旅行の一覧")}">${tabs}</div>
      <button type="button" class="tr-icon-btn" data-tr="reload" aria-label="${tr("旅の一覧を更新")}" title="${M.word("更新")}">${M.icon("refresh")}</button></div></header>${cards || empty}</section>`;
  }
  function bindRail(root) {
    layoutObserver?.disconnect();
    const rail = root.querySelector(".tr-gallery");
    if (!rail) return;
    const controls = root.querySelector(".tr-rail-controls");
    const prev = controls.querySelector("[data-tr-page=prev]"), next = controls.querySelector("[data-tr-page=next]");
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (rail.clientWidth === railWidth) rail.scrollLeft = railOffset;
    function update() {
      if (!rail.isConnected) return;
      const max = rail.scrollWidth - rail.clientWidth;
      railWidth = rail.clientWidth;
      railOffset = rail.scrollLeft;
      controls.hidden = max <= 2;
      prev.disabled = rail.scrollLeft <= 2;
      next.disabled = rail.scrollLeft >= max - 2;
    }
    function step(forward) {
      const left = rail.getBoundingClientRect().left;
      const stops = [...rail.children].map(item => item.getBoundingClientRect().left - left);
      const delta = forward ? stops.find(x => x > 2) : stops.reverse().find(x => x < -2);
      if (delta === undefined) return;
      rail.scrollBy({left:delta,behavior:reduced.matches ? "instant" : "smooth"});
      if (reduced.matches) update();
    }
    prev.onclick = () => step(false);
    next.onclick = () => step(true);
    rail.onkeydown = event => {
      if (!["ArrowLeft","ArrowRight"].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation();
      const forward = event.key === "ArrowRight", active = event.target.closest(".tr-edition");
      if (!active) return step(forward);
      const adjacent = forward ? active.nextElementSibling : active.previousElementSibling;
      adjacent?.querySelector("button")?.focus();
    };
    rail.addEventListener("scroll", update, {passive:true});
    layoutObserver = new ResizeObserver(update);
    layoutObserver.observe(rail);
    update();
  }
  async function preview(card, knownCovers) {
    const id = card.dataset.value;
    const query = new URLSearchParams({trip:id});
    let count = null, url = "";
    if (card.dataset.tr === "past-trip") {
      const album = await api("/api/travel-album?" + query + "&summary=1");
      count = album.count;
      if (album.firstId) {
        query.set("id",album.firstId);
        url = (await api("/api/travel-album-thumb?" + query)).image;
      }
    }
    if (!url && card.dataset.cover === "true") {
      const known = knownCovers.get(id);
      url = (known?.revision === Number(card.dataset.revision) && known.url) || (await api("/api/travel-cover?" + new URLSearchParams({trip:id}))).photo?.image || "";
    }
    return {count,url};
  }
  function bindCards(root, knownCovers) {
    cardObserver?.disconnect();
    const cards = root.querySelectorAll('[data-tr="past-trip"], [data-tr="open"][data-cover="true"]');
    if (!cards.length) return;
    cardObserver = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const card = entry.target;
        cardObserver.unobserve(card);
        const key = [card.dataset.tr,card.dataset.value,card.dataset.revision].join("/");
        const cache = previews;
        if (!cache.has(key)) cache.set(key,preview(card, knownCovers));
        cache.get(key).then(({count,url}) => {
          if (!card.isConnected) return;
          const holder = card.querySelector(".tr-library-photo");
          if (url) {
            const img = holder.querySelector("img") || document.createElement("img");
            img.className = "tr-photo"; img.alt = ""; img.src = url;
            if (!img.parentNode) holder.prepend(img);
          }
          if (count !== null) {
            const tag = holder.querySelector(".tr-photo-count");
            tag.textContent = tr("写真 {0}枚", {0: count, count}); tag.hidden = false;
          }
        }).catch(() => cache.delete(key));
      }
    }, {rootMargin:"160px"});
    cards.forEach(el => cardObserver.observe(el));
  }
  function bind(root, knownCovers) {
    bindRail(root);
    bindCards(root, knownCovers);
  }
  return {gallery,shelf,bind,isPast,
    compare(){comparing=!comparing;},
    select(key){if (key==="past" || key==="planned") filter=key;},
    invalidate(){previews=new Map();}
  };
})();
