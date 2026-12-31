/* Bridge — スマホの画面のチャット（m.html。mobile.js より先に読み込む。M・$・esc・api・toast・render・IC は mobile.js のものを使う）
 * PC の画面のチャット（app/js/features/chat.js・chat-status.js）と同じ動きをスマホ向けに小さく持つ:
 *   返事を1文字ずつ流す（カーソルつき）・処理中の帯（今やっていること・経過時間・止める）・ツールの行をまとめる・
 *   返事の途中に送った文は送信待ちにして、終わったらまとめて送る・ほかのタブにいる間に返事が届いたら知らせる・画像の添付と拡大 */
"use strict";

// Time questions sit with the usual starters, as on the PC's empty chat (chat-tools.js).
const HINTS = ["今日の残りの予定は？", "次の予定までの空き時間でできることは？", "今の予定が30分延びたら、今日はどうなる？", "明日の計画を立てて"];
const EDIT_HINTS = ["短くして", "具体例を加えて", "やさしく説明して"];
const WL_RE = /```bridge-worklog\s*\n[\s\S]*?```/g;   // PC の画面で「作業ログ」のカードになる部分（スマホでは出さない）
const typeOn = () => !matchMedia("(prefers-reduced-motion: reduce)").matches;
const elapsed = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return s < 60 ? tr("{count}秒", { count: s }) : tr("{minutes}分{seconds}秒", { minutes: Math.floor(s / 60), seconds: String(s % 60).padStart(2, "0") }); };
const PHASE = {
  start: () => tr("起動中…"), think: () => tr("考え中…"), after: () => tr("結果を読んで考え中…"), write: () => tr("返事を書いています…"),
  prep: (r) => tr("{0} を準備中…", { 0: r.pname || tr("ツール") }), tool: (r) => r.pname === "cua_repl.js" ? tr("ブラウザーで操作中") : tr("{0} を実行中", { 0: r.pname || tr("ツール") }),
};
const IC_LIST = '<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h10"/></svg>';
const IC_NEW = '<svg viewBox="0 0 24 24"><path d="M21 12a8 8 0 0 1-11.8 7L3 21l2-5.5A8 8 0 1 1 21 12z"/><path d="M12 8.5v7M8.5 12h7"/></svg>';
const IC_CLIP = '<svg viewBox="0 0 24 24"><path d="m20 11.5-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8"/></svg>';
const IC_EYE = I.eye;
const IC_STOP = '<svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="2"/></svg>';
const scrollEnd = () => requestAnimationFrame(() => scrollTo(0, document.body.scrollHeight));
const nearEnd = () => innerHeight + scrollY >= document.body.scrollHeight - 160;
const saveChat = () => localStorage.setItem("m-chat", JSON.stringify(M.chat));
// The pick belongs to the conversation: shared with the PC screen through js/core/chat-choice.js
const saveChoice = () => { const { sid, model, effort, speed } = M.chat; saveChat(); chatChoices.keep(sid, { model, effort, speed }); };
const loadChoice = (session, guess) => { const { model, effort, speed } = chatChoices.get(M.chat.sid, session, guess); Object.assign(M.chat, { model, effort, speed }); };
const chatCwd = () => (M.sessions || []).find((s) => s.id === M.chat.sid)?.cwd || "";   // 返事の中の相対リンクの起点
const curAgent = () => (M.agents || []).find((a) => a.ok && a.id === M.chat.agent);
const mobileManagedCodex = (id) => /^codex-[0-9a-f]{32}$/.test(id || "");
const EFFORT_LABEL = { "": "既定", low: "浅め", medium: "ふつう", high: "深め", xhigh: "かなり深め", max: "最大限" };   // PC の chat.js と同じ
// モデル: 選んだ AI の一覧にあるものだけ（無ければ既定）。名前は PC の画面と同じ（「モデル: 」は外す）
function mobileModelOptions(agent) {
  if (!agent) return [];
  const chosen = agent.chat_defaults?.model || agent.default_model;
  const models = (agent.models || []).map(([id, label]) => [id, chatModelLabel(id, label).replace(/^(作業の)?モデル:\s*/, "")]);
  if (chosen && !models.some(([id]) => id === chosen)) models.push([chosen, chatModelLabel(chosen)]);
  return chatDefaultOptions(models, chosen,
    agent.id === "bridge-ai" ? "自動で選ぶ" : "既定");
}
const curModel = () => mobileModelOptions(curAgent()).some(([v]) => v === M.chat.model) ? M.chat.model : "";
const IC_MODEL = I.spark;
const IC_EFFORT = I.flame;
const IC_SPEED = I.bolt;
const curSpeed = () => chatSpeedOptions(curAgent(), curModel()).some(([v]) => v === M.chat.speed) ? M.chat.speed : "";
const curEffort = () => chatEffortOptions(curAgent(), EFFORT_LABEL).some(([v]) => v === M.chat.effort) ? M.chat.effort : "";
// キャッシュと会話の長さ（PC の chat-cache.js と同じ。/api/chat?cache=）
const META = {};
function loadMeta(sid) {
  if (!sid || META[sid]?.busy) return;
  const c = (META[sid] ||= {}); c.busy = true;
  api("/api/chat?cache=" + encodeURIComponent(sid)).then((r) => { c.x = r.cache || null; }).catch(() => {}).finally(() => { c.busy = false; c.t = Date.now(); paintMeta(); });
}
function metaHtml() {
  const sid = M.chat.sid, x = sid && !M.run && META[sid]?.x; if (!x) return "";
  const out = [];
  if (x.rate != null) out.push(tr("キャッシュ {0}%", { 0: Math.round(x.rate * 100) }));
  else if (x.at && x.ttl) { const left = Math.ceil((Date.parse(x.at) + x.ttl * 1000 - Date.now()) / 60000); out.push(left > 0 ? tr("キャッシュ あと{0}分", { 0: left }) : tr("キャッシュ切れ")); }
  if (x.ctx && x.window) out.push(tr("会話 {0}%", { 0: Math.min(100, Math.round(x.ctx / x.window * 100)) }));
  return out.map(esc).join(" · ");
}
function paintMeta() { const b = $("#m-chat-meta"); if (!b) return; const h = metaHtml(); if (b._h !== h) { b.innerHTML = h; b._h = h; b.hidden = !h; } }
// M and the shared helpers come from mobile.js, which loads after this file. On a slow line anything that runs by itself
// (timers, scrolling, leaving the page) has to wait for it.
const whenLoaded = (start) => document.addEventListener("DOMContentLoaded", start, { once: true });
whenLoaded(() => setInterval(() => { if (M.tab === "chat") paintMeta(); }, 15000));

