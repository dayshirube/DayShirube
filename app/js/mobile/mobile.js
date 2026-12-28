/* Bridge — スマホの画面（m.html。docs/screens.md の「スマホの画面」）。
 * PC の画面（index.html）の部品は読み込まず、ここだけで完結させる。使う API は PC の画面と同じ:
 *   /api/data（画面のデータ）・/api/status・/api/task（タスク。task.js）・/api/memo・/api/memos（メモ。memo.js）・/api/chat（チャット。chat.js）
 * 既定のタブ: 今日・タスク・メモ・資料・チャット。「その他」から並びを変え、パックを開く（nav.js・pack.js）。
 * ここは土台（API・知らせ・下から出るシート・描画）と今日タブ
 * 資料は資料タブ・チャット・タスクのリンクから読むだけ（doc.js。/api/docs・/api/docs/search・/api/md・/api/raw・/api/pdf）
 * 開いたら控え（cache.js）をすぐ出し、裏で最新を取り直す
 * 読み込む順は m.html。cache.js の控えを先に読み、mobile.js で描く。 */
"use strict";

let D = window.TASK_DATA || mcache.get("data");   // 前回の控え（裏で /api/data を取り直す）
let loadingD = !D;
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const hm = (s) => { const [h, m] = String(s).split(":").map(Number); return h * 60 + (m || 0); };
// Same shapes as the PC screens (js/core/icons.js). `down` is the fold chevron here; `send` stays the phone's up arrow.
const IC = {
  refresh: I.refresh, check: I.check, undo: I.undo, corner: I.corner, image: I.image, x: I.x, plus: I.plus, spark: I.spark,
  edit: I.edit, chat: I.chat, clock: I.clock, cal: I.cal, note: I.note, play: I.play, home: I.home, building: I.building, moon: I.moon,
  down: I.chevronDown,
  send: '<svg viewBox="0 0 24 24"><path d="M12 19V5M5 12l7-7 7 7"/></svg>',
  tool: '<svg viewBox="0 0 24 24"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/></svg>',
};
// Close (x) button for sheets and panels. Use this for every x that closes something on the phone.
const mClose = (attrs = "data-sheet-close", label = "閉じる") => `<button type="button" class="m-icon" ${attrs} aria-label="${esc(tr(label))}">${IC.x}</button>`;
// Small x that removes one item (an attachment, a queued message).
const mX = (attrs, label) => `<button type="button" class="m-x" ${attrs} aria-label="${esc(label)}">${IC.x}</button>`;
const mins = uiMinutes;
const STATUS = { todo: "未着手", doing: "進行中", waiting: "待ち" };   // 終わっていない状態（task.js の ST_ALL は完了も含む）
// Return to Today once after registration, even if this browser last opened Chat.
if (location.hash === "#paired") {
  localStorage.setItem("m-tab", "today");
  history.replaceState(null, "", location.pathname + location.search);
}
const M = {
  tab: location.hash === "#m-settings-push" ? "settings" : localStorage.getItem("m-tab") || "today",
  filter: "open", memos: mcache.get("memos"), memosAt: 0, memoText: localStorage.getItem("m-memo-draft") || "", memoTitle: localStorage.getItem("m-memo-title-draft") || "", memoList: false, memoCtx: null, saving: false,
  taskSheet: null, memoSheet: null, sheet: false, todayMore: false,
  chat: (() => { try { return JSON.parse(localStorage.getItem("m-chat")) || {}; } catch { return {}; } })(),
  agents: null, msgs: [], job: null, run: null, next: 0, chatText: "", imgs: [], files: [], unread: false,
};
M.chat = { sid: M.chat.sid || null, agent: M.chat.agent || null, effort: M.chat.effort || "", speed: M.chat.speed || "", model: M.chat.model || "" };

