/* DayShirube — チャットの地図
 * AI が返事に ```map（JSON）を書くと、地図にしてピンと線を描く（chat-preview.js の「プレビュー ／ コード」の中）。
 * 地図の部品は Leaflet（app/vendor/leaflet.*。初めて使うときに読み込む）。背景の地図は OpenStreetMap のタイルを読む
 * （見ている範囲がそのサーバーに伝わる）。道に沿った経路は出さず、点と点を直線（移動の種類で線の形を変える）で結ぶ。
 * 書き方は tools/parts/16_chat.py の CHAT_MAP で AI に伝えている。
 *
 * {"title": "1日目 パリ",
 *  "points": [{"name": "ホテル", "lat": 48.87, "lng": 2.33, "day": 1, "time": "9:00", "note": "…"}, …],
 *  "lines":  [{"path": ["ホテル", "ルーヴル美術館"], "label": "徒歩15分", "mode": "walk"}, …]}
 * path は points の name か [緯度, 経度]。from / to でも書ける。mode: walk・train・bus・car・flight・ship。
 * day を付けると日ごとに色を分け、凡例を出す。線ごとに「経路」（Google マップの道順。電車・バスも）へのリンクを出す。 */
"use strict";

const CMAP = { lib: null };
const CMAP_COLORS = ["#2a78d6", "#d6452a", "#2a9d5c", "#9b51e0", "#e08a00", "#0097a7", "#c2185b", "#5d6d7e"];
const CMAP_DASH = { walk: "2 6", flight: "10 8", ship: "4 8", bus: "8 4", car: null, train: null };

function cmapLoad() {
  if (window.L) return Promise.resolve(window.L);
  if (CMAP.lib) return CMAP.lib;
  const css = document.createElement("link"); css.rel = "stylesheet"; css.href = "vendor/leaflet.css"; document.head.appendChild(css);
  CMAP.lib = new Promise((res, rej) => {
    const sc = document.createElement("script"); sc.src = "vendor/leaflet.js";
    sc.onload = () => {
      // 押したときに地図へ焦点を移すとき、チャットの欄をスクロールさせない（Leaflet が戻すのは窓のスクロールだけ。
      // 欄が動くと、離した位置がピンから外れて押せない）
      window.L.Map.Keyboard.prototype._onMouseDown = function () { if (!this._focused) this._map._container.focus({ preventScroll: true }); };
      res(window.L);
    };
    sc.onerror = () => { CMAP.lib = null; rej(new Error(tr("地図の部品を読み込めませんでした"))); };
    document.head.appendChild(sc);
  });
  return CMAP.lib;
}

const cmapNum = (v) => (typeof v === "number" ? v : parseFloat(v));
// The map comes from a model: only a hex colour or a colour name may reach the page's HTML
const cmapCssColor = (v) => (typeof v === "string" && /^(#[\da-f]{3,8}|[a-z]{3,20})$/i.test(v) ? v : undefined);
const cmapOkLatLng = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) <= 90 && Math.abs(b) <= 180;

// JSON を読み、点と線を確かめた形にする。読めなければ例外（メッセージは画面に出す）
function cmapParse(src) {
  let d;
  try { d = JSON.parse(src); } catch (e) { throw new Error(tr("JSON を読めません")); }
  if (Array.isArray(d)) d = { points: d };
  const points = [], byName = new Map();
  for (const p of Array.isArray(d?.points) ? d.points : []) {
    const lat = cmapNum(p?.lat ?? p?.latitude), lng = cmapNum(p?.lng ?? p?.lon ?? p?.longitude);
    if (!cmapOkLatLng(lat, lng)) continue;
    const pt = { name: String(p.name ?? ""), lat, lng, day: p.day ?? null, time: String(p.time ?? ""), note: String(p.note ?? "") };
    points.push(pt); if (pt.name && !byName.has(pt.name)) byName.set(pt.name, pt);
  }
  const at = (v) => {
    if (Array.isArray(v) && v.length >= 2) { const a = cmapNum(v[0]), b = cmapNum(v[1]); return cmapOkLatLng(a, b) ? [a, b] : null; }
    const p = byName.get(String(v ?? "")); return p ? [p.lat, p.lng] : null;
  };
  const lines = [];
  for (const l of Array.isArray(d?.lines) ? d.lines : []) {
    const raw = Array.isArray(l?.path) ? l.path : [l?.from, l?.to];
    const path = raw.map(at).filter(Boolean);
    if (path.length < 2) continue;
    const first = byName.get(String(raw[0] ?? ""));
    const names = raw.map((v) => (typeof v === "string" && byName.has(v) ? v : ""));
    lines.push({ path, from: names[0], to: names[names.length - 1], label: String(l.label ?? ""), mode: String(l.mode ?? "").toLowerCase(), day: l.day ?? first?.day ?? null, color: cmapCssColor(l.color) });
  }
  if (!points.length && !lines.length) throw new Error(tr("緯度・経度のある場所がありません"));
  return { title: String(d.title ?? ""), points, lines };
}

const cmapGmap = (p) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.lat + "," + p.lng)}`;
// 線の道順（Google マップ）。途中の点は経由地に。飛行機・船は手段を決めずに渡す
const CMAP_TRAVEL = { walk: "walking", car: "driving", bus: "transit", train: "transit" };
function cmapRoute(l) {
  const ll = (p) => encodeURIComponent(p[0] + "," + p[1]), mid = l.path.slice(1, -1), mode = CMAP_TRAVEL[l.mode];
  return `https://www.google.com/maps/dir/?api=1&origin=${ll(l.path[0])}&destination=${ll(l.path[l.path.length - 1])}`
    + (mid.length && mode !== "transit" ? `&waypoints=${mid.map(ll).join("%7C")}` : "") + (mode ? `&travelmode=${mode}` : "");
}
const cmapLineName = (l) => (l.from || l.to ? `${l.from || "…"} → ${l.to || "…"}` : tr("移動"));