// ================= 描く =================
const md = (t) => window.DOMPurify && window.marked ? DOMPurify.sanitize(marked.parse(typeof cwLooseFence === "function" ? cwLooseFence(t || "") : t || "")) : esc(t).replace(/\n/g, "<br>");
// 流している最中は、最後の段落の末尾にカーソルを置く
const caret = (html) => { const c = `<span class="m-caret" aria-hidden="true"></span>`; const k = html.search(/<\/(p|li|h[1-6]|blockquote)>\s*(<\/(ul|ol|tr|tbody|table|blockquote)>\s*)*$/); return k >= 0 ? html.slice(0, k) + c + html.slice(k) : html + c; };
const typing = (m) => m.shown != null && m.shown < (m.text || "").length;
function msgHtml(m, choices, mark) {
  if (m.role === "user") {
    const pics = m.imgs?.length ? `<div class="m-msg-imgs">${m.imgs.map((u, k) => `<button data-zoom="${esc(u)}" aria-label="${tr("添付した画像 {0} を拡大", { 0: k + 1 })}"><img src="${esc(u)}" alt=""></button>`).join("")}</div>`
      : m.nimg ? `<div class="m-msg-nimg">${IC.image}${tr("画像")} ${m.nimg} ${tr("枚")}</div>` : "";
    return `<div class="m-msg user">${pics}${chatUserHtml(m)}</div>`;
  }
  if (m.role === "approve") return mchatApproveHtml(m);
  if (m.role === "err") return `<div class="m-msg err">${esc(m.text)}</div>`;
  if (m.role === "image") return mchatToolImages(m.paths || []);   // ツールが返した画像（chat-media.js）
  if (m.role === "meta") return `<div class="m-msg meta">${esc(m.text)}</div>`;
  if (m.role === "compaction") return `<div class="m-msg meta">${tr("会話を圧縮しました")}</div>`;
  if (m.role === "skill_pick") return `<div class="m-msg meta"><b>${esc(m.name)}</b> <span>${esc(m.text)}</span></div>`;
  const visible = chatReveal.textOf(m);
  if (!visible && m.text && !m.live) return "<div hidden></div>";
  const full = visible.replace(WL_RE, ""), flowing = typing(m);
  const body = m.live || flowing ? chatReveal.source(flowing ? full.slice(0, m.shown) : full, m) : full.trimEnd();
  if (!body) return `<div class="m-msg ai"><span class="m-dots" aria-label="${tr("考えています")}"><i></i><i></i><i></i></span></div>`;
  const done = !m.live && !flowing;
  const cwd = chatCwd();
  if (m._src !== body || m._done !== done || m._cwd !== cwd || m._ver !== MCH.ver) { m._html = mchatHtml(md(body), cwd, done, !done && cwFenceOpen(body)); m._src = body; m._done = done; m._cwd = cwd; m._ver = MCH.ver; }   // 出し終えた返事は整えた HTML を覚えておく。資料へのリンクは押すと開く（doc.js）、画像・選択肢・図は chat-media.js
  const html = chatDistinctChoices(m._html, choices);
  return m._html && !html ? "<div hidden></div>" : `<div class="m-msg ai${mark ? " note" : ""}">${done ? html : caret(html)}</div>`;
}
// 連続するツールの行は「ツール n回」の1つにまとめる（応答中の最後のまとまりは開いておく）
// 返事ごとに（次の自分の発言まで）、作った・直したファイルをカードにまとめて返事の最後に出す（doc.js の mdocFilesHtml）
function items() {
  const xs = M.msgs, marks = chatProgress.marks(xs, !!M.run, (m) => chatReveal.textOf(m).replace(WL_RE, "")), out = [];
  const put = (html, k = -1, more) => out.push({ html, k, mark: marks[k], ...more });   // rows, folded at the end (chat-progress.js)
  let files = new Map(), turn = 0;
  const choices = new Set();
  const tail = M.run ? xs.length - (xs.at(-1)?.live && !xs.at(-1).text ? 1 : 0) : -1;
  const flush = () => { if (files.size) put(mdocFilesHtml(files, turn)); files = new Map(); };
  for (let k = 0; k < xs.length; k++) {
    if (xs[k].role === "user") { flush(); turn = k + 1; }
    if (xs[k].role === "user" || xs[k].role === "handoff") choices.clear();
    const browser = chatBrowserRow(xs, k, tail, IC.tool, "m-tools", "m-tool");
    if (browser) {
      if (browser.html) put(browser.html, k, { n: xs.slice(k, browser.next).filter(isChatBrowserTool).length });
      k = browser.next - 1;
      continue;
    }
    if (xs[k].role !== "tool") { put(msgHtml(xs[k], choices, marks[k]), k, { note: ["ai", "assistant"].includes(xs[k].role) }); continue; }
    const all = [], first = k;
    while (xs[k]?.role === "tool" && !isChatBrowserTool(xs[k])) all.push(xs[k++]);
    const live = k === tail; k--;
    for (const m of all) {
      const p = m.path;
      if (!p) continue;
      if (m.name === "Delete") { files.delete(p); continue; }
      const f = files.get(p) || { path: p, made: false }; f.made ||= m.name === "Write" && !files.has(p); files.set(p, f);
    }
    const g = all.filter((m) => !m.hide); if (!g.length) continue;   // 履歴から読んだツールの行は出さない
    const cnt = {}; g.forEach((m) => (cnt[m.name] = (cnt[m.name] || 0) + 1));
    put(`<details class="m-tools${live ? " live" : ""}"${live ? " open" : ""}><summary>${IC.tool}<span>${tr("{0} {1}回", { 0: tr("ツール"), 1: g.length })}</span><small>${esc(Object.entries(cnt).map(([n, c]) => c > 1 ? `${toolLabel(n)}×${c}` : toolLabel(n)).join("、"))}</small></summary>
      ${g.map((m) => m.say ? toolSayHtml(m, "m-tool") : `<div class="m-tool"><b>${esc(toolLabel(m.name))}</b> <span>${esc(m.text || "")}</span></div>`).join("")}</details>`, first, { n: g.length });
  }
  flush();
  const acts = replyActsHtml();
  if (acts) put(acts);
  return chatProgress.fold(out, { key: M.chat.sid || "", cls: "m-tools", icon: IC.tool });
}
// Quiet reply tools, only under the latest finished reply (touch screens have no hover to reveal them elsewhere).
const lastReply = () => { const m = M.msgs.at(-1); return !M.run && ["ai", "assistant"].includes(m?.role) && !m.live && !typing(m) && !chatBrowserNotice(m) && chatReveal.textOf(m).replace(WL_RE, "").trim() ? m : null; };
function replyActsHtml() {
  if (!lastReply()) return "";
  // Shared parts (DSUI): ghost icon buttons and chips.
  const icon = (act, svg, label) => DSUI.iconButton(svg, label, { data: { replyAct: act } });
  if (M.replyEdit === M.msgs.length) return `<div class="m-acts open">${icon("close", IC.x, tr("閉じる"))}${EDIT_HINTS.map((x) => DSUI.chip({ label: tr(x), data: { replyEdit: tr(x) } })).join("")}</div>`;
  return `<div class="m-acts">${icon("edit", IC.edit, tr("この返事を直す"))}${icon("note", IC.note, tr("付箋に残す"))}${M.chat.sid ? icon("recap", mRecap.icon, tr("これまでの内容を聞く")) : ""}</div>`;
}
async function saveReplyNote(m) {
  const sid = M.chat.sid, title = (M.sessions || []).find((s) => s.id === sid)?.title || tr("会話");
  const text = tr("あとで検討") + "\n\n" + chatReveal.textOf(m).replace(WL_RE, "").trim().split("\n").map((x) => "> " + x).join("\n")
    + (sid ? "\n\n[" + tr("元の会話") + "](#/chat?session=" + encodeURIComponent(sid) + ")" : "");
  try { await api("/api/memo", { action: "save", title: (tr("付箋") + " · " + title).slice(0, 80), text }); toast(tr("メモ帳に保存しました")); }
  catch (err) { toast(err.message, { err: true }); }
}
// Rise in only what a running reply appends to the same conversation (motion.css); not history loads or session switches.
const ENTER = { sid: undefined, items: [] };
function enterFrom(xs) {
  const prev = ENTER.sid === M.chat.sid ? ENTER.items : null;
  ENTER.sid = M.chat.sid; ENTER.items = xs;
  return M.run && prev && xs.length > prev.length && prev.slice(0, -1).every((h, k) => h === xs[k]) ? prev.length : -1;
}
const enterMark = (el, i) => { el.classList.add("chat-enter"); el.style.setProperty("--i", i); el.addEventListener("animationend", () => el.classList.remove("chat-enter"), { once: true }); };
const progressOpen = () => new Set([...document.querySelectorAll("#m-chat-log .chat-progress[open]")].map((d) => d.dataset.detailKey));
// 変わった行だけ差し替える（全体を書き換えると、ちらつき・スクロールの飛び・開いた「ツール」が閉じる・入力欄が途切れるため）
function paintLog() {
  const b = $("#m-chat-log"); if (!b) return;
  if (!M.msgs.length) { b.innerHTML = emptyHtml(); b._items = null; return; }
  const xs = items(), prev = b._items || [];
  const openFiles = new Set([...b.querySelectorAll(".m-files[open]")].map((d) => d.dataset.fileTurn));
  const from = enterFrom(xs);
  const openProgress = progressOpen();
  if (!b._items || b.children.length !== prev.length || xs.length < prev.length) {   // fewer rows: a finished reply folded its progress
    chatPaintWithVideo(b, xs.join(""));
    b.querySelectorAll(".m-files").forEach((d) => { d.open = openFiles.has(d.dataset.fileTurn); });
    b.querySelectorAll(".chat-progress").forEach((d) => { d.open = openProgress.has(d.dataset.detailKey); });
    if (from >= 0) [...b.children].slice(from).forEach(enterMark);
    b._items = xs; return;
  }
  xs.forEach((h, k) => {
    if (h === prev[k]) return;
    const t = document.createElement("template"); t.innerHTML = h; const node = t.content.firstElementChild, old = b.children[k];
    if (!node) return;
    if (node.classList.contains("m-files")) node.open = openFiles.has(node.dataset.fileTurn);
    else if (node.matches(".chat-progress")) node.open = openProgress.has(node.dataset.detailKey);
    else if (node.matches(".chat-browser-activity")) node.open = !!old?.matches(".chat-browser-activity[open]");
    else if (node.tagName === "DETAILS" && old?.matches(".m-tools"))
      node.open = node.classList.contains("live") || (!old.classList.contains("live") && old.open);
    if (old) chatReplaceRow(old, node); else b.appendChild(node);
    if (from >= 0 && k >= from) enterMark(node, k - from);
    if (node.querySelector(".m-caret")) motionTextTail(b._tail ||= {}, k, node);   // newly typed characters fade in (motion.js)
  });
  b._items = xs;
}
const statusHtml = () => { const r = M.run; if (!r) return "";
  return `<i class="m-spin" aria-hidden="true"></i><b class="chat-shimmer">${esc((PHASE[r.phase] || PHASE.think)(r))}</b><small>${elapsed(Date.now() - r.started)}</small>
    <button class="m-stop" data-chat-stop aria-label="${tr("返事を止める")}">${IC_STOP}</button>`; };
