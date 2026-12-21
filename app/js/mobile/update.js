/* Bridge — スマホの画面で、本体の新しいコードにサーバー（serve）がまだ切り替わっていないことを上に知らせる
 * PC の画面の server-update.js と同じ /api/health を見る。「今すぐ切り替える」は /api/reload-now（tools/autoreload.py）。
 * 読み込む順: mobile.js のあと（api・IC・tr を使う） */
"use strict";

const MUP = { started: null, el: null, html: "", hidden: "", open: false, chats: 0 };
const IC_ALERT = I.alert;

function mupShow(html, key) {
  if (MUP.hidden === key) return mupHide();
  if (!MUP.el) {
    MUP.el = document.createElement("div");
    MUP.el.className = "m-srv-update";
    MUP.el.setAttribute("role", "status");
    document.body.append(MUP.el);
  }
  MUP.el.dataset.key = key;   // newer code while waiting keeps the opened details
  if (MUP.html === html && MUP.el.firstChild) return;
  MUP.html = html;
  MUP.el.innerHTML = html;
  mupDetails(MUP.open);
}
function mupHide() { MUP.el?.remove(); MUP.el = null; MUP.open = false; }

// What the switch is waiting for: the running chats, each opening its conversation
function mupFill() {
  const box = MUP.el?.querySelector(".m-srv-waiting");
  if (!box) return;
  const runs = MUP.chats ? [...(M.running || [])].sort((a, b) => Date.parse(a.started) - Date.parse(b.started)) : [];
  if (!runs.length) {
    box.innerHTML = `<p>${MUP.chats ? tr("本体のコードが新しくなりました。進行中のチャット（{0}件）が終わると切り替わります", { 0: MUP.chats })
      : tr("本体のコードが新しくなりました。進行中の処理が終わると切り替わります")}</p>`;
    return;
  }
  const total = Math.max(MUP.chats, runs.length), shown = runs.slice(0, 4);
  box.innerHTML = `<h4>${tr("終わるのを待っているチャット")}<span>${total}</span></h4>` + shown.map((run) => {
    const title = (M.sessions || []).find((x) => x.id === run.session)?.title || tr("新しい会話");
    const agent = (M.agents || []).find((x) => x.id === run.agent)?.label || "", began = Date.parse(run.started || "");
    const text = `<i class="m-spin"></i><span><b dir="auto">${esc(title)}</b><small>${esc([agent, began && tr("{0}分", { 0: Math.max(1, Math.round((Date.now() - began) / 60000)) })].filter(Boolean).join(" · "))}</small></span>`;
    return run.session ? `<button type="button" class="m-srv-run" data-mup-chat="${esc(run.session)}">${text}</button>` : `<div class="m-srv-run">${text}</div>`;
  }).join("") + (total > shown.length ? `<p>${tr("ほか {0}件", { 0: total - shown.length })}</p>` : "");
}
async function mupLoad() { if (MUP.chats) await loadSessions(true); mupFill(); }
function mupDetails(open) {
  const button = MUP.el?.querySelector("[data-mup-details]");
  MUP.open = !!button && open;
  if (!button) return;
  MUP.el.classList.toggle("expanded", open);
  button.setAttribute("aria-expanded", String(open));
  if (open) mupFill();
}

async function mupCheck() {
  let h;
  try { h = await api("/api/health"); } catch { return; }
  if (!h.workspace || !h.core) return;
  const r = h.reload;
  const started = r?.started || "old";
  const switched = MUP.started !== null && MUP.started !== started;
  MUP.started = started;
  const close = mClose("data-mup-hide");
  if (!r) {
    mupShow(`${IC_ALERT}<span>${tr("サーバーが前の版で動いています。進行中のチャットが終わると切り替わります")}</span>${close}`, "old");
    return;
  }
  if (r.pending) {
    if (r.error) {
      mupShow(`${IC_ALERT}<span>${tr("本体の新しいコードを読み込めないので、前の版のまま動いています（serve のログの [自動再起動] を見てください）")}</span>${close}`, "error:" + r.since);
    } else if (r.waiting) {
      MUP.chats = h.chats || 0;
      mupShow(`<div class="m-srv-head"><span>${tr("本体の更新待ち")}</span>
        <button type="button" class="m-srv-more" data-mup-details aria-expanded="false" aria-controls="mupDetails">${tr("詳細")}${I.chevronDown}</button>
        <button type="button" class="m-srv-btn" data-mup-now aria-label="${tr("今すぐ切り替える")}">${tr("切り替える")}</button>${close}</div>
        <div class="m-srv-details" id="mupDetails" aria-live="off"><div><div class="m-srv-waiting"></div></div></div>`, "wait:" + r.since);
      if (MUP.open) mupLoad();
    } else mupHide();
    return;
  }
  if (switched) {
    mupShow(`<span>${tr("サーバーが新しい版になりました。画面も再読み込みしてください")}</span><button class="m-srv-btn primary" data-mup-reload>${tr("再読み込み")}</button>${close}`, "done:" + started);
  } else if (MUP.el && !MUP.el.dataset.key.startsWith("done:")) mupHide();
}

// 部品（DSUI）の言葉をスマホの画面の言語に合わせる
window.DSUI_HOST ||= { t: (s, v) => tr(s, v), locale: () => uiLocale() };

document.addEventListener("click", async (e) => {
  const el = e.target instanceof Element ? e.target : null;
  if (!el) return;
  if (el.closest("[data-mup-hide]")) { MUP.hidden = MUP.el?.dataset.key || ""; mupHide(); return; }
  if (el.closest("[data-mup-details]")) { mupDetails(!MUP.open); if (MUP.open) mupLoad(); return; }
  const chat = el.closest("[data-mup-chat]");
  if (chat) { mupDetails(false); mSwitchTab("chat"); if (chat.dataset.mupChat !== M.chat.sid) openSession(chat.dataset.mupChat); return; }
  if (el.closest("[data-mup-reload]")) { location.reload(); return; }
  if (el.closest("[data-mup-now]")) {
    if (!(await DSUI.confirm(tr("今すぐ新しい版に切り替えますか？"), { body: tr("進行中のチャットやログインが途中で止まります。保存済みの会話は残ります。"), ok: tr("切り替える") }))) return;
    try { await api("/api/reload-now", {}); toast(tr("切り替えています…")); setTimeout(mupCheck, 6000); }
    catch (ex) { toast(tr("切り替えられませんでした: {0}", { 0: ex.message }), { err: true }); mupCheck(); }
  }
});

setTimeout(mupCheck, 3000);
setInterval(() => { if (document.visibilityState === "visible") mupCheck(); }, 20000);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") mupCheck(); });
