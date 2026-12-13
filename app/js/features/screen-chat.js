/* A compact view of a normal chat pane, shared with full chat. */
"use strict";

const screenChat = (() => {
  // A pane may be reused for another session. Its message array identifies the conversation.
  const origins = new WeakMap();
  let current = null, opening = false;
  const active = (r) => current && current.route === r && CH.panes[CH.ap] === current.pane
    && current.pane.msgs === current.msgs;

  function html(r, content) {
    if (!active(r) || content.includes("<div data-compact-chat")) return "";
    const started = current.msgs.length > 0;
    return `<aside id="screenChat" data-compact-chat class="${started ? "conversation" : "empty-chat"}" aria-label="${tr("この画面について聞く")}">
      <header><span>${I.spark}</span><b>${esc(current.title)}</b><div class="memo-spacer"></div>
        <button type="button" class="icon-btn sm" data-screen-options aria-label="${tr("その他")}" aria-haspopup="menu" aria-expanded="false">${I.ellipsis}</button>
        <button type="button" class="btn sm" data-screen-full>${I.expand}${tr("チャットで開く")}</button>
        <button type="button" class="icon-btn sm" data-screen-fold aria-label="${tr("たたむ")}">${I.x}</button></header>
      ${chatPaneHtml(CH.ap, true)}
    </aside>`;
  }

  function paint() {
    const box = $("#screenChat");
    $("#packAiBtn")?.setAttribute("aria-expanded", String(!!box));
    if (!box) { current = null; return; }
    const ta = $(".chat-input", box);
    ta.rows = 1;
    if (!chatLocked()) ta.placeholder = current.msgs.length ? tr("続けて聞く…") : tr("この画面について聞く…");
    chatGrow(ta);
  }

  async function open() {
    if (opening || current) return;
    // An embedded pack conversation already owns the compact pane.
    if ($("[data-compact-chat] .chat-main")) return screenAiMenu();
    const r = route(), valid = () => route() === r && $("#view").dataset.route === r && !$("[data-compact-chat] .chat-main");
    opening = true;
    try {
      await loadChat();
      if (!valid()) return;
      const pack = packAiOf(r), screen = screenAiTitle(r);
      const title = tr("{0}について", { 0: screen });
      const prefix = pack ? packAiDraft(pack, screen) : tr("「{0}」の画面について。", { 0: screen }) + "\n";
      const previous = CH.panes[CH.ap];
      let replaced;
      let pane = CH.panes.find(p => origins.get(p.msgs) === r);
      if (!pane) {
        const before = CH.panes.slice();
        pane = await chatOpenDraft("", { open: false, valid, place: "" });
        if (!pane) {
          if (valid() && packCommunity.eligible(pack)) screenAiMenu();
          return;
        }
        replaced = before[CH.ap];
        origins.set(pane.msgs, r);
      } else await chatActivate(CH.panes.indexOf(pane));
      if (!valid() || CH.panes[CH.ap] !== pane) return;
      current = { route: r, pane, msgs: pane.msgs, prefix, title, previous, replaced };
      $("#view").insertAdjacentHTML("beforeend", html(r, ""));
      paint();
      chatDraftObserve();
      chatScroll(CH.ap);
      if (pane.cur) { CH.unread.delete(pane.cur); chatSaveUnread(); chatReadNotify(pane.cur); }
      const box = $("#screenChat");
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
        box.animate([
          { clipPath: "inset(calc(100% - 44px) 0 0 calc(100% - 44px) round 22px)" },
          { clipPath: "inset(calc(100% - 48px) 0 0 0 round 22px)", offset: .53 },
          { clipPath: "inset(0 round 20px)" },
        ], { duration: 380, easing: "cubic-bezier(.28,.72,.2,1)" });
      }
      chatTa().focus({ preventScroll: true });
    } finally { opening = false; }
  }

  function fold(focus = true) {
    if (!current) return;
    screenAiMenuClose();
    const { pane, previous, replaced } = current;
    chatStash(pane);
    // Dismissing an untouched composer must not displace an existing conversation.
    if (active(route()) && !pane.cur && !pane.msgs.length && !pane.draft && !pane.imgs.length && !pane.files.length) {
      if (replaced) CH.panes[CH.ap] = replaced;
      else if (CH.panes.length > 1) CH.panes.splice(CH.ap, 1);
      CH.ap = Math.max(0, CH.panes.indexOf(previous));
      chatSavePanes();
    }
    $("#screenChat")?.remove();
    paint();
    chatDraftObserve();
    if (focus) $("#packAiBtn")?.focus({ preventScroll: true });
  }

  document.addEventListener("click", e => {
    if (!e.target.closest?.("#screenChat")) return;
    if (e.target.closest("[data-screen-options]")) screenAiMenu();
    if (e.target.closest("[data-screen-fold]")) fold();
    if (e.target.closest("[data-screen-full]")) {
      const { pane, prefix } = current;
      if (!pane.cur && !chatBusy()) {
        pane.draft = prefix + pane.draft;
        origins.delete(pane.msgs);
      }
      fold(false);
      location.hash = "#/chat";
    }
  });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && !e.isComposing && !e.defaultPrevented && e.target.closest?.("#screenChat") && !$(".chat-pick.open")) {
      e.preventDefault();
      fold();
    }
  });
  function intro(msgs) {
    return current?.msgs === msgs ? current.prefix : "";
  }
  return { open, html, paint, fold, intro };
})();
