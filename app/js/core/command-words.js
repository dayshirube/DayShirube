/* Plain words for shell operations on approval cards and activity rows (PC, phone, bots).
 * The sentences come from tools/command_words.py; the AI's explanation is always labelled as such. */
"use strict";

const isShellTool = (name) => name === "Bash" || name === "PowerShell";
const toolLabel = (name) => (isShellTool(name) ? tr("ターミナル") : name);

function approvalLines(card) {
  const lines = [card.summary, ...(card.effects || [])].filter(Boolean).map((s) => tr(s));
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
// An activity row that reads as a sentence; the command stays one click away.
function toolSayHtml(m, cls, head = "") {
  return `<details class="${cls} cmd-say"><summary>${head}<b>${esc(toolLabel(m.name))}</b> <span>${esc(tr(m.say))}</span></summary><code>${esc(m.text || "")}</code></details>`;
}
