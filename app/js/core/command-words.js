/* Plain words for shell operations on approval cards and activity rows (PC, phone, bots).
 * The facts come from tools/command_facts.py and the sentences from tools/command_words.py; the AI's explanation is
 * always labelled as such. */
"use strict";

const isShellTool = (name) => name === "Bash" || name === "PowerShell";
// Claude Code asks with this name when a sandboxed command wants to reach a new host.
const approvalToolName = (name) => (name === "SandboxNetworkAccess" ? tr("インターネット接続") : name === "試験の実行" ? tr(name) : name || "");
const toolLabel = (name) => (isShellTool(name) ? tr("ターミナル") : approvalToolName(name));
const approvalHasWords = (card) => isShellTool(card.name) || !!card.facts?.length || !!card.summary || !!card.outside?.length || !!card.keyFiles?.length;

// "delegated result" is what tools/chat_delegation.py records when another chat's result arrives
const outsideName = (s) => (s === "Web" ? tr("Web 検索など") : s === "delegated result" ? tr("依頼先の結果") : s);
function outsideNames(sources) {
  const shown = sources.slice(0, 2).map(outsideName).join(tr("、"));
  return sources.length > 2 ? tr("{0} ほか{1}件", { 0: shown, 1: sources.length - 2 }) : shown;
}
// Sentences from tools/command_words.py that deserve a second look, for cards without facts (PowerShell, older events).
const APPROVAL_RISKY = new Set([
  "ファイルやフォルダを削除する操作が含まれています。", "まだ保存していない変更を取り消す操作が含まれています。",
  "管理者の権限を使う操作が含まれています。", "外部へ送信・公開する操作が含まれています。",
  "動いているプログラムを止める操作が含まれています。", "ファイルのアクセス権を変える操作が含まれています。",
]);
// Kinds from tools/command_facts.py
const APPROVAL_KINDS = {
  delete: "削除", discard: "変更の取り消し", send: "外に送信", admin: "管理者の権限", install: "インストール", stop: "停止",
  permission: "アクセス権", commit: "Git に記録", move: "移動", write: "書き込み", run: "実行", test: "テスト", network: "通信", read: "見るだけ",
};
const approvalAlert = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 2.5 20h19zM12 10v4m0 3v.01"/></svg>';

function approvalItemHtml({ t, s, a = [], d }) {
  const text = s ? tr(s, Object.fromEntries(a.map((v, i) => [i, v]))) : t;
  return `<span class="approve-item"><bdi>${esc(text)}</bdi>${d ? `<small dir="auto">${esc(d)}</small>` : ""}</span>`;
}
function approvalRowHtml(label, body, strong) {
  return `<li${strong ? ' class="strong"' : ""}><b>${strong ? approvalAlert : ""}${esc(label)}</b><div>${body}</div></li>`;
}
function approvalWhy(card) {
  if (card.outside?.length) {
    return tr(card.unsandboxed ? "確認する理由：外の文章（{0}）を読んだ会話で、書き込み先や通信先の制限の外で動かすため"
      : "確認する理由：外の文章（{0}）を読んだ会話から、外に送るため", { 0: outsideNames(card.outside) });
  }
  return card.unsandboxed ? tr("確認する理由：書き込み先や通信先の制限の外で動かすため") : "";
}
/* What the AI says it is doing comes first and is labelled as its words; what DayShirube read from the command follows. */
function approvalWordsHtml(card) {
  const rows = [];
  if (card.keyFiles?.length) rows.push(approvalRowHtml(tr("鍵のファイル"), approvalItemHtml({
    s: "鍵や接続情報が入っている可能性があるファイルを読みます：{0}", a: [card.keyFiles.join(tr("、"))] }), true));
  for (const { k, items, more, strong } of card.facts || []) {
    if (card.summary && (k === "read" || k === "run")) continue;   // the summary already says it, more exactly
    rows.push(approvalRowHtml(tr(APPROVAL_KINDS[k] || "実行"), items.map(approvalItemHtml).join("")
      + (more ? `<small>${tr(" ほか{0}件", { 0: more }).trim()}</small>` : ""), strong));
  }
  const plain = [card.summary, ...(card.facts ? [] : card.effects || [])].filter(Boolean)
    .sort((a, b) => APPROVAL_RISKY.has(b) - APPROVAL_RISKY.has(a));
  if (!plain.length && !rows.length) plain.push("この操作の内容は、コマンドからは自動で判定できません。");
  const why = approvalWhy(card);
  return (card.note ? `<div class="approve-say"><small>${tr("AI の説明")}</small><p dir="auto">${esc(card.note)}</p></div>` : "")
    + plain.map((s) => `<div class="chat-approve-summary${APPROVAL_RISKY.has(s) ? " strong" : ""}">${APPROVAL_RISKY.has(s) ? approvalAlert : ""}${esc(tr(s))}</div>`).join("")
    + (rows.length ? `<ul class="approve-facts" aria-label="${tr("コマンドから読み取った内容")}">${rows.join("")}</ul>` : "")
    + (why ? `<div class="approve-why">${esc(why)}</div>` : "");
}
// The short form of the command adds nothing once the facts are listed, except the destinations a button would remember.
const approvalPreview = (card) => (isShellTool(card.name) && card.facts?.length && card.canRemember !== "conversation" ? "" : card.text || "");
// An activity row that reads as a sentence. The real tool name and command show on hover (PC) and on click.
// The group heading already says "Terminal", so the row does not repeat it.
function toolSayHtml(m, cls, head = "") {
  const command = m.cmd || m.text || "";
  const tip = command.length > 240 ? command.slice(0, 240) + "…" : command;
  return `<details class="${cls} cmd-say"><summary data-tip="${esc(`${m.name}|${tip}`)}" data-tip-code>${head}<span>${esc(tr(m.say))}</span></summary><code data-tool="${esc(m.name)}">${esc(command)}</code></details>`;
}
