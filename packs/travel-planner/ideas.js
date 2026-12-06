/* 旅先の候補：AI が調べた行き先を写真カードで並べ、詳細から旅をつくる。 */
window.TravelIdeas = (() => {
  "use strict";
  const { esc } = DSUI;   // エスケープ・日付は部品（DSUI）から
  const M = TravelModel;
  let list = [], loaded = false, ticket = 0;
  const photos = new Map();
  const shown = () => list.filter(i => i.status !== "dropped");
  const yen = n => n == null ? "" : "1人 約" + M.money(n);
  async function load(onChange) {
    const mine = ++ticket;
    try { list = (await api("/api/travel-ideas")).ideas; }
    catch { list = []; }
    if (mine !== ticket) return;
    loaded = true;
    onChange();
    const missing = shown().filter(i => i.hasPhoto && photos.get(i.id)?.revision !== i.revision);
    await Promise.all(missing.map(async i => {
      try {
        const {photo} = await api("/api/travel-idea-photo?" + new URLSearchParams({id: i.id}));
        if (photo?.image) photos.set(i.id, {...photo, url: photo.image, revision: i.revision});
      } catch {}
    }));
    if (missing.length && mine === ticket) onChange();
  }
  const picture = i => photos.get(i.id);
  function facts(i) {
    return '<div class="tr-city-facts"><p>'+esc(i.description || i.why)+'</p><dl>'+
      '<div><dt>ベストシーズン</dt><dd>'+esc(i.season || "未確認")+'</dd></div>'+
      '<div><dt>目安の日数</dt><dd>'+(i.days ? i.days+'日間' : '未定')+'</dd></div>'+
      '<div><dt>旅費の目安</dt><dd>'+esc(yen(i.budget) || "未確認")+(i.budgetNote ? '<small>'+esc(i.budgetNote)+'</small>' : '')+'</dd></div></dl></div>';
  }
  function card(i, comparing) {
    const p = picture(i);
    return '<section class="tr-edition tr-idea"><button type="button" class="tr-postcard" data-tr="idea" data-value="'+esc(i.id)+'" aria-label="候補 '+esc(i.name)+'の詳細を見る">'+
      '<span class="tr-city-image'+(p ? '' : ' tr-idea-blank')+'">'+(p ? '<img class="tr-photo" src="'+esc(p.url)+'" alt="'+esc(p.alt || i.name)+'" draggable="false">' : '')+'<span class="tr-shade"></span>'+
      (p?.credit ? '<span class="tr-idea-credit">'+esc(p.credit)+'</span>' : '')+'<span class="tr-idea-badge">'+(i.trip ? M.icon("check")+'旅にした' : M.icon("spark")+'候補')+'</span>'+
      '<span class="tr-city-title"><small>'+M.icon("pin")+esc([i.country, i.name].filter(Boolean).join(" ／ "))+'</small><strong lang="en">'+esc(i.english || i.name)+'</strong></span></span>'+
      '<span class="tr-city-caption"><span><strong>'+esc(i.theme || i.name)+'</strong><small>'+esc([i.days ? i.days+'日間' : '', yen(i.budget), i.season].filter(Boolean).join(" ・ "))+'</small></span><span class="tr-city-arrow">'+M.icon("arrow")+'</span></span>'+
      '</button>'+(comparing ? facts(i) : '')+'</section>';
  }
  // 詳細：理由・見どころ・出典・写真の出典。操作は呼び出し元に任せる。
  function open(id, {editable, create, openTrip, remove, consult}) {
    const i = list.find(x => x.id === id);
    if (!i || document.querySelector(".tr-dialog[open]")) return;
    const p = picture(i);
    const dlg = document.createElement("dialog");
    dlg.className = "tr-dialog tr-idea-dialog";
    dlg.setAttribute("aria-labelledby", "tr-idea-title");
    const row = (label, value) => value ? '<div><dt>'+esc(label)+'</dt><dd>'+esc(value)+'</dd></div>' : '';
    dlg.innerHTML = (p ? '<figure class="tr-idea-hero"><img src="'+esc(p.url)+'" alt="'+esc(p.alt || i.name)+'"><figcaption>'+M.photoCredit({...p, custom: true})+'</figcaption></figure>' : '')+
      '<header><span class="tr-place-type">'+M.icon("pin")+esc([i.country, i.currency].filter(Boolean).join("　・　"))+'</span><button type="button" aria-label="閉じる" data-close>×</button></header>'+
      '<h2 id="tr-idea-title">'+esc(i.name)+(i.theme ? ' <small>'+esc(i.theme)+'</small>' : '')+'</h2>'+
      (i.why ? '<p class="tr-idea-why">'+esc(i.why)+'</p>' : '')+(i.description ? '<p class="tr-place-note">'+esc(i.description)+'</p>' : '')+
      '<dl class="tr-place-facts">'+row("ベストシーズン", i.season)+row("目安の日数", i.days ? i.days+"日間" : "")+row("旅費の目安", [yen(i.budget), i.budgetNote].filter(Boolean).join("　"))+row("調べた日", i.checked)+'</dl>'+
      (i.highlights.length ? '<h3>見どころ</h3><ul class="tr-idea-points">'+i.highlights.map(h => '<li>'+esc(h)+'</li>').join("")+'</ul>' : '')+
      (i.sources.length ? '<nav class="tr-place-links" aria-label="出典">'+i.sources.map(s => M.link(s.url, s.title || "出典")).join("")+'</nav>' : '')+
      '<footer>'+(editable ? '<button type="button" class="tr-del" data-act="remove">候補から外す</button>' : '')+
      '<button type="button" class="tr-btn" data-act="consult">'+M.icon("spark")+'AIと詳しく相談</button>'+
      (i.trip ? '<button type="button" class="tr-btn tr-primary" data-act="trip">'+M.icon("book")+'旅を開く</button>'
        : '<button type="button" class="tr-btn tr-primary" data-act="create">'+M.icon("plus")+'この候補で旅をつくる</button>')+'</footer><p class="tr-form-error" role="alert"></p>';
    document.body.append(dlg);
    const error = dlg.querySelector("[role=alert]");
    let busy = false;
    const run = async fn => {
      if (busy) return;
      busy = true; error.textContent = "";
      try { await fn(); if (dlg.open) dlg.close(); }
      catch (e) { error.textContent = e.message || String(e); }
      finally { busy = false; }
    };
    dlg.addEventListener("close", () => dlg.remove(), {once: true});
    dlg.onclick = async e => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.close !== undefined) dlg.close();
      else if (b.dataset.act === "create") run(() => create(i, p));
      else if (b.dataset.act === "trip") run(() => openTrip(i.trip));
      else if (b.dataset.act === "consult") { dlg.close(); consult(i); }
      else if (b.dataset.act === "remove") {
        if (busy || !(await DSUI.confirm("「"+i.name+"」を候補から外しますか？", {ok: "外す", danger: true}))) return;
        run(() => remove(i));
      }
    };
    dlg.showModal();
    return dlg;
  }
  // 候補から新しい旅の中身を作る。写真と出典はそのまま表紙に引き継ぐ。
  function trip(i, p) {
    const notes = [i.why, i.season ? "ベストシーズン：" + i.season : "", i.highlights.length ? "見どころ：" + i.highlights.join("、") : "",
      ...i.sources.map(s => (s.title || "出典") + " " + s.url)].filter(Boolean).join("\n");
    const out = {id: crypto.randomUUID(), title: i.name + "の旅", destination: i.name, start: "", days: i.days || 3, travelers: 1,
      budget: i.budget ?? null, currency: i.currency, cover: "generic", notes, items: [], guide: [], fx: null};
    if (p?.image) out.photo = {image: p.image, alt: p.alt || i.name, credit: p.credit || "", source: p.source || "", licenseUrl: p.licenseUrl || ""};
    return out;
  }
  async function link(i, tripId) {
    await api("/api/travel-idea-save", {idea: {...i, trip: tripId}, expected: i.revision});
  }
  async function drop(i) {
    await api("/api/travel-idea-delete", {id: i.id, expected: i.revision});
    list = list.filter(x => x.id !== i.id);
  }
  return {load, card, open, trip, link, drop, shown, get loaded() { return loaded; }};
})();
