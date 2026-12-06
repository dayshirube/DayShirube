/* Bridge — 左端・上端に出るバーを Esc で閉じる */
"use strict";

(() => {
  const autoHide = matchMedia("(min-width: 861px) and (hover: hover)");
  const bars = document.querySelectorAll(".edge-bar");
  bars.forEach((bar) => bar.addEventListener("pointerleave", () => bar.classList.remove("dismissed")));

  // 検索欄のクリアなど、document の Esc 操作が済んでから閉じる。
  window.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.defaultPrevented || !autoHide.matches || document.querySelector("dialog[open]")) return;
    bars.forEach((bar) => {
      if (bar.matches(":hover")) bar.classList.add("dismissed");
      if (bar.contains(document.activeElement)) document.activeElement.blur();
    });
  });
})();
