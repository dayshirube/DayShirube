// A plan belongs to one user message. Never infer completion from a successful turn.
const chatSteps = (() => {
  const expanded = new WeakMap();
  const draft = m => m.role === "assistant" && m.live && m.text?.trimStart().startsWith("【ToDo】");
  function read(m) {
    if (m.role === "steps") return m.steps;
    if (m.role !== "assistant" || !m.text?.trimStart().startsWith("【ToDo】")) return null;
    const [title, ...lines] = m.text.trim().split(/\r?\n/);
    if (title.trim() !== "【ToDo】" || !lines.length || lines.length > 100) return null;
    const rows = [];
    for (const line of lines) {
      if (!line.trim()) continue;
      const match = line.match(/^\s*[-*] \[([xX >])\]\s+(.+)$/);
      if (!match) return null;
      rows.push({ label: match[2], state: match[1] === " " ? "pending" : match[1] === ">" ? "in_progress" : "completed" });
    }
    return rows.length ? rows : null;
  }
  function latest(msgs) {
    for (let i = msgs.length - 1; i >= 0 && msgs[i].role !== "user"; --i) {
      if (draft(msgs[i])) continue;
      const rows = read(msgs[i]);
      if (rows) return rows;
    }
    return [];
  }
  function card(rows, running, user, index) {
    if (!rows.length) return "";
    const done = rows.filter(s => s.state === "completed").length;
    const complete = done === rows.length;
    const active = running && !complete;
    const count = tr("{done}/{total} 完了", { done, total: rows.length });
    const status = active ? tr("実行中") : tr("未完了");
    const list = rows.map(s => {
      const finished = s.state === "completed", current = active && s.state === "in_progress";
      return `<li class="${finished ? "finished" : current ? "current" : ""}">
        <span class="cs-dot" role="img" aria-label="${esc(finished ? tr("完了") : current ? status : tr("未完了"))}">${finished ? I.check : ""}</span>
        <span class="cs-label">${esc(s.label)}</span>${current ? `<small>${esc(status)}</small>` : ""}</li>`;
    }).join("");
    const head = `<span class="cs-title">${I.list}ToDo</span>
      <span class="cs-track" aria-hidden="true">${rows.map(s => `<i class="${s.state === "completed" ? "filled" : active && s.state === "in_progress" ? "now" : ""}"></i>`).join("")}</span>
      <span class="cs-count">${esc(count)}</span>`;
    const body = `<ol>${list}</ol>`;
    const open = user && (expanded.get(user) ?? !complete);
    return `<div class="chat-steps${complete ? " complete" : ""}">${user ?
      `<details data-steps-user="${index}"${open ? " open" : ""}><summary>${head}${I.chevronUp}</summary>${body}</details>` :
      `<div class="cs-head">${head}</div>${body}`}</div>`;
  }
  document.addEventListener("click", e => {
    const d = e.target.closest?.("details[data-steps-user] > summary")?.parentElement;
    if (!d) return;
    const user = CH.panes[d.closest(".chat-log")?.dataset.pane]?.msgs?.[d.dataset.stepsUser];
    if (user) expanded.set(user, !d.open);
  }, true);
  return { read, latest, card, draft };
})();
