// A document says at its end where its numbers come from (tools/doc_proof.py). Here the numbers in the text open their source,
// and one line under the date tells whether they still agree with it.
const DOC_PROOF = { path: "", refs: [], synced: null };   // synced: what docProofSync just changed, until the document is shown again
const DOC_FACTS_RE = /^<!--[ \t]*doc[ \t]*$/m;

async function docProof(body, path, text) {
  DOC_PROOF.path = path;
  DOC_PROOF.refs = [];
  if (!SERVED || !DOC_FACTS_RE.test(text || "")) return;
  let got;
  try { got = await api("/api/document-proof", { path }); }
  catch (err) { console.warn("Could not compare the numbers", err); return; }
  if (!body.isConnected || DOC_PROOF.path !== path || !(got.used || got.problem)) return;
  DOC_PROOF.refs = got.refs;
  docProofMarks(body, got.refs);
  body.before(docProofPanel(got));
  if (DOC_PROOF.synced?.path === path) docProofSynced(body, DOC_PROOF.synced.changes);
  DOC_PROOF.synced = null;
}

function docProofPanel(got) {
  const checks = got.checks || [], moved = got.refs.filter(r => r.state === "moved").length;
  const loose = got.open.length + (got.values ? 1 : 0), box = document.createElement("details");
  const state = got.bad || loose || checks.length
    ? [checks.length && tr("Excel の確認 {0}件", { 0: checks.length }), got.bad && tr("要確認 {0}件", { 0: got.bad }), loose && tr("出どころなし {0}件", { 0: loose })].filter(Boolean).join("・")
    : tr("{0}件 すべて確認済み", { 0: got.total });
  box.className = "doc-origin no-print";
  box.open = moved > 0;
  box.innerHTML = `<summary>${tr("数字の出どころ")}<span class="ds-tag${got.bad || loose || checks.length ? " warn" : ""}">${state}</span></summary>
    ${got.problem ? `<p class="num-ref-why">${esc(tr(got.problem))}${got.line ? ` (L${got.line})` : ""}</p>` : ""}
    ${checks.length ? `<div class="num-loose"><span>${tr("Excel で要確認になっています")}</span>${checks.map(x => `<span class="ds-tag warn">${esc(x.text)}</span>`).join("")}</div>` : ""}
    ${moved ? `<button type="button" class="ds-btn sm primary" data-origin-sync>${tr("文書の数字を Excel に合わせる")}</button>` : ""}
    ${numberOrigin.rows(got.refs, i => `data-origin-open="${i}"`)}
    ${loose ? `<div class="num-loose"><span>${tr("出どころなし")}</span>${got.open.map(x => `<button type="button" class="ds-tag warn" data-origin-find="${esc(x.text)}">${esc(x.text)}</button>`).join("")}${got.values ? `<span class="ds-tag warn">${tr("図・表の数字 {0}個", { 0: got.values })}</span>` : ""}</div>` : ""}
    ${got.bad || loose ? `<button type="button" class="ds-btn sm" data-origin-ask="${got.bad},${got.open.length + got.values}">${tr("AI に確かめてもらう")}</button>` : ""}`;
  return box;
}

// The numbers that follow an Excel file, written again in their own style. It is saved as an edit, and Undo saves the text before.
async function docProofSync(button) {
  const path = DOC_PROOF.path, save = (old, text) => api("/api/md", { action: "save", path, old, new: text });
  button.disabled = true;
  try {
    const got = await api("/api/document-sync", { path });
    if (!got.changes.length) return void toast(tr("自動では直せません。AI に頼んでください"), "warn");
    await save(got.old, got.new);
    DOC_PROOF.synced = { path, changes: got.changes };
    toast(tr("{0}か所を Excel に合わせました", { 0: got.changes.length }), "ok", { label: tr("元に戻す"), run: async () => {
      try { await save(got.new, got.old); await openDoc(path, { push: false }); } catch (err) { toast(err.message, "warn"); }
    } });
    await openDoc(path, { push: false });
  } catch (err) { toast(err.message, "warn"); }
  finally { button.disabled = false; }
}

