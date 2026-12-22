/* Bridge — 資料庫の矢印キー操作とフォーカスの復元
 * ファイルの一覧（エクスプローラー）と同じ動き: ↑↓ で見えている行を移る、→ でフォルダを開く・中へ、
 * ← でフォルダを閉じる・親へ、Enter で開く、Home / End で先頭・最後へ。入口のボタンは ← → で横に移る。
 * カード一覧の見出しは、見た目の並びどおりに ↑↓ で同じ列の上下、← → で隣の列へ移り、Enter で中身へ入る。
 * カードの中では Esc でそのカードの見出しへ戻る。今いる段で使えるキーは［?］で確認できる。
 * v で「サイドバー ⇔ カード一覧」を切り替える。 */
"use strict";

const DOCS_KEY_ROW = ".doc-dir > summary, .doc-row, [data-docs-browse]";
const DOCS_KEY_PANEL = "[data-docs-panel], .docs-search-results";
const DOCS_FOCUS_ATTRS = [
  "data-docs-library", "data-docs-library-select", "data-docs-card-heading",
  "data-docs-layout", "data-docs-mode", "data-docs-browse", "data-doc",
];

function docsRowIsVisible(row) {
  // 閉じた details でも、その直下の summary は表示される。
  const container = row.matches("summary") ? row.parentElement.parentElement : row;
  return row.getClientRects().length > 0 && !container.closest("details:not([open])");
}

// 描き直しのあとに選択（フォーカス）を戻す。資料庫を読み込み直している間は行が一時的に無くなるので、
// 戻す先が見つからないときは覚えておき、次の描き直しで戻す（ほかを選んだら忘れる）
let DOCS_REFOCUS = null;
document.addEventListener("focusin", (e) => { if (e.target !== document.body) DOCS_REFOCUS = null; });
document.addEventListener("pointerdown", () => { DOCS_REFOCUS = null; }, true);
function docsFocusKey(previous) {
  const panel = previous.closest("[data-docs-panel]")?.dataset.docsPanel || "";
  if (previous.matches(".doc-dir > summary")) return { panel, selector: `[data-dkey="${CSS.escape(previous.parentElement.dataset.dkey)}"] > summary` };
  const attr = DOCS_FOCUS_ATTRS.find((name) => previous.hasAttribute(name));
  if (!attr) return null;
  const className = [".doc-row", ".docs-entry", ".hb"].find((c) => previous.matches(c)) || "";
  const selector = `${className}[${attr}="${CSS.escape(previous.getAttribute(attr))}"]`;
  return { panel, selector, alt: attr === "data-docs-browse" ? `${selector}[data-action="${previous.dataset.action}"]` : "" };
}
function docsRestoreFocus(previous) {
  const view = document.querySelector('#view[data-route="docs"]');
  if (!view) return;
  const inDocs = previous?.closest?.(".docs-browser, .docs-library-cards, .docs-search-results, .docs-view-controls");
  const want = inDocs ? docsFocusKey(previous) : (!previous || previous === document.body || !previous.isConnected) ? DOCS_REFOCUS : null;
  if (!want) return;
  const root = want.panel ? view.querySelector(`[data-docs-panel="${CSS.escape(want.panel)}"]`) : view;
  const target = root && ((want.alt && root.querySelector(want.alt)) || root.querySelector(want.selector));
  if (target && docsRowIsVisible(target)) { target.focus({ preventScroll: true }); DOCS_REFOCUS = null; }
  else DOCS_REFOCUS = want;
}

function docsFocus(el) {
  if (!el) return;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: "nearest" });
}

// カード一覧: 見出しを列ごとに、上から順に並べる
function docsCardColumns(view) {
  return [...view.querySelectorAll(".docs-col")]
    .map((col) => [...col.querySelectorAll("[data-docs-card-heading]")])
    .filter((col) => col.length);
}

// 見出しから、見た目で上下・左右にあるカードの見出しを探す。左右は縦の位置がいちばん近いもの
function docsCardNeighbor(view, heading, dir) {
  const cols = docsCardColumns(view);
  const c = cols.findIndex((col) => col.includes(heading));
  if (c < 0) return null;
  const col = cols[c], i = col.indexOf(heading);
  if (dir === "up") return col[i - 1];
  if (dir === "down") return col[i + 1];
  if (dir === "home") return col[0];
  if (dir === "end") return col.at(-1);
  const side = cols[c + (dir === "left" ? -1 : 1)];
  if (!side) return null;
  const y = heading.closest("[data-docs-panel]").getBoundingClientRect().top;
  const top = (h) => h.closest("[data-docs-panel]").getBoundingClientRect().top;
  return side.reduce((best, h) => (Math.abs(top(h) - y) < Math.abs(top(best) - y) ? h : best));
}

