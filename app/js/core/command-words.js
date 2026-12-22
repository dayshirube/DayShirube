/* Plain words for shell operations on approval cards and activity rows (PC, phone, bots).
 * The sentences come from tools/command_words.py; the AI's explanation is always labelled as such. */
"use strict";

const isShellTool = (name) => name === "Bash" || name === "PowerShell";
// Claude Code asks with this name when a sandboxed command wants to reach a new host.
const approvalToolName = (name) => (name === "SandboxNetworkAccess" ? tr("インターネット接続") : name || "");
const toolLabel = (name) => (isShellTool(name) ? tr("ターミナル") : approvalToolName(name));
const approvalHasWords = (card) => isShellTool(card.name) || !!card.summary || !!card.outside?.length || !!card.keyFiles?.length;

// "delegated result" is what tools/chat_delegation.py records when another chat's result arrives
const outsideName = (s) => (s === "Web" ? tr("Web 検索など") : s === "delegated result" ? tr("依頼先の結果") : s);
function outsideNames(sources) {
  const shown = sources.slice(0, 2).map(outsideName).join(tr("、"));
  return sources.length > 2 ? tr("{0} ほか{1}件", { 0: shown, 1: sources.length - 2 }) : shown;
}
function approvalLines(card) {
  const lines = [card.summary, ...(card.effects || [])].filter(Boolean).map((s) => tr(s));
  if (card.outside?.length) lines.unshift(tr("外の文章の参照先：{0}", { 0: outsideNames(card.outside) }));
  if (card.keyFiles?.length) lines.unshift(tr("鍵や接続情報が入っている可能性があるファイルを読みます：{0}", { 0: card.keyFiles.join(tr("、")) }));
  return {
    lines: lines.length ? lines : [tr("この操作の内容は、コマンドからは自動で判定できません。")],
    note: card.note ? tr("AI の説明：{0}", { 0: card.note }) : "",
  };
}
function approvalWordsHtml(card) {
  const { lines, note } = approvalLines(card);
  return lines.map((s) => `<div class="chat-approve-summary">${esc(s)}</div>`).join("")
    + (note ? `<div class="chat-approve-note" dir="auto">${esc(note)}</div>` : "");
}
// An activity row that reads as a sentence. The real tool name and command show on hover (PC) and on click.
// The group heading already says "Terminal", so the row does not repeat it.
function toolSayHtml(m, cls, head = "") {
  const command = m.cmd || m.text || "";
  const tip = command.length > 240 ? command.slice(0, 240) + "…" : command;
  return `<details class="${cls} cmd-say"><summary data-tip="${esc(`${m.name}|${tip}`)}" data-tip-code>${head}<span>${esc(tr(m.say))}</span></summary><code data-tool="${esc(m.name)}">${esc(command)}</code></details>`;
}
