/* 会話を続ける AI の切り替え。AI メニューで選ぶと「次の発言から」その AI が続ける。
 * これまでの流れ（引き継ぎメモ）はサーバーが次の発言の頭に付けて送り、前に使った AI に戻るときはその AI の会話を再開する。
 * 窓ごとの予約: P.next = { sid, agent, note }（note は本人が手直しした引き継ぎメモ。無ければサーバーが作る） */
"use strict";

const chatHandoffLabel = (id) => id === "claude" ? "Claude Code" : CH.agents?.find((a) => a.id === id)?.label || id;
// 予約している AI（窓で開いている会話に対してだけ有効）
const chatNextAgent = (P = CH.panes[CH.ap]) => P?.cur && P.next?.sid === P.cur
  && P.next.agent !== chatSess(P.cur)?.agent ? P.next.agent : null;
const chatQuotaSource = (reason) => ({ claude_usage_limit: "Claude", codex_usage_limit: "Codex" })[reason];
const chatHandoffTitle = (m) => chatQuotaSource(m.reason)
  ? tr("{0} の利用上限に達したため、{1} が続けます", { 0: chatQuotaSource(m.reason), 1: chatHandoffLabel(m.agent) })
  : tr("ここから") + " " + chatHandoffLabel(m.agent);

function chatSetActive(run, e) {
  if (!run.sid || !e.agent || !e.native) return;
  const state = { agent: e.agent, active_session: e.native };
  const row = chatSess(run.sid);
  if (row) Object.assign(row, state);
  CH.activeUpdates?.set(run.sid, state);  // 切り替えより前に取得を始めた一覧で、元の AI に戻さない
  run.agent = e.agent;
  const pane = CH.panes[paneOfMsgs(run.msgs)];
  if (pane && (pane.next?.agent === e.agent || chatQuotaSource(e.reason))) {
    pane.next = null;
    if (chatQuotaSource(e.reason)) { pane.model = ""; pane.effort = ""; }
    chatSavePanes();
  }
}

function chatAgentPicker(ag) {
  if (!(CH.agents?.length > 1)) return "";
  if (!CH.cur) return pickHtml({ cap: "AI", icon: "chat", label: ag.label, title: tr("使う AI を選ぶ"),
    groups: [{ h: tr("使う AI"), items: [...CH.agents.map((a) => ({
      attrs: `data-chat-agent-opt="${esc(a.id)}" ${a.ok ? "" : "disabled"}`,
      name: a.label, note: a.ok ? "" : (a.login_required ? tr("未ログイン") : tr("未インストール")), on: a.id === ag.id,
    })), ...(typeof chatRouting !== "undefined" && !curRun() && !CH.panes[CH.ap].submitChat ? [chatRouting.menu()] : [])] }] });

  const own = chatSess(CH.cur)?.agent || "claude";
  if (chatLocked() || !CH.agents.some((a) => a.id !== own && a.ok)) return `<span class="chat-agent" title="${esc(ag.label)}">${I.chat}<span>${esc(ag.label)}</span></span>`;
  return pickHtml({ cap: "AI", icon: "chat", label: ag.label, hot: ag.id !== own, title: tr("この会話を続ける AI を選ぶ"),
    groups: [{ h: tr("この会話を続ける AI"), items: CH.agents.map((a) => ({
      attrs: `data-chat-handoff="${esc(a.id)}" ${a.ok ? "" : "disabled"}`, name: a.label, on: a.id === ag.id,
      note: a.id === own ? tr("今の AI") : a.ok ? tr("次の発言から引き継ぐ（これまでの流れは自動で伝える）") : (a.login_required ? tr("未ログイン") : tr("未インストール")),
    })) }] });
}

// 入力欄の上の帯: 次の発言から別の AI が続けることを知らせる
function chatHandoffBarHtml() {
  const agent = chatNextAgent(); if (!agent) return "";
  const P = CH.panes[CH.ap];
  return `<div class="chat-next-agent">${I.chat}<span>${tr("次の発言から")} <b>${esc(chatHandoffLabel(agent))}</b> ${tr("が続けます。これまでの流れは自動で伝えます{0}", { 0: P.next.note ? tr("（メモを手直し済み）") : "" })}</span>
    <span class="memo-spacer"></span><button type="button" class="btn sm" data-chat-handoff-note ${chatLocked() ? "disabled" : ""}>${tr("メモを見る・直す")}</button><button type="button" class="btn sm" data-chat-handoff-cancel>${tr("やめる")}</button></div>`;
}

function chatPickAgent(agent) {
  const P = CH.panes[CH.ap]; if (!P.cur || chatLocked()) return;
  if (agent !== chatAgentId()) delete P.allowAllConfirmation;
  const own = chatSess(P.cur)?.agent || "claude";
  P.next = agent === own ? null : { sid: P.cur, agent, note: null };
  P.model = ""; P.effort = "";   // 選んだ AI の既定に戻す
  chatSavePanes(); render(false); chatTa()?.focus();
}

async function chatEditHandoffNote() {
  const P = CH.panes[CH.ap], next = P.next, agent = chatNextAgent(P);
  if (!agent || chatLocked() || P.preparingHandoff) return;
  P.preparingHandoff = true;
  try {
    const draft = await apiGet(`/api/chat?handoff=${encodeURIComponent(next.sid)}&agent=${encodeURIComponent(agent)}`);
    if (P.next !== next || !chatVisible()) return;
    const label = chatHandoffLabel(agent);
    const text = await ask({ title: tr("{0} への引き継ぎメモ", { 0: label }), label: tr("次の発言の前に付けて送ります"), value: next.note || draft.text, rows: 14,
      hint: draft.resume ? tr("{0} の前の会話を再開し、離れていた間のやり取りだけを伝えます。", { 0: label }) : tr("作業フォルダ {0} で {1} が新しく始めます。", { 0: draft.cwd, 1: label }),
      ok: tr("このメモで引き継ぐ") });
    if (text == null || P.next !== next) return;
    next.note = text.trim() && text.trim() !== draft.text.trim() ? text : null;
    render(false); chatTa()?.focus();
  } catch (e) {
    toast(e.message, "err");
  } finally {
    P.preparingHandoff = false;
  }
}

document.addEventListener("click", (e) => {
  const button = e.target.closest?.("[data-chat-handoff]");
  if (button) {
    const trigger = button.closest(".chat-pick")?.querySelector("[data-chat-pick]");
    chatPickClose(); trigger?.focus();
    chatPickAgent(button.dataset.chatHandoff);
    return;
  }
  if (e.target.closest?.("[data-chat-handoff-note]")) { chatEditHandoffNote(); return; }
  if (e.target.closest?.("[data-chat-handoff-cancel]")) {
    const P = CH.panes[CH.ap]; delete P.allowAllConfirmation; P.next = null; P.model = ""; P.effort = ""; chatSavePanes(); render(false); chatTa()?.focus();
  }
});
