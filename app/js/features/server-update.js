/* Bridge — 本体の新しいコードに、サーバー（serve）がまだ切り替わっていないことを画面の上で知らせる
 * serve は進行中のチャットが無くなってから起動し直す（tools/autoreload.py）。チャットが続くと古いままなので、
 * 待っていること・今すぐ切り替える操作・切り替わったあとの再読み込みを出す。この PC の画面（localhost）だけ。 */
"use strict";

const SRVUP = { started: null, el: null, html: "", hidden: "", hiddenAt: 0, open: false, chats: 0, tick: 0 };   // the app update card (app-update.js) uses the same place

// Keep permission prompts above updates, regardless of arrival order or wrapping.
function topNoticeStack() {
  let stack = document.getElementById("topNotices");
  if (!stack) {
    stack = document.createElement("div");
    stack.id = "topNotices";
    document.body.append(stack);
  }
  return stack;
}

function srvUpShow(html, key) {
  if (SRVUP.hidden === key) return srvUpHide();
  if (!SRVUP.el) {
    SRVUP.el = document.createElement("div");
    SRVUP.el.setAttribute("role", "status");
    topNoticeStack().append(SRVUP.el);
  }
  if (SRVUP.html === html && SRVUP.el.className && !SRVUP.el.classList.contains("upc")) {
    SRVUP.el.dataset.key = key;   // newer code while waiting: keep the opened details and the focus
    return;
  }
  SRVUP.el.className = "srv-update";
  SRVUP.el.dataset.key = key;
  SRVUP.html = html;
  SRVUP.el.innerHTML = html;
  srvUpDetails(SRVUP.open);
}

// What the switch is waiting for: the running chats, each opening its conversation.
function srvUpWaitingHtml() {
  const runs = SRVUP.chats ? chatRuns().slice().sort((a, b) => a.started - b.started) : [];
  if (!runs.length) {
    return `<p class="srv-why">${SRVUP.chats
      ? tr("本体のコードが新しくなりました。進行中のチャット（{0}件）が終わると切り替わります", { 0: SRVUP.chats })
      : tr("本体のコードが新しくなりました。進行中の処理が終わると切り替わります")}</p>`;
  }
  const total = Math.max(SRVUP.chats, runs.length), shown = runs.slice(0, 4);
  const row = (run) => {
    const title = chatSess(run.sid)?.title || run.title || tr("新しい会話");
    const text = `<span class="chat-spin"></span><span class="srv-run-t"><b dir="auto">${esc(title)}</b><small>${esc(chatAgent(run.agent).label)} · <span data-srv-run="${esc(run.job)}">${esc(chatRunLine(run))}</span></small></span>`;
    return run.sid ? `<button type="button" class="srv-run" data-srv-chat="${esc(run.sid)}">${text}${I.right}</button>` : `<div class="srv-run">${text}</div>`;
  };
  return `<h4>${tr("終わるのを待っているチャット")}<span>${total}</span></h4>${shown.map(row).join("")}${total > shown.length ? `<p class="srv-why">${tr("ほか {0}件", { 0: total - shown.length })}</p>` : ""}`;
}
function srvUpFill() {
  const box = SRVUP.el?.querySelector(".srv-waiting");
  if (!box) return;
  const jobs = SRVUP.chats + ":" + (SRVUP.chats ? chatRuns().map((run) => run.job + (run.sid || "") + (chatSess(run.sid)?.title || run.title || "")).join("|") : "");
  if (box.dataset.jobs !== jobs) { box.dataset.jobs = jobs; box.innerHTML = srvUpWaitingHtml(); return; }
  for (const line of box.querySelectorAll("[data-srv-run]")) {   // only the text moves, so the focus stays
    const run = CH.runs[line.dataset.srvRun];
    if (run) line.textContent = chatRunLine(run);
  }
}
function srvUpDetails(open) {
  clearInterval(SRVUP.tick);
  const button = SRVUP.el?.querySelector("[data-srv-details]");
  SRVUP.open = !!button && open;
  if (!button) return;
  SRVUP.el.classList.toggle("expanded", open);
  button.setAttribute("aria-expanded", String(open));
  if (!open) return;
  srvUpFill();
  SRVUP.tick = setInterval(srvUpFill, 1000);
}
function srvUpHide() {
  clearInterval(SRVUP.tick);
  SRVUP.open = false;
  const el = SRVUP.el; SRVUP.el = null;
  if (!el?.classList.contains("upc") || MOTION_REDUCE.matches) { el?.remove(); return; }
  el.classList.add("leaving"); el.inert = true;   // the card lifts away
  setTimeout(() => el.remove(), 260);
}

function codexManagedPreferencesError(text) {
  return String(text || "").includes("Failed to synchronize managed preferences");
}

function canRestartDayShirube() {
  return SERVED && ["localhost", "127.0.0.1"].includes(location.hostname);
}

async function restartDayShirube(button) {
  if (button.disabled) return;
  button.disabled = true;
  try {
    const { started } = await api("/api/restart", {});
    toast(tr("切り替えています…"));
    if (!started) { setTimeout(() => location.reload(), 4000); return; }
    for (let attempt = 0; attempt < 60; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      let health;
      try { health = await api("/api/health"); } catch { continue; }
      if (health.reload?.started && health.reload.started !== started) { location.reload(); return; }
    }
    toast(tr("サーバーの再起動を確認できませんでした"), "err");
  } catch (ex) {
    toast(tr("切り替えられませんでした: {0}", { 0: ex.message }), "err");
  } finally {
    button.disabled = false;
  }
}

