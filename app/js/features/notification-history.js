/* ベルの通知履歴。既読状態はワークスペースに保存する。 */
"use strict";

const NOTIFICATION_HISTORY = { data: null, offline: false, pending: Promise.resolve() };
const CHAT_NOTIFICATION_LABELS = { chat: "AI の作業完了", "chat-approval": "AI の許可待ち", "chat-failed": "AI の作業失敗" };
const ALLOWANCE_NOTIFICATION = "ai-allowance";
const TASK_NOTIFICATION_LABELS = { "due-soon": "期限前", due: "期限当日", overdue: "期限超過", followup: "催促候補" };

function notificationCategory(kind) {
  if (Object.hasOwn(TASK_NOTIFICATION_LABELS, kind)) return "task";
  if (kind === ALLOWANCE_NOTIFICATION || Object.hasOwn(CHAT_NOTIFICATION_LABELS, kind)) return "ai";
  return kind;
}

function syncNotificationHistory(body) {
  if (!SERVED) return Promise.resolve(false);
  const refresh = async () => {
    try {
      NOTIFICATION_HISTORY.data = await api("/api/notify-history", body);
      NOTIFICATION_HISTORY.offline = false;
      return true;
    } catch (error) {
      NOTIFICATION_HISTORY.offline = true;
      if (body) toast(tr("通知履歴を更新できませんでした"), "err");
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
  const labels = { meeting: "会議", [ALLOWANCE_NOTIFICATION]: "AI の利用枠が増えました",
    ...TASK_NOTIFICATION_LABELS, ...CHAT_NOTIFICATION_LABELS };
  const format = new Intl.DateTimeFormat(uiLocale(), { month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
  const html = items.map((item) => {
    const title = Object.hasOwn(CHAT_NOTIFICATION_LABELS, item.kind)
      ? chatSess(item.link)?.title || item.title || tr("会話") : item.title;
    const detail = item.kind === "chat-failed" && !item.link ? tr("会話の作成前に失敗しました") : "";
    const deadline = item.kind === "due-soon" && item.due ? ` · ${esc(tr("期限 {0}", { 0: mdw(pd(item.due)) }))}` : "";
    return `<li><button type="button" class="notify-item${item.seen ? "" : " unread"}" data-notify-item="${esc(item.id)}">
      <small>${esc(tr(labels[item.kind]))}${deadline} · ${esc(format.format(new Date(item.created * 1000)))}${item.seen ? "" : ` · ${tr("未読")}`}</small>
      <b>${esc(title)}</b>
      ${detail ? `<small>${esc(detail)}</small>` : ""}
    </button></li>`;
  }).join("");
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
    const button = event.target.closest("[data-notify-item]");
    const item = NOTIFICATION_HISTORY.data?.items.find((entry) => entry.id === button?.dataset.notifyItem);
    if (!item) return;
    if (!item.seen) syncNotificationHistory({ action: "read", ids: [item.id] });
    if (item.kind === "chat-failed" && !item.link) return;
    if (item.kind === ALLOWANCE_NOTIFICATION) {
      if (item.link !== "bridge-ai") return;
      dialog.close();
      location.hash = "#/settings?tab=usage";
      return;
    }
    dialog.close();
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
  window.addEventListener("focus", () => syncNotificationHistory());
  setInterval(() => { if (!COLUMN_FRAME && !document.hidden) syncNotificationHistory(); }, 30000);
}
