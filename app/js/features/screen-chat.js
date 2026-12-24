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
  // The room each pack frame was last given for the chat.
  const rooms = new WeakMap();
  const active = (r) => {
    if (!current || current.route !== r || CH.panes[CH.ap] !== current.pane) return false;
    // Reading the history replaces the message array of the same conversation.
    if (current.sid && current.pane.cur === current.sid) current.msgs = current.pane.msgs;
    return current.pane.msgs === current.msgs;
  };
  const started = () => current.msgs.length > 0 || !!current.pane.cur;

  // The server keeps the screen a conversation was started on, so it is found again after its pane is closed.
  const RESUME_MS = 24 * 60 * 60 * 1000;
  const at = (x) => new Date(x.updated || 0).getTime();
  const history = (r) => (CH.list || []).filter(x => x.from_screen === r).sort((a, b) => at(b) - at(a));
  /** The conversation to continue: the newest one here, while it is recent or its reply has not been read. */
  function recent(r) {
    const x = history(r)[0];
    return x && !x.running && (runOfSid(x.id) || CH.unread.has(x.id) || Date.now() - at(x) < RESUME_MS) ? x : null;
  }

  function html(r, content) {
    if (!active(r) || content.includes("<div data-compact-chat")) return "";
    const others = history(r).some(x => x.id !== current.pane.cur);
    return `<aside id="screenChat" data-compact-chat class="${started() ? "conversation" : "empty-chat"}" aria-label="${tr("この画面について聞く")}">
      <header>${aiOrb()}<b>${esc(current.title)}</b><div class="memo-spacer"></div>
        ${started() ? iconBtn(I.plus, tr("新しい会話"), "data-screen-new") : ""}
        ${others ? iconBtn(I.history, tr("この画面の会話"), 'data-screen-history aria-haspopup="menu" aria-expanded="false"') : ""}
        ${iconBtn(I.ellipsis, tr("その他"), 'data-screen-options aria-haspopup="menu" aria-expanded="false"')}
        <button type="button" class="btn sm" data-screen-full>${I.expand}${tr("チャットで開く")}</button>
        ${closeBtn("data-screen-fold", { label: "たたむ" })}</header>
      <p class="screen-chat-about"></p>
      ${chatPaneHtml(CH.ap, true)}
    </aside>`;
  }

  function paint() {
    const box = $("#screenChat");
    $("#packAiBtn")?.setAttribute("aria-expanded", String(!!box));
    if (box) { orbChat.unpin(); orbChat.follow(box); }
    if (!box) { current = null; sizes.disconnect(); makeRoom(); return; }
    const ta = $(".chat-input", box);
    ta.rows = 1;
    if (!chatLocked()) {
      const own = PACK_CHAT.get(current.route)?.placeholder, hint = typeof own === "function" ? own() : own;
      ta.placeholder = started() ? tr("続けて聞く…") : tr(hint || "この画面について聞く…");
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
    makeRoom();
  }
  const FRAMES = "#view iframe.pk-frame:not(.pk-slot-frame)";
  /** How much of the bottom of a pack's frame lies under the chat, as a CSS length. "" while nothing does. */
  function covered(frame) {
    const box = $("#screenChat");
    if (!box || !frame?.matches(FRAMES)) return "";
    const a = box.getBoundingClientRect(), b = frame.getBoundingClientRect();
    return a.left < b.right && a.right > b.left && a.top < b.bottom ? Math.ceil(b.bottom - a.top) + 12 + "px" : "";
  }
  /** Lets the end of a pack's page scroll out from under the chat (pack-ui.css). A frame that loads later asks with ui.style. */
  function makeRoom() {
    for (const frame of $$(FRAMES)) {
      const room = covered(frame);
      if ((rooms.get(frame) || "") === room) continue;
      rooms.set(frame, room);
      frame.contentWindow?.postMessage({ dayshirube: 1, style: { "--chat-room": room } }, "*");
    }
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

  /** A draft fills this screen’s composer. A separate request returns its newly created pane.
   *  session: a past conversation of this screen. into: the pane it (or a fresh composer) replaces. */
  async function open({ draft = "", focus = false, request, session = "", into } = {}) {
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
      let pane = !request && !session && !into && CH.panes.find(p => origins.get(p.msgs)?.route === r);
      const sid = session || (!pane && !request && !draft && !into && recent(r)?.id) || "";
      let loading;
      if (sid) pane = CH.panes.find(p => p.cur === sid);
      if (!pane) {
        const before = CH.panes.slice();
        pane = await chatCreateDraft(request?.text || "", { ...request, valid, place: "", into });
        if (!pane) {
          if (!draft && !request && valid() && packCommunity.eligible(pack)) screenAiMenu();
          return false;
        }
        replaced = before[CH.ap];
        for (const p of before) if (origins.get(p.msgs)?.route === r) origins.delete(p.msgs);
        if (sid) loading = chatOpen(sid);   // the pane shows "loading" until the history arrives
      } else await chatActivate(CH.panes.indexOf(pane));
      if (!valid() || CH.panes[CH.ap] !== pane) return false;
      if (!origins.has(pane.msgs)) origins.set(pane.msgs, { route: r, prefix });
      current = { ...origins.get(pane.msgs), pane, msgs: pane.msgs, sid: pane.cur, title, previous, replaced,
        frame: $("#view iframe.pk-frame") };
      $("#view").insertAdjacentHTML("beforeend", html(r, ""));
      paint();
      chatDraftObserve();
      chatScroll(CH.ap);
      if (pane.cur) { CH.unread.delete(pane.cur); chatSaveUnread(); chatReadNotify(pane.cur); }
      const box = $("#screenChat");
      if (!into) orbChat.morph(orbChat.bounds($("#packAiBtn")), orbChat.bounds(box));
      if (draft) return place(draft);
      const ta = chatTa();
      ta.focus({ preventScroll: true });
      ta.setSelectionRange(ta.value.length, ta.value.length);
      if (loading) {
        const height = box.offsetHeight;
        await loading;
        if (box.isConnected && active(r)) {
          paint();   // the composer may have been drawn again with the hint of the chat screen
          orbChat.grow(box, height);
        }
        if (pane.cur === sid) origins.set(pane.msgs, { route: r, prefix });
      }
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

  /** Shows another conversation (or a fresh composer) here. It takes over the pane, so the chat screen gains no window. */
  async function swap(session = "") {
    const { pane } = current;
    if (opening || (session && pane.cur === session)) return;
    // An unsent question follows the person into the conversation they pick.
    const kept = !pane.cur && !pane.msgs.length ? { draft: pane.draft, imgs: pane.imgs, files: pane.files } : null;
    if (kept) { Object.assign(pane, { draft: "", imgs: [], files: [] }); $("#screenChat .chat-input").value = ""; }
    fold(false);
    await open({ session, into: CH.panes[CH.ap] });
    if (!kept || !current) return;
    const { pane: next } = current, ta = chatTa();
    next.imgs = [...next.imgs, ...kept.imgs];
    next.files = [...next.files, ...kept.files];
    chatPaintImgs(CH.ap);
    if (!kept.draft.trim() || !ta) return;
    ta.value = [ta.value.trimEnd(), kept.draft].filter(Boolean).join("\n\n");
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function historyMenu() {
    const m = screenAiMenuNew("[data-screen-history]");
    if (!m) return;
    m.classList.add("screen-chat-history");
    m.innerHTML = history(current.route).slice(0, 30).map(x => {
      const mark = runOfSid(x.id) ? `<span class="chat-spin" role="img" aria-label="${tr("応答中")}"></span>`
        : CH.unread.has(x.id) ? `<span class="memo-src chat-new">${tr("新着")}</span>` : "";
      return `<button type="button" role="menuitem" data-screen-session="${esc(x.id)}"${x.id === current.pane.cur ? ' aria-current="true"' : ""}>
        <span>${esc(x.title)}</span>${mark}<small>${esc(agoText(x.updated))}</small></button>`;
    }).join("");
    screenAiMenuShow(m);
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
    const panel = orbChat.lift($("#screenChat"));
    $("#view [data-chat-dock]")?.style.removeProperty("--chat-room");
    paint();
    if (kept && LAST_VIEW.r === r) LAST_VIEW = { r, html: viewHtml(r) };   // closing the chat is not a change of the screen
    chatDraftObserve();
    if (focus) {
      const button = $("#packAiBtn");
      // Focus only comes back here. The button's tooltip would cover the panel on its way.
      button?.setAttribute("data-tip-quiet", "");
      button?.focus({ preventScroll: true });
      button?.removeAttribute("data-tip-quiet");
      orbChat.leave(orbChat.bounds(button), panel);
    }
  }

  document.addEventListener("click", e => {
    const past = e.target.closest?.("[data-screen-session]");
    if (past && current) { screenAiMenuClose(); swap(past.dataset.screenSession); return; }
    if (!e.target.closest?.("#screenChat")) return;
    if (e.target.closest("[data-screen-new]")) { swap(); return; }
    if (e.target.closest("[data-screen-history]")) { historyMenu(); return; }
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
  orbActions($("#packAiBtn"), {
    view: $("#view"),
    ask: draft => open({ draft }),
    async voice() {
      const screen = route();
      if (!await open() || !active(screen) || route() !== screen) return;
      const mic = $("#screenChat [data-chat-mic]");
      if (!mic || mic.disabled) return toast(tr("このブラウザは音声入力に対応していません（Chrome か Edge で開いてください）"), "err");
      if (mic.getAttribute("aria-pressed") !== "true") mic.click();
    },
    async recent() {
      await loadChat(true);
      return [...(CH.list || [])].sort((a, b) => at(b) - at(a));
    },
    resume: row => row.from_screen === route() ? open({ session: row.id }) : chatNotice(row.id),
  });
  orbChat.drops($("#packAiBtn"), async (text, files) => {
    const screen = route();
    if (!await open() || !active(screen) || route() !== screen) return;
    const ta = chatTa();
    if (!ta || !ta.closest("#screenChat")) return;
    if (text) {
      ta.value += (ta.value ? "\n\n" : "") + text;
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      ta.setSelectionRange(ta.value.length, ta.value.length);
    }
    if (files.length) await chatAddImages(CH.ap, files);
  }, message => toast(message, "err"));

  return { open, canRequest, ask, html, paint, look, fold, intro, ready, unsent, held, holds, repaint, covered };
})();
