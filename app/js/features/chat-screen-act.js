/* The chat AI operates the screen beside the chat (tools/chat_screen.py sends the chat event "screen").
 * Runs only on the PC screen that shows the conversation, in the right panel, and never on screens that change
 * settings, permissions or packs. The person allowed it on an approval card first. */
"use strict";

const chatScreenAct = (() => {
  const FRESH_SECONDS = 20;   // a reloaded page replays old events: those are not run again
  const OFF_GROUPS = new Set(["chat", "settings", "packs", "claude", "pc"]);
  const done = new Set();

  const allowed = (name) => !!name && !OFF_GROUPS.has(name) && !/^(settings|toolbox|pc-|extension)/.test(name);
  const frameOf = () => drawer.querySelector(".chp-screen-frame");

  async function ready(win, name) {
    for (let end = Date.now() + 10000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
      try {
        const view = win.document.getElementById("view");
        if (win.screenAct && view?.dataset.route === name && !view.querySelector(".loading-screen, .ds-loading")) return true;
      } catch { return false; }
    }
    return false;
  }

  async function open(name) {
    const screens = columnScreens(), screen = screens.find((s) => s.group === name) || screens.find((s) => s.routes.includes(name));
    if (!screen || !allowed(screen.group)) return { error: `「${name}」は開けません。開ける画面: ${screens.filter((s) => allowed(s.group)).map((s) => s.group).join(", ")}` };
    const route = screen.routes.includes(name) ? name : columnScreenTarget(screen);
    await chpOpen({ kind: "screen", id: screen.group });
    const frame = frameOf();
    if (!frame) return { error: "右パネルを開けませんでした" };
    if (frame.dataset.route !== route) columnNavigate(frame, route);
    if (!(await ready(frame.contentWindow, route))) return { error: "画面の読み込みが終わりませんでした" };
    await new Promise((r) => setTimeout(r, 600));   // a pack frame draws after its data arrives
    const result = await frame.contentWindow.screenAct.run({ op: "look" });
    return { ...result, screen: `画面: ${screen.title}（${route}）\n${result.screen || ""}` };
  }

  async function perform(e) {
    if (e.op === "open") return open(e.screen);
    const frame = frameOf();
    const name = frame?.dataset.route;
    if (!frame || !drawer.classList.contains("open")) return { error: "右パネルに画面が開いていません。op=open で開いてください" };
    const group = columnScreens().find((s) => s.routes.includes(name))?.group || name;
    if (!allowed(group) || !allowed(name)) return { error: "この画面は AI からは操作できません" };
    if (!frame.contentWindow?.screenAct) return { error: "画面の読み込みが終わっていません" };
    return frame.contentWindow.screenAct.run({ op: e.op, target: e.target, value: e.value });
  }

  /** The window in front that holds the conversation switches to it, so the AI can work beside it. */
  async function bringChat(pane) {
    if (document.visibilityState !== "visible" || !chatDockFits()) return;
    if (route() !== "chat") location.hash = "#/chat";
    for (let end = Date.now() + 4000; Date.now() < end && !chatVisible(); ) await new Promise((r) => setTimeout(r, 100));
    if (CH.ap !== pane) await chatActivate(pane);
  }

  /** Called from chatApply for each "screen" event of a running conversation. */
  async function event(run, e) {
    if (done.has(e.id) || Date.now() / 1000 - (+e.at || 0) > FRESH_SECONDS) return;
    done.add(e.id);
    const pane = typeof paneOfMsgs === "function" ? paneOfMsgs(run.msgs) : -1;
    if (pane >= 0 && !chatVisible(pane)) await bringChat(pane);
    let result;
    if (pane < 0 || !chatVisible(pane) || !chatDockFits()) result = null;   // another PC window, or the phone, may show it
    else {
      try { result = await perform(e); } catch (error) { result = { error: error.message || String(error) }; }
    }
    if (!result) return;
    try { await api("/api/chat", { action: "screen-result", job: run.job, id: e.id, result }); } catch { /* the conversation ended */ }
  }
  return { event, perform, allowed };
})();
