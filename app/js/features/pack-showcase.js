// 見つけるの見せ方: 切り替わるおすすめ枠・注目の大きいカード・テーマの棚・パックの色（packs.js の packDiscover から呼ぶ）
// 一覧（種類ごとのカード）はそのまま残し、ここで作る部分（.pk-curated）は検索や種類の絞り込みの間は隠す。

const PACK_THEMES = [
  { title: "会議を次の仕事につなぐ", lead: "書いた一言が、タスクと次の一手になる", ids: ["memo", "people", "board", "ai-sessions"] },
  { title: "続ける習慣をつくる", lead: "毎日少しずつ。記録が励みになる", ids: ["english", "reading-log", "learning", "body-make"] },
  { title: "出かける・暮らす", lead: "旅の計画から割り勘、服の管理まで", ids: ["travel-planner", "travel-split", "wardrobe"] },
];
const PACK_SLIDE_MS = 6500;

// おすすめ枠（最大4件）と注目（2件）。写真のあるものを、まだ入れていない順に
function packShowPicks(shown, featured) {
  const withShot = shown.filter(p => !p.error && p !== featured && packShotsFor(p).length);
  const order = [...withShot.filter(p => !p.enabled), ...withShot.filter(p => p.enabled)];
  const slides = [featured, ...order].filter(Boolean).slice(0, 4);
  const tiles = order.filter(p => !slides.includes(p)).slice(0, 2);
  return { slides, tiles };
}

const packCurAttrs = p => `data-pk-doc="${esc(p.id)}" data-pk-kind="pack" data-pk-category="${esc(p.category || "")}"`;

function packSlideHtml(p, i, n) {
  const parts = packFeatureItems(p);
  const art = packHeroShotHtml(p) || (parts.length
    ? `<div class="pk-art is-set" aria-hidden="true">${parts.slice(0, 4).map(f => packIcon(f.id, f.icon)).join("")}</div>`
    : `<div class="pk-art" aria-hidden="true">${packIcon(p.id, p.icon)}</div>`);
  const label = i === 0 ? tr(p.enabled ? "ピックアップ" : "おすすめ") : packCategoryName(p.category || "");
  return `<article class="pk-slide${i ? "" : " is-on"}" ${packCurAttrs(p)} aria-roledescription="${esc(tr("スライド"))}" aria-label="${i + 1} / ${n}"${i ? " inert" : ""}>
    <div class="pk-feature-copy">
      <div class="pk-feature-label">${packIcon(p.id, p.icon)}<span>${esc(label)}${parts.length ? ` · ${esc(tr("{0}つの機能のセット", { 0: parts.length }))}` : ""}</span></div>
      <h2><button type="button" class="pk-title" data-pk-doc-open>${esc(packDisplayName(p))}</button></h2>
      <p class="pk-description">${esc(packDisplayDescription(p) || "")}</p>
      <div class="pk-feature-actions">
        <div class="pk-card-foot">${officialPackAction(p)}</div>
        ${packDeveloper(p)}
      </div>
    </div>
    ${art}
  </article>`;
}

function packCarouselHtml(slides) {
  if (!slides.length) return "";
  const n = slides.length;
  const dots = n > 1 ? `<div class="pk-dots" role="group" aria-label="${esc(tr("おすすめを切り替える"))}">${slides.map((p, i) =>
    `<button type="button" data-pk-slide="${i}" aria-label="${esc(packDisplayName(p))}" aria-pressed="${i === 0}"><span></span></button>`).join("")}</div>` : "";
  return `<section class="pk-feature pk-curated pk-carousel${n > 1 ? " is-multi" : ""}" aria-roledescription="${esc(tr("カルーセル"))}" aria-label="${esc(tr("おすすめ"))}" data-pk-carousel>
    <div class="pk-slides">${slides.map((p, i) => packSlideHtml(p, i, n)).join("")}</div>
    ${dots}
  </section>`;
}

// 注目: 色の面に大きい写真を置いた2枚
function packTilesHtml(tiles) {
  if (!tiles.length) return "";
  return `<section class="pk-section pk-curated"><header class="pk-section-head"><div class="pk-section-title"><h2>${tr("注目のパック")}</h2></div></header>
    <div class="pk-tiles">${tiles.map(p => `<article class="pk-tile" ${packCurAttrs(p)}>
      ${packShotHtml(p, { limit: 1 })}
      <div class="pk-tile-copy">
        <p class="pk-tile-label">${packIcon(p.id, p.icon)}<span>${esc(packCategoryName(p.category || ""))}</span></p>
        <h3><button type="button" class="pk-title" data-pk-doc-open>${esc(packDisplayName(p))}</button></h3>
        <p class="pk-description">${esc(packDisplayDescription(p) || "")}</p>
        <div class="pk-card-foot">${officialPackAction(p)}</div>
      </div>
    </article>`).join("")}</div>
  </section>`;
}

