/* ベルの通知履歴。既読状態はワークスペースに保存する。 */
"use strict";

const NOTIFICATION_HISTORY = { data: null, offline: false, pending: Promise.resolve() };
const CHAT_NOTIFICATION_LABELS = { chat: "AI の作業完了", "chat-approval": "AI の許可待ち", "chat-failed": "AI の作業失敗" };
const DEPLETION_NOTIFICATION = "ai-depletion";
Object.assign(UI_MESSAGES_EN, {
  "AI の利用枠の使い切り予測と回復を画面で知らせる":"Notify me about AI allowance depletion and recovery",
  "AI の利用枠が残りわずかです":"AI allowance running low",
  "{0}で新規チャット":"New chat with {0}",
  "候補を確認できません。利用枠と接続を確認してください。":"Check available allowance and connection before switching.",
  "代替候補 {0}（残り {1}%）":"Alternative: {0} ({1}% left)",
  "残り {0}%":"{0}% left",
});
// Suggestions are local to this view. Never save a candidate as a permanent recommendation.
function depletionAlternative(item, agents, rows, now) {
  const source=agents.find(a=>chatRouting.names[a.id]===item.title);
  if (!source?.modes?.length) return "";
  const mode=chatMode(source,"");
  const prefs=chatRouting.preferences();
  const reserve=Math.max(10,chatRouting.policies[prefs.policy][1]);
  const compatible=agents.filter(a=>{
    const name=chatRouting.names[a.id];
    return name && name!==item.title && a.modes?.length &&
      chatModeOptions(a).some(([id])=>id===mode) &&
      !rows.some(r=>r.name===name && (!Number.isFinite(r.left) || r.left<=reserve ||
        r.left>100 || r.forecast?.left<=reserve));
  });
  const pick=chatRouting.choose("",prefs,compatible,rows,now,false,false,"other");
  if (!pick) return "";
  const least=Math.min(...pick.windows.map(r=>r.left));
  return {id:pick.id,name:pick.name,mode,text:tr("代替候補 {0}（残り {1}%）",{0:pick.name,1:least})};
}
async function addDepletionAlternatives(items) {
  if (document.hidden) return;
  const now=Date.now()/1000;
  const warnings=items.filter(item=>{
    if (item.kind!==DEPLETION_NOTIFICATION) return false;
    const [,,empty,reset]=JSON.parse(item.link);
    return (empty || reset)>now && ($("#notifyDlg")?.open || (!item.seen && now-item.created<=300));
  });
  if (!warnings.length) return;
  // Bound the delay even when a provider is unavailable. The alert takes priority.
  let timer;
  try {
    const [{agents},{rows}]=await Promise.race([
      Promise.all([apiGet("/api/chat"),apiGet("/api/claude?allowances=1")]),
      new Promise((_,reject)=>{ timer=setTimeout(reject,1200); })
    ]);
    for (const item of warnings) item.alternative=depletionAlternative(item,agents,rows,Date.now()/1000);
  } catch {
    // No verified alternative. Keep the original warning.
  } finally { clearTimeout(timer); }
}
function depletionTitle(item, includeAlternative=true) {
  const [period,left,empty,reset]=JSON.parse(item.link);
  return [item.title,allowancePeriod(period),tr("残り {0}%",{0:left}),
    empty?tr("使い切る予測 {0}ごろ",{0:uiClock(empty)}):"",
    tr("リセット予定")+" "+uiStamp(reset),includeAlternative && item.alternative?.text].filter(Boolean).join(" · ");
}
let switchingDepletion=false;
const depletionActionLabel=pick=>tr("{0}で新規チャット",{0:pick.name});
async function switchDepletion(item,dialog) {
  if (switchingDepletion || !item.alternative) return;
  const expected=item.alternative, hash=location.hash;
  let timer;
  const [,,empty,reset]=JSON.parse(item.link);
  const current=()=>hash===location.hash && (!dialog || dialog.open);
  switchingDepletion=true;
  try {
    const [ready,{agents},{rows}]=await Promise.race([
      Promise.all([chatWhenReady(),apiGet("/api/chat"),apiGet("/api/claude?allowances=1")]),
      new Promise((_,reject)=>{ timer=setTimeout(reject,8000); })
    ]);
    if (!current()) return;
    const now=Date.now()/1000;
    const pick=depletionAlternative(item,agents,rows,now);
    if (!ready || (empty || reset)<=now || pick?.id!==expected.id || pick.mode!==expected.mode ||
        !CH.agents?.some(a=>a.id===pick.id && a.ok && !a.login_required &&
          chatModeOptions(a).some(([id])=>id===pick.mode))) {
      throw Error("Unavailable alternative");
    }
    dialog?.close();
    const pane=await chatOpenDraft("",{open:false,valid:()=>hash===location.hash});
    if (!pane) return;
    pane.agent=pick.id;
    pane.mode=pick.mode;
    chatSavePanes();
    if (!item.seen) syncNotificationHistory({action:"read",ids:[item.id]});
    await chatShowDraft(pane);
  } catch {
    if (!current()) return;
    dialog?.close();
    toast(tr("候補を確認できません。利用枠と接続を確認してください。"),"warn");
    syncNotificationHistory();
  } finally { clearTimeout(timer); switchingDepletion=false; }
}
function warnDepletion(items) {
  if (document.hidden) return;
  for (const item of items) {
    if (item.kind!==DEPLETION_NOTIFICATION || item.seen || Date.now()/1000-item.created>300) continue;
    const [,,empty,reset]=JSON.parse(item.link);
    if ((empty || reset)*1000<=Date.now()) continue;
    const key="ai-warning:"+item.id;
    if (sessionStorage.getItem(key)) continue;
    sessionStorage.setItem(key,"1");
    const action=item.alternative ? {label:depletionActionLabel(item.alternative),lead:"",
      run:()=>switchDepletion(item)} : null;
    toast(depletionTitle(item),"warn",action,()=>{ location.hash="#/claude"; });
  }
}
const ALLOWANCE_NOTIFICATION = "ai-allowance";
const CLI_UPDATE_NOTIFICATION = "cli-update";
const CLAUDE_NOTIFICATION_LABELS = { "claude-billing": "Claude が従量課金に切り替わりました", "claude-login": "Claude のログインを確認してください" };
const TASK_NOTIFICATION_LABELS = { "due-soon": "期限前", due: "期限当日", overdue: "期限超過", followup: "催促候補" };

