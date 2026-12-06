/* 資料の画面: Markdown の画像の書き方 ![説明](ファイル) で、draw.io の図と HTML を本文の中に埋め込む。
 * - .drawio      → draw.io の表示用ライブラリで本文の中に描く（.drawio.svg はふつうの画像として出る）
 * - .html / .htm → 資料の HTML と同じく、DayShirube から切り離した枠（サンドボックス）で本文の中に出す
 * 「開く」で資料のビューアに切り替える（draw.io はそこから「編集」）。
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */

function docEmbeds(body, path) {
  const jobs = [];
  body.querySelectorAll("img[src]").forEach((im) => {
    const src = im.getAttribute("src");
    if (/^(https?:|data:|\/api\/)/i.test(src)) return;
    const full = src.startsWith("/") ? src : resolveRel(path, src.split("#")[0]);
    if (!full) return;
    const isHtml = /\.html?$/i.test(full), isDw = /\.drawio$/i.test(full);
    if (!isHtml && !isDw) return;
    const title = im.getAttribute("alt") || full.split("/").pop();
    const box = document.createElement("div");
    box.className = "md-embed " + (isHtml ? "is-html" : "is-drawio");
    box.innerHTML = `<div class="md-embed-bar"><span>${esc(title)}</span><button type="button" class="btn sm" data-doc="${esc(full)}" title="${esc(full)}">${tr("{0}開く", { 0: I.expand })}</button></div>`;
    // 高さは画像の title で指定できる（例: ![表](a.html "600")）
    const h = parseInt(im.getAttribute("title") || "", 10);
    if (isHtml) {
      box.insertAdjacentHTML("beforeend", `<iframe class="md-embed-frame" sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals" referrerpolicy="no-referrer" loading="lazy" src="${esc(docFileUrl(full))}" title="${esc(title)}" style="height:${h > 80 ? h : 420}px"></iframe>`);
    } else {
      const view = document.createElement("div"); view.className = "md-embed-dw"; view.innerHTML = `<div class="sub">${tr("図を描いています…")}</div>`;
      if (h > 80) view.style.minHeight = h + "px";
      box.appendChild(view);
      jobs.push(() => docEmbedDrawio(view, full));
    }
    // 段落の中に1枚だけなら段落ごと置き換える（余白がそろう）
    const p = im.parentElement;
    if (p?.tagName === "P" && p.childNodes.length === 1) p.replaceWith(box); else im.replaceWith(box);
  });
  jobs.forEach((run) => run());
}

async function docEmbedDrawio(view, full) {
  try {
    const j = await apiGet("/api/md?path=" + encodeURIComponent(full));
    if (j.kind !== "drawio" || !j.xml) throw new Error(tr("draw.io の図ではありません"));
    const GV = await loadDrawioViewer();
    if (!view.isConnected) return;
    const el = document.createElement("div"); el.className = "mxgraph";
    el.dataset.mxgraph = JSON.stringify({ xml: j.xml, toolbar: "pages zoom", "toolbar-position": "inline", "toolbar-nohide": true, nav: true, resize: true, center: true, "dark-mode": "auto" });
    view.replaceChildren(el);
    GV.createViewerForElement(el);
  } catch (e) {
    view.innerHTML = `<div class="readonly-note">${I.alert}<span>${tr("図を描けませんでした: {error}", { error: esc(e?.message || String(e)) })}</span></div>`;
  }
}
