// ================= チャットの「処理中の帯」 =================
// 応答中の会話の下に、回るマーク・今やっていること（考え中／ツール実行中など）・経過時間を出す。
// 返事の文が届かない間（考えている・ツールを動かしている）も、動いていることが分かるように。1秒ごとに経過時間を進める
const chatRunOfMsgs = (msgs) => chatRuns().find((r) => r.msgs === msgs);
// サーバーの知らせ（chatPoll の events）から、今の状態を run.phase に覚える。サブエージェントの動き（k: "agent"）は run.agents に
function chatPhase(run, e) {
  if (e.k === "agent") return chatAgentNote(run, e);
  if (e.k === "tool" && e.sub) return;   // サブエージェントの中のツール（メインは Agent を実行中のまま）
  if (e.k === "phase") { run.phase = e.s; run.pname = e.name || ""; run.ptext = e.text || ""; run.pcount = e.n || 0; }
  else if (e.k === "init") { if (run.phase === "start") run.phase = "think"; }
  else if (e.k === "delta" || e.k === "text") run.phase = "write";
  else if (e.k === "tool") { run.phase = "tool"; run.pname = e.name; run.ptext = e.text || ""; }
}
const CHAT_PHASE = {
  start: () => tr("起動中…"),
  think: () => tr("考え中…"),
  after: () => tr("結果を読んで考え中…"),
  write: () => tr("返事を書いています…"),
  // The reply is done, but Claude Code keeps the turn open until background commands end
  bg: (r) => tr("返事は終わりました。裏の作業 {count}件の終了待ち", { count: r.pcount || 1 }),
  prep: (r) => tr("{tool} を準備中…", { tool: r.pname || tr("ツール") }),
  tool: (r) => { const n = chatAgentsBusy(r); return n ? tr("サブエージェント {count}件が作業中", { count: n }) : tr("{tool} を実行中", { tool: r.pname || tr("ツール") }); },
};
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
  prep: (x) => tr("{tool} を準備中…", { tool: x.name || tr("ツール") }), tool: (x) => tr("{tool} を実行中", { tool: x.name || tr("ツール") }), done: (x) => x.ok === false ? tr("失敗しました") : tr("終わりました"),
};
function chatAgentsHtml(r) {
  const xs = Object.values(r.agents || {}); if (!xs.length) return "";
  return `<div class="chat-agents">${xs.map((x) => { const done = x.s === "done";
    return `<div class="chat-agent${done ? " done" : ""}${x.ok === false ? " err" : ""}${x.parent ? " nest" : ""}">${done ? (x.ok === false ? I.alert : I.check) : `<span class="chat-spin"></span>`}<b>${esc(x.type || "agent")}</b><span class="chat-agent-d">${esc(x.desc || "")}</span><span class="chat-status-t">${esc((CHAT_AGENT_S[x.s] || CHAT_AGENT_S.think)(x))}${x.s === "tool" && x.text ? ` · ${esc(x.text)}` : ""}</span><span class="memo-spacer"></span><small>${x.n ? tr("ツール{0}回 · ", { 0: x.n }) : ""}${chatElapsed((done ? x.t1 : Date.now()) - x.t0)}</small></div>`; }).join("")}</div>`;
}
const chatElapsed = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return s < 60 ? tr("{count}秒", { count: s }) : tr("{minutes}分{seconds}秒", { minutes: Math.floor(s / 60), seconds: String(s % 60).padStart(2, "0") }); };
function chatStatusHtml(i) {
  const r = chatRunOfMsgs(CH.panes[i]?.msgs); if (!r) return "";
  const label = (CHAT_PHASE[r.phase] || CHAT_PHASE.think)(r);
  return `<span class="chat-spin"></span><b class="chat-shimmer">${esc(label)}</b>${["tool", "bg"].includes(r.phase) && r.ptext ? `<span class="chat-status-t">${esc(r.ptext)}</span>` : ""}<span class="memo-spacer"></span><small>${chatElapsed(Date.now() - (r.started || Date.now()))}</small>${typeof chatTools !== "undefined" && route() === "chat" ? `<button type="button" class="btn sm" data-ct-open="progress">${tr("進捗")}</button>` : ""}${chatAgentsHtml(r)}`;
}
// 左の一覧の、応答中の会話の2行目: 今やっていること・経過時間（例「Edit を実行中 · 1分20秒」）
function chatRunLine(r) {
  if (chatWaitingApproval(r)) return tr("許可待ち");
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
