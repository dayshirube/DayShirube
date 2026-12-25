/* Bridge — 予定の通知
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= 予定の通知（このタブを開いている間だけ。会議は数分前、作業は開始時刻） =================
const NOTIFY = { on: localStorage.getItem("focus-notify") === "on", sent: new Set(), win: null };
// OS の予定通知（preferences.notify_os）が使えるときは、通知画面から「今日は止める／再開」を選べる
const notifyWin = () => NOTIFY.win?.enabled && NOTIFY.win.available;
function renderNotifyBtn() {
  const b = $("#notifyBtn"); if (!b) return;
  const on = notifyWin() ? !NOTIFY.win.muted : NOTIFY.on;
  b.classList.toggle("on", on); b.classList.toggle("muted", !!(notifyWin() && NOTIFY.win.muted));
  const dialog = $("#notifyDlg");
  if (!dialog) return;
  const status = notifyWin()
    ? (on ? "OS の予定通知はオンです" : "OS の予定通知を今日だけ停止中です")
    : (on ? "ブラウザの予定通知はオンです" : "ブラウザの予定通知はオフです");
  dialog.querySelector("[data-notify-status]").textContent = tr(status);
  dialog.querySelector("[data-notify-toggle]").textContent = tr(notifyWin()
    ? (on ? "今日だけ止める" : "予定通知を再開")
    : (on ? "予定通知をオフ" : "予定通知をオン"));
}

function showNotifications() {
  if ($("#notifyDlg")) return;
  const dialog = document.createElement("dialog");
  dialog.id = "notifyDlg";
  dialog.className = "ask notify-dialog";
  dialog.setAttribute("aria-labelledby", "notifyTitle");
  dialog.innerHTML = `<form method="dialog">
    <header class="ask-head">
      <h3 id="notifyTitle">${tr(SERVED ? "通知履歴" : "通知")}</h3>
      <div class="head-actions">
        ${SERVED ? `${iconBtn(I.checks, tr("すべて既読にする"), "data-notify-read-all disabled", { cls: "" })}` : ""}
        ${closeBtn('data-notify-close autofocus', { cls: "", escKey: true, submit: true })}
      </div>
    </header>
    ${SERVED ? `<section data-notify-history>
      <div class="seg notify-history-filters" role="group" aria-label="${tr("通知の種類")}">
        <button type="button" class="on" data-notify-filter="all" aria-pressed="true">${tr("すべて")}</button>
        <button type="button" data-notify-filter="task" aria-pressed="false">${tr("タスク")}</button>
        <button type="button" data-notify-filter="ai" aria-pressed="false">${tr("AI")}</button>
        <button type="button" data-notify-filter="meeting" aria-pressed="false">${tr("会議")}</button>
      </div>
      <p role="status" data-notify-history-status></p>
      <ul class="notify-history-list"></ul>
    </section>` : ""}
    <p data-notify-status role="status"></p>
    <div class="ask-actions">
      <button type="button" class="btn" data-notify-toggle></button>
      ${SERVED ? `${iconBtn(I.settings, tr("通知設定"), "", { cls: "", href: "#/settings?tab=notify" })}` : ""}
    </div></form>`;
  const toggle = dialog.querySelector("[data-notify-toggle]");
  toggle.addEventListener("click", async () => {
    toggle.disabled = true;
    try { await toggleNotify(); } finally { toggle.disabled = false; }
  });
  dialog.querySelector("a")?.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  renderNotifyBtn();
  paintNotificationHistory();
  bindNotificationHistory(dialog);
  showDismissibleDialog(dialog);
}

async function loadNotifyWin() { if (!SERVED) return; try { NOTIFY.win = await api("/api/notify"); } catch { NOTIFY.win = null; } renderNotifyBtn(); }
async function toggleNotify() {
  if (notifyWin()) {
    try { NOTIFY.win = await api("/api/notify", { mute: !NOTIFY.win.muted }); } catch (e) { toast(tr("切り替えられませんでした: {error}", { error: e.message }), "err"); return; }
    renderNotifyBtn(); toast(NOTIFY.win.muted ? tr("今日は計画の通知を止めました（明日はまた知らせます）") : tr("計画の通知を再開しました"), "ok"); return;
  }
  NOTIFY.on = !NOTIFY.on; localStorage.setItem("focus-notify", NOTIFY.on ? "on" : "off"); renderNotifyBtn();
  if (!NOTIFY.on) { toast(tr("予定の通知をオフにしました")); return; }
  let perm = "Notification" in window ? Notification.permission : "unsupported";
  if (perm === "default") perm = await Notification.requestPermission();
  toast(perm === "granted" ? tr("予定の通知をオンにしました（会議は{0}分前・作業は開始時刻）", { 0: P.preferences?.notify_minutes ?? 5 }) : tr("通知をオンにしました。ブラウザの通知は許可されていないため、画面内の表示だけになります"), perm === "granted" ? "ok" : "warn");
  notifyCheck();
}
function notifyCheck() {
  if (COLUMN_FRAME || notifyWin() || !NOTIFY.on || params.get("today")) return;   // 列の子画面や OS の通知と二重に出さない
  const today = pd(iso(new Date())); const plan = D.daily?.[iso(today)];
  const lead = P.preferences?.notify_minutes ?? 5; const n = new Date(); const now = n.getHours() * 60 + n.getMinutes();
  const items = plan?.blocks?.length
    ? plan.blocks.filter((b) => !/不参加|昼休み/.test(b.title)).map((b) => ({ s: hm(b.start), title: b.title, sub: [b.task, b.action].filter(Boolean).join(" · "), mtg: /🗓/.test(b.title) }))
    : meetingsFor(today).filter((m) => !m.off).map((m) => ({ s: m.s, title: `🗓 ${m.title}`, sub: "", mtg: true }));
  for (const it of items) {
    const at = it.s - (it.mtg ? lead : 0); const key = `${iso(today)}|${it.s}|${it.title}`;
    if (now < at || now > it.s || NOTIFY.sent.has(key)) continue; // 始まった後に開いた予定は通知しない
    NOTIFY.sent.add(key);
    if (SERVED && it.mtg) syncNotificationHistory({ action: "meeting", day: iso(today), start: fmtHM(it.s), title: it.title.slice(0, 200) });
    const head = it.s > now ? tr("{0}分後 {1} {2}", { 0: it.s - now, 1: fmtHM(it.s), 2: planTitle(it.title) }) : `${fmtHM(it.s)} ${planTitle(it.title)}`;
    toast(head, "ok", { label: tr("閉じる"), icon: I.x });
    if (it.mtg) orbChat.hint($("#packAiBtn"), $("#toast"));
    if ("Notification" in window && Notification.permission === "granted") { try { new Notification(head, { body: it.sub || "DayShirube", tag: key }); } catch {} }
  }
}
// Native reminders already have a history record. Never schedule or send another notification.
function orbMeetingNotice(items) {
  if (COLUMN_FRAME || !notifyWin() || NOTIFY.win.muted || document.hidden || $("#toast.show")) return;
  const button = $("#packAiBtn");
  if (!button || button.hidden || $("#screenChat")) return;
  const now = new Date();
  const row = items.find(x => x.kind === "meeting" && !x.seen && x.link === iso(now) && now / 1000 - x.created < 60);
  if (!row) return;
  const start = row.title.slice(0, 5), title = planTitle(row.title.slice(6));
  orbChat.meeting(start, minutes => {
    toast(minutes ? tr("{0}分後 {1} {2}", {0: minutes, 1: start, 2: title}) : start + " " + title,
      "ok", {label: tr("閉じる"), icon: I.x});
    orbChat.hint(button, $("#toast"));
  });
}
setInterval(notifyCheck, 20000);