function paintStatus() {
  const b = $("#m-chat-status"); if (!b) return; const h = statusHtml(); if (b._h === h) return;
  const was = b._elapsed; b.innerHTML = h; b._h = h; b.hidden = !h;
  // Repainted every second: a clock-based negative delay keeps the shimmer and spinner continuous, and the elapsed digits roll.
  const t = performance.now(); b.querySelectorAll(".chat-shimmer, .m-spin").forEach((el) => { el.style.animationDelay = `-${Math.round(t % (el.classList.contains("m-spin") ? 800 : 2000))}ms`; });
  const e = b.querySelector(":scope > small"); b._elapsed = e?.textContent;
  if (e && was && typeof motionRoll === "function") motionRoll(e.firstChild, was);
}
const queueHtml = () => (M.run?.queue || []).map((x, k) => `<div class="m-queued"><small>${tr("送信待ち")}</small><span>${esc(attachSplit(x.text).body || (x.files?.length ? x.files.map((f) => f.name).join("、") : tr("（画像）")))}${x.imgs.length ? tr("（画像{0}枚）", { 0: x.imgs.length }) : ""}</span>
  ${mX(`data-unqueue="${k}"`, tr("取り消して入力欄に戻す"))}</div>`).join("");
const imgsHtml = () => M.imgs.map((x, k) => `<span class="m-thumb"><button type="button" data-chat-image-preview="${k}" aria-haspopup="dialog" aria-label="${tr("添付画像 {0} を拡大", { 0: k + 1 })}"><img src="${esc(x.url)}" alt=""></button></span>`).join("");
// 入力欄の上（送信待ち・添付する画像）だけを描き直す
function fitChatInput(input) {
  input.style.height = "auto";
  input.style.height = Math.min(input.scrollHeight, 140) + "px";
}
function paintBar() {
  // Prefilled drafts do not fire an input event, including after the agent list loads.
  const input = $("#m-chat-in");
  if (input?.value && !input.style.height) fitChatInput(input);
  const q = $("#m-chat-queue"), im = $("#m-chat-imgs"), fl = $("#m-chat-files"), pad = $(".m-chat-pad");
  if (q) q.innerHTML = queueHtml();
  if (im) im.innerHTML = imgsHtml();
  if (fl) fl.innerHTML = filesHtml();
  mRecap.mount();
  if (pad) pad.style.height = `${76 + (metaHtml() ? 18 : 0) + (M.imgs.length ? 66 : 0) + (M.files.length ? 52 : 0) + (M.run?.queue?.length || 0) * 40}px`;
}
const loadingHtml = () => loadingChat("m-chat-loading");
const emptyHtml = () => M.loadingSid && M.loadingSid === M.chat.sid ? loadingHtml() : `<div class="m-chat-empty"><b>${tr("予定やタスクの相談をどうぞ")}</b>${tr("PC の DayShirube と同じデータを見て答えます")}
  <div class="m-hints">${HINTS.map((prompt) => { const h = tr(prompt); return `<button data-hint="${esc(h)}">${esc(h)}</button>`; }).join("")}</div></div>`;