// What was changed is marked. The words around it may no longer be true, and that needs a reader.
function docProofSynced(body, changes) {
  const page = numberOrigin.readable(body), squeeze = numberOrigin.squeeze, ranges = [];
  for (const c of changes) {
    const line = squeeze(c.after);
    for (const [from, to] of numberOrigin.find(page, c.new, true)) {   // the same number elsewhere is not meant
      const el = from[0].parentElement, own = squeeze((el.closest("tr") || el.closest("p, li, h1, h2, h3, h4, h5, h6, td, th") || el).textContent);
      if (!line.includes(own) && !own.includes(line)) continue;
      const range = document.createRange();
      range.setStart(...from);
      range.setEnd(to[0], to[1] + 1);
      ranges.push(range);
    }
  }
  if (window.CSS?.highlights && window.Highlight) CSS.highlights.set("num-origin", new Highlight(...ranges));
  drawer.querySelector(".doc-origin").insertAdjacentHTML("beforebegin", `<div class="num-synced no-print"><span>${tr("色を付けた数字を直しました。見出しや結論が今の数字と合うか、読み返してください。")}</span>
    <button type="button" class="ds-btn sm" data-origin-reread>${tr("文章を AI に見直してもらう")}</button></div>`);
}

// Every place in the text where a number with an origin stands becomes a button.
function docProofMarks(body, refs) {
  const page = numberOrigin.readable(body, "style, script, pre, code, a, button, svg, .mermaid, .katex"), byNode = new Map();
  const longest = refs.map((r, n) => [r, n]).filter(([r]) => r.text).sort((a, b) => b[0].text.length - a[0].text.length);   // "合計60万円" before "60万円"
  longest.forEach(([r, n]) => {
    for (const [[node, from], [last, to]] of numberOrigin.find(page, r.text, true)) {
      if (node !== last) continue;
      const spots = byNode.get(node) || byNode.set(node, []).get(node);
      if (!spots.some(s => from <= s.to && s.from <= to)) spots.push({ from, to, n });
    }
  });
  for (const [node, spots] of byNode) {
    if (getComputedStyle(node.parentElement).display.includes("flex")) {   // headings: the pieces of one line stay one item
      const line = document.createElement("span");
      line.className = "doc-num-line";
      node.replaceWith(line);
      line.append(node);
    }
    for (const { from, to, n } of spots.sort((a, b) => b.from - a.from)) {
      node.splitText(to + 1);
      const mark = document.createElement("span"), r = refs[n];
      mark.className = "doc-num" + (numberOrigin.fine(r) ? "" : " bad");
      mark.dataset.originOpen = n;
      mark.tabIndex = 0;
      mark.setAttribute("role", "button");
      mark.title = [numberOrigin.wordsOf(r), numberOrigin.placeOf(r)].filter(Boolean).join("\n");
      const word = node.splitText(from);
      word.replaceWith(mark);
      mark.append(word);
    }
  }
}

// What is handed to others has plain text again (docs-export.js)
function docProofStrip(body) {
  body.querySelectorAll(".doc-num, .doc-num-line").forEach(x => x.replaceWith(...x.childNodes));
  body.normalize();
}

function docProofAct(el) {
  const r = DOC_PROOF.refs[el.dataset.originOpen];
  if (r?.from) return numberOrigin.open(r);
  const box = drawer.querySelector(".doc-origin"), row = box?.querySelectorAll(".num-ref")[el.dataset.originOpen];
  if (!row) return;
  box.open = true;   // a formula or an assumption: its line says all there is
  row.scrollIntoView({ block: "center" });
  row.classList.remove("flash");
  void row.offsetWidth;
  row.classList.add("flash");
}

document.addEventListener("click", (e) => {
  const el = e.target.closest?.("[data-origin-open], [data-origin-find], [data-origin-ask], [data-origin-sync], [data-origin-reread]");
  if (!el || !drawer.contains(el)) return;
  if (el.dataset.originOpen != null) return void docProofAct(el);
  if (el.dataset.originFind != null) {
    const body = drawer.querySelector(".md-body, .sheet-view"), range = body && numberOrigin.rangeOf(body, el.dataset.originFind);
    if (range) numberOrigin.show(body, range);
    return;
  }
  if (el.dataset.originSync != null) return void docProofSync(el);
  if (el.dataset.originReread != null) {
    return void DSUI.chat(tr("資料「{0}」の数字を Excel に合わせて直しました。見出し・結論・比べ方の文が今の数字と合うか読み返し、合わない所を直してください。\n{1}",
      { 0: DOC_PROOF.path.split("/").pop(), 1: DOC_PROOF.path }), { title: tr("数字の出どころ") });
  }
  const [bad, loose] = el.dataset.originAsk.split(","), path = DOC_PROOF.path;
  DSUI.chat(tr("資料「{0}」の数字を材料と照らし合わせて。要確認 {1}件と、出どころのない数字 {2}件を直してください。材料にない数字は「仮定」と書くか、本文から外して。\n{3}",
    { 0: path.split("/").pop(), 1: bad, 2: loose, 3: path }), { title: tr("数字の出どころ") });
});
document.addEventListener("keydown", (e) => {
  const el = e.target.closest?.(".doc-num");
  if (el && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); docProofAct(el); }
});
