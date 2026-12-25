// Secondary actions for the screen chat launcher. Keep a short tap and file drops independent.
"use strict";

function orbActions(button, { view, ask, voice, recent, resume }) {
  let panel, timer, press, held = false;
  button.setAttribute("aria-keyshortcuts", "Shift+F10 ArrowDown");
  function close(focus = false) {
    if (!panel) return;
    panel.remove();
    panel = null;
    schedule();
    if (focus) button.focus({ preventScroll: true });
  }
  function position() {
    if (!panel?.matches(".orb-actions")) return;
    const r = button.getBoundingClientRect();
    panel.style.left = Math.max(8, Math.min(innerWidth - panel.offsetWidth - 8, r.right - panel.offsetWidth)) + "px";
    const top = r.top - panel.offsetHeight - 10;
    panel.style.top = (top >= 8 ? top : Math.max(8, Math.min(innerHeight - panel.offsetHeight - 8, r.bottom + 10))) + "px";
  }
  function item(icon, label, run) {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "menuitem");
    b.innerHTML = icon + "<span></span>";
    b.lastChild.textContent = label;
    b.addEventListener("click", () => { close(); run(); });
    panel.append(b);
  }
  function menu(title) {
    close();
    panel = document.createElement("div");
    panel.className = "orb-actions";
    panel.tabIndex = -1;
    panel.setAttribute("role", "menu");
    panel.setAttribute("aria-label", title);
    document.body.append(panel);
    return panel;
  }
  async function history() {
    const list = menu(tr("最近の会話"));
    list.textContent = tr("読み込み中…");
    position();
    list.focus({ preventScroll: true });
    const rows = await recent();
    if (panel !== list) return;
    list.textContent = "";
    if (!rows?.length) list.textContent = tr("まだ会話がありません");
    for (const row of (rows || []).slice(0, 6)) item(I.chat, row.title || tr("（無題）"), () => resume(row));
    position();
    list.querySelector("button")?.focus({ preventScroll: true });
  }
  function show() {
    menu(button.getAttribute("aria-label"));
    item(I.mic, tr("音声入力"), voice);
    item(I.chat, tr("この画面について聞く"), () => ask(""));
    item(I.target, tr("画面の一部を選ぶ"), pick);
    item(I.history, tr("最近の会話"), history);
    position();
    panel.firstChild.focus({ preventScroll: true });
  }

  // Hit-test through a shield. Never invoke the underlying action, sample form values,
  // inspect frame contents, or insert markup supplied by the selected screen.
  function target(e) {
    const hit = document.elementsFromPoint(e.clientX, e.clientY).find(el => !panel.contains(el) && !button.contains(el));
    if (!hit || !view.contains(hit) || hit === view ||
        hit.closest("input, textarea, select, [contenteditable], [data-secret], [data-private]")) return;
    const el = hit.closest("button, a, [role=button], [aria-label], h1, h2, h3, label, p, li, td, th, img, iframe") || hit;
    if (el === view || !view.contains(el) || el.querySelector("input, textarea, [data-private], [data-secret]")) return;
    if (el.matches("iframe[title]")) {
      const r = el.getBoundingClientRect();
      const x = Math.round((e.clientX - r.left) * 100 / r.width);
      const y = Math.round((e.clientY - r.top) * 100 / r.height);
      return { el, point: true, label: tr("{0}（左から{1}%、上から{2}%）", { 0: el.title, 1: x, 2: y }) };
    }
    const name = el.getAttribute("aria-label") || el.getAttribute("alt") || el.title ||
      el.getAttribute("data-tip")?.split("|")[0] || el.innerText;
    const label = name?.trim().replace(/\s+/g, " ");
    if (!label || label.length > 160) return;
    return { el, label };
  }
  function pick() {
    panel = document.createElement("div");
    panel.className = "orb-pick";
    panel.innerHTML = '<div><span role="status"></span><button type="button"></button></div><i hidden></i>';
    const hint = panel.querySelector("span"), cancel = panel.querySelector("button"), mark = panel.querySelector("i");
    hint.textContent = tr("質問したい項目を選んでください");
    cancel.textContent = tr("キャンセル");
    document.body.append(panel);
    cancel.focus({ preventScroll: true });
    panel.onpointermove = e => {
      const t = target(e);
      mark.hidden = !t;
      if (!t) return;
      const r = t.point ? { left:e.clientX-10, top:e.clientY-10, width:20, height:20 } : t.el.getBoundingClientRect();
      Object.assign(mark.style, { left: r.left+"px", top: r.top+"px", width: r.width+"px", height: r.height+"px" });
    };
    panel.onclick = e => {
      e.preventDefault();
      e.stopPropagation();
      if (cancel.contains(e.target)) return close(true);
      if (e.target !== panel) { panel.classList.toggle("bottom"); return; }
      const t = target(e);
      if (!t) { hint.textContent = tr("この項目は選べません"); return; }
      close();
      ask(tr("「{0}」は何ですか？", { 0: t.label }));
    };
  }

  function clear() { clearTimeout(timer); press = null; schedule(); }
  function hold() {
    clear();
    held = true;
    show();
  }
  button.addEventListener("pointerdown", e => {
    if (!e.isPrimary || e.button !== 0) return;
    held = false;
    press = e;
    timer = setTimeout(hold, 500);
  });
  document.addEventListener("pointermove", e => {
    if (press && Math.hypot(e.clientX - press.clientX, e.clientY - press.clientY) > 10) clear();
  }, true);
  for (const type of ["pointerup", "pointercancel", "dragstart"]) document.addEventListener(type, clear, true);
  button.addEventListener("contextmenu", e => {
    e.preventDefault();
    if (!panel && (press || e.pointerType !== "touch")) hold();
  });
  button.addEventListener("click", e => {
    if (held && e.detail) { e.preventDefault(); e.stopImmediatePropagation(); }
    held = false;
  }, true);
  button.addEventListener("keydown", e => {
    if (e.key === "ArrowDown" || (e.shiftKey && e.key === "F10")) { e.preventDefault(); show(); }
  });
  document.addEventListener("pointerdown", e => {
    if (panel && !panel.contains(e.target)) close();
  }, true);
  document.addEventListener("keydown", e => {
    if (!panel) return;
    const items = [...panel.querySelectorAll("button")];
    if (e.key === "Escape") close(true);
    else if (["ArrowDown", "ArrowUp", "Tab"].includes(e.key) && items.length) {
      const step = e.key === "ArrowUp" || e.shiftKey ? -1 : 1;
      items[(items.indexOf(document.activeElement) + step + items.length) % items.length].focus();
    } else return;
    e.stopPropagation();
    e.preventDefault();
  }, true);
  window.addEventListener("hashchange", () => { clear(); close(); });
  window.addEventListener("blur", () => { clear(); close(); });
  // Probe the original slot even after moving, so an obstruction cannot make the
  // button oscillate between two positions. Do not scan every control in a long list.
  let lift = 0, frame;
  function schedule() { frame ||= requestAnimationFrame(avoid); }
  function avoid() {
    frame = 0;
    if (button.hidden) { clearTimeout(timer); press = null; close(); }
    if (press || panel || button.matches(".orb-drop, :active")) return;
    const r = button.getBoundingClientRect();
    const base = r.top + lift;
    let next = 0;
    if (r.width && !button.closest("[data-screen-ai-anchor]") && getComputedStyle(button).visibility === "visible") {
      const controls = "button, [role=button], a[href], input, select, textarea, [contenteditable=true]";
      for (let tries = 0; tries < 4; ++tries) {
        const y = base - next;
        let top = Infinity;
        for (const x of [r.left + 5, r.left + r.width / 2, r.right - 5]) {
          for (const py of [y + 5, y + r.height / 2, y + r.height - 5]) {
            for (const hit of document.elementsFromPoint(x, py)) {
              const control = hit.closest(controls);
              if (!control || control === button || !view.contains(control)) continue;
              const rect = control.getBoundingClientRect();
              if (rect.height <= 112) top = Math.min(top, rect.top);
            }
          }
        }
        if (!Number.isFinite(top)) break;
        const offset = Math.ceil(base + r.height + 6 - top);
        if (offset > 148 || base - offset < 8) break;
        next = offset;
      }
    }
    if (lift === next) return;
    lift = next;
    button.style.translate = lift ? "0 -" + lift + "px" : "";
    const hint = document.querySelector(".orb-hint.show");
    if (hint) orbChat.hint(button, hint);
  }
  new MutationObserver(schedule).observe(view, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  const sizes = new ResizeObserver(schedule);
  sizes.observe(button);
  sizes.observe(view);
  document.addEventListener("scroll", schedule, true);
  window.addEventListener("resize", () => { position(); schedule(); });
  schedule();
}