// テーマの棚: 横にめくる小さいカード（押すと説明。追加は説明か一覧から）
function packShelfHtml(theme, shown) {
  const items = theme.ids.map(id => shown.find(p => p.id === id && !p.error)).filter(Boolean);
  if (items.length < 2) return "";
  return `<section class="pk-section pk-curated pk-shelf-wrap">
    <header class="pk-section-head"><div class="pk-section-title"><h2>${esc(tr(theme.title))}</h2><span class="pk-shelf-lead">${esc(tr(theme.lead))}</span></div>
      ${packShelfNav()}</header>
    <div class="pk-shelf">${items.map(p => `<article class="pk-mini" ${packCurAttrs(p)}>
      ${packShotHtml(p)}
      <div class="pk-mini-text">${packIcon(p.id, p.icon)}<div><h3><button type="button" class="pk-title" data-pk-doc-open>${esc(packDisplayName(p))}</button></h3>
        <p class="pk-description">${esc(packDisplayDescription(p) || "")}</p></div>
        ${p.enabled ? `<span class="pk-mini-on">${tr("利用中")}</span>` : ""}</div>
    </article>`).join("")}</div>
  </section>`;
}

// 棚の前へ・次へ（テーマの棚と、絞り込んでいないときの種類ごとの棚）
const packShelfNav = () => `<div class="pk-shelf-nav"><button type="button" class="icon-btn" data-pk-shelf="-1" aria-label="${esc(tr("前へ"))}">${I.left}</button><button type="button" class="icon-btn" data-pk-shelf="1" aria-label="${esc(tr("次へ"))}">${I.right}</button></div>`;

// ---------- 作る: AI と作る入口（色の面・例のボタン・右に公式パックの写真を重ねる） ----------
const PACK_IDEAS = ["家計簿", "筋トレの記録", "レシピ帳", "子どもの予定", "請求書の管理", "観た映画の記録"];

function packCreateStartHtml(official) {
  const shots = official.filter(p => p.kind !== "skin" && !p.error).flatMap(p => packShots(p, 1)).slice(0, 3);
  const art = shots.length ? `<div class="pk-shot is-mosaic pk-create-art" data-n="${shots.length}" aria-hidden="true">${shots.map(packShotImg).join("")}</div>` : "";
  return `<section class="pk-create-start">
    <div class="pk-create-copy">
      <p class="pk-create-label">${I.spark}<span>${tr("AI と一緒に作る")}</span></p>
      <h2>${tr("欲しい画面を、話して作る")}</h2>
      <p>${tr("作りたいものをチャットで伝えると、AI が目的を聞きながら画面・データ・手順を作ります。")}</p>
      <div class="pk-card-foot">
        <button type="button" class="pk-action pk-get primary" data-pk-create-chat>${I.chat}${tr("チャットで相談する")}</button>
        ${VIEWS.hello ? `<a class="pk-action pk-create-sample" href="#/hello">${tr("作り方の見本")}${I.right}</a>` : ""}
      </div>
      <div class="pk-ideas" role="group" aria-label="${esc(tr("作るものの例"))}">${PACK_IDEAS.map(x =>
        `<button type="button" data-pk-create-chat="${esc(tr(x))}">${esc(tr(x))}</button>`).join("")}</div>
      <p class="pk-create-hint">${I.spark}<span>${tr("今ある画面を変えたいときは、右下のきらめき →［…］→「この画面を自分用に変える」。")}</span></p>
    </div>
    ${art}
  </section>`;
}

// ---------- マイパック: 使っているものの数と、アイコンの重なり ----------
function packManageStartHtml(sets, apps, skins) {
  const on = list => list.filter(p => p.enabled).length;
  const used = [...sets, ...apps].filter(p => p.enabled);
  const stat = (n, label) => `<div class="pk-mine-stat"><b>${n}</b><span>${esc(tr(label))}</span></div>`;
  return `<section class="pk-mine-start">
    <div class="pk-mine-copy">
      <p class="pk-create-label">${I.spark}<span>${tr("マイパック")}</span></p>
      <h2>${tr("いま使っているもの")}</h2>
      <div class="pk-mine-stats">${stat(on(sets), "パック")}${stat(on(apps), "機能")}${stat(on(skins), "着せ替え")}</div>
      <div class="pk-card-foot"><a class="pk-action pk-get primary" href="#/packs">${I.plus}${tr("パックを見つける")}</a>${typeof packBundleImportButton === "function" ? packBundleImportButton() : ""}</div>
    </div>
    <div class="pk-mine-art" aria-hidden="true">${used.slice(0, 7).map((p, i) => `<span style="--i:${i}">${packIcon(p.id, p.icon)}</span>`).join("")}</div>
  </section>`;
}