// Tasks, memos and documents: a press that waits for the answer shows "Loading…" or "Saving…" unless the screen draws it
// (loadingWait in loading.js). The chat has marks of its own.
const M_WAIT = /^\/?api\/(task|status|memos?|docs|md|daily|review-quick|overdue)(\/|\?|$)/;
function api(path, body) {
  const job = apiAnswer(path, body);
  return M_WAIT.test(path) ? loadingWait(job, { inPack: true, saving: !!body }) : job;
}
async function apiAnswer(path, body) {
  path = path.replace(/^\//, "");   // m.html からの相対にする（外からの入口は /<接続口>/m.html の下にあるので、/api/… だと Relay 自体に行ってしまう）
  const r = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json", "X-Focus": "1" }, body: JSON.stringify(body) } : { cache: "no-store", headers: { "X-Focus": "1" } });
  if (r.status === 401 && location.port !== "8765") { mcache.drop(); location.href = "pair"; throw new Error(tr("端末が登録されていません")); }   // 外からの入口（tools/remote.py）で鍵が無効になったとき
  const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok || j.error) throw Object.assign(new Error(j.error ? tr(String(j.error)) : `HTTP ${r.status}`), { code: j.code, raw: j.error });   // raw: the server's own words (Japanese), for code that looks for a phrase
  return j;
}

// Resend-safe writes (tools/request_ids.py): the same body keeps its request ID until it succeeds,
// so retrying after a lost response returns the saved result instead of writing twice.
const pendingRequestIds = new Map();
async function apiOnce(path, body, requestId) {
  const key = path + "\n" + JSON.stringify(body);
  if (!pendingRequestIds.has(key)) {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    pendingRequestIds.set(key, requestId || Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(""));
  }
  const j = await api(path, { ...body, request_id: pendingRequestIds.get(key) });
  pendingRequestIds.delete(key);
  return j;
}

let toastTimer;
function hideToast() {
  clearTimeout(toastTimer);
  const t = $("#m-toast");
  if (t.querySelector("button:focus-visible")) $(".m-task-sheet [data-task-st].on")?.focus({ preventScroll: true });
  t.className = "m-toast";
  t.replaceChildren();
}
function toast(text, { err = false, label, run } = {}) {
  clearTimeout(toastTimer);
  const t = $("#m-toast");
  t.className = "m-toast show" + (err ? " err" : "");
  t.innerHTML = `<span>${esc(text)}</span>${label ? `<button>${esc(label)}</button>` : ""}`;
  if (label) {
    const button = t.querySelector("button");
    button.onclick = () => { hideToast(); run(); };
    if (document.activeElement?.matches(".m-task-sheet [data-task-st]:focus-visible")) button.focus({ preventScroll: true });
  }
  if (err && t.closest(".m-task-sheet")) return;
  toastTimer = setTimeout(hideToast, label ? 8000 : 6000);
}

// ================= 下から出るシート（会話の一覧・タスクの詳細・メモ。1つずつ） =================
function openSheet(inner, label, cls = "") {
  let el = $(".m-sheet-bg");
  if (!el || el.classList.contains("out")) { el?.remove(); el = document.createElement("div"); el.className = "m-sheet-bg"; document.body.appendChild(el); }
  let sh = el.querySelector(".m-sheet");
  // Keep a single live region, including its undo action, across task sheet redraws.
  const notice = $("#m-toast");
  if (sh && cls !== "m-task-sheet") releaseTaskNotice(sh);
  if (!sh) { sh = document.createElement("div"); sh.setAttribute("role", "dialog"); sh.setAttribute("aria-modal", "true"); el.appendChild(sh); }
  sh.className = `m-sheet ${cls}`; sh.setAttribute("aria-label", label); sh.innerHTML = inner;
  if (sh.classList.contains("m-task-sheet")) sh.appendChild(notice);
  return el;
}
function releaseTaskNotice(sheet) {
  const notice = sheet.querySelector("#m-toast");
  if (!notice) return;
  if (notice.classList.contains("err")) hideToast();
  document.body.appendChild(notice);
}
function closeSheet() {
  Object.assign(M, { sheet: false, renaming: null, taskSheet: null, memoSheet: null, memoList: false }); MD.stack = [];
  const el = $(".m-sheet-bg"); if (!el) return;
  releaseTaskNotice(el);
  el.classList.add("out"); setTimeout(() => el.remove(), 200);
}
document.addEventListener("click", (e) => { if (e.target.closest?.("[data-sheet-close]") || e.target.classList?.contains("m-sheet-bg")) closeSheet(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && $(".m-sheet-bg")) closeSheet(); });