// プレビューの中身（地図の箱と凡例・場所の一覧）。地図そのものは cmapDraw で描く
function cmapHtml(src) {
  let m;
  try { m = cmapParse(src); } catch (e) { return `<div class="cpv-err">${tr("{0}地図にできませんでした（{1}）。「コード」で中身を見られます", { 0: I.alert, 1: esc(e.message) })}</div>`; }
  const days = [...new Set([...m.points, ...m.lines].map((x) => x.day).filter((x) => x != null && x !== ""))];
  const color = (day) => (day == null || day === "" ? CMAP_COLORS[0] : CMAP_COLORS[days.indexOf(day) % CMAP_COLORS.length]);
  const legend = days.length > 1 ? `<div class="cmap-legend">${days.map((d) => `<span><i style="background:${color(d)}"></i>${esc(/^\d+$/.test(String(d)) ? tr("{0}日目", { 0: d }) : String(d))}</span>`).join("")}</div>` : "";
  const list = m.points.length ? `<ol class="cmap-list">${m.points.map((p, i) => `<li><span class="cmap-no" style="background:${color(p.day)}">${i + 1}</span><span class="cmap-name">${p.time ? `<span class="sub">${esc(p.time)}</span> ` : ""}${esc(p.name || tr("場所"))}${p.note ? `<span class="sub"> — ${esc(p.note)}</span>` : ""}</span><a href="${esc(cmapGmap(p))}" target="_blank" rel="noopener" class="cmap-gmap">${tr("Google マップ")}</a></li>`).join("")}</ol>` : "";
  const moves = m.lines.length ? `<ul class="cmap-list cmap-moves">${m.lines.map((l) => `<li><span class="cmap-line" style="background:${l.color || color(l.day)}"></span><span class="cmap-name">${esc(cmapLineName(l))}${l.label ? `<span class="sub"> — ${esc(l.label)}</span>` : ""}</span><a href="${esc(cmapRoute(l))}" target="_blank" rel="noopener" class="cmap-gmap">${tr("経路")}</a></li>`).join("")}</ul>` : "";
  return `<div class="cmap">${m.title ? `<div class="cmap-title">${esc(m.title)}</div>` : ""}<div class="cmap-box" data-cmap-src="${esc(src)}">${loadingNote(tr("地図を読み込んでいます…"))}</div>${legend}${list}${moves}</div>`;
}