// ---------- 色: カードにアイコンの色（--pk-icon-fill）を --pk-tone として渡す ----------
function packApplyTones(root = document) {
  for (const card of root.querySelectorAll(".pk-wrap [data-pk-doc]:not([data-pk-toned])")) {
    const icon = card.querySelector(".pk-icon");
    const tone = icon && getComputedStyle(icon).getPropertyValue("--pk-icon-fill").trim();
    if (tone) card.style.setProperty("--pk-tone", tone);
    card.dataset.pkToned = "";
  }
}

// ---------- おすすめ枠の切り替え ----------
const PACK_CAROUSEL = { timer: 0, paused: false };
const packReduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

function packSlideTo(box, i) {
  const slides = [...box.querySelectorAll(".pk-slide")];
  if (!slides.length) return;
  i = (i + slides.length) % slides.length;
  slides.forEach((s, k) => { s.classList.toggle("is-on", k === i); s.inert = k !== i; });
  box.querySelectorAll("[data-pk-slide]").forEach((b, k) => b.setAttribute("aria-pressed", String(k === i)));
  box.dataset.at = i;
  box.style.setProperty("--pk-tone", slides[i].style.getPropertyValue("--pk-tone"));
  packCarouselRestart(box);
}

function packCarouselRestart(box) {
  clearTimeout(PACK_CAROUSEL.timer);
  if (packReduced() || box.querySelectorAll(".pk-slide").length < 2) return;
  box.classList.remove("is-running"); void box.offsetWidth; box.classList.add("is-running");   // 点の進み具合を最初から
  PACK_CAROUSEL.timer = setTimeout(function tick() {
    if (!box.isConnected) return;
    if (PACK_CAROUSEL.paused || document.hidden || box.closest("[hidden]")) { PACK_CAROUSEL.timer = setTimeout(tick, 800); return; }
    packSlideTo(box, (+box.dataset.at || 0) + 1);
  }, PACK_SLIDE_MS);
}

function packCarouselInit(root = document) {
  const box = root.querySelector("[data-pk-carousel]:not([data-ready])");
  if (!box) return;
  box.dataset.ready = "";
  box.dataset.at = 0;
  const first = box.querySelector(".pk-slide");
  if (first) box.style.setProperty("--pk-tone", first.style.getPropertyValue("--pk-tone"));
  const pause = on => () => { PACK_CAROUSEL.paused = on; box.classList.toggle("is-paused", on); };
  box.addEventListener("pointerenter", pause(true));
  box.addEventListener("pointerleave", pause(false));
  box.addEventListener("focusin", pause(true));
  box.addEventListener("focusout", (e) => { if (!box.contains(e.relatedTarget)) pause(false)(); });
  box.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    if (!e.target.closest("[data-pk-slide]")) return;
    const to = (+box.dataset.at || 0) + (e.key === "ArrowRight" ? 1 : -1);
    packSlideTo(box, to);
    box.querySelector(`[data-pk-slide="${(+box.dataset.at)}"]`)?.focus();
  });
  packCarouselRestart(box);
}

document.addEventListener("click", (e) => {
  const dot = e.target.closest?.("[data-pk-slide]");
  if (dot) { packSlideTo(dot.closest("[data-pk-carousel]"), +dot.dataset.pkSlide); return; }
  const nav = e.target.closest?.("[data-pk-shelf]");
  if (nav) {
    const shelf = nav.closest(".pk-section").querySelector(".pk-shelf, .pk-rows");
    shelf.scrollBy({ left: +nav.dataset.pkShelf * shelf.clientWidth * .85, behavior: packReduced() ? "auto" : "smooth" });
  }
});

// 描き直しのたびに色と切り替えを付ける（画面は innerHTML で作り直すため）
new MutationObserver(() => {
  if (!document.querySelector(".pk-wrap")) return;
  packApplyTones(); packCarouselInit();
}).observe(document.documentElement, { childList: true, subtree: true });
