/* DayShirube phone — "Waiting on you" at the top of Today: approvals to answer and replies not read yet,
 * from every chat on the PC (tools/phone_waiting.py). Also opens the chat a notification points to. */
"use strict";

const mWait = { items: [], at: 0, busy: null, more: false, live: null };
const M_WAIT_LABEL = { approval: "許可待ち", done: "完了", failed: "失敗" };
const M_WAIT_SHOWN = 4;

function mWaitSet(items) {
  const next = Array.isArray(items) ? items : [];
  const changed = JSON.stringify(next) !== JSON.stringify(mWait.items);
  mWait.items = next;
  if (changed && M.tab === "today" && D) render();
}
function mWaitLoad() {
  if (mWait.busy) return mWait.busy;
  mWait.at = Date.now();
  // Keep the last list when the PC cannot be reached
  mWait.busy = api("api/chat-waiting").then(j => {
    mWaitSet(j.items);
    if (!j.meeting_start || mScreenAi.hidden || $("#m-toast.show") || $(".m-sheet-bg")) return;
    orbChat.meeting(j.meeting_start, minutes => {
      const start = j.meeting_start, title = tr("会議");
      toast(minutes ? tr("{0}分後 {1} {2}", {0: minutes, 1: start, 2: title}) : start + " " + title);
      orbChat.hint(mScreenAi, $("#m-toast"));
    });
  }, () => {}).finally(() => { mWait.busy = null; });
  return mWait.busy;
}
async function mWaitRead(sessions) {
  try { mWaitSet((await api("api/chat-waiting", { action: "read", sessions })).items); return true; }
  catch { return false; }
}
// A chat on screen without a running reply has been read. Called on every draw, so send once per new length.
const mWaitSeen = new Map();
function mWaitSeenChat(sid) {
  if (mWait.live !== sid) mWait.live = null;
  if (M.run) { mWait.live = sid; return; }   // its reply is arriving on this screen
  // An old copy shown while the history loads does not count as read
  if (!sid || document.hidden || M.tab !== "chat" || (M.histSid !== sid && mWait.live !== sid) || mWaitSeen.get(sid) === M.msgs.length) return;
  mWaitSeen.set(sid, M.msgs.length);
  mWaitRead([sid]);
}

function mWaitHtml() {
  if (Date.now() - mWait.at > 15000) mWaitLoad();
  const xs = mWait.items;
  if (!xs.length) return "";
  const row = (x) => `<button type="button" class="m-wait-row ${x.kind}" data-wait-open="${esc(x.session)}">
      <span class="m-wait-mark" aria-hidden="true">${x.kind === "approval" ? aiOrb(true) : x.kind === "failed" ? IC.x : IC.check}</span>
      <span class="m-wait-body"><b dir="auto">${esc(x.title || tr("（無題）"))}</b><small>${tr(M_WAIT_LABEL[x.kind])} · ${esc(ago(new Date(x.at * 1000).toISOString()))}</small></span></button>`;
  const read = xs.some((x) => x.kind !== "approval")
    ? `<button type="button" class="m-icon m-wait-read" data-wait-read aria-label="${tr("すべて既読にする")}" title="${tr("すべて既読にする")}">${I.checks}</button>` : "";
  const rest = xs.length - M_WAIT_SHOWN;
  return `<section class="m-panel m-wait"><div class="m-panel-head">${tr("あなた待ち")}<small>${xs.length}${tr("件")}</small>${read}</div>
    ${(mWait.more ? xs : xs.slice(0, M_WAIT_SHOWN)).map(row).join("")}
    ${rest > 0 && !mWait.more ? `<button type="button" class="m-more" data-wait-more>${tr("残り {count}件を表示", { count: rest })}</button>` : ""}</section>`;
}

async function mWaitOpen(sid) {
  closeSheet();
  M.morningSeen = true;   // the person chose a chat: the morning no longer opens Today
  const same = M.chat.sid === sid && M.run;
  M.tab = "chat"; localStorage.setItem("m-tab", "chat"); M.unread = false;
  if (same) { render(); scrollEnd(); return; }
  await openSession(sid);
  if (M.chat.sid === sid && !M.run) await loadChat();   // the list of running chats may be old: pick up a waiting card
}

document.addEventListener("click", async (e) => {
  const open = e.target.closest?.("[data-wait-open]");
  if (open) { mWaitOpen(open.dataset.waitOpen); return; }
  if (e.target.closest?.("[data-wait-more]")) { mWait.more = true; render(); return; }
  const read = e.target.closest?.("[data-wait-read]");
  if (!read) return;
  read.disabled = true;
  if (!await mWaitRead(mWait.items.filter((x) => x.kind !== "approval").map((x) => x.session))) {
    read.disabled = false;
    toast(tr("既読にできませんでした"), { err: true });
  }
});

// A tapped notification: m.html#pc-chat=<session>, or #pc-waiting when the chat has no id yet
function mWaitRoute(hash) {
  const m = /^#pc-chat=([A-Za-z0-9_-]{1,100})$/.exec(hash || "");
  if (m) mWaitOpen(m[1]);
  else if (hash === "#pc-waiting") { mSwitchTab("today"); mWaitLoad(); }
  return !!m || hash === "#pc-waiting";
}
function mWaitFromLocation() {
  const hash = location.hash;
  if (!/^#pc-(?:chat=|waiting$)/.test(hash)) return;
  history.replaceState(history.state, "", location.pathname + location.search);
  mWaitRoute(hash);
}
// mobile.js (api, M, D) comes after this file and may be slow to arrive
whenLoaded(() => {
  window.addEventListener("hashchange", mWaitFromLocation);
  navigator.serviceWorker?.addEventListener("message", ({ data }) => {
    if (data?.type === "pc-open") mWaitRoute(data.hash);
    if (data?.type !== "pc-news") return;
    // The screen is already open, so the worker showed no notification
    mWaitLoad();
    if (M.tab === "chat" && data.hash === "#pc-chat=" + M.chat.sid) return;
    toast(tr(data.title), { label: tr("開く"), run: () => mWaitRoute(data.hash) });
    orbChat.hint(mScreenAi, $("#m-toast"));
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) mWaitLoad(); });
  setInterval(() => {
    if (document.hidden) return;
    if (M.tab === "today") return mWaitLoad();
    // On other screens only check near a scheduled meeting, using the same phone endpoint.
    if (!D || mScreenAi.hidden) return;
    const now = new Date(), clock = now.getHours() * 60 + now.getMinutes();
    const lead = Number(prof().preferences?.notify_minutes ?? 5);
    if (memoSlots(now).some(x => x.kind === "meeting" && Math.abs(hm(x.time.split("-")[0]) - clock - lead) <= 1)) mWaitLoad();
  }, 20000);
  mWaitFromLocation();
});
