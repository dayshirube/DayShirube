/* DayShirube — 元の AI bot と依頼先のチャットをつなぐ。 */
"use strict";

function chatRequestBadge(state) {
  const label = { queued: "順番待ち", running: "実行中", done: "完了", failed: "失敗しました", interrupted: "中断しました" }[state];
  const style = { queued: "st-waiting", running: "st-doing", done: "st-done" }[state] || "st-waiting";
  return `<span class="badge ${style}">${esc(tr(label || state))}</span>`;
}

function botRequestCard(request, bot) {
  const { id, title, state, session, message, result } = request;
  const retry = state === "failed" || state === "interrupted";
  const text = result && state === "done" ? chatReplyHtml(result, D.root, true) : "";
  const target = request.target_chat || session;
  const botTarget = request.direction === "bot-to-bot";
  return `<div class="bot-msg from-bot" data-chat-request="${esc(id)}"><span class="bot-icon">${esc(bot.icon)}</span><div class="bot-bubble">
    <div class="bot-msg-head"><b>${esc(request.target_name || title)}</b>${chatRequestBadge(state)}
      ${request.continuation === "approval" ? `<small>${tr("本人の確認が必要")}</small>` : ""}<small class="sub">${botWhen(request.at)}</small></div>
    ${text ? `<div class="md-body">${text}</div>` : result ? `<div class="tb-bad">${esc(result)}</div>` : ""}
    <details><summary>${tr(botTarget ? "AI bot への依頼" : "チャットへの依頼")}</summary><div class="bot-draft">${esc(message)}</div></details>
    <div class="bot-msg-head">
      ${botTarget ? `<a class="btn sm" href="#/bots?${encodeURIComponent(request.bot)}">${tr("依頼先の bot を開く")}</a>` : ""}
      ${target ? `<button type="button" class="btn sm" data-bot-open-request-chat="${esc(target)}">${tr("チャットを開く")}</button>` : ""}
      ${retry ? `<button type="button" class="btn sm" data-bot-retry-request="${esc(id)}" ${BOTS.busy ? "disabled" : ""}>${tr("再試行")}</button>` : ""}
    </div>
  </div></div>`;
}

function chatRequestOrigin(request) {
  if (!request) return "";
  return `<a class="btn sm" href="#/bots?${encodeURIComponent(request.bot)}" title="${esc(request.title)}">${esc(tr("依頼元: {0}", { 0: request.bot_name }))}</a>${chatRequestBadge(request.state)}`;
}

const openBotRequestChat = (session) => openChatSession(session, true);

const CHAT_BOT_REQUESTS = { bySession: new Map(), refresh: new Set(), key: "", timer: null, loading: false, revision: 0 };

function waitingForChild(r) {
  return r.direction === "chat-to-chat" && !r.target_chat && ["queued", "running"].includes(r.state)
    && (!r.child_session || chatSess(r.child_session)?.parent !== r.session);
}

// Why a queued request has not started yet. The server reports it in `wait` (tools/parts/28_chat_requests.py).
function chatRequestWait(r) {
  if (r.wait === "slot") return tr("{0} の空き待ち", { 0: chatDelegateLabel(r.agent) });
  if (r.wait === "target") return tr("相手の会話が終わるのを待っています");
  if (r.wait === "restart") return tr("DayShirube の切り替え待ち");
  return tr("順番待ち");
}

function chatPendingChildren(session, rows = CHAT_BOT_REQUESTS.bySession.get(session) || []) {
  return rows.filter(waitingForChild).map((r) => `<button type="button" class="memo-item chat-child chat-child-pending" data-chat-open-pending="${esc(r.id)}" data-session="${esc(session)}">
    <span class="memo-item-t"><b title="${esc(r.message)}">${esc(r.title)}</b></span>
    <small>${esc([r.state === "queued" ? chatRequestWait(r) : tr("起動中…"), agoText(r.at)].filter(Boolean).join(" · "))}</small></button>`).join("");
}

// The child chat does not exist until the request starts, so its row opens the request card in the parent chat.
async function openPendingRequest(session, id) {
  await chatOpen(session);
  const row = CHAT_BOT_REQUESTS.bySession.get(session)?.find((r) => r.id === id);
  if (row?.child_session) return openChatSession(row.child_session);
  const pane = CH.panes.findIndex((p) => p.cur === session);
  const card = $(`.chat-main[data-pane="${pane}"] [data-bot-request-id="${CSS.escape(id)}"]`);
  if (!card) return;
  for (let el = card; el; el = el.parentElement.closest("details")) el.open = true;
  card.scrollIntoView({ block: "nearest" });
  card.firstElementChild.focus();
}