// ================= データ =================
function tasks() {
  return (D?.projects || []).flatMap((p, i) => (p.tasks || []).map((t) => ({ ...t, proj: p, pc: `var(--c${p.color || (i % 8) + 1})` })));
}
async function reload(quiet = false) {
  try { D = (await api("/api/data")).data || D; mcache.set("data", D); M.freshD = true; if (!quiet) toast(tr("読み直しました")); }
  catch (e) { if (!quiet) toast(tr("読み直せませんでした: {0}", { 0: e.message }), { err: true }); }
  loadingD = false;
  M.planAI = null;
  render();
}

// ================= 今日 =================
// 一番上の青いカードに日付・在宅/出社・会議の数・作業できる時間・今の枠（残り時間）・次の枠・今の枠に合わせたボタン・今日のゴール。
// その下に今日のフォーカス（期限切れ・今日が期限・時間割に入れた・進行中）と待ち、時間割（つないだタスクの枠は押すと詳細）
const blockKind = (t) => /🗓|会議|定例|MTG/i.test(t) ? "meeting" : /昼|食/.test(t) ? "lunch" : /睡眠|フリー|休/.test(t) ? "rest" : "";
const DAY_SKILL = {
  morning: { get text() { return tr("おはよう。朝の確認をお願いします（/morning）。今日の計画を見せて、変更点を確認してください。"); }, get title() { return tr("朝の確認"); } },
  review: { get text() { return tr("お疲れさま。棚卸をお願いします（/review）。今日の予定と実績を突き合わせて、翌営業日の計画を作ってください。"); }, get title() { return tr("棚卸"); } },
};
const FOLD = 5;
const plain = (t) => String(t || "").trim().replace(/^(🎯|🗓|💬|📝)\uFE0F?\s*/u, "");
// On an empty day the chat may not have opened yet. Do not resume a conversation to check availability.
function planAIReady() {
  if (M.agents) return M.agents.some(a => a.ok);
  if (!M.planAI && M.freshD) {
    const check = M.planAI = {};
    api("/api/chat").then(j => { check.ready = (j.agents || []).some(a => a.ok); })
      .catch(() => { check.ready = "error"; })
      .finally(() => { if (M.tab === "today" && M.planAI === check) render(); });
  }
  return M.planAI?.ready;
}
function viewToday() {
  const now = new Date(), today = iso(now), day = D?.daily?.[today], cur = now.getHours() * 60 + now.getMinutes();
  const hour = now.getHours(), greet = hour < 5 ? tr("遅くまでお疲れさまです") : hour < 11 ? tr("おはようございます") : hour < 17 ? tr("こんにちは") : tr("お疲れさまです");
  const all = tasks(), byId = Object.fromEntries(all.map((t) => [t.id, t]));
  const blocks = (day && !day.error ? day.blocks || [] : []).map((b) => ({ ...b, s: hm(b.start), e: b.end ? hm(b.end) : hm(b.start), t: byId[(String(b.task || "").match(/[A-Z][A-Z0-9]*-\d+/) || [])[0]], kind: blockKind(b.title || "") }))
    .sort((a, b) => a.s - b.s);
  const goals = (day?.goals || []).filter(Boolean);
  const nowB = blocks.find((b) => b.s <= cur && cur < b.e), next = blocks.find((b) => b.s > cur);
  const sub = (b) => {
    if (!b.t) return b.action ? esc(b.action) : "";
    const title = String(b.t.title || "").trim();
    if (!title || b.title === title || plain(b.title) === title) return esc(b.t.id);
    return `${esc(b.t.id)} ${esc(title)}`;
  };
  // 青いカードの札: 在宅/出社・会議の数・作業できる時間（休日は「休日」だけ）
  const mts = meetingsFor(now), work = isWorkDay(now), free = freeMinutes(now, mts);
  const office = (prof().office_days || []).includes(WK[now.getDay()]);
  const tags = work ? [`${office ? IC.building + tr("出社日") : IC.home + tr("在宅")}`, `${IC.cal}${tr("会議 {count}件", { count: mts.filter((m) => !m.off).length })}`, `${IC.clock}${tr("作業可能")} ${mins(free)}`] : [tr("{0}休日", { 0: IC.moon })];
  // Match the empty state to the actions available for this day and time.
  const slot = nowSlot(), acts = [];
  if (slot?.kind === "meeting") acts.push(`<button class="m-hero-btn" data-meeting-memo>${IC.note}${tr("会議メモを書く")}</button>`);
  if (nowB?.t && !["done", "dropped"].includes(nowB.t.status)) acts.push(`<button class="m-hero-btn" data-task-open="${esc(nowB.t.id)}">${tr("{0}{1} を開く", { 0: IC.play, 1: esc(nowB.t.id) })}</button>`);
  const wh = prof().work_hours || { start: "09:00", end: "17:30" }, dayEnd = Math.max(hm(wh.end), ...blocks.filter((b) => b.kind !== "rest").map((b) => b.e));
  const emptyWorkday = !blocks.length && work;
  const ready = emptyWorkday ? planAIReady() : null;
  const morning = (blocks.length || (ready === true && cur < dayEnd)) && cur < 13 * 60 && !/朝の確認[:：]\s*済/.test(day?.meta || "");
  if (morning) acts.push(`<button class="m-hero-btn" data-day-skill="morning">${IC.play}${tr("朝の確認")}</button>`);
  else if (ready === true && cur < dayEnd) acts.push(`<button class="m-hero-btn" data-plan-rest>${IC.note}${tr("今日の残りを計画する")}</button>`);
  const rAt = String(prof().preferences?.review_notify_at || ""), reviewAt = /^(1[2-9]|2[0-3]):[0-5]\d$/.test(rAt) ? hm(rAt) : hm(wh.end) - (+prof().preferences?.review_notify_minutes || 10);   // 終業前の棚卸の通知と同じ時刻から
  if (hasQuickReview(day)) acts.push(`<button type="button" class="m-hero-btn" data-quick-review="phone">${IC.check}${tr("1分の棚卸")}</button>`);
  else if ((!emptyWorkday || ready === true) && work && !day?.review && cur >= Math.min(dayEnd - 30, reviewAt)) acts.push(`<button class="m-hero-btn" data-day-skill="review">${IC.check}${tr("棚卸を始める")}</button>`);
  let card;
  if (nowB) {
    const pct = Math.round(((cur - nowB.s) / Math.max(1, nowB.e - nowB.s)) * 100);
    card = `<div class="m-now-time"><span>${esc(nowB.start)} – ${esc(nowB.end || "")}</span><span>${tr("あと{time}", { time: mins(nowB.e - cur) })}</span></div>
      <p class="m-now-title">${esc(planTitle(plain(nowB.title)))}</p>${sub(nowB) ? `<div class="m-now-sub">${sub(nowB)}</div>` : ""}
      <div class="m-now-bar" role="progressbar" aria-label="${tr("この枠の経過")}" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div>`;
  } else if (blocks.length) {
    card = `<div class="m-now-time"><span>${tr("今")}</span>${next ? `<span>${tr("次まで{time}", { time: mins(next.s - cur) })}</span>` : ""}</div><p class="m-now-title">${next ? tr("空き時間") : tr("今日の予定はおしまい")}</p>`;
  } else {
    const hint = morning ? tr("「朝の確認」で、チャットに計画を作ってもらえます")
      : ready === false ? tr("使える AI がありません") : ready === "error" ? tr("会話の接続を確認できませんでした。") : "";
    card = `<p class="m-now-title">${tr("今日の計画はまだありません")}</p>${hint ? `<div class="m-now-sub">${hint}</div>` : ""}`;
  }
  const nx = nowB && next ? `<div class="m-now-next"><b>${esc(next.start)}</b><span>${esc(planTitle(plain(next.title)))}</span></div>` : "";
  // 今日のフォーカス（PC の画面の「今日のフォーカス」と同じ考え方。長期のものは期限が近いときだけ）と待ち
  const open = all.filter((t) => ["todo", "doing", "waiting"].includes(t.status));
  const planned = new Set(blocks.map((b) => b.task).filter(Boolean));
  if (D.initial_work?.day === today) Object.keys(D.initial_work.tasks).forEach((id) => planned.add(id));
  const near = (t) => t.due && String(t.due).slice(0, 10) <= iso(new Date(now.getTime() + 7 * 864e5));
  const focus = open.filter((t) => t.status !== "waiting" && ((t.due && String(t.due).slice(0, 10) <= today) || planned.has(t.id) || (t.status === "doing" && (t.kind !== "long-term" || near(t))))).sort(byDue);
  const waiting = open.filter((t) => t.status === "waiting").sort(byDue);
  // Only promised dates count as overdue (due_type: target is a self-set aim; tools/overdue.py)
  const overdue = open.filter((t) => t.due && String(t.due).slice(0, 10) < today && t.due_type !== "target").length;
  const triage = overdue ? `<button class="badge over m-overdue" data-overdue-open>${tr("期限超過 {count}件", { count: overdue })} · ${tr("振り分ける")}</button>` : "";
  const fold = (xs, k) => (M.todayMore === k ? xs : xs.slice(0, FOLD)).map((t) => taskRow(t, { compact: true })).join("")
    + (xs.length > FOLD && M.todayMore !== k ? `<button class="m-more" data-today-more="${k}">${tr("残り {count}件を表示", { count: xs.length - FOLD })}</button>` : "");
  const row = (b) => {
    const st = cur >= b.e ? " past" : b === nowB ? " now" : "";
    const attr = b.t ? `role="button" tabindex="0" data-task-open="${esc(b.t.id)}" style="--pc:${b.t.pc}"` : "";
    return `<div class="m-block ${b.kind}${st}${b.t ? " has-task" : ""}" ${attr}><time>${esc(b.start)}<small>${esc(b.end || "")}</small></time>
      <div class="m-block-body"><div class="m-block-title">${esc(planTitle(b.title))}</div>${sub(b) ? `<div class="m-block-sub">${sub(b)}</div>` : ""}</div></div>`;
  };
  return `<section class="m-hero">
      <div class="m-hero-top"><div><div class="m-hero-greet">${greet}</div><h1>${uiDayTitle(now)}</h1></div>
        <button class="m-icon" id="m-reload" aria-label="${tr("最新にする")}">${IC.refresh}</button></div>
      <div class="m-hero-tags">${tags.map((x) => `<span>${x}</span>`).join("")}</div>
      <div class="m-now">${card}${nx}</div>
      ${acts.length ? `<div class="m-hero-acts">${acts.join("")}</div>` : ""}
      ${goals.length ? `<ul class="m-goals" aria-label="${tr("今日のゴール")}">${goals.map((g) => `<li>${IC.check}<span>${esc(g)}</span></li>`).join("")}</ul>` : ""}
    </section>
    ${mWaitHtml()}
    <section class="m-panel"><div class="m-panel-head">${tr("今日のフォーカス")}<small>${focus.length}${tr("件")}</small>${triage}</div>${focus.length ? fold(focus, "focus") : `<div class="m-empty">${tr("今日やるべきタスクはありません")}</div>`}</section>
    ${waiting.length ? `<section class="m-panel"><div class="m-panel-head">${tr("待ち")}<small>${waiting.length}${tr("件")}</small></div>${fold(waiting, "waiting")}</section>` : ""}
    ${blocks.length ? `<section class="m-panel"><div class="m-panel-head">${tr("時間割")}<small>${blocks.length}${tr("枠")}</small></div><div class="m-tl">${blocks.map(row).join("")}</div></section>` : ""}`;
}

