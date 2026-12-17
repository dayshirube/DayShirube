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
  const DENSITY = { present: "発表用", read: "読む資料用" };
  const appOptions = () => Object.entries(APP).map(([value, label]) => ({ value, label: tr(label) }));
  const densityOptions = () => [
    { value: "present", label: tr("発表用（1枚に1つの図・大きな文字）") },
    { value: "read", label: tr("読む資料用（1枚に図を2〜4つ・注つき）") },
  ];
  const STATUS = { outline: "構成だけ", draft: "中身あり", built: "書き出し済み" };
  const DESIGN = {
    forest: { name: "フォレスト", note: "深緑と白、数字を大きく", bg: "#fbfcf9", ink: "#102f2b", sub: "#526862", accent: "#00745d", soft: "#dfefe7", mute: "#bdcec6", dark: "#103730", neg: "#ac4c32" },
    clean: { name: "クリーン", note: "白地に青", bg: "#ffffff", ink: "#1f2937", sub: "#6b7280", accent: "#1d4ed8", soft: "#eef3ff", mute: "#cbd2dc", dark: "#0f2747", neg: "#b91c1c" },
    night: { name: "ナイト", note: "紺地に水色", bg: "#0f172a", ink: "#f1f5f9", sub: "#94a3b8", accent: "#38bdf8", soft: "#1e293b", mute: "#475569", dark: "#020617", neg: "#f87171" },
    warm: { name: "ウォーム", note: "生成り地に橙", bg: "#faf7f2", ink: "#3b2f2a", sub: "#7c6f66", accent: "#c2410c", soft: "#f5e9dc", mute: "#d6cbbf", dark: "#3b2f2a", neg: "#b91c1c" },
  };
  const S = { list: {}, brands: {}, key: null, rec: null, tab: "outline", open: null };
  // One element for the whole session: the core repaints #view at any time, and this keeps typed text and the open slide.
  const app = document.createElement("div");
  app.className = "sld-app";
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
    request++;
    S.key = key;
    S.rec = rec;
    S.open = null;
    S.fromOutline = false;
  }
  // Apply `fn` to the deck and save. If the AI saved first, re-read and apply the same change again.
  async function mutate(fn, { content = true } = {}) {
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
  const createButtons = () => `
    <button type="button" class="ds-btn sm primary" data-act="draft">${DSUI.icon.plus} ${tr("チャットで作る")}</button>
    <button type="button" class="ds-btn sm" data-act="new">${tr("条件を入力して作る")}</button>`;
  const playButton = (id = "") => `<button type="button" class="ds-btn sm" data-act="play" data-id="${esc(id)}">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4v16l14-8Z" fill="currentColor"/></svg>
    ${tr(id ? "ここから再生" : "スライドショー")}</button>`;
  const sorted = () => Object.entries(S.list).filter(([, ix]) => ix)
    .sort((a, b) => String(b[1].updated || "").localeCompare(String(a[1].updated || "")))
    .map(([value, ix]) => ({ value, name: ix.title || value, updated: ix.updated,
      note: [STATUS[ix.status] && tr(STATUS[ix.status]), tr("{0}枚", { 0: ix.count || 0 }), ix.due && tr("締切 {0}", { 0: DSUI.date.md(ix.due) })].filter(Boolean).join("・") }));
  async function choose(key) {
    try {
      await loadDeck(key);
      S.tab = "outline";
      render();
    } catch { DSUI.toast(tr("スライドを読み込めませんでした"), { kind: "err" }); }
  }

  function render() {
    S.lang = document.documentElement.lang;
    if (S.error) {
      app.innerHTML = DSUI.empty({ title: tr("スライドを読み込めませんでした"), body: S.error, icon: false, button: { label: tr("もう一度読む"), data: { act: "reload" } } });
      return;
    }
    if (!S.key) {
      app.innerHTML = DSUI.empty({ title: tr("まだスライドがありません"), body: tr("題・相手・目的を書くと、AI が構成案から作ります"), icon: false }) + `<div class="sld-create">${createButtons()}</div>`;
      return;
    }
    const d = deck();
    const open = allOpen(), items = sorted();
    const design = lookColors(d);
    const extra = slides().filter(s => s.appendixFor).length;
    const meta = [extra && tr("本編 {0}枚・補足 {1}枚", { 0: slides().length - extra, 1: extra }), d.audience && tr("相手: {0}", { 0: d.audience }), d.minutes && tr("{0}分", { 0: d.minutes }), d.due && tr("締切 {0}", { 0: DSUI.date.mdw(d.due) })].filter(Boolean);
    app.innerHTML = `
      <div class="ds-bar sld-top">
        <button type="button" class="ds-btn sm" data-act="find">${DSUI.icon.search} ${tr("資料を探す")} (${items.length})</button>
        <div data-sld="pick"></div><span class="ds-spacer"></span>
        <button type="button" class="ds-btn sm" data-act="settings">${tr("設定")}</button>
        ${createButtons()}</div>
      <div class="sld-meta">
        ${d.goal ? `<p class="sld-goal">${esc(d.goal)}</p>` : ""}
        <div class="sld-tags">${meta.map((m) => `<span class="ds-tag">${esc(m)}</span>`).join("")}<span class="ds-tag">${esc(design.name)}</span><span class="ds-tag">${esc(tr(APP[d.app] || APP.powerpoint))}</span>${d.density === "read" ? `<span class="ds-tag">${esc(tr(DENSITY.read))}</span>` : ""}
          ${d.file ? `<button type="button" class="ds-btn sm ghost" data-act="file" title="${esc(d.file)}">${tr(".pptx を開く")}</button>` : ""}</div>
        <div class="sld-ask">
          ${!d.built ? `<span class="ds-muted">${tr("まだ書き出していません")}</span>` : stale() ? `<span class="ds-tag warn">${tr("書き出し後に変更があります")}</span>` : `<span class="ds-muted">${esc(tr("書き出し {0}", { 0: `${DSUI.date.mdw(new Date(d.built))} ${new Date(d.built).toTimeString().slice(0, 5)}` }))}</span>`}
          <span class="ds-spacer"></span>
          ${slides().length ? playButton() : ""}
          ${open ? `<button type="button" class="ds-btn sm" data-act="apply">${tr("コメント {0}件を反映してもらう", { 0: open })}</button>` : ""}
          <button type="button" class="ds-btn sm${!d.built || stale() ? " primary" : ""}" data-act="build">${slides().length ? tr(d.built ? "書き出し直してもらう" : ".pptx に書き出してもらう") : tr("構成案を作ってもらう")}</button>
        </div>
      </div>
      <div data-sld="tabs"></div>
      <div data-sld="body"></div>`;
    DSUI.pick($in("[data-sld=pick]"), { label: tr("スライド"), items, value: S.key, onChange: choose });
    DSUI.tabs($in("[data-sld=tabs]"), {
      items: [{ value: "outline", label: tr("構成"), count: slides().length }, { value: "slides", label: tr("スライド") }, { value: "script", label: tr("原稿") }],
      value: S.tab, onChange: (v) => { S.tab = v; S.open = null; S.fromOutline = false; renderBody(); },
    });
    renderBody();
  }

  function renderBody() {
    const el = $in("[data-sld=body]");
    if (!slides().length) {
      el.innerHTML = DSUI.empty({ title: tr("まだ構成がありません"), body: tr("AI に頼むと、1枚ごとに言いたいことを1文で並べた構成案を作ります"), icon: false, button: { label: tr("構成案を作ってもらう"), data: { act: "build" } } });
      return;
    }
    if (S.tab === "outline") el.innerHTML = outlineView();
    else if (S.tab === "slides") {
      el.innerHTML = S.open ? detailView() : gridView();
      // Replacing the selected tile loses focus, so arrow keys would miss the app.
      if (S.open) el.querySelector(".sld-frame.big")?.focus({ preventScroll: true });
    }
    else el.innerHTML = scriptView();
  }

  const directButton = s => `<button type="button" class="ds-btn sm" data-act="canvas" data-id="${esc(s.id)}">${tr("直接編集")}</button>`;
  function outlineView() {
    const ss = slides();
    return `<p class="sld-hint ds-muted">${tr("見出しを押して編集、画像を押して拡大。↑↓ で順番を変えられます。")}</p>
      <div class="ds-card sld-outline">${ss.map((s, i) => `
      <div class="sld-line${s.kind === "section" ? " sec" : ""}">
        <button type="button" class="sld-line-main" data-act="edit" data-id="${esc(s.id)}">
          <span class="sld-no">${folio(ss, i)}</span>
          <span class="sld-line-text"><small>${esc(KIND[s.kind] ? tr(KIND[s.kind]) : s.kind)}${s.message ? `・${esc(s.title)}` : ""}${openComments(s) ? ` <span class="ds-tag accent">${tr("コメント {0}", { 0: openComments(s) })}</span>` : ""}<span class="sld-rough"> · ${tr("簡易プレビュー")}</span></small><b>${esc(s.message || s.title)}</b></span>
        </button>
        ${directButton(s)}
        <span class="sld-move">
          <button type="button" class="ds-btn sm ghost icon" data-act="up" data-id="${esc(s.id)}" aria-label="${tr("上へ")}" ${samePart(s, ss[i-1]) ? "" : "disabled"}>↑</button>
          <button type="button" class="ds-btn sm ghost icon" data-act="down" data-id="${esc(s.id)}" aria-label="${tr("下へ")}" ${samePart(s, ss[i+1]) ? "" : "disabled"}>↓</button>
        </span>
        <button type="button" class="sld-frame sld-preview" data-act="expand" data-id="${esc(s.id)}"
          aria-label="${esc(tr("{0}枚目を拡大", { 0: i + 1 }))}">${face(s)}</button>
      </div>`).join("")}</div>`;
  }

  function gridView() {
    const ss = slides();
    return `<div class="sld-grid">${ss.map((s, i) => `
      <button type="button" class="sld-tile" data-act="open" data-id="${esc(s.id)}">
        <span class="sld-frame">${face(s)}</span>
        <span class="sld-cap"><span class="sld-no">${folio(ss, i)}</span><span class="sld-cap-text">${esc(s.message || s.title)}</span>
          ${openComments(s) ? `<span class="ds-tag accent">${openComments(s)}</span>` : ""}</span>
      </button>`).join("")}</div>`;
  }

  function detailView() {
    const ss = slides();
    const i = ss.findIndex((s) => s.id === S.open);
    if (i < 0) { S.open = null; return gridView(); }
    const s = ss[i];
    const cs = s.comments || [];
    const partner = ss.findIndex(x => s.appendixFor ? x.id === s.appendixFor : x.appendixFor === s.id);
    const jump = partner < 0 ? "" : `<button type="button" class="ds-btn sm ghost" data-act="open" data-id="${esc(ss[partner].id)}">${tr(s.appendixFor ? "本編" : "補足")} ${folio(ss, partner)}</button>`;
    return `<div class="ds-bar sld-nav">
        <button type="button" class="ds-btn sm ghost" data-act="back">${DSUI.icon.left} ${tr(S.fromOutline ? "構成" : "一覧")}</button>${jump}
        <button type="button" class="ds-btn sm" data-act="edit" data-id="${esc(s.id)}">${tr("編集")}</button>
        ${directButton(s)}
        ${playButton(s.id)}<span class="ds-spacer"></span>
        <button type="button" class="ds-btn sm ghost icon" data-act="prev" aria-label="${tr("前のスライド")}" ${i ? "" : "disabled"}>${DSUI.icon.left}</button>
        <span class="ds-muted">${folio(ss, i)} / ${ss.filter(x => samePart(x, s)).length}</span>
        <button type="button" class="ds-btn sm ghost icon" data-act="next" aria-label="${tr("次のスライド")}" ${i < ss.length - 1 ? "" : "disabled"}>${DSUI.icon.right}</button></div>
      <div class="sld-detail">
        <div class="sld-frame big" tabindex="-1">${face(s)}</div>
        <div class="ds-card sld-comments">
          <div class="ds-h">${tr("直してほしいこと")}<small>${tr("AI が次に直すときに読みます")}</small></div>
          ${cs.length ? `<div class="sld-clist">${cs.map((c) => `
            <label class="sld-c${c.done ? " done" : ""}"><input type="checkbox" class="ds-check" data-act="done" data-cid="${esc(c.id)}" ${c.done ? "checked" : ""}>
              <span>${esc(c.text)}</span>
              <button type="button" class="ds-btn sm ghost icon" data-act="rmc" data-cid="${esc(c.id)}" aria-label="${tr("消す")}">${DSUI.icon.x}</button></label>`).join("")}</div>` : ""}
          <div class="sld-add"><input class="ds-input" data-sld="comment" aria-label="${tr("直してほしいこと")}" placeholder="${tr("例: 数字の出典を入れて")}" maxlength="400">
            <button type="button" class="ds-btn primary" data-act="addc">${tr("足す")}</button></div>
          ${s.notes ? `<div class="ds-h sld-notes-h">${tr("話す内容")}</div><p class="sld-notes">${esc(s.notes)}</p>` : ""}
        </div>
      </div>`;
  }

  function scriptView() {
    const ss = slides();
    const main = ss.filter(s => !s.appendixFor);
    const total = secondsOf(main.map(s => s.notes || "").join(""));
    const target = (deck().minutes || 0) * 60;
    const qa = deck().qa || [];
    return `<div class="ds-kpis sld-kpis">
        <div class="ds-kpi"><small>${tr(ss.length === main.length ? "話す時間の目安" : "本編の目安")}</small><b>${mmss(total)}</b></div>
        ${target ? `<div class="ds-kpi"><small>${tr("持ち時間")}</small><b>${mmss(target)}</b></div>` : ""}
        <div class="ds-kpi"><small>${tr("原稿のない枚")}</small><b>${main.filter((s) => !s.notes).length}</b></div></div>
      ${main.length < ss.length ? `<p class="sld-hint ds-muted">${tr("本編 {0}枚。補足 {1}枚（A番号）は質疑用で、時間に含みません。", { 0: main.length, 1: ss.length - main.length })}</p>` : ""}
      <div class="ds-card sld-script">${ss.map((s, i) => `
        <button type="button" class="sld-sline" data-act="edit" data-id="${esc(s.id)}">
          <span class="sld-no">${folio(ss, i)}</span>
          <span class="sld-line-text"><b>${esc(s.message || s.title)}</b>${s.notes ? `<span class="sld-notes">${esc(s.notes)}</span>` : `<span class="ds-muted">${tr("（原稿なし）")}</span>`}</span>
          <span class="ds-muted sld-sec">${s.notes ? mmss(secondsOf(s.notes)) : ""}</span>
        </button>`).join("")}</div>
      ${qa.length ? `<div class="ds-card"><div class="ds-h">${tr("想定問答")}</div>${qa.map((x) => `<div class="sld-qa"><b>Q. ${esc(x.q)}</b><p>A. ${esc(x.a)}</p></div>`).join("")}</div>` : ""}`;
  }

  // ---- actions ---------------------------------------------------------------
  const deckLabel = () => tr("「{0}」（スライドのパック、ID {1}）", { 0: deck().title, 1: S.key });
  async function askAI(text) { await DSUI.chat(text, { title: tr("スライド") }); }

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
    S.tab = "outline";
    render();
    await askAI(tr("{0} の構成案を作って。1枚ごとに言いたいことを1文で。", { 0: deckLabel() }) + (deck()?.density === "read" ? tr("読む資料用なので、1枚に図を2〜4つ並べる形で。") : ""));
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

  function directEdit(id) {
    const d = deck(), slide = d.slides.find(x => x.id === id);
    if (!slide) return;
    const fields = ["title", "message", "takeaway", "body", "canvas"];
    const visual = x => JSON.stringify([x.kind, ...fields.map(k => x[k])]);
    try {
      slideCanvas.open(d, slide, S.brands[d.brand], fileUrl, async result => {
        const ok = await mutate(latest => {
          const x = latest.slides.find(y => y.id === id);
          if (latest.id !== d.id || !x || visual(x) !== visual(slide)) throw new Error(tr("このページは更新されました。開き直して確認してください。"));
          for (const field of fields) if (Object.hasOwn(result, field)) x[field] = result[field];
          markPreview(latest, id);
        });
        if (!ok) throw new Error(tr("保存できませんでした"));
      });
    } catch (err) {
      console.warn("Could not lay out slide", err);
      DSUI.toast(tr("直接編集を開けませんでした。見出しから内容を確認してください。"), { kind: "err" });
    }
  }

  async function editSlide(id) {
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
      onMore: () => mutate((d) => { d.slides = (d.slides || []).filter((x) => x.id !== id); }),
      onSave: async (v) => {
        if (!String(v.title || "").trim() && !String(v.message || "").trim()) throw new Error(tr("言いたいことか小見出しを書いてください"));
        const visual = x => JSON.stringify([x.title, x.message, x.kind, x.body]);
        const ok = await mutate((d) => {
          const x = d.slides.find(y => y.id === id);
          if (!x || visual(x) !== visual(s) || x.notes !== s.notes) throw new Error(tr("このページは更新されました。開き直して確認してください。"));
          Object.assign(x, { title: v.title.trim(), message: v.message.trim(), kind: v.kind, notes: v.notes || "" });
          editor.apply(x, v);
          if (visual(x) !== visual(s)) markPreview(d, id);
        });
        if (!ok) throw new Error(tr("保存できませんでした"));
      },
    });
    return v;
  }

  function move(id, dir) {
    return mutate((d) => {
      const i = d.slides.findIndex((x) => x.id === id), j = i + dir;
      if (!samePart(d.slides[i], d.slides[j])) return;
      [d.slides[i], d.slides[j]] = [d.slides[j], d.slides[i]];
    });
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
    if (act === "new") return newDeck();
    if (act === "find") return slideWorkbench.library(sorted(), S.key, key => call("get", { group: GROUP, key }), choose, face);
    if (act === "draft") return DSUI.chat(tr("スライドのパックで新しい資料を作って。まず構成案を見せてください。\nテーマ：\n相手：\n目的：\n持ち時間："), { draft: true, beside: true });
    if (act === "play") {
      const d = deck();
      // Appendix slides are hidden in the exported deck. Start one explicitly for Q&A.
      const start = d.slides.find(s => s.id === id) || d.slides.find(s => !s.appendixFor) || d.slides[0];
      const part = d.slides.filter(s => samePart(s, start));
      return slideWorkbench.show(part, part.indexOf(start), s => face(s, d), s => mock(s, d));
    }
    if (act === "expand") {
      S.fromOutline = true;
      S.tab = "slides";
      S.open = id;
      render();
      $in(".sld-nav")?.scrollIntoView({ block: "start" });
      return;
    }
    if (act === "reload") return refresh();
    if (act === "settings") return settings();
    if (act === "file") return DSUI.openDoc(deck().file).then((ok) => ok || DSUI.copy(deck().file, tr("パスをコピーしました")));
    if (act === "build") {
      if (!slides().length) return askAI(tr("{0} の構成案を作って。1枚ごとに言いたいことを1文で。", { 0: deckLabel() }));
      return askAI(tr("{0} を .pptx に書き出して、画面の縮小画像も作り直して。", { 0: deckLabel() }) + (slides().some((s) => Object.keys(s.body || {}).length) ? "" : tr("中身がまだの枚は、構成と材料から先に作って。")));
    }
    if (act === "apply") return askAI(tr("{0} のコメント（未完了 {1}件）を反映して、書き出し直して。", { 0: deckLabel(), 1: allOpen() }));
    if (act === "canvas") return directEdit(id);
    if (act === "edit") return editSlide(id);
    if (act === "up" || act === "down") return move(id, act === "up" ? -1 : 1);
    if (act === "open") { S.open = id; return renderBody(); }
    if (act === "back") {
      const last = S.open;
      S.open = null;
      if (!S.fromOutline) return renderBody();
      S.fromOutline = false;
      S.tab = "outline";
      render();
      $in(`.sld-preview[data-id="${CSS.escape(last)}"]`)?.focus();
      return;
    }
    if (act === "prev" || act === "next") {
      const ss = slides(), i = ss.findIndex((s) => s.id === S.open) + (act === "prev" ? -1 : 1);
      if (ss[i]) { S.open = ss[i].id; renderBody(); }
      return;
    }
    if (act === "addc") return addComment();
    if (act === "rmc") return mutate((d) => { const s = d.slides.find((x) => x.id === S.open); if (s) s.comments = (s.comments || []).filter((c) => c.id !== cid); }, { content: false });
  });
  app.addEventListener("change", (e) => {
    const b = e.target.closest("[data-act=done]");
    if (!b) return;
    const cid = b.dataset.cid, done = b.checked;
    mutate((d) => { const s = d.slides.find((x) => x.id === S.open); const c = s?.comments?.find((x) => x.id === cid); if (c) c.done = done; }, { content: false });
  });
  app.addEventListener("keydown", (e) => {
    if (e.target.dataset.sld === "comment" && e.key === "Enter" && !e.isComposing) { e.preventDefault(); addComment(); }
    if (S.tab === "slides" && S.open && !e.target.closest("input, textarea") && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      app.querySelector(`[data-act=${e.key === "ArrowLeft" ? "prev" : "next"}]`)?.click();
    }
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
    const seq = ++request, before = S.ready ? JSON.stringify([S.list, S.brands, S.rec, S.error]) : "", key = S.key;
    const next = { list: {}, brands: {}, rec: null, error: "", key };
    try {
      next.list = (await call("list", { group: GROUP })) || {};
      next.brands = (await call("list", { group: "brands" }).catch(() => null)) || {};
      if (!next.list[key]) next.key = latestOf(next.list);
      next.rec = next.key ? await call("get", { group: GROUP, key: next.key }) : null;
    } catch (e) { next.error = e.message || tr("読み込めませんでした"); }
    if (seq !== request || S.key !== key || route() !== ID) return;   // the person moved on meanwhile
    if (next.error && S.ready && !S.error) return DSUI.toast(next.error, { kind: "err" });   // keep what is on the screen
    const typed = $in("[data-sld=comment]")?.value || "";
    Object.assign(S, next, { ready: true });
    if (S.key !== key) { S.open = null; S.fromOutline = false; }
    if (JSON.stringify([S.list, S.brands, S.rec, S.error]) === before) return;
    render();
    const input = $in("[data-sld=comment]");
    if (input && typed) input.value = typed;
  }
  let focused = null;
  // The core asks for HTML on every repaint. Hand out a placeholder, then put the live element back.
  function view() {
    focused = app.contains(document.activeElement) ? document.activeElement : null;
    return `<div data-sld-root></div>`;
  }
  function mount() {
    const place = document.querySelector("[data-sld-root]");
    if (!place) return;
    place.replaceWith(app);
    if (S.ready && S.lang !== document.documentElement.lang) render();   // the language changed in the settings
    focused?.focus({ preventScroll: true });
    if (!SERVED) { app.innerHTML = DSUI.empty({ title: tr("スライド"), body: tr("DayShirube を起動して開くと使えます"), icon: false }); return; }
    refresh();
  }
  packView({ route: ID, title: "スライド", group: "work", render: view });
  VIEW_AFTER[ID] = mount;
})();