// [tone, icon] of each kind. The label says the same in words, so color is never the only cue.
const NOTIFICATION_LOOKS = {
  "chat-approval": ["wait", "shield"], "chat-failed": ["bad", "alert"], chat: ["done", "check"],
  overdue: ["bad", "flag"], due: ["soon", "flag"], "due-soon": ["soon", "clock"], followup: ["ask", "send"],
  meeting: ["event", "cal"], [DEPLETION_NOTIFICATION]: ["soon", "alert"],
  [ALLOWANCE_NOTIFICATION]: ["info", "spark"], [CLI_UPDATE_NOTIFICATION]: ["info", "refresh"],
  "claude-billing": ["bad", "alert"], "claude-login": ["bad", "alert"],
};

function notificationCategory(kind) {
  if (Object.hasOwn(TASK_NOTIFICATION_LABELS, kind)) return "task";
  if (kind === DEPLETION_NOTIFICATION) return "ai";
  if ([ALLOWANCE_NOTIFICATION, CLI_UPDATE_NOTIFICATION].includes(kind) || Object.hasOwn(CLAUDE_NOTIFICATION_LABELS, kind) || Object.hasOwn(CHAT_NOTIFICATION_LABELS, kind)) return "ai";
  return kind;
}

// What still needs the user: waiting approvals, and unread deadlines, failures and low allowances.
function notificationNeedsUser(item) {
  if (item.kind === "chat-approval") return true;
  return !item.seen && (item.kind === "chat-failed" || item.kind === DEPLETION_NOTIFICATION || Object.hasOwn(CLAUDE_NOTIFICATION_LABELS, item.kind) || Object.hasOwn(TASK_NOTIFICATION_LABELS, item.kind));
}
// Unread replies of conversations that are on the screen right now.
function notificationSessionsOnScreen(items) {
  if (document.hidden) return [];
  const shown = new Set(CH.panes.filter((pane, i) => pane.cur && chatVisible(i)).map((pane) => pane.cur));
  return [...new Set(items.filter((item) => !item.seen && ["chat", "chat-failed"].includes(item.kind) && shown.has(item.link)).map((item) => item.link))];
}