async function cmapDraw(box) {
  if (box.dataset.cmapDone) return;
  box.dataset.cmapDone = "1";
  let L, m;
  try { m = cmapParse(box.dataset.cmapSrc); L = await cmapLoad(); }
  catch (e) { box.innerHTML = `<div class="cpv-err">${I.alert}${esc(e.message)}</div>`; return; }
  if (!box.isConnected) return;
  box.innerHTML = "";
  const days = [...new Set([...m.points, ...m.lines].map((x) => x.day).filter((x) => x != null && x !== ""))];
  const color = (day) => (day == null || day === "" ? CMAP_COLORS[0] : CMAP_COLORS[days.indexOf(day) % CMAP_COLORS.length]);
  const map = L.map(box, { scrollWheelZoom: false, worldCopyJump: true });
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19, crossOrigin: "anonymous",   // 画像にするとき（cmapSnapshot）に地図の絵を描き写せるように
    referrerPolicy: "strict-origin",   // タイルにはサイトのオリジンだけを渡す
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>',
  }).addTo(map);
  const all = [];
  for (const l of m.lines) {
    const line = L.polyline(l.path, { color: l.color || color(l.day), weight: 3, opacity: .85, dashArray: CMAP_DASH[l.mode] ?? null }).addTo(map);
    if (l.label) line.bindTooltip(esc(l.label), { sticky: true });
    line.bindPopup(`<b>${esc(cmapLineName(l))}</b>${l.label ? `<br>${esc(l.label)}` : ""}<br><a href="${esc(cmapRoute(l))}" target="_blank" rel="noopener">${tr("Google マップで経路を見る")}</a>`);
    all.push(...l.path);
  }
  m.points.forEach((p, i) => {
    const icon = L.divIcon({ className: "cmap-pin", html: `<span style="background:${color(p.day)}">${i + 1}</span>`, iconSize: [24, 24], iconAnchor: [12, 12], popupAnchor: [0, -12] });
    L.marker([p.lat, p.lng], { icon, title: p.name }).addTo(map)
      .bindPopup(`<b>${esc(p.name || tr("場所"))}</b>${p.time ? `<br>${esc(p.time)}` : ""}${p.note ? `<br>${esc(p.note)}` : ""}<br><a href="${esc(cmapGmap(p))}" target="_blank" rel="noopener">${tr("Google マップで開く")}</a>`);
    all.push([p.lat, p.lng]);
  });
  if (all.length === 1) map.setView(all[0], 14);
  else map.fitBounds(L.latLngBounds(all), { padding: [28, 28], maxZoom: 16 });
  box.cmap = map; box.cmapModel = m; box.cmapColor = color;
  if (typeof chatVisual !== "undefined") chatVisual.mapReady(box, map);
  // 窓ではなく欄の幅・高さだけが変わったとき（チャットの窓を並べる・「大きく」など）も、地図の大きさを測り直す
  if (window.ResizeObserver) { const ro = new ResizeObserver(() => { if (!box.isConnected) return ro.disconnect(); map.invalidateSize(); }); ro.observe(box); }
  // 押したらホイールでも拡大・縮小できる（読んでいる途中にスクロールで地図が動かないように、最初は止めておく）
  map.on("click focus", () => map.scrollWheelZoom.enable());
  map.on("mouseout", () => map.scrollWheelZoom.disable());
}

// 「大きく」: 地図の高さを切り替える
document.addEventListener("click", (e) => {
  const b = e.target instanceof Element && e.target.closest("[data-cmap-big]"); if (!b) return;
  const box = b.closest(".cpv")?.querySelector(".cmap-box"); if (!box) return;
  const big = box.classList.toggle("big");
  b.innerHTML = big ? I.shrink : I.expand; b.title = big ? tr("小さく") : tr("大きく"); b.setAttribute("aria-label", b.title);   // 測り直しは cmapDraw の ResizeObserver
});