// ================= 描画 =================
const VIEWS = { today: viewToday, tasks: viewTasks, memo: viewMemo, docs: viewDocs, chat: viewChat, more: viewMore, settings: viewMobileSettings };
const mScreenAi = $("#m-screen-ai");
mScreenAi.innerHTML = aiOrb(true);
function mScreenAiStatus(reply = false) {
  const job = M.run?.job;
  const waiting = job && M.msgs.some(m => m.role === "approve" && m.job === job && m.answer === undefined);
  aiOrbStatus(mScreenAi, !!M.run, waiting, reply);
}
function mScreenAiTitle(tab) { return tr(tab?.title || "その他"); }
function mOpenScreenChat(text = "", files = []) {
  if (mScreenAi.hidden) return;
  const tab = mTabChoices().get(M.tab);
  const screen = mScreenAiTitle(tab);
  const pack = tab?.pack && mScreenPacks().find(p => p.id === tab.pack);
  const about = pack ? tr("「{0}」パックについて（画面: {1}）。", { 0: pack.name, 1: screen })
    : tr("「{0}」の画面について。", { 0: screen });
  const skillNote = pack?.skills?.length ? tr("パックのスキル（{0}）とルールを見てから答えてください。", { 0: pack.skills.join("・") }) + "\n" : "";
  const origin = orbChat.bounds(mScreenAi);
  if (!chatDraft(about + "\n" + skillNote + text)) return;
  orbChat.morph(origin, orbChat.bounds($(".m-chat-bar")));
  if (files.length) return addFiles(files);
  return true;
}
mScreenAi.addEventListener("click", () => mOpenScreenChat());
orbActions(mScreenAi, {
  view: $("#m-view"),
  ask: mOpenScreenChat,
  voice: () => { if (mOpenScreenChat()) mDictate(); },
  async recent() { await loadSessions(); return M.sessions; },
  resume(row) {
    mSwitchTab("chat");
    if (row.id !== M.chat.sid && M.job !== "pending") openSession(row.id);
  },
});
orbChat.drops(mScreenAi, mOpenScreenChat, message => toast(message, { err: true }));
// Morning (today's plan exists, morning check not done, before 13:00): open on Today once a day.
function mMorningTab() {
  if (M.morningSeen || !D || !M.freshD) return;   // decide on fresh data, not yesterday's cached copy
  M.morningSeen = true;
  // Never pull the screen away from someone who opened a settings link or is already writing (a tapped tab: mSwitchTab)
  if (M.tab === "settings" || document.activeElement?.matches("input, textarea, [contenteditable=true]")) return;
  const now = new Date(), day = D.daily?.[iso(now)];
  if (!day?.blocks?.length || /朝の確認[:：]\s*済/.test(day.meta || "") || now.getHours() >= 13) return;
  if (localStorage.getItem("m-morning-today") === iso(now)) return;
  localStorage.setItem("m-morning-today", iso(now));
  M.tab = "today";
}
function render() {
  if (D || !loadingD) startupDone();
  setUiLanguage(D?.ui?.language);
  mMorningTab();
  mLookApply();   // 着せ替えと差し色（look.js）
  const choices = mTabChoices();
  mSyncTabs(choices);
  if (M.tab !== "chat") mCancelDictation();
  const view = $("#m-view"), selected = choices.get(M.tab);
  mScreenAi.hidden = !D || ["chat", "settings"].includes(M.tab);
  if (mScreenAi.hidden) orbChat.unpin();
  if (!mScreenAi.hidden) {
    mScreenAiStatus();
    const label = tr("「{0}」について AI と話す", { 0: mScreenAiTitle(selected) });
    mScreenAi.setAttribute("aria-label", label);
    mScreenAi.title = label;
  }
  view.classList.toggle("m-pack-view", !!selected?.pack);
  if (!selected?.pack) document.body.classList.remove("m-immersive");   // パックの集中モード（ui.immersive）は、ほかの画面に移ったら解く
  if (selected?.pack) { mRenderPack(view, selected); return; }
  const keep = document.activeElement?.id === "m-chat-in" ? $("#m-chat-in").value : null;
  const edFocus = M.tab === "memo" && memoEdFocused();
  const ae = document.activeElement, mf = ["m-memo", "m-memo-title"].includes(ae?.id) ? { id: ae.id, s: ae.selectionStart, e: ae.selectionEnd } : null;   // メモを書いている途中で描き直しても、書く位置を保つ
  if (["more", "settings"].includes(M.tab)) {
    view.innerHTML = VIEWS[M.tab]();
    return;
  }
  if (!D && loadingD) { $("#m-view").innerHTML = loadingShape("list"); return; }
  if (!D) { $("#m-view").innerHTML = `<div class="m-empty">${tr("データを読み込めませんでした。DayShirube の画面（serve）から開いてください。")}</div>`; return; }
  try { chatPaintWithVideo($("#m-view"), VIEWS[M.tab]()); }
  catch (e) { $("#m-view").innerHTML = `<div class="m-empty">${tr("この画面を描けませんでした")}<br><code>${esc(e.message)}</code></div>`; }
  if (mDictation) $(".m-chat-bar")?.prepend(mDictation.stop);
  if (M.tab === "chat") orbChat.follow($(".m-chat-bar"));
  if (keep != null && M.tab === "chat") { const b = $("#m-chat-in"); b.value = keep; b.focus(); }
  if (M.tab === "memo") memoMount(edFocus);
  if (mf) { const b = document.getElementById(mf.id); if (b) { b.focus({ preventScroll: true }); b.setSelectionRange(mf.s, mf.e); } }
  if (M.taskSheet && !$(".m-edit") && !document.activeElement?.classList.contains("m-inline")) paintTaskSheet();   // データが変わったら詳細も描き直す（書き換え中は触らない）
}