function docsKeyboardBrowse(e) {
  const KEYS = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"];
  const item = e.target;
  const cardHeading = item.matches?.("[data-docs-card-heading]");
  if (!KEYS.includes(e.key) && !(cardHeading && e.key === "Enter")) return;
  if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.defaultPrevented || e.isComposing) return;
  if (route() !== "docs" || drawer.classList.contains("open") || document.querySelector("dialog[open]")) return;
  const view = document.querySelector('#view[data-route="docs"]');
  if (!view) return;

  const up = e.key === "ArrowUp", down = e.key === "ArrowDown", vertical = up || down;
  const right = e.key === "ArrowRight", left = e.key === "ArrowLeft";
  const edge = e.key === "Home" || e.key === "End";
  const libraries = [...view.querySelectorAll(".docs-library-nav [data-docs-library]")].filter(docsRowIsVisible);
  const selected = libraries.find((button) => button.hasAttribute("aria-current"));
  const panel = item.closest?.(DOCS_KEY_PANEL);
  const rowsIn = (root) => root ? [...root.querySelectorAll(DOCS_KEY_ROW)].filter(docsRowIsVisible) : [];
  const entriesIn = (root) => root ? [...root.querySelectorAll(".docs-entry")] : [];
  const firstPanel = view.querySelector(DOCS_KEY_PANEL);
  // パネルの中で最初に移る先: 一覧の先頭の行。行が無ければ入口のボタン
  const enter = (root) => rowsIn(root)[0] || entriesIn(root)[0];

  const library = item.matches?.("[data-docs-library]");
  const entry = item.matches?.(".docs-entry");
  const row = panel && item.matches?.(DOCS_KEY_ROW);
  const control = item.matches?.("[data-docs-mode], [data-docs-layout]");
  const fromPage = item === document.body || item === view || item.matches?.('#nav a[data-route="docs"]');
  if (!library && !entry && !row && !cardHeading && !fromPage && !(control && vertical)) return;
  let next, turned = false;   // turned: a folder opened or closed

  if (library) {
    // 資料庫の一覧: ↑↓ で資料庫を切り替え、→ でその中身へ
    if (vertical) {
      const to = libraries[libraries.indexOf(item) + (up ? -1 : 1)];
      if (to) { e.preventDefault(); docsSelectLibrary(to.dataset.docsLibrary); return; }
      next = item;
    } else if (right) next = enter(view.querySelector("[data-docs-panel]"));
    else if (edge) next = e.key === "Home" ? libraries[0] : libraries.at(-1);
    if (edge && next && next !== item) { e.preventDefault(); docsSelectLibrary(next.dataset.docsLibrary); return; }
  } else if (cardHeading) {
    // カードの見出し: 見た目どおりに上下・左右のカードへ。Enter で中身へ入る
    if (e.key === "Enter") next = enter(panel);
    else {
      const dir = up ? "up" : down ? "down" : left ? "left" : right ? "right" : e.key === "Home" ? "home" : "end";
      next = docsCardNeighbor(view, item, dir) || item;
    }
  } else if (entry) {
    // 入口のボタン: 横に並ぶので ← → で移る。↓ で一覧へ、↑ でカードの見出しへ
    const entries = entriesIn(panel), i = entries.indexOf(item);
    if (right) next = entries[i + 1] || item;
    else if (left) next = entries[i - 1] || selected || item;
    else if (down) next = rowsIn(panel)[0] || item;
    else if (up) next = panel.querySelector("[data-docs-card-heading]") || item;
    else if (edge) next = e.key === "Home" ? entries[0] : entries.at(-1);
  } else if (row) {
    const rows = rowsIn(panel), i = rows.indexOf(item);
    const folder = item.matches("summary") ? item.parentElement : null;
    const card = panel.querySelector("[data-docs-card-heading]");
    if (edge) next = e.key === "Home" ? rows[0] : rows.at(-1);
    else if (up) next = rows[i - 1] || entriesIn(panel).at(-1) || card || item;
    else if (down) next = rows[i + 1] || (card && docsCardNeighbor(view, card, "down")) || item;
    else if (right && folder) {
      if (!folder.open) {
        folder.open = true;
        docsSyncBranch(folder);
        next = item; turned = true;
      } else next = rowsIn(folder).find((child) => child !== item) || item;
    } else if (left && folder?.open) {
      folder.open = false;
      docsSyncBranch(folder);
      next = item; turned = true;
    } else if (left) {
      const parent = (folder || item).parentElement.closest("details.doc-dir");
      next = parent?.querySelector(":scope > summary") || card || selected || item;
    } else if (right) {
      next = item;   // ファイルは Enter で開く（→ では開かない）
    }
  } else if (control) {
    next = down ? enter(item.closest(DOCS_KEY_PANEL) || firstPanel) : null;
  } else if (fromPage) {
    // 何も選んでいないとき: ↓ / → で一覧の先頭へ、← で資料庫の一覧へ
    if (down || right) next = docsCardColumns(view)[0]?.[0] || enter(firstPanel);
    else if (left) next = selected;
  }

  if (!next || (next === item && !turned)) return;   // at an edge the frame moves on (js/core/key-move.js)
  e.preventDefault();
  if (next !== item) docsFocus(next);
}
document.addEventListener("keydown", docsKeyboardBrowse);

