// Slide deck screen (#/slide-deck): pick a deck, read the storyline, look at each slide, leave comments for the AI.
// Data: records group "decks", one record per deck ({ v, index, deck }). The AI writes the same files (skills/slide-deck/deck.py).
(() => {
  "use strict";
  const { t: tr, esc } = DSUI;
  const ID = "slide-deck", GROUP = "decks";
  // Same records API as framed packs, so decks made before this pack moved into the core stay readable.
  async function call(action, args) {
    const result = await api("/api/pack-store", { id: ID, action, ...args });
    return action === "list" ? result.records : result.value;
  }
  // Photos (media/) and thumbnails (thumbs/) are kept in the workspace and served by server.py.
  const fileUrl = (p) => `/api/pack-image/slide-deck?path=${encodeURIComponent(p)}`;
  const KIND = { title: "表紙", agenda: "目次", summary: "要旨", section: "章", bullets: "箇条書き", two: "2列", stats: "数字", chart: "グラフ", flow: "流れ", tree: "ロジックツリー", causal: "因果関係図", options: "戦略案の比較", sensitivity: "工数の感度分析", gates: "段階別の投資判断", table: "表", cards: "カード", matrix: "2×2", timeline: "ロードマップ", quote: "引用", image: "画像", closing: "まとめ", panels: "図の組み合わせ" };
  // Where the deck is shown (decides the font) and how much goes on a slide.
  const APP = { powerpoint: "PowerPoint", keynote: "Keynote", google: "Google スライド" };
  const appOptions = () => Object.entries(APP).map(([value, label]) => ({ value, label: tr(label) }));
  const densityOptions = () => [
    { value: "present", label: tr("発表用（1枚に1つの図・大きな文字）") },
    { value: "read", label: tr("読む資料用（1枚に図を2〜4つ・注つき）") },
  ];
  // The picture of the first screen: three slides, the front one with a chart (classes: .wa-* in app/ui-parts.css)
  const WELCOME_ART = `<svg viewBox="0 0 480 320" preserveAspectRatio="xMidYMid meet">
    <g class="wa-1"><g transform="translate(46 74) rotate(-8)"><rect class="wa-paper" width="214" height="126" rx="10"/><path class="wa-violet" d="M10 0h76v126H10a10 10 0 0 1-10-10V10A10 10 0 0 1 10 0z"/><rect class="wa-white" x="16" y="50" width="50" height="8" rx="4"/><rect class="wa-white" x="16" y="66" width="34" height="5" rx="2.5" opacity=".6"/><rect class="wa-line" x="104" y="28" width="88" height="7" rx="3.5"/><rect class="wa-line" x="104" y="46" width="70" height="7" rx="3.5"/><rect class="wa-line" x="104" y="64" width="80" height="7" rx="3.5"/></g></g>
    <g class="wa-2"><g transform="translate(238 32) rotate(7)"><rect class="wa-paper" width="204" height="120" rx="10"/><rect class="wa-soft" x="12" y="12" width="180" height="70" rx="6"/><circle class="wa-warm" cx="158" cy="33" r="10"/><path class="wa-main" opacity=".55" d="M12 82l46-42 32 28 24-18 78 32z"/><rect class="wa-ink" x="12" y="94" width="92" height="7" rx="3.5"/></g></g>
    <g class="wa-3"><g transform="translate(98 112)"><rect class="wa-paper" width="288" height="164" rx="12"/><rect class="wa-ink" x="22" y="22" width="138" height="11" rx="5.5"/><rect class="wa-line" x="22" y="42" width="92" height="7" rx="3.5"/>
      <rect class="wa-soft" x="24" y="110" width="20" height="30" rx="4"/><rect class="wa-soft" x="52" y="98" width="20" height="42" rx="4"/><rect class="wa-soft" x="80" y="104" width="20" height="36" rx="4"/><rect class="wa-soft" x="108" y="84" width="20" height="56" rx="4"/><rect class="wa-main" x="136" y="66" width="20" height="74" rx="4"/>
      <circle cx="222" cy="98" r="31" fill="none" stroke="var(--line)" stroke-width="13"/><circle cx="222" cy="98" r="31" fill="none" stroke="var(--accent)" stroke-width="13" stroke-dasharray="121 74" transform="rotate(-90 222 98)"/><circle cx="222" cy="98" r="31" fill="none" stroke="#eda100" stroke-width="13" stroke-dasharray="34 161" transform="rotate(136 222 98)"/></g></g></svg>`;
  const STATUS = { outline: "構成だけ", draft: "中身あり", built: "書き出し済み" };
  const DESIGN = {
    forest: { name: "フォレスト", note: "深緑と白、数字を大きく", bg: "#fbfcf9", ink: "#102f2b", sub: "#526862", accent: "#00745d", soft: "#dfefe7", mute: "#bdcec6", dark: "#103730", neg: "#ac4c32" },
    clean: { name: "クリーン", note: "白地に青", bg: "#ffffff", ink: "#1f2937", sub: "#6b7280", accent: "#1d4ed8", soft: "#eef3ff", mute: "#cbd2dc", dark: "#0f2747", neg: "#b91c1c" },
    night: { name: "ナイト", note: "紺地に水色", bg: "#0f172a", ink: "#f1f5f9", sub: "#94a3b8", accent: "#38bdf8", soft: "#1e293b", mute: "#475569", dark: "#020617", neg: "#f87171" },
    warm: { name: "ウォーム", note: "生成り地に橙", bg: "#faf7f2", ink: "#3b2f2a", sub: "#7c6f66", accent: "#c2410c", soft: "#f5e9dc", mute: "#d6cbbf", dark: "#3b2f2a", neg: "#b91c1c" },
  };
  const S = { list: {}, brands: {}, key: null, rec: null, past: null, open: null };
  // One element for the whole session: the core repaints #view at any time, and this keeps typed text and the open slide.
  const app = document.createElement("div");
  app.className = "sld-app";
  app.dataset.liveView = "";   // the core repaints around it (router.js, screen-chat.js)
  const $in = (selector) => app.querySelector(selector);

  const deck = () => S.rec?.deck;
  const slides = () => deck()?.slides || [];
  const openComments = (s) => (s.comments || []).filter((c) => !c.done).length;
  const allOpen = () => slides().reduce((n, s) => n + openComments(s), 0);
  const stale = () => { const d = deck(); return !!(d?.built && Date.parse(d.updated || 0) > Date.parse(d.built) + 1000); };
  const itemsOf = (v) => (Array.isArray(v) ? v : []).map((x) => (typeof x === "string" ? { text: x } : x || {}));
  const uid = (p) => p + Math.random().toString(36).slice(2, 8);
  const folio = (ss, i) => ss[i].appendixFor ? "A" + (i + 1 - ss.findIndex(s => s.appendixFor)) : i + 1;
  const samePart = (a, b) => !!a && !!b && !!a.appendixFor === !!b.appendixFor;
  const secondsOf = (text) => Math.round([...String(text || "")].length / 5);   // ~300 Japanese chars a minute
  const mmss = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;

  function indexOf(rec) {
    const d = rec.deck, ss = d.slides || [];
    const hasBody = ss.some((s) => Object.values(s.body || {}).some((v) => v != null && v !== "" && !(Array.isArray(v) && !v.length)));
    return { title: d.title || "", status: d.built ? "built" : hasBody ? "draft" : "outline", count: ss.length, due: d.due || "", design: d.design || "clean", updated: d.updated || "" };
  }

  // ---- storage -------------------------------------------------------------
  async function loadList() {
    S.list = (await call("list", { group: GROUP })) || {};
    S.brands = (await call("list", { group: "brands" }).catch(() => null)) || {};   // company looks (deck.py brand import)
  }
  // One select for the look: the 3 standard designs, then each company template ("brand:<key>").
  const lookOptions = () => [
    ...Object.entries(DESIGN).map(([value, x]) => ({ value, label: tr("{0}（{1}）", { 0: tr(x.name), 1: tr(x.note) }) })),
    ...Object.entries(S.brands).filter(([, b]) => b).map(([k, b]) => ({ value: `brand:${k}`, label: tr("会社: {0}", { 0: b.label || k }) })),
  ];
  const lookOf = (d) => (d.brand && S.brands[d.brand] ? `brand:${d.brand}` : d.design || "clean");
  const applyLook = (x, look) => {
    if (String(look).startsWith("brand:")) { x.brand = look.slice(6); x.design = "clean"; } else { delete x.brand; x.design = look || "clean"; }
  };
  // Colours for the drawn preview: a company look overrides the accent and the dark cover colour.
  const lookColors = (d) => {
    const c = { ...(DESIGN[d.design] || DESIGN.clean) };
    const b = d.brand && S.brands[d.brand];
    if (b) { if (b.accent) c.accent = "#" + b.accent; if (b.dark) c.dark = "#" + b.dark; c.name = tr("会社: {0}", { 0: b.label || d.brand }); }
    else c.name = tr(c.name);
    return c;
  };
  async function loadDeck(key) {
    const rec = key ? await call("get", { group: GROUP, key }) : null;
    if (key && !rec?.deck) throw new Error(tr("スライドを読み込めませんでした"));
    const past = rec && await slideHistory.load(key);
    request++;
    S.key = key;
    S.rec = rec;
    S.past = past;
    S.open = null;
    S.at = 0;
  }
  // Apply `fn` to the deck and save. If the AI saved first, re-read and apply the same change again.
  // One at a time: the editor stores by itself while pages are being moved in the list.
  let last = Promise.resolve();
  const mutate = (...args) => { const run = last.then(() => store(...args)); last = run.catch(() => {}); return run; };
  async function store(fn, { content = true } = {}) {
    for (let attempt = 0; attempt < 2; attempt++) {
      request++;   // a read that started before this save is stale
      const base = S.rec;
      const next = structuredClone(base);
      fn(next.deck);
      if (content) next.deck.updated = new Date().toISOString();
      next.v = 1;
      next.index = indexOf(next);
      try {
        await call("set", { group: GROUP, key: S.key, value: next, expected: base });
        S.rec = next;
        S.list[S.key] = next.index;
        render();
        prove();
        return true;
      } catch (e) {
        const latest = await call("get", { group: GROUP, key: S.key });
        if (JSON.stringify(latest) === JSON.stringify(base)) {
          DSUI.toast(e.message || tr("保存できませんでした"), { kind: "err" });
          return false;
        }
        S.rec = latest;
        if (attempt === 0) DSUI.toast(tr("AI の更新を読み直して、変更を入れ直しました"), { kind: "warn" });
      }
    }
    render();
    return false;
  }

  // Keep what a page was before it was changed here (the AI's own command does the same for its changes).
  // seen: the picture that showed that version, if any. Never holds up the change itself.
  async function remember(key, page, by, seen) {
    try {
      const past = await slideHistory.keep(key, page, by, seen);
      request++;
      if (S.key === key) S.past = past;
    } catch (err) {
      console.warn("Could not keep the earlier version", err);
      DSUI.toast(tr("編集前の内容を残せませんでした"), { kind: "warn" });
    }
  }
  // The revision of the stored pictures, when the page still looks like its picture.
  const seenOf = (s, d) => thumbOf(s, d) ? d.thumbs : "";
  const versionsOf = s => slideHistory.versions(S.past, s);
  async function bringBack(id, version) {
    const key = S.key;
    let replaced, seen;
    const ok = await mutate((d) => {
      const x = d.slides.find(y => y.id === id);
      if (!x) throw new Error(tr("このページは更新されました。開き直して確認してください。"));
      replaced = structuredClone(x);
      seen = seenOf(x, d);
      if (!slideHistory.apply(x, version.page)) return;   // only the script differs: the picture stays right
      markPreview(d, id);
      if (d.thumbs && version.picture === d.thumbs) d.previewEdits.ids = d.previewEdits.ids.filter(y => y !== id);
    });
    if (!ok) return;
    await remember(key, replaced, "restore", seen);
    render();
    DSUI.toast(tr("編集前の内容に戻しました"));
    $in(".sld-page.on .sld-tile")?.focus({ preventScroll: true });
  }

  // ---- slide preview (drawn in HTML until thumbnails exist) ------------------
  function thumbOf(s, d = deck()) {
    if (d.previewEdits?.revision === d.thumbs && d.previewEdits?.ids?.includes(s.id)) return "";
    const i = (d.thumb_ids || []).indexOf(s.id);
    return d.thumbs && i >= 0 ? fileUrl(`${d.thumbs}/slide-${i + 1}.png`) : "";
  }
  function diagramMock(s) {
    const b = s.body || {};
    const marks = window.slideDiagram(s.kind, s.kind === "tree" && !b.headers
      ? { ...b, headers: [tr("全体"), tr("主な要素"), tr("内訳")] } : b);
    if (!marks.length) return "";
    const svg = marks.map(m => {
      const { x, y, w, h } = m, color = 'var(--m-' + m.color + ')';
      if (m.type === "rect") return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${color}"/>`;
      if (m.type === "line") {
        const tip = m.arrow ? `<path fill="${color}" d="M${x+w} ${y}l-10 -5v10Z"/>` : "";
        return `<line x1="${x}" y1="${y}" x2="${x+w}" y2="${y+h}" stroke="${color}" stroke-width="2"/>${tip}`;
      }
      const anchor = { left: "start", center: "middle", right: "end" }[m.align];
      const tx = x + (m.align === "left" ? 0 : m.align === "right" ? w : w/2);
      const lines = String(m.value ?? "").split("\n");
      return lines.map((line, i) => {
        const width = [...line].reduce((a, c) => a + (c.charCodeAt(0) < 128 ? 0.56 : 1), 0);
        const size = Math.min(m.size, w / Math.max(1, width));
        const ty = y + h/2 + (i - (lines.length - 1)/2) * m.size * 1.18;
        return `<text x="${tx}" y="${ty}" font-size="${size}" fill="${color}" font-weight="${m.bold ? 700 : 400}" text-anchor="${anchor}" dominant-baseline="central">${esc(line)}</text>`;
      }).join("");
    }).join("");
    return `<svg viewBox="0 0 1200 400" role="img" aria-label="${esc(tr(KIND[s.kind]))}" style="stroke:none;width:100%;min-height:0;--m-onDark:white;--m-mute2:var(--m-sub);--m-line:var(--m-mute)">${svg}</svg>`;
  }
  function mock(s, d = deck()) {
    if (s.canvas?.kind === s.kind) {
      try { return slideCanvas.preview(d, s, S.brands[d.brand], fileUrl); }
      catch { /* An incomplete template still has the outline preview below. */ }
    }
    const c = lookColors(d);
    const accent = /^#?[0-9a-f]{6}$/i.test(d.accent || "") ? "#" + d.accent.replace("#", "") : c.accent;
    const b = s.body || {};
    const dark = s.kind === "section" || s.kind === "title";
    const style = `--m-bg:${dark ? c.dark : c.bg};--m-ink:${dark ? "#fff" : c.ink};--m-sub:${c.sub};--m-accent:${accent};--m-soft:${c.soft};--m-mute:${c.mute};--m-dark:${c.dark};--m-neg:${c.neg}`;
    let inner = "";
    // Photos saved by the AI (media/<deck>/...); absolute paths cannot be shown here.
    const pic = (p, cls = "m-pic") => (p && /^media\//.test(p) ? `<img class="${cls}" src="${esc(fileUrl(p))}" alt="">` : "");
    const list = (xs) => `<ul>${itemsOf(xs).slice(0, 6).map((x) => `<li>${esc(x.text || x.head || x.label || "")}</li>`).join("")}</ul>`;
    if (s.kind === "title") inner = `<div class="m-cover"><b>${esc(s.title)}</b><span>${esc(b.subtitle || s.message || "")}</span></div>${pic(b.image, "m-side")}`;
    else if (s.kind === "section") inner = `${pic(b.image, "m-back")}<div class="m-cover"><b>${esc(s.title)}</b><span>${esc(s.message || "")}</span></div>`;
    else if (s.kind === "quote") inner = `<div class="m-cover"><b>“${esc(b.text || s.message || "")}”</b><span>${esc(b.by || "")}</span></div>`;
    else {
      let body = "";
      if (s.kind === "stats") body = `<div class="m-row">${itemsOf(b.items).slice(0, 4).map((x) => `<div class="m-box"><b>${esc(x.value || "")}</b><small>${esc(x.label || "")}</small></div>`).join("")}</div>`;
      else if ((s.kind === "summary" && b.focus) || ["tree", "causal", "options", "sensitivity", "gates"].includes(s.kind)) body = diagramMock(s);
      else if (s.kind === "flow") body = `<div class="m-row">${itemsOf(b.steps).slice(0, 5).map((x) => `<div class="m-step">${esc(x.head || "")}</div>`).join("")}</div>`;
      else if (s.kind === "two") body = `<div class="m-row">${[b.left || {}, b.right || {}].map((x) => `<div class="m-box"><i>${esc(x.head || "")}</i>${list(x.items)}</div>`).join("")}</div>`;
      else if (s.kind === "table") body = `<table>${[b.head || [], ...(b.rows || [])].slice(0, 6).map((r, i) => `<tr>${r.map((v) => `<${i ? "td" : "th"}>${esc(v ?? "")}</${i ? "td" : "th"}>`).join("")}</tr>`).join("")}</table>`;
      else if (s.kind === "image") body = pic(b.image || b.path) || `<div class="m-img">${esc(b.caption || tr("画像"))}</div>`;
      else if (s.kind === "cards") body = `<div class="m-row">${itemsOf(b.items).slice(0, 6).map((x) => `<div class="m-box m-card${x.highlight ? " on" : ""}">${pic(x.image)}<i>${esc(x.head || "")}</i><small>${esc(x.text || "")}</small></div>`).join("")}</div>`;
      else if (s.kind === "chart") body = chartMock(b);
      else if (s.kind === "panels") {
        const ps = (b.panels || []).slice(0, 4);
        const cls = b.layout === "main" && ps.length > 1 ? "m-panels main" : `m-panels n${ps.length === 4 ? "4" : Math.max(1, Math.min(b.cols || ps.length, 3))}`;
        body = `<div class="${cls}">${ps.map((p) => `<div class="m-panel"><i>${esc(p.title || "")}</i>${p.kind === "chart" ? chartMock(p.body || {}) : p.kind === "table" ? `<div class="m-img">${tr("表")}</div>` : list((p.body || {}).items)}${p.note ? `<small>▶ ${esc(p.note)}</small>` : ""}</div>`).join("")}</div>`;
      }
      else if (s.kind === "matrix") body = `<div class="m-matrix">${[0, 1, 2, 3].map((q) => `<span class="${({ tl: 0, tr: 1, bl: 2, br: 3 })[b.focus] === q ? "on" : ""}">${esc((b.quadrants || [])[q] || "")}</span>`).join("")}</div>`;
      else if (s.kind === "timeline") {
        const n = Math.max(1, (b.periods || []).length);
        body = `<div class="m-gantt">${(b.rows || []).slice(0, 5).map((r) => { const st = Number(r.start) || 0, en = Number(r.end ?? r.start) || st; return `<div><i>${esc(r.name || "")}</i><span style="margin-left:${st / n * 100}%;width:${(en - st + 1) / n * 100}%" class="${r.highlight ? "on" : ""}"></span></div>`; }).join("")}</div>`;
      }
      else if (s.kind === "summary" || s.kind === "agenda" || itemsOf(b.items).some((x) => x.head)) body = `<div class="m-rows">${itemsOf(b.items).slice(0, 5).map((x) => `<div><b>${esc(x.head || "")}</b><span>${esc(x.text || "")}</span></div>`).join("")}</div>`;
      else body = list(b.items);
      inner = `${s.message ? `<i>${esc(s.title)}</i>` : ""}<b class="m-head">${esc(s.message || s.title)}</b>${body}`;
    }
    return `<div class="sld-mock k-${esc(s.kind)}" style="${style}">${inner}</div>`;
  }
  // Rough bars/line from the chart data, for decks that are not exported yet.
  function chartMock(b) {
    const vals = (b.values || b.series?.[0]?.values || []).map(Number).filter((v) => !Number.isNaN(v));
    if (!vals.length) return `<div class="m-img">${tr("グラフ")}</div>`;
    const max = Math.max(...vals.map(Math.abs)) || 1;
    const hi = (i) => b.highlight == null || b.highlight === i || b.highlight === (b.categories || [])[i];
    if (b.type === "bar") return `<div class="m-hbars">${vals.slice(0, 8).map((v, i) => `<span class="${hi(i) ? "on" : ""}" style="width:${Math.abs(v) / max * 100}%"></span>`).join("")}</div>`;
    if (b.type === "line") {
      const min = Math.min(0, ...vals), pts = vals.map((v, i) => `${(i / Math.max(1, vals.length - 1)) * 100},${100 - ((v - min) / ((max - min) || 1)) * 90}`).join(" ");
      return `<svg class="m-line" viewBox="0 0 100 100" preserveAspectRatio="none"><polyline points="${pts}" /></svg>`;
    }
    return `<div class="m-bars">${vals.slice(0, 12).map((v, i) => `<span class="${hi(i) ? "on" : ""}" style="height:${Math.abs(v) / max * 100}%"></span>`).join("")}</div>`;
  }
  const face = (s, d = deck()) => {
    const src = thumbOf(s, d);
    return src ? `<img class="sld-img" src="${esc(src)}" alt="" data-slide="${esc(s.id)}">` : mock(s, d);
  };

  // ---- views ---------------------------------------------------------------
  const glyph = path => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
  const playIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4v16l14-8Z" fill="currentColor"/></svg>';
  const iconButton = (action, label, icon, style = "", hint = label) =>
    DSUI.iconButton(icon, label, { data: { act: action }, kind: style, tip: hint });
  const playButton = id => id
    ? `<button type="button" class="ds-btn sm" data-act="play" data-id="${esc(id)}">${playIcon} ${tr("ここから再生")}</button>`
    : iconButton("play", tr("スライドショー"), playIcon, "primary");
  const detail = (path, value, label = value) =>
    `<span title="${esc(label)}">${glyph(path)}<span>${esc(value)}</span></span>`;
  // How long the script takes, next to the time there is.
  function talkTime(d) {
    const main = (d.slides || []).filter(s => !s.appendixFor), total = secondsOf(main.map(s => s.notes || "").join(""));
    if (!total && !d.minutes) return "";
    const limit = d.minutes ? tr("{0}分", { 0: d.minutes }) : "", missing = main.filter(s => !s.notes).length;
    const hint = [total && tr("話す時間の目安 {0}（1分 300字）", { 0: mmss(total) }), limit && tr("持ち時間 {0}", { 0: limit }), total && missing && tr("原稿のない枚 {0}", { 0: missing })].filter(Boolean).join(" · ");
    return detail("M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2", total ? [tr("原稿 {0}", { 0: mmss(total) }), limit].filter(Boolean).join(" / ") : limit, hint);
  }
  function deckDetails(d) {
    const pages = d.slides || [];
    const extra = pages.filter(s => s.appendixFor).length;
    const count = extra ? tr("本編 {0}枚・補足 {1}枚", { 0: pages.length - extra, 1: extra }) : tr("{0}枚", { 0: pages.length });
    return [
      detail("M4 4h14v12H4zM8 20h14V8", count),
      d.audience && detail("M15 20v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M17 4a4 4 0 0 1 0 7.5M18 14a4 4 0 0 1 3 4v2", d.audience, tr("相手: {0}", { 0: d.audience })),
      talkTime(d),
      d.due && detail("M3 5h18v16H3zM7 3v4m10-4v4M3 10h18", tr("締切 {0}", { 0: DSUI.date.mdw(d.due) })),
    ].filter(Boolean).join("");
  }
  function deckActions(d) {
    const settings = tr("スライドの設定");
    const hint = [settings, lookColors(d).name, tr(APP[d.app] || APP.powerpoint), tr(d.density === "read" ? "読む資料用" : "発表用")].join(" · ");
    const configure = iconButton("settings", settings, glyph("M3 7h3m6 0h9M3 17h9m6 0h3M12 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0M18 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0"), "ghost", hint);
    if (!d.slides?.length) return configure + `<button type="button" class="ds-btn sm" data-act="build">${tr("構成案を作ってもらう")}</button>`;
    const label = tr(d.built ? "書き出し直してもらう" : ".pptx に書き出してもらう");
    return configure + iconButton("build", label, glyph("M12 15V3m-5 5 5-5 5 5M4 13v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6")) + playButton();
  }
  const sorted = () => Object.entries(S.list).filter(([, ix]) => ix)
    .sort((a, b) => String(b[1].updated || "").localeCompare(String(a[1].updated || "")))
    .map(([value, ix]) => ({ value, name: ix.title || value, updated: ix.updated,
      note: [STATUS[ix.status] && tr(STATUS[ix.status]), tr("{0}枚", { 0: ix.count || 0 }), ix.due && tr("締切 {0}", { 0: DSUI.date.md(ix.due) })].filter(Boolean).join("・") }));
  async function choose(key) {
    app.inert = true;
    try {
      await loadDeck(key);
      render();
      prove();
    } catch { DSUI.toast(tr("スライドを読み込めませんでした"), { kind: "err" }); }
    finally { app.inert = false; }
  }

  function render() {
    if (S.editor) {
      const page = !S.error && S.key === S.editor.deck && S.lang === document.documentElement.lang && slides().find(x => x.id === S.editor.id);
      if (page && keepEditing(page)) return;
      S.editor.release();
      S.editor = null;
    }
    app.classList.remove("editing");
    S.lang = document.documentElement.lang;
    if (S.error) {
      app.innerHTML = DSUI.empty({ title: tr("スライドを読み込めませんでした"), body: S.error, icon: false, button: { label: tr("再試行"), data: { act: "reload" } } });
      return;
    }
    if (!S.key) {
      app.innerHTML = DSUI.welcome({
        title: tr("伝えたいことを、スライドに"), art: WELCOME_ART,
        body: tr("テーマ・相手・目的を伝えると、AI が構成案から作ります。"),
        buttons: [{ label: tr("チャットで作り始める"), icon: "plus", data: { act: "draft" } }],
        steps: [
          { title: tr("伝える"), body: tr("テーマ・相手・目的・持ち時間") },
          { title: tr("構成を決める"), body: tr("1枚ごとに言いたいことを1文で") },
          { title: tr("仕上げて書き出す"), body: tr("PowerPoint で編集できます") },
        ],
      });
      return;
    }
    const d = deck();
    const open = allOpen(), items = sorted();
    const list = $in(".sld-pages"), scroll = list && { left: list.scrollLeft, top: list.scrollTop };
    app.innerHTML = `
      <section class="sld-top">
        <div class="sld-identity"><div data-sld="pick"></div></div>
        <div class="sld-output">
          <button type="button" class="ds-btn sld-find" data-act="find" title="${tr("資料を探す")}" aria-label="${tr("資料を探す")}">
            ${DSUI.icon.search}<span>${tr("資料を探す")} (${items.length})</span>
          </button>
          ${deckActions(d)}
        </div>
        ${d.goal ? `<p class="sld-goal">${esc(d.goal)}</p>` : ""}
        <div class="sld-summary">
          <div class="sld-tags">${deckDetails(d)}</div>
          ${d.built || d.file || open ? `<div class="sld-file-state">
            ${!d.built ? `<span>${tr("まだ書き出していません")}</span>` : stale() ? `<span class="ds-tag warn">${tr("書き出し後に変更があります")}</span>` : `<span>${esc(tr("書き出し {0}", { 0: `${DSUI.date.mdw(new Date(d.built))} ${new Date(d.built).toTimeString().slice(0, 5)}` }))}</span>`}
            ${d.file ? `<button type="button" class="ds-btn sm ghost" data-act="file" title="${esc(d.file)}">${tr(".pptx を開く")}</button>` : ""}
            ${open ? `<button type="button" class="ds-btn sm" data-act="apply">${tr("コメント {0}件を反映してもらう", { 0: open })}</button>` : ""}
          </div>` : ""}
        </div>
      </section>
      <div data-sld="body"></div>`;
    const picker = DSUI.pick($in("[data-sld=pick]"), {
      label: tr("スライド"), items, value: S.key,
      onChange: key => {
        // Keep the name and the actions on the same deck until the read succeeds.
        picker.set(S.key);
        return choose(key);
      },
    });
    renderBody(scroll);
  }

  // One screen: the pages on the left, the selected one in the middle, its comments and script on the right.
  function renderBody(scroll) {
    const el = $in("[data-sld=body]"), ss = slides();
    if (!ss.length) {
      el.innerHTML = DSUI.empty({ title: tr("まだ構成がありません"), body: tr("AI に頼むと、1枚ごとに言いたいことを1文で並べた構成案を作ります"), icon: false, button: { label: tr("構成案を作ってもらう"), data: { act: "build" } } });
      return;
    }
    const qa = deck().qa || [];
    el.innerHTML = `<div class="sld-work">
        <nav class="sld-rail" aria-label="${tr("ページ")}"><div class="sld-pages"></div></nav>
        <div class="sld-mid"><div class="sld-stage"></div>
          ${qa.length ? `<details class="ds-card sld-qas" ${S.qa ? "open" : ""}><summary>${tr("想定問答")} <small>${qa.length}</small></summary>${qa.map((x) => `<div class="sld-qa"><b>Q. ${esc(x.q)}</b><p>A. ${esc(x.a)}</p></div>`).join("")}</details>` : ""}</div>
        <div class="sld-side"></div>
      </div>`;
    const list = $in(".sld-pages");
    S.drawn = "";
    renderList();
    if (scroll) list.scrollTo(scroll.left, scroll.top);
    slideReorder(list, {
      items: ".sld-page",
      // Backup pages stay behind the main ones.
      range: i => { const ss = slides(), same = ss.flatMap((s, k) => samePart(s, ss[i]) ? [k] : []); return [same[0], same.at(-1)]; },
      drop: (from, to) => { const ss = slides(); return place(ss[from].id, ss[to].id, to > from); },
    });
    renderPage();
  }
  function renderList() {
    const list = $in(".sld-pages"), html = slides().map(pageItem).join("");
    if (html === S.drawn) return;
    S.drawn = html;
    list.innerHTML = html;
    list.classList.remove("sorting");
  }
  function markPage(id) {
    for (const el of app.querySelectorAll(".sld-page")) {
      const on = el.dataset.page === id;
      el.classList.toggle("on", on);
      el.firstElementChild.toggleAttribute("aria-current", on);
      if (on) reveal(el);
    }
  }
  // The editor keeps its draft while the list and the stored page change around it. False: it cannot show the page.
  function keepEditing(page) {
    try { S.editor.sync(page); }
    catch { DSUI.toast(tr("更新されたページをここでは編集できないため、編集を閉じました。"), { kind: "warn" }); return false; }
    renderList();
    S.open = page.id;
    markPage(page.id);
    S.editor.setPage(pageInfo(page.id));
    return true;
  }

  const editButton = s => DSUI.iconButton("edit", tr("編集"), { cls: "sld-edit", data: { act: "edit", id: s.id } });
  function pageItem(s, i, ss) {
    return `<div class="sld-page${s.kind === "section" ? " sec" : ""}" data-page="${esc(s.id)}">
        <button type="button" class="sld-tile" data-act="open" data-id="${esc(s.id)}" title="${tr("ドラッグで並べ替え")}">
          <span class="sld-no">${folio(ss, i)}</span>
          <span class="sld-frame">${face(s)}</span>
          <span class="sld-cap-text">${openComments(s) ? `<span class="ds-tag accent">${tr("コメント {0}", { 0: openComments(s) })}</span> ` : ""}${esc(s.message || s.title)}</span>
        </button>
        <span class="sld-move" data-no-drag>
          ${DSUI.iconButton("up", tr("上へ"), { data: { act: "up", id: s.id }, disabled: !samePart(s, ss[i-1]) })}
          ${DSUI.iconButton("down", tr("下へ"), { data: { act: "down", id: s.id }, disabled: !samePart(s, ss[i+1]) })}
        </span>
      </div>`;
  }

  // The selected page only. The list stays in place, so its pictures do not load again.
  function renderPage() {
    const ss = slides();
    let i = ss.findIndex((s) => s.id === S.open);
    if (i < 0) i = Math.max(0, Math.min(S.at || 0, ss.length - 1));   // the page was deleted: show the one that took its place
    const s = ss[i];
    S.open = s.id;
    S.at = i;
    markPage(s.id);
    if (typeof screenChat !== "undefined") screenChat.look();
    const partner = ss.findIndex(x => s.appendixFor ? x.id === s.appendixFor : x.appendixFor === s.id);
    const jump = partner < 0 ? "" : `<button type="button" class="ds-btn sm ghost" data-act="open" data-id="${esc(ss[partner].id)}">${tr(s.appendixFor ? "本編" : "補足")} ${folio(ss, partner)}</button>`;
    $in(".sld-stage").innerHTML = `<div class="ds-bar sld-nav">
        ${editButton(s)}
        ${playButton(s.id)}${versionsOf(s).length ? `<button type="button" class="ds-btn sm ghost sld-back" data-act="back" title="${tr("前の内容を見て選べます")}">${glyph("M4 4v6h6M4.6 10A8 8 0 1 1 4 14M12 8v4l3 2")} ${tr("編集前に戻す")}</button>` : ""}${jump}<span class="ds-tag sld-rough">${tr("簡易プレビュー")}</span><span class="ds-spacer"></span>
        <span class="ds-muted">${folio(ss, i)} / ${ss.filter(x => samePart(x, s)).length}</span></div>
      <div class="sld-frame big" title="${tr("ダブルクリックで編集")}">${face(s)}</div>`;
    const cs = s.comments || [], time = secondsOf(s.notes), proof = slideProof.card(ss, s, x => folio(ss, ss.indexOf(x)));
    $in(".sld-side").innerHTML = `<div class="ds-card sld-proof"${proof ? "" : " hidden"}>${proof}</div>
      <div class="ds-card sld-comments">
        <div class="ds-h">${tr("直してほしいこと")}<small>${tr("AI が次に直すときに読みます")}</small></div>
        ${cs.length ? `<div class="sld-clist">${cs.map((c) => `
          <label class="sld-c${c.done ? " done" : ""}"><input type="checkbox" class="ds-check" data-act="done" data-cid="${esc(c.id)}" ${c.done ? "checked" : ""}>
            <span>${esc(c.text)}</span>
            ${DSUI.iconButton("trash", tr("消す"), { data: { act: "rmc", cid: c.id } })}</label>`).join("")}</div>` : ""}
        <div class="sld-add"><input class="ds-input" data-sld="comment" aria-label="${tr("直してほしいこと")}" placeholder="${tr("例: 数字の出典を入れて")}" maxlength="400">
          <button type="button" class="ds-btn primary" data-act="addc">${tr("足す")}</button></div>
      </div>
      <div class="ds-card sld-talk">
        <div class="ds-h">${tr("話す内容")}<small>${time ? tr("約 {0}", { 0: mmss(time) }) : ""}</small></div>
        <button type="button" class="sld-notes" data-act="edit" data-focus="notes" data-id="${esc(s.id)}" title="${tr("押して編集")}">${s.notes ? esc(s.notes) : `<span class="ds-muted">${tr("（原稿なし）")}</span>`}</button>
      </div>`;
  }
  // Compare the numbers with the material, then repaint that card only.
  function prove() {
    slideProof.load(S.key, S.rec, again => {
      if (again) return prove();
      const box = $in(".sld-proof"), ss = slides(), s = ss.find(x => x.id === S.open);
      if (!box || !s) return;
      box.innerHTML = slideProof.card(ss, s, x => folio(ss, ss.indexOf(x)));
      box.hidden = !box.innerHTML;
    });
  }
  // Scroll the list only, never the whole screen.
  function reveal(el) {
    const box = el.parentElement, a = el.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (a.top < b.top || a.bottom > b.bottom) box.scrollTop += a.top < b.top ? a.top - b.top - 8 : a.bottom - b.bottom + 8;
    if (a.left < b.left || a.right > b.right) box.scrollLeft += a.left < b.left ? a.left - b.left - 8 : a.right - b.right + 8;
  }
  function openPage(id, focus = true) {
    if (S.editor) return id === S.editor.id ? undefined : S.editor.turn(id);
    S.open = id;
    renderPage();
    if (focus) $in(".sld-page.on .sld-tile").focus({ preventScroll: true });
  }

  // ---- actions ---------------------------------------------------------------
  const deckLabel = () => tr("「{0}」（スライドのパック、ID {1}）", { 0: deck().title, 1: S.key });
  async function askAI(text) { await DSUI.chat(text, { title: tr("スライド") }); }

  // With material, the AI goes from reading to the .pptx in one run (SKILL.md "材料から一気に").
  const fromMaterial = () => tr("{0} を、材料を読んで構成から書き出しまで一気に作って。数字には出どころを付けて。", { 0: deckLabel() });

  async function newDeck() {
    const v = await DSUI.dialog({
      title: tr("スライドを作る"), ok: tr("作る"), wide: true,
      fields: [
        { name: "title", label: tr("題"), required: true, maxlength: 80 },
        { row: [{ name: "audience", label: tr("相手"), placeholder: tr("例: 部長会") }, { name: "minutes", label: tr("時間（分）"), type: "number", min: 1, max: 180 }] },
        { name: "goal", label: tr("目的（終わったら相手にどうしてほしいか）"), type: "textarea", rows: 2 },
        { name: "sources", label: tr("材料（資料のパス・メモ・タスクの番号など。任意）"), type: "textarea", rows: 2 },
        { row: [{ name: "app", label: tr("使うアプリ"), type: "select", value: "powerpoint", options: appOptions() }, { name: "density", label: tr("作り"), type: "select", value: "present", options: densityOptions() }] },
        { row: [{ name: "due", label: tr("締切"), type: "date" }, { name: "look", label: tr("デザイン"), type: "select", value: "clean", options: lookOptions() }] },
      ],
      onSave: async (v) => {
        const key = `d${DSUI.date.today().replace(/-/g, "")}-${Math.random().toString(36).slice(2, 8)}`;
        const now = new Date().toISOString();
        const rec = { v: 1, deck: { id: key, title: v.title.trim(), audience: v.audience || "", goal: v.goal || "", minutes: Number(v.minutes) || 0, due: v.due || "",
          sources: String(v.sources || "").split("\n").map((x) => x.trim()).filter(Boolean), slides: [], qa: [], created: now, updated: now,
          app: v.app || "powerpoint", density: v.density || "present" } };
        applyLook(rec.deck, v.look);
        rec.index = indexOf(rec);
        await call("set", { group: GROUP, key, value: rec, expected: null });
        return key;
      },
    });
    if (!v) return;
    await loadList();
    await loadDeck(v);
    render();
    await askAI((deck()?.sources?.length ? fromMaterial() : tr("{0} の構成案を作って。1枚ごとに言いたいことを1文で。", { 0: deckLabel() })) + (deck()?.density === "read" ? tr("読む資料用なので、1枚に図を2〜4つ並べる形で。") : ""));
  }

  async function settings() {
    const d = deck();
    const v = await DSUI.dialog({
      title: tr("スライドの設定"), ok: tr("保存"), wide: true,
      values: { title: d.title, audience: d.audience, minutes: d.minutes || "", goal: d.goal, due: d.due, look: lookOf(d), file: d.file || "", app: d.app || "powerpoint", density: d.density || "present" },
      fields: [
        { name: "title", label: tr("題"), required: true, maxlength: 80 },
        { row: [{ name: "audience", label: tr("相手") }, { name: "minutes", label: tr("時間（分）"), type: "number", min: 1, max: 180 }] },
        { name: "goal", label: tr("目的"), type: "textarea", rows: 2 },
        { row: [{ name: "app", label: tr("使うアプリ"), type: "select", options: appOptions() }, { name: "density", label: tr("作り"), type: "select", options: densityOptions() }] },
        { row: [{ name: "due", label: tr("締切"), type: "date" }, { name: "look", label: tr("デザイン"), type: "select", options: lookOptions() }] },
        { name: "file", label: tr("書き出し先（.pptx の絶対パス。空なら AI が決める）"), mono: true },
      ],
      more: { label: tr("このスライドを消す"), danger: true, confirm: tr("このスライドの記録を消しますか？（書き出した .pptx は残ります）") },
      onMore: async () => {
        await call("set", { group: GROUP, key: S.key, value: null, expected: S.rec });
        return "deleted";
      },
      onSave: (v) => mutate((x) => { Object.assign(x, { title: v.title.trim(), audience: v.audience || "", minutes: Number(v.minutes) || 0, goal: v.goal || "", due: v.due || "", file: (v.file || "").trim(), app: v.app || "powerpoint", density: v.density || "present" }); applyLook(x, v.look); }).then((ok) => { if (!ok) throw new Error(tr("保存できませんでした")); return ok; }),
    });
    if (v === "deleted" || v?.$more) {
      await loadList();
      const keys = Object.keys(S.list).filter((k) => S.list[k]);
      await loadDeck(keys[0] || null);
      render();
    }
  }

  function markPreview(d, id) {
    if (!d.thumbs) return;
    if (d.previewEdits?.revision !== d.thumbs) d.previewEdits = { revision: d.thumbs, ids: [] };
    if (!d.previewEdits.ids.includes(id)) d.previewEdits.ids.push(id);
  }

  // One editor for a slide: the canvas with its contents beside it. A slide that has no drawable contents yet
  // (an outline from the AI) opens as a plain form instead.
  const DRAWN = ["kind", "title", "message", "takeaway", "source", "body", "canvas"], FIELDS = [...DRAWN, "notes"];
  const part = (x, keys) => JSON.stringify(keys.map(k => x[k]));
  const pageInfo = id => {
    const ss = slides(), i = ss.findIndex(x => x.id === id);
    return { label: `${folio(ss, i)} / ${ss.filter(x => samePart(x, ss[i])).length}`, prev: i > 0, next: i < ss.length - 1 };
  };
  function editSlide(id, focus) {
    const d = deck(), slide = d.slides.find(x => x.id === id);
    if (!slide) return;
    // Store the fields that were changed here, next to those the AI changed meanwhile.
    const pictured = !!thumbOf(slide, d), key = S.key;
    let mine = "";   // what this visit stored last. Anything else that gets overwritten is kept first.
    const save = async (result, base) => {
      let stored, replaced, seen;
      const ok = await mutate(latest => {
        const x = latest.slides.find(y => y.id === id);
        if (latest.id !== d.id || !x) throw new Error(tr("このページは更新されました。開き直して確認してください。"));
        const before = part(x, DRAWN);
        replaced = part(x, FIELDS) === mine ? null : structuredClone(x);
        seen = seenOf(x, latest);
        for (const k of FIELDS) {
          if (part(result, [k]) === part(base, [k])) continue;
          if (part(x, [k]) !== part(base, [k]) && part(x, [k]) !== part(result, [k])) throw new Error(tr("同じ所が外でも直されたため、新しいほうを表示しています。「元に戻す」で自分の変更に戻せます。"));
          if (Object.hasOwn(result, k)) x[k] = result[k]; else delete x[k];
        }
        if (part(x, DRAWN) !== before) markPreview(latest, id);
        // Everything was undone: the stored picture is right again.
        if (pictured && part(x, DRAWN) === part(slide, DRAWN) && latest.previewEdits?.revision === d.thumbs) {
          latest.previewEdits.ids = latest.previewEdits.ids.filter(y => y !== id);
        }
        stored = x;
      }).catch(error => { render(); throw error; });   // show what was stored meanwhile
      if (!ok) throw new Error(tr("保存できませんでした"));
      mine = part(stored, FIELDS);
      if (replaced) await remember(key, replaced, "edit", seen);
      return stored;
    };
    const remove = async () => { if (!await removeSlide(id)) throw new Error(tr("保存できませんでした")); };
    if (!app.classList.contains("editing")) S.scroll = window.scrollY;
    S.editor = null;
    app.classList.add("editing");
    try {
      S.editor = slideCanvas.open($in(".sld-work"), d, slide, S.brands[d.brand], fileUrl, { save, remove, focus, page: pageInfo(id),
        go: (target, state) => {
          const ss = slides(), at = ss.findIndex(x => x.id === id);
          const next = target === "prev" ? ss[at - 1] : target === "next" ? ss[at + 1] : ss.find(x => x.id === target);
          editSlide((next || ss[at] || ss[0]).id, state.focus);
        },
        closed: () => {
          S.editor = null;
          render();
          window.scrollTo(0, S.scroll);
          $in(".sld-page.on .sld-tile")?.focus({ preventScroll: true });
        },
        ask: () => { if (typeof screenChat !== "undefined") screenChat.open({ focus: true }); },
        noticed: () => { if (typeof screenChat !== "undefined") screenChat.look(); },
        kinds: Object.fromEntries(Object.entries(KIND).map(([k, label]) => [k, tr(label)])),
        seconds: text => text ? mmss(secondsOf(text)) : "" });
    } catch (err) {
      console.warn("Could not lay out slide", err);
      S.open = id;
      render();
      return editForm(id);
    }
    S.open = id;
    markPage(id);
    if (focus === "list") $in(".sld-page.on .sld-tile").focus({ preventScroll: true });
    fit();
    if (typeof screenChat !== "undefined") screenChat.look();
  }
  // The editor fills the window below the place where the screen starts.
  function fit() {
    if (!S.editor || !app.isConnected) return;
    window.scrollTo(0, 0);
    const box = document.querySelector("#view");
    if (box) box.scrollTop = 0;
    app.style.setProperty("--sld-top", Math.round($in(".sld-work").getBoundingClientRect().top) + "px");
  }
  window.addEventListener("resize", fit);
  // Going to another screen keeps the editor as it is. What was written is stored, in case the app is closed there.
  window.addEventListener("hashchange", () => {
    document.querySelector(".sc-crop-dialog")?.close();
    if (S.editor && route() !== ID) S.editor.commit().catch(error => DSUI.toast(error.message, { kind: "warn" }));
  });
  const removeSlide = id => mutate((d) => { d.slides = (d.slides || []).filter((x) => x.id !== id); });

  async function editForm(id) {
    const s = slides().find((x) => x.id === id);
    if (!s) return;
    const editor = slideWorkbench.editor(s);
    const v = await DSUI.dialog({
      title: tr("スライドを直す"), ok: tr("保存"), wide: true,
      values: { title: s.title, message: s.message, kind: s.kind, notes: s.notes },
      fields: [
        { name: "message", label: tr("言いたいこと（1文。スライドの見出しになる）"), type: "textarea", rows: 2, maxlength: 120 },
        { row: [{ name: "title", label: tr("小見出し"), maxlength: 40 }, { name: "kind", label: tr("形"), type: "select", options: Object.entries(KIND).map(([value, label]) => ({ value, label: tr(label) })) }] },
        ...editor.fields,
        { name: "notes", label: tr("話す内容"), type: "textarea", rows: 5 },
      ],
      more: { label: tr("消す"), danger: true, confirm: tr("このスライドを消しますか？") },
      onMore: () => removeSlide(id),
      onSave: async (v) => {
        if (!String(v.title || "").trim() && !String(v.message || "").trim()) throw new Error(tr("言いたいことか小見出しを書いてください"));
        const visual = x => JSON.stringify([x.title, x.message, x.kind, x.body]);
        const key = S.key, replaced = structuredClone(s), seen = seenOf(s, deck());
        const ok = await mutate((d) => {
          const x = d.slides.find(y => y.id === id);
          if (!x || visual(x) !== visual(s) || x.notes !== s.notes) throw new Error(tr("このページは更新されました。開き直して確認してください。"));
          Object.assign(x, { title: v.title.trim(), message: v.message.trim(), kind: v.kind, notes: v.notes || "" });
          editor.apply(x, v);
          if (visual(x) !== visual(s)) markPreview(d, id);
        });
        if (!ok) throw new Error(tr("保存できませんでした"));
        await remember(key, replaced, "edit", seen);
        render();
      },
    });
    return v;
  }

  async function move(id, dir) {
    const ok = await mutate((d) => {
      const i = d.slides.findIndex((x) => x.id === id), j = i + dir;
      if (!samePart(d.slides[i], d.slides[j])) return;
      [d.slides[i], d.slides[j]] = [d.slides[j], d.slides[i]];
    });
    // Saving drew the list again: give the focus back, so the page can be moved several steps.
    const button = ok && $in(`.sld-page.on [data-act=${dir < 0 ? "up" : "down"}]`);
    if (button) (button.disabled ? $in(".sld-page.on .sld-tile") : button).focus({ preventScroll: true });
  }

  // Put a page before or after another one. Pages are named by id: the AI may have changed the order meanwhile.
  async function place(id, target, after) {
    if (!S.editor) S.open = id;
    const ok = await mutate((d) => {
      const page = d.slides.find((x) => x.id === id);
      if (!page || !samePart(page, d.slides.find((x) => x.id === target))) return;
      const rest = d.slides.filter((x) => x !== page);
      rest.splice(rest.findIndex((x) => x.id === target) + (after ? 1 : 0), 0, page);
      d.slides = rest;
    });
    if (!ok) { S.drawn = ""; render(); }   // back to the saved order
    $in(".sld-page.on .sld-tile")?.focus({ preventScroll: true });
  }

  async function addComment() {
    const input = $in("[data-sld=comment]");
    const text = input.value.trim();
    if (!text) return input.focus();
    const id = S.open;
    const ok = await mutate((d) => { const s = d.slides.find((x) => x.id === id); if (s) (s.comments ||= []).push({ id: uid("c"), text, at: new Date().toISOString(), done: false }); }, { content: false });
    if (ok) $in("[data-sld=comment]")?.focus();
  }

  app.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-act]");
    if (!b || b.disabled) return;
    const act = b.dataset.act, id = b.dataset.id, cid = b.dataset.cid;
    if (act === "find") return slideWorkbench.library(sorted(), S.key, key => call("get", { group: GROUP, key }), choose, face);
    if (act === "draft") return DSUI.chat(tr("スライドのパックで新しい資料を作って。\nテーマ：\n相手：\n目的：\n持ち時間：\n材料（資料・メモ・タスク）："), { draft: true, beside: true });
    if (act === "play") {
      const d = deck();
      // Appendix slides are hidden in the exported deck. Start one explicitly for Q&A.
      const start = d.slides.find(s => s.id === id) || d.slides.find(s => !s.appendixFor) || d.slides[0];
      const part = d.slides.filter(s => samePart(s, start));
      // A slide edited after the export has no picture, and the file does not show the edit either.
      const built = d.built_ids || [];
      const source = d.file && built.length ? { file: d.file, count: built.length,
        at: s => thumbOf(s, d) && built.includes(s.id) ? built.indexOf(s.id) : null } : null;
      return slideWorkbench.show(part, part.indexOf(start), s => face(s, d), s => mock(s, d), source);
    }
    if (act === "reload") return refresh();
    if (act === "settings") return settings();
    if (act === "file") return DSUI.openDoc(deck().file).then((ok) => ok || DSUI.copy(deck().file, tr("パスをコピーしました")));
    if (act === "build") {
      if (!slides().length && deck().sources?.length) return askAI(fromMaterial());
      if (!slides().length) return askAI(tr("{0} の構成案を作って。1枚ごとに言いたいことを1文で。", { 0: deckLabel() }));
      return askAI(tr("{0} を .pptx に書き出して、画面の縮小画像も作り直して。", { 0: deckLabel() }) + (slides().some((s) => Object.keys(s.body || {}).length) ? "" : tr("中身がまだの枚は、構成と材料から先に作って。")));
    }
    if (act === "apply") return askAI(tr("{0} のコメント（未完了 {1}件）を反映して、書き出し直して。", { 0: deckLabel(), 1: allOpen() }));
    if (act === "edit") return editSlide(id, b.dataset.focus);
    if (act === "back") {
      const s = slides().find(x => x.id === S.open), d = deck();
      // A version that still has its picture shows it, whatever was changed since.
      return slideHistory.open(versionsOf(s), s, v => face({ ...v.page, id: s.id }, v.picture && v.picture === d.thumbs ? { ...d, previewEdits: null } : { ...d, thumbs: "" }),
        v => mock({ ...v.page, id: s.id }, d), v => bringBack(s.id, v));
    }
    if (act === "up" || act === "down") return move(id, act === "up" ? -1 : 1);
    if (act === "open") return openPage(id);
    if (act === "origin") return slideProof.open(S.open, Number(b.dataset.n));
    if (act === "prove") return askAI(tr("{0} の数字を材料と照らし合わせて。要確認 {1}件と、出どころのない数字 {2}件を直してください。材料にない数字は「仮定」と書くか、スライドから外して。", { 0: deckLabel(), 1: slideProof.counts().bad, 2: slideProof.counts().open }));
    if (act === "addc") return addComment();
    if (act === "rmc") return mutate((d) => { const s = d.slides.find((x) => x.id === S.open); if (s) s.comments = (s.comments || []).filter((c) => c.id !== cid); }, { content: false });
  });
  app.addEventListener("toggle", (e) => { if (e.target.matches?.(".sld-qas")) S.qa = e.target.open; }, true);
  app.addEventListener("dblclick", (e) => { if (S.open && e.target.closest(".sld-frame.big")) editSlide(S.open); });
  app.addEventListener("change", (e) => {
    const b = e.target.closest("[data-act=done]");
    if (!b) return;
    const cid = b.dataset.cid, done = b.checked;
    mutate((d) => { const s = d.slides.find((x) => x.id === S.open); const c = s?.comments?.find((x) => x.id === cid); if (c) c.done = done; }, { content: false });
  });
  app.addEventListener("keydown", (e) => {
    if (e.target.dataset.sld === "comment" && e.key === "Enter" && !e.isComposing) { e.preventDefault(); addComment(); }
    if (e.target.closest("input, textarea, .sld-top") || e.altKey || e.ctrlKey || e.metaKey) return;
    const step = { ArrowLeft: -1, ArrowRight: 1, ...(e.target.closest(".sld-rail") && { ArrowUp: -1, ArrowDown: 1 }) }[e.key];
    const next = step && slides()[slides().findIndex((s) => s.id === S.open) + step];
    if (!step) return;
    e.preventDefault();
    if (next) openPage(next.id);
  });

  // A thumbnail that is gone (another PC, a cleared cache) falls back to the drawn preview.
  app.addEventListener("error", (e) => {
    const s = e.target.matches?.("img[data-slide]") && slides().find((x) => x.id === e.target.dataset.slide);
    if (s) e.target.outerHTML = mock(s);
  }, true);

  // ---- mounting --------------------------------------------------------------
  const latestOf = (list) => Object.entries(list).filter(([, ix]) => ix).sort((a, b) => String(b[1].updated || "").localeCompare(String(a[1].updated || "")))[0]?.[0] || null;
  let request = 0;
  // Read the records again and repaint only when the AI (or another tab) changed them.
  async function refresh() {
    const seq = ++request, before = S.ready ? JSON.stringify([S.list, S.brands, S.rec, S.past, S.error]) : "", key = S.key;
    const next = { list: {}, brands: {}, rec: null, past: null, error: "", key };
    try {
      next.list = (await call("list", { group: GROUP })) || {};
      next.brands = (await call("list", { group: "brands" }).catch(() => null)) || {};
      if (!next.list[key]) next.key = latestOf(next.list);
      next.rec = next.key ? await call("get", { group: GROUP, key: next.key }) : null;
      next.past = next.rec && await slideHistory.load(next.key);
    } catch (e) { next.error = e.message || tr("読み込めませんでした"); }
    if (seq !== request || S.key !== key || route() !== ID) return;   // the person moved on meanwhile
    if (next.error && S.ready && !S.error) return DSUI.toast(next.error, { kind: "err" });   // keep what is on the screen
    const typed = $in("[data-sld=comment]")?.value || "";
    Object.assign(S, next, { ready: true });
    prove();
    if (S.key !== key) S.open = null;
    if (JSON.stringify([S.list, S.brands, S.rec, S.past, S.error]) === before) return;
    render();
    const input = $in("[data-sld=comment]");
    if (input && typed) input.value = typed;
  }
  // While an AI works, show what it has stored so far, also when its chat is folded away.
  let working = false;
  setInterval(() => {
    const now = typeof CH !== "undefined" && Object.keys(CH.runs).length > 0;
    if ((now || working) && S.ready && app.isConnected && !document.hidden) refresh();
    working = now;
  }, 3000);
  let focused = null;
  // The core asks for HTML on every repaint. Hand out a placeholder, then put the live element back.
  function view() {
    focused = app.contains(document.activeElement) ? document.activeElement : null;
    return `<div data-sld-root></div>`;
  }
  function mount() {
    const place = document.querySelector("[data-sld-root]");
    if (!place && !app.isConnected) return;
    if (place) place.replaceWith(app);
    if (S.ready && S.lang !== document.documentElement.lang) render();   // the language changed in the settings
    if (place) { focused?.focus({ preventScroll: true }); fit(); }
    if (!SERVED) { app.innerHTML = DSUI.empty({ title: tr("スライド"), body: tr("DayShirube を起動して開くと使えます"), icon: false }); return; }
    if (!S.ready && !app.innerHTML) app.innerHTML = DSUI.loading("photos");
    refresh();
  }
  // What the chat tells the AI about the page in front of the person.
  function here() {
    const s = S.key && !S.error && slides().find(x => x.id === S.open);
    if (!s) return null;
    const no = folio(slides(), slides().indexOf(s)), head = s.message || s.title || "";
    const chosen = S.editor?.about() || [], names = chosen.slice(0, 3).map(x => x.text ? tr("「{0}」", { 0: x.text }) : x.path);
    const picked = names.join(" ") + (chosen.length > 3 ? tr(" ほか{0}件", { 0: chosen.length - 3 }) : "");
    return {
      label: [tr("{0}ページ目", { 0: no }), chosen.length ? tr("選択中 {0}", { 0: picked }) : head].join(" · "),
      text: tr("［見ている場所: スライド「{0}」（ID {1}）の{2}ページ目（{3}）「{4}」{5}］", { 0: deck().title, 1: S.key, 2: no, 3: s.id, 4: head,
        5: chosen.length ? tr("、選択中 {0}", { 0: chosen.slice(0, 5).map(x => x.path + (x.text ? tr("「{0}」", { 0: x.text }) : "")).join(" ") }) : "" }),
      how: tr("［「このページ」「ここ」はこの場所。1ページの直しは `python3 tools/tasks.py slides page {0} <ページ>` で読み、`--set` で保存すると画面に出る］", { 0: S.key }),
    };
  }
  packView({
    route: ID, title: "スライド", group: "work", render: view,
    chat: {
      placeholder: () => S.editor ? "例：このページの見出しを短くして" : "例：部長会向けに10分の提案資料を作って",
      before: () => S.editor?.commit(),   // the AI reads the stored page, so store what was just written
      context: here,
      action: { label: "条件を指定してスライドを作る", run: newDeck },
    },
  });
  VIEW_AFTER[ID] = mount;
})();
