// An Excel file in the document viewer: values as Excel shows them, which cells are inputs, and the formula behind a result.
// To read only. The AI changes a value on request (tools/sheet_book.py), and a person in Excel ("アプリで開く").
const isSheetPath = (p) => /\.xls[xm]$/i.test(p || "");

async function sheetShow(path, cd, shell) {
  const meta = `<div class="mdoc-meta sub">${cd ? tr("更新 {0}・", { 0: esc(cd.mtime) }) : ""}Excel${tr("（直すときは AI に頼むか「アプリで開く」）")}</div>`;
  openDrawer(shell(`${meta}<div class="sheet-view">${loadingShape("doc")}</div>`), true);
  DOCS.cur = { path, text: "" };
  const host = drawer.querySelector(".sheet-view");
  let got;
  try { got = await apiGet("/api/document-sheet?path=" + encodeURIComponent(path)); }
  catch (e) {
    if (host.isConnected) host.innerHTML = `<div class="readonly-note">${I.alert}<span>${esc(tr("開けませんでした: {0}", { 0: e.message }))}</span></div>`;
    return;
  }
  if (!host.isConnected) return;
  sheetGrid.fill(host, got);
  if (got.documents.length) host.before(sheetDocuments(got.documents));
  if (!got.proof) return;
  DOC_PROOF.path = path;   // doc-proof.js: the same list as in documents
  DOC_PROOF.refs = got.proof.refs;
  host.before(docProofPanel(got.proof));
}

// The documents that name cells of this workbook (tools/doc_link.py)
function sheetDocuments(list) {
  const box = document.createElement("div");
  box.className = "sheet-docs";
  box.innerHTML = `<span>${tr("この数字を使っている文書")}</span>${list.map((d) => `<button type="button" class="ds-btn sm" data-doc="${esc(d.path)}">${I.file}${esc(d.name.replace(/\.(md|markdown)$/i, ""))}${d.moved ? `<span class="ds-tag warn">${tr("要確認 {0}件", { 0: d.moved })}</span>` : ""}</button>`).join("")}`;
  return box;
}