// PC の AI管制塔の判断待ちの件数（確かめるのは PC）。パックが入っていなければ出さない。
const REVIEW = { count: 0, at: 0 };
function loadReviewCount(force = false) {
  if (!force && Date.now() - REVIEW.at < 60000) return;
  REVIEW.at = Date.now();
  api("/api/ai-sessions/count").then((j) => Number.isInteger(j.count) ? j.count : 0, () => 0)
    .then((n) => { if (n !== REVIEW.count) { REVIEW.count = n; paintReviewCount(); } });
}
const reviewInner = () => `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16m3-11h6m-6 5h4"/></svg>${REVIEW.count}`;
// スマホで読んだ・続けて送った会話は、PC の AI管制塔の判断待ちから外す（返ってくるのは件数だけ）。
const reviewReadAt = {};
function markReviewRead(sid) {
  if (!sid || !/^[0-9a-f-]{36}$/.test(sid) || Date.now() - (reviewReadAt[sid] || 0) < 60000) return false;   // 新しい返事が届くまで外すものは増えない
  reviewReadAt[sid] = REVIEW.at = Date.now();   // 返ってくる件数を使うので、件数だけの読み直しはしない
  api("/api/ai-sessions/review", { action: "read", session: sid })
    .then((j) => { if (Number.isInteger(j.count) && j.count !== REVIEW.count) { REVIEW.count = j.count; paintReviewCount(); } }, () => {});
  return true;
}
function paintReviewCount() {
  const el = $("#m-review"); if (!el) return;
  el.hidden = !REVIEW.count;
  el.innerHTML = reviewInner();
  el.setAttribute("aria-label", tr("判断待ち {0}件（PC の AI管制塔で確認）", { 0: REVIEW.count }));
}
// Which AI and which computer this chat runs on. Not cached: the same address can lead to another PC next time.
const pcLabel = () => M.pc?.os || M.pc?.computer || "";
const agentLabel = () => (curAgent() || (M.agents || []).find((a) => a.id === M.chat.agent))?.label || "";
const whereLabel = () => [agentLabel(), pcLabel()].filter(Boolean).join("・");
async function loadPc() {
  try { M.pc = await api("/api/mobile-connection"); } catch { return; }   // unknown: keep showing the AI only
  const pc = $("#m-agent-pc"), where = $("#m-chat-where");
  if (pc) { pc.textContent = pcLabel(); pc.title = M.pc.computer || ""; pc.hidden = !pcLabel(); }
  if (where) { where.textContent = whereLabel(); where.hidden = !whereLabel(); }
  $("#m-agent")?.setAttribute("aria-label", `${tr("話す AI")}: ${whereLabel()}`);
}
function viewChat() {
  if (!M.agents) loadChat();
  mWaitSeenChat(M.chat.sid);
  if (M.chat.sid && !M.run) markReviewRead(M.chat.sid);   // 会話を開いている＝読んでいる
  loadReviewCount();
  const ok = (M.agents || []).filter((a) => a.ok), cur = curAgent();
  const unavailable = !cur && mobileManagedCodex(M.chat.agent)
    ? (M.agents || []).find((a) => a.id === M.chat.agent)?.label || "Codex" : "";
  const sel = ok.length || unavailable ? `<label class="m-agent"><i class="m-agent-mark">${IC.spark}</i><span class="m-agent-name"><b>${esc(cur?.label || unavailable || "AI")}</b><small id="m-agent-pc" title="${esc(M.pc?.computer || "")}" ${pcLabel() ? "" : "hidden"}>${esc(pcLabel())}</small></span>${IC.down}
      <select id="m-agent" aria-label="${esc(`${tr("話す AI")}: ${whereLabel()}`)}" ${M.run ? "disabled" : ""}>${unavailable ? `<option selected disabled>${esc(unavailable)} · ${tr("未ログイン")}</option>` : ""}${ok.map((a) => `<option value="${esc(a.id)}" ${a.id === M.chat.agent ? "selected" : ""}>${esc(a.label)}</option>`).join("")}</select></label>` : "";
  // モデル・深さはアイコンだけ。押すと選ぶ（既定以外を選んでいるときは色を付ける）
  const pick = (id, icon, name, val, opts) => { const curL = (opts.find(([v]) => v === val) || opts[0])[1];
    return `<label class="m-icon m-pick ${val ? "on" : ""}" title="${esc(`${name}: ${curL}`)}">${icon}<select id="${id}" aria-label="${esc(`${name}: ${curL}`)}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${v === val ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></label>`; };
  const models = chatVisibleModels(cur, mobileModelOptions(cur), M.chat.model).map(([id, label]) => [id, tr(label)]);
  const speeds = chatSpeedOptions(cur, curModel());
  const efforts = chatEffortOptions(cur, EFFORT_LABEL).map(([id, label]) => [id, tr(label)]);
  const eff = (models.length > 1 ? pick("m-model", IC_MODEL, tr("モデル"), curModel(), models) : "")
    + (efforts.length ? pick("m-effort", IC_EFFORT, tr("深さ"), curEffort(), efforts) : "")
    + (speeds.length ? pick("m-speed", IC_SPEED, tr("速度"), curSpeed(), speeds.map(([v, label]) => [v, v === "fast"
      ? tr(cur.fast_models ? "高速（追加クレジットを消費）" : cur.id === "bridge-ai" ? "高速（モデル単価は標準の2倍）" : "高速（利用枠の消費が増えます）") : tr(label)])) : "");
  if (M.chat.sid && Date.now() - (META[M.chat.sid]?.t || 0) > 60000) loadMeta(M.chat.sid);
  const xs = M.msgs.length ? items() : null, from = xs ? enterFrom(xs) : -1;
  const opened = progressOpen();   // drawing the whole screen again must not close what is being read
  const keepOpen = (h) => { const key = opened.size && h.match(/^<details class="[^"]*chat-progress" data-detail-key="([^"]*)"/); return key && opened.has(key[1]) ? h.replace("<details ", "<details open ") : h; };
  const log = xs ? xs.map(keepOpen).map((h, k) => from >= 0 && k >= from ? h.replace('class="', `style="--i:${k - from}" class="chat-enter `) : h).join("") : emptyHtml();
  setTimeout(() => { const b = $("#m-chat-log"); if (b) b._items = M.msgs.length ? items() : null; paintBar(); });
  return `<div class="m-chat-head"><button class="m-icon" data-sheet aria-label="${tr("会話の一覧")}">${IC_LIST}</button>${sel}${eff}<span class="m-sp"></span>
      <button class="m-review" id="m-review" data-review-open aria-label="${tr("判断待ち {0}件（PC の AI管制塔で確認）", { 0: REVIEW.count })}" ${REVIEW.count ? "" : "hidden"}>${reviewInner()}</button>
      ${M.chat.sid ? `<button class="m-icon" data-chat-new aria-label="${tr("新しい会話")}">${IC_NEW}</button>` : ""}</div>
    <div class="m-chat-where" id="m-chat-where" aria-hidden="true" ${whereLabel() ? "" : "hidden"}>${esc(whereLabel())}</div>
    <div class="m-chat" id="m-chat-log" data-chat-video-log="${esc(M.chat.sid || "")}" aria-live="polite">${log}</div>
    <div id="m-recap-slot"></div>
    <div class="m-chat-status" id="m-chat-status" ${M.run ? "" : "hidden"}>${statusHtml()}</div>
    <div class="m-chat-pad"></div>
    <div class="m-chat-bar"><div class="m-chat-meta" id="m-chat-meta" ${metaHtml() ? "" : "hidden"}>${metaHtml()}</div><div id="m-chat-queue"></div><div class="m-chat-imgs" id="m-chat-imgs"></div><div class="m-chat-files" id="m-chat-files"></div>
      <div class="m-chat-row"><button class="m-icon" data-file-add aria-label="${tr("ファイル・画像を添付")}">${IC_CLIP}</button><input type="file" id="m-file-in" multiple hidden>
      <textarea class="m-input" id="m-chat-in" rows="1" aria-label="${tr("メッセージ")}" placeholder="${M.run ? tr("返事の途中でも書いて送れます") : tr("メッセージ")}">\n${esc(M.chatText)}</textarea>${chatMarkdownButton("m-icon", IC_EYE)}<button class="m-btn" data-chat-send aria-label="${tr("送る")}">${IC.send}</button></div></div>`;
}

// ================= 読み込み・送る =================
// 一覧（AI・会話・動いている返事）を取り直す。開いている会話の返事が動いていれば、途中から拾い直す
async function loadChat() {
  loadPc();
  if (!M.agents) {   // 開いて最初: 前回の控えをすぐ出す（cache.js。下で最新に差し替える）
    const c = mcache.get("chatlist") || {};
    M.agents = c.agents || []; M.sessions = c.sessions || [];
    if (M.chat.sid && !M.msgs.length) M.msgs = mcache.get("chat:" + M.chat.sid) || [];
  }
  try {
    const j = await api("/api/chat");
    M.agents = j.agents || []; M.sessions = readRest(j); M.running = j.running || [];
    if (!M.reading) mcache.set("chatlist", { agents: M.agents, sessions: M.sessions.slice(0, 30) });
    const ok = M.agents.filter((a) => a.ok);
    if (!mobileManagedCodex(M.chat.agent) && !ok.some((a) => a.id === M.chat.agent)) M.chat.agent = (ok.find((a) => a.id === "bridge-ai") || ok[0] || {}).id || null;
    const run = !M.run && M.chat.sid && M.running.find((x) => x.session === M.chat.sid);
    const session = M.sessions.find((s) => s.id === M.chat.sid);
    if (session?.agent) M.chat.agent = session.agent;
    if (session) { loadChoice(session, M.chat); saveChat(); }
    if (M.chat.sid && (M.histSid !== M.chat.sid || run)) await loadHistory(M.chat.sid, run);
    if (run && !M.run && M.chat.sid === run.session) resume(run);
  } catch (e) { M.msgs.push({ role: "err", text: tr("チャットを読み込めませんでした: {0}", { 0: e.message }) }); }
  if (M.tab === "chat") { render(); scrollEnd(); }
}
const mobileQuotaSource = (reason) => ({ claude_usage_limit: "Claude", codex_usage_limit: "Codex" })[reason];
function mobileQuotaHandoff({ agent, reason }) {
  const label = (M.agents || []).find((a) => a.id === agent)?.label
    || ({ claude: "Claude Code", antigravity: "Antigravity", codex: "Codex" })[agent];
  return tr("{0} の利用上限に達したため、{1} が続けます", { 0: mobileQuotaSource(reason), 1: label });
}
async function loadHistory(sid, run) {
  const query = new URLSearchParams({ session: sid });
  if (run?.replay_since != null) query.set("through", run.through);
  const h = await api("/api/chat?" + query);
  if (M.chat.sid !== sid) return;
  // Keep browser activity and file changes; other tool history stays collapsed out of the log.
  M.msgs = (h.history || []).filter((m) => ["user", "assistant", "compaction", "error"].includes(m.role) || (m.role === "image" && m.paths?.length) || mobileQuotaSource(m.reason) || m.role === "tool").map((m) =>
    m.role === "tool" ? { role: "tool", name: m.name, path: m.path, hide: !isChatBrowserTool(m) }
      : m.role === "image" ? { role: "image", paths: m.paths }
      : m.role === "handoff" ? { role: "meta", text: mobileQuotaHandoff(m) }
      : m.role === "compaction" ? { role: "compaction" }
      : m.role === "error" ? { role: "err", text: chatFailureText(m.event || {}) || tr("失敗しました") }
      : { role: m.role === "user" ? "user" : "ai", text: m.text || "", nimg: m.nimg || 0, ...(m.img_paths?.length ? { imgs: m.img_paths.map(mchatImg) } : {}) });
  M.histSid = sid; mcacheChat(sid, M.msgs);
}
// 動いている返事を途中から拾い直す: 最後の自分の発言より後ろは捨てて、返事の知らせを最初から読み直す（読み直した分は流さずに出す）
function resume(run) {
  if (run.replay_since == null) {
    const k = M.msgs.map((m) => m.role).lastIndexOf("user"); if (k >= 0) M.msgs.length = k + 1;
  }
  M.run = { job: run.job, started: Date.parse(run.started || "") || Date.now(), phase: "think", queue: [], replay: true };
  if (M.tab !== "chat") mScreenAiStatus();
  M.job = run.job; M.next = run.replay_since ?? 0; poll();
}
// 画面から新しい相談を始めても、元の会話へ戻ればその入力を続けられる。
const mobileChatDrafts = new Map();
function mSwapChatDraft(sid) {
  const current = M.chat.sid || null;
  if (current === (sid || null)) return;
  if (M.chatText || M.imgs.length || M.files.length) {
    mobileChatDrafts.set(current, { chatText: M.chatText, imgs: M.imgs, files: M.files });
  }
  Object.assign(M, mobileChatDrafts.get(sid || null) || { chatText: "", imgs: [], files: [] });
  mobileChatDrafts.delete(sid || null);
}

async function openSession(sid) {
  detach();
  mSwapChatDraft(sid);
  const moved = sid !== M.chat.sid;
  if (!sid || moved) { M.chat.model = ""; M.chat.effort = ""; M.chat.speed = ""; }
  M.chat.sid = sid; M.msgs = (sid && mcache.get("chat:" + sid)) || []; M.sheet = false; M.replyEdit = null;   // 控えをすぐ出し、下で取り直す
  const ss = (M.sessions || []).find((x) => x.id === sid);
  if (ss?.agent && (mobileManagedCodex(ss.agent) || (M.agents || []).some((a) => a.ok && a.id === ss.agent))) M.chat.agent = ss.agent;
  if (sid && moved) loadChoice(ss);
  saveChat(); render();
  if (!sid) return;
  if (ss?.running) toast(tr("この会話はほかのアプリで動いています（読むだけ。続きはそちらで）"));
  const run = (M.running || []).find((x) => x.session === sid);
  M.loadingSid = M.msgs.length ? null : sid; if (M.loadingSid && M.tab === "chat") render();   // skeleton until the history arrives
  try { await loadHistory(sid, run); } catch (e) { M.msgs.push({ role: "err", text: tr("履歴を読めませんでした: {0}", { 0: e.message }) }); }
  if (M.loadingSid === sid) M.loadingSid = null;
  if (run && M.chat.sid === sid) resume(run);
  if (M.tab === "chat") { render(); scrollEnd(); }
  markReviewRead(sid);
}
// One utterance in the new screen draft. Discard late callbacks after leaving or sending it.
let mDictation;
function mCancelDictation() { mDictation?.cancel(); }
function mDictate() {
  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Speech || !$("#m-chat-in")) return toast(tr("キーボードの音声入力をお使いください"));
  const stop = document.createElement("button");
  stop.type = "button";
  stop.className = "orb-voice-stop";
  stop.innerHTML = I.mic;
  stop.append(tr("音声入力を止める"));
  const finish = () => {
    stop.remove();
    mDictation = null;
    document.removeEventListener("visibilitychange", cancel);
    window.removeEventListener("pagehide", cancel);
  };
  let rec;
  function cancel() {
    finish();
    rec.onend = rec.onresult = rec.onerror = null;
    rec.abort();
  }
  try {
    rec = new Speech();
    rec.lang = uiLocale();
    rec.onresult = event => {
      const text = event.results[0]?.[0]?.transcript;
      const box = $("#m-chat-in");
      if (!text || M.tab !== "chat" || M.chat.sid || !box) return;
      box.value += text;
      box.dispatchEvent(new Event("input", { bubbles: true }));
      box.setSelectionRange(box.value.length, box.value.length);
    };
    rec.onerror = e => toast(tr("音声入力のエラー: {error}", { error: e.error }), { err: true });
    rec.onend = finish;
    stop.onclick = () => rec.stop();
    $(".m-chat-bar").prepend(stop);
    mDictation = { stop, cancel };
    document.addEventListener("visibilitychange", cancel);
    window.addEventListener("pagehide", cancel);
    rec.start();
  } catch (e) {
    finish();
    toast(tr("音声入力を始められませんでした: {error}", { error: e.message }), { err: true });
  }
}