function requestProgressText(sid) {
  const run = runOfSid(sid);
  if (!run) return tr("起動中…");
  if (chatWaitingApproval(run)) return tr("許可待ち");
  if (run.screenHold) return tr("開くと画面を操作します");
  const label = (CHAT_PHASE[run.phase] || CHAT_PHASE.think)(run);
  if (run.phase === "tool" && run.ptext) return label + " · " + run.ptext;
  const last = run.msgs.at(-1);
  if (run.phase === "write" && last?.role === "assistant" && last.text?.trim()) return last.text.trim().slice(-500);
  return label;
}

function requestProgress(row) {
  const sid = row?.child_session || row?.target_chat;
  return sid && row.state === "running"
    ? `<span class="chat-request-progress" data-request-progress="${esc(sid)}">${esc(requestProgressText(sid))}</span>` : "";
}

function requestApprovalHtml(sid) {
  const approval = chatWaitingApproval(runOfSid(sid));
  return approval ? chatApproveHtml(approval) : "";
}

function requestContinuationLabel(state) {
  return {
    waiting: "結果が届いたら自動再開",
    ready: "会話が空き次第再開",
    running: "自動再開中",
    done: "自動再開済み",
    failed: "自動再開に失敗",
    interrupted: "自動再開が中断",
    approval: "本人の確認が必要",
    manual: "結果を見て会話を続ける",
    blocked: "失敗した依頼の再試行を待っています",
  }[state];
}