function syncNotificationHistory(body) {
  if (!SERVED) return Promise.resolve(false);
  const refresh = async () => {
    try {
      NOTIFICATION_HISTORY.data = await api("/api/notify-history", body);
      const sessions = notificationSessionsOnScreen(NOTIFICATION_HISTORY.data.items);
      if (sessions.length) NOTIFICATION_HISTORY.data = await api("/api/notify-history", { action: "read-chat", sessions });
      NOTIFICATION_HISTORY.offline = false;
      approvalTray.discover(NOTIFICATION_HISTORY.data.items);
      orbMeetingNotice(NOTIFICATION_HISTORY.data.items);
      await addDepletionAlternatives(NOTIFICATION_HISTORY.data.items);
      warnDepletion(NOTIFICATION_HISTORY.data.items);
      claudeBilling.warn(NOTIFICATION_HISTORY.data.items);
      return true;
    } catch (error) {
      NOTIFICATION_HISTORY.offline = true;
      if (body && body.action !== "read-chat") toast(tr("通知履歴を更新できませんでした"), "err");
      return false;
    } finally { paintNotificationHistory(); }
  };
  NOTIFICATION_HISTORY.pending = NOTIFICATION_HISTORY.pending.then(refresh);
  return NOTIFICATION_HISTORY.pending;
}

