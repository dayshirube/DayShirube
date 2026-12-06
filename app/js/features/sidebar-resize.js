/* Bridge — サイドバーの幅をドラッグで変える
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= サイドバーの幅: 右端のつまみをドラッグ（ダブルクリックで元の幅）。この PC のブラウザに覚える =================
const SIDE_W_KEY = "bridge.sidebarWidth", SIDE_W_DEFAULT = 232, SIDE_W_MIN = 180, SIDE_W_MAX = 420;

function sideWidthSet(w, save) {
  w = Math.round(Math.min(SIDE_W_MAX, Math.max(SIDE_W_MIN, w)));
  document.documentElement.style.setProperty("--side-w", `${w}px`);
  if (save) { try { localStorage.setItem(SIDE_W_KEY, String(w)); } catch (_) { /* 覚えられなくても動く */ } }
  if (typeof moveIndicator === "function") moveIndicator();
  return w;
}

(function sideResizeInit() {
  let saved = 0;
  try { saved = Number(localStorage.getItem(SIDE_W_KEY)) || 0; } catch (_) { /* なし */ }
  if (saved) sideWidthSet(saved, false);

  const dock = document.querySelector(".sidebar-dock"); if (!dock) return;
  const h = document.createElement("div");
  h.className = "side-resizer"; h.title = tr("ドラッグで幅を変える（ダブルクリックで元の幅）");
  h.setAttribute("role", "separator"); h.setAttribute("aria-orientation", "vertical"); h.tabIndex = -1;
  dock.appendChild(h);

  h.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); h.setPointerCapture(e.pointerId);
    document.body.classList.add("side-resizing");
    const move = (ev) => sideWidthSet(ev.clientX, false);
    const up = (ev) => {
      h.removeEventListener("pointermove", move); h.removeEventListener("pointerup", up); h.removeEventListener("pointercancel", up);
      document.body.classList.remove("side-resizing");
      sideWidthSet(ev.clientX, true);
    };
    h.addEventListener("pointermove", move); h.addEventListener("pointerup", up); h.addEventListener("pointercancel", up);
  });
  h.addEventListener("dblclick", () => {
    sideWidthSet(SIDE_W_DEFAULT, false);
    try { localStorage.removeItem(SIDE_W_KEY); } catch (_) { /* なし */ }
  });
})();
