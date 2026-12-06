/* Bridge — スマホの画面で、本体の新しいコードにサーバー（serve）がまだ切り替わっていないことを上に知らせる
 * PC の画面の server-update.js と同じ /api/health を見る。「今すぐ切り替える」は /api/reload-now（tools/autoreload.py）。
 * 読み込む順: mobile.js のあと（api・IC・tr を使う） */
"use strict";

const MUP = { started: null, el: null, html: "", hidden: "" };
const IC_ALERT = '<svg viewBox="0 0 24 24"><path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h.01"/></svg>';

function mupShow(html, key) {
  if (MUP.hidden === key) return mupHide();
  if (!MUP.el) {
    MUP.el = document.createElement("div");
    MUP.el.className = "m-srv-update";
    MUP.el.setAttribute("role", "status");
    document.body.append(MUP.el);
  }
  if (MUP.el.dataset.key === key && MUP.html === html) return;
  MUP.el.dataset.key = key;
  MUP.html = html;
  MUP.el.innerHTML = html;
}
function mupHide() { MUP.el?.remove(); MUP.el = null; }

async function mupCheck() {
  let h;
  try { h = await api("/api/health"); } catch { return; }
  if (!h.workspace || !h.core) return;
  const r = h.reload;
  const started = r?.started || "old";
  const switched = MUP.started !== null && MUP.started !== started;
  MUP.started = started;
  const close = `<button class="m-srv-x" data-mup-hide aria-label="${tr("閉じる")}">${IC.x}</button>`;
  if (!r) {
    mupShow(`${IC_ALERT}<span>${tr("サーバーが前の版で動いています。進行中のチャットが終わると切り替わります")}</span>${close}`, "old");
    return;
  }
  if (r.pending) {
    if (r.error) {
      mupShow(`${IC_ALERT}<span>${tr("本体の新しいコードを読み込めないので、前の版のまま動いています（serve のログの [自動再起動] を見てください）")}</span>${close}`, "error:" + r.since);
    } else if (r.waiting) {
      const msg = h.chats
        ? tr("本体のコードが新しくなりました。進行中のチャット（{0}件）が終わると切り替わります", { 0: h.chats })
        : tr("本体のコードが新しくなりました。進行中の処理が終わると切り替わります");
      mupShow(`${IC_ALERT}<span>${msg}</span><button class="m-srv-btn" data-mup-now>${tr("今すぐ切り替える")}</button>${close}`, "wait:" + r.since);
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
