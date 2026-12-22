/* A compact view of a normal chat pane, shared with full chat. */
"use strict";

const screenChat = (() => {
  // A pane may be reused for another session. Its message array identifies the conversation.
  const origins = new WeakMap();
  // The last text a pack put into a conversation. Untouched, it may be replaced by the next one.
  const placed = new WeakMap();
  let current = null, opening = false;
  // What each conversation was last told about the place in front of the person.
  const told = new WeakMap();
  const active = (r) => current && current.route === r && CH.panes[CH.ap] === current.pane
    && current.pane.msgs === current.msgs;

  function html(r, content) {
    if (!active(r) || content.includes("<div data-compact-chat")) return "";
    const started = current.msgs.length > 0;
    return `<aside id="screenChat" data-compact-chat class="${started ? "conversation" : "empty-chat"}" aria-label="${tr("この画面について聞く")}">
      <header><span>${I.spark}</span><b>${esc(current.title)}</b><div class="memo-spacer"></div>
        <button type="button" class="icon-btn sm" data-screen-options aria-label="${tr("その他")}" aria-haspopup="menu" aria-expanded="false">${I.ellipsis}</button>
        <button type="button" class="btn sm" data-screen-full>${I.expand}${tr("チャットで開く")}</button>
        ${closeBtn("data-screen-fold", { label: "たたむ" })}</header>
      <p class="screen-chat-about"></p>
      ${chatPaneHtml(CH.ap, true)}
    </aside>`;
  }

  function paint() {
    const box = $("#screenChat");
    $("#packAiBtn")?.setAttribute("aria-expanded", String(!!box));
    if (!box) { current = null; sizes.disconnect(); return; }
    const ta = $(".chat-input", box);
    ta.rows = 1;
    if (!chatLocked()) {
      const own = PACK_CHAT.get(current.route)?.placeholder, hint = typeof own === "function" ? own() : own;
      ta.placeholder = current.msgs.length ? tr("続けて聞く…") : tr(hint || "この画面について聞く…");
    }
    chatGrow(ta);
    look();
    sizes.disconnect();
    sizes.observe(box);
  }

  /** A pack may name the place in front of the person: { label, text, how }. The label is shown, the rest goes to the AI. */
  function about() {
    try { return PACK_CHAT.get(current?.route)?.context?.() || null; }
    catch (error) { console.warn("The pack could not describe its screen", error); return null; }
  }
  /** Call this when that place changes. */
  function look() {
    const line = $("#screenChat .screen-chat-about");
    if (!line) return;
    line.textContent = line.title = about()?.label || "";
    dock();
  }
  /** A screen that needs its whole width names a place for the chat (data-chat-dock), so the work stays in sight. */
  function dock() {
    const box = $("#screenChat");
    if (!box) return;
    const place = $("#view [data-chat-dock]"), r = place?.getBoundingClientRect();
    const on = !!r && r.width >= 280 && r.height >= 320 && r.top >= 0 && r.bottom <= innerHeight + 1
      && !document.documentElement.hasAttribute("data-screen-columns");
    box.classList.toggle("docked", on);
    Object.assign(box.style, on ? { left: r.left + "px", right: "auto", width: r.width + "px", bottom: innerHeight - r.bottom + "px" }
      : { left: "", right: "", width: "", bottom: "" });
    box.style.setProperty("--dock-h", on ? r.height + "px" : "");
    place?.style.setProperty("--chat-room", on ? box.offsetHeight + "px" : "");
  }
  const sizes = new ResizeObserver(dock);
  window.addEventListener("resize", dock);

  /** Runs before a message leaves: the screen stores its unsaved work, then says where the person is if that is news. */
  async function ready(msgs) {
    if (!holds(msgs)) return "";
    await PACK_CHAT.get(current.route)?.before?.();
    const here = about();
    if (!here?.text || told.get(msgs) === here.text) return "";
    const first = !told.has(msgs);
    told.set(msgs, here.text);
    return ["\n", here.text, first && here.how].filter(Boolean).join("\n");
  }
  const unsent = (msgs) => told.delete(msgs);

  /** Put a question into the composer without sending it. Text the person wrote stays above it. */
  function place(text) {
    const ta = chatTa(), { pane, msgs } = current;
    if (!ta) return false;
    const last = placed.get(msgs);
    const own = last && pane.draft === last.value ? last.own : pane.draft;
    ta.value = (own.trim() ? own.trimEnd() + "\n\n" : "") + text;
    placed.set(msgs, { own, value: ta.value });
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(ta.value.length, ta.value.length);
    ta.scrollTop = ta.scrollHeight;
    return true;
  }

  /** A screen that keeps its own state marks its root. Repaints leave it in place, with the focus and the pointer. */
  const live = () => $("#view > [data-live-view]");
  /** True while the screen must stay: it is a live one, or a pack's own question is open beside the frame that asked it. */
  const held = (r) => !!(live() || (active(r) && current.frame?.isConnected && $("#screenChat")));

  /** Redraws only the conversation. Returns false when the rest of the screen changed too. */
  function repaint(view) {
    const next = document.createElement("template");
    next.innerHTML = view;
    const box = next.content.querySelector("#screenChat"), now = $("#screenChat");
    if (!live()) {
      const frame = next.content.querySelector("iframe.pk-frame");
      if (!box || frame?.getAttribute("src") !== current.frame.getAttribute("src")) return false;
    }
    if (!box) now?.remove();
    else if (!now) $("#view").append(box);
    else {
      chatPaintWithVideo(now, box.innerHTML);
      now.className = box.className;
    }
    return true;
  }

  // A task, a project and an embedded conversation have their own chat controls.
  function canRequest({ proj, place, task, welcome } = {}) {
    const r = route();
    return !proj && !place && !task && !welcome && r && r !== "chat" && r !== "bots"
      && $("#view").dataset.route === r && !$("dialog[open], [data-compact-chat]:not(#screenChat) .chat-main");
  }

  /** A draft fills this screen’s composer. A separate request returns its newly created pane. */
  async function open({ draft = "", focus = false, request } = {}) {
    // Independent requests get a fresh pane. Never send a previous question or its attachments with one.
    if (opening) return false;
    if (request && current) fold(false);
    if (current && active(route()) && draft) return place(draft);
    if (focus && $("#screenChat")) { chatTa()?.focus({ preventScroll: true }); return true; }
    if (current) return false;
    // An embedded pack conversation already owns the compact pane.
    if ($("[data-compact-chat] .chat-main")) { if (!draft) screenAiMenu(); return false; }
    const r = route(), valid = () => route() === r && $("#view").dataset.route === r
      && !$("[data-compact-chat] .chat-main") && (!request?.valid || request.valid());
    opening = true;
    try {
      await loadChat();
      if (!valid()) return false;
      const pack = packAiOf(r), screen = screenAiTitle(r);
      const title = tr("{0}について", { 0: screen });
      const prefix = request ? "" : pack ? packAiDraft(pack, screen) : tr("「{0}」の画面について。", { 0: screen }) + "\n";
      const previous = CH.panes[CH.ap];
      let replaced;
      let pane = !request && CH.panes.find(p => origins.get(p.msgs)?.route === r);
      if (!pane) {
        const before = CH.panes.slice();
        pane = await chatCreateDraft(request?.text || "", { ...request, valid, place: "" });
        if (!pane) {
          if (!draft && !request && valid() && packCommunity.eligible(pack)) screenAiMenu();
          return false;
        }
        replaced = before[CH.ap];
        for (const p of before) if (origins.get(p.msgs)?.route === r) origins.delete(p.msgs);
        origins.set(pane.msgs, { route: r, prefix });
      } else await chatActivate(CH.panes.indexOf(pane));
      if (!valid() || CH.panes[CH.ap] !== pane) return false;
      current = { ...origins.get(pane.msgs), pane, msgs: pane.msgs, title, previous, replaced,
        frame: $("#view iframe.pk-frame") };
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
      if (draft) return place(draft);
      const ta = chatTa();
      ta.focus({ preventScroll: true });
      ta.setSelectionRange(ta.value.length, ta.value.length);
      return request ? pane : true;
    } finally { opening = false; }
  }

  /** A button on the screen starts a request here. It is sent right away when the person chose that in Settings
   *  (ask_mode), and never together with text they had left in the composer. */
  async function ask(text, title) {
    if (!await open({ draft: text })) return false;
    const { pane } = current;
    if (!pane.cur && !pane.msgs.length) pane.title = title;
    if (CH.askMode === "send" && !chatBusy() && !pane.imgs.length && !pane.files.length && chatTa()?.value === text) await chatSend();
    return true;
  }

  function fold(focus = true) {
    if (!current) return;
    screenAiMenuClose();
    const { pane, previous, replaced } = current, r = route(), kept = held(r);
    chatStash(pane);
    // Dismissing an untouched composer must not displace an existing conversation.
    if (active(route()) && !pane.cur && !pane.msgs.length && !pane.draft && !pane.imgs.length && !pane.files.length) {
      if (replaced) CH.panes[CH.ap] = replaced;
      else if (CH.panes.length > 1) CH.panes.splice(CH.ap, 1);
      CH.ap = Math.max(0, CH.panes.indexOf(previous));
      chatSavePanes();
    }
    $("#screenChat")?.remove();
    $("#view [data-chat-dock]")?.style.removeProperty("--chat-room");
    paint();
    if (kept && LAST_VIEW.r === r) LAST_VIEW = { r, html: viewHtml(r) };   // closing the chat is not a change of the screen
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
  /** True while this conversation is the one open beside the screen. */
  const holds = (msgs) => !!(active(route()) && current.msgs === msgs && $("#screenChat"));
  return { open, canRequest, ask, html, paint, look, fold, intro, ready, unsent, held, holds, repaint };
})();
