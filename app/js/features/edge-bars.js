/* Bridge — 左端・上端に出るバーを Esc で閉じる */
"use strict";

(() => {
  const autoHide = matchMedia("(min-width: 861px) and (hover: hover)");
  const bars = document.querySelectorAll(".edge-bar");
  bars.forEach((bar) => bar.addEventListener("pointerleave", () => bar.classList.remove("dismissed")));

  const dock = document.querySelector(".topbar-dock");
  if (dock && window.DayShirubeHost && window === window.top) {
    const toolbar = dock.querySelector(".topbar");
    const close = () => dock.classList.remove("crossing");
    window.DayShirubeHost.fullScreenInset = height => {
      close();
      dock.toggleAttribute("data-mac-fullscreen", height > 0);
      dock.style.setProperty("--mac-chrome", height > 0 ? height + "px" : "");
    };
    // Keep the bar open across the gap without putting a hit area over the column buttons.
    const open = () => {
      if (autoHide.matches && dock.hasAttribute("data-mac-fullscreen")) dock.classList.add("crossing");
    };
    dock.addEventListener("pointerenter", open);
    // With the system menu already showing, the first event may arrive below the top edge.
    document.documentElement.addEventListener("pointerenter", e => {
      if (dock.hasAttribute("data-mac-fullscreen") && e.clientX >= dock.getBoundingClientRect().left &&
          e.clientY <= toolbar.getBoundingClientRect().top) open();
    });
    document.addEventListener("pointermove", e => {
      if (!dock.classList.contains("crossing")) return;
      if (dock.contains(e.target)) return;
      const bounds = toolbar.getBoundingClientRect();
      if (e.clientY >= bounds.top || e.clientX < bounds.left || e.target.closest(".sidebar-dock, iframe")) close();
    }, true);
    document.addEventListener("pointerdown", e => { if (!dock.contains(e.target)) close(); }, true);
    window.addEventListener("blur", close);
    autoHide.addEventListener("change", close);
  }

  // 検索欄のクリアなど、document の Esc 操作が済んでから閉じる。
  window.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.defaultPrevented || !autoHide.matches || document.querySelector("dialog[open]")) return;
    bars.forEach((bar) => {
      bar.classList.remove("crossing");
      if (bar.matches(":hover")) bar.classList.add("dismissed");
      if (bar.contains(document.activeElement)) document.activeElement.blur();
    });
  });
})();