async function srvUpCheck() {
  let h;
  try { h = await api("/api/health"); } catch {
    if (APP_UPDATE_WORKING.includes(APPUP.data?.phase) && !APPUP.poll) {
      APPUP.poll = setTimeout(() => { APPUP.poll = 0; srvUpCheck(); }, 2000);
    }
    return;
  }
  if (!h.workspace || !h.core) return;
  const r = h.reload;
  const started = r?.started || "old";
  const switched = SRVUP.started !== null && SRVUP.started !== started;
  SRVUP.started = started;
  const before = APPUP.data?.current;
  const updated = before && h.app_update?.current !== before && h.app_update?.current === APPUP.data.version;
  const restored = !!APPUP.data?.restoring;
  appUpdateState(h.app_update);
  const close = closeBtn("data-srv-hide");
  if (updated) {
    appUpdateDone(h.app_update.current, before, restored);
    return;
  }
  if (!r) {
    srvUpShow(`${I.alert}<span>${tr("サーバーが前の版で動いています。進行中のチャットが終わると切り替わります")}</span>${close}`, "old");
    return;
  }
  if (r.pending) {
    if (r.error) {
      srvUpShow(`${I.alert}<span>${tr("本体の新しいコードを読み込めないので、前の版のまま動いています（serve のログの [自動再起動] を見てください）")}</span>${close}`, "error:" + r.since);
    } else if (r.waiting) {
      SRVUP.chats = h.chats || 0;
      const brief = h.chats ? tr("本体の更新待ち · チャット終了後に自動切り替え") : tr("本体の更新待ち · 処理終了後に自動切り替え");
      // Narrow windows use the short words, so it stays on one line
      srvUpShow(`<div class="srv-head"><span class="srv-text"><span class="srv-wide">${brief}</span><span class="srv-narrow">${tr("本体の更新待ち")}</span></span>
        <button type="button" class="link" data-srv-details aria-expanded="false" aria-controls="srvDetails">${tr("詳細")}${I.chevronDown}</button>
        <button type="button" class="btn sm" data-srv-now><span class="srv-wide">${tr("今すぐ切り替える")}</span><span class="srv-narrow">${tr("切り替える")}</span></button>${close}</div>
        <div class="srv-details" id="srvDetails" aria-live="off"><div><div class="srv-waiting"></div></div></div>`, "wait:" + r.since);
      if (SRVUP.open) srvUpFill();
    } else appUpdateNotice(h.app_update, close);
    return;
  }
  if (switched) {
    srvUpShow(`<span>${tr("サーバーが新しい版になりました。画面も再読み込みしてください")}</span><button class="btn sm primary" data-srv-reload>${I.refresh}${tr("再読み込み")}</button>${close}`, "done:" + started);
  } else if (!/^(done|news):/.test(SRVUP.el?.dataset.key || "")) appUpdateNotice(h.app_update, close);
}

document.addEventListener("click", async (e) => {
  const el = e.target instanceof Element ? e.target : null;
  if (!el) return;
  if (el.closest("[data-srv-hide]")) { SRVUP.hidden = SRVUP.el?.dataset.key || ""; SRVUP.hiddenAt = Date.now(); srvUpHide(); return; }
  const details = el.closest("[data-srv-details]");
  if (details) {
    const open = !SRVUP.open;
    srvUpDetails(open);
    if (open && SRVUP.chats > chatRuns().length) loadChat(true).then(srvUpFill, () => {});   // chats started in another window
    return;
  }
  const chat = el.closest("[data-srv-chat]");
  if (chat) { srvUpDetails(false); openChatSession(chat.dataset.srvChat); return; }
  const restart = el.closest("[data-srv-restart]");
  if (restart) return restartDayShirube(restart);
  if (el.closest("[data-srv-reload]")) { location.reload(); return; }
  if (el.closest("[data-srv-now]")) {
    const ok = tr("今すぐ切り替える");
    const title = tr("今すぐ新しい版に切り替えますか？");
    const note = tr("進行中のチャットやログインが途中で止まります。保存済みの会話は残ります。");
    if (!await askOk(`${title}\n${note}`, { ok, danger: true })) return;
    try { await api("/api/reload-now", {}); toast(tr("切り替えています…")); setTimeout(srvUpCheck, 6000); }
    catch (ex) {
      toast(tr("切り替えられませんでした: {0}", { 0: ex.message }), "err");
      srvUpCheck();
    }
  }
});

// 並べた画面では親の通知を共有し、各列には出さない。
if (SERVED && !document.documentElement.hasAttribute("data-column-frame") && ["localhost", "127.0.0.1"].includes(location.hostname)) {
  // The update card refreshes views registered by later deferred scripts.
  document.addEventListener("DOMContentLoaded", () => {
    setTimeout(srvUpCheck, 3000);
    setInterval(() => { if (document.visibilityState === "visible") srvUpCheck(); }, 20000);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") srvUpCheck(); });
  }, { once: true });
}
