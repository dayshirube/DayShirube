/* Bridge — メモ帳のページの階層と [[リンク]]（memo.js から呼ぶ）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= ページの階層（front matter の parent）・パンくず・子ページ・リンク元・[[タイトル]] のリンク =================
const MEMO_FOLD = "focus-memo-fold";   // たたんだ親ページの id（この端末に覚える）
const memoFolded = () => { try { return new Set(JSON.parse(localStorage.getItem(MEMO_FOLD) || "[]")); } catch { return new Set(); } };
const memoPages = () => (MEMO.list || []).filter((m) => !m.source);
const memoById = (id) => memoPages().find((m) => m.id === id);
const memoNorm = (t) => String(t || "").trim().toLowerCase();
const memoByTitle = (t) => memoPages().find((m) => memoNorm(m.title) === memoNorm(t));
function memoKids(id) { return memoPages().filter((m) => m.parent === id).sort((a, b) => a.id.localeCompare(b.id)); }
function memoAncestors(id) { const out = [], seen = new Set(); let p = memoById(id)?.parent; while (p && !seen.has(p)) { seen.add(p); const m = memoById(p); if (!m) break; out.unshift(m); p = m.parent; } return out; }
function memoDescIds(id) { const out = new Set(), st = [id]; while (st.length) { const x = st.pop(); for (const k of memoKids(x)) if (!out.has(k.id)) { out.add(k.id); st.push(k.id); } } return out; }

function memoPageMenu(m) {
  const id = esc(m.id);
  const menuId = "memo-page-menu-" + id;
  const label = esc(tr("{0}のページ操作", { 0: m.title }));
  return `<button type="button" class="icon-btn memo-page-more" popovertarget="${menuId}" aria-label="${label}" title="${label}">${I.ellipsis}</button>
    <div class="memo-page-menu" id="${menuId}" popover aria-label="${label}">
      <button type="button" class="chat-pick-opt" data-memo-child="${id}" autofocus>${I.plus}<b>${tr("子ページを作る")}</b></button>
    </div>`;
}

// 一覧: いちばん上のページは日付ごと、子ページは親の下に字下げしてたたむ
function memoTreeHtml(list) {
  const ids = new Set(list.map((m) => m.id)); const fold = memoFolded();
  const open = new Set(MEMO.cur?.id ? [...memoAncestors(MEMO.cur.id).map((m) => m.id)] : []);   // 開いているページの親は開く
  const node = (m, d) => {
    const kids = memoKids(m.id).filter((k) => ids.has(k.id)); const shut = fold.has(m.id) && !open.has(m.id);
    return `<div class="memo-node" style="--d:${d}" draggable="true" data-memo-drag="${esc(m.id)}">${kids.length ? `<button type="button" class="memo-fold ${shut ? "" : "open"}" data-memo-fold="${esc(m.id)}" aria-expanded="${!shut}" aria-label="${shut ? tr("子ページを出す") : tr("子ページをたたむ")}">${I.right}</button>` : `<span class="memo-fold"></span>`}${memoPageMenu(m)}${memoItem(m)}</div>`
      + (shut ? "" : kids.map((k) => node(k, d + 1)).join(""));
  };
  const roots = list.filter((m) => !m.parent || !ids.has(m.parent));
  const byDay = {}; roots.forEach((m) => (byDay[m.id.slice(0, 10)] ||= []).push(m));
  return `<div class="memo-drop-top" data-memo-drop-top>${tr("ここに置くと、いちばん上のページに")}</div>`
    + Object.entries(byDay).map(([d, ms]) => `<div class="memo-day">${esc(mdw(pd(d)))}</div>${ms.map((m) => node(m, 0)).join("")}`).join("");
}

// 一覧のドラッグで親を変える: ページの上に置くとその子に、上の帯に置くといちばん上に
const MEMO_DRAG = { id: null, ban: null };
document.addEventListener("dragstart", (e) => {
  const n = e.target.closest?.("[data-memo-drag]"); if (!n) return;
  MEMO_DRAG.id = n.dataset.memoDrag; MEMO_DRAG.ban = new Set([MEMO_DRAG.id, ...memoDescIds(MEMO_DRAG.id)]);
  e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", memoById(MEMO_DRAG.id)?.title || "");
  n.classList.add("dragging"); n.closest(".memo-list")?.classList.add("memo-dragging");
});
document.addEventListener("dragend", () => {
  MEMO_DRAG.id = null;
  document.querySelectorAll(".memo-node.dragging, .memo-drop").forEach((x) => x.classList.remove("dragging", "memo-drop"));
  document.querySelector(".memo-list")?.classList.remove("memo-dragging");
});
function memoDropTarget(e) {
  if (!MEMO_DRAG.id) return null;
  const top = e.target.closest?.("[data-memo-drop-top]");
  if (top) return memoById(MEMO_DRAG.id)?.parent ? { el: top, parent: "" } : null;
  const n = e.target.closest?.("[data-memo-drag]"); const id = n?.dataset.memoDrag;
  return n && !MEMO_DRAG.ban.has(id) && memoById(MEMO_DRAG.id)?.parent !== id ? { el: n, parent: id } : null;
}
document.addEventListener("dragover", (e) => {
  const t = memoDropTarget(e);
  document.querySelectorAll(".memo-drop").forEach((x) => { if (x !== t?.el) x.classList.remove("memo-drop"); });
  if (!t) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; t.el.classList.add("memo-drop");
});
document.addEventListener("drop", async (e) => {
  const t = memoDropTarget(e); if (!t) return; e.preventDefault();
  const id = MEMO_DRAG.id; t.el.classList.remove("memo-drop");
  try {
    const r = await api("/api/memo", { action: "move", id, parent: t.parent }); MEMO.list = r.memos;
    const c = MEMO.cur;
    if (c?.id === id) { const keep = (c.parent || "") !== (c.savedParent || ""); c.savedParent = t.parent; if (!keep) c.parent = t.parent; c.dirty = memoDirty(c); }
    if (t.parent) { const f = memoFolded(); f.delete(t.parent); localStorage.setItem(MEMO_FOLD, JSON.stringify([...f])); }   // 置いた先は開いて見せる
    toast(t.parent ? tr("「{0}」の下に移しました", { 0: memoById(t.parent)?.title || "" }) : tr("いちばん上のページにしました"));
    if (route() === "memo") render(false);
  } catch (ex) { toast(tr("移せませんでした: {error}", { error: ex.message }), "err"); }
});
document.addEventListener("click", (e) => {
  const b = e.target.closest?.("[data-memo-fold]"); if (!b) return;
  e.stopPropagation(); const f = memoFolded(), id = b.dataset.memoFold; f.has(id) ? f.delete(id) : f.add(id);
  localStorage.setItem(MEMO_FOLD, JSON.stringify([...f])); memoListRefresh();
}, true);

function memoCrumbHtml(c) {
  const parent = memoById(c.parent);
  if (!parent) return "";
  const ancestors = [...memoAncestors(parent.id), parent];
  return `<nav class="memo-crumb" aria-label="${tr("ページの階層")}">${ancestors.map((m) => `<button type="button" data-memo-open="${esc(m.id)}">${esc(m.title)}</button>`).join(`<span class="memo-crumb-sep">›</span>`)}</nav>`;
}

function memoParentPickHtml(c) {
  const desc = c.id ? memoDescIds(c.id) : new Set();
  const depth = (m) => memoAncestors(m.id).length;
  const order = []; const walk = (m) => { order.push(m); memoKids(m.id).forEach(walk); };
  memoPages().filter((m) => !m.parent || !memoById(m.parent)).forEach(walk);
  const items = [{ attrs: `data-memo-parent=""`, name: tr("なし（いちばん上）"), on: !c.parent },
    ...order.filter((m) => m.id !== c.id && !desc.has(m.id)).map((m) => ({ attrs: `data-memo-parent="${esc(m.id)}"`, name: "　".repeat(depth(m)) + m.title, on: c.parent === m.id }))];
  return pickHtml({ cap: tr("親ページ"), label: tr("親ページ"), icon: "folder", iconOnly: true, down: true, cls: "memo-parent-pick", tip: tr("親ページを選ぶ（ページの階層）"), groups: [{ items }] });
}
document.addEventListener("click", (e) => {
  const o = e.target.closest?.("[data-memo-parent]"); if (!o || !MEMO.cur) return;
  chatPickClose(); const c = MEMO.cur; c.parent = o.dataset.memoParent || ""; memoChanged("parent", c.parent); render(false);
});
document.addEventListener("click", async (e) => {
  const button = e.target.closest?.(".memo-page-more");
  if (button) {
    const menu = document.getElementById(button.getAttribute("popovertarget"));
    const rect = button.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(rect.left, document.documentElement.clientWidth - 208))}px`;
    const below = rect.bottom + 60 < window.innerHeight;
    menu.style.top = below ? `${rect.bottom + 4}px` : "auto";
    menu.style.bottom = below ? "auto" : `${window.innerHeight - rect.top + 4}px`;
    return;
  }
  const child = e.target.closest?.("[data-memo-child]");
  if (!child || !memoById(child.dataset.memoChild)) return;
  child.closest(".memo-page-menu").hidePopover();
  await memoNew(child.dataset.memoChild);
});

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  const menu = document.querySelector(".memo-page-menu:popover-open");
  if (!menu) return;
  e.preventDefault();
  e.stopPropagation();
  menu.hidePopover();
  menu.previousElementSibling.focus({ preventScroll: true });
}, true);
document.addEventListener("scroll", (e) => {
  if (e.target === document || e.target.matches?.(".memo-list, #view")) {
    document.querySelector(".memo-page-menu:popover-open")?.hidePopover();
  }
}, true);

// 本文の下: 子ページ・このページへのリンク
function memoRelHtml(c) {
  if (!c.id) return "";
  const kids = memoKids(c.id); const me = memoById(c.id);
  const back = me ? memoPages().filter((m) => m.id !== c.id && (m.links || []).some((t) => memoNorm(t) === memoNorm(me.title))) : [];
  if (!kids.length && !back.length) return "";
  const li = (m) => `<button type="button" data-memo-open="${esc(m.id)}">${I.note}<span>${esc(m.title)}</span></button>`;
  return `<section class="memo-rel">${kids.length ? `<div><h4>${tr("子ページ（{0}）", { 0: kids.length })}</h4>${kids.map(li).join("")}</div>` : ""}${back.length ? `<div><h4>${tr("このページへのリンク（{0}）", { 0: back.length })}</h4>${back.map(li).join("")}</div>` : ""}</section>`;
}

// [[タイトル]] を開く。まだ無いページなら、そのタイトルで新しいページ（今のページの子）を作る
async function memoOpenTitle(title) {
  const m = memoByTitle(title); if (m) { await memoOpen(m.id, MEMO.mode === "view" ? "view" : "edit"); return; }
  const parent = MEMO.cur?.id || ""; await memoNew();
  if (MEMO.cur && !MEMO.cur.id) { MEMO.cur.title = title; MEMO.cur.parent = parent; memoChanged("title", title); render(false); }
}
document.addEventListener("click", (e) => {
  const a = e.target.closest?.("[data-memo-link]"); if (!a || route() !== "memo") return;
  e.preventDefault(); memoOpenTitle(a.dataset.memoLink);
});
// 読む画面: [[タイトル]]・[[タイトル|見せる文字]] をリンクに（コードの中はそのまま）
function mdlPreview(root) {
  if (!root) return;
  const re = /\[\[([^\[\]\n|]{1,120})(?:\|([^\[\]\n]{0,120}))?\]\]/g;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => n.parentElement.closest("code, pre, a, .mdl-link") || !n.data.includes("[[") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
  const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const t of nodes) {
    const frag = document.createDocumentFragment(); let last = 0; re.lastIndex = 0; let m;
    while ((m = re.exec(t.data))) {
      frag.append(t.data.slice(last, m.index));
      const a = document.createElement("a"); const title = m[1].trim(); a.className = "mdl-link" + (memoByTitle(title) ? "" : " missing");
      a.dataset.memoLink = title; a.textContent = (m[2] || "").trim() || title; a.tabIndex = 0; a.setAttribute("role", "link");
      a.title = memoByTitle(title) ? tr("「{0}」を開く", { 0: title }) : tr("「{0}」はまだありません（押すと作る）", { 0: title });
      frag.append(a); last = m.index + m[0].length;
    }
    if (last) { frag.append(t.data.slice(last)); t.replaceWith(frag); }
  }
}

// 書く画面（Toast UI）: [[ で候補を出す・[[…]] をリンクの見た目に・Ctrl（⌘）+クリックで開く
function mdlCreate() {
  const S = { view: null, ed: null, menu: null, q: null, items: [], act: 0, from: 0, to: 0, ctx: null };
  function plugin(ctx) {
    S.ctx = ctx; const { Plugin } = ctx.pmState; const { Decoration, DecorationSet } = ctx.pmView;
    const pm = new Plugin({
      props: {
        decorations(state) {
          const decos = []; const re = /\[\[([^\[\]\n|]{1,120})(?:\|[^\[\]\n]{0,120})?\]\]/g;
          state.doc.descendants((n, pos) => {
            if (n.type.name === "codeBlock") return false;
            if (!n.isText || !n.text.includes("[[") || n.marks.some((mk) => mk.type.name === "code")) return true;
            let m; re.lastIndex = 0;
            while ((m = re.exec(n.text))) { const t = m[1].trim(); decos.push(Decoration.inline(pos + m.index, pos + m.index + m[0].length, { class: "mdl-link" + (memoByTitle(t) ? "" : " missing"), "data-memo-title": t, title: tr("{0}+クリックで開く", { 0: /Mac/.test(navigator.platform) ? "⌘" : "Ctrl" }) })); }
            return true;
          });
          return DecorationSet.create(state.doc, decos);
        },
        handleClick(view, _pos, ev) {
          if (!(ev.metaKey || ev.ctrlKey)) return false;
          const el = ev.target.closest?.("[data-memo-title]"); if (!el) return false;
          memoOpenTitle(el.dataset.memoTitle); return true;
        },
      },
      view(v) { S.view = v; return { update: (vv, prev) => { S.view = vv; check(vv, prev); } }; },
    });
    return { wysiwygPlugins: [() => pm] };
  }
  function check(v, prev) {
    const sel = v.state.selection; if (!sel.empty || !v.hasFocus()) { close(); return; }
    const $f = sel.$from; if (!$f.parent.isTextblock || $f.parent.type.name === "codeBlock") { close(); return; }
    const before = $f.parent.textBetween(0, $f.parentOffset, "\n", "￼"); const m = before.match(/\[\[([^\[\]\n|]{0,60})$/);
    if (!m) { close(); return; }
    if (S.q == null && prev && prev.doc.eq(v.state.doc)) return;
    const q = memoNorm(m[1]); const cur = MEMO.cur?.id;
    const hits = memoPages().filter((x) => x.id !== cur && (!q || memoNorm(x.title).includes(q))).slice(0, 8).map((x) => ({ title: x.title, note: memoAncestors(x.id).map((a) => a.title).join(" › ") }));
    if (q && !memoByTitle(m[1])) hits.push({ title: m[1].trim(), note: tr("新しいページ"), fresh: true });
    if (!hits.length) { close(); return; }
    S.from = $f.pos - m[1].length - 2; S.to = $f.pos; if (S.q !== q) S.act = 0; S.q = q; S.items = hits; draw();
  }
  function draw() {
    if (!S.menu) {
      S.menu = document.createElement("div"); S.menu.className = "mdb-menu mdl-menu"; S.menu.setAttribute("role", "listbox"); document.body.appendChild(S.menu);
      S.menu.addEventListener("mousedown", (e) => e.preventDefault());
      S.menu.addEventListener("click", (e) => { const b = e.target.closest("[data-mdl-i]"); if (b) pick(+b.dataset.mdlI); });
    }
    S.menu.innerHTML = S.items.map((x, i) => `<button type="button" role="option" class="${i === S.act ? "on" : ""}" aria-selected="${i === S.act}" data-mdl-i="${i}"><span class="mdb-ic">${x.fresh ? I.plus : I.note}</span><span class="mdl-opt"><b>${esc(x.title)}</b>${x.note ? `<small>${esc(x.note)}</small>` : ""}</span></button>`).join("");
    S.menu.hidden = false;
    const c = S.view.coordsAtPos(S.from); const h = S.menu.offsetHeight, w = S.menu.offsetWidth;
    S.menu.style.left = Math.max(8, Math.min(c.left, innerWidth - w - 8)) + "px";
    S.menu.style.top = (c.bottom + 6 + h > innerHeight && c.top - h - 6 > 0 ? c.top - h - 6 : c.bottom + 6) + "px";
  }
  function close() { S.q = null; if (S.menu) S.menu.hidden = true; }
  function pick(i) {
    const it = S.items[i]; if (!it) return; const v = S.view; close();
    const after = v.state.doc.textBetween(S.to, Math.min(S.to + 2, v.state.selection.$from.end()));   // 打ち手が ]] まで書いていれば重ねない
    const end = after === "]]" ? S.to + 2 : S.to;
    const t = v.state.tr.insertText(`[[${it.title}]]`, S.from, end);
    v.dispatch(t.setSelection(S.ctx.pmState.TextSelection.create(t.doc, S.from + it.title.length + 4))); v.focus();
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
    attach(ed, el) { S.ed = ed; el.addEventListener("keydown", onKey, true); el.addEventListener("focusout", () => setTimeout(() => { if (!S.view?.hasFocus()) close(); }, 150)); },
    refresh() { if (S.view) S.view.dispatch(S.view.state.tr.setMeta("mdl", 1)); },   // 一覧が変わったら、ある・ないの色を塗り直す
  };
}
