/* Keys for working without the mouse. One rule to remember:
 *   a letter alone moves to a screen (boot.js) · Shift + letter works on this screen · Alt works even while typing
 * f (letters on every control) is js/core/key-hints.js and Ctrl/⌘+K is command-palette.js. */
"use strict";

const keyActions = (() => {
  const blocked = () => !!document.querySelector("dialog[open], .ds-modal, body.dragging");

  function newChat() {
    const open = async () => { await chatNewConversation(); chatTa()?.focus(); };
    if (chatVisible()) return open();
    location.hash = "#/chat";
    whenView("chat", open);
  }
  function openChat(sid) {
    const open = async () => { await chatOpen(sid); chatTa()?.focus({ preventScroll: true }); };
    if (route() === "chat") return open();
    location.hash = "#/chat";
    whenView("chat", open);
  }
  /** Runs once the screen has been drawn after a move. */
  function whenView(name, run, left = 40) {
    if (route() === name && $("#view")?.dataset.route === name && $("#view .chat-input")) return void run();
    if (left) setTimeout(() => whenView(name, run, left - 1), 50);
  }
  // The order of the list beside the chat. When it is folded away, the newest conversation first.
  function stepChat(step) {
    const shown = [...document.querySelectorAll("#view .chat-side [data-chat-open]")].filter((el) => el.getClientRects().length).map((el) => el.dataset.chatOpen);
    const ids = [...new Set(shown.length ? shown
      : (CH.list || []).slice().sort((a, b) => String(b.updated || "").localeCompare(String(a.updated || ""))).map((x) => x.id))];
    if (!ids.length) return;
    const i = ids.indexOf(CH.cur);
    const id = i < 0 ? ids[step > 0 ? 0 : ids.length - 1] : ids[i + step];
    if (!id) return;
    openChat(id);
    document.querySelector(`#view .chat-side [data-chat-open="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest" });
  }
  function focusInput() {
    const field = chatVisible() && chatTa() || [...document.querySelectorAll("#view :is(input:not([type=checkbox], [type=radio], [type=hidden]), textarea, [contenteditable=true])")]
      .find((el) => !el.disabled && el.checkVisibility({ visibilityProperty: true, opacityProperty: true }));
    field?.focus();
    return !!field;
  }
  function finishTask() {
    const row = document.activeElement?.closest?.("#view [data-task]"), t = row && BY_ID[row.dataset.task];
    if (!t) { toast(tr("↑ ↓ でタスクを選んでから Shift+D で完了にします")); return; }
    const tick = row.querySelector(`[data-tick="${CSS.escape(t.id)}"]`);
    if (tick) tickTask(tick); else changeStatus(t.id, t.status === "done" ? "todo" : "done");
  }

  const SHIFT = {
    J: () => keyHints.scroll(1),
    K: () => keyHints.scroll(-1),
    I: focusInput,
    D: finishTask,
    E: () => { if (SERVED) toggleEdit(); },
  };

  document.addEventListener("keydown", (e) => {
    if (!e.isTrusted || e.defaultPrevented || e.isComposing) return;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
      // In an editor Ctrl/⌘+K makes a link
      if (blocked() || (keyHints.typing() && !document.activeElement.matches("input, .chat-input"))) return;
      e.preventDefault();
      commandPalette.open();
      return;
    }
    if (e.ctrlKey || e.metaKey || blocked()) return;
    if (e.altKey && !e.shiftKey) {
      // The code, because Option changes the character on a Mac
      if (e.code === "KeyN" && !e.repeat) { e.preventDefault(); newChat(); }
      else if ((e.key === "ArrowUp" || e.key === "ArrowDown") && route() === "chat" && (!keyHints.typing() || document.activeElement.matches(".chat-input"))) {
        e.preventDefault();
        stepChat(e.key === "ArrowUp" ? -1 : 1);
      }
      return;
    }
    if (e.altKey || !e.shiftKey || keyHints.typing()) return;
    const letter = e.key.toUpperCase();
    if (!Object.hasOwn(SHIFT, letter) || (e.repeat && !"JK".includes(letter))) return;
    e.preventDefault();
    SHIFT[letter]();
  });

  // Pressed inside a pack that has no use for them. Only keys that move or open something, never ones that change data.
  keyHints.onFrameKey(({ key, chord }, frame) => {
    if (key === "J" || key === "K") { keyHints.scroll(key === "J" ? 1 : -1, frame); return; }
    if (chord !== "palette" && !NAV_KEYS[key] && !["/", "?", "n"].includes(key)) return;
    frame.blur();
    window.focus();
    if (chord === "palette") { if (!blocked()) commandPalette.open(); return; }
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });

  return { newChat, openChat, focusInput };
})();