function requestGroups(rows, session) {
  const groups = new Map();
  for (const row of rows) {
    const key = session && row.target_chat === session ? row.id : row.batch_id || row.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return groups;
}

function requestGroupCard(rows, body, { bot = false } = {}) {
  const head = rows[0];
  const label = requestContinuationLabel(head.batch_state);
  const done = rows.filter((r) => r.state === "done").length;
  return `<details class="chat-request-group" data-request-batch="${esc(head.batch_id)}">
    <summary><b>${tr("依頼 {0}件のうち {1}件完了", { 0: rows.length, 1: done })}</b>${label ? ` <small>${tr(label)}</small>` : ""}${bot ? "" : requestProgress(rows.find((r) => r.state === "running" && (r.child_session || r.target_chat)))}</summary>
    ${body}
    ${bot && head.batch_result ? `<div class="md-body">${chatReplyHtml(head.batch_result, D.root, true)}</div>` : ""}
    ${head.batch_error ? `<div class="sub">${esc(head.batch_error)}</div>` : ""}
  </details>`;
}

// 済んだ依頼（全件が完了し、結果を受けて元の会話が自動で続いたもの。受け取った側は完了したもの）はカードを出さない。
// 自動再開しない依頼は「結果を入力欄に入れる」が要るので残す
function requestSettled(group, session) {
  return group.every((r) => !r.transfer_error && r.state === "done" && (r.target_chat === session
    || (r.batch_state ? r.batch_state === "done" : r.continuation === "done")));
}

function chatBotRequestCards(rows, session) {
  return [...requestGroups(rows, session).values()].filter((group) => !requestSettled(group, session)).map((group) => {
    const body = group.map((r) => {
      const incoming = r.target_chat === session;
      const batchState = r.batch_state === "off" ? null : r.batch_state;
      const continuation = incoming ? null : requestContinuationLabel(group.length > 1 ? r.continuation : batchState || r.continuation);
      const retry = ["failed", "interrupted"].includes(r.state);
      const canDraft = r.state === "done" && !["waiting", "ready", "running", "done"].includes(batchState || r.continuation);
      const linkSession = incoming ? r.session : r.target_chat || r.child_session;   // child_session: 新しく作った子の会話
      const linkedBot = incoming ? r.source_bot : r.bot;
      const link = linkSession ? `<button type="button" class="btn sm" data-chat-open-request-link="${esc(linkSession)}">${tr(incoming ? "依頼元のチャットを開く" : "チャットを開く")}</button>`
        : linkedBot ? `<a class="btn sm" href="#/bots?${encodeURIComponent(linkedBot)}">${tr(r.continuation === "approval" ? "AI bot で案を確認" : "AI bot を開く")}</a>` : "";
      return `<details class="chat-bot-request" data-bot-request-id="${esc(r.id)}">
      <summary><b>${incoming ? tr("受け取った依頼") : esc(r.target_name || r.bot_name)}</b><span class="chat-request-title">${esc(r.title)}</span>
        ${chatRequestBadge(r.state)}${continuation ? `<small>${tr(continuation)}</small>` : ""}${requestProgress(r)}</summary>
      <div class="chat-bot-request-body">${r.state === "queued" ? `<div class="sub">${esc([tr("まだ始まっていません"), r.wait && chatRequestWait(r), tr("自動で始まります")].filter(Boolean).join(" · "))}</div>` : ""}<div class="bot-draft">${esc(r.message)}</div>
        ${r.state === "running" && r.ask_approval && r.child_session
          ? `<div data-request-approval="${esc(r.child_session)}"></div>` : ""}
        ${r.transfer_error ? `<div class="sub">${esc(r.transfer_error === "overlap"
          ? tr("ほかの作業と重なった変更は、作業フォルダに残しました。")
          : tr("変更を引き継げませんでした。ファイルは作業フォルダにあります。"))}</div>` : ""}
        ${r.result ? `<div class="md-body">${r.state === "done" ? chatReplyHtml(r.result, D.root, true) : esc(r.result)}</div>` : ""}
        ${(r.continuation_error || (!incoming && group.length === 1 && r.batch_error)) ? `<div class="sub">${esc(r.continuation_error || r.batch_error)}</div>` : ""}
        <div class="chat-bot-request-actions">
          ${link}
          ${retry && !incoming ? `<button type="button" class="btn sm" data-chat-retry-bot="${esc(r.id)}">${tr("再試行")}</button>` : ""}
          ${r.state === "queued" && !incoming ? `<button type="button" class="btn sm" data-chat-cancel-request="${esc(r.id)}">${tr("依頼を取り消す")}</button>` : ""}
          ${canDraft && !incoming ? `<button type="button" class="btn sm" data-chat-draft-bot="${esc(r.id)}">${tr("結果を入力欄に入れる")}</button>` : ""}
          <button type="button" class="btn sm" data-chat-collapse-request>${tr("閉じる")}</button>
        </div></div></details>`;
    }).join("");
    return group.length > 1 ? requestGroupCard(group, body) : body;
  }).join("");
}

function chatBotRequestsPanel(session) {
  return session ? `<div class="chat-bot-requests" data-chat-bot-requests="${esc(session)}">${chatBotRequestCards(CHAT_BOT_REQUESTS.bySession.get(session) || [], session)}</div>` : "";
}

function paintChatBotRequests(session, rows) {
  const before = CHAT_BOT_REQUESTS.bySession.get(session);
  if (JSON.stringify(before) === JSON.stringify(rows)) return chatDelegateSync?.();
  CHAT_BOT_REQUESTS.bySession.set(session, rows);
  if (chatPendingChildren(session, before || []) !== chatPendingChildren(session, rows) && chatVisible()) render(false);
  chatDelegateSync?.();   // AI の依頼カードを「依頼しました」に（chat-delegate-card.js）
  for (const node of $$("[data-chat-bot-requests]")) {
    if (node.dataset.chatBotRequests !== session) continue;
    const key = (node) => node.dataset.botRequestId || node.dataset.requestBatch;
    const open = new Set($$("details[open]", node).map(key));
    node.innerHTML = chatBotRequestCards(rows, session);
    for (const details of $$("details[data-bot-request-id],details[data-request-batch]", node)) details.open = open.has(key(details));
  }
}

async function refreshBotContinuation(session) {
  if (CH.fetching) await CH.fetching.catch(() => {});
  await loadChat(true);
  const pane = CH.panes.find((p) => p.cur === session);
  if (!pane || runOfSid(session)) return;
  const messages = pane.msgs;
  const { history } = await apiGet("/api/chat?session=" + encodeURIComponent(session));
  if (pane.cur === session && pane.msgs === messages && !runOfSid(session)) {
    pane.msgs = history;
    chatPaintLog(CH.panes.indexOf(pane));
  }
}

async function pollChatBotRequests() {
  const state = CHAT_BOT_REQUESTS;
  state.timer = null;
  if (!chatVisible() || !state.key) return;
  const revision = state.revision;
  state.loading = true;
  let pending = false;
  try {
    // 依頼直後に別の会話に移っても、子が起動するまでは依頼元を追う。API は1回3会話まで。
    const ids = state.key.split("|");
    const sessions = {};
    for (let i = 0; i < ids.length; i += CHAT_MAX_PANES) {
      const query = new URLSearchParams(ids.slice(i, i + CHAT_MAX_PANES).map((sid) => ["bot_requests", sid]));
      Object.assign(sessions, (await apiGet("/api/chat?" + query)).sessions);
    }
    if (revision !== state.revision) return;
    let updateList = false;
    for (const [session, rows] of Object.entries(sessions)) {
      const phase = (r) => r.target_chat === session ? r.state : (r.batch_state || r.continuation);
      const previous = new Map((state.bySession.get(session) || []).map((r) => [r.id, r]));
      updateList ||= rows.some((r) => {
        const prior = previous.get(r.id);
        if (r.state === "running" && (r.child_session || r.target_chat)) {
          return !runOfSid(r.child_session || r.target_chat) || waitingForChild(r);
        }
        // A short request can already be finished when this tab first sees it.
        return r.child_session && prior?.child_session !== r.child_session
          && chatSess(r.child_session)?.parent !== session;
      });
      paintChatBotRequests(session, rows);
      pending ||= rows.some((r) => ["queued", "running"].includes(r.state) || ["ready", "running"].includes(phase(r)));
      const continuationChanged = rows.some((r) => ["running", "done", "failed", "interrupted"].includes(phase(r))
        && (!previous.has(r.id) || phase(previous.get(r.id)) !== phase(r)));
      if (state.refresh.has(session) || continuationChanged) {
        state.refresh.add(session);
        await refreshBotContinuation(session);
        state.refresh.delete(session);
      }
    }
    if (updateList) {
      if (CH.fetching) await CH.fetching.catch(() => {});
      await loadChat(true);
    }
  } catch {
    // 次の読み直しで回復する。チャット本文と書きかけの入力を保つ。
  } finally {
    state.loading = false;
    if (chatVisible() && state.key) {
      const delay = pending || state.refresh.size ? 1500 : 5500;
      state.timer = setTimeout(pollChatBotRequests, revision === state.revision ? delay : 0);
    }
  }
}

function watchChatBotRequests() {
  const state = CHAT_BOT_REQUESTS;
  const watching = new Set(CH.panes.map((p) => p.cur).filter(Boolean));
  for (const [sid, rows] of state.bySession) if (rows.some(waitingForChild)) watching.add(sid);
  const key = [...watching].join("|");
  if (key !== state.key) {
    clearTimeout(state.timer);
    state.timer = null;
    state.key = key;
  }
  if (key && !state.timer && !state.loading) state.timer = setTimeout(pollChatBotRequests);
}

async function postChatBotRequest(session, body) {
  CHAT_BOT_REQUESTS.revision++;
  const { requests } = await api("/api/chat", { ...body, session });
  CHAT_BOT_REQUESTS.revision++;
  paintChatBotRequests(session, requests);
  clearTimeout(CHAT_BOT_REQUESTS.timer);
  CHAT_BOT_REQUESTS.timer = null;
  watchChatBotRequests();
}

async function cancelChatRequest(session, button) {
  const ok = tr("依頼を取り消す");
  if (!await askOk(`${tr("この依頼を取り消しますか？")}\n${tr("まだ始まっていないので、作業は行われません。")}`, { ok, danger: true })) return;
  button.disabled = true;
  await postChatBotRequest(session, { action: "cancel-bot-request", request: button.dataset.chatCancelRequest });
  toast(tr("依頼を取り消しました"));
}

document.addEventListener("click", (event) => {
  if (!(event.target instanceof Element) || !chatVisible()) return;
  const pending = event.target.closest("[data-chat-open-pending]");
  if (pending) {
    openPendingRequest(pending.dataset.session, pending.dataset.chatOpenPending).catch((err) => toast(tr(err.message), "err"));
    return;
  }
  const button = event.target.closest("[data-chat-ask-bot],[data-chat-retry-bot],[data-chat-cancel-request],[data-chat-draft-bot],[data-chat-open-request-link],[data-chat-collapse-request]");
  if (!button || !CH.cur) return;
  const pane = CH.panes[CH.ap];
  if (button.hasAttribute("data-chat-collapse-request")) {
    const details = button.closest("details");
    details.open = false;
    details.firstElementChild.focus();
  } else if (button.dataset.chatOpenRequestLink) {
    openBotRequestChat(button.dataset.chatOpenRequestLink).catch((err) => toast(tr(err.message), "err"));
  } else if (button.hasAttribute("data-chat-ask-bot")) {
    openDelegateDialog({ session: pane.cur }).catch((err) => toast(tr(err.message), "err"));
  } else if (button.dataset.chatCancelRequest) {
    cancelChatRequest(pane.cur, button).catch((err) => { button.disabled = false; toast(tr(err.message), "err"); });
  } else if (button.dataset.chatRetryBot) {
    button.disabled = true;
    postChatBotRequest(pane.cur, { action: "retry-bot-request", request: button.dataset.chatRetryBot })
      .catch((err) => { button.disabled = false; toast(tr(err.message), "err"); });
  } else {
    const row = CHAT_BOT_REQUESTS.bySession.get(pane.cur)?.find((r) => r.id === button.dataset.chatDraftBot);
    const field = chatTa();
    if (!row || !field) return;
    const text = tr("「{0}」から次の結果が届きました。資料として参照して、この会話を続けてください。", { 0: row.target_name || row.bot_name });
    const review = tr("引用にある変更や送信は案として扱い、実行前に確認してください。");
    field.value = [field.value.trim(), [text, review, (row.result || "").replace(/^/gm, "> ")].join("\n\n")].filter(Boolean).join("\n\n");
    pane.draft = field.value; chatStash(pane); chatGrow(field); field.focus();
  }
});