document.addEventListener("click", (e) => {
  const tab = e.target.closest(".m-tabs button");
  if (tab) { mSwitchTab(tab.dataset.tab); return; }
  const listedTab = e.target.closest("[data-open-tab]");
  if (listedTab) { mSwitchTab(listedTab.dataset.openTab); return; }
  if (e.target.closest("[data-edit-tabs]")) { mEditTabs(); return; }
  const rl = e.target.closest("#m-reload"); if (rl) { rl.classList.add("spin"); M.memosAt = 0; reload(); return; }
  const f = e.target.closest("[data-filter]"); if (f) { M.filter = f.dataset.filter; render(); return; }
  const d = e.target.closest("[data-done]"); if (d) { doneTask(d.dataset.done, d); return; }
  const mo = e.target.closest("[data-today-more]"); if (mo) { M.todayMore = mo.dataset.todayMore; render(); return; }
  if (e.target.closest("[data-meeting-memo]")) { startMeetingMemo(nowSlot()); return; }
  if (e.target.closest("[data-plan-rest]")) {
    chatDraft(tr("今から終業までの空き時間と残っているタスクを確認して、今日の計画案を見せてください。"));
    return;
  }
  const sk = e.target.closest("[data-day-skill]"); if (sk) { const x = DAY_SKILL[sk.dataset.daySkill]; chatStartNew(x.text, `${x.title}（${new Date().getMonth() + 1}/${new Date().getDate()}）`); return; }
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { if (D) mcache.set("data", D); return; }   // 状態を変えた後の D も控えに
  if (M.tab === "settings") mCheckConnection();
  if (!M.job) reload(true);   // 開き直したら最新に
});
render();
if (M.tab === "settings") mCheckConnection();
reload(true);   // 控えを出したまま、裏で最新に
setInterval(() => { if (M.tab === "today" && !document.hidden) render(); }, 60000);   // 今の枠と残り時間を進める