// Leave the server job running and return queued messages to this draft.
function detach() {
  mCancelDictation();
  const r = M.run; if (!r) return;
  if (r.queue.length) { M.chatText = [M.chatText, ...r.queue.map((x) => attachSplit(x.text).body)].filter((part) => part.trim()).join("\n\n"); M.files = [...M.files, ...r.queue.flatMap((x) => x.files || [])]; M.imgs = [...M.imgs, ...r.queue.flatMap((x) => x.imgs)].slice(0, IMG_MAX); }
  M.run = null; M.job = null; M.msgs.forEach((m) => { m.live = false; m.shown = null; });
}
// 返事の途中なら送信待ちに入れる（返事が終わったら、まとめて1通で送る）
async function sendChat(override) {
  mCancelDictation();
  let box = $("#m-chat-in"), raw = override ?? box?.value ?? "";
  if (override == null && raw && (secretScan(raw).length || secretMaybe(raw).length)) {   // ask first (core/secret-scan.js)
    const sid = M.chat.sid;
    raw = await secretBeforeSend(raw, { mobile: true });
    box = $("#m-chat-in");   // the screen may have been redrawn while the question was open
    if (raw == null || M.chat.sid !== sid) return;
  }
  const imgs = override == null ? M.imgs : [];
  const typed = raw.trim() ? raw : "";
  if (override == null && filesBusy()) { toast(tr("ファイルを送り終えるまで待ってください")); return; }
  const files = override == null ? M.files.filter((x) => x.path) : [];
  const text = chatRedactKeys(files.length ? (typed || tr("添付したファイルを見てください")) + attachNote(files) : typed);
  if ((!text && !imgs.length) || !M.chat.agent) return;
  if (mobileManagedCodex(M.chat.agent) && !curAgent()) {
    toast(tr("接続設定からこの Codex アカウントにログインしてください"), { err: true });
    return;
  }
  if (override == null) { if (box) { box.value = ""; box.style.height = ""; } M.chatText = ""; M.imgs = []; M.files = []; }
  if (M.run) { M.run.queue.push({ text, imgs, files }); paintBar(); return; }
  send(text, imgs);
}
async function send(text, imgs) {
  M.msgs.push({ role: "user", text, imgs: imgs.map((x) => x.url) });
  M.msgs.push({ role: "ai", text: "", live: true, shown: typeOn() ? 0 : null });
  M.run = { job: null, started: Date.now(), phase: "start", queue: [] }; M.job = "pending";
  if (M.tab === "chat") { render(); scrollEnd(); }
  else mScreenAiStatus();
  try {
    const j = await claudePaygSend(() => api("/api/chat", { message: text || tr("この画像を見てください"), request_id: M.chat.agent === "bridge-ai" ? aiRequestId() : undefined,
      session: M.chat.sid, agent: M.chat.agent, mode: "safe", effort: curEffort() || undefined, service_tier: curSpeed() || undefined, model: curModel() || undefined,
      title: M.chat.sid ? undefined : chatRedactKeys(M.pendingTitle) || undefined, images: imgs.length ? imgs.map((x) => ({ media_type: x.media_type, data: x.data })) : undefined }), { mobile: true });
    M.pendingTitle = null; M.run.job = M.job = j.job; M.next = 0; poll();
    markReviewRead(M.chat.sid);
  } catch (e) {
    const q = M.run.queue; M.run = null; M.job = null; M.msgs.pop(); M.msgs.push({ role: "err", text: tr("送れませんでした: {error}", { error: e.message }) });
    if (q.length) { M.chatText = q.map((x) => attachSplit(x.text).body).filter(Boolean).join("\n\n"); M.files = q.flatMap((x) => x.files || []); M.imgs = q.flatMap((x) => x.imgs).slice(0, IMG_MAX); }
    render();
  }
}
const liveMsg = () => { let m = M.msgs[M.msgs.length - 1]; if (!m || m.role !== "ai" || !m.live) { m = { role: "ai", text: "", live: true, shown: typeOn() && !M.run?.replay ? 0 : null }; M.msgs.push(m); } return m; };
async function poll() {
  const r = M.run; if (!r?.job) return;
  let changed = false, done = false, reply = false, approvalChanged = false;
  try {
    const j = await api(`/api/chat?job=${encodeURIComponent(r.job)}&since=${M.next}`);
    if (M.run !== r) return;   // 別の会話に移った
    for (const e of j.events || []) {
      changed = true;
      if (e.k === "phase") { r.phase = e.s; r.pname = e.name || ""; }
      else if (e.k === "init") { if (e.session && !M.chat.sid) { M.chat.sid = e.session; saveChoice(); } if (r.phase === "start") r.phase = "think"; }
      else if (e.k === "handoff" && mobileQuotaSource(e.reason)) {
        const last = M.msgs.at(-1);
        if (last?.live && !last.text) M.msgs.pop();
        else if (last?.live) last.live = false;
        M.msgs.push({ role: "meta", text: mobileQuotaHandoff(e) });
        if (r.replay && e.message != null) M.msgs.push({ role: "user", text: e.message });
        if (M.chat.agent !== e.agent) Object.assign(M.chat, { agent: e.agent, model: "", effort: "", speed: "" });
        saveChoice();
      }
      else if (e.k === "delta") { r.phase = "write"; const m = liveMsg(); if (m.bid && m.bid !== e.id) { m.live = false; const n = liveMsg(); n.bid = e.id; n.text += e.text; } else { m.bid = e.id; m.text += e.text; } }
      else if (e.k === "text") { r.phase = "write"; const m = M.msgs.slice().reverse().find((x) => x.bid === e.id); if (m) m.text = e.text; else { const n = liveMsg(); n.bid = e.id; n.text = e.text; } }
      else if (e.k === "skill_pick" || e.k === "compaction") {
        const last = M.msgs.at(-1);
        if (last?.live && !last.text) M.msgs.pop();
        else if (last?.live) last.live = false;
        M.msgs.push({ role: e.k, name: e.name, text: e.text });
      }
      else if (e.k === "tool") {
        if (e.sub) continue;   // サブエージェントの中のツール
        r.phase = "tool"; r.pname = e.name;
        const m = M.msgs[M.msgs.length - 1]; if (m?.live && !m.text) M.msgs.pop(); else if (m) m.live = false;
        M.msgs.push({ role: "tool", name: e.name, text: String(e.text || "").slice(0, 120), ...(e.say ? { say: e.say } : {}), ...(e.cmd ? { cmd: e.cmd } : {}), ...(e.path ? { path: e.path } : {}) });
      }
      else if (e.k === "image" && e.paths?.length) {
        const m = M.msgs[M.msgs.length - 1]; if (m?.live && !m.text) M.msgs.pop(); else if (m) m.live = false;
        M.msgs.push({ role: "image", paths: e.paths });
      }
      else if (e.k === "toolerr") M.msgs.push({ role: "err", text: chatFailureText(e) });
      else if (e.k === "approve" || e.k === "approved") { mchatApproveEvent(e); approvalChanged = true; }
      else if (e.k === "done") {
        reply = e.ok === true && !e.stopped;
        const m = M.msgs[M.msgs.length - 1]; if (m?.live && !m.text) M.msgs.pop();
        M.msgs.forEach((x) => (x.live = false));
        if (e.stopped) M.msgs.push({ role: "meta", text: tr("返事を中断しました") });
        else if (e.ok === false) M.msgs.push({ role: "err", text: chatFailureText(e) || tr("失敗しました") });
        if (e.ms) M.msgs.push({ role: "meta", text: tr("{0}秒", { 0: Math.round(e.ms / 1000) }) });
      }
    }
    M.next = j.next; r.replay = false;
    if (j.session && !M.chat.sid) { M.chat.sid = j.session; saveChoice(); }
    done = !!j.done;
  } catch (e) { if (M.run !== r) return; M.msgs.forEach((x) => (x.live = false)); M.msgs.push({ role: "err", text: e.message }); done = true; }
  if (done) finish(r);
  if (M.tab !== "chat" && (approvalChanged || done)) mScreenAiStatus(done && reply);
  if (changed) typeKick();
  if (M.tab === "chat") { const end = nearEnd(); paintLog(); paintStatus(); if (end) scrollEnd(); }
  if (!done) setTimeout(poll, 500);
}
function finish(r) {
  M.run = null; M.job = null; reload(true);   // reload が描き直す（タスクなどの変更を反映）
  if (M.chat.sid) delete reviewReadAt[M.chat.sid];   // 新しい返事。次に見たときに外す
  if (M.tab === "chat" && M.chat.sid) markReviewRead(M.chat.sid); else loadReviewCount(true);   // 見ている間に届いた返事は読んだことにする
  if (M.chat.sid) loadMeta(M.chat.sid);   // 送ったのでキャッシュが延び、会話も長くなった
  if (M.tab !== "chat") {
    M.unread = true;
    toast(tr("チャットの返事が届きました"), { label: tr("開く"), run: () => { mSwitchTab("chat"); scrollEnd(); } });
    orbChat.hint(mScreenAi, $("#m-toast"));
  }
  if (r.queue.length) {   // 送信待ちを、まとめて1通で送る
    const text = r.queue.map((x) => x.text).filter(Boolean).join("\n\n"), imgs = r.queue.flatMap((x) => x.imgs).slice(0, IMG_MAX);
    setTimeout(() => send(text, imgs), 0);
  }
}

