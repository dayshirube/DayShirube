// Where a number comes from: one row per entry, and the way back to the words in the material.
// Shared by documents (doc-proof.js) and slides (packs/slide-deck/proof.js). The comparison runs on the server (tools/number_proof.py).
const numberOrigin = (() => {
  "use strict";
  const GOOD = { ok: "確認済み", calc: "計算", assumed: "仮定・目標", web: "ウェブ" };
  const WHY = {
    missing: "元の資料が見つかりません", denied: "登録していないフォルダの資料です", unreadable: "元の資料から文字を読み取れません",
    quote: "元の資料にこの文がありません", number: "元の資料の数字と違います", gone: "本文の数字が変わりました",
    moved: "Excel の数字が変わりました", cell: "Excel の中で場所が見つかりません", rows: "表の行が Excel と違います",
    formula: "式の答えと違います", input: "式に、出どころのない数字があります", empty: "出どころが書かれていません",
  };
  const isTask = from => /^[A-Z][A-Z0-9]*-\d+$/.test(from), isWeb = from => /^https?:\/\//i.test(from);
  const fine = r => !!GOOD[r.state];

  function sourceName(from) {
    if (isTask(from)) return `${BY_ID[from]?.title || tr("タスク")}（${from}）`;
    if (isWeb(from)) { try { return new URL(from).hostname; } catch { return from; } }
    return from.split(/[\\/]/).pop();
  }
  // Without table and bold marks
  const wordsOf = r => r.calc || String(r.quote || r.seen || r.note || "").replace(/[|\t]+|\*\*/g, " ").trim();
  const placeOf = r => r.from ? [sourceName(r.from), !isTask(r.from) && r.place].filter(Boolean).join(" ・ ") : "";
  const nameOf = r => r.text || (r.table ? tr("「{0}」の表の数字", { 0: r.table }) : tr("図・表の数字"));

  // attrs: what the button that opens the material carries
  function row(r, attrs) {
    const bad = !fine(r), words = wordsOf(r), place = placeOf(r);
    return `<li class="num-ref${bad ? " bad" : ""}">
      <div class="num-ref-h"><b>${esc(nameOf(r))}</b><span class="ds-tag${bad ? " warn" : ""}">${tr(GOOD[r.state] || "要確認")}</span></div>
      ${bad ? `<div class="num-ref-why">${tr(WHY[r.state] || "要確認")}${r.detail && ["number", "formula", "input", "moved"].includes(r.state) ? `（${esc(r.detail)}）` : ""}</div>` : ""}
      ${words ? `<div class="num-ref-q">${esc(words)}</div>` : ""}
      ${place ? `<button type="button" class="num-ref-src" ${attrs} title="${esc(r.from)}">${esc(place)}</button>` : ""}
    </li>`;
  }
  const rows = (refs, attrs) => refs.length ? `<ul class="num-refs">${refs.map((r, i) => row(r, attrs(i))).join("")}</ul>` : "";

  // ---- back to the words ------------------------------------------------------
  // The same normal form as number_proof.py: a quote is found across line breaks, table cells and emphasis.
  const squeeze = text => String(text || "").normalize("NFKC").replace(/[\s*_`|>#\\]+/g, "");
  const THOUSANDS = /(?<=\d),(?=\d{3}(?!\d))/g;
  function readable(root, skip = "style, script") {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: n => n.parentElement?.closest(skip) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
    const places = [];
    let text = "";
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      for (let i = 0; i < node.data.length; i++) for (const c of squeeze(node.data[i])) { text += c; places.push([node, i]); }
    }
    // "180,000" on the screen is 180000 in an Excel file
    const commas = [...text.matchAll(THOUSANDS)].map(m => m.index);
    for (const at of commas.reverse()) places.splice(at, 1);
    return { text: text.replace(THOUSANDS, ""), places };
  }
  // The same dates as DATE in number_proof.py
  const DATE = /\d{4}年度?(?:\d{1,2}月(?:\d{1,2}日)?)?|\d{1,2}月(?:\d{1,2}日)?|\d{4}[-/]\d{1,2}(?:[-/]\d{1,2})?|\d{1,2}\/\d{1,2}|\d{1,2}:\d{2}/g;
  // Every place where the words stand: [[start node, index], [end node, index of the last character]]
  // `whole`: not a piece of a date ("月20日", days per month, stands in 12月20日 too)
  function find({ text, places }, words, whole = false) {
    const want = squeeze(String(words || "").replace(/^\s*(?:[-+*]|\d+[.)])\s+/, "")).replace(THOUSANDS, ""), out = [];
    if (!want) return out;
    const days = whole ? [...text.matchAll(DATE)].map(m => [m.index, m.index + m[0].length]) : [];
    for (let at = text.indexOf(want); at >= 0; at = text.indexOf(want, at + 1)) {
      const end = at + want.length;
      if (/^\d/.test(want) && /[\d.,]/.test(text[at - 1] || "") || /\d$/.test(want) && /^(?:\d|[.,]\d)/.test(text.slice(end, end + 2))) continue;   // "40" inside "140"
      if (days.some(([a, b]) => a < end && at < b && !(at <= a && b <= end))) continue;
      out.push([places[at], places[end - 1]]);
    }
    return out;
  }
  function rangeOf(root, words) {
    const [hit] = find(readable(root), words);
    if (!hit) return null;
    const range = document.createRange();
    range.setStart(...hit[0]);
    range.setEnd(hit[1][0], hit[1][1] + 1);
    return range;
  }
  function show(root, range) {
    if (window.CSS?.highlights && window.Highlight) {
      CSS.highlights.set("num-origin", new Highlight(range));
      if (root instanceof ShadowRoot && !root.querySelector("[data-num-origin]")) {   // page styles do not reach a Word preview
        const style = document.createElement("style");
        style.dataset.numOrigin = "";
        style.textContent = "::highlight(num-origin) { background-color: #ffd84d; color: #1a1a1a; }";
        root.append(style);
      }
    }
    range.startContainer.parentElement.scrollIntoView({ block: "center" });
  }

  async function open(r) {
    if (!r?.from) return;
    if (isWeb(r.from)) return void window.open(r.from, "_blank", "noopener");
    if (isTask(r.from)) return void (BY_ID[r.from] ? openTask(r.from) : toast(tr("タスクが見つかりません"), "warn"));
    const path = r.path || r.from;
    if (r.state === "missing" || r.state === "denied") return void copyText(path, tr("開けない資料なので、場所をコピーしました"));
    const code = r.line && !/\.(md|markdown|pdf|docx|pptx|xls[xm]|html?)$/i.test(path);
    if (code) CODEV.jump = r.line;
    await openDoc(path);
    const doc = drawer.querySelector(".mdoc");
    const host = doc?.querySelector(".office-view"), root = host?.shadowRoot || doc?.querySelector(".md-body, .sheet-view");
    if (r.spot && root) return void sheetGrid.show(root, r.spot);
    const range = root && [r.quote, r.seen, r.text].reduce((found, words) => found || rangeOf(root, words), null);
    if (range) return show(root, range);
    const pdf = doc?.querySelector("iframe.pdf-view:not(.html-view)"), page = /^(\d+)ページ$/.exec(r.place || "")?.[1];
    if (pdf && page) pdf.src = `${pdf.getAttribute("src").split("#")[0]}#page=${page}`;
    else if (r.place && !code) toast(tr("「{0}」の近くにあります", { 0: r.place }));
  }

  return { fine, row, rows, nameOf, wordsOf, placeOf, squeeze, readable, find, rangeOf, show, open };
})();
