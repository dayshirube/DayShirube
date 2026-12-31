// ================= チャットの「処理中の帯」 =================
// 応答中の会話の下に、回るマーク・今やっていること（考え中／ツール実行中など）・経過時間を出す。
// 返事の文が届かない間（考えている・ツールを動かしている）も、動いていることが分かるように。1秒ごとに経過時間を進める
const chatRunOfMsgs = (msgs) => chatRuns().find((r) => r.msgs === msgs);
// Background commands and subagents have independent lifetimes within the main turn.
function chatPhase(run, e) {
  // Keep the originating pane even if the user switches chats mid-turn.
  if (run.referenceTask === undefined) run.referenceTask = CH.panes.find(p => p.msgs === run.msgs)?.task || null;
  if (run.referenceTask && e.k === "tool" && e.path && ["Write", "Delete"].includes(e.name)) {
    const made = e.name === "Write" ? Date.now() : 0;
    withTaskDocuments(refs => refs.change(run.referenceTask, e.path, { made }));
  }
  if (e.k === "outside") return chatOutsideSet(run.sid, e.sources);
  if (e.k === "agent") return chatAgentNote(run, e);
  if (e.k === "shell") {
    const shells = run.shells ||= new Map();
    if (e.s === "run") shells.set(e.id, e);
    else if (e.s === "done") shells.delete(e.id);
    if (run.phase !== "bg") return;
    run.pcount = shells.size;
    run.ptext = "";
    if (!shells.size) run.phase = "after";
    return;
  }
  if (e.k === "tool" && e.sub) return;   // サブエージェントの中のツール（メインは Agent を実行中のまま）
  if (e.k === "phase") { run.phase = e.s; run.pname = e.name || ""; run.ptext = e.text || ""; run.pcount = e.n || 0; }
  else if (e.k === "init") {
    if (e.agent === "bridge-ai" && e.model && e.model !== "DayShirube AI") run.workModel = e.model;
    if (run.phase === "start") run.phase = "think";
  }
  else if (e.k === "delta" || e.k === "text") run.phase = "write";
  else if (e.k === "tool") { run.phase = "tool"; run.pname = e.name; run.papp = e.app || ""; run.ptext = e.say ? tr(e.say) : e.doing || e.text || ""; }
}
const CHAT_PHASE = {
  start: () => tr("起動中…"),
  think: () => tr("考え中…"),
  after: () => tr("結果を読んで考え中…"),
  write: () => tr("返事を書いています…"),
  // The reply is done, but Claude Code keeps the turn open until background commands end
  bg: (r) => tr("裏の作業 {count}件の終了待ち", { count: r.pcount || 1 }),
  prep: (r) => isShellTool(r.pname) ? tr("ターミナル操作を準備中…") : tr("{tool} を準備中…", { tool: r.pname || tr("ツール") }),
  tool: (r) => { const n = chatAgentsBusy(r); return n ? tr("手分けして作業中（{count}件）", { count: n }) : isShellTool(r.pname) ? tr("ターミナルで作業中") : r.papp ? tr("{0} を操作中", { 0: r.papp }) : chatToolDoing(r.pname); },
};
// What a running tool is doing, in the user's words rather than the tool's internal name.
const CHAT_TOOL_DOING = {
  Read: "ファイルを読んでいます…", NotebookRead: "ファイルを読んでいます…",
  Grep: "探しています…", Glob: "ファイルを探しています…", LS: "フォルダを見ています…",
  Edit: "ファイルを直しています…", MultiEdit: "ファイルを直しています…", NotebookEdit: "ファイルを直しています…",
  Write: "ファイルに書いています…",
  WebSearch: "Web で調べています…", WebFetch: "Web のページを読んでいます…",
  "cua_repl.js": "ブラウザーで操作中", 試験の実行: "試験を動かしています…",
  TodoWrite: "ToDo を更新しています…", Skill: "手順を読み込んでいます…",
};
const chatToolDoing = (name) => CHAT_TOOL_DOING[name] ? tr(CHAT_TOOL_DOING[name]) : name ? tr("{tool} を実行中", { tool: toolLabel(name) }) : tr("作業中…");
// ---- サブエージェント（Claude の Agent ツール）: どのエージェントが、今なにをしているか ----
function chatAgentNote(run, e) {
  const a = (run.agents ||= {}), x = (a[e.id] ||= { t0: e.at || Date.now(), n: 0 });
  if (e.s === "run") Object.assign(x, { type: e.type, desc: e.desc, parent: e.parent });
  x.s = e.s; x.at = e.at || Date.now();
  if (e.s === "tool") { x.n++; x.name = e.name; x.text = e.text || ""; }
  else if (e.s === "prep") x.name = e.name;
  else if (e.s === "done") { x.ok = e.ok; x.t1 = x.at; }
}
const chatAgentsBusy = (r) => Object.values(r.agents || {}).filter((x) => x.s !== "done").length;
const CHAT_AGENT_S = {
  run: () => tr("起動中…"), think: () => tr("考え中…"), after: () => tr("結果を読んで考え中…"), write: () => tr("まとめを書いています…"), bg: () => tr("裏で作業中"),
  prep: (x) => tr("{tool} を準備中…", { tool: x.name || tr("ツール") }), tool: (x) => chatToolDoing(x.name), done: (x) => x.ok === false ? tr("失敗しました") : tr("終わりました"),
};
function chatAgentsHtml(r) {
  const xs = Object.values(r.agents || {}); if (!xs.length) return "";
  return `<div class="chat-agents">${xs.map((x) => { const done = x.s === "done";
    return `<div class="chat-agent${done ? " done" : ""}${x.ok === false ? " err" : ""}${x.parent ? " nest" : ""}">${done ? (x.ok === false ? I.alert : I.check) : `<span class="chat-spin"></span>`}<b>${esc(x.type || "agent")}</b><span class="chat-agent-d">${esc(x.desc || "")}</span><span class="chat-status-t">${esc((CHAT_AGENT_S[x.s] || CHAT_AGENT_S.think)(x))}${x.s === "tool" && x.text ? ` · ${esc(x.text)}` : ""}</span><span class="memo-spacer"></span><small>${x.n ? tr("ツール{0}回 · ", { 0: x.n }) : ""}${chatElapsed((done ? x.t1 : Date.now()) - x.t0)}</small></div>`; }).join("")}</div>`;
}
const chatElapsed = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return s < 60 ? tr("{count}秒", { count: s }) : tr("{minutes}分{seconds}秒", { minutes: Math.floor(s / 60), seconds: String(s % 60).padStart(2, "0") }); };
function chatShellsHtml(run, compact = false) {
  if (!run?.shells?.size) return "";
  const tasks = Array.from(run.shells.values());
  const visible = compact ? tasks.slice(0, 2) : tasks;
  const rows = visible.map(task => `<div class="chat-shell">${I.clock}<span dir="auto">${esc(task.desc)}</span><small>${chatElapsed(Date.now() - task.at)}</small></div>`);
  if (visible.length < tasks.length) rows.push(`<small>${tr("ほか {count}件は［進捗］で確認", { count: tasks.length - visible.length })}</small>`);
  return `<div class="chat-shells">${rows.join("")}</div>`;
}
function chatStatusHtml(i) {
  const r = chatRunOfMsgs(CH.panes[i]?.msgs); if (!r) return "";
  const label = r.screenHold ? tr("開くと画面を操作します") : (CHAT_PHASE[r.phase] || CHAT_PHASE.think)(r);
  const progress = typeof chatTools !== "undefined" && route() === "chat";
  const plan = progress ? chatSteps.latest(r.msgs) : [];
  const current = plan.find(s => s.state === "in_progress");
  const step = current ? `<span class="chat-status-t cs-running">${esc(current.label)}</span>` : "";
  const time = chatElapsed(Date.now() - (r.started || Date.now()));
  const elapsed = r.shells?.size ? tr("依頼から {time}", { time }) : time;
  return `<span class="chat-spin"></span><b class="chat-shimmer">${esc(label)}</b>${step}${r.workModel ? `<small>${esc(r.workModel)}</small>` : ""}<span class="memo-spacer chat-status-gap"></span><small>${esc(elapsed)}</small>${progress ? `<button type="button" class="btn sm" data-ct-open="progress">${tr("進捗")}</button>${chatWatch.button(r)}` : ""}${chatShellsHtml(r, progress)}${chatAgentsHtml(r)}`;
}
// Second line of a running conversation in the list: what it is doing and for how long (e.g. "Editing a file… · 1:20")
function chatRunLine(r) {
  if (chatWaitingApproval(r)) return tr("許可待ち");
  if (r.screenHold) return tr("開くと画面を操作します");
  return `${(CHAT_PHASE[r.phase] || CHAT_PHASE.think)(r)} · ${chatElapsed(Date.now() - (r.started || Date.now()))}`;
}
// 帯だけを描き直す（ログ全体は描き直さない）。応答中の会話がある間は1秒ごとに呼ぶ
function chatStatusPaint() {
  if (!chatVisible()) return;
  for (const el of document.querySelectorAll("[data-request-progress]")) {
    const sid = el.dataset.requestProgress;
    if (!runOfSid(sid)) continue;
    const text = requestProgressText(sid);
    if (el.textContent !== text) el.textContent = text;
  }
  for (const el of document.querySelectorAll("[data-request-approval]")) {
    const html = requestApprovalHtml(el.dataset.requestApproval);
    if ((el._h ?? "") !== html) { el._h = html; el.innerHTML = html; }
  }
  document.querySelectorAll(".chat-run-line[data-run-sid]").forEach((el) => { const r = runOfSid(el.dataset.runSid); if (r) { const t = chatRunLine(r); if (el.textContent !== t) el.textContent = t; } });
  CH.panes.forEach((_, i) => { const b = $(`.chat-status[data-pane="${i}"]`); if (!b) return; const h = chatStatusHtml(i); if (b._h !== h) { const was = b._elapsed; b.innerHTML = h; b._h = h; b.classList.toggle("on", !!h); chatShimmerSync(b); const t = b.querySelector(":scope > small"); b._elapsed = t?.textContent; if (t && was && typeof motionRoll === "function") motionRoll(t.firstChild, was); } });   // elapsed digits roll (motion.js)
}
// The status bar is repainted every second; a clock-based negative delay keeps the shimmer and spinner continuous across repaints.
function chatShimmerSync(root) { const t = performance.now(); root.querySelectorAll(".chat-shimmer, .chat-spin").forEach((el) => { el.style.animationDelay = `-${Math.round(t % (el.classList.contains("chat-spin") ? 800 : 2000))}ms`; }); }
setInterval(() => { if (chatRuns().length) chatStatusPaint(); }, 1000);
