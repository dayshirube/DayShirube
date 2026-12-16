/* Bridge — Markdown の表（メモ帳・資料の編集の「書く」で使う。Toast UI Editor の拡張）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= 列幅・表の操作バー・Tab で行を足す・タブ区切りの貼り付け =================
// 列幅は Markdown の区切り行の「-」の数の比で残す（| --- | --------- | なら 1:3）。全部同じ数なら幅の指定なし（自動）。
// 保存は Markdown のまま。AI も Markdown の画面（marked）も同じ約束で読む。

// 区切り行（| :-- | ---: |）なら、列ごとの { n: - の数, l: 左の :, r: 右の : } を返す
function mdtSep(line) {
  const t = line.trim(); if (!/^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/.test(t) || !t.includes("-")) return null;
  const cells = t.replace(/^\|/, "").replace(/\|$/, "").split("|").map((s) => s.trim());
  if (!cells.length || cells.some((c) => !/^:?-+:?$/.test(c))) return null;
  return cells.map((c) => ({ n: c.replace(/:/g, "").length, l: c.startsWith(":"), r: c.endsWith(":") }));
}
// 本文の中の表（コードブロックの外）を順に。{ line: 区切り行の行番号, sep, w: 幅の比（指定なしは null） }
function mdtTables(md) {
  const lines = String(md || "").split("\n"); const out = []; let fence = null;
  lines.forEach((ln, i) => {
    const f = ln.match(/^\s*(`{3,}|~{3,})/);
    if (f) { if (!fence) fence = f[1][0]; else if (f[1][0] === fence) fence = null; return; }
    if (fence || i === 0 || !lines[i - 1].includes("|")) return;
    const sep = mdtSep(ln); if (!sep) return;
    const w = sep.every((c) => c.n === sep[0].n) ? null : sep.map((c) => c.n);
    out.push({ line: i, sep, w });
  });
  return out;
}
// 幅の比 → 区切り行の「-」の数（合計およそ 40、1列は 3 以上）。もとから整数（読み込んだまま）なら変えない
function mdtDashes(w) {
  if (w.every((x) => Number.isInteger(x) && x >= 3)) return w;
  const sum = w.reduce((a, b) => a + b, 0) || 1;
  const d = w.map((x) => Math.max(3, Math.round((x / sum) * 40)));
  if (d.every((x) => x === d[0])) d[d.length - 1] += 1;   // 全部同じ数は「指定なし」と読むので、わずかにずらす
  return d;
}
// Markdown の区切り行を、表ごとの幅（null は指定なし）で書き直す
function mdtWrite(md, list) {
  const lines = String(md || "").split("\n");
  mdtTables(md).forEach((t, k) => {
    let w = list[k]; if (!w) return;
    w = mdtFit(w, t.sep.length); const d = mdtDashes(w);
    lines[t.line] = "| " + t.sep.map((c, i) => (c.l ? ":" : "") + "-".repeat(d[i]) + (c.r ? ":" : "")).join(" | ") + " |";
  });
  return lines.join("\n");
}
// 列の数が変わったとき（列を足す・消す）に幅の数をそろえる
function mdtFit(w, n) {
  if (w.length === n) return w;
  const avg = w.reduce((a, b) => a + b, 0) / w.length;
  return w.length > n ? w.slice(0, n) : w.concat(Array(n - w.length).fill(avg));
}
const mdtPct = (w) => { const s = w.reduce((a, b) => a + b, 0) || 1; return w.map((x) => (x / s) * 100); };

// 読むだけの画面（marked で HTML にしたもの）の表に、本文の幅を当てる
function mdtPreview(root, md) {
  if (!root) return;
  const ws = mdtTables(md).map((t) => t.w); const tables = root.querySelectorAll("table");
  tables.forEach((tb, k) => {
    const w = ws[k]; const row = tb.rows[0]; if (!w || !row) return;
    const p = mdtPct(mdtFit(w, row.cells.length));
    tb.classList.add("mdt-sized"); [...row.cells].forEach((c, i) => { c.style.width = p[i].toFixed(1) + "%"; });
  });
}

// タブ区切り（Excel・スプレッドシートの文字だけのコピー）→ 2行以上・2列以上なら行の配列。ちがえば null
function mdtTsv(text) {
  const s = String(text || "").replace(/\r\n?/g, "\n").replace(/\n+$/, ""); if (!s.includes("\t") || !s.includes("\n")) return null;
  const rows = [[]]; let cell = "", q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; continue; }
    if (ch === '"' && cell === "") q = true;
    else if (ch === "\t") { rows[rows.length - 1].push(cell); cell = ""; }
    else if (ch === "\n") { rows[rows.length - 1].push(cell); cell = ""; rows.push([]); }
    else cell += ch;
  }
  rows[rows.length - 1].push(cell);
  const n = rows[0].length; if (n < 2 || rows.length < 2 || rows.some((r) => r.length !== n)) return null;
  return rows;
}
// Escape existing backslashes as well as separators, once, before joining cells.
function mdtEscapeCell(value, lineBreak) {
  return String(value).replace(/\r\n?|\n|[\\|]/g, ch => ch === "\\" || ch === "|" ? "\\" + ch : lineBreak);
}
const mdtCellMd = (c) => mdtEscapeCell(c.trim(), "<br>") || " ";
function mdtTsvMd(rows) {
  const line = (r) => "| " + r.map(mdtCellMd).join(" | ") + " |";
  return [line(rows[0]), "| " + rows[0].map(() => "---").join(" | ") + " |", ...rows.slice(1).map(line)].join("\n");
}
const mdtTsvHtml = (rows) => "<table>" + rows.map((r) => "<tr>" + r.map((c) => `<td>${esc(c.trim()).replace(/\n/g, "<br>")}</td>`).join("") + "</tr>").join("") + "</table>";

// Markdown の欄（textarea）にタブ区切りを貼ったら表にする
function mdtPasteTextarea(e) {
  const ta = e.target; const rows = mdtTsv(e.clipboardData?.getData("text/plain")); if (!rows) return false;
  e.preventDefault();
  const a = ta.selectionStart, b = ta.selectionEnd, v = ta.value;
  const pre = a > 0 && v[a - 1] !== "\n" ? "\n\n" : a > 1 && v[a - 2] !== "\n" ? "\n" : "";
  const t = pre + mdtTsvMd(rows) + "\n";
  ta.setRangeText(t, a, b, "end"); ta.dispatchEvent(new Event("input", { bubbles: true }));
  return true;
}

// Toast UI Editor に付ける。const mt = mdtCreate(); new toastui.Editor({ plugins: [mt.plugin] }); mt.attach(ed, el, onChange)
// 読み書きは mt.load(md) と mt.markdown()（ed.setMarkdown / getMarkdown の代わり。列幅を区切り行に残す）
function mdtCreate() {
  const S = { view: null, ed: null, el: null, key: null, pending: null, bar: null, drag: null, onChange: () => {} };
  const tablesIn = (doc) => { const a = []; doc.descendants((n, pos) => { if (n.type.name === "table") { a.push({ n, pos }); return false; } return true; }); return a; };
  const widthsOf = (state) => { const st = S.key.getState(state) || []; return tablesIn(state.doc).map(({ pos }) => st.find((x) => x.pos === pos)?.w || null); };

  function plugin(ctx) {
    const { Plugin, PluginKey } = ctx.pmState; const { Decoration, DecorationSet } = ctx.pmView;
    S.key = new PluginKey("mdtWidths"); S.Sel = ctx.pmState.TextSelection;
    const pm = new Plugin({
      key: S.key,
      state: {
        init: () => [],
        apply(tr, v, _old, ns) {
          const m = tr.getMeta(S.key);
          if (m?.all) { const ts = tablesIn(ns.doc); return m.all.map((w, k) => (w && ts[k] ? { pos: ts[k].pos, w } : null)).filter(Boolean); }
          if (m?.set) v = v.filter((x) => x.pos !== m.set.pos).concat([m.set]);
          if (!tr.docChanged) return v;
          return v.map((x) => { const r = tr.mapping.mapResult(x.pos, 1); return r.deleted ? null : { pos: r.pos, w: x.w }; }).filter((x) => x && ns.doc.nodeAt(x.pos)?.type.name === "table");
        },
      },
      props: {
        decorations(state) {
          const decos = [];
          for (const { pos, w } of S.key.getState(state)) {
            const tb = state.doc.nodeAt(pos); const head = tb?.firstChild; const row = head?.firstChild; if (!row) continue;
            const p = mdtPct(mdtFit(w, row.childCount));
            decos.push(Decoration.node(pos, pos + tb.nodeSize, { class: "mdt-sized" }));
            let cp = pos + 3; row.forEach((cell, _o, i) => { decos.push(Decoration.node(cp, cp + cell.nodeSize, { style: `width:${p[i].toFixed(1)}%` })); cp += cell.nodeSize; });
          }
          const $f = state.selection.$from;   // カーソルのある表（境目を見せる。指で動かすときの目印）
          for (let d = $f.depth; d > 0; d--) if ($f.node(d).type.name === "table") { const tp = $f.before(d); decos.push(Decoration.node(tp, tp + $f.node(d).nodeSize, { class: "mdt-cur" })); break; }
          return DecorationSet.create(state.doc, decos);
        },
      },
      view(v) { S.view = v; return { update: (vv) => { S.view = vv; barUpdate(); } }; },
    });
    return { wysiwygPlugins: [() => pm] };
  }

  // 最後のセルで Tab → 行を足して、その先頭のセルへ（Toast UI の Tab は表の外へ出るので、その手前で受ける）
  function onKey(ev) {
    const view = S.view; if (!view || ev.key !== "Tab" || ev.shiftKey || ev.isComposing || !view.hasFocus()) return;
    try { view.domObserver?.flush(); } catch {}   // クリック直後は、選択がまだエディタに届いていないことがある
    const $f = view.state.selection.$from; let d = $f.depth; while (d > 0 && !/^table(Head|Body)Cell$/.test($f.node(d).type.name)) d--;
    if (!d) return;
    const table = $f.node(d - 3), section = $f.node(d - 2), row = $f.node(d - 1);
    if (section !== table.lastChild || row !== section.lastChild || $f.index(d - 1) !== row.childCount - 1) return;
    const tpos = $f.before(d - 3);
    ev.preventDefault(); ev.stopPropagation(); S.ed.exec("addRowToDown");
    const st = view.state; const tb = st.doc.nodeAt(tpos); if (tb?.type.name !== "table") return;
    const sec = tb.lastChild; const rp = tpos + 1 + tb.content.size - sec.nodeSize + 1 + sec.content.size - sec.lastChild.nodeSize;   // 最後の行の位置
    view.dispatch(st.tr.setSelection(S.Sel.near(st.doc.resolve(rp + 3))));
  }

  // タブ区切りの文字だけ（HTML の表がない）を表の外に貼ったら、HTML の表にして貼り直す（Toast UI が表に変える）
  function onPaste(ev) {
    const view = S.view; if (!view || !view.dom.contains(ev.target)) return;
    if (/<table/i.test(ev.clipboardData?.getData("text/html") || "")) return;
    const rows = mdtTsv(ev.clipboardData?.getData("text/plain")); if (!rows) return;
    try { view.domObserver?.flush(); } catch {}
    const $f = view.state.selection.$from; for (let d = $f.depth; d > 0; d--) if ($f.node(d).type.name === "table") return;
    ev.preventDefault(); ev.stopPropagation();
    const dt = new DataTransfer(); dt.setData("text/html", mdtTsvHtml(rows)); dt.setData("text/plain", "");
    view.dom.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  }

  // ---- 表の操作バー（表の中にカーソルがあるとき、表の上に出す） ----
  const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  const BAR = [
    ["addRowToUp", tr("上に行を足す"), svg("M4 14h16v6H4zM12 3v7M8.5 6.5h7")],
    ["addRowToDown", tr("下に行を足す"), svg("M4 4h16v6H4zM12 14v7M8.5 17.5h7")],
    ["addColumnToLeft", tr("左に列を足す"), svg("M14 4h6v16h-6zM3 12h7M6.5 8.5v7")],
    ["addColumnToRight", tr("右に列を足す"), svg("M4 4h6v16H4zM14 12h7M17.5 8.5v7")], "|",
    ["removeRow", tr("この行を消す"), svg("M4 9h16v6H4zM9 12h6")],
    ["removeColumn", tr("この列を消す"), svg("M9 4h6v16H9zM12 9v6")], "|",
    ["left", tr("左にそろえる"), svg("M4 6h16M4 10h10M4 14h16M4 18h10")],
    ["center", tr("中央にそろえる"), svg("M4 6h16M7 10h10M4 14h16M7 18h10")],
    ["right", tr("右にそろえる"), svg("M4 6h16M10 10h10M4 14h16M10 18h10")], "|",
    ["removeTable", tr("表を消す"), typeof I !== "undefined" && I.trash ? I.trash : svg("M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3")],
  ];
  function barMake() {
    const b = document.createElement("div"); b.className = "mdt-bar"; b.hidden = true; b.setAttribute("role", "toolbar"); b.setAttribute("aria-label", tr("表"));
    const ALIGN = ["left", "center", "right"];   // 揃えは指の画面では省く（幅が足りない。md-table.css）
    b.innerHTML = BAR.map((x, i) => x === "|" ? `<span class="mdt-sep${ALIGN.includes(BAR[i - 1]?.[0]) ? " mdt-align" : ""}"></span>` : `<button type="button"${ALIGN.includes(x[0]) ? ' class="mdt-align"' : ""} data-mdt="${x[0]}" title="${x[1]}" aria-label="${x[1]}">${x[2]}</button>`).join("");
    b.addEventListener("pointerdown", (e) => e.preventDefault()); b.addEventListener("mousedown", (e) => e.preventDefault());   // 本文のカーソルを外さない
    b.addEventListener("click", (e) => {
      const k = e.target.closest("[data-mdt]")?.dataset.mdt; if (!k) return;
      if (["left", "center", "right"].includes(k)) S.ed.exec("alignColumn", { align: k }); else S.ed.exec(k);
      S.view?.focus();
    });
    return b;
  }
  function curTable() {
    const v = S.view; if (!v) return null; const $f = v.state.selection.$from;
    for (let d = $f.depth; d > 0; d--) if ($f.node(d).type.name === "table") { const dom = v.nodeDOM($f.before(d)); return dom instanceof HTMLElement ? dom : null; }
    return null;
  }
  function barUpdate() {
    const b = S.bar; if (!b || !S.el) return;
    const tb = S.view?.hasFocus() || b.contains(document.activeElement) ? curTable() : null;
    if (!tb || S.drag) { b.hidden = true; return; }
    b.hidden = false;
    const host = S.el.getBoundingClientRect(), r = tb.getBoundingClientRect();
    b.style.left = Math.max(0, r.right - host.left - b.offsetWidth) + "px";   // 右寄せ（表の上の行の書き出しを隠さない）
    b.style.top = Math.max(0, r.top - host.top - b.offsetHeight - 6) + "px";
  }

  // ---- 列幅のドラッグ（セルの右の境目。マウスも指も pointer で受ける） ----
  const edgeW = (e) => (e.pointerType === "mouse" ? 5 : 14);   // 指はつかみやすく広めに
  function edgeAt(e) {
    const cell = e.target instanceof Element && e.target.closest(".toastui-editor-ww-container td, .toastui-editor-ww-container th"); if (!cell) return null;
    const r = cell.getBoundingClientRect(); const near = e.clientX - r.right;
    const row = cell.parentElement; let i = [...row.children].indexOf(cell);
    if (Math.abs(near) > edgeW(e)) { if (e.pointerType === "mouse" || i <= 0 || e.clientX - r.left > edgeW(e)) return null; i -= 1; }   // 指はセルの左の境目でも
    if (i < 0 || i >= row.children.length - 1) return null;   // いちばん右の境目は動かさない（幅は表の中の配分）
    return { i, table: cell.closest("table") };
  }
  function tablePos(tbEl) { for (const { pos } of tablesIn(S.view.state.doc)) if (S.view.nodeDOM(pos) === tbEl) return pos; return null; }
  function onMove(e) {
    if (S.drag) {
      if (e.pointerId !== S.drag.id) return;
      const g = S.drag; const dx = ((e.clientX - g.x) / g.tw) * 100;
      const w = g.w.slice(); const min = 4; const d = Math.max(min - w[g.i], Math.min(w[g.i + 1] - min, dx));
      w[g.i] += d; w[g.i + 1] -= d;
      S.view.dispatch(S.view.state.tr.setMeta(S.key, { set: { pos: g.pos, w } }));
      e.preventDefault(); return;
    }
    if (e.pointerType === "mouse") S.el.classList.toggle("mdt-resizing", !!edgeAt(e));
  }
  function onDown(e) {
    if (e.button !== 0 || S.drag) return; const h = edgeAt(e); if (!h) return;
    if (e.pointerType !== "mouse" && !h.table.classList.contains("mdt-cur")) return;   // 指は、カーソルのある表だけ（スクロールの邪魔をしない）
    const pos = tablePos(h.table); if (pos == null) return;
    e.preventDefault(); e.stopPropagation();
    const st = (S.key.getState(S.view.state) || []).find((x) => x.pos === pos);
    const cells = [...h.table.rows[0].cells]; const tw = h.table.getBoundingClientRect().width || 1;
    const w = st ? mdtPct(mdtFit(st.w, cells.length)) : cells.map((c) => (c.getBoundingClientRect().width / tw) * 100);
    S.drag = { id: e.pointerId, pos, i: h.i, x: e.clientX, w, tw }; S.el.classList.add("mdt-dragging"); barUpdate();
    const up = (ev) => {
      if (ev.pointerId !== S.drag?.id) return;
      document.removeEventListener("pointermove", onMove, true); document.removeEventListener("pointerup", up, true); document.removeEventListener("pointercancel", up, true);
      S.drag = null; S.el.classList.remove("mdt-dragging", "mdt-resizing"); S.onChange(); barUpdate();
    };
    document.addEventListener("pointermove", onMove, true); document.addEventListener("pointerup", up, true); document.addEventListener("pointercancel", up, true);
  }
  const stopTouchScroll = (e) => { if (S.drag) e.preventDefault(); };   // 指で動かしている間は画面を動かさない

  return {
    plugin,
    attach(ed, el, onChange) {
      S.ed = ed; S.el = el; S.onChange = onChange || (() => {});
      el.classList.add("mdt-host"); S.bar = barMake(); el.appendChild(S.bar);
      el.addEventListener("pointermove", onMove); el.addEventListener("pointerdown", onDown, true); el.addEventListener("touchmove", stopTouchScroll, { passive: false, capture: true }); el.addEventListener("keydown", onKey, true); el.addEventListener("paste", onPaste, true);
      el.addEventListener("focusout", () => setTimeout(barUpdate)); window.addEventListener("resize", barUpdate); el.addEventListener("scroll", barUpdate, true);   // スマホはエディタの中がスクロールする
      ed.on("changeMode", (mode) => {   // 「書く」⇄「Markdown」で幅を引き継ぐ（Toast UI の変換は - の数を 3 にそろえる）
        if (mode === "markdown" && S.view) { const list = widthsOf(S.view.state); if (list.some(Boolean)) S.ed.setMarkdown(mdtWrite(S.ed.getMarkdown(), list), false); }
        else if (mode === "wysiwyg" && S.view) { const all = mdtTables(S.ed.mdEditor?.getMarkdown?.() || "").map((t) => t.w); S.view.dispatch(S.view.state.tr.setMeta(S.key, { all })); }
      });
      const ta = el.querySelector(".toastui-editor-md-container"); if (ta) ta.addEventListener("paste", (e) => {   // Toast UI の Markdown 欄
        if (/<table/i.test(e.clipboardData?.getData("text/html") || "")) return;
        const rows = mdtTsv(e.clipboardData?.getData("text/plain")); if (!rows) return;
        e.preventDefault(); e.stopPropagation(); ed.replaceSelection("\n" + mdtTsvMd(rows) + "\n");
      }, true);
    },
    exitTable() {   // カーソルが表の中なら、表のすぐ下に空の段落を作って移る（表の中に表は作れないので）
      const v = S.view; if (!v || !S.ed.isWysiwygMode()) return false; const $f = v.state.selection.$from;
      for (let d = $f.depth; d > 0; d--) if ($f.node(d).type.name === "table") {
        const at = $f.after(d); const tr = v.state.tr.insert(at, v.state.schema.nodes.paragraph.create());
        v.dispatch(tr.setSelection(S.Sel.near(tr.doc.resolve(at + 1)))); return true;
      }
      return false;
    },
    load(md) {   // ed.setMarkdown の代わり（区切り行の幅を読み込む）
      S.pending = mdtTables(md).map((t) => t.w);
      try { S.ed.setMarkdown(md, false); } finally { const all = S.pending; S.pending = null; if (S.view && S.ed.isWysiwygMode()) S.view.dispatch(S.view.state.tr.setMeta(S.key, { all })); }
    },
    markdown() {   // ed.getMarkdown の代わり（幅を区切り行に書く）
      const md = S.ed.getMarkdown();
      if (!S.ed.isWysiwygMode()) return md;   // Markdown の記号で書いているときは、書いたままの - の数が幅
      const list = S.pending || (S.view ? widthsOf(S.view.state) : []);
      return list.some(Boolean) ? mdtWrite(md, list) : md;
    },
  };
}
