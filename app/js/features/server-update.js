/* Bridge — 本体の新しいコードに、サーバー（serve）がまだ切り替わっていないことを画面の上で知らせる
 * serve は進行中のチャットが無くなってから起動し直す（tools/autoreload.py）。チャットが続くと古いままなので、
 * 待っていること・今すぐ切り替える操作・切り替わったあとの再読み込みを出す。この PC の画面（localhost）だけ。 */
"use strict";

const SRVUP = { started: null, el: null, html: "", hidden: "" };
const APPUP = { data: null, requested: false, poll: 0, busy: false };
const APP_UPDATE_WORKING = ["downloading", "verifying", "waiting", "installing"];

function appUpdateState(state) {
  const changed = Boolean(state) !== Boolean(APPUP.data);
  APPUP.data = state;
  if (changed) refreshDeveloperViews();
}

function appUpdateButton() {
  return APPUP.data ? `<button class="btn sm" type="button" data-app-update-check>${I.refresh}${tr("アプリの更新を確認")}</button>` : "";
}

function appUpdateNotice(state, close) {
  appUpdateState(state);
  if (!state) return srvUpHide();
  const { phase, error, current, version, progress } = state;
  const installing = APP_UPDATE_WORKING.includes(phase);
  if (installing || (phase === "checking" && APPUP.requested)) {
    if (!APPUP.poll) APPUP.poll = setTimeout(() => { APPUP.poll = 0; srvUpCheck(); }, 1500);
  }
  if (phase === "current" && APPUP.requested) toast(tr("DayShirube は最新版です"));
  if (phase === "error" && error === "check" && APPUP.requested) toast(tr("アプリの更新情報を確認できませんでした"), "err");
  if (phase !== "checking") APPUP.requested = false;
  if (!installing && phase !== "available" && !(phase === "error" && error === "install" && version)) return srvUpHide();

  const headline = installing ? tr("DayShirube を更新中") : phase === "error" ? tr("DayShirube を更新できませんでした") : tr("DayShirube の新しい版があります");
  const message = {
    downloading: tr("更新ファイルをダウンロードしています。"),
    verifying: tr("更新ファイルの署名と公証を確認しています。"),
    waiting: tr("実行中のチャットなどが終わると、更新を適用します。"),
    installing: tr("更新を適用しています。まもなく再起動します。"),
    error: tr("時間をおいてもう一度お試しください。"),
  }[phase] || tr("{0} から {1} へ更新できます。", { 0: current, 1: version });
  const determinate = phase === "downloading" && Number.isFinite(progress);
  const bar = installing && phase !== "waiting" ? `<div class="app-update-meter">
    <div class="app-update-track${determinate ? "" : " moving"}" role="progressbar" aria-label="${esc(message)}">
      <div class="app-update-fill"></div>
    </div>${determinate ? '<span class="app-update-percent" aria-hidden="true"></span>' : ""}</div>` : "";
  const action = installing ? "" : `<button class="btn sm primary" type="button" data-app-update-install ${APPUP.busy ? "disabled" : ""}>${tr(phase === "error" ? "もう一度試す" : "更新する")}</button>${close}`;
  srvUpShow(`<div class="app-update-icon" aria-hidden="true">${I.refresh}</div>
    <div class="app-update-copy"><strong>${esc(headline)}</strong><span>${esc(message)}</span></div>
    <div class="app-update-actions">${action}</div>${bar}`, `app:${phase}:${version}`);
  if (determinate && SRVUP.el) {
    const value = Math.max(0, Math.min(100, Math.round(progress)));
    const track = SRVUP.el.querySelector(".app-update-track");
    track.setAttribute("aria-valuenow", String(value));
    track.style.setProperty("--app-update-progress", `${value}%`);
    const percent = SRVUP.el.querySelector(".app-update-percent");
    if (percent.textContent !== `${value}%`) percent.textContent = `${value}%`;
  }
}

async function appUpdateAction(action) {
  if (APPUP.busy) return;
  APPUP.busy = true;
  SRVUP.hidden = "";
  if (action === "check") {
    APPUP.requested = true;
    closeDrawer();
    toast(tr("アプリの更新を確認しています…"));
  }
  try {
    const state = await api("/api/app-update", { action, version: APPUP.data?.version });
    appUpdateNotice(state, "");
    if (action === "check") await srvUpCheck();
  } catch {
    APPUP.requested = false;
    toast(tr("アプリの更新を開始できませんでした"), "err");
  } finally {
    APPUP.busy = false;
  }
}

function srvUpShow(html, key) {
  if (SRVUP.hidden === key) return srvUpHide();
  if (!SRVUP.el) {
    SRVUP.el = document.createElement("div");
    SRVUP.el.className = "srv-update";
    SRVUP.el.setAttribute("role", "status");
    document.body.append(SRVUP.el);
  }
  if (SRVUP.el.dataset.key === key && SRVUP.html === html) return;
  SRVUP.el.dataset.key = key;
  SRVUP.html = html;
  SRVUP.el.innerHTML = html;
}
function srvUpHide() { SRVUP.el?.remove(); SRVUP.el = null; }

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
  const updated = APPUP.data?.current && h.app_update?.current !== APPUP.data.current && h.app_update?.current === APPUP.data.version;
  appUpdateState(h.app_update);
  const close = `<button class="icon-btn sm" data-srv-hide title="${tr("閉じる")}" aria-label="${tr("閉じる")}">${I.x}</button>`;
  if (updated) {
    srvUpShow(`${I.check}<span>${esc(tr("DayShirube {0} に更新しました", { 0: h.app_update.current }))}</span><button class="btn sm primary" data-srv-reload>${tr("再読み込み")}</button>${close}`, "done:app:" + h.app_update.current);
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
      const msg = h.chats
        ? tr("本体のコードが新しくなりました。進行中のチャット（{0}件）が終わると切り替わります", { 0: h.chats })
        : tr("本体のコードが新しくなりました。進行中の処理が終わると切り替わります");
      srvUpShow(`${I.alert}<span>${msg}</span><button class="btn sm" data-srv-now>${tr("今すぐ切り替える")}</button>${close}`, "wait:" + r.since);
    } else appUpdateNotice(h.app_update, close);
    return;
  }
  if (switched) {
    srvUpShow(`<span>${tr("サーバーが新しい版になりました。画面も再読み込みしてください")}</span><button class="btn sm primary" data-srv-reload>${tr("再読み込み")}</button>${close}`, "done:" + started);
  } else if (!SRVUP.el?.dataset.key.startsWith("done:")) appUpdateNotice(h.app_update, close);
}

document.addEventListener("click", async (e) => {
  const el = e.target instanceof Element ? e.target : null;
  if (!el) return;
  if (el.closest("[data-app-update-check]")) return appUpdateAction("check");
  if (el.closest("[data-app-update-install]")) return appUpdateAction("install");
  if (el.closest("[data-srv-hide]")) { SRVUP.hidden = SRVUP.el?.dataset.key || ""; srvUpHide(); return; }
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
  setTimeout(srvUpCheck, 3000);
  setInterval(() => { if (document.visibilityState === "visible") srvUpCheck(); }, 20000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") srvUpCheck(); });
}
