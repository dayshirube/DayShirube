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
    let result;
    for (let end = Date.now() + 6000; ; ) {   // a pack frame draws after its data arrives
      await new Promise((r) => setTimeout(r, 600));
      if (frame !== frameOf() || !drawer.classList.contains("open")) return { error: "右パネルを開けませんでした" };
      result = await frame.contentWindow.screenAct.run({ op: "look" });
      if (!/読み込み中|Loading/.test(result.screen || "") || Date.now() > end) break;
    }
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

  const paneOf = (run) => run.sid ? CH.panes.findIndex((p) => p.cur === run.sid) : paneOfMsgs(run.msgs);

  async function bringChat(run) {
    // The hash changes synchronously, but boot.js closes the old drawer on hashchange.
    if (route() !== "chat") {
      await new Promise((resolve) => {
        window.addEventListener("hashchange", resolve, { once: true });
        location.hash = "#/chat";
      });
    }
    if (route() !== "chat" || document.visibilityState !== "visible" || !chatDockFits()) return;
    const pane = paneOf(run);
    if (pane < 0 && run.sid) await chatOpen(run.sid);
    else if (pane >= 0 && CH.ap !== pane) await chatActivate(pane);
  }

  /** Called from chatApply for each "screen" event of a running conversation. */
  async function event(run, e) {
    if (done.has(e.id) || Date.now() / 1000 - (+e.at || 0) > FRESH_SECONDS) return;
    done.add(e.id);
    if (typeof paneOfMsgs !== "function" || document.visibilityState !== "visible") return;
    if (COLUMN_FRAME || (paneOf(run) < 0 && (!run.sid || !chatDockFits()))) return;
    let result;
    try {
      if (chatDockFits()) await bringChat(run);
      if (document.visibilityState !== "visible") return;
      if (!chatDockFits()) result = { error: "窓の幅が狭いか「画面を並べる」の表示中のため、右に画面を開けません。窓を広げるか並べる表示を閉じてもらってから、もう一度試してください" };
      else if (route() !== "chat" || CH.ap !== paneOf(run)) result = { error: "この会話の画面に切り替えられませんでした" };
      else result = await perform(e);
    } catch (error) { result = { error: error.message || String(error) }; }
    if (!result) return;
    try { await api("/api/chat", { action: "screen-result", job: run.job, id: e.id, result }); } catch { /* the conversation ended */ }
  }
  return { event, perform, allowed };
})();
