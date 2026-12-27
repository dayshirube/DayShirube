/* PC chat screen requests after consent. Actions use the drawer of the chat the person is looking at, and wait until then. */
"use strict";

const chatScreenAct = (() => {
  const FRESH_SECONDS = 20;   // a reloaded page replays old events: those are not run again
  const HOLD_TICK = 400;
  const OFF_GROUPS = new Set(["chat", "settings", "packs", "claude", "pc", "passwords"]);
  const done = new Set();

  const allowed = (name) => !!name && !OFF_GROUPS.has(name) && !/^(settings|toolbox|pc-|extension)/.test(name);
  const frameOf = () => drawer.querySelector(".chp-screen-frame");

  async function inspect({ screen, tabs = [] }) {
    const entry = columnScreens().find(s => s.routes.includes(screen));
    const packs = (D.packs || []).filter(p => p.enabled && p.screens?.some(s => s.route === screen));
    const pack = packs[0];
    if (!entry || !allowed(entry.group) || !allowed(screen) || packs.length !== 1 || pack.permissions?.includes("network")) {
      return { error: "この画面はバックグラウンドで読めません。外部通信を使わないパックの画面だけが対象です" };
    }
    if (!Array.isArray(tabs) || tabs.length > 5 || tabs.some(t => typeof t !== "string" || !t.trim() || t.length > 60)) {
      return { error: "タブ名は5つまで指定できます" };
    }
    const { file, title } = pack.screens.find(s => s.route === screen);
    // A fresh sandbox per call. Keep a layout for the outline, but no focus, pointer or accessibility targets.
    const frame = document.createElement("iframe");
    frame.inert = true;
    frame.tabIndex = -1;
    frame.setAttribute("aria-hidden", "true");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.referrerPolicy = "no-referrer";
    frame.name = "dayshirube-lang=" + uiLanguage;
    frame.dataset.packInspect = "1";
    frame.dataset.packFrame = pack.id;
    frame.addEventListener("load", () => {
      if (frame.dataset.inspectLoaded) packFrameStop(frame);
      else frame.dataset.inspectLoaded = "1";
    });
    frame.style.cssText = "position:fixed;inset:0;width:1100px;height:840px;visibility:hidden;pointer-events:none;border:0";
    frame.src = "/pack-frame/" + [pack.id, ...file.split("/")].map(encodeURIComponent).join("/") + "?inspect=1";
    document.body.append(frame);
    try {
      const result = await screenAct.inspect(frame, tabs);
      if (!result.error && !result.screen) return { error: "画面から読み取れる内容がありません" };
      if (result.screen) result.screen = `バックグラウンド: ${title}（${screen}）\n${result.screen}`;
      return result;
    } finally {
      frame.remove();
    }
  }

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
    if (!screen || !allowed(name) || !allowed(screen.group)) return { error: `「${name}」は開けません。開ける画面: ${screens.filter((s) => allowed(s.group)).map((s) => s.group).join(", ")}` };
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

  /** A dialog that opens on the right takes the keyboard. Give it back to the chat box: the person's next Enter belongs there,
   * not to the form the AI just filled. */
  async function keepTyping(work) {
    const el = document.activeElement;
    const typing = el?.matches?.("textarea, input, [contenteditable]") && !drawer.contains(el);
    try { return await work(); } finally { if (typing && el.isConnected && document.activeElement !== el) el.focus({ preventScroll: true }); }
  }

  async function perform(e, job) {
    if (e.op === "open") return open(e.screen);
    const frame = frameOf();
    const name = frame?.dataset.route;
    if (!frame || !drawer.classList.contains("open")) return { error: "右パネルに画面が開いていません。op=open で開いてください" };
    const group = columnScreens().find((s) => s.routes.includes(name))?.group || name;
    if (!allowed(group) || !allowed(name)) return { error: "この画面は AI からは操作できません" };
    if (!frame.contentWindow?.screenAct) return { error: "画面の読み込みが終わっていません" };
    const labels = e.op === "review" ? { title: tr("AI が入れた内容"), filled: tr("ここを入れました"), review: tr("合っていれば、ここを押してください。AI は押しません。"),
      again: tr("もう一度見る"), empty: tr("（空）"), close: tr("案内を閉じる") } : undefined;
    return keepTyping(() => frame.contentWindow.screenAct.run({ op: e.op, target: e.target, value: e.value, say: e.say, labels, job }));
  }

  const paneOf = (run) => run.sid ? CH.panes.findIndex((p) => p.cur === run.sid) : paneOfMsgs(run.msgs);

  // The person is looking at this conversation.
  const front = (run) => document.visibilityState === "visible" && route() === "chat" && paneOf(run) >= 0 && CH.ap === paneOf(run);

  const phase = (run, e, name) => api("/api/chat", { action: "screen-phase", job: run.job, id: e.id, phase: name })
    .then((r) => r?.ok === true, () => false);

  /** Only the person's press on the notice moves them to the conversation. */
  async function bringChat(run) {
    // The hash changes synchronously, but boot.js closes the old drawer on hashchange.
    if (route() !== "chat") {
      await new Promise((resolve) => {
        window.addEventListener("hashchange", resolve, { once: true });
        location.hash = "#/chat";
      });
    }
    const pane = paneOf(run);
    if (pane >= 0) await chatActivate(pane);
    else if (run.sid) await chatOpen(run.sid);
  }

  function mark(run, id) {
    if (id) run.screenHold = id; else delete run.screenHold;
    if (typeof chatPaintSoft === "function") chatPaintSoft();
  }

  /** Never pull the person out of what they are doing: tell them once, and wait until they open the conversation. */
  async function untilFront(run, e) {
    if (front(run)) return true;
    if (!(await phase(run, e, "hold"))) return false;
    mark(run, e.id);
    const title = (chatSess(run.sid)?.title || run.title || tr("会話")).slice(0, 30);
    toast(tr("画面の操作を待っています: {0}", { 0: title }), "ok", { label: tr("開く"), lead: "", run: () => bringChat(run) });
    try {
      for (let tick = 1, seen = 0; ; tick++) {
        await new Promise((r) => setTimeout(r, HOLD_TICK));
        if (!CH.runs[run.job]) return false;
        seen = front(run) ? seen + 1 : 0;
        if (seen > 1) return true;   // two looks in a row: the panel has finished switching conversations
        if (tick % 12 === 0 && !(await phase(run, e, "held"))) return false;   // given up, or another window took it
      }
    } finally { if (run.screenHold === e.id) mark(run); }
  }

  /** A website can be opened, read and filled without the person being there. Pointing at a button needs them. */
  const outOfSight = async (run, e) => e.k === "screen-web" && !["web-review","chrome-open","chrome-browse","chrome-guide"].includes(e.op) && !front(run) && await chatWebAssist.background();

  async function foreground(run, e) {
    if (e.k === "screen-web" && ["chrome-open","chrome-browse","chrome-guide"].includes(e.op)) return chatWebAssist(e, run);
    if (!chatDockFits()) return { error: "窓の幅が狭いか「画面を並べる」の表示中のため、右に画面を開けません。窓を広げるか並べる表示を閉じてもらってから、もう一度試してください" };
    return e.k === "screen-web" ? chatWebAssist(e, run) : perform(e, run.job);
  }

  async function event(run, e) {
    if (done.has(e.id)) return;
    done.add(e.id);
    if (typeof paneOfMsgs !== "function") return;
    const behind = await outOfSight(run, e);   // also while the person is in another app
    if (!behind && document.visibilityState !== "visible") return;
    if (COLUMN_FRAME || (e.k === "screen-inspect") !== (e.op === "inspect")) return;
    // An old event is a replay after a reload. Only one that is still waiting for the person goes on.
    const old = Date.now() / 1000 - (+e.at || 0) > FRESH_SECONDS;
    if (old && (e.op === "inspect" || !(await phase(run, e, "held")))) return;
    let result;
    try {
      if (e.op === "inspect") result = await inspect(e);
      else if (behind) {
        if (!(await phase(run, e, "start"))) return;
        result = await chatWebAssist(e, run, true);
      } else {
        if (!(await untilFront(run, e)) || !(await phase(run, e, "start"))) return;
        result = await foreground(run, e);
      }
    } catch (error) { result = { error: error.message || String(error) }; }
    if (!result) return;
    try { await api("/api/chat", { action: "screen-result", job: run.job, id: e.id, result }); } catch { /* the conversation ended */ }
  }
  return { event, perform, allowed };
})();
