// Shift+← →: 主な切り替え（data-seg-main。無ければ画面のいちばん上の切り替え）。ボタンにフォーカスがあれば、その切り替えを動かす
// x: data-seg-keys="cycle" の切り替えを次へ進め、最後から先頭に戻る。今日の Shift+← → は前の日・次の日（boot.js）
// 文字の入力中・ほかの修飾キーを押している間・ダイアログやタスク詳細を開いている間は効かない
// 押すと設定が変わる切り替え（PC の電源など）には data-seg-keys="off" を付けて外す
const SEGK_GROUP = ".seg, .pk-tabs, .en-tabs, .rl-tabs";
const SEGK_ACTIVE = '.on, [aria-current="page"], [aria-selected="true"]';
const segkItems = (s) => [...s.children].filter((b) => /^(BUTTON|A)$/.test(b.tagName) && !b.disabled && b.getClientRects().length && !b.matches('[aria-disabled="true"], [hidden]'));
const segkList = () => [...document.getElementById("view").querySelectorAll(SEGK_GROUP)].filter((s) => s.offsetParent && s.dataset.segKeys !== "off" && !s.closest(".chat-log, .chat-md") && segkItems(s).length > 1);
const segkMain = (segs) => segs.find((s) => s.hasAttribute("data-seg-main")) || segs[0];
const segkCycle = (segs) => segs.find((s) => s.dataset.segKeys === "cycle");
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented || e.isComposing) return;
  const cycle = e.key.toLowerCase() === "x";
  if (cycle && e.repeat) return;
  if (!cycle && e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  if (e.shiftKey === cycle) return;   // the arrows alone move the frame (js/core/key-move.js)
  if ((!cycle && route() === "today") || drawer.classList.contains("open") || document.querySelector("dialog[open], .ds-modal, body.dragging")) return;
  const a = document.activeElement;
  if (a && (/INPUT|TEXTAREA|SELECT/.test(a.tagName) || a.isContentEditable || a.closest?.("[contenteditable=true], .toastui-editor-defaultUI, .monaco-editor"))) return;
  if (cycle && route() === "memo" && $(".memo-mode-pick")) {
    if (a?.closest(".chat-pick.open")) return;
    e.preventDefault();
    const i = MEMO_MODES.findIndex(([mode]) => mode === MEMO.mode);
    memoSetMode(MEMO_MODES[(i + 1) % MEMO_MODES.length][0]);
    return;
  }
  if (!cycle && a?.closest('.seg[data-seg-keys="off"], .ds-tabs, .chat-pick, .ds-pick, [role="listbox"], [data-pk-slide], [data-rl-ac-week], .topbar')) return;
  const segs = segkList(); if (!segs.length) return;
  const main = segkMain(segs), focused = segs.includes(a?.closest?.(SEGK_GROUP)) ? a.closest(SEGK_GROUP) : null;
  const seg = cycle ? segkCycle(segs) : focused || main;
  if (!seg) return;
  const items = segkItems(seg), cur = items.findIndex((b) => b.matches(SEGK_ACTIVE));
  if (cur < 0) return;
  const next = items[cycle ? (cur + 1) % items.length : cur + (e.key === "ArrowRight" ? 1 : -1)];
  if (!next) return;   // 矢印キーは端で止まる
  e.preventDefault();
  const isMain = seg === main, idx = segs.indexOf(seg), keepFocus = seg === focused;
  next.click();
  // 描き直した後に、動かした切り替えを一瞬光らせる（フォーカスがあったときは、選んだボタンにフォーカスを戻して続けて動かせるように）
  setTimeout(() => {
    const now = segkList(); const s = cycle ? segkCycle(now) : isMain ? segkMain(now) : now[idx]; if (!s) return;
    s.classList.remove("seg-flash"); void s.offsetWidth; s.classList.add("seg-flash");
    if (keepFocus && (document.activeElement === document.body || document.activeElement === a)) {
      segkItems(s).find(b => b.matches(SEGK_ACTIVE))?.focus({ preventScroll: true });
    }
  }, 60);
});
