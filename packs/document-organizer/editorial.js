/* 診断の入口、原文と改善案、ローカルの Mermaid プレビュー。 */
const OrganizerEditorial = (() => {
  "use strict";
  const { t: tr, esc } = DSUI;
  const labels = {all: "すべての観点", redundancy: "重複・冗長", fact: "事実関係", contradiction: "記述の矛盾", structure: "論理構成", diagram: "図解"};
  const cache = new Map();
  let drawing = Promise.resolve();

  function hint(item) {
    if (!item.hint) return "";
    const h = item.hint;
    return `<div class="org-reading-hint"><strong>${tr("同じ文が続いています")}</strong><small>${tr("原文 {0} 行目", {0:h.line})}</small>
      <blockquote>${esc(h.quote)}</blockquote><p>${tr("一度だけ伝えると、次の説明に進みやすくなります。")}</p></div>`;
  }

  function list(data, focus, tools) {
    const pending = new Map();
    for (const row of data.rows) {
      if (row.kind !== "editorial" || row.status !== "pending") continue;
      if (!pending.has(row.path)) pending.set(row.path, []);
      pending.get(row.path).push(row);
    }
    const listed = data.listed ?? data.candidates;
    const page = data.items.map((item, index) => ({item, index, reviews: pending.get(item.path) || []}));
    page.sort((a,b) => Number(!!b.reviews.length) - Number(!!a.reviews.length));
    const items = page.map(({item, index, reviews}) => `<article class="org-candidate org-reading">
      <div class="org-file">${I.file}<div>${tools.link(item.path,item.title)}<code>${esc(item.path)}</code></div></div>
      <div class="org-reading-content">${reviews.length ? reviews.map(r =>
        `<button class="org-finding-link" data-org-review="${esc(r.id)}"><small>${tr(labels[r.focus])}</small><strong>${esc(r.headline)}</strong><span aria-hidden="true">›</span></button>`).join("") : hint(item)}
      ${!reviews.length && !item.hint ? `<span class="org-facts">${item.flags.map(f => `<span class="org-tag">${tr(tools.flags[f])}</span>`).join(" ")}
        <small>${tr(item.date_from === "document" ? "本文の更新日" : "ファイルの更新日")} ${esc(item.date)}</small></span>` : ""}</div>
      <button class="btn sm" data-org-ask="${index}">${I.spark}${tr("この資料を調べる")}</button></article>`).join("");
    const range = listed > data.items.length ? `<div class="org-pages">${tools.btn("prev","前の候補",false,!data.offset)}
      <span>${data.offset+1}–${data.offset+data.items.length} / ${listed}</span>${tools.btn("next","次の候補",false,data.offset+data.items.length>=listed)}</div>` : "";
    const example = data.rows.some(r => r.kind === "editorial") ? "" : `<details class="org-example" data-detail-key="org-reading-example"><summary>${tr("診断の見本を見る")}</summary>
      <button type="button" data-img-zoom title="${tr("図を拡大")}"><img loading="lazy" src="/pack-doc/document-organizer/docs/editorial.png" alt="${tr("公開ガイドの診断例。元の説明と、承認・差し戻しの流れを図にした改善案。")}"></button></details>`;
    return `<div class="org-reading-head"><div><h3>${tr("資料のどこを改善できるか")}</h3>
      <p>${tr("調べたい資料を選ぶと、AI が原文を引用して、気になる箇所と直し方を提案します。")}</p></div>
      ${tools.picker("focus", "診断する観点", "target", focus, Object.entries(labels).map(([id, label]) => [id, tr(label)]))}</div>
      ${example}<p class="org-count">${tr("資料 {0} 件", {0:data.total})}${data.truncated ? " · " + tr("調査上限に達しました") : ""}${data.unreadable ? " · " + tr("読み取り対象外 {0} 件", {0:data.unreadable}) : ""}</p>
      ${items ? `<div class="org-table">${items}</div>` : DSUI.empty({ body: tr("このフォルダには診断できる資料がありません。") })}${range}`;
  }

  function passage(value, alt) {
    const pattern = /^[ \t]{0,3}\x60{3}mermaid[ \t]*\r?\n([\s\S]+?)^[ \t]{0,3}\x60{3}[ \t]*\r?$/gim;
    const text = str => str.trim() ? `<blockquote class="org-passage">${esc(str.trim())}</blockquote>` : "";
    let html = "", last = 0;
    for (const match of value.matchAll(pattern)) {
      html += text(value.slice(last, match.index)) + `<figure class="org-figure" data-org-figure data-alt="${esc(alt)}">
        <div class="org-drawing" aria-live="polite">${DSUI.loading("area", tr("図を描いています…"))}</div>
        <details><summary>${tr("図の原文")}</summary><pre><code>${esc(match[1].trim())}</code></pre></details></figure>`;
      last = match.index + match[0].length;
    }
    return html + text(value.slice(last));
  }

  function detail(row) {
    const where = row.line ? tr("原文 {0} 行目",{0:row.line}) : esc(row.location || "");
    const goal = tr(row.mode === "question" ? "確認したいこと" : row.mode === "memo" ? "改訂案" : "改善案");
    return `<div class="org-editorial-diff"><section><header><h4>${tr("現在の内容")}</h4><small>${where}</small></header>
      ${passage(row.before, tr("現在の内容") + " · " + row.headline)}
      ${row.related ? `<h5>${tr("照合するもう一方の記述")}${row.related_line ? " · " + tr("原文 {0} 行目",{0:row.related_line}) : ""}</h5>${passage(row.related,row.headline)}` : ""}</section>
      <section class="org-proposed"><header><h4>${goal}</h4></header>
      ${row.after ? passage(row.after, goal + " · " + row.headline) : `<p>${tr("この一節を削除します。")}</p>`}</section></div>`;
  }

  async function figureImage(src) {
    const stage = document.createElement("div");
    stage.className = "mm-stage";
    document.body.appendChild(stage);
    try {
      await document.fonts?.ready;
      const markup = await mermaidExportSvg(src, stage);
      const svg = new DOMParser().parseFromString(fixSvgXml(markup), "image/svg+xml").documentElement;
      if (svg.localName !== "svg") return null;
      // アイコン用の全体 CSS から離して図形の外周を測り、画像の原寸と表示範囲をそろえる。
      const host = document.createElement("div");
      stage.replaceChildren(host);
      host.attachShadow({mode:"closed"}).append(svg);
      const box = svg.getBBox(), pad = 12;
      if (!box.width || !box.height) return null;
      const width = Math.ceil(box.width + 2 * pad), height = Math.ceil(box.height + 2 * pad);
      svg.setAttribute("viewBox", [box.x - pad, box.y - pad, width, height].join(" "));
      svg.setAttribute("width", width); svg.setAttribute("height", height); svg.removeAttribute("style");
      return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(svg));
    } finally { stage.remove(); }
  }

  function hydrate() {
    for (const figure of document.querySelectorAll(".org [data-org-figure]:not([data-loaded])")) {
      figure.dataset.loaded = "true";
      const src = figure.querySelector("code").textContent, box = figure.querySelector(".org-drawing");
      const unsafe = /%%\s*\{|^\s*(?:click\b|---\s*$)|<\s*\/?\s*[a-zA-Z]|(?:https?|data|javascript):/im.test(src);
      if (!cache.has(src)) {
        if (cache.size > 40) cache.delete(cache.keys().next().value);
        const result = drawing.then(async () => {
          if (unsafe) return null;
          try { return await figureImage(src); } catch { return null; }
        });
        drawing = result.then(() => {});
        cache.set(src, result);
      }
      cache.get(src).then(async url => {
        if (!figure.isConnected) return;
        const img = new Image();
        if (url) {
          img.alt = figure.dataset.alt; img.src = url;
          try { await img.decode(); } catch { url = null; }
        }
        if (!figure.isConnected) return;
        if (url) {
          const zoom = document.createElement("button");
          zoom.type = "button"; zoom.setAttribute("data-img-zoom", "");
          zoom.setAttribute("aria-label", tr("図を拡大") + " · " + img.alt);
          zoom.title = tr("図を拡大"); zoom.append(img);
          box.replaceChildren(zoom);
        } else {
          box.textContent = tr("図を表示できません。図の原文を確認してください。");
          if (figure.closest(".org-proposed")) {
            const apply = figure.closest(".org-detail")?.querySelector('[data-org="apply"]');
            if (apply) apply.disabled = true;
          }
        }
        figure.dataset.drawn = url ? "yes" : "no";
        const proposed = figure.closest(".org-proposed");
        if (proposed && !proposed.querySelector('[data-org-figure]:not([data-drawn="yes"])')) {
          const apply = proposed.closest(".org-detail")?.querySelector('[data-org="apply"][data-await-diagram]');
          if (apply) apply.disabled = false;
        }
      });
    }
  }
  return {labels, list, detail, hydrate};
})();