// v: 「サイドバー ⇔ カード一覧」を切り替える（文字の入力中・ダイアログや本文を開いている間は効かない）
document.addEventListener("keydown", (e) => {
  if (e.key.toLowerCase() !== "v" || e.repeat) return;
  if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.defaultPrevented || e.isComposing) return;
  if (route() !== "docs" || drawer.classList.contains("open") || document.querySelector("dialog[open]")) return;
  const a = document.activeElement;
  if (a && (/INPUT|TEXTAREA|SELECT/.test(a.tagName) || a.isContentEditable || a.closest?.("[contenteditable=true], .toastui-editor-defaultUI, .monaco-editor"))) return;
  if (!document.querySelector("#view [data-docs-layout]")) return;
  e.preventDefault();
  docsSetLayout(DOCS.layout === "cards" ? "sidebar" : "cards");
  const seg = document.querySelector("#view [data-docs-layout]")?.closest(".seg");
  if (seg) { seg.classList.remove("seg-flash"); void seg.offsetWidth; seg.classList.add("seg-flash"); }
});

// カードの中で Esc: そのカードの見出しへ戻る（資料を開いているときの Esc は、資料を閉じる方が先）
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || route() !== "docs") return;
  if (drawer.classList.contains("open") || document.querySelector("dialog[open]")) return;
  const panel = document.activeElement?.closest?.(".docs-library-cards [data-docs-panel]");
  const heading = panel?.querySelector("[data-docs-card-heading]");
  if (!heading || document.activeElement === heading) return;
  e.preventDefault();
  docsFocus(heading);
});

function docsKeyText() {
  const a = document.activeElement;
  const inCards = a?.closest(".docs-library-cards");
  let text;
  if (a?.matches("[data-docs-card-heading]")) text = tr("カードを選択中　{0}{1}{2}{3} で移動 ・ {4} で中へ", hintKeys("↑", "↓", "←", "→", "Enter"));
  else if (a?.matches("[data-docs-library]")) text = tr("{0}{1} で資料庫を切り替え ・ {2} で中へ", hintKeys("↑", "↓", "→"));
  else if (a?.matches(".docs-entry")) text = tr("{0}{1} で移動 ・ {2} で開く ・ {3} で一覧へ", hintKeys("←", "→", "Enter", "↓"));
  else if (a?.matches(".doc-dir > summary")) text = tr("{0}{1} で移動 ・ {2} で展開 ・ {3} で閉じるか親へ", hintKeys("↑", "↓", "→", "←"));
  else if (a?.matches(DOCS_KEY_ROW)) text = tr("{0}{1} で移動 ・ {2} で開く", hintKeys("↑", "↓", "Enter"));
  else if (state.q.trim()) text = tr("{0} で検索結果へ ・ {1} で開く", hintKeys("↓", "Enter"));
  else text = DOCS.layout === "cards" ? tr("{0} でカードを選択 ・ {1} でサイドバーへ", hintKeys("↓", "v")) : tr("{0} で一覧へ ・ {1} でカード一覧へ", hintKeys("↓", "v"));
  if (inCards && !a.matches("[data-docs-card-heading]")) text += tr(" ・ {0} でカードへ戻る", hintKeys("Esc"));
  return text;
}