// Reveal text in reading order and catch up as the buffer grows (chat-stream.js).
let typeT = 0;
function typeKick() { if (!typeT) typeT = setTimeout(typeTick, 30); }
function typeTick() {
  typeT = 0; let more = false, painted = false;
  for (const m of M.msgs) {
    if (m.role !== "ai" || m.shown == null) continue;
    const n = (m.text || "").length;
    if (m.shown >= n) { if (!m.live) { m.shown = null; painted = true; } continue; }
    m.shown = chatReveal.next(m.text, m.shown); painted = more = true;
  }
  if (M.tab !== "chat") { M.msgs.forEach((m) => { if (m.shown != null) m.shown = (m.text || "").length; }); }   // ほかのタブにいる間は待たずに出し切る
  else if (painted) { const end = nearEnd(); paintLog(); if (end) scrollEnd(); }
  if (more || M.msgs.some((m) => m.shown != null)) typeKick();
}
whenLoaded(() => setInterval(() => { if (M.run && M.tab === "chat") paintStatus(); }, 1000));   // keep the elapsed time moving

// ================= 画像（PC の画面の chat.js と同じ決まり: 1回に5枚・1枚5MB・長い辺 1568px まで縮める） =================
// iPhone の写真（HEIC）など送れない形式は、いったん描いて JPEG にする
const IMG_MAX = 5;
async function prepImage(file) {
  const keep = /^image\/(png|jpeg|gif|webp)$/.test(file.type);
  let url = await new Promise((ok, ng) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = ng; r.readAsDataURL(file); });
  if (file.type !== "image/gif") {
    const img = await chatReadImage(url).catch(() => { throw new Error(tr("この画像は読めませんでした")); });
    const k = Math.min(1, CHAT_IMAGE_MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
    if (!keep || k < 1 || chatImageBytes(url) > CHAT_IMAGE_MAX_BYTES) {
      const c = document.createElement("canvas"); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      url = c.toDataURL(file.type === "image/png" ? "image/png" : "image/jpeg", 0.9);
      if (chatImageBytes(url) > CHAT_IMAGE_MAX_BYTES) url = c.toDataURL("image/jpeg", 0.85);
    }
  }
  if (chatImageBytes(url) > CHAT_IMAGE_MAX_BYTES) throw new Error(tr("画像が大きすぎます（5MB まで）"));
  return chatImageAttachment(url);
}
async function addImages(files) {
  for (const f of files) {
    if (M.imgs.length >= IMG_MAX) { toast(tr("画像は1回に {0} 枚までです", { 0: IMG_MAX }), { err: true }); break; }
    try { M.imgs.push(await prepImage(f)); } catch (e) { toast(e.message, { err: true }); }
  }
  const end = nearEnd(); paintBar(); if (end) scrollEnd();
}
function zoom(url, alt = "", attachmentActions) {
  const d = document.createElement("div"); d.className = "m-zoom"; d.setAttribute("role", "dialog"); d.setAttribute("aria-label", tr("画像"));
  const closeHtml = `<button type="button" data-preview-close aria-label="${tr("閉じる")}">${IC.x}</button>`;
  const image = `<img src="${esc(url)}" alt="${esc(alt)}" referrerpolicy="no-referrer">`;
  if (attachmentActions) {
    d.classList.add("m-zoom-attachment");
    d.innerHTML = `<div class="m-zoom-toolbar">${chatImagePreviewButtons()}${closeHtml}</div>${image}`;
  } else {
    d.innerHTML = image + closeHtml;
  }
  document.body.appendChild(d);
  const closeButton = d.querySelector("[data-preview-close]");
  const close = attachmentActions ? chatBindImagePreview(d, closeButton, attachmentActions) : () => d.remove();
  d.querySelector("img").onerror = () => { if (d.isConnected) { close(); toast(tr("画像を読み込めませんでした"), { err: true }); } };
  d.onclick = (e) => { if (!attachmentActions || e.target === d || closeButton.contains(e.target)) close(); };
}