const sheetGrid = (() => {
  "use strict";
  // The parts of a formula: text in quotes, a cell or range, a word
  const PART = /("(?:[^"]|"")*")|(?:('(?:[^']|'')+'|[^\s'"!(),+\-*/^&=<>%:]+)!)?\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?(?![\w(])|[^\W\d][\p{L}\p{N}_.]*|[\p{L}_][\p{L}\p{N}_.]*/gu;
  const COLORS = 4, CHIPS = 8, PLAIN = new Set(["値", "結果", "Value", "Result"]);   // headings that add nothing (tools/sheet_make.py)
  const books = new WeakMap();
  const letters = (n) => { let out = ""; for (; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(65 + (n - 1) % 26) + out; return out; };
  const number = (word) => [...word].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
  const sizeOf = (text) => [...text].reduce((n, c) => n + (c > "\u00ff" ? 2 : 1), 0);

  function table(s, index) {
    const last = Math.max(1, ...s.rows.flatMap(([, row]) => Object.keys(row).map(Number)));
    const isNumber = (kind) => kind === "n" || kind === "i" || kind === "fn";
    const line = ([r, row], below = {}) => {
      let out = "";
      for (let c = 1; c <= last; c++) {
        const [text, kind, formula] = row[c] || [""];
        let span = 1;   // a long line runs over the empty cells beside it, as in Excel
        if ((kind === "t" || kind === "h") && sizeOf(text) > 16) while (c + span <= last && !row[c + span]) span++;
        const cls = [kind && "k-" + kind[0], (isNumber(kind) || kind === "h" && isNumber(below[c]?.[1])) && "n", kind === "t" && span === 1 && sizeOf(text) > 40 && "long",
          formula && (text === "要確認" || text === "Check this") && "warn"].filter(Boolean).join(" ");
        out += `<td${cls ? ` class="${cls}"` : ""}${span > 1 ? ` colspan="${span}"` : ""}${text || formula ? ` data-cell="${index},${r},${c}"${formula ? ' tabindex="0"' : ""}` : ""}>${esc(text)}</td>`;
        c += span - 1;
      }
      return `<tr><th data-at="${r}"></th>${out}</tr>`;
    };
    let before = 0, body = "";
    for (const [i, item] of s.rows.entries()) {   // empty rows part the tables; many of them say no more than two
      for (let r = Math.max(before + 1, item[0] - 2); before && r < item[0]; r++) body += line([r, {}]);
      body += line(item, s.rows[i + 1]?.[0] === item[0] + 1 ? s.rows[i + 1][1] : {});   // a heading stands over its numbers
      before = item[0];
    }
    const head = Array.from({ length: last }, (_, i) => `<th data-at="${letters(i + 1)}"></th>`).join("");
    return `<div class="sheet-scroll"><table><thead aria-hidden="true"><tr><th></th>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
  }

  function fill(host, { sheets, names }) {
    const kinds = new Set(sheets.flatMap((s) => s.rows.flatMap(([, row]) => Object.values(row).map((x) => x[1][0]))));
    const key = [kinds.has("i") && `<span class="sheet-key in">${tr("入力する値")}</span>`, kinds.has("f") && `<span class="sheet-key fx">${tr("式（押すと中身）")}</span>`].filter(Boolean).join("");
    host.innerHTML = `${key ? `<div class="sheet-keys">${key}</div>` : ""}` + sheets.map((s, i) => `<section><h3>${esc(s.name)}</h3>${table(s, i)}
      ${s.total > s.rows.length ? `<p class="sub">${tr("{0}行のうち、先頭の{1}行", { 0: s.total, 1: s.rows.length })}</p>` : ""}</section>`).join("") + '<div class="sheet-bar" aria-live="polite" hidden></div>';   // at the lower edge, so that the table stays where it is
    const book = { host, sheets, names: Object.fromEntries(Object.entries(names).map(([k, v]) => [k.toLowerCase(), v])), rows: sheets.map((s) => new Map(s.rows)) };
    books.set(host, book);
    const act = (e) => {
      const go = e.target.closest("[data-sheet-go]"), cell = e.target.closest("[data-cell]");
      if (go) return void pick(book, go.dataset.sheetGo, true);
      if (cell && !(e.type === "click" && String(getSelection()))) pick(book, cell.dataset.cell);
    };
    host.addEventListener("click", act);
    host.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.matches("td")) { e.preventDefault(); act(e); } });
  }

  // {sheet, r1, c1, r2, c2} of a match of PART, or null for a word that is not a cell
  function area(book, m, here) {
    if (m[1]) return null;
    if (!m[3]) {
      const at = book.names[m[0].toLowerCase()], found = at && [...at.matchAll(PART)][0];
      return found?.[3] ? area(book, found, here) : null;
    }
    const name = m[2]?.replace(/^'|'$/g, "").replace(/''/g, "'"), sheet = name == null ? here : book.sheets.findIndex((s) => s.name === name);
    if (sheet < 0) return null;
    const [r1, c1] = [+m[4], number(m[3])];
    return { sheet, r1, c1, r2: +(m[6] || r1), c2: m[5] ? number(m[5]) : c1 };
  }

  // What a cell is about, from the words around it: "利用料・単価"
  function about(book, { sheet, r1, c1, r2, c2 }) {
    const rows = book.rows[sheet], words = [];
    if (r1 === r2) for (let c = 1; c < c1; c++) { const x = rows.get(r1)?.[c]; if (x && (x[1] === "t" || x[1] === "h")) { words.push(x[0]); break; } }
    if (c1 === c2) for (let r = r1 - 1; r > 0 && rows.has(r); r--) { const x = rows.get(r)[c1]; if (x?.[1] === "h") { if (!PLAIN.has(x[0])) words.push(x[0]); break; } }
    return words.join("・");
  }

  function pick(book, at, move) {
    const { host } = book, bar = host.querySelector(".sheet-bar"), [sheet, r, c] = at.split(",").map(Number);
    host.querySelectorAll("td.on, td.used").forEach((x) => { x.classList.remove("on", "used"); delete x.dataset.used; });
    const [text, , formula] = book.rows[sheet].get(r)?.[c] || [""];
    const td = host.querySelector(`[data-cell="${at}"]`), used = [], chips = [];
    td?.classList.add("on");
    let html = "", from = 0;
    for (const m of (formula || "").matchAll(PART)) {
      const hit = area(book, m, sheet);
      if (!hit) continue;
      const id = JSON.stringify(hit), n = used.includes(id) ? used.indexOf(id) : used.push(id) - 1, mark = n % COLORS;
      html += `${esc(formula.slice(from, m.index))}<b data-used="${mark}">${esc(m[0].replace(/\$/g, ""))}</b>`;
      from = m.index + m[0].length;
      if (chips.length === n && n < CHIPS) {
        const one = hit.r1 === hit.r2 && hit.c1 === hit.c2, value = one ? book.rows[hit.sheet].get(hit.r1)?.[hit.c1]?.[0] : "";
        const place = `${hit.sheet === sheet ? "" : book.sheets[hit.sheet].name + "!"}${letters(hit.c1)}${hit.r1}${one ? "" : `:${letters(hit.c2)}${hit.r2}`}`;
        chips.push(`<button type="button" class="sheet-chip" data-used="${mark}" data-sheet-go="${hit.sheet},${hit.r1},${hit.c1}"><span>${esc(about(book, hit) || place)}</span>${value ? `<b>${esc(value)}</b>` : ""}</button>`);
      }
      for (const x of host.querySelectorAll(`[data-cell^="${hit.sheet},"]`)) {
        const [, row, col] = x.dataset.cell.split(",").map(Number);
        if (row >= hit.r1 && row <= hit.r2 && col >= hit.c1 && col <= hit.c2 && !x.classList.contains("used")) { x.classList.add("used"); x.dataset.used = mark; }
      }
    }
    bar.hidden = false;
    bar.innerHTML = `<div class="sheet-bar-h"><span class="sheet-at">${letters(c)}${r}</span><b>${esc([about(book, { sheet, r1: r, c1: c, r2: r, c2: c }), text].filter(Boolean).join("  "))}</b></div>
      ${formula ? `<code>${html}${esc(formula.slice(from))}</code>` : ""}${chips.length ? `<div class="sheet-chips">${chips.join("")}</div>` : ""}`;
    td?.scrollIntoView({ block: move ? "center" : "nearest", inline: "nearest" });   // not behind the bar (scroll-margin)
  }

  // spot: [sheet name, row, column]
  function show(host, [name, r, c]) {
    const book = books.get(host), sheet = book?.sheets.findIndex((s) => s.name === name);
    if (sheet >= 0) pick(book, `${sheet},${r},${c}`, true);
  }

  return { fill, show };
})();
