"use strict";

// Keep two frozen copies on the conversation's tab. The source file may be
// overwritten by the next turn. Never load a remote URL into the drawing surface.
const chatPictures = (() => {
  const tabOf = (panel) => panel?.tabs.find(t => t.kind === "pictures");
  const local = src => src?.startsWith("/api/raw?chat=1&path=") || /^data:image\/(png|jpeg|webp);base64,/i.test(src);
  const imageOf = el => el.previousElementSibling?.querySelector("img");
  function decorate(root) {
    for (const zoom of root.querySelectorAll("button.chat-inline-image")) {
      if (!local(zoom.querySelector("img")?.getAttribute("src"))) continue;
      const action = document.createElement("chat-picture");
      action.innerHTML = iconBtn(I.split, tr("画像を横に開く"), "data-picture-open", { cls: "sm" });
      zoom.after(action);
    }
  }

  function snapshot(img, rect) {
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, CHAT_IMAGE_MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
    const w = canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, w, h);
    if (rect) {
      const width = Math.max(2, Math.round(Math.max(w, h) / 350));
      ctx.strokeStyle = "white";
      ctx.lineWidth = width + 2;
      const draw = () => ctx.strokeRect(rect.x * w, rect.y * h, rect.w * w, rect.h * h);
      draw();
      ctx.strokeStyle = "#e11d36";
      ctx.lineWidth = width;
      draw();
    }
    let url = canvas.toDataURL("image/png");
    if (chatImageBytes(url) > CHAT_IMAGE_MAX_BYTES) url = canvas.toDataURL("image/jpeg", 0.9);
    if (url === "data:," || chatImageBytes(url) > CHAT_IMAGE_MAX_BYTES) throw new Error();
    return url;
  }

  function show(tab, from) {
    const item = tab.items[tab.index];
    const compare = tab.items.length === 2 ? segBar("data-picture-index",
      [[0, tr("前の画像")], [1, tr("新しい画像")]], tab.index, { label: tr("画像の比較") }) : "";
    chpShow(chpShell("pictures", item.label, `
      <div class="pic-review">
        <div class="pic-tools">${compare}<span class="memo-spacer"></span>
          ${iconBtn(I.undo, tr("枠を消す"), "data-picture-clear", { cls: "sm" })}
          <button type="button" class="btn primary sm" data-picture-add>${I.image}${tr("赤枠付きで添付")}</button>
        </div>
        <div class="sub" role="status"></div>
        <div class="pic-stage"><div class="pic-sheet">
          <img draggable="false" alt="${esc(item.label)}"><span class="pic-rect" hidden></span>
        </div></div>
      </div>`), from);
    const root = drawer.querySelector(".pic-review");
    const sheet = root.querySelector(".pic-sheet"), img = sheet.querySelector("img");
    const mark = sheet.querySelector(".pic-rect"), add = root.querySelector("[data-picture-add]");
    const clear = root.querySelector("[data-picture-clear]");
    const status = root.querySelector('[role="status"]');
    for (const b of root.querySelectorAll("[data-picture-index]")) b.onclick = () => {
      tab.index = Number(b.dataset.pictureIndex);
      show(tab, from);
      drawer.querySelector('[data-picture-index="' + tab.index + '"]')?.focus({ preventScroll: true });
    };
    const paint = (r = item.rect) => {
      mark.hidden = !r;
      clear.disabled = !r;
      add.disabled = !r || !img.naturalWidth || !chatAgent().images;
      const hint = !chatAgent().images ? tr("この AI は画像を読めません") : r
        ? tr("赤枠を付けた画像全体を入力欄に追加します") : tr("画像をドラッグして範囲を囲みます");
      if (status.textContent !== hint) status.textContent = hint;
      if (r) Object.assign(mark.style, { left: r.x * 100 + "%", top: r.y * 100 + "%", width: r.w * 100 + "%", height: r.h * 100 + "%" });
    };
    img.onload = () => paint();
    img.onerror = () => { status.textContent = tr("画像を読み込めませんでした"); };
    img.src = item.url;
    paint();
    clear.onclick = () => { item.rect = null; paint(); };
    const clamp = n => Math.max(0, Math.min(1, n));
    const point = e => {
      const b = img.getBoundingClientRect();
      return { x: clamp((e.clientX - b.left) / b.width), y: clamp((e.clientY - b.top) / b.height) };
    };
    let start;
    const bounds = e => {
      const p = point(e);
      return { x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(start.x - p.x), h: Math.abs(start.y - p.y) };
    };
    sheet.onpointerdown = e => {
      if (!img.naturalWidth || e.button !== 0 || !e.isPrimary) return;
      start = point(e);
      sheet.setPointerCapture(e.pointerId);
    };
    sheet.onpointermove = e => { if (start && e.isPrimary) paint(bounds(e)); };
    sheet.onpointerup = e => {
      if (!start || !e.isPrimary) return;
      const r = bounds(e);
      if (r.w * img.width >= 4 && r.h * img.height >= 4) item.rect = r;
      start = null;
      paint();
    };
    sheet.onlostpointercapture = () => { start = null; paint(); };
    add.onclick = () => {
      if (!item.rect || !chatAgent().images || tabOf(CHP) !== tab || chpOwner !== chatPanelKey()) return;
      const pane = CH.panes[CH.ap];
      if (pane.imgs.length >= CHAT_IMG_MAX) return toast(tr("画像は1回に {0} 枚までです", { 0: CHAT_IMG_MAX }), "err");
      try {
        const url = snapshot(img, item.rect);
        pane.imgs.push(chatImageAttachment(url));
        tab.pending = { url, item };
        chatPaintImgs(CH.ap);
        chatTa()?.focus();
      } catch { toast(tr("編集した画像を反映できませんでした"), "err"); }
    };
  }

  // Manual picks replace the pair's older member. For automatic comparisons
  // only follow the reply to the exact marked attachment, never an unrelated turn.
  async function open(el, automatic = false) {
    const log = el.closest(".chat-log"), img = imageOf(el);
    if (!log || !img || !local(img.getAttribute("src")) || !chatVisible() || !chatDockFits()) return;
    const pane = CH.panes[Number(log.dataset.pane)];
    if (!pane || (!automatic && pane !== CH.panes[CH.ap])) return;
    const panel = chpPanelOf(pane.cur || pane.msgs, false);
    if (!panel) return;
    const tab = tabOf(panel);
    const pending = tab?.pending;
    if (automatic) {
      if (!pending) return;
      const msg = el.closest(".chat-msg.ai:not(.live)");
      if (!msg || msg.querySelectorAll("chat-picture").length !== 1) return;
      const index = Number(msg.dataset.ctMsg);
      let user;
      for (let i = index - 1; i >= 0; i--) {
        if (pane.msgs[i]?.role === "user") { user = pane.msgs[i]; break; }
      }
      if (!user?.imgs?.includes(pending.url)) return;
    } else if (!await chatPanelCanSwitch() || CHP !== panel) return;
    const drawerView = drawer.querySelector(".mdoc");
    const request = panel.pictureRequest = {};
    let url;
    try {
      const source = img.naturalWidth ? img : await chatReadImage(img.getAttribute("src"));
      url = snapshot(source);
    } catch {
      if (panel === CHP && panel.pictureRequest === request) toast(tr("画像を読み込めませんでした"), "err");
      return;
    }
    if (panel.pictureRequest !== request || tabOf(panel) !== tab || (automatic && pending !== tab.pending)) return;
    if (!automatic && (panel !== CHP || drawerView !== drawer.querySelector(".mdoc") || !el.isConnected || !chatVisible() || !chatDockFits())) return;
    const item = { url, label: img.alt || tr("画像") };
    const next = tab || { kind: "pictures", items: [] };
    const base = automatic ? pending.item : next.items[next.index];
    const existing = next.items.findIndex(x => x.url === url);
    if (!automatic && existing >= 0) next.index = existing;
    else {
      next.items = base ? [base, item] : [item];
      next.index = next.items.length - 1;
    }
    next.pending = null;
    if (automatic && (panel !== CHP || !drawer.classList.contains("open") || !drawer.querySelector('[data-chp="pictures"]'))) return;
    chpNote(next, panel);
    chpOpen(next, el.querySelector("button"));
  }

  customElements.define("chat-picture", class extends HTMLElement {
    connectedCallback() {
      queueMicrotask(() => { if (this.isConnected) void open(this, true); });
    }
  });
  document.addEventListener("click", e => {
    const el = e.target.closest?.(".chat-log .chat-msg.ai chat-picture");
    if (el && el.querySelector("[data-picture-open]")) void open(el);
  });
  return { decorate, show };
})();
