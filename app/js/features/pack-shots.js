// パックの画面写真（見つけるのおすすめ枠・パックのカード・機能のカードに出す）
// 写真は README.md の最初の画像（png・jpg・webp・gif・svg）。/pack-doc/<id>/ で入れる前にも読める（tools/packs.py の doc_file）。
// パック（セット）で自分の写真が無いときは、中の機能の写真を使う。写真が無いものはアイコンの帯にする。

const PACK_SHOT_RE = /!\[([^\]]*)\]\(\s*([^)\s]+\.(?:png|jpe?g|webp|gif|svg))(?:\s+"[^"]*")?\s*\)/gi;

function packShots(p, limit = 1) {
  if (!p?.id || !p.readme) return [];
  const out = [];
  for (const m of p.readme.matchAll(PACK_SHOT_RE)) {
    const rel = m[2];
    if (/^(https?:|data:|\/)/i.test(rel) || rel.includes("..")) continue;
    out.push({ alt: m[1], src: `/pack-doc/${encodeURIComponent(p.id)}/${rel.split("/").map(encodeURIComponent).join("/")}` });
    if (out.length >= limit) break;
  }
  return out;
}

// セットは自分の写真 → 中の機能の写真を1枚ずつ
function packShotsFor(p, limit = 1) {
  const own = packShots(p, limit);
  if (own.length || typeof packFeatureItems !== "function") return own;
  return packFeatureItems(p).flatMap(f => packShots(f, 1)).slice(0, limit);
}

const packShotImg = s => `<img src="${esc(s.src)}" alt="${esc(tr(s.alt || ""))}" loading="lazy" decoding="async" draggable="false">`;

// カードの上の写真。無ければアイコンの帯
function packShotHtml(p, { limit = 1 } = {}) {
  const shots = packShotsFor(p, limit);
  if (!shots.length) return `<div class="pk-shot is-empty" aria-hidden="true">${packIcon(p.id, p.icon)}</div>`;
  return `<div class="pk-shot${shots.length > 1 ? " is-mosaic" : ""}" data-n="${shots.length}">${shots.map(packShotImg).join("")}</div>`;
}

// おすすめ枠の右側。写真が無ければ null（呼ぶ側がアイコンの絵を出す）
function packHeroShotHtml(p) {
  const shots = packShotsFor(p, 2);
  if (!shots.length) return null;
  return `<div class="pk-art is-shot" aria-hidden="true">${shots.map((s, i) => `<figure class="pk-hero-shot${i ? " is-back" : ""}">${packShotImg(s)}</figure>`).reverse().join("")}</div>`;
}

// 読めなかった写真は外す（カードはアイコンの帯、おすすめ枠は残りの1枚）
document.addEventListener("error", (e) => {
  const im = e.target;
  if (!(im instanceof HTMLImageElement) || !im.closest(".pk-shot, .pk-art.is-shot")) return;
  const box = im.closest(".pk-shot");
  const fig = im.closest(".pk-hero-shot");
  if (fig) { fig.remove(); return; }
  im.remove();
  if (box && !box.querySelector("img")) {
    const card = box.closest("[data-pk-doc]");
    const p = (D.packs || []).find(x => x.id === card?.dataset.pkDoc);
    box.classList.add("is-empty"); box.classList.remove("is-mosaic");
    box.innerHTML = p ? packIcon(p.id, p.icon) : "";
  }
}, true);