function paintNotificationHistory() {
  const { data, offline } = NOTIFICATION_HISTORY;
  const badge = $("#notifyUnread"), bell = $("#notifyBtn");
  if (!badge || !bell) return;
  const unread = data?.unread || 0;
  badge.hidden = !unread;
  badge.textContent = unread > 99 ? "99+" : unread;
  bell.setAttribute("aria-label", unread ? tr("通知（未読 {0} 件）", { 0: unread }) : tr("通知"));
  const history = $("[data-notify-history]");
  if (!history) return;
  const readAll = $("[data-notify-read-all]");
  if (!unread && document.activeElement === readAll) {
    $("[data-notify-close]")?.focus({ preventScroll: true });
  }
  readAll.disabled = !unread;
  const filter = history.dataset.notifyFilter || "all";
  const items = (data?.items || []).filter((item) => filter === "all" || notificationCategory(item.kind) === filter);
  history.querySelector("[data-notify-history-status]").textContent = tr(offline
    ? "通知履歴を読み込めませんでした" : data ? (items.length ? "" : filter === "all" ? "通知はまだありません" : "この種類の通知はありません") : "読み込み中…");
  const list = history.querySelector("ul");
  const focus = document.activeElement?.closest("[data-notify-item]")?.dataset.notifyItem;
  const labels = { meeting: "会議", [ALLOWANCE_NOTIFICATION]: "AI の利用枠が増えました", [CLI_UPDATE_NOTIFICATION]: "CLI の更新あり",
    ...CLAUDE_NOTIFICATION_LABELS,
    [DEPLETION_NOTIFICATION]: "AI の利用枠が残りわずかです",
    ...TASK_NOTIFICATION_LABELS, ...CHAT_NOTIFICATION_LABELS };
  const format = new Intl.DateTimeFormat(uiLocale(), { month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
  const row = (item) => {
    const title = item.kind === DEPLETION_NOTIFICATION ? depletionTitle(item,false) : Object.hasOwn(CHAT_NOTIFICATION_LABELS, item.kind)
      ? chatSess(item.link)?.title || item.title || tr("会話") : item.title;
    const detail = item.kind === "chat-failed" && !item.link ? tr("会話の作成前に失敗しました") : "";
    const deadline = item.kind === "due-soon" && item.due ? ` · ${esc(tr("期限 {0}", { 0: mdw(pd(item.due)) }))}` : "";
    const [tone, icon] = NOTIFICATION_LOOKS[item.kind] || ["info", "bell"];
    return `<li><button type="button" class="notify-item${item.seen ? "" : " unread"}" data-notify-item="${esc(item.id)}">
      <span class="notify-mark" data-tone="${tone}" aria-hidden="true">${I[icon]}</span>
      <small>${esc(tr(labels[item.kind]))}${deadline} · ${esc(format.format(new Date(item.created * 1000)))}${item.seen ? "" : ` · ${tr("未読")}`}</small>
      <b>${esc(title)}</b>
      ${item.alternative ? `<b>${esc(item.alternative.text)}</b>` : ""}
      ${detail ? `<small>${esc(detail)}</small>` : ""}
    </button>${item.alternative ? `<button type="button" class="btn sm" data-depletion-switch="${esc(item.id)}" data-agent="${esc(item.alternative.id)}">
      ${esc(depletionActionLabel(item.alternative))}</button>` : ""}</li>`;
  };
  const mine = items.filter(notificationNeedsUser), rest = items.filter((item) => !notificationNeedsUser(item));
  const heading = (text) => mine.length && rest.length ? `<li class="notify-history-group"><h4>${tr(text)}</h4></li>` : "";
  const html = heading("確認が必要") + mine.map(row).join("") + heading("ほかの通知") + rest.map(row).join("");
  if (list.dataset.rendered === html) return;
  list.dataset.rendered = html;
  list.innerHTML = html;
  if (focus) [...list.querySelectorAll("button")].find((button) => button.dataset.notifyItem === focus)?.focus({ preventScroll: true });
}

function bindNotificationHistory(dialog) {
  const history = dialog.querySelector("[data-notify-history]");
  if (!history) return;
  const filters = history.querySelector(".notify-history-filters");
  filters.addEventListener("click", (event) => {
    const button = event.target.closest("[data-notify-filter]");
    if (!button || button.getAttribute("aria-pressed") === "true") return;
    history.dataset.notifyFilter = button.dataset.notifyFilter;
    for (const control of filters.querySelectorAll("button")) {
      control.classList.toggle("on", control === button);
      control.setAttribute("aria-pressed", String(control === button));
    }
    history.querySelector("ul").scrollTop = 0;
    paintNotificationHistory();
  });
  dialog.querySelector("[data-notify-read-all]").addEventListener("click", () => {
    syncNotificationHistory({ action: "read-all", through: NOTIFICATION_HISTORY.data.through });
  });
  history.querySelector("ul").addEventListener("click", (event) => {
    const action=event.target.closest("[data-depletion-switch]");
    if (action) {
      const warning=NOTIFICATION_HISTORY.data.items.find(x=>x.id===action.dataset.depletionSwitch);
      if (warning?.alternative?.id===action.dataset.agent) switchDepletion(warning,dialog);
      return;
    }
    const button = event.target.closest("[data-notify-item]");
    const item = NOTIFICATION_HISTORY.data?.items.find((entry) => entry.id === button?.dataset.notifyItem);
    if (!item) return;
    if (!item.seen) syncNotificationHistory({ action: "read", ids: [item.id] });
    if (item.kind === "chat-failed" && !item.link) return;
    if (item.kind === DEPLETION_NOTIFICATION) { dialog.close(); location.hash = "#/claude"; return; }
    if (item.kind === ALLOWANCE_NOTIFICATION) {
      if (item.link !== "bridge-ai") return;
      dialog.close();
      location.hash = "#/settings?tab=usage";
      return;
    }
    dialog.close();
    if (item.kind === CLI_UPDATE_NOTIFICATION || Object.hasOwn(CLAUDE_NOTIFICATION_LABELS, item.kind)) { openAgentSetup(item.link); return; }
    if (item.kind === "meeting") {
      state.day = item.link === iso(TODAY) ? null : item.link;
      state.tlExtra = 0;
      if (route() === "today") render(false);
      else location.hash = "#/today";
    }
    if (Object.hasOwn(TASK_NOTIFICATION_LABELS, item.kind)) {
      if (Object.hasOwn(BY_ID, item.link)) openTask(item.link);
      else toast(tr("タスクが見つかりません"), "warn");
    }
    if (Object.hasOwn(CHAT_NOTIFICATION_LABELS, item.kind)) chatNotice(item.link);
  });
  syncNotificationHistory();
}

if (SERVED) {
  // Reading a conversation anywhere in the app also clears it from the bell.
  window.addEventListener("bridge:chat-read", (event) => {
    const sid = event.detail?.sid;
    if (NOTIFICATION_HISTORY.data?.items.some((item) => !item.seen && item.link === sid && ["chat", "chat-failed"].includes(item.kind))) {
      syncNotificationHistory({ action: "read-chat", sessions: [sid] });
    }
  });
  window.addEventListener("focus", () => syncNotificationHistory());
  setInterval(() => { if (!COLUMN_FRAME && !document.hidden) syncNotificationHistory(); }, 30000);
}
