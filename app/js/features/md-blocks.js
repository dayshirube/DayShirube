/* Bridge — Markdown のブロック（メモ帳・資料の編集の「書く」で使う。Toast UI Editor の拡張）
 * 素の JS（ビルド不要）。index.html・m.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= 「/」で入れるメニュー・情報パネル・展開・目次 =================
// 保存は Markdown のまま（GitHub・Obsidian と同じ書き方。AI もそのまま読める）:
//   情報パネル  > [!NOTE] ／ [!TIP] ／ [!IMPORTANT] ／ [!WARNING] ／ [!CAUTION]（次の行から本文）
//   展開        > [!EXPAND]- タイトル（次の行から中身。- はたたんだまま、+ は開いた状態で表示）
//   目次        [TOC] だけの行
const MDB_RE = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION|EXPAND)\]([-+]?)[ \t]*/i;
const MDB_LABEL = () => ({ NOTE: tr("情報"), TIP: tr("ヒント"), IMPORTANT: tr("重要"), WARNING: tr("注意"), CAUTION: tr("警告"), EXPAND: tr("詳細") });
const MDB_TOC = /^\s*\[TOC\]\s*$/i;

// Keep the editable Markdown and the rendered view separate.
function mdbDiagram(source) {
  const diagram = document.createElement("ds-diagram");
  diagram.dataset.source = source.replace(/\n$/, "");
  return diagram;
}

// Read-only Markdown also arrives after initial render (lesson answers,
// memo history and split previews). Chat and document widgets mount directly.
function mdbWatchDiagrams() {
  const selector = "pre > code.language-diagram, pre > code[data-language='diagram'], pre.lang-diagram > code";
  function mount(code) {
    if (!code.isConnected || !code.closest(".md-body, .m-md, .toastui-editor-md-preview") ||
        code.closest(".ProseMirror, [contenteditable=true], .chat-md, .m-msg, .cpv, ds-diagram")) return;
    const pre = code.parentElement;
    const diagram = mdbDiagram(code.textContent);
    // Toast UI uses the block ID for incremental edits and synchronized scrolling.
    if (pre.dataset.nodeid) diagram.dataset.nodeid = pre.dataset.nodeid;
    pre.replaceWith(diagram);
  }
  document.querySelectorAll(selector).forEach(mount);
  new MutationObserver((records) => {
    for (const record of records) for (const node of record.addedNodes) {
      if (!(node instanceof HTMLElement) || !node.isConnected) continue;
      if (node.tagName === "CODE" && node.matches(selector)) mount(node);
      else if (node.tagName === "PRE" || node.getElementsByTagName("pre").length) {
        node.querySelectorAll(selector).forEach(mount);
      }
    }
  }).observe(document.body, { childList: true, subtree: true });
}
customElements.whenDefined("ds-diagram").then(mdbWatchDiagrams);

// 読むだけの画面（marked で HTML にしたもの）: パネル・展開・目次にする
function mdbPreview(root) {
  if (!root) return;
  const L = MDB_LABEL();
  root.querySelectorAll("blockquote").forEach((bq) => {
    const p = bq.firstElementChild; if (p?.tagName !== "P") return;
    const t = p.firstChild; if (t?.nodeType !== 3) return;
    const m = t.data.match(MDB_RE); if (!m) return;
    const kind = m[1].toUpperCase(); let rest = t.data.slice(m[0].length);
    const title = rest.split("\n")[0].trim(); rest = rest.slice(rest.split("\n")[0].length).replace(/^\n/, "");
    t.data = rest; if (!rest && p.firstChild === t && t.nextSibling?.tagName === "BR") t.nextSibling.remove();
    if (!p.textContent.trim() && !p.querySelector("img")) p.remove();
    if (kind === "EXPAND") {
      const d = document.createElement("details"); d.className = "mdb-expand"; if (m[2] === "+") d.open = true;
      const s = document.createElement("summary"); s.textContent = title || L.EXPAND; d.append(s, ...bq.childNodes); bq.replaceWith(d);
    } else { bq.classList.add("mdb-panel", "mdb-" + kind.toLowerCase()); bq.dataset.label = title || L[kind]; }
  });
  const tocs = [...root.querySelectorAll("p")].filter((p) => MDB_TOC.test(p.textContent) && !p.children.length); if (!tocs.length) return;
  const hs = [...root.querySelectorAll("h1, h2, h3, h4")];
  tocs.forEach((p) => p.replaceWith(mdbTocEl(hs.map((h) => ({ level: +h.tagName[1], text: h.textContent, el: h })))));
}
// 目次の部品（見出しを押すとそこへ動く。# のリンクは画面の切り替えに使っているので使わない）
function mdbTocEl(items) {
  const nav = document.createElement("nav"); nav.className = "mdb-toc"; nav.contentEditable = "false";
  const top = Math.min(...items.map((x) => x.level), 9);
  nav.innerHTML = `<b>${tr("目次")}</b>` + (items.length ? `<ul>${items.map((x, i) => `<li style="margin-left:${(x.level - top) * 14}px"><button type="button" data-mdb-toc="${i}">${esc(x.text)}</button></li>`).join("")}</ul>` : `<p class="sub">${tr("見出しを書くと、ここに並びます")}</p>`);
  nav.addEventListener("mousedown", (e) => e.preventDefault());
  nav.addEventListener("click", (e) => { const b = e.target.closest("[data-mdb-toc]"); if (!b) return; e.preventDefault(); const it = items[+b.dataset.mdbToc]; const el = typeof it.el === "function" ? it.el() : it.el; el?.scrollIntoView({ behavior: "smooth", block: "start" }); });
  return nav;
}