// ================= 地図を画像にする（資料の HTML・PDF・Word・リッチコピー） =================
// 画面に出ている地図の絵（タイル）と、線・ピンを canvas に描き写す。タイルを写せない（CORS）ときは背景なしで描く
// png: クリップボードへ入れるとき（JPEG は貼り付けられない）
async function cmapSnapshot(box, scale = 2, png = false) {
  const map = box?.cmap, m = box?.cmapModel; if (!map || !m) return null;
  const r = box.getBoundingClientRect(), w = Math.round(r.width), h = Math.round(r.height); if (!w || !h) return null;
  const font = (px) => `600 ${px}px system-ui, sans-serif`;
  const draw = (tiles) => {
    const cv = document.createElement("canvas"); cv.width = w * scale; cv.height = h * scale;
    const cx = cv.getContext("2d"); cx.scale(scale, scale);
    cx.fillStyle = "#f2efe9"; cx.fillRect(0, 0, w, h);
    if (tiles) for (const t of box.querySelectorAll(".leaflet-tile-pane img.leaflet-tile-loaded")) {
      const q = t.getBoundingClientRect(); cx.drawImage(t, q.left - r.left, q.top - r.top, q.width, q.height);
    }
    const pt = (ll) => map.latLngToContainerPoint(ll);
    cx.textAlign = "center"; cx.textBaseline = "middle";
    for (const l of m.lines) {
      cx.beginPath(); l.path.forEach((ll, i) => { const p = pt(ll); i ? cx.lineTo(p.x, p.y) : cx.moveTo(p.x, p.y); });
      cx.strokeStyle = l.color || box.cmapColor(l.day); cx.lineWidth = 3; cx.globalAlpha = .85; cx.lineCap = "round";
      cx.setLineDash((CMAP_DASH[l.mode] || "").split(" ").filter(Boolean).map(Number)); cx.stroke(); cx.setLineDash([]); cx.globalAlpha = 1;
      if (l.label) {   // 線の名前は真ん中に、白い縁取りで
        const a = pt(l.path[0]), b = pt(l.path[l.path.length - 1]), x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
        cx.font = font(12); cx.lineWidth = 4; cx.lineJoin = "round"; cx.strokeStyle = "#fff"; cx.strokeText(l.label, x, y); cx.fillStyle = "#222"; cx.fillText(l.label, x, y);
      }
    }
    m.points.forEach((p, i) => {
      const c = pt([p.lat, p.lng]);
      cx.beginPath(); cx.arc(c.x, c.y, 11, 0, Math.PI * 2); cx.fillStyle = box.cmapColor(p.day); cx.fill();
      cx.lineWidth = 2; cx.strokeStyle = "#fff"; cx.stroke();
      cx.fillStyle = "#fff"; cx.font = font(12); cx.fillText(String(i + 1), c.x, c.y + .5);
    });
    if (tiles) {   // 地図の出どころの表示（OpenStreetMap の約束）
      const credit = "© OpenStreetMap contributors"; cx.font = "10px system-ui, sans-serif"; cx.textAlign = "right"; cx.textBaseline = "bottom";
      const tw = cx.measureText(credit).width; cx.fillStyle = "rgba(255,255,255,.8)"; cx.fillRect(w - tw - 8, h - 16, tw + 8, 16); cx.fillStyle = "#333"; cx.fillText(credit, w - 4, h - 3);
    }
    return cv;
  };
  // 背景の地図（写真のような細かい絵）は PNG だと数 MB になるので JPEG に。背景を写せなかったときは平らな絵なので PNG のまま
  let cv = draw(true), mime = png ? "image/png" : "image/jpeg", dataUrl;
  try { dataUrl = cv.toDataURL(mime, .85); } catch { cv = draw(false); mime = "image/png"; dataUrl = cv.toDataURL(mime); }   // タイルを写せなかった
  const blob = await new Promise((ok) => cv.toBlob(ok, mime, .85));
  return blob ? { blob, dataUrl, w, h, type: mime === "image/jpeg" ? "jpg" : "png" } : null;
}
// チャットの「画像コピー」: 題名・地図・凡例・場所の一覧・移動の一覧を1枚の PNG に（白い背景。一覧は canvas に文字で描く）
async function cmapClipPng(box, scale = 2) {
  const snap = await cmapSnapshot(box, scale, true); if (!snap) return null;
  const m = box.cmapModel, color = box.cmapColor, mapImg = await createImageBitmap(snap.blob);
  const ff = 'system-ui, -apple-system, "Hiragino Sans", "Yu Gothic UI", "Noto Sans JP", sans-serif';
  const pad = 16, W = snap.w + pad * 2, row = 24;
  const days = [...new Set([...m.points, ...m.lines].map((x) => x.day).filter((x) => x != null && x !== ""))];
  const dayName = (d) => (/^\d+$/.test(String(d)) ? tr("{0}日目", { 0: d }) : String(d));
  const H = pad + (m.title ? 28 : 0) + snap.h + (days.length > 1 ? 30 : 0) + 8 + (m.points.length + m.lines.length) * row + (m.points.length && m.lines.length ? 8 : 0) + pad;
  const cv = document.createElement("canvas"); cv.width = W * scale; cv.height = H * scale;
  const cx = cv.getContext("2d"); cx.scale(scale, scale);
  cx.fillStyle = "#fff"; cx.fillRect(0, 0, W, H); cx.textBaseline = "middle";
  // 1行に色の違う文を並べる。幅を超えたら「…」で切る
  const line = (x, y, parts) => {
    for (const [t, font, col] of parts) {
      if (!t) continue; cx.font = `${font} ${ff}`; cx.fillStyle = col;
      const max = W - pad - x; if (max <= 12) return;
      let s = t; if (cx.measureText(s).width > max) { while (s && cx.measureText(s + "…").width > max) s = s.slice(0, -1); s += "…"; }
      cx.fillText(s, x, y); x += cx.measureText(s).width;
    }
  };
  let y = pad;
  if (m.title) { line(pad, y + 11, [[m.title, "600 15px", "#111"]]); y += 28; }
  cx.save(); cx.beginPath(); cx.roundRect ? cx.roundRect(pad, y, snap.w, snap.h, 10) : cx.rect(pad, y, snap.w, snap.h); cx.clip();
  cx.drawImage(mapImg, pad, y, snap.w, snap.h); cx.restore(); y += snap.h + 8;
  if (days.length > 1) {
    let x = pad;
    for (const d of days) { cx.fillStyle = color(d); cx.beginPath(); cx.arc(x + 5, y + 11, 5, 0, Math.PI * 2); cx.fill();
      cx.font = `12px ${ff}`; cx.fillStyle = "#444"; cx.fillText(dayName(d), x + 14, y + 11); x += 14 + cx.measureText(dayName(d)).width + 16; }
    y += 30;
  }
  m.points.forEach((p, i) => {
    const c = y + row / 2;
    cx.beginPath(); cx.arc(pad + 9, c, 9, 0, Math.PI * 2); cx.fillStyle = color(p.day); cx.fill();
    cx.fillStyle = "#fff"; cx.font = `600 11px ${ff}`; cx.textAlign = "center"; cx.fillText(String(i + 1), pad + 9, c + .5); cx.textAlign = "left";
    line(pad + 26, c, [[p.time ? p.time + " " : "", "13px", "#777"], [p.name || tr("場所"), "13px", "#111"], [p.note ? " — " + p.note : "", "13px", "#777"]]);
    y += row;
  });
  if (m.points.length && m.lines.length) y += 8;
  for (const l of m.lines) {
    const c = y + row / 2;
    cx.strokeStyle = l.color || color(l.day); cx.lineWidth = 3; cx.lineCap = "round";
    cx.setLineDash((CMAP_DASH[l.mode] || "").split(" ").filter(Boolean).map(Number));
    cx.beginPath(); cx.moveTo(pad + 1, c); cx.lineTo(pad + 18, c); cx.stroke(); cx.setLineDash([]);
    line(pad + 26, c, [[cmapLineName(l), "13px", "#111"], [l.label ? " — " + l.label : "", "13px", "#777"]]);
    y += row;
  }
  const blob = await new Promise((ok) => cv.toBlob(ok, "image/png"));
  return blob ? { blob, w: W, h: H } : null;
}
// 写した本文（clone）の地図を画像に置き換える。live は画面に出ている元の本文。描けていない地図は外して、場所の一覧だけ残す
async function cmapImagesInto(clone, live) {
  const lives = [...live.querySelectorAll(".cmap-box")], boxes = [...clone.querySelectorAll(".cmap-box")];
  for (let i = 0; i < boxes.length; i++) {
    let png = null; try { png = await cmapSnapshot(lives[i]); } catch {}
    if (!png) { boxes[i].remove(); continue; }
    const im = document.createElement("img"); im.src = png.dataUrl; im.width = Math.min(png.w, 900); im.alt = tr("地図");
    im.style.cssText = "display:block;max-width:100%;height:auto;border-radius:8px";
    boxes[i].replaceWith(im);
  }
  // 渡す先には chat-map.css が無いので、一覧の見た目は直接付ける
  clone.querySelectorAll(".cmap-list").forEach((l) => { l.style.cssText = "list-style:none;padding:0"; });
  clone.querySelectorAll(".cmap-line").forEach((n) => { n.style.cssText += ";display:inline-block;width:18px;height:4px;border-radius:2px;margin-right:6px;vertical-align:middle"; });
  clone.querySelectorAll(".cmap-no").forEach((n) => { n.style.cssText += ";display:inline-block;min-width:18px;border-radius:9px;color:#fff;text-align:center;font-size:11px;margin-right:6px"; });
}