// ================= 操作 =================
document.addEventListener("click", (e) => {
  if (!e.target.closest) return;
  const h = e.target.closest("[data-hint]"); if (h) { sendChat(h.dataset.hint); return; }
  const act = e.target.closest("[data-reply-act]");
  if (act) {
    const m = lastReply(); if (!m) return;
    if (act.dataset.replyAct === "note") { saveReplyNote(m); return; }
    if (act.dataset.replyAct === "recap") { mRecap.open(); return; }
    M.replyEdit = act.dataset.replyAct === "edit" ? M.msgs.length : null; paintLog(); return;
  }
  const re = e.target.closest("[data-reply-edit]");
  if (re) {   // Drafts only; the person sends it.
    const box = $("#m-chat-in"); M.replyEdit = null; paintLog();
    M.chatText = [(M.chatText || "").trim(), re.dataset.replyEdit].filter(Boolean).join("\n");
    if (box) { box.value = M.chatText; box.dispatchEvent(new Event("input", { bubbles: true })); box.focus(); }
    return;
  }
  if (e.target.closest("[data-chat-send]")) { sendChat(); $("#m-chat-in")?.blur(); return; }   // 送ったらキーボードを閉じて、返事を広く見せる
  if (e.target.closest("[data-chat-stop]")) {
    const r = M.run; if (!r?.job) { toast(tr("返事を始めるところです。少し待ってからもう一度押してください")); return; }
    api("/api/chat", { action: "stop", job: r.job }).catch((err) => toast(tr("止められませんでした: {0}", { 0: err.message }), { err: true })); return;
  }
  const uq = e.target.closest("[data-unqueue]"); if (uq && M.run) {
    const [x] = M.run.queue.splice(+uq.dataset.unqueue, 1); if (!x) return;
    const box = $("#m-chat-in"); M.chatText = [M.chatText, attachSplit(x.text).body].filter((part) => part.trim()).join("\n\n"); if (box) box.value = M.chatText;
    M.files = [...M.files, ...(x.files || [])];
    M.imgs = [...M.imgs, ...x.imgs].slice(0, IMG_MAX); paintBar(); return;
  }
  const preview = e.target.closest(".m-thumb [data-chat-image-preview]");
  if (preview) {
    const original = M.imgs[+preview.dataset.chatImagePreview];
    if (!original) return;
    const focusAt = (i) => $(`#m-chat-imgs [data-chat-image-preview="${i}"]`) || $("#m-chat-in");
    const getFocus = () => focusAt(M.imgs.indexOf(original));
    const change = (edited) => {
      const i = M.imgs.indexOf(original);
      if (i < 0) return false;
      if (edited) M.imgs[i] = edited;
      else M.imgs.splice(i, 1);
      paintBar();
      return focusAt(Math.min(i, M.imgs.length - 1));
    };
    zoom(original.url, "", { attachment: original, getFocus, change });
    return;
  }
  const z = e.target.closest("[data-zoom]"); if (z) { zoom(z.dataset.zoom || z.querySelector("img")?.src); return; }
  if (e.target.closest("[data-chat-new]")) { openSession(null); return; }
  if (e.target.closest("[data-sheet], [data-review-open]")) { M.sheet = true; M.sheetQ = ""; paintSheet(); loadSessions(); return; }
  const so = e.target.closest("[data-open-session]"); if (so) { closeSheet(); if (so.dataset.openSession !== (M.chat.sid || "")) openSession(so.dataset.openSession || null); return; }
});
document.addEventListener("input", (e) => {
  if (e.target.id === "m-sheet-q") { M.sheetQ = e.target.value; paintSheetList(); return; }
  if (e.target.id === "m-chat-in") { M.chatText = e.target.value; fitChatInput(e.target); }
});
document.addEventListener("change", (e) => {
  if (e.target.id === "m-speed") { M.chat.speed = e.target.value; saveChoice(); render(); return; }
  if (e.target.id === "m-effort") { M.chat.effort = e.target.value; saveChoice(); render(); return; }
  if (e.target.id === "m-model") { M.chat.model = e.target.value; saveChoice(); render(); return; }
  if (e.target.id === "m-agent") { detach(); Object.assign(M.chat, { agent: e.target.value, model: "", effort: "", speed: "", sid: null }); M.msgs = []; M.imgs = []; M.files = []; saveChat(); render(); }
});

// ================= スクロールで出し入れ =================
// 上へ戻す → 上の段（会話の一覧・AI）を出して書く欄をしまう。下へ送る → 書く欄を出して上の段をしまう。
// 一番上の近くでは上の段は元の位置にあるのでそのまま、一番下・書いている間は書く欄を出したまま
let chatY = scrollY;
whenLoaded(() => addEventListener("scroll", () => {
  const y = Math.max(0, scrollY), d = y - chatY, b = document.body;
  if (M.tab !== "chat") { chatY = y; return; }
  if (Math.abs(d) < 8) return;
  chatY = y;
  const up = d < 0 && !nearEnd() && document.activeElement?.id !== "m-chat-in";
  b.classList.toggle("m-chat-up", up);
  b.classList.toggle("m-chat-down", !up && y > 60);
}, { passive: true }));
document.addEventListener("focusin", (e) => { if (e.target.id === "m-chat-in") document.body.classList.remove("m-chat-up"); });