// Toast UI Editor に付ける。const mb = mdbCreate(); new toastui.Editor({ plugins: [mb.plugin] }); mb.attach(ed, el)
function mdbCreate(opts = {}) {   // opts.items(S): 「/」のメニューに足す項目（memo-refs.js の「タスクにする」など）
  const S = { view: null, ed: null, el: null, menu: null, q: null, act: 0, items: [], ctx: null };

  function plugin(ctx) {
    S.ctx = ctx; const { Plugin } = ctx.pmState; const { Decoration, DecorationSet } = ctx.pmView;
    const pm = new Plugin({
      props: {
        decorations(state) {
          const L = MDB_LABEL(); const decos = []; const heads = [];
          state.doc.descendants((n, pos) => { if (n.type.name === "heading") heads.push({ level: n.attrs.level, text: n.textContent, pos }); return true; });
          state.doc.descendants((n, pos) => {
            if (n.type.name === "codeBlock" && n.attrs.language === "diagram" && customElements.get("ds-diagram")) {
              const source = n.textContent;
              decos.push(Decoration.widget(pos + n.nodeSize, () => mdbDiagram(source), {
                key: "diagram:" + source, side: -1, ignoreSelection: true, stopEvent: () => true,
              }));
              return false;
            }
            if (n.type.name === "blockQuote") {
              const p = n.firstChild; const m = p?.type.name === "paragraph" && p.textContent.match(MDB_RE); if (!m) return true;
              const kind = m[1].toUpperCase(); const ps = pos + 1;
              decos.push(Decoration.node(pos, pos + n.nodeSize, { class: kind === "EXPAND" ? "mdb-expand" : `mdb-panel mdb-${kind.toLowerCase()}` }));
              const title = p.textContent.slice(m[0].length).trim();
              decos.push(Decoration.node(ps, ps + p.nodeSize, { class: kind === "EXPAND" ? "mdb-sum" : "mdb-head", "data-label": kind === "EXPAND" ? L.EXPAND : title || L[kind] }));
              decos.push(Decoration.inline(ps + 1, ps + 1 + m[0].length, { class: "mdb-mark" }));   // [!NOTE] の記号は隠す（文字は残る）
              return true;
            }
            if (n.type.name === "paragraph" && MDB_TOC.test(n.textContent)) {
              decos.push(Decoration.node(pos, pos + n.nodeSize, { class: "mdb-toc-src" }));
              const key = "toc:" + heads.map((h) => h.level + h.text).join("|");
              decos.push(Decoration.widget(pos + n.nodeSize, () => mdbTocEl(heads.map((h) => ({ level: h.level, text: h.text, el: () => { const d = S.view?.nodeDOM(h.pos); return d instanceof Element ? d : null; } }))), { key, side: -1, ignoreSelection: true }));
              return false;
            }
            return n.type.name !== "paragraph";
          });
          return DecorationSet.create(state.doc, decos);
        },
      },
      view(v) { S.view = v; return { update: (vv, prev) => { S.view = vv; slashCheck(vv, prev); } }; },
    });
    return { wysiwygPlugins: [() => pm] };
  }

  // ---- 「/」のメニュー ----
  const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  const panel = (k, color) => ({ k: "panel-" + k, icon: `<i class="mdb-dot mdb-${k.toLowerCase()}"></i>`, run: () => insertBlocks((sch) => [sch.nodes.blockQuote.create(null, [para(sch, `[!${k}]`), para(sch, "")])], [0, 1]) });
  const ITEMS = () => [
    { k: "h1", label: tr("見出し1"), keys: "h1 heading みだし midashi", icon: "H1", run: () => S.ed.exec("heading", { level: 1 }) },
    { k: "h2", label: tr("見出し2"), keys: "h2 heading みだし midashi", icon: "H2", run: () => S.ed.exec("heading", { level: 2 }) },
    { k: "h3", label: tr("見出し3"), keys: "h3 heading みだし midashi", icon: "H3", run: () => S.ed.exec("heading", { level: 3 }) },
    { k: "ul", label: tr("箇条書き"), keys: "list bullet ul かじょうがき", icon: svg("M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"), run: () => S.ed.exec("bulletList") },
    { k: "ol", label: tr("番号付き"), keys: "list number ol ばんごう", icon: svg("M10 6h10M10 12h10M10 18h10M4 5h1v4M4 9h2"), run: () => S.ed.exec("orderedList") },
    { k: "todo", label: tr("チェックリスト"), keys: "todo task check ちぇっく", icon: svg("M4 6l2 2 3-3M12 7h8M4 15l2 2 3-3M12 16h8"), run: () => S.ed.exec("taskList") },
    { k: "table", label: tr("表"), keys: "table ひょう hyou", icon: svg("M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM4 9.5h16M4 14.5h16M10 4v16"), run: () => S.ed.exec("addTable", { rowCount: 3, columnCount: 3 }) },
    { ...panel("NOTE"), label: tr("情報パネル"), keys: "info note panel じょうほう ぱねる" },
    { ...panel("TIP"), label: tr("ヒントのパネル"), keys: "tip success panel ひんと ぱねる" },
    { ...panel("WARNING"), label: tr("注意のパネル"), keys: "warning panel ちゅうい ぱねる" },
    { ...panel("CAUTION"), label: tr("警告のパネル"), keys: "error caution panel けいこく ぱねる" },
    { k: "expand", label: tr("展開（たたむ）"), keys: "expand toggle details てんかい たたむ", icon: svg("M9 6l6 6-6 6"), run: () => insertBlocks((sch) => [sch.nodes.blockQuote.create(null, [para(sch, `[!EXPAND]- ${tr("詳細")}`), para(sch, "")])], [0, 1]) },
    { k: "toc", label: tr("目次"), keys: "toc contents もくじ mokuji", icon: svg("M4 6h16M8 12h12M8 18h12M4 12h.01M4 18h.01"), run: () => insertBlocks((sch) => [para(sch, "[TOC]"), para(sch, "")], [1]) },
    // ==text== (md-mark.js): type the words between the marks
    { k: "mark", label: tr("マーカー"), keys: "mark highlight まーかー けいこう", icon: svg("M9 15l-3 3h4l1.5-1.5M9 15l6.5-6.5 3 3L12 18M9 15l3 3M4 21h16"), run: () => { const v = S.view; const t = v.state.tr.insertText("===="); v.dispatch(t.setSelection(S.ctx.pmState.TextSelection.create(t.doc, t.selection.from - 2))); v.focus(); } },
    { k: "quote", label: tr("引用"), keys: "quote いんよう", icon: svg("M7 7h4v6H7zM13 7h4v6h-4zM8 13l-1 4M14 13l-1 4"), run: () => S.ed.exec("blockQuote") },
    { k: "code", label: tr("コード"), keys: "code こーど", icon: svg("M8 8l-4 4 4 4M16 8l4 4-4 4"), run: () => S.ed.exec("codeBlock") },
    { k: "hr", label: tr("区切り線"), keys: "hr divider line くぎり", icon: svg("M4 12h16"), run: () => S.ed.exec("thematicBreak") },
    ...(opts.items?.(S) || []),
    { k: "date", label: tr("今日の日付"), keys: "date today ひづけ きょう", icon: svg("M5 6h14v14H5zM5 10h14M9 4v4M15 4v4"), run: () => { const d = new Date(); S.ed.insertText(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`); } },
  ];
  const para = (sch, text) => sch.nodes.paragraph.create(null, text ? sch.text(text) : null);
  // 今の段落（空なら置き換え、文字があればその下）にブロックを入れ、path の位置（[何番目, 子の何番目]）にカーソルを置く
  function insertBlocks(make, path) {
    const v = S.view; const st = v.state; const $f = st.selection.$from; const d = 1;   // いちばん外の段の下に入れる
    const top = $f.node(d); const at = $f.before(d), end = $f.after(d);
    const nodes = make(st.schema); const empty = top.type.name === "paragraph" && !top.content.size;
    if (end >= st.doc.content.size && nodes[nodes.length - 1].type.name !== "paragraph") nodes.push(para(st.schema, ""));   // 文書の最後なら、下に書ける段落も足す
    let t = empty ? st.tr.replaceWith(at, end, nodes) : st.tr.insert(end, nodes);
    let pos = empty ? at : end; for (let i = 0; i < path[0]; i++) pos += nodes[i].nodeSize;
    if (path.length > 1) { pos += 1; const n = nodes[path[0]]; for (let i = 0; i < path[1]; i++) pos += n.child(i).nodeSize; }
    t = t.setSelection(S.ctx.pmState.TextSelection.near(t.doc.resolve(pos + 1)));
    v.dispatch(t.scrollIntoView()); v.focus();
  }
  function slashCheck(v, prev) {
    const sel = v.state.selection;
    if (!sel.empty || !v.hasFocus()) { if (S.q != null && !S.menu?.contains(document.activeElement)) close(); return; }
    const $f = sel.$from; if (!$f.parent.isTextblock || $f.parent.type.name === "codeBlock") { close(); return; }
    const before = $f.parent.textBetween(0, $f.parentOffset, "\n", "￼");
    const m = before.match(/(?:^|\s)[/／・]([^\s/／・]{0,20})$/);
    if (!m) { close(); return; }
    if (S.q == null && prev && prev.doc.eq(v.state.doc)) return;   // カーソルを動かしただけでは開かない
    const q = m[1].toLowerCase(); const items = ITEMS().filter((x) => !q || (x.label + " " + x.keys).toLowerCase().includes(q));
    if (!items.length) { close(); return; }
    S.from = $f.pos - m[1].length - 1; S.to = $f.pos;
    if (S.q !== q) S.act = 0; S.q = q; S.items = items; draw();
  }
  function draw() {
    if (!S.menu) {
      S.menu = document.createElement("div"); S.menu.className = "mdb-menu"; S.menu.setAttribute("role", "listbox"); document.body.appendChild(S.menu);
      S.menu.addEventListener("mousedown", (e) => e.preventDefault());
      S.menu.addEventListener("click", (e) => { const b = e.target.closest("[data-mdb-i]"); if (b) pick(+b.dataset.mdbI); });
    }
    S.menu.innerHTML = S.items.map((x, i) => `<button type="button" role="option" class="${i === S.act ? "on" : ""}" aria-selected="${i === S.act}" data-mdb-i="${i}"><span class="mdb-ic">${x.icon}</span>${esc(x.label)}</button>`).join("");
    S.menu.hidden = false;
    const c = S.view.coordsAtPos(S.from); const h = S.menu.offsetHeight, w = S.menu.offsetWidth;
    S.menu.style.left = Math.max(8, Math.min(c.left, innerWidth - w - 8)) + "px";
    S.menu.style.top = (c.bottom + 6 + h > innerHeight && c.top - h - 6 > 0 ? c.top - h - 6 : c.bottom + 6) + "px";
    S.menu.querySelector(".on")?.scrollIntoView({ block: "nearest" });
  }
  function close() { S.q = null; if (S.menu) S.menu.hidden = true; }
  function pick(i) {
    const it = S.items[i]; if (!it) return; const v = S.view; close();
    v.dispatch(v.state.tr.delete(S.from, S.to)); it.run(); v.focus();
  }
  function onKey(e) {
    if (S.q == null || e.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { S.act = (S.act + (e.key === "ArrowDown" ? 1 : -1) + S.items.length) % S.items.length; draw(); }
    else if (e.key === "Enter" || e.key === "Tab") pick(S.act);
    else if (e.key === "Escape") close();
    else return;
    e.preventDefault(); e.stopPropagation();
  }

  return {
    plugin,
    attach(ed, el) {
      S.ed = ed; S.el = el;
      el.addEventListener("keydown", onKey, true);
      el.addEventListener("focusout", () => setTimeout(() => { if (!S.view?.hasFocus()) close(); }, 150));
      window.addEventListener("resize", close); document.addEventListener("scroll", () => S.q != null && draw(), true);
    },
  };
}