// ================= 会話の一覧（下から出るシート） =================
// PC の画面と同じ一覧（/api/chat の sessions）。新しい順・題で絞り込み。返事を書いている会話には回るマーク
let readingT = 0;
// The first read of a long history takes a while: the newest conversations come first, so ask again for the rest
function readRest(j) {
  const rows = j.sessions || [], known = new Set(rows.map((x) => x.id));
  M.reading = !!j.reading;
  readAgain();
  return M.reading ? [...rows, ...(M.sessions || []).filter((x) => !known.has(x.id))] : rows;
}
function readAgain() { clearTimeout(readingT); if (M.reading) readingT = setTimeout(() => M.renaming ? readAgain() : loadSessions(true), 3000); }
async function loadSessions(quiet = false) {
  try { const j = await api("/api/chat"); M.sessions = readRest(j); M.running = j.running || []; if (!M.agents?.length) M.agents = j.agents || []; }
  catch (e) { if (quiet) readAgain(); else toast(tr("一覧を読めませんでした: {0}", { 0: e.message }), { err: true }); }
  if (!M.renaming) paintSheetList();   // keep a title that is being typed
}
const ago = (s) => {
  const t = Date.parse(s || ""); if (!t) return "";
  const m = Math.round((Date.now() - t) / 60000), d = new Date(t), now = new Date();
  if (m < 1) return tr("今"); if (m < 60) return tr("{0}分前", { 0: m });
  const hhmm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (iso(d) === iso(now)) return hhmm;
  if (iso(d) === iso(new Date(now - 864e5))) return tr("昨日 {0}", { 0: hhmm });
  return `${d.getMonth() + 1}/${d.getDate()}`;
};
function sheetListHtml() {
  if (!M.sessions) return loadingShape("list");
  const q = (M.sheetQ || "").trim().toLowerCase(), runs = new Set((M.running || []).map((x) => x.session));
  const label = Object.fromEntries((M.agents || []).map((a) => [a.id, a.label]));
  const xs = M.sessions.filter((x) => !q || String(x.title || "").toLowerCase().includes(q)).slice(0, 30);
  if (!xs.length) return M.reading ? loadingShape("list") : `<div class="m-empty">${q ? tr("見つかりません") : tr("まだ会話がありません")}</div>`;
  return xs.map((x) => { const busy = runs.has(x.id) || (M.run && x.id === M.chat.sid), folder = String(x.cwd || "").split("/").filter(Boolean).pop() || "";
    if (M.renaming === x.id) return `<form class="m-sess m-rename" data-rename="${esc(x.id)}"><input class="m-input" name="t" maxlength="60" value="${esc(x.title || "")}" aria-label="${tr("会話の題")}" enterkeyhint="done">
      <button class="m-icon" type="button" data-suggest-title aria-label="${tr("名前を提案")}">${IC.spark}</button><button class="m-icon m-icon-ok" type="submit" aria-label="${tr("保存")}">${IC.check}</button>${mClose("data-rename-cancel", "やめる")}</form>`;
    return `<div class="m-sess${x.id === M.chat.sid ? " on" : ""}"><button class="m-sess-open" data-open-session="${esc(x.id)}" data-hold="${esc(x.id)}">
      <span class="m-sess-t">${busy ? `<i class="m-spin" aria-label="${tr("返事を書いています")}"></i>` : ""}${esc(x.title || tr("（無題）"))}</span>
      <span class="m-sess-m"><span>${esc(ago(x.updated))}</span>${x.agent && label[x.agent] ? `<span>${esc(label[x.agent])}</span>` : ""}${folder ? `<span>${esc(folder)}</span>` : ""}</span></button></div>`; }).join("")
    + (M.reading ? `<p class="m-sheet-note" role="status">${tr("読み込み中…")}</p>` : "")
    + `<p class="m-sheet-note">${tr("長押しで題を変えられます")}</p>`;
}
function paintSheetList() { const b = $("#m-sheet-list"); if (b) b.innerHTML = sheetListHtml(); }
function paintSheet() {   // 下から出るシートは mobile.js の openSheet・closeSheet
  if (!M.sheet) return;
  openSheet(`<div class="m-sheet-head"><b>${tr("会話")}</b>${mClose()}</div>
      <button class="m-sess-open new" data-open-session="">${IC_NEW}<span>${tr("新しい会話")}</span></button>
      <input class="m-input" id="m-sheet-q" type="search" placeholder="${tr("題で探す")}" aria-label="${tr("題で探す")}" value="${esc(M.sheetQ || "")}">
      <div class="m-sheet-list" id="m-sheet-list">${sheetListHtml()}</div>`, tr("会話の一覧"));
}
// 開き直したら、動いている返事を拾い直す（スマホは裏に回ると止まることがあるため）
whenLoaded(() => document.addEventListener("visibilitychange", () => {
  if (document.hidden) { if (M.chat.sid && !M.run) mcacheChat(M.chat.sid, M.msgs); return; }   // 返事を読んだ後の会話も控えに
  if (M.tab === "chat" && !M.run && M.agents) loadChat();
}));
// 題を変える（一覧の行を長押し。PC の画面と同じ /api/chat の rename）
function startRename(id) { M.renaming = id; paintSheetList(); const i = $(".m-rename input"); i?.focus(); i?.select(); navigator.vibrate?.(10); }
let holdT = 0, holdXY = null, held = false;
document.addEventListener("pointerdown", (e) => {
  const h = e.target.closest?.("[data-hold]"); if (!h) return;
  held = false; holdXY = [e.clientX, e.clientY];
  holdT = setTimeout(() => { held = true; startRename(h.dataset.hold); }, 500);
});
document.addEventListener("pointermove", (e) => { if (holdT && holdXY && Math.hypot(e.clientX - holdXY[0], e.clientY - holdXY[1]) > 10) { clearTimeout(holdT); holdT = 0; } });
["pointerup", "pointercancel"].forEach((k) => document.addEventListener(k, () => { clearTimeout(holdT); holdT = 0; }));
document.addEventListener("contextmenu", (e) => { if (e.target.closest?.("[data-hold]")) e.preventDefault(); });
// 長押しのあとに来るクリックで、会話を開かないように
document.addEventListener("click", (e) => { if (held && e.target.closest?.("[data-hold]")) { held = false; e.stopImmediatePropagation(); e.preventDefault(); } }, true);
document.addEventListener("click", (e) => {
  const button = e.target.closest?.("[data-suggest-title]");
  if (button) chatSuggestTitle(button.form.dataset.rename, button.form.elements.t, button);
  if (e.target.closest?.("[data-rename-cancel]")) { M.renaming = null; paintSheetList(); }
});
document.addEventListener("submit", async (e) => {
  const f = e.target.closest?.("[data-rename]"); if (!f) return;
  e.preventDefault();
  const title = f.t.value.trim(); if (!title) { toast(tr("題を入れてください"), { err: true }); return; }
  f.querySelectorAll("button, input").forEach((x) => (x.disabled = true));
  try { M.sessions = (await api("/api/chat", { action: "rename", session: f.dataset.rename, title })).sessions || M.sessions; M.renaming = null; toast(tr("題を変えました")); }
  catch (err) { toast(tr("題を変えられませんでした: {0}", { 0: err.message }), { err: true }); }
  paintSheetList();
});

// ================= ほかのタブから会話を始める =================
// 新しい会話の入力欄に書きかけを入れてチャットへ（タスクの「チャットで相談」）
function chatDraft(text, { open = true } = {}) {
  if (M.job === "pending" || (!M.chat.sid && (M.chatText.trim() || M.imgs.length || M.files.length || M.run)) || mobileChatDrafts.has(null)) {
    toast(tr("新しい会話の入力や送信を終えてから、もう一度お試しください"), { label: tr("チャットを開く"), run: () => {
      mSwitchTab("chat");
      if (mobileChatDrafts.has(null) && M.job !== "pending") openSession(null);
    } });
    return false;
  }
  detach();
  mSwapChatDraft(null);
  M.chatText = text;
  Object.assign(M, { msgs: [], pendingTitle: null });
  Object.assign(M.chat, { sid: null, model: "", effort: "", speed: "" });
  saveChat();
  if (open) {
    mSwitchTab("chat");
    const input = $("#m-chat-in");
    if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
  }
  return true;
}
// 新しい会話で、すぐ頼む（朝の確認・棚卸・メモの整理）
async function chatStartNew(text, title) {
  detach(); Object.assign(M, { tab: "chat", msgs: [] }); Object.assign(M.chat, { sid: null, model: "", effort: "", speed: "" }); saveChat(); localStorage.setItem("m-tab", "chat");
  if (!M.agents?.length) await loadChat();
  if (!M.chat.agent) { render(); toast(tr("使える AI がありません"), { err: true }); return; }
  M.pendingTitle = title; send(text, []);
}
