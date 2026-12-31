/* Bridge — チャット
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= チャット（画面から Claude Code の CLI を動かす。サブスクのログインで動くので従量課金なし） =================
// 会話ごとの実行（runs）: job → {job, since, sid, msgs, title}。ペインの msgs は実行中の run.msgs と同じ配列を指す（裏で動く会話も並行して進む）
// ペイン（panes）: チャットの窓を横に並べる（最大 CHAT_MAX_PANES）。CH.cur / msgs / draft / proj / model / mode は「選んでいるペイン」（CH.ap）のもの
const CHAT_MAX_PANES = 3;
const CH = { list: null, runs: {}, unread: new Set(), limits: null, cli: true, agents: null, open: {}, runningOnly: new Set(), panes: [], ap: 0, restored: false };
CH.openMode = localStorage.getItem("focus-chat-open") || "switch";
try { CH.unread = new Set(JSON.parse(localStorage.getItem("focus-chat-unread") || "[]")); } catch {}  // 新着の印。読み直しても残す
const chatSaveUnread = () => { try { localStorage.setItem("focus-chat-unread", JSON.stringify([...CH.unread])); } catch {} };
try { CH.fold = new Set(JSON.parse(localStorage.getItem("focus-chat-fold") || "[]")); } catch { CH.fold = new Set(); }  // 一覧で たたんだ まとまり（フォルダ）。次に開いたときも たたんだまま  // 一覧から開くとき: switch＝選んでいる窓で切り替える／new＝窓を増やす
const chatPane = (o = {}) => ({ cur: null, msgs: [], draft: "", task: null, imgs: [], files: [], proj: "", place: "",
  model: "", effort: "", speed: "", mode: "", agent: localStorage.getItem("focus-chat-agent") || "claude", ...o });
["cur", "msgs", "draft", "proj", "place", "model", "effort", "speed", "mode", "task", "agent"].forEach((k) => Object.defineProperty(CH, k, { get: () => CH.panes[CH.ap][k], set: (v) => { CH.panes[CH.ap][k] = v; } }));
try { CH.firstOpen = !localStorage.getItem("focus-chat-panes"); } catch {}   // this browser has not remembered any window yet
try { CH.panes = (JSON.parse(localStorage.getItem("focus-chat-panes") || "[]") || []).slice(0, CHAT_MAX_PANES).map((x) => chatPane({ cur: x.cur || null, job: x.cur ? undefined : x.job, draftSlot: x.draftSlot, proj: x.proj, place: x.place || "", model: x.cur || x.job ? (x.model ?? "") : "", effort: x.cur || x.job ? (x.effort || "") : "", speed: x.speed || "", mode: x.cur || x.job || x.autoChoice ? (x.mode || "") : "", task: x.task || null, title: x.title, autoChoice:x.cur?undefined:x.autoChoice, agent: x.agent || "claude" })); } catch {}
if (!CH.panes.length) CH.panes = [chatPane()];
CH.ap = Math.min(+localStorage.getItem("focus-chat-ap") || 0, CH.panes.length - 1);
// 会話ごとのモデル・許可（窓ではなく会話に付ける。別の会話へ移って戻っても、その会話で選んだものを使い続ける）
// The pick belongs to the conversation, not the window: js/core/chat-choice.js
CH.panes.forEach((P) => { if (P.cur) Object.assign(P, chatChoices.seed(P.cur, P)); });
function chatSetOf(sid) {
  // A conversation never picked for (one started in the desktop app, for example): guess the option from the logged model name (claude-opus-…)
  const ss = chatSess(sid), m = String(ss?.model || "");
  const opt = m && chatAgent(ss?.agent || "claude").models.find(([id]) => id && m.includes(id));
  return chatChoices.get(sid, ss, { model: opt ? opt[0] : "" });
}
function chatSavePanes() {
  chatPanelSwitch();
  CH.panes.forEach((P) => chatChoices.keep(P.cur, P));
  try { localStorage.setItem("focus-chat-panes", JSON.stringify(CH.panes.map((x) => ({ cur: x.cur, job: x.cur ? undefined : x.job, draftSlot: x.cur ? undefined : x.draftSlot, proj: x.proj, place: x.place || undefined, model: x.model, effort: x.effort, speed: x.speed, mode: x.mode, task: x.task, title: x.cur ? undefined : x.title, autoChoice:x.cur?undefined:x.autoChoice, agent: x.agent })))); localStorage.setItem("focus-chat-ap", CH.ap); } catch {} }
const chatTa = (i = CH.ap) => $(`.chat-input[data-pane="${i}"]`);
const paneOfMsgs = (msgs) => CH.panes.findIndex((x) => x.msgs === msgs);
// パックには選んだ一窓だけを表示する。裏の別ペインに届いた返事は未読にする。
function chatVisible(i) {
  if (typeof route !== "function") return false; // Polling can start before the deferred router loads.
  if (route() === "chat") return i === undefined || i >= 0;
  const el = document.querySelector("[data-compact-chat] .chat-main");
  return !!el && $("#view")?.dataset.route === route() && (i === undefined || i === Number(el.dataset.pane));
}
async function chatActivate(i) {
  if (i === CH.ap || !CH.panes[i]) return;
  const allowed = chatPanelCanSwitch();
  if (allowed !== true && (!await allowed || !CH.panes[i])) return;
  delete CH.panes[CH.ap].allowAllConfirmation;
  CH.ap = i; chatSavePanes();
  $$(".chat-main").forEach((x) => x.classList.toggle("on", +x.dataset.pane === i));
  $$("[data-chat-open]").forEach((b) => b.classList.toggle("on", CH.panes.some((x) => x.cur === b.dataset.chatOpen)));
  $$("[data-chat-open]").forEach((b) => b.classList.toggle("cur", b.dataset.chatOpen === CH.cur));
  chatPaintLimits();
}
["click", "change", "focusin"].forEach((ev) => document.addEventListener(ev, (e) => {
  const pn = e.target.closest?.(".chat-main[data-pane]");
  if (!pn || +pn.dataset.pane === CH.ap) return;
  chatActivate(+pn.dataset.pane);
  if (+pn.dataset.pane !== CH.ap) { e.preventDefault(); e.stopImmediatePropagation(); }
}, true));
// Registered project folders where a chat can run: {pid, path, label, p}
const chatFolders = () => (D.folders || []).filter((f) => f.project && !["資料", "docs"].includes(f.role))
  .map((f) => ({ pid: f.project, path: f.path, label: folderLabel(f), p: PROJECTS.find((x) => x.id === f.project) })).filter((x) => x.p);
const chatSess = (id) => (CH.list || []).find((x) => x.id === id);
const chatCwd = (pane) => chatSess(pane.cur)?.cwd || pane.place || chatFolders().find((f) => f.pid === pane.proj)?.path || D.root;
// 登録していない場所: ワークスペースの外で、どの登録フォルダ（作業フォルダ・資料庫）の中でもない
const chatPathIn = (p, dir) => !!p && !!dir && (p === dir || p.startsWith(dir.replace(/[\\/]+$/, "") + (dir.includes("\\") ? "\\" : "/")));
const chatUnregistered = (cwd) => !!cwd && !chatPathIn(cwd, D.root) && !(D.folders || []).some((f) => chatPathIn(cwd, f.path));
// 最近の会話の場所のうち、登録していないもの（新しい順・重複なし）
const chatRecentPlaces = (n = 6) => [...new Set((CH.list || []).slice().sort((a, b) => String(b.updated || "").localeCompare(String(a.updated || ""))).map((x) => x.cwd).filter(chatUnregistered))].slice(0, n);
// Where a new conversation starts when it follows a folder: a registered folder keeps its project, anything else goes by path.
// Temporary working copies lead back to the folder they were made from.
function chatFolderOf(cwd) {
  const dir = String(cwd || "").replace(/[\\/]\.claude[\\/]worktrees[\\/].*$/, ""), folders = chatFolders();
  const inner = D.root && chatPathIn(dir, D.root) ? dir.slice(D.root.replace(/[\\/]+$/, "").length + 1).split(/[\\/]/) : [];
  if (inner[0] === ".bridge") return { proj: (inner[1] === "chat-worktrees" && CH.developmentProject) || "", place: "" };
  if (!dir || dir === D.root) return { proj: "", place: "" };
  const own = folders.find((f) => f.path === dir);
  if (!own) return { proj: "", place: dir };
  return { proj: own.pid, place: folders.find((f) => f.pid === own.pid) === own ? "" : dir };
}
// The folder of the conversation being read; a window without one keeps what was picked there.
const chatNextFolder = (pane) => { const cwd = chatSess(pane.cur)?.cwd; return cwd ? chatFolderOf(cwd) : { proj: pane.proj || "", place: pane.place || "" }; };
const chatBaseName = (p) => String(p || "").split(/[\\/]/).filter(Boolean).pop() || p;
const chatDevelopmentAvailable = (pane, agent) => !pane.cur && !!CH.developmentProject &&
  pane.proj === CH.developmentProject && (clIsClaude(agent) || clIsCodex(agent));
// AI（Claude・Codex など）。会話を始めたあとは、その会話の AI（別の AI を予約していれば、そちら。chat-handoff.js）
// 送った直後で会話の一覧にまだ無い（会話を準備中）ときは、動いている依頼の AI（無いと Claude と表示してしまう）
const chatAgentId = () => (CH.cur && (chatNextAgent() || chatSess(CH.cur)?.agent || curRun()?.agent)) || (CH.cur ? "claude" : chatNewAgentId());
// 新しい会話の AI: 選んだもの → 使えなければ、使える最初の AI（Claude が無く Codex だけの PC など）
const chatNewAgentId = () => { const as = CH.agents || []; const want = CH.agent || "claude";
  if (CH.panes[CH.ap]?.autoChoice) return want;
  if (!as.length || as.find((a) => a.id === want)?.ok || (want !== "codex" && clIsCodex(want)) || (want !== "claude" && clIsClaude(want))) return want;
  return (as.find((a) => a.ok) || {}).id || want; };
// 共通の許可（preferences.chat_mode）。AI 別の既定値は chatMode で優先する。
const chatDefaultMode = () => CH.defaultMode || "safe";
const chatAnyOk = () => CH.agents ? CH.agents.some((a) => a.ok) : CH.cli;
const chatAgent = (id = chatAgentId()) => (CH.agents || []).find((a) => a.id === id) || { id: "claude", label: "Claude", ok: CH.cli, images: true,
  models: [["", tr("モデル: 既定")], ["sonnet", "Sonnet"], ["opus", "Opus"], ["haiku", tr("Haiku（速い）")], ["fable", "Fable"]], modes: [["safe", tr("許可: 編集と tasks.py だけ")], ["auto", tr("許可: おまかせ（自動判定）")]] };
const chatRuns = () => Object.values(CH.runs);
const curRun = () => chatRuns().find((r) => r.msgs === CH.msgs);
const chatBusy = () => !!curRun();
// 下書きは会話ごと（新しい会話は "__new"）。切り替えるときに置いていき、戻ったら出す
try { CH.drafts = JSON.parse(localStorage.getItem("focus-chat-drafts") || "{}") || {}; } catch { CH.drafts = {}; }
// 添付した画像も会話ごと（ブラウザのメモリだけ。開き直すと消える）
const CHAT_IMGS = {}, CHAT_FILES = {};
function chatStash(P) {
  if (VOICE.on && VOICE.p === P) voiceHalt();
  if (whisperOn(P)) whisperStop(true);
  if (!P.draft) P.dictationKey = null;
  const k = P.cur || P.draftSlot || "__new"; if ((P.draft || "").trim()) CH.drafts[k] = chatRedactKeys(P.draft); else delete CH.drafts[k];
  if ((P.imgs || []).length) CHAT_IMGS[k] = P.imgs; else delete CHAT_IMGS[k];
  if ((P.files || []).length) CHAT_FILES[k] = P.files; else delete CHAT_FILES[k];
  if (k === "__new" && chatNewDraft()) CH.draftFolder = { proj: P.proj || "", place: P.place || "" };   // the unsent text goes back to the folder it was written for
  try { localStorage.setItem("focus-chat-drafts", JSON.stringify(CH.drafts, (_, value) => chatRedactKeys(value))); } catch {}
}
const chatNewDraft = () => !!(CH.drafts.__new || CHAT_IMGS.__new || CHAT_FILES.__new);
// Save what is being written without leaving the conversation, so a reload or a failed page does not lose it.
// Only the changed drafts are written: another window may have saved its own in the meantime.
function chatKeepDrafts() {
  const now = {};
  for (const P of CH.panes) { const k = P.cur || P.draftSlot || "__new"; now[k] ||= (P.draft || "").trim() ? chatRedactKeys(P.draft) : ""; }
  const changed = Object.entries(now).filter(([k, v]) => v !== (CH.drafts[k] || ""));
  if (!changed.length) return;
  try {
    const saved = JSON.parse(localStorage.getItem("focus-chat-drafts") || "{}") || {};
    for (const [k, v] of changed) for (const all of [CH.drafts, saved]) { if (v) all[k] = v; else delete all[k]; }
    localStorage.setItem("focus-chat-drafts", JSON.stringify(saved));
  } catch {}
}
let chatKeepTimer;
document.addEventListener("input", (e) => { if (e.target.classList?.contains("chat-input")) { clearTimeout(chatKeepTimer); chatKeepTimer = setTimeout(chatKeepDrafts, 400); } });
addEventListener("pagehide", chatKeepDrafts);
document.addEventListener("visibilitychange", () => { if (document.hidden) chatKeepDrafts(); });
const chatUnstash = (P) => { const k = P.cur || P.draftSlot || "__new"; P.draft = CH.drafts[k] || ""; P.imgs = CHAT_IMGS[k] || []; P.files = CHAT_FILES[k] || []; };
CH.panes.forEach(chatUnstash);  // 開き直したときも、窓の会話の下書きを戻す
// 動いている間は書けるが、送れない（この画面で動かしている／別の場所で同じ会話が動いている）
const chatLocked = () => chatBusy() || !!(CH.cur && chatSess(CH.cur)?.running);
// 入力欄は行数に合わせて伸ばす（改行しても上の行が隠れない）
// 空のときは測らない（狭いうちに測ると、薄字の案内が折り返して最大の高さになる）
function chatGrow(ta) {
  if (!ta) return;
  ta.style.height = ta.value ? "auto" : "";
  if (ta.value) ta.style.height = Math.min(ta.scrollHeight + 2, 240) + "px";
  chatDraftSync(ta);
}
const runOfSid = (sid) => sid && chatRuns().find((r) => r.sid === sid);
function chatNavBadge(reply = false) {
  const runs = chatRuns(), n = runs.length;
  aiOrbStatus($("#packAiBtn"), n > 0, runs.some(chatWaitingApproval), reply);
  const a = $('.nav a[href="#/chat"]');
  if (!a) return;
  let b = a.querySelector(".nav-run");
  if (!n) { b?.remove(); return; }
  if (!b) { b = document.createElement("span"); b.className = "nav-run"; a.appendChild(b); }
  b.textContent = n;
  b.title = tr("応答中の会話 {0}件", { 0: n });
}
function chatGroupOf(cwd) {
  const f = (D.folders || []).find((x) => x.path === cwd); const p = clProject(cwd);
  if (!f && cwd === D.root) return { key: cwd, label: tr("ワークスペース"), sub: cwdShort(cwd), color: "var(--ink-3)", pid: "" };  // 朝の確認・棚卸など
  const wt = !f && /\/\.claude\/worktrees\/([^/]+)/.exec(cwd || "");
  const folderName = (cwd || "").split(/[/\\]/).filter(Boolean).at(-1) || tr("作業フォルダ");
  return { key: cwd, label: f && p ? folderLabel(f) : wt ? "worktree " + wt[1] : folderName, sub: cwdShort(cwd), color: p ? p.color : "var(--ink-3)", pid: f ? f.project : null };
}
async function loadChat(force = false) {
  if (CH.restoring) return CH.restoring;
  if (!SERVED || CH.fetching || (CH.list && !CH.stale && !force)) return;
  if (CH.restored) return chatLoadList();
  CH.restoring = chatLoadList().finally(() => { CH.restoring = null; });
  return CH.restoring;
}
let chatTitleRefresh;
// The first read of a long history takes a while. The server sends the newest conversations first; fetch again until the rest arrives.
let chatReadingT = 0, chatReadingWait = 0;
function chatReading(r) {
  clearTimeout(chatReadingT);
  CH.reading = !!r.reading;
  if (!CH.reading) { chatReadingWait = 0; return r.sessions; }
  chatReadingWait = Math.min(15000, Math.max(1500, chatReadingWait * 1.5));
  chatReadingT = setTimeout(() => Promise.resolve(CH.fetching).catch(() => {}).then(() => loadChat(true)), chatReadingWait);
  const known = new Set(r.sessions.map((x) => x.id));
  return [...r.sessions, ...(CH.list || []).filter((x) => !known.has(x.id))];
}
// 会話が始まった・終わったときの一覧の取り直しは、続けて起きても少し待って1回にまとめる（会話を並べて動かしても重くしない）
let chatListT = 0;
function chatListSoon() {
  clearTimeout(chatListT);
  chatListT = setTimeout(() => Promise.resolve(CH.fetching).catch(() => {}).then(() => loadChat(true)), 400);
}
// 返事が終わったら、AI が書き換えたタスク・資料を取り込む（画面に戻ったときと同じ「focus」）。続けて終わっても1回にまとめる
let chatAfterDoneT = 0;
function chatAfterDoneSoon() {
  clearTimeout(chatAfterDoneT);
  chatAfterDoneT = setTimeout(() => {
    window.dispatchEvent(new Event("focus"));
    if (COLUMN_FRAME) window.parent.syncNotificationHistory?.();
  }, 1500);
}
function chatPaintSoft() {
  if (chatVisible() && !chatSideDeferPaint(chatPaintSoft)) render(false, { ifChanged: true });
}

// Both a session refresh and a workspace pull can see a new clock, draft or streamed text.
// Compare only what requires a new layout. Leave the live rows and composer in place.
const CHAT_SOFT_SIDE = [".chat-side-list", ".chat-side-foot", ".chat-side.rail"];
const CHAT_SOFT_MAIN = [".chat-where", ".chat-ctl"];   // the heading and the pickers of each window, unless they are in use
function chatPatchView(view, html, previous) {
  if (!$(".chat-layout", view)) return false;
  const parse = (h) => {
    const t = document.createElement("template");
    t.innerHTML = `<div>${h}</div>`;
    return t.content.firstElementChild;
  };
  const next = parse(html), old = parse(previous);
  const parts = CHAT_SOFT_SIDE.map(s => next.querySelector(s)?.innerHTML);
  for (const input of next.querySelectorAll(".chat-input")) {
    if (chatTa(input.dataset.pane)?.value !== input.value) return false;
  }
  const main = [];
  for (const s of CHAT_SOFT_MAIN) {
    const [now, was, is] = [view, old, next].map(root => $$(".chat-main " + s, root));
    if (is.length !== now.length || is.length !== was.length) return false;
    is.forEach((el, k) => {
      if (el.innerHTML !== was[k].innerHTML) main.push({ el: now[k], html: el.innerHTML });
    });
  }
  if (main.some(({ el }) => el.contains(document.activeElement) || el.querySelector(":popover-open, details[open]"))) return false;
  const layout = (root) => {
    root.querySelectorAll([...CHAT_SOFT_SIDE, ...CHAT_SOFT_MAIN, ".chat-log", ".chat-status", ".chat-apps", ".chat-input"].join(",")).forEach(el => el.replaceChildren());
    return root.innerHTML;
  };
  if (layout(next) !== layout(old)) return false;
  CHAT_SOFT_SIDE.forEach((s, k) => {
    const el = $(s, view);
    if (!el || parts[k] == null || el.innerHTML === parts[k]) return;
    const top = el.scrollTop;
    el.innerHTML = parts[k];
    el.scrollTop = top;
  });
  main.forEach(({ el, html }) => { el.innerHTML = html; });
  CH.panes.forEach((_, i) => chatPaintLog(i));
  chatStatusPaint();
  chatApps.paint();
  if (main.length) {
    if (typeof chatTools !== "undefined") chatTools.mount();
    if (typeof chatAttention !== "undefined") chatAttention?.place();
  }
  return true;
}
// After a reload, a running conversation returns only to the window that sent it.
// A window where a new conversation is being written stays as it is, whatever else is running.
function chatRecoverPane(job) {
  const blank = (P) => !P.cur && !P.msgs.length;
  const sender = CH.panes.find((P) => blank(P) && P.job === job);
  if (sender || !CH.firstOpen) return sender;
  const P = CH.panes[CH.ap];
  return blank(P) && !P.draftSlot && !(P.draft || "").trim() && !P.imgs.length && !P.files.length ? P : null;
}
async function chatLoadList() {
  // 一覧が無ければ、前回の一覧（ブラウザに覚えたもの。last-value.js）をすぐ出し、裏で取り直す。動いている会話は取り直した後で拾う
  if (!CH.list) { const c = lastGet("chat"); if (c?.v?.sessions) { CH.list = c.v.sessions; CH.limits = c.v.limits; CH.cli = c.v.cli; CH.agents = c.v.agents || null; CH.stale = true; setTimeout(() => { if (chatVisible()) render(false); }); } }
  const fetching = CH.fetching = apiGet("/api/chat");
  const activeUpdates = CH.activeUpdates = new Map();
  try { const r = await fetching;
    const savedQueues = CH.restored ? [] : await chatOutbox.read().catch(() => []);
    const queuesByJob = new Map(savedQueues.filter(x => !x.dispatching).map(x => [x.job, x]));
    CH.fetching = null; CH.activeUpdates = null; CH.stale = false; CH.list = chatReading(r); CH.limits = r.limits; CH.cli = r.cli; CH.agents = r.agents || null; CH.defaultMode = r.default_mode; CH.askMode = r.ask_mode;
    if (typeof chatApps !== "undefined") chatApps.set(r.apps);
    CH.developmentProject = r.development_project;
    for (const [sid, state] of activeUpdates) { const row = chatSess(sid); if (row) Object.assign(row, state); }
    clearTimeout(chatTitleRefresh);
    if (r.sessions.some((s) => s.title_pending)) chatTitleRefresh = setTimeout(() => loadChat(true), 3000);
    if (!r.reading) lastSet("chat", { sessions: r.sessions, limits: r.limits, cli: r.cli, agents: r.agents });
    for (const run of r.running || []) {  // 再読み込みしても、動いている会話を拾い直す
      if (CH.runs[run.job]) continue;
      let msgs = [];
      if (run.session) { try {
        const query = new URLSearchParams({ session: run.session });
        if (run.handoff_from || run.replay_since != null) query.set("through", run.through ?? run.handoff_from);
        msgs = (await apiGet("/api/chat?" + query)).history;
        if (run.continuation_history != null) msgs = msgs.slice(0, run.continuation_history);
      } catch {} }
      if (CH.runs[run.job]) continue;
      const rr = CH.runs[run.job] = { job: run.job, since: run.replay_since ?? 0, replay: true, sid: run.session, agent: run.agent, msgs, started: Date.parse(run.started || "") || Date.now(), phase: "think", title: chatSess(run.session)?.title || "" };
      const queued = queuesByJob.get(run.job);
      if (queued) Object.assign(rr, { outboxId: queued.id, queue: queued.queue, draftSlot: queued.draftSlot });
      const pi = CH.panes.findIndex((x) => x.cur && x.cur === run.session && (!x.msgs.length || run.handoff_from || run.replay_since != null || run.continuation_history != null));
      if (pi >= 0) CH.panes[pi].msgs = msgs;
      else if (!CH.restored && run.session) {
        const P = chatRecoverPane(run.job);
        if (P) Object.assign(P, P.job === run.job ? {} : chatSetOf(run.session), { cur: run.session, msgs, job: undefined });
      }
      chatPoll(rr);
    }
    chatNavBadge();
    if (!CH.restored) { CH.restored = true;  // 前回並べていた会話の履歴を読み直す
      CH.panes.forEach((P) => { if (P.cur && !P.next) Object.assign(P, chatSetOf(P.cur)); });   // picked on another device or window since
      await Promise.all(CH.panes.map(async (P) => {
        if (!P.cur || P.msgs.length || runOfSid(P.cur) || chatHistoryLoading(P)) return;
        const sid = P.cur, msgs = P.msgs;
        const isCurrent = () => P.cur === sid && P.msgs === msgs && !chatHistoryLoading(P);
        try {
          const { history } = await apiGet("/api/chat?session=" + encodeURIComponent(sid));
          if (isCurrent()) {
            P.msgs = runOfSid(sid)?.msgs || history;
            if (typeof chatCatchup !== "undefined") chatCatchup.read(P);
          }
        } catch { if (isCurrent() && !runOfSid(sid)) P.cur = null; }
      }));
      chatSavePanes(); }
    const recovered = new Set(chatRuns().map(run => run.outboxId));
    for (const record of savedQueues) if (!recovered.has(record.id)) {
      chatRestoreQueue(record).catch(() => toast(tr("送信待ちを保存できませんでした。"), "err"));
    }
  } catch (e) { if (CH.fetching === fetching) { CH.fetching = null; CH.activeUpdates = null; } CH.list ||= []; CH.stale = false; }
  chatPaintSoft();
}
// 一覧や bot から入るときも、裏で動く会話を復元してから開く窓を選ぶ。
async function openChatSession(session, inNew = false, agent = "", alongside = "") {
  if (CH.fetching) await CH.fetching.catch(() => {});
  await loadChat(true);
  // 並べる元の会話は画面を切り替える前に用意し、先に開いた入力欄にフォーカスを取られないようにする。
  if (inNew && alongside && alongside !== session) await chatOpen(alongside);
  location.hash = "#/chat";
  if (session) await chatOpen(session, inNew);
  else chatNewConversation(agent);
}
// folder: { proj, place } when the caller names one (the + of a group). Otherwise it starts where the open conversation works.
async function chatNewConversation(agent = "", folder = null, manual = false) {
  const allowed = chatPanelCanSwitch();
  if (allowed !== true && !await allowed) return;
  const pane = CH.panes[CH.ap];
  chatStash(pane);
  if (!folder) folder = !chatNewDraft() ? chatNextFolder(pane) : CH.draftFolder || { proj: pane.proj || "", place: pane.place || "" };
  const keepChoice=!agent && !pane.cur && !pane.draftSlot && chatNewDraft() && pane.autoChoice;
  if (!keepChoice) aiAutoSwitch.reset(pane);
  delete pane.allowAllConfirmation;
  delete pane.draftSlot;
  delete pane.title;
  Object.assign(pane, folder, { cur: null, job: undefined, msgs: [], task: null, model: "", effort: "", speed: "", mode: "" });
  if (keepChoice) pane.mode=keepChoice.mode;
  if (agent && CH.agents?.some((a) => a.id === agent && a.ok)) pane.agent = agent;
  chatUnstash(pane);
  chatSavePanes();
  render(false);
  chatTa()?.focus();
  if (manual && !agent) aiAutoSwitch.start(pane);
}
// 本人がその会話の返事を読んだ・続けて送った知らせ。パック（AI管制塔など）が既読の扱いに使う。
function chatReadNotify(sid) { if (sid) window.dispatchEvent(new CustomEvent("bridge:chat-read", { detail: { sid } })); }
const chatHistoryLoading = (pane) => pane.historyLoad?.sid === pane.cur && pane.historyLoad?.msgs === pane.msgs;
async function chatReadHistory(pane, sid, opening = false) {
  const request = pane.historyLoad = { sid, msgs: pane.msgs };
  const isCurrent = () => CH.panes.includes(pane) && pane.historyLoad === request && chatHistoryLoading(pane);
  if (opening && chatVisible()) render(false);
  try {
    const { history } = await apiGet("/api/chat?session=" + encodeURIComponent(sid));
    if (!isCurrent()) return;
    pane.msgs = runOfSid(sid)?.msgs || history;
    if (typeof chatCatchup !== "undefined") chatCatchup.read(pane);
  } catch (e) {
    if (!isCurrent()) return;
    toast(tr("履歴を読めませんでした: {error}", { error: e.message }), "err");
  } finally {
    if (pane.historyLoad === request) delete pane.historyLoad;
  }
  const i = CH.panes.indexOf(pane);
  if (opening && chatVisible(i) && $(`.chat-log[data-pane="${i}"]`)?.dataset.chatVideoLog === sid) {
    chatPaintLog(i);
    if (typeof chatTools !== "undefined") chatTools.mount();   // the header was drawn before the history arrived
    chatScroll(i);
  }
}
async function chatOpen(sid, inNew = false, refreshHistory = false) {
  const allowed = sid === CH.cur || chatPanelCanSwitch();
  if (allowed !== true && !await allowed) return;
  // Keep a new or running conversation in the status filter while it is open; it drops out once another one is opened
  CH.stay = CH.unread.has(sid) || runOfSid(sid) ? sid : null;
  CH.unread.delete(sid); chatSaveUnread(); chatReadNotify(sid);
  const already = CH.panes.findIndex((x) => x.cur === sid);
  if (already >= 0) {
    chatActivate(already);
    if (!CH.panes[already].next) Object.assign(CH.panes[already], chatSetOf(sid));
    if (refreshHistory && !runOfSid(sid)) await chatReadHistory(CH.panes[already], sid);
    if (chatVisible()) render(false);
    return;
  }
  const cur = CH.panes[CH.ap];
  if (inNew && (cur.cur || cur.msgs.length)) {  // 空の窓なら、そこに開く
    if (CH.panes.length < CHAT_MAX_PANES) { CH.panes.splice(CH.ap + 1, 0, chatPane({ proj: CH.proj, place: CH.place, agent: CH.agent })); CH.ap++; }
    else toast(tr("窓は{0}つまでです。選んでいる窓で開きました", { 0: CHAT_MAX_PANES }), "warn");
  }
  const P = CH.panes[CH.ap]; chatStash(P); aiAutoSwitch.reset(P); delete P.allowAllConfirmation; P.cur = sid; P.msgs = []; chatUnstash(P);
  if (sid) Object.assign(P, chatSetOf(sid));
  chatSavePanes();
  const run = runOfSid(sid); if (run) {
    P.msgs = run.msgs;
    if (chatVisible()) {
      P.opening = true;
      render(false);
      chatPaintLog(CH.ap);
      delete P.opening;
      chatScroll();
    }
    return;
  }
  const ss = sid && chatSess(sid); if (ss && ss.running) toast(tr("この会話はデスクトップアプリなどで開いたまま動いています（読むだけ。続きはそちらで）"), "warn");
  if (sid) await chatReadHistory(P, sid, true);
  else if (chatVisible()) { render(false); chatScroll(CH.ap); }
}
function chatNotice(sid) {
  location.hash = "#/chat?" + new URLSearchParams({ session: sid });
}
function chatNoticeSession() {
  if (route() !== "chat") return null;
  const sid = new URLSearchParams(location.hash.split("?")[1]).get("session");
  if (sid) history.replaceState(history.state, "", "#/chat");
  return sid;
}
async function chatOpenNotice(sid) {
  if (CH.fetching) await CH.fetching.catch(() => {});
  await loadChat(!runOfSid(sid));
  if (route() !== "chat") return;
  await chatOpen(sid, false, true);
  if (route() !== "chat" || CH.cur !== sid) return;
  const log = chatLater.whole($(`.chat-log[data-pane="${CH.ap}"]`));
  if (!log) return;
  const items = [...log.children];
  const latest = items.slice(items.findLastIndex((el) => el.matches(".chat-msg.user")) + 1);
  const target = latest.findLast((el) => el.matches(".chat-approve.open"))
    || (!curRun() && latest.findLast((el) => el.matches(".chat-msg.ai, .readonly-note, .chat-tool.err")));
  if (target) chatScrollToMessage(log, target);
  else chatScroll(CH.ap);
}
// 送信待ち（返事の途中で送ったもの）。返事が終わったら、まとめて1通で送る
const chatQueueHtml = (i) => { const q = chatRuns().find((r) => r.msgs === CH.panes[i]?.msgs)?.queue || [];
  return q.map((x, k) => `<div class="chat-queued"><span class="chat-queued-tag">${tr("送信待ち")}</span><span class="chat-queued-t" title="${esc(x.text || tr("（画像）"))}">${esc(x.text || tr("（画像）"))}${x.imgs.length ? ` <small>${tr("画像")}${x.imgs.length}${tr("枚")}</small>` : ""}</span><button type="button" class="btn sm chat-queued-now" data-chat-sendnow data-pane="${i}" data-tip="${tr("今すぐ送る|今の返事を止めて、送信待ちをすぐ送ります")}">${tr("今すぐ送る")}</button>${closeBtn(`data-chat-unqueue="${k}" data-pane="${i}"`, { label: "取り消して入力欄に戻す" })}</div>`).join(""); };
function chatPaintQueue(i) { const b = $(`.chat-queue[data-pane="${i}"]`); if (b) b.innerHTML = chatQueueHtml(i); }
async function chatFlushQueue(run) {
  const q = run.queue; run.queue = [];
  const text = q.map((x) => x.text).filter(Boolean).join("\n\n"), imgs = q.flatMap((x) => x.imgs).slice(0, CHAT_IMG_MAX);
  // If the page closes during the POST, recover the text as a draft instead of sending it twice.
  try { if (!await chatOutbox.save(run, q, true)) return; }
  catch {
    chatQueueDraft(run, q);
    return;
  }
  // The conversation may no longer be open in any window: send it from a window that is never shown.
  let history = run.msgs;
  if (run.sid && !history?.length && !CH.panes.some(p => p.cur === run.sid)) {
    try { history = (await apiGet("/api/chat?session=" + encodeURIComponent(run.sid))).history; }
    catch { history = null; }
  }
  const pi = CH.panes.findIndex(p => run.sid && p.cur === run.sid);
  if (!run.sid || runOfSid(run.sid) || (pi < 0 && !history)) chatQueueDraft(run, q);
  else if (pi < 0) {
    const away = chatPane({ cur: run.sid, msgs: history, ...chatSetOf(run.sid),
      agent: chatSess(run.sid)?.agent || run.agent || "claude" });
    const result = await chatSend(text, undefined, imgs, true, null, away);
    if (!result) chatQueueDraft(run, q);
    else if (result.error) toast(tr("送信待ちの文は、その会話の入力欄に戻しました"), "err");
  } else {
    const prev = CH.ap; CH.ap = pi;
    const submitted = chatSend(text, undefined, imgs, true);
    if (prev !== pi && CH.panes[prev]) { CH.ap = prev; chatSavePanes(); if (chatVisible()) render(false); }
    if (!await submitted) chatQueueDraft(run, q);
  }
  await chatQueueSave(run);
}
document.addEventListener("click", (e) => {
  const n = e.target.closest?.("[data-chat-sendnow]"); if (!n) return;
  const run = chatRuns().find((r) => r.msgs === CH.panes[+n.dataset.pane]?.msgs); if (!run?.queue?.length) return;
  if (run.job.startsWith("pending:")) { toast(tr("返事を始めるところです。少し待ってからもう一度押してください")); return; }
  n.disabled = true; n.textContent = tr("止めています…");
  api("/api/chat", { action: "stop", job: run.job }).catch((err) => { n.disabled = false; n.textContent = tr("今すぐ送る"); toast(tr("止められませんでした: {error}", { error: err.message }), "err"); });
});   // 止まると返事が終わった扱いになり、送信待ちが送られる（chatFlushQueue）
document.addEventListener("click", async (e) => {
  const b = e.target.closest?.("[data-chat-unqueue]"); if (!b) return;
  const pi = +b.dataset.pane, P = CH.panes[pi], run = chatRuns().find((r) => r.msgs === P?.msgs); if (!run?.queue) return;
  const [x] = run.queue.splice(+b.dataset.chatUnqueue, 1); if (!x) return;
  const saved = chatQueueSave(run);
  const ta = chatTa(pi); if (ta) { ta.value = [ta.value, x.text].filter((part) => part.trim()).join("\n\n"); P.draft = ta.value; chatGrow(ta); ta.focus(); }
  P.imgs = [...(P.imgs || []), ...x.imgs].slice(0, CHAT_IMG_MAX); chatStash(P);
  await saved;
  chatPaintImgs(pi); chatPaintQueue(pi);
});
// 一番下へ（送信・会話を開いたとき）。下に付けて、以後は伸びても下に付いたまま（chat-scroll.js）
function chatScroll(i) { (i == null ? CH.panes.map((_, k) => k) : [i]).forEach((k) => { chatPinBottom(String(k)); const b = $(`.chat-log[data-pane="${k}"]`); if (b) b.scrollTop = b.scrollHeight; }); }
// fromQueue: 送信待ちを送るとき（今の入力欄・画像には触らない。返事が終わった直後なので、処理中の判定も飛ばす）
// away: a pane outside CH.panes, for a conversation that no window shows. Nothing on screen is touched for it.
async function chatSend(override, title, oimgs, fromQueue = false, welcome = null, away = null) {
  let ta = away ? null : chatTa(); const P = away || CH.panes[CH.ap];
  if (override == null) dictationFinish();
  if (override == null && attachBusy(P.files)) { toast(tr("ファイルを送っています。終わってから送信してください")); return; }
  if (override == null && ta && (secretScan(ta.value).length || secretMaybe(ta.value).length)) {   // ask first (secret-scan.js)
    const checked = await secretBeforeSend(ta.value, { vault: secMoveForChat });
    ta = chatTa();   // the screen may have been redrawn while the question was open
    if (checked == null || CH.panes[CH.ap] !== P || !ta) { ta?.focus(); return; }
    ta.value = P.draft = checked;
  }
  const typed = override ?? ta?.value ?? "";
  const files = override == null ? P.files : [];
  const note = attachNote(files);   // 添付したファイルは、場所を発言の最後に書き足す（chat-attach.js）
  const text = chatRedactKeys(typed.trim() ? typed + note : note.trimStart());
  const imgs = override == null ? (P.imgs || []) : (oimgs || []);
  if (!text && !imgs.length) return;
  if (override == null && !imgs.length && !files?.length && isIcsChatCommand(typed)) {
    P.draft = "";
    chatStash(P);
    if (ta) { ta.value = ""; chatGrow(ta); }
    return openIcsManager();
  }
  // この画面で返事を書いている途中なら、送信待ちに入れて、返事が終わったらすぐ送る（割り込み。返事を待たずに書いておける）
  const busyRun = away ? null : curRun();
  if (busyRun && override == null) {
    const entry = { text, imgs };
    (busyRun.queue ||= []).push(entry); P.imgs = []; P.files = []; P.draft = ""; chatStash(P);
    if (ta) { ta.value = ""; chatGrow(ta); }
    try { await chatOutbox.save(busyRun); }
    catch {
      const index = busyRun.queue.indexOf(entry);
      if (index >= 0) { busyRun.queue.splice(index, 1); chatQueueDraft(busyRun, [entry]); }
      toast(tr("送信待ちを保存できませんでした。"), "err");
    }
    chatPaintImgs(CH.ap); chatPaintQueue(CH.ap); return;
  }
  if (chatHistoryLoading(P)) { toast(tr("読み込み中…")); return; }
  if (!fromQueue && chatLocked()) { toast(tr("処理中です。終わってから送信できます（入力した文は残ります）")); return; }
  const msgs = P.msgs, sid = P.cur, agent = away ? P.agent : chatAgentId();
  const handoff = sid && chatNextAgent(P) ? { agent, note: P.next.note } : null;   // 別の AI を予約していれば、この発言から引き継ぐ
  const session = chatSess(sid);
  const activeSession = session?.active_session || session?.id;
  const ag = chatAgent(agent);
  if (agent !== "codex" && clIsCodex(agent) && (ag.id !== agent || !ag.ok)) {
    toast(tr("設定 → AI でこの Codex アカウントにログインしてください"), "err");
    return;
  }
  if (agent !== "claude" && clIsClaude(agent) && (ag.id !== agent || !ag.ok)) {
    toast(tr("設定 → AI でこの Claude Code アカウントにログインしてください"), "err");
    return;
  }
  const model = chatModelOptions(ag).some(([id]) => id === P.model) ? P.model : "";
  const effort = chatEffortOptions(ag, CHAT_EFFORT_LABEL).some(([id]) => id === P.effort) ? P.effort : "";
  const speed = chatSpeedOptions(ag, model).some(([id]) => id === P.speed) ? P.speed : "";
  const mode = chatMode(ag, welcome ? chatDefaultMode() : P.mode);
  delete P.autoPending;
  const switchGuard=aiAutoSwitch.guard(P,agent,mode,imgs);
  if (switchGuard===false) return toast("送信を止めました。利用枠と担当AIを確認してください。","warn");
  if (override == null) { P.imgs = []; P.files = []; }
  if (VOICE.on && VOICE.p === P) { VOICE.rec.onresult = null; VOICE.base = ""; voiceStop(); }  // 送った文が止めた後に戻らないように
  if (whisperOn(P)) whisperStop(true);
  const mark = handoff && { role: "handoff", agent, text: "", pending: true };   // サーバーが引き継ぎを登録したら、メモを入れる
  if (typeof chatAttention !== "undefined") chatAttention?.sent(sid);
  if (mark) msgs.push(mark);
  const outbound = { role: "user", text, imgs: imgs.map((x) => x.url) };
  msgs.push(outbound);
  if (typeof chatVisual !== "undefined") chatVisual.sent(sid || msgs, outbound);
  msgs.push({ role: "assistant", text: "", live: true, shown: chatTypeOn() ? 0 : null });
  if (override == null) { P.draft = ""; chatStash(P); }
  const pending = { job: "pending:" + ++chatPendingId, since: 0, sid, draftSlot: P.draftSlot, agent, msgs, started: Date.now(), phase: "start", title: session?.title || title || (!sid && P.title) || text.slice(0, 40), welcome,
    choice: { model: P.model, effort: P.effort, speed: P.speed, mode: P.mode } };
  if (!welcome && !away && typeof chatTools !== "undefined") chatTools.startSpeech?.(pending);
  CH.runs[pending.job] = pending; chatNavBadge();
  if (away) chatPaintSoft(); else { render(false); chatScroll(CH.ap); }
  try {
    const intro = !sid && !override && typeof screenChat !== "undefined" ? screenChat.intro(msgs) : "";
    const from = !sid && !welcome && typeof screenChat !== "undefined" && screenChat.holds(msgs) ? route() : undefined;
    const here = typeof screenChat !== "undefined" ? await screenChat.ready(msgs) : "";
    const body = { message: chatRedactKeys(intro + text + here), request_id: agent === "bridge-ai" ? aiRequestId() : undefined,
      session: sid || undefined, project: sid ? undefined : P.proj, cwd: !sid && P.place ? P.place : undefined,
      development: !welcome && P.development && chatDevelopmentAvailable(P, agent) ? true : undefined,
      model: model || undefined, effort: effort || undefined, service_tier: speed || undefined, mode, agent: !sid || handoff ? agent : undefined,
      active_session: activeSession, handoff_from: handoff ? activeSession : undefined, handoff_note: chatRedactKeys(handoff?.note) || undefined,
      title: sid ? undefined : chatRedactKeys(title || P.title), welcome: welcome || undefined,
      screen: typeof screenPoint !== "undefined" ? screenPoint.context(msgs) : undefined, from_screen: from,
      images: imgs.length ? imgs.map((x) => ({ media_type: x.media_type, data: x.data })) : undefined };
    if (switchGuard) body.auto_switch=switchGuard;
    if (pending.voiceFast) body.voice_fast = true;
    if (pending.voiceTicket) body.voice_ticket = pending.voiceTicket;
    const r = await claudePaygSend(() => P.submitChat ? P.submitChat(body) : api("/api/chat", body), { login: claudeBilling.login });
    if (typeof launcherActions !== "undefined") launcherActions.sent(msgs);
    const tracked = chatTrackRun(r.job, pending);
    const sender = CH.panes.find((x) => !x.cur && x.msgs === tracked.msgs);
    if (sender) { sender.job = r.job; chatSavePanes(); }   // a reload before the conversation has an ID finds this window again
    if (!away) chatReadNotify(sid);
    return r; }
  catch (e) {
    pending.readReply?.(null);
    delete CH.runs[pending.job];
    chatNavBadge();
    if (typeof screenChat !== "undefined") screenChat.unsent(msgs);
    msgs.splice(msgs.indexOf(outbound), 2);
    if (mark) msgs.splice(msgs.indexOf(mark), 1);
    msgs.push({ role: "error", text: e.message });
    const k = sid || P.draftSlot || "__new", pane = CH.panes.find((p) => p.cur === sid && (sid || p === P));
    const queued = pending.queue || [];
    const draft = [welcome ? "" : typed, ...queued.map((x) => x.text), pane ? pane.draft : CH.drafts[k]].filter(Boolean).join("\n\n");
    const restored = { cur: sid, draftSlot:P.draftSlot, draft, imgs: [...imgs, ...queued.flatMap((x) => x.imgs), ...(pane?.imgs || CHAT_IMGS[k] || [])],
      files: [...(files || []), ...(pane?.files || CHAT_FILES[k] || [])] };
    if (pane) Object.assign(pane, restored);
    chatStash(restored);
    if (queued.length) { pending.queue = []; chatQueueSave(pending); }
    if (sid) loadChat(true);
    if (chatVisible()) render(false);
    return {error: e.message};
  }
}
let chatPendingId = 0; // 同時に送っても、サーバーのジョブ ID を待つ間は別々に追跡する。
// ペイン・バックグラウンド・パックが、同じジョブのストリームを共有する。
function chatTrackRun(job, run) {
  if (CH.runs[job] === run) return run;
  if (run.job && CH.runs[run.job] === run) delete CH.runs[run.job];
  const existing = CH.runs[job];
  if (existing) {
    run.readReply?.(null);
    if (run.onDone) existing.onDone = run.onDone;
    if (run.queue?.length) {
      (existing.queue ||= []).push(...run.queue);
      existing.outboxId ||= run.outboxId;
      chatQueueSave(existing);
    }
    for (const p of CH.panes) if (p.msgs === run.msgs) p.msgs = existing.msgs;
    return existing;
  }
  run.job = job;
  CH.runs[job] = run;
  if (run.queue?.length) chatQueueSave(run);
  chatNavBadge();
  chatPoll(run);
  return run;
}
// 返事待ち: この PC の画面では SSE（/api/chat/stream）で届いた分をすぐ受け取る。つながらない・切れたら 0.5 秒ごとの問い合わせに戻る
const CHAT_STREAM_OK = ["localhost", "127.0.0.1"].includes(location.hostname) && !!window.ReadableStream;
let chatStreams = 0;   // ローカルの HTTP/1 接続を履歴・承認・一覧の取得にも残す
async function chatStream(run) {
  const job = run.job;
  try {
    const res = await fetch(`/api/chat/stream?job=${job}&since=${run.since}`, { cache: "no-store", headers: { "X-Focus": "1" } });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const reader = res.body.getReader(), dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const data = block.split("\n").filter((l) => l.startsWith("data: ")).map((l) => l.slice(6)).join("\n");
        if (!data) continue;
        if (run.job !== job || !CH.runs[job]) { reader.cancel().catch(() => {}); return; }
        const r = JSON.parse(data);
        chatApply(run, r);
        if (r.done) return;
      }
    }
  } catch {}
  if (run.job === job && CH.runs[job]) { run.noStream = true; chatPoll(run); }   // 途中で切れた（serve の再起動など）
}
async function chatJobStatus(job, since = 0) {
  const response = await fetch(`/api/chat?job=${encodeURIComponent(job)}&since=${since}`, { cache: "no-store", headers: { "X-Focus": "1" } });
  if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
  return response.json();
}
const chatJobUnavailable = error => error.status === 404 || error.status === 400;
async function chatPoll(run) {
  if (!CH.runs[run.job]) return;
  if (CHAT_STREAM_OK && !run.noStream && chatStreams < 4) {
    chatStreams++;
    try { return await chatStream(run); } finally { chatStreams--; }
  }
  let r;
  try { r = await chatJobStatus(run.job, run.since); }
  catch (error) {
    if (run.queue?.length && !chatJobUnavailable(error)) { setTimeout(() => chatPoll(run), 1500); return; }
    run.readReply?.(null);
    delete CH.runs[run.job]; chatNavBadge();
    if (run.queue?.length) { chatQueueDraft(run, run.queue); run.queue = []; chatQueueSave(run); }
    if (chatVisible()) render(false);
    return;
  }
  chatApply(run, r);
  if (!r.done) setTimeout(() => chatPoll(run), 500);
}
function chatApply(run, r) {
  const msgs = run.msgs;
  run.since = r.next;
  const live = () => { let m = msgs[msgs.length - 1]; if (!m || m.role !== "assistant" || !m.live) { m = { role: "assistant", text: "", live: true, shown: chatTypeOn() ? 0 : null }; msgs.push(m); } return m; };
  let changed = false;
  let approvalChanged = false;
  let approvalEvent = false;
  for (const e of r.events) {
    changed = true;
    chatPhase(run, e);  // 処理中の帯（chat-status.js）に出す「今やっていること」
    if (e.k === "init") {
      if (!run.sid) {
        run.sid = e.session;
        if (typeof launcherActions !== "undefined") launcherActions.status(msgs,"sent",run.sid);
        if (run.queue?.length) chatQueueSave(run);
        const pi = paneOfMsgs(msgs);
        if (pi >= 0) { chatPanelStarted(msgs, e.session); if (typeof chatTools !== "undefined") chatTools.started(CH.panes[pi], e.session); CH.panes[pi].cur = e.session; chatSavePanes(); }
        else if (run.choice) chatChoices.keep(run.sid, run.choice);   // its pane moved on before the conversation had an ID
        if (run.welcome) packWelcomeOpened(run.welcome, e.session);
        chatListSoon();
      }
      chatSetActive(run, e);
      const mark = msgs.findIndex((m) => m.role === "handoff" && m.pending && m.agent === e.agent);
      if (mark >= 0) msgs.splice(mark, 1);  // すでにその AI に切り替わっていたので、そのまま続けた
    }
    else if (e.k === "handoff") {
      const mark = msgs.findLast((x) => x.role === "handoff" && x.pending);
      if (mark && !e.reason) { mark.text = e.text; delete mark.pending; }
      else {   // 再読み込みで拾い直したとき（送った発言は、読み直した履歴に入っていない）
        const last = msgs.at(-1);
        if (last?.live && !last.text) msgs.pop();
        else if (last?.live) last.live = false;
        msgs.push({ role: "handoff", agent: e.agent, text: e.text, reason: e.reason });
        if (e.message != null && (!e.reason || run.replay)) msgs.push({ role: "user", text: e.message });
      }
      chatSetActive(run, e);
      if (chatVisible(paneOfMsgs(msgs))) render(false);
    }
    else if (e.k === "delta") { const m = live(); if (m.bid && m.bid !== e.id) { m.live = false; const n = live(); n.bid = e.id; n.text += e.text; } else { m.bid = e.id; m.text += e.text; } }
    else if (e.k === "text") {
      const m = msgs.findLast(x => x.bid === e.id) || live();
      m.bid = e.id;
      m.text = e.text;
      // A checklist at the end of a message is complete only when the full message arrives.
      if (chatSteps.parse(m.text).rows) m.live = false;
    }
    else if (e.k === "steps") {
      const last = msgs.at(-1);
      if (last?.live && !last.text) msgs.pop();
      else if (last?.live) last.live = false;
      msgs.push({ role: "steps", steps: e.steps });
    }
    else if (e.k === "skill_pick" || e.k === "compaction") {
      const last = msgs.at(-1);
      if (last?.live && !last.text) msgs.pop();
      else if (last?.live) last.live = false;
      msgs.push({ role: e.k, name: e.name, text: e.text });
    }
    else if (e.k === "tool") { const m = msgs[msgs.length - 1]; if (m && m.live && !m.text) msgs.pop(); else if (m) m.live = false; msgs.push({ role: "tool", name: e.name, text: e.text, ...(e.app ? { app: e.app } : {}), ...(e.doing ? { doing: e.doing } : {}), ...(e.say ? { say: e.say } : {}), ...(e.cmd ? { cmd: e.cmd } : {}), ...(e.sub ? { sub: e.sub } : {}), ...(e.path ? { path: e.path, add: e.add, del: e.del, hunks: e.hunks } : {}) }); }
    else if (e.k === "openai_key_form") msgs.push({ ...e, role: "openai_key_form" });
    else if (e.k === "image") {
      if (e.bid && msgs.some((m) => m.role === "image" && m.bid === e.bid)) continue;
      const last = msgs[msgs.length - 1];
      if (last?.role === "assistant" && last.live) {
        if (last.text) last.live = false; else msgs.pop();
      }
      msgs.push({ role: "image", bid: e.bid, paths: e.paths, app: e.app, doing: e.doing, file: e.file, at: e.at });
      if (msgs === CH.msgs) chatWatch.paint();
    }
    else if (e.k === "toolerr") msgs.push({ role: "toolerr", text: chatFailureText(e) });
    else if (e.k === "apps_ended") msgs.push({ role: "meta", text: tr("設定を変えて送ったため、裏の作業を止めました: {0}", { 0: e.names.join(tr("、")) }) });
    else if (e.k === "approve" || e.k === "approved") {
      approvalEvent = true;
      const wasWaiting = !!chatWaitingApproval(run);
      chatApproveEvent(msgs, run, e);
      if (wasWaiting !== !!chatWaitingApproval(run)) approvalChanged = true;
    }
    else if (e.k === "screen-web" || e.k === "screen" || e.k === "screen-inspect") { if (typeof chatScreenAct !== "undefined") chatScreenAct.event(run, e); }
    else if (e.k === "limit") setClaudeLimits(e.info);
    else if (e.k === "development") {
      if (e.commit) msgs.push({ role: "meta", text: tr("変更を保存しました（{0}）", { 0: e.commit }) });
      if (e.error) msgs.push({ role: "toolerr", text: tr("自動コミットを保留しました。{0}", { 0: e.error }) });
    }
    else if (e.k === "skill_feedback") msgs.push({ role:"skill_feedback", job:run.job, items:e.items });
    else if (e.k === "done") {
      if (typeof launcherActions !== "undefined") launcherActions.status(msgs,e.stopped ? "interrupted" : e.ok ? "review" : "failed",run.sid);
      const m = msgs[msgs.length - 1]; if (m && m.live && !m.text) msgs.pop();
      for (let k = msgs.length - 1; k >= 0; k--) if (msgs[k].role === "handoff" && msgs[k].pending) msgs.splice(k, 1);   // 引き継ぐ前に失敗した
      msgs.forEach((x) => (x.live = false));
      if (typeof chatVisual !== "undefined") chatVisual.finished(run, e);
      if (e.stopped) {
        run.stopped = true;
        msgs.push({ role: "meta", text: tr("返事を中断しました") });
      }
      else if (!e.ok) msgs.push({ role: "error", text: chatFailureText(e) || tr("失敗しました") });
      msgs.push({ role: "meta", text: `${e.ms ? Math.round(e.ms / 1000) + "秒" : ""}` });
    }
  }
  if (approvalChanged && !r.done) chatNavBadge();
  if (approvalEvent) { (COLUMN_FRAME ? window.parent : window).syncNotificationHistory?.(); approvalTray.paint(); }
  run.readReply?.(r);
  chatFollowEdits(run, r.events);
  if (r.done) {
    const usedAgent = run.agent || chatSess(run.sid)?.agent;
    if (clIsCodex(usedAgent)) codexChatLimits(usedAgent).stale = true;
    delete CH.runs[run.job];
    chatNavBadge(r.events.some(e => e.k === "done" && e.ok && !e.stopped));
    chatListSoon();
    if (typeof chatCacheRefresh === "function") chatCacheRefresh(run.sid);
    chatAfterDoneSoon();
    if (run.queue?.length) chatFlushQueue(run);
    else if (!run.onDone && typeof chatSuggestKick === "function") chatSuggestKick(run);   // 次に送りそうな一言（chat-suggest.js）
    const reading = chatVisible(paneOfMsgs(msgs));
    if (reading) chatReadNotify(run.sid);
    if (run.onDone) { if (run.sid && !reading) { CH.unread.add(run.sid); chatSaveUnread(); } run.onDone(run, msgs.some((m) => m.role === "error") || !!run.stopped); }
    else if (!reading) {
      const sid = run.sid;
      if (sid) { CH.unread.add(sid); chatSaveUnread(); }
      toast(tr("返事が届きました: {0}", { 0: (chatSess(sid)?.title || run.title || tr("会話")).slice(0, 30) }),
        "ok", sid ? { label: tr("開く"), lead: "", run: () => chatNotice(sid) } : null);
      orbChat.hint($("#packAiBtn"), $("#toast"));
    }
  }
  if (changed) chatTypeKick();
  chatStatusPaint();
  if (changed && chatVisible(paneOfMsgs(msgs))) { const pi = paneOfMsgs(msgs); chatPaintLog(pi); }   // 位置は chat-scroll.js が保つ
  // 窓に出している会話の返事が終わったときだけ描き直す。裏の会話なら、一覧の印だけを変える（画面を動かさない）
  const donePane = r.done ? paneOfMsgs(msgs) : -1;
  if ((r.done && donePane >= 0 && chatVisible(donePane)) || (approvalChanged && route() === "chat")) render(false);
  else if (r.done) chatPaintSoft();
  if (r.done && !run.stopped && typeof screenPoint !== "undefined") screenPoint.arrived(msgs);
}
// ================= チャットの画像添付（貼り付け・ドラッグ＆ドロップ・ボタン） =================
// 長い辺が 1568px を超える画像は縮小（Claude が読む上限の目安）。PNG はできるだけ PNG のまま（文字がにじまないように）
const CHAT_IMG_MAX = 5;
const chatImageButton = (url, index, draft = false) => `<button type="button" class="chat-img-zoom" ${draft ? `data-chat-image-preview="${index}" aria-haspopup="dialog"` : "data-img-zoom"} aria-label="${tr("添付画像 {0} を拡大", { 0: index + 1 })}" title="${tr("画像を拡大")}"><img src="${esc(url)}" alt=""></button>`;
const chatImgsHtml = (i) => (CH.panes[i]?.imgs || []).map((x, k) => `<span class="chat-thumb">${chatImageButton(x.url, k, true)}</span>`).join("")
  + attachChipsHtml(CH.panes[i]?.files, "data-chat-file-del");
function chatPaintImgs(i) { const b = $(`.chat-imgs[data-pane="${i}"]`); if (b) b.innerHTML = chatImgsHtml(i); }
document.addEventListener("click", (event) => {
  const button = event.target.closest?.(".chat-imgs [data-chat-image-preview]");
  if (!button) return;
  const pane = CH.panes[+button.closest(".chat-imgs").dataset.pane];
  const original = pane?.imgs[+button.dataset.chatImagePreview];
  if (!original) return;
  const focusAt = (pi, i) => $(`.chat-imgs[data-pane="${pi}"] [data-chat-image-preview="${i}"]`) || chatTa(pi);
  const getFocus = () => focusAt(CH.panes.indexOf(pane), pane.imgs.indexOf(original));
  const change = (edited) => {
    const pi = CH.panes.indexOf(pane), i = pane.imgs.indexOf(original);
    if (pi < 0 || i < 0) return false;
    if (edited) pane.imgs[i] = edited;
    else pane.imgs.splice(i, 1);
    chatPaintImgs(pi);
    return focusAt(pi, Math.min(i, pane.imgs.length - 1));
  };
  zoomImage(button.querySelector("img"), { attachment: original, getFocus, change });
});
function readAsDataURL(f) { return new Promise((ok, ng) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = ng; r.readAsDataURL(f); }); }
async function chatImgPrep(file) {
  if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) throw new Error(tr("{0}: PNG・JPEG・GIF・WebP だけ送れます", { 0: file.name || tr("画像") }));
  let url = await readAsDataURL(file);
  if (file.type !== "image/gif") {  // GIF は動きを残すためそのまま
    const img = await chatReadImage(url).catch(() => { throw new Error(tr("画像を読み込めませんでした")); });
    const k = Math.min(1, CHAT_IMAGE_MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
    if (k < 1 || chatImageBytes(url) > CHAT_IMAGE_MAX_BYTES) {
      const c = document.createElement("canvas"); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      url = c.toDataURL(file.type === "image/png" ? "image/png" : "image/jpeg", 0.9);
      if (chatImageBytes(url) > CHAT_IMAGE_MAX_BYTES) url = c.toDataURL("image/jpeg", 0.85);
    }
  }
  if (chatImageBytes(url) > CHAT_IMAGE_MAX_BYTES) throw new Error(tr("{0}: 大きすぎます（5MB まで）", { 0: file.name || tr("画像") }));
  return chatImageAttachment(url);
}
// 画像は画像として、それ以外（Word・PDF など）はファイルとして添付する（chat-attach.js）
async function chatAddImages(i, files) {
  const P = CH.panes[i]; if (!P || !files.length) return;
  const img = !chatAgent().images ? null : async (f) => {
    if ((P.imgs || []).length >= CHAT_IMG_MAX) { toast(tr("画像は1回に {0} 枚までです", { 0: CHAT_IMG_MAX }), "err"); return; }
    try { (P.imgs ||= []).push(await chatImgPrep(f)); } catch (err) { toast(err.message, "err"); }
  };
  await attachAdd(files, P.files ||= [], img, () => chatPaintImgs(i));
}
document.addEventListener("paste", (e) => {
  const ta = e.target.closest?.(".chat-input"); if (!ta) return;
  const files = [...(e.clipboardData?.items || [])].filter((x) => x.kind === "file").map((x) => x.getAsFile()).filter(Boolean);
  if (!files.length) return;
  e.preventDefault(); chatAddImages(+ta.dataset.pane, files);
});
document.addEventListener("dragover", (e) => { const m = e.target.closest?.(".chat-main"); if (!m || ![...(e.dataTransfer?.types || [])].includes("Files")) return; e.preventDefault(); m.classList.add("drop"); });
document.addEventListener("dragleave", (e) => { const m = e.target.closest?.(".chat-main"); if (m && !m.contains(e.relatedTarget)) m.classList.remove("drop"); });
document.addEventListener("drop", (e) => {
  const m = e.target.closest?.(".chat-main"); if (!m) return; m.classList.remove("drop");
  const files = [...(e.dataTransfer?.files || [])]; if (!files.length) return;
  e.preventDefault(); chatAddImages(+m.dataset.pane, files);
});
// ================= フォルダを入れる（登録した作業フォルダ・資料の場所を、入力欄にパスで書き込む） =================
// 送るとサーバーが、メッセージに書かれた登録済みのフォルダを --add-dir で渡す（会話のフォルダの外でも AI が読める）
// target: 書き込む先の入力欄の CSS セレクタ。images: 「画像を添付」も出す（文字列なら、その項目の属性。ノートは data-nb-attach）
// files: 画像のほかに Word・PDF などのファイルも添付できる（項目の名前を「ファイル・画像を添付」に）
function folderPickHtml(target, { compact = false, images = false, files = false } = {}) {
  const fs = D.folders || []; if (!fs.length && !images) return "";
  const grp = (role, h) => ({ h, items: fs.filter((f) => (f.role || "作業") === role).map((f) => ({ attrs: `data-folder-opt="${esc(target)}" data-path="${esc(f.path)}" data-name="${esc(folderLabel(f))}"`, name: folderLabel(f), note: cwdShort(f.path) })) });
  const groups = [
    { items: images ? [{ attrs: typeof images === "string" ? images : "data-chat-attach", name: files ? tr("ファイル・画像を添付") : tr("画像を添付"), note: files ? tr("Word・PDF・Excel など") : tr("1回に{0}枚まで", { 0: CHAT_IMG_MAX }) }] : [] },
    grp("作業", tr("作業フォルダの場所を入れる")), grp("資料", tr("資料の場所を入れる")),
  ];
  return pickHtml(compact
    ? { icon: "plus", label: files ? tr("ファイル・フォルダを追加") : images && fs.length ? tr("フォルダ・画像を追加") : images ? tr("画像を追加") : tr("フォルダを挿入"), cls: "chat-add", iconOnly: true, groups }
    : { icon: "folder", label: tr("フォルダ"), cls: "folder-pick", title: tr("登録したフォルダを選ぶと、入力欄にその場所が入ります。送ると AI がそのフォルダを読めます"), groups });
}
document.addEventListener("click", (e) => {
  const o = e.target.closest?.("[data-folder-opt]"); if (!o) return;
  chatPickClose();
  const ta = $(o.dataset.folderOpt); const name = o.dataset.name || ""; const path = o.dataset.path;
  if (!ta) return;
  const ins = `${name ? name + "（" : ""}${path}${name ? "）" : ""}`;
  const a = ta.selectionStart ?? ta.value.length, b = ta.selectionEnd ?? a, v = ta.value;
  const pre = a && !/\s$/.test(v.slice(0, a)) ? " " : "", post = b < v.length && !/^\s/.test(v.slice(b)) ? " " : "";
  ta.value = v.slice(0, a) + pre + ins + post + v.slice(b); const c = a + pre.length + ins.length + post.length;
  ta.focus(); ta.setSelectionRange(c, c); ta.dispatchEvent(new Event("input", { bubbles: true }));
});
function chatPickImages(i) { attachPick((fs) => chatAddImages(i, fs)); }

// ================= 作業開始（タスクから、その作業フォルダでチャットを始める） =================
// 開始: タスクの文脈（次の一手・再開メモ・要求・リンク・最近の log）を最初のメッセージにして送る。
// 終わり: Claude が ```bridge-worklog の JSON を1つ出す → 画面の「タスクに記録」で log・次の一手・再開メモに書く（Claude はデータを直接書かない）
const WL_RE = /```bridge-worklog\s*\n([\s\S]*?)```/;
function workPrompt(t) {
  const L = [], add = (h, v) => { if (v) L.push(`- ${h}: ${v}`); };
  L.push(`このタスクの作業を始めます。状況をつかんで、次の一手から一緒に進めてください。`, ``, `## タスク ${t.id}「${t.title}」`);
  add(tr("大枠"), t.project.name); add(tr("状態"), STATUS[t.status]); add(tr("期限"), t.dueD ? `${iso(t.dueD)}${t.due_time ? " " + t.due_time : ""}` : "");
  add(tr("見積（残り）"), t.estimate_h ? tr("{0}時間", { 0: t.estimate_h }) : ""); add(tr("次の一手"), t.next_action); add(tr("一緒に作業する人"), (t.people || []).join("、"));
  if (t.parent && BY_ID[t.parent]) add("親タスク", `${t.parent}「${BY_ID[t.parent].title}」`);
  if (t.kids?.length) add("子タスク", t.kids.map((k) => `${k.id}「${k.title}」(${STATUS[k.status]})`).join("、"));
  if (t.resume_note) L.push(``, `### 再開メモ（前回どこまで・次に何を考えるか）`, String(t.resume_note).trim());
  if ((t.requirements || []).length) L.push(``, `### 要求・条件`, ...t.requirements.map((r) => `- ${r}`));
  const ms = (t.milestones || []).filter((m) => !m.done); if (ms.length) L.push(``, `### 残りのマイルストーン`, ...ms.map((m) => `- ${m.date} ${m.title}`));
  const links = [...(t.links || []), ...(t.project.links || [])]; if (links.length) L.push(``, `### リンク`, ...links.slice(0, 12).map((x) => `- ${x.title}: ${x.url}`));
  const log = (t.log || []).slice(-6); if (log.length) L.push(``, `### 最近の進捗ログ`, ...log.map((x) => `- ${x.date} ${x.note}`));
  L.push(``, `## 進め方`, `- まず、上の状況とこのフォルダの資料（README・STATUS.yaml など）から、今日やることを短く提案してください。`,
    `- タスク管理のデータ（DayShirube のワークスペースの data/）は直接書き換えず、作業ログはワークスペースの自動記録の設定に従ってください。`,
    `- 私が「作業を終える」と言ったら、最後に次の形のブロックを1つだけ出してください（JSON。値は返答と同じ言語）:`,
    "```bridge-worklog", JSON.stringify({ task: t.id, log: "今日やったこと（1行）", next_action: "次にやる具体的な一手（15〜60分で着手できるもの）", resume_note: "再開メモ（前回どこまで・次に何を考えるか。2〜3行）" }, null, 1), "```");
  return L.join("\n");
}
const WORK_END = "作業を終えます。今日やったことを短くまとめて、最後に bridge-worklog のブロックを出してください。";
async function startWork(id) {
  const t = BY_ID[id]; if (!t) return;
  if (!SERVED) { toast(tr("作業開始は serve 経由（http://localhost:8765）で使えます"), "err"); return; }
  const place = D.initial_work?.tasks?.[id];
  if (place && (!chatFolders().some((f) => f.pid === t.project.id && f.path === place) ||
    (typeof START !== "undefined" && START.data?.available && !START.data.available.includes(place)))) {
    toast(tr("作業先が見つかりません。プロジェクトから選び直してください。"), "err");
    return;
  }
  if (!await taskAdvice.confirmStart(t)) return;
  // 進行中にする保存（出力の作り直しと控えで時間がかかる）は待たずに、すぐチャットを開く
  closeDrawer();
  const prompt = workPrompt({ ...t, status: t.status === "todo" ? "doing" : t.status });
  api("/api/task", { action: "work_start", id }).then((j) => apply(j.data, false))
    .catch((err) => toast(tr("進行中にできませんでした: {0}", { 0: err.message }), "err"));
  chatOpenNew({ proj: t.project.id, task: id, place }, prompt, `作業: ${id} ${t.title}`.slice(0, 60));
}
// 画面のボタンから新しい会話を始める。設定（preferences.ask_mode）が下書きなら入力欄に入れるまで、すぐ送るなら最初のメッセージを送る。
// 送るときは空いている窓を使い、無ければ窓を足す（最大まで）。それも無理なら選んでいる窓で
// imgs: 最初のメッセージに付ける画像（chatImgPrep の形）。画像を読めない AI のときは外して送る
// 断るのは、使う窓が動いているときだけ（選んでいる窓が動いていても、空いた窓・足した窓で始められる）
async function chatOpenNew(o, text, title, imgs) {
  // Wait for pane restoration before choosing a destination.
  const agent = CH.agent, origin = route();
  const ready = await chatWhenReady();
  const beside = screenChat.canRequest(o);
  if (beside && route() !== origin) return { error: tr("下書きを作れませんでした") };
  // Welcome sessions and task work keep their dedicated full chat flow.
  const send = CH.askMode === "send";
  if (!o.welcome && (!send || (ready && beside))) {
    let im = imgs || [];
    if (im.length && !chatAgent(chatNewAgentId()).images) { toast(tr("この AI は画像を読めないため、画像を外します"), "warn"); im = []; }
    const pane = await chatOpenDraft(typeof text === "function" ? text() : text, { images: im, proj: o.proj, place: o.place, task: o.task, title });
    if (!pane) return { error: tr("下書きを作れませんでした") };
    if (send && screenChat.holds(pane.msgs)) return chatSend();
    return { draft: true };
  }
  if (!await chatPanelCanSwitch()) return { error: tr("編集中の資料を閉じてから、会話を切り替えてください") };
  const paneBusy = (P) => chatRuns().some((r) => r.msgs === P.msgs) || !!(P.cur && chatSess(P.cur)?.running);
  let i = CH.panes.findIndex((x) => !x.cur && !x.msgs.length && !x.draft && !x.imgs?.length && !x.files?.length && !paneBusy(x));
  if (i < 0 && CH.panes.length < CHAT_MAX_PANES) i = CH.panes.length;
  if (i < 0) i = paneBusy(CH.panes[CH.ap]) ? CH.panes.findIndex(p => !paneBusy(p)) : CH.ap;
  if (i < 0) {
    const error = tr("チャットの窓（{0}つ）がどれも処理中です。どれかが終わるか、窓を1つ閉じてから始めてください", { 0: CHAT_MAX_PANES });
    if (!o.welcome) toast(error);
    return {error};
  }
  const old = CH.panes[i];
  if (old) chatStash(old);
  CH.panes[i] = chatPane({proj: o.proj || "", place: o.place || "", task: o.task || null, agent});
  if (o.welcome) {
    CH.panes[i].draftSlot = `pack-welcome:${D.root}:${o.welcome.id}:${o.welcome.installation}`;
    chatUnstash(CH.panes[i]);
  }
  CH.ap = i;
  chatSavePanes();
  location.hash = "#/chat";
  if (!ready) {
    const error = tr("チャットで動かせる AI の CLI が見つかりません（チャットの画面に入れ方を出しています）");
    if (!o.welcome) toast(error, "warn");
    return {error};
  }
  let im = imgs || [];
  if (im.length && !chatAgent(chatNewAgentId()).images) { toast(tr("この AI は画像を読めないため、画像を外して送ります"), "warn"); im = []; }
  return chatSend(typeof text === "function" ? text() : text, title, im, false, o.welcome);
}
// チャットの画面へ移らずに、裏で新しい会話を動かす（議事録の整理など）。終わったら onDone(run, failed)。会話はチャットの一覧に残る
async function chatRunBg(text, title, onDone) {
  if (!(await chatWhenReady())) { toast(tr("チャットで動かせる AI の CLI が見つかりません（チャットの画面に入れ方を出しています）"), "warn"); return false; }
  const run = { job: "pending:" + ++chatPendingId, since: 0, sid: null, msgs: [{ role: "user", text }], title, onDone };
  CH.runs[run.job] = run; chatNavBadge();
  try { const agent = chatNewAgentId();
    const r = await api("/api/chat", { message: text, request_id: agent === "bridge-ai" ? aiRequestId() : undefined, project: "", mode: "auto", agent, title });
    chatTrackRun(r.job, run); return true; }
  catch (e) { delete CH.runs[run.job]; chatNavBadge(); toast(tr("AI に頼めませんでした: {error}", { error: e.message }), "err"); return false; }
}
// AI の一覧（どれが使えるか）を読み終えるまで待つ。使える AI が無ければ false
async function chatWhenReady() {
  await loadChat(!CH.restored);
  await new Promise((ok) => requestAnimationFrame(() => ok()));   // 画面の切り替え（hashchange → render）を待つ
  return CH.restored && chatAnyOk();
}
// 1日の始まりと終わり: ワークスペース（data/ がある所）で /morning・/review を始める
const DAY_SKILL = {
  morning: { get text() { return tr("おはよう。朝の確認をお願いします（/morning）。今日の計画を見せて、変更点を確認してください。"); }, get title() { return tr("朝の確認"); } },
  review: { get text() { return tr("お疲れさま。棚卸をお願いします（/review）。今日の予定と実績を突き合わせて、翌営業日の計画を作ってください。"); }, get title() { return tr("棚卸"); } },
  weekly: { get text() { return tr("週報と KPT のふりかえりをお願いします（/weekly）。今週の週報を作って、一緒に振り返ってください。"); }, get title() { return tr("週報と KPT"); } },
};
function startDaySkill(k) {
  const x = DAY_SKILL[k]; if (!x) return;
  if (!SERVED) { toast(tr("チャットは serve 経由（http://localhost:8765）で使えます"), "err"); return; }
  chatOpenNew({ proj: "" }, x.text, `${x.title}（${md_(TODAY)}）`);
}
function chatEndWork() { if (!chatBusy()) chatSend(WORK_END); }
// タスクから始めていない会話の「タスクに記録」: 会話のフォルダの大枠（ワークスペースの会話なら全部）の終わっていないタスクを候補に渡し、
// 合うタスクの作業メモ（無ければ新しいタスクの案）を出してもらう。書くのは画面のボタン（作業開始からの会話と同じ）
function recordPrompt() {
  const pid = chatGroupOf(chatSess(CH.cur)?.cwd).pid;
  const open = TASKS.filter((t) => !["done", "dropped"].includes(t.status) && (!pid || t.project.id === pid)).slice(0, 40);
  const projs = pid ? PROJECTS.filter((p) => p.id === pid) : PROJECTS;   // タスクがまだ無い大枠も候補にする
  const p0 = pid || projs[0]?.id || "大枠のid";
  return [`この会話でやった作業を、DayShirube のタスクに記録します。会話をふりかえって、作業メモを1つ出してください。`, ``,
    `## 記録先の候補（終わっていないタスク）`, ...(open.length ? open.map((t) => `- ${t.id}「${t.title}」（${t.project.short || t.project.name}・${STATUS[t.status]}）`) : [`- （なし）`]), ``,
    `## 出し方`, `- 候補に合うタスクがあれば、その ID を task に入れてください。`,
    `- 合うものが無ければ、task は null にして、new_task に新しいタスクの案（大枠の id と、やったことが分かる短いタイトル）を入れてください。大枠: ${pid ? pid : projs.map((p) => `${p.id}（${p.short || p.name}）`).join("、") || "（会話から判断）"}`,
    `- タスク管理のデータ（DayShirube のワークスペースの data/）は直接書き換えないでください。記録は画面のボタンで行います。`,
    `- 最後に次の形のブロックを1つだけ出してください（JSON。値は返答と同じ言語）:`,
    "```bridge-worklog", JSON.stringify({ task: open[0]?.id || null, new_task: { project: p0, title: "新しいタスクのタイトル（task が null のときだけ）" }, log: "やったこと（1行）", next_action: "次にやる具体的な一手（15〜60分で着手できるもの）", resume_note: "再開メモ（どこまで進んだか・次に何を考えるか。2〜3行）" }, null, 1), "```"].join("\n");
}
function chatLearnSkill() {
  if (!CH.cur || chatLocked()) return;
  chatSend([tr("この会話を振り返り、次回にも使える手順をスキルに残したいです。"),
    tr("実際にうまくいった手順、つまずいた点、結果を確かめる方法を拾い、固有名詞や秘密の値を除いてください。"),
    tr("既存のスキルを確認し、該当すれば更新案を、なければ {0}/skills/ 用の新規案を出してください。", { 0: D.root }),
    tr("保存先と差分を見せてください。私が反映を頼んだら保存し、新規のスキルはワークスペースで使えるようにリンクも更新してください。")].join("\n"));
}
function chatRecord() { if (CH.cur && !chatBusy()) chatSend(recordPrompt()); }
const WL = {};  // 作業メモの控え（ボタンから参照）
function worklogCard(raw) {
  let w; try { w = JSON.parse(raw); } catch { return `<div class="readonly-note">${I.alert}<span>${tr("作業メモ（bridge-worklog）を読めませんでした")}</span></div>`; }
  const t = BY_ID[w.task]; const k = "w" + Object.keys(WL).length; WL[k] = w;
  // 合うタスクが無かったとき: 新しいタスクの案（大枠は実在するものだけ）
  const np = !t && w.new_task?.title ? (D.projects || []).find((p) => p.id === w.new_task.project) : null;
  if (np) return `<div class="wl-card"><div class="wl-h">${I.log}<b>${tr("作業メモ")}</b><span class="badge">${tr("新しいタスク")}</span><span class="sub">${esc(np.short || np.name)}・${esc(w.new_task.title)}</span></div>
    <dl>${w.log ? `<dt>${tr("やったこと")}</dt><dd>${esc(w.log)}</dd>` : ""}${w.next_action ? `<dt>${tr("次の一手")}</dt><dd>${esc(w.next_action)}</dd>` : ""}${w.resume_note ? `<dt>${tr("再開メモ")}</dt><dd>${esc(w.resume_note).replace(/\n/g, "<br>")}</dd>` : ""}</dl>
    ${SERVED ? `<div class="wl-act"><button class="btn primary sm" data-worklog="${k}">${I.plus}${tr("タスクを作って記録")}</button><span class="sub">${tr("「{0}」に進行中のタスクを足し、log・次の一手・再開メモを書きます", { 0: esc(np.short || np.name) })}</span></div>` : ""}</div>`;
  return `<div class="wl-card"><div class="wl-h">${I.log}<b>${tr("作業メモ")}</b>${t ? `<span class="task-id">${esc(w.task)}</span><span class="sub">${esc(t.title)}</span>` : `<span class="badge">${tr("{0} が見つかりません", { 0: esc(w.task || "?") })}</span>`}</div>
    <dl>${w.log ? `<dt>${tr("やったこと")}</dt><dd>${esc(w.log)}</dd>` : ""}${w.next_action ? `<dt>${tr("次の一手")}</dt><dd>${esc(w.next_action)}</dd>` : ""}${w.resume_note ? `<dt>${tr("再開メモ")}</dt><dd>${esc(w.resume_note).replace(/\n/g, "<br>")}</dd>` : ""}</dl>
    ${t && SERVED ? `<div class="wl-act"><button class="btn primary sm" data-worklog="${k}">${I.check}${tr("タスクに記録")}</button><span class="sub">${tr("log・次の一手・再開メモ・最終更新を書き換えます")}</span></div>` : ""}</div>`;
}
async function saveWorklog(k, btn) {
  const w = WL[k]; if (!w) return;
  btn.disabled = true;
  if (!BY_ID[w.task] && w.new_task?.title) {   // 新しいタスクを足してから記録する（足すのは1回だけ。記録に失敗して押し直したら、足したタスクに書く）
    try {
      if (!w.made) { const a = await api("/api/task", { action: "add", project: w.new_task.project, title: w.new_task.title, next_action: w.next_action || w.log }); w.made = a.result.id; }
      await api("/api/task", { action: "work_start", id: w.made });
      const j = await api("/api/task", { action: "work_log", id: w.made, log: w.log, next_action: w.next_action, resume_note: w.resume_note });
      apply(j.data, false); btn.innerHTML = I.check + tr("{0} に記録しました", { 0: esc(w.made) }); btn.classList.remove("primary");
      toast(tr("{0} を作って、作業を記録しました", { 0: w.made }), "ok", { label: tr("タスクを開く"), run: () => openTask(w.made) });
      if (typeof linkNowBlock === "function") linkNowBlock(w.made);
    } catch (err) { btn.disabled = false; toast(tr("記録できませんでした: {0}", { 0: err.message }), "err"); }
    return;
  }
  try { const j = await api("/api/task", { action: "work_log", id: w.task, log: w.log, next_action: w.next_action, resume_note: w.resume_note });
    apply(j.data, false); btn.innerHTML = I.check + "記録しました"; btn.classList.remove("primary");
    toast(tr("{0} に作業を記録しました", { 0: w.task }), "ok", { label: tr("元に戻す"), run: () => undoChange(j.result.undo) });
    if (typeof linkNowBlock === "function") linkNowBlock(w.task); }
  catch (err) { btn.disabled = false; toast(tr("記録できませんでした: {0}", { 0: err.message }), "err"); }
}
const CLAUDE_AUTH_ERROR = /authenticate|oauth|session expired|not logged|please run \/login|invalid api key/i;
function chatOpenAIKeyFormHtml(m) {
  if (m._formHtml) return m._formHtml;
  const title = tr("OpenAI API キーの発行先");
  const platform = `<a href="https://platform.openai.com/api-keys" target="_blank" rel="noopener noreferrer">${tr("OpenAI Platform で発行")} ↗</a>`;
  if (!m.html) return `<div class="readonly-note">${I.alert}<span>${tr("発行画面を読み込めませんでした")} ${platform}</span></div>`;
  // The official picker runs in an opaque origin. Give it the single read-only
  // result already fetched by Codex, with no connection back to the chat.
  const payload = JSON.stringify({ toolOutput: m.output, targets: m.targets }).replace(/</g, "\\u003c");
  const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";
  const src = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}">
    <style>.openai-platform-form .openai-platform-actions,
      .openai-platform-form .openai-platform-fine-print,
      .openai-platform-targets ~ * { display: none !important; }</style>
    <script>{
      const { toolOutput, targets } = ${payload};
      window.openai = Object.freeze({
        toolOutput,
        theme: matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
        locale: ${JSON.stringify(document.documentElement.lang === "en" ? "en" : "ja")},
        callTool: async (name) => {
          if (name !== "list_openai_api_key_targets") throw new Error("OpenAI Platform required");
          return { structuredContent: { organizations: targets } };
        }
      });
    }</script>${m.html.replace(/^\s*<!doctype html>/i, "")}`;
  m._formHtml = `<section class="card">
    <b>${title}</b>
    <iframe title="${esc(title)}" sandbox="allow-scripts" referrerpolicy="no-referrer"
      style="width:100%;height:520px;border:0" srcdoc="${esc(src)}"></iframe>
    <p class="sub">${tr("ここでは発行先を確認できます。キーの作成は OpenAI Platform で続けてください。")} ${platform}</p>
  </section>`;
  return m._formHtml;
}

function chatMsgHtml(m, cwd, agent, index, keepPlan = false, choices, mark) {
  if (m.role === "compaction") return `<div class="chat-meta">${tr("会話を圧縮しました")}</div>`;
  if (m.role === "handoff") return m.text ? `<details class="chat-handoff"><summary>${esc(chatHandoffTitle(m))}<small>${tr("伝えた流れを見る")}</small></summary><pre>${esc(m.text)}</pre></details>`
    : `<div class="chat-handoff"><b>${esc(chatHandoffTitle(m))}</b>${m.pending ? "<small>引き継ぎ中…</small>" : ""}</div>`;
  const uimgs = m.imgs || (m.img_paths || []).map(chatRawImage);   // 貼った画像。開き直した会話は控え（data/chat_logs/images/）から
  if (m.role === "user") return `<div class="chat-msg user" data-ct-msg="${index}"><div class="chat-bubble">${uimgs.length ? `<div class="chat-bimgs">${uimgs.map((url, k) => chatImageButton(url, k)).join("")}</div>` : m.nimg ? `<div class="chat-bnimg">${I.image}${tr("画像")} ${m.nimg}${tr("枚")}</div>` : ""}${chatUserHtml(m)}</div>${typeof chatTools !== "undefined" && m.text ? chatTools.userActions() : ""}</div>`;
  if (m.role === "image") return m._imageHtml ??= chatToolImagesHtml(m.paths);
  if (m.role === "tool" && m.say) return toolSayHtml(m, "chat-tool", I.target);
  if (m.role === "tool" || m.role === "skill_pick") return `<div class="chat-tool${m.role === "skill_pick" ? " chat-skill-pick" : ""}">${I.target}<b>${esc(toolLabel(m.name))}</b> <span>${esc(m.text || "")}</span></div>`;
  if (m.role === "approve") return chatApproveHtml(m);
  if (m.role === "openai_key_form") return chatOpenAIKeyFormHtml(m);
  if (m.role === "toolerr") return `<div class="chat-tool err">${I.alert}<span>${esc(m.text)}</span></div>`;
  if (m.role === "error") {
    if (m.event) m.text ??= chatFailureText(m.event) || tr("失敗しました");   // read back from the history
    if (clIsCodex(agent) && codexManagedPreferencesError(m.text)) {
      const restart = canRestartDayShirube() ? `<button type="button" class="btn sm" data-srv-restart>${tr("サーバーを再起動")}</button>` : "";
      return `<div class="readonly-note">${I.alert}<span>${tr("Codex が Mac の管理設定を読み込めませんでした")}</span>${restart}</div>`;
    }
    const loginHelp = clIsClaude(agent) && CLAUDE_AUTH_ERROR.test(m.text || "")
      ? ` <button type="button" class="btn sm" data-cl-setup="${esc(agent)}">${tr("CLI のログイン手順")}</button>`
      : "";
    return `<div class="readonly-note">${I.alert}<span>${esc(m.text)}</span>${loginHelp}</div>`;
  }
  if (m.role === "skill_feedback") return effectFeedback(m);
  if (m.role === "meta") return m.text ? `<div class="chat-meta">${esc(m.text)}</div>` : "";
  // A checklist is shown as the plan card, so only the words around it are left here.
  const typing = chatTyping(m), words = (text) => keepPlan ? text : chatSteps.strip(text, m.live || typing);
  const visible = chatReveal.textOf(m);
  if (!visible && m.text && !m.live) return "<div hidden></div>";
  const full = words(visible);
  const wl = !m.live && !typing && full && full.match(WL_RE);
  const body = m.live || typing ? chatReveal.source(typing ? words(visible.slice(0, m.shown)) : full, m)
    : wl ? full.replace(WL_RE, "").trim() : full;
  let html = "";
  if (body) {   // 出し終えた返事は、整えた HTML を覚えておく（流している返事の描き直しのたびに、全部を整え直さないように）
    const complete = !m.live && !typing;
    if (m._mdSrc !== body || m._mdComplete !== complete || m._mdCwd !== cwd) {
      m._md = chatReplyHtml(body, cwd, complete);
      m._mdSrc = body;
      m._mdComplete = complete;
      m._mdCwd = cwd;
    }
    html = chatDistinctChoices(m._md, choices);
    if (m._md && !html && !wl) return "<div hidden></div>";
    if (!complete) html = chatCaret(html);
  }
  return `<div class="chat-msg ai${m.live || typing ? " live" : ""}${mark ? " note" : ""}" data-ct-msg="${index}"><article class="md-body chat-md">${html || (full ? "" : `<span class="chat-typing" role="status" aria-label="${esc(tr("返信を作成中…"))}">${aiOrb(true)}</span>`)}</article>${wl ? worklogCard(wl[1]) : ""}${!typing && !m.live && full ? launchWork.proposal(full) : ""}${!mark && !typing && !m.live && full && typeof chatTools !== "undefined" ? chatTools.actions() : ""}</div>`;
}
// Reveal text in reading order and catch up as the buffer grows (chat-stream.js).
const chatTypeOn = () => !matchMedia("(prefers-reduced-motion: reduce)").matches;
const chatTyping = (m) => m.role === "assistant" && m.shown != null && m.shown < (m.text || "").length;
// 流している最中は、最後の段落の末尾にカーソル（点滅する縦棒）を置く
const chatCaret = (html) => { const c = `<span class="chat-caret" aria-hidden="true"></span>`; const k = html.search(/<\/(p|li|h[1-6]|blockquote)>\s*(<\/(ul|ol|tr|tbody|table|blockquote)>\s*)*$/); return k >= 0 ? html.slice(0, k) + c + html.slice(k) : html + c; };
let chatTypeT = 0;
// Every second frame: a plain 30 ms timer falls between frames, so the text would move in uneven steps. No frames come while hidden.
function chatTypeKick() { if (!chatTypeT) chatTypeT = setTimeout(() => document.hidden ? chatTypeTick() : requestAnimationFrame(chatTypeTick), 18); }
function chatTypeTick() {
  chatTypeT = 0; let more = false;
  CH.panes.forEach((P, i) => {
    let painted = false;
    for (const m of P.msgs || []) {
      if (m.role !== "assistant" || m.shown == null) continue;
      const n = (m.text || "").length;
      if (m.shown >= n) { if (!m.live) { m.shown = null; painted = true; } continue; }   // 出し終えて、返事も終わった → 普通の表示に戻す（作業メモのカードなど）
      m.shown = chatReveal.next(m.text, m.shown); painted = true; more = true;
    }
    if (!painted || !chatVisible(i)) return;
    chatPaintLog(i);   // 位置は chat-scroll.js が保つ
  });
  // 画面の外の会話（ほかのペイン・別の画面にいる間）は待たずに出し切る
  for (const r of Object.values(CH.runs)) if (paneOfMsgs(r.msgs) < 0) r.msgs.forEach((m) => { if (m.shown != null) m.shown = (m.text || "").length; });
  if (more || CH.panes.some((P) => (P.msgs || []).some((m) => m.shown != null))) chatTypeKick();
}
// ログの表示単位: 連続するツールの行は「ツール n回」の1つにまとめる（開くと一覧）
// 返事ごとに（次の自分の発言まで）、AI が作った・直したファイルをカードにまとめて、返事の最後に出す。押すと資料のビューアで開く
const CHAT_DOC_RE = /\.(md|markdown|html?|pdf|pptx|docx|drawio(?:\.svg)?|svg|png|jpe?g|gif|webp|tf|hcl|tftpl|tfvars|tfstate|sh|bash|ps1|bicep|py|ya?ml|json|[mc]?js|jsx|tsx?|s?css|go|java|kt|rb|rs|sql|xml|toml|ini|cfg|txt|vue|svelte|cs|c|h|cpp|php|csv)$/i;
const chatFilesOf = new WeakMap();   // msgs → turn → its changed files, as of the last paint
function chatFileRows(msgs, turn) {
  const files = chatFilesOf.get(msgs)?.get(turn);
  if (!files) return null;
  const rows = [...files.values()].map((f) => {
    const name = f.path.split("/").pop(), dir = f.path.replace(/\/[^/]*$/, "").replace(/^\/home\/[^/]+\/(projects\/)?/, "");
    const ext = (name.match(/\.([^.]+)$/) || [])[1] || "";
    const open = CHAT_DOC_RE.test(name);
    return `<div class="chat-file-row"><button type="button" class="chat-file${open ? "" : " na"}" ${open ? `data-doc="${esc(f.path)}"` : `data-copy="${esc(winPath(fileUrl(f.path)))}" data-copy-msg="${tr("パスをコピーしました")}"`} title="${esc(f.path)}${open ? "" : tr("（ここでは開けない形式。押すとパスをコピー）")}">
      <span class="chat-file-ic">${esc(ext.slice(0, 4).toUpperCase() || "FILE")}</span><span class="chat-file-t"><b>${esc(name)}</b><small>${esc(dir)}</small></span><span class="chat-file-k ${f.made ? "made" : ""}">${f.made ? tr("作成") : tr("編集")}</span>${open ? `<span class="chat-file-go">${I.expand}${tr("開く")}</span>` : ""}</button><button type="button" class="chat-file-diff" data-chat-diff="${esc(f.path)}" title="${tr("この会話で直す前 → 今の差分（1回ごとにも切り替えられる）")}">±<span>${tr("差分")}</span></button></div>`;
  });
  return `<div class="chat-files-list">${rows.join("")}</div>`;
}
const chatFilesHtml = (files, key, turn) => `<details class="chat-files" data-detail-key="${esc(key)}" data-chat-rows="files:${turn}"><summary class="chat-files-h">${I.file}<b>${tr("変更ファイル")}</b><span class="count">${files.size}</span><span class="chat-files-chevron">${I.right}</span></summary></details>`;
const chatToolGroup = (msgs, first) => { let k = first; while (msgs[k]?.role === "tool" && !isChatBrowserTool(msgs[k])) k++; return msgs.slice(first, k); };
// The rows of the tool calls that start at message `first`. While they run (cur), the last one is marked.
function chatToolRows(msgs, first, cur = false) {
  const grp = chatToolGroup(msgs, first);
  return grp.map((m, i) => {
    const now = cur && i === grp.length - 1 ? " cur" : "", sub = m.sub ? `<em class="chat-tool-ag" title="${tr("サブエージェント")}">${esc(m.sub)}</em>` : "";
    if (m.say) return toolSayHtml(m, `chat-tool${now}`, sub);
    // ファイルを直したツールは「+増えた行 −減った行」を出し、押すとその場で小さな差分（chat-doc.js の chatMiniDiff）
    if (m.hunks?.length) return `<details class="chat-tool chat-edit" data-chat-rows="diff:${first + i}"><summary>${sub}<b>${esc(m.name)}</b> <span>${esc(m.text || "")}</span>${chatLnHtml(m.add, m.del)}</summary></details>`;
    return `<div class="chat-tool${now}">${sub}<b>${esc(toolLabel(m.name))}</b> <span>${esc(m.text || "")}</span></div>`;
  }).join("");
}
function chatItems(msgs, cwd, agent, sid, before = 0) {   // before: older messages only get their place (chat-later.js)
  const out = [], put = (html, k = -1, more) => out.push({ html, k, mark: marks[k], ...more });   // rows, folded at the end (chat-progress.js)
  const marks = chatProgress.marks(msgs, !!chatRunOfMsgs(msgs), (m) => chatSteps.strip(chatReveal.textOf(m), m.live).replace(WL_RE, ""));
  let files = new Map(), turn = 0;
  const changed = new Map();
  chatFilesOf.set(msgs, changed);
  const choices = new Set();
  let owner = -1, slot = -1, plan;
  const finishPlan = (running, end = msgs.length) => {
    if (plan?.length && owner >= 0) out.splice(slot, 0, { html: chatSteps.card(plan, running, msgs[owner], owner, chatSteps.untracked(msgs.slice(owner + 1, end))) });
    plan = null;
  };
  const tail = chatRunOfMsgs(msgs) ? msgs.length - (msgs[msgs.length - 1]?.live && !msgs[msgs.length - 1].text ? 1 : 0) : -1;  // 応答中なら、末尾のツールのまとまりは開いて、最後の1件を「実行中」に
  const flush = () => { if (files.size) { changed.set(turn, files); put(chatFilesHtml(files, `files:${sid || ""}:${turn}`, turn)); } files = new Map(); };
  for (let k = 0; k < msgs.length; k++) {
    if (msgs[k].role === "user" || msgs[k].role === "handoff") { flush(); choices.clear(); turn = k + 1; }
    if (msgs[k].role === "user") {
      finishPlan(false, k);
      owner = k;
      slot = out.length + 1;
    }
    if (chatSteps.draft(msgs[k])) continue;
    const snapshot = chatSteps.read(msgs[k]);
    if (snapshot && owner >= 0) {
      plan = snapshot;
      if (msgs[k].role === "steps" || !chatSteps.strip(msgs[k].text, msgs[k].live)) continue;   // words around the list stay as a message
    }
    if (msgs[k].role === "steps") continue;
    const browser = chatBrowserRow(msgs, k, tail, I.globe, "chat-tools", "chat-tool");
    if (browser) {
      if (browser.html) put(browser.html, k, { n: msgs.slice(k, browser.next).filter(isChatBrowserTool).length });
      k = browser.next - 1;
      continue;
    }
    if (msgs[k].role !== "tool") {
      const html = k < before && chatLater.words(msgs[k]) ? chatLater.EMPTY : chatMsgHtml(msgs[k], cwd, agent, k, owner < 0, choices, marks[k]);
      if (html) put(html, k, { note: msgs[k].role === "assistant" });   // 空の所要時間など、DOM に出ない項目は数えない
      continue;
    }
    const first = k, grp = chatToolGroup(msgs, first);
    k += grp.length;
    const cur = k === tail; k--;
    for (const m of grp) {
      const p = m.path;
      if (!p) continue;
      if (m.name === "Delete") { files.delete(p); continue; }
      const f = files.get(p) || { path: p, made: false }; f.made ||= m.name === "Write" && !files.has(p); files.set(p, f);
    }
    const cnt = {}; grp.forEach((m) => (cnt[m.name] = (cnt[m.name] || 0) + 1));
    // Only a running group is open from the start. The rows of the others are made when they open (chat-folds.js).
    const sumA = grp.reduce((x, m) => x + (m.add || 0), 0), sumD = grp.reduce((x, m) => x + (m.del || 0), 0);
    put(`<details class="chat-tools${cur ? " live" : ""}"${cur ? " open" : ` data-chat-rows="tools:${first}"`}><summary>${I.target}<span>${tr("{0} {1}回", { 0: tr("ツール"), 1: grp.length })}</span><small>${esc(Object.entries(cnt).map(([n, c]) => c > 1 ? `${toolLabel(n)}×${c}` : toolLabel(n)).join("・"))}</small>${chatLnHtml(sumA, sumD)}</summary>${cur ? chatToolRows(msgs, first, true) : ""}</details>`, first, { n: grp.length });
  }
  flush();
  finishPlan(tail >= 0);
  return chatProgress.fold(out, { key: sid || "", cls: "chat-tools", icon: I.target });
}
const chatPaneItems = (pane) => chatItems(pane.msgs, chatCwd(pane), chatSess(pane.cur)?.agent || pane.agent, pane.cur, chatLater.held(pane));
function chatLogHtml(pane) {
  if (typeof chpLoadVisual === "function") chpLoadVisual();
  if (pane.opening) { pane.renderedItems = []; return chatLater.EMPTY; }   // chatPaintLog draws the rows, the last ones first
  // A new log element starts from renderedItems, so rows that did not change are not repainted.
  // This HTML may never be mounted (chatPaintSoft only compares it), so first pin what the current log really shows.
  const log = $(`.chat-log[data-pane="${CH.panes.indexOf(pane)}"]`);
  if (log) log._items ??= pane.renderedItems || [];
  pane.renderedItems = pane.msgs.length ? chatPaneItems(pane) : [];
  return pane.renderedItems.length ? pane.renderedItems.join("") : chatLogPlaceholder(pane);
}
const chatLogPlaceholder = (pane) => chatHistoryLoading(pane)
  ? loadingChat("chat-empty")
  : chatEmpty();
// Flash the waiting orb once as the first words of a reply replace it (as the phone app does).
// The reply text waits beside it (.orb-handoff) and slides back once it has gone.
function chatOrbFlash(orb, log) {
  const r = orb.getBoundingClientRect();
  if (!r.width || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const ghost = orb.cloneNode(true);
  ghost.classList.remove("live"); ghost.classList.add("ai-orb-flash");
  Object.assign(ghost.style, { left: r.left + "px", top: r.top + "px" }); ghost.style.setProperty("--size", r.width + "px");
  document.body.appendChild(ghost);
  log.classList.add("orb-handoff");
  ghost.animate([
    { transform: "scale(1)", opacity: 1 },
    { transform: "scale(1.3)", filter: "drop-shadow(0 0 10px #7d9fffcc)", opacity: 1, offset: .3 },
    { transform: "scale(.6)", opacity: 0 },
  ], { duration: 850, easing: "ease-in-out" }).finished.finally(() => { ghost.remove(); log.classList.remove("orb-handoff"); });
}
// 変わった単位だけ差し替える（全体を書き換えると、ちらつき・スクロールの飛び・開いた「ツール」が閉じるため）
function chatPaintLog(i) {
  const b = $(`.chat-log[data-pane="${i}"]`); if (!b) return; const pane = CH.panes[i], m = pane?.msgs || [];
  if (!m.length) {   // repaint only on change so the orb's animation does not restart
    const h = chatLogPlaceholder(pane);
    if (b._placeholder !== h) { b.innerHTML = h; b._placeholder = h; }
    b._items = []; return;
  }
  b._placeholder = null;
  const steps = chatSteps.capture(b);   // plan cards before this paint, to animate what changed
  const prev = b._items || pane.renderedItems || [];
  if (!prev.length) chatLater.hold(pane);
  const items = chatPaneItems(pane);   // ツールのまとまりは、実行中は開き、終わったら畳む（それ以外は開閉を保つ）
  const openFiles = new Set($$(".chat-files[open], .chat-progress[open]", b).map(detailKey));
  const live = !!chatRunOfMsgs(m);   // rise in only what a running reply appends, not history loads or session switches
  let entering = 0;
  const chatEnter = (el) => { el.classList.add("chat-enter"); el.style.setProperty("--i", entering++); el.addEventListener("animationend", () => el.classList.remove("chat-enter"), { once: true }); };
  if (b.children.length !== prev.length || items.length < prev.length) {   // fewer rows: a finished reply folded its progress
    const reading = items.length < prev.length && chatReadingMessage(b);
    // ログ全体を描き直すときは、開いていた履歴を先に戻してからスクロール位置を戻す。
    const top = b.scrollTop;
    const kept = chatFolds.capture(b);
    const later = prev.length ? 0 : chatLater.from(items);   // opening a conversation
    chatPaintWithVideo(b, chatLater.html(items, later));
    $$(".chat-files, .chat-progress", b).forEach((d) => { if (openFiles.has(detailKey(d))) d.open = true; });
    chatFolds.restore(b, kept);
    chatFolds.fillOpen(b);
    b.scrollTop = top;
    if (reading) chatKeepReading(b, reading);
    if (live && !pane.opening && items.length > prev.length && prev.slice(0, -1).every((h, k) => h === items[k])) [...b.children].slice(prev.length).forEach(chatEnter);
    b._items = items;
    chatLater.start(b, later);
    chatLiveRow.mark(b);
    chatSteps.animate(b, steps);
    return;
  }
  items.forEach((h, k) => {
    if (h === prev[k] || k < chatLater.left(b)) return;
    const tpl = document.createElement("template"); tpl.innerHTML = h; const node = tpl.content.firstElementChild;
    const old = b.children[k];
    if (!node) return;
    if (chatLiveRow.patch(old, node)) { motionTextTail(b._tail ||= {}, k, old.querySelector(".chat-md")); return; }
    if (node.matches(".chat-files, .chat-progress")) node.open = openFiles.has(detailKey(node));
    else if (node.matches(".chat-browser-activity")) node.open = !!old?.matches(".chat-browser-activity[open]");
    else if (old?.tagName === "DETAILS" && node.tagName === "DETAILS" && !old.matches(".chat-files, .chat-progress"))
      node.open = node.classList.contains("live") || (!old.classList.contains("live") && old.open);
    const kept = old?.matches(".chat-tools") && node.matches(".chat-tools") ? chatFolds.capture(old) : [];   // rows are only appended, so an opened one keeps its place
    const orb = old?.querySelector(".chat-typing .ai-orb");
    if (orb && !node.querySelector(".chat-typing")) chatOrbFlash(orb, b);   // the reply has arrived
    if (old) chatReplaceRow(old, node); else { b.appendChild(node); cpvRestore(node); if (live) chatEnter(node); }
    if (node.matches("details")) chatFolds.restore(node, kept);
    if (node.matches(".chat-msg.ai.live")) motionTextTail(b._tail ||= {}, k, node.querySelector(".chat-md"));   // newly typed characters fade in (motion.js)
  });
  chatFolds.fillOpen(b);
  b._items = items;
  chatLiveRow.mark(b);
  chatSteps.animate(b, steps);
}
const CHAT_EMPTY_NOTE = {
  "bridge-ai": "招待済みPCでは、個人のAPIキーなしでクラウドに質問できます。Codex（APIキー）にログイン済みの場合は、本人の契約で作業します。",
  "codex-api": "OpenAI の API キーで Codex を動かします（従量課金）。",
  antigravity: "Antigravity では画像を添付できません。",
};
const CHAT_SUGGESTIONS = [
  "今日の予定を見て、何から始めるか教えて",
  "メールの返事を一緒に考えて",
  "貼り付けた文章を短くまとめて",
  "やることを書き出すのを手伝って",
];
function chatEmpty() {
  const note = CHAT_EMPTY_NOTE[chatAgent().id];
  return `<div class="chat-empty">
    ${aiOrb(true)}
    <b>${tr("何から始めますか？")}</b>
    <span>${tr("予定やタスクについて相談できます。候補を押すと、入力欄に入ります。")}</span>
    <div class="chat-sugg">${CHAT_SUGGESTIONS.map((prompt) => tr(prompt)).map((prompt) => `<button type="button" class="chip" data-chat-sugg="${esc(prompt)}">${esc(prompt)}</button>`).join("")}</div>
    ${typeof chatTools !== "undefined" ? chatTools.starters() : ""}
    ${note ? `<span>${esc(tr(note))}</span>` : ""}
    ${typeof startHint === "function" ? startHint() : ""}
  </div>`;
}
// Plan usage is reported per window. A previous window's snapshot expires at reset.
const LIM_LABELS = { five_hour: "5時間", seven_day: "7日間", seven_day_overage_included: "Fable 7日" };
const LIM_NOTES = { seven_day_overage_included: "Fable 用の別枠（Fable を使ったときだけ届くので、Fable で話すたびに更新）" };
const CHAT_LIMITS = { claudeBusy: false, claudeAutoAt: 0, codex: new Map() };
function codexChatLimits(agent) {
  if (!CHAT_LIMITS.codex.has(agent)) CHAT_LIMITS.codex.set(agent, { stale: true, busy: false, error: false, limits: null });
  return CHAT_LIMITS.codex.get(agent);
}
// リセットまでの残り（あと 2時間13分・あと 4日3時間）
const limUntil = (sec) => { const m = Math.max(1, Math.round((sec - Date.now() / 1000) / 60)); const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  return tr("あと {0}", { 0: (d ? [tr("{0}日", { 0: d, count: d }), h && tr("{0}時間", { 0: h })] : [h && tr("{0}時間", { 0: h }), (mm || !h) && tr("{0}分", { 0: mm })]).filter(Boolean).join(uiLanguage === "ja" ? "" : " ") }); };
function limitMeter(L, showRefresh = true) {
  if (!L?.unifiedWindows) return "";
  const w = L.unifiedWindows, now = Date.now() / 1000;
  const keys = ["five_hour", "seven_day", "seven_day_overage_included", ...Object.keys(w).filter((k) => !LIM_LABELS[k])];
  const row = (k) => { const x = w[k]; if (!x) return ""; const label = tr(LIM_LABELS[k] || k); const reset = x.resetsAt && x.resetsAt <= now;
    const pct = Number.isFinite(x.utilization) ? Math.round(x.utilization * 100) : null;
    const blocked = !reset && x.status === "rejected";
    const cls = reset ? "reset" : blocked || pct >= 90 ? "crit" : pct >= 70 ? "warn" : "";
    const rs = x.resetsAt ? new Date(x.resetsAt * 1000) : null; const rsT = rs ? `${mdw(rs)} ${fmtHM(rs.getHours() * 60 + rs.getMinutes())}` : "";
    const usage = pct == null ? "—" : `${pct}%`;
    const status = reset ? tr("リセット後の記録待ち") : blocked ? tr("上限に到達") : usage;
    const tip = [label, status, rsT && !reset ? tr("{0} に枠がリセットされます。", { 0: rsT }) : "", tr("{0}に取得", { 0: agoText(x.at || L.at) }), LIM_NOTES[k]].filter(Boolean).join(" · ");
    const remaining = reset ? tr("更新待ち") : x.resetsAt ? limUntil(x.resetsAt) : blocked ? tr("上限に到達") : "";
    return `<div class="lim ${cls}" title="${esc(tip)}"><span>${esc(label)}</span>${barLine(reset ? 0 : pct, { tone: cls })}<b>${reset ? "—" : usage}</b><small class="lim-rs">${esc(remaining)}</small></div>`; };
  return `<div class="lims">${keys.map(row).join("")}<div class="lim-foot"><span>${tr("{0}に取得", { 0: esc(agoText(L.at)) })}</span>${showRefresh ? chatLimitRefreshButton("claude") : ""}</div></div>`;
}
function chatLimitRefreshButton(agent) {
  const codex = clIsCodex(agent), busy = codex ? codexChatLimits(agent).busy : CHAT_LIMITS.claudeBusy;
  const hint = codex ? tr("この PC の Codex の使用量の記録を読み直す") : tr("使用量を取り直す（Haiku に一言だけ聞く）");
  return iconBtn(busy ? '<span class="motion-spinner" aria-hidden="true"></span>' : I.refresh, busy ? tr("取得中…") : tr("更新"), `data-lim-refresh="${agent}"${busy ? " disabled" : ""}`, { cls: "sm lim-refresh", tip: busy ? "" : hint });
}
function setClaudeLimits(limits) {
  CH.limits = limits;
  if (CL.cache.claude) CL.cache.claude.limits = limits;
  claudeBilling.paint();
}
async function refreshClaudeLimits(auto = false) {   // auto: チャットを開いたときの自動の取り直し。失敗しても知らせない（ログインしていない など）
  if (CHAT_LIMITS.claudeBusy || !SERVED) return;
  CHAT_LIMITS.claudeBusy = true;
  if (route() === "claude") render(false); else chatPaintLimits();
  try { const r = await api("/api/chat", { action: "limits" }); setClaudeLimits(r.limits); }
  catch (ex) { if (!auto) toast(tr("使用量を取得できませんでした")); }
  finally { CHAT_LIMITS.claudeBusy = false; if (route() === "claude") render(false); else chatPaintLimits(); }
}
async function refreshCodexLimits(agent = "codex") {
  const state = codexChatLimits(agent);
  if (state.busy || !SERVED) return;
  state.busy = true;
  state.stale = false;
  state.error = false;
  try {
    const query = new URLSearchParams({ limits: "codex" });
    if (agent !== "codex") query.set("agent", agent);
    state.limits = (await apiGet("/api/chat?" + query)).limits;
  } catch { state.error = true; }
  finally { state.busy = false; chatPaintLimits(); }
}
function chatLimitsHtml() {
  if (!CH.list) return "";
  const agent = chatAgentId();
  const codex = clIsCodex(agent);
  if (agent !== "claude" && !codex) return "";
  const state = codex ? codexChatLimits(agent) : null;
  if (state?.stale) refreshCodexLimits(agent);
  const label = codex ? chatAgent(agent).label : "Claude";
  const now = Date.now(), hour = 3600e3;
  const payg = codex ? state.limits?.billing === "api" : CH.limits?.billing === "api";
  if (payg && !codex) return claudeBilling.side();
  if (payg) return `<div class="chat-limit-head"><b>${tr("{0} の使用量", { 0: esc(label) })}</b></div>
    <div class="sub">${tr("API キー（従量課金）なのでプランの枠はありません。代金の目安は AI エージェントタブで見られます。")}</div>`;
  if (agent === "claude" && CH.cli && now - CHAT_LIMITS.claudeAutoAt > hour &&
      (!CH.limits?.at || now - new Date(CH.limits.at).getTime() > hour)) {
    CHAT_LIMITS.claudeAutoAt = now;
    setTimeout(() => {
      if (chatVisible() && chatAgentId() === "claude") refreshClaudeLimits(true);
      else CHAT_LIMITS.claudeAutoAt = 0;
    });
  }
  const busy = codex ? state.busy : CHAT_LIMITS.claudeBusy;
  const meter = codex ? (state.limits && codexLimitMeter(state.limits)) : limitMeter(CH.limits, false);
  const error = codex && state.error;
  return `<div class="chat-limit-head"><b>${tr("{0} の使用量", { 0: esc(label) })}</b>${chatLimitRefreshButton(agent)}</div>
    ${meter || `<div class="sub">${busy ? tr("確認しています…") : error ? tr("記録を読み込めませんでした") : tr("使用量の記録なし")}</div>`}`;
}
function chatPaintLimits() {
  const foot = $(".chat-side-foot");
  if (foot) foot.innerHTML = chatLimitsHtml();
  claudeBilling.paint();
}
document.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-lim-refresh]");
  if (!btn) return;
  if (clIsCodex(btn.dataset.limRefresh)) { refreshCodexLimits(btn.dataset.limRefresh); chatPaintLimits(); }
  else refreshClaudeLimits();
});
const codexChatSettings = new Map();

function chatCodexFolder(key) {
  let entry = codexChatSettings.get(key);
  if (!entry) {
    entry = { settings: null, retryAt: 0 };
    codexChatSettings.set(key, entry);
  }
  if (Date.now() >= entry.retryAt) {
    entry.retryAt = Infinity;
    apiGet("/api/codex/folder?" + key)
      .then((settings) => {
        if (!settings) return;
        if (settings.models?.length) entry.retryAt = Date.now() + 5 * 60_000;
        if (settings.models?.length || settings.folder_error || settings.auth === "signed_out" ||
            settings.auth === "unavailable" || !entry.settings?.models?.length) entry.settings = settings;
        if (chatVisible()) chatPaintSoft();   // a new list of models must not draw the whole conversation again
        else if (route() === "settings" && setTab() === "ai") render(false);
        if (route() === "bots") botPaintChatControls(botsCur());
      })
      .catch(() => {})
      .finally(() => { if (entry.retryAt === Infinity) entry.retryAt = Date.now() + 60_000; });
  }
  return entry.settings;
}

function chatModelOptions(agent, key = new URLSearchParams(CH.cur ? { session: CH.cur } : { project: CH.proj || "", ...(CH.proj && CH.place ? { folder: CH.place } : {}) }).toString(), extraModel) {
  const settings = agent.id === "codex" && agent.ok ? chatCodexFolder(key) : null;
  const models = new Map(agent.models);
  for (const [id, label] of settings?.models || []) {
    if ((label && label !== id) || !models.has(id)) models.set(id, label);
  }
  if (extraModel && !models.has(extraModel)) models.set(extraModel, extraModel);
  const chosen = agent.chat_defaults?.model || settings?.model || agent.default_model;
  if (chosen && !models.has(chosen)) models.set(chosen, chosen);
  const options = [...models].map(([id, label]) => [id, chatPickShort(chatModelLabel(id, label))]);
  return chatDefaultOptions(options, chosen, agent.id === "bridge-ai" ? "自動で選ぶ" : "既定");
}

// 依頼で作った子の会話（parent）を、同じまとまりにいる親のすぐ下に並べる。親が見えないときは普通に並べる
function chatNestChildren(items) {
  const ids = new Set(items.map((x) => x.id));
  const kids = new Map();
  for (const x of items) if (x.parent && x.parent !== x.id && ids.has(x.parent)) {
    if (!kids.has(x.parent)) kids.set(x.parent, []);
    kids.get(x.parent).push(x);
  }
  const out = [];
  const seen = new Set();
  const add = (x, nested = false) => {
    if (seen.has(x.id)) return;
    seen.add(x.id);
    out.push(nested ? { ...x, nested: true } : x);
    for (const k of kids.get(x.id) || []) add(k, true);
  };
  for (const x of items) if (!ids.has(x.parent)) add(x);
  for (const x of items) add(x);
  return out;
}

// 更新順で枠を埋め、子の会話を出すときは同じフォルダにある親も表示する。
function chatRecentSessions(items, limit, keep) {
  const byId = new Map(items.map((x) => [x.id, x]));
  const ids = new Set();
  const include = (item, max) => {
    const chain = new Set();
    for (let row = item; row && !ids.has(row.id) && !chain.has(row.id); row = byId.get(row.parent)) {
      chain.add(row.id);
    }
    if (ids.size + chain.size <= max) for (const id of chain) ids.add(id);
  };
  for (const item of items) {
    if (ids.size >= limit) break;
    include(item, limit);
  }
  for (const item of items) if (item.running || keep.has(item.id)) include(item, Infinity);
  return ids;
}

function viewChat() {
  const head = `<div class="page-head reveal"><div><div class="eyebrow">CHAT</div><h1>${tr("チャット")}</h1><div class="sub">${tr("画面から AI（Claude Code・Codex などの CLI）に話しかける。返事・使ったツールがここに出ます")}</div></div></div>`;
  if (!SERVED) return head + `<div class="readonly-note reveal">${I.alert}<span><code>python3 tools/tasks.py serve</code> ${tr("経由（http://localhost:8765）で使えます。")}</span></div>`;
  loadChat();
  watchChatBotRequests();
  if (CH.list && !chatAnyOk()) return head + `<div class="readonly-note">${I.alert}<span>${tr("チャットで動かせる AI の CLI が見つかりません。")}${(CH.agents || [{ label: "Claude", install: tr("Claude Code をインストールしてください") }]).map((a) => `<br>・${esc(a.label)}: ${esc(tr(a.install || ""))}`).join("")}</span></div>`;
  const q = state.q.toLowerCase().trim();
  const keep = new Set([...CH.panes.map((p) => p.cur), ...chatRuns().map((r) => r.sid), ...CH.unread]);
  for (const [sid, requests] of CHAT_BOT_REQUESTS.bySession) if (requests.some(waitingForChild)) keep.add(sid);
  // 大枠の絞り込み（上の「すべて／大枠」）は、どの大枠にも入らない場所（ワークスペース・未登録のフォルダ）の会話も隠す。
  // チャットの画面には絞り込みが出ないので、開いている・応答中・新着の会話は隠さず、隠した数と外すボタンを一覧に出す
  let hiddenByProj = 0;
  const groups = new Map(); (CH.list || []).filter((x) => !q || (x.title + " " + x.cwd).toLowerCase().includes(q)).forEach((x) => { const g = chatGroupOf(x.cwd); if (state.proj.size && !keep.has(x.id) && !(clProject(x.cwd) && state.proj.has(clProject(x.cwd).id))) { hiddenByProj++; return; } if (!groups.has(g.key)) groups.set(g.key, { ...g, items: [] }); groups.get(g.key).items.push(x); });
  const projNames = PROJECTS.filter((p) => state.proj.has(p.id)).map((p) => p.short || p.name).join("・");
  const projNote = hiddenByProj ? `<div class="sub chat-proj-note" style="padding:8px">${tr("大枠「{0}」で絞り込み中のため、{1}件の会話を隠しています", { 0: esc(projNames), 1: hiddenByProj })} <button type="button" class="btn sm" data-proj="">${tr("すべて表示")}</button></div>` : "";
  const item = (x) => {
    const run = runOfSid(x.id);
    const waiting = !!chatWaitingApproval(run);
    const mark = waiting ? `<span class="chat-approval-mark" aria-hidden="true">${aiOrb(true)}</span>`
      : run ? `<span class="chat-spin" role="img" aria-label="${tr("応答中")}" title="${tr("応答中")}"></span>`
      : CH.unread.has(x.id) ? `<span class="memo-src chat-new" title="${tr("見ていない間に返事が届きました")}">${tr("新着")}</span>`
      : x.running ? `<span class="memo-src" title="${tr("デスクトップアプリや CLI で開いている会話。ここからは読むだけ（続きはそちらで）")}">${tr("デスクトップで開いている")}</span>` : "";
    const status = run ? `<small class="chat-run-line" data-run-sid="${esc(x.id)}">${esc(chatRunLine(run))}</small>`
      : `<small>${esc(agoText(x.updated))}${chatOrigin(x) ? " · " + esc(chatOrigin(x)) : ""}${x.agent && x.agent !== "claude" ? " · " + esc(chatAgent(x.agent).label) : ""}${x.model ? " · " + esc(x.model) : ""}</small>`;
    return `<button class="memo-item ${x.nested ? "chat-child" : ""} ${CH.panes.some((P) => P.cur === x.id) ? "on" : ""} ${CH.cur === x.id ? "cur" : ""} ${run ? "running" : ""} ${waiting ? "approval-wait" : ""}" data-chat-open="${esc(x.id)}">
      <span class="memo-item-t"><b class="chat-list-title"><span>${esc(x.title)}</span></b>${mark}</span>${status}</button>`;
  };
  const list = chatGrpSort([...groups.values()]).map((g) => {
    const runningOnly = !q && CH.runningOnly.has(g.key);
    const folded = !q && !runningOnly && CH.fold.has(g.key);
    const open = !!CH.open[g.key];
    const runs = g.items.map((x) => runOfSid(x.id)).filter(Boolean);
    const runningIds = new Set(runs.map((run) => run.sid));
    const nWaiting = runs.filter(chatWaitingApproval).length;
    const nRun = runs.length - nWaiting;
    const nNew = g.items.filter((x) => CH.unread.has(x.id)).length;
    const items = folded ? [] : chatNestChildren(runningOnly ? g.items.filter((x) => {
      const hit = runningIds.has(x.id) || CH.unread.has(x.id);
      if (hit && x.id === CH.cur) CH.stay = x.id;   // e.g. a reply that finishes while it is being read
      return hit || (x.id === CH.cur && CH.stay === x.id);
    }) : g.items);
    const compact = q || folded || runningOnly ? null : chatRecentSessions(g.items, 4, keep);
    const expanded = compact && chatRecentSessions(g.items, 10, keep);
    const visible = open ? expanded : compact;
    const shown = visible ? items.filter((x) => visible.has(x.id)) : items;
    const more = expanded && [...expanded].some((id) => !compact.has(id));
    const filterLabel = tr("応答中・許可待ち・新着で絞り込む（応答中 {0}件、許可待ち {1}件、新着 {2}件）", { 0: nRun, 1: nWaiting, 2: nNew });
    const runCount = nRun ? `<span class="chat-spin" aria-hidden="true"></span>${nRun}` : "";
    const waitingCount = nWaiting ? `<span class="chat-approval-mark" aria-hidden="true">${aiOrb(true)}</span><span>${nWaiting}</span>` : "";
    const newCount = nNew ? `<span>${tr("新着")} ${nNew}</span>` : "";
    const filterButton = !q && (runs.length || nNew || runningOnly) ? `<button type="button" class="memo-src chat-run${!runs.length && nNew ? " chat-new" : ""}" data-chat-running-only="${esc(g.key)}" aria-pressed="${runningOnly}" aria-label="${filterLabel}" title="${filterLabel}">${runCount + waitingCount + newCount || "0"}</button>` : "";
    return `<div class="chat-grp${folded ? " folded" : ""}" data-grp="${esc(g.key)}"><div class="chat-grp-h" data-chat-fold="${esc(g.key)}" draggable="true" title="${tr("{0}（ドラッグで並べ替え）", { 0: folded ? tr("開く") : tr("たたむ") })}"><button type="button" class="chat-grp-toggle" aria-expanded="${!folded}"><span class="chat-grp-chev">${I.right}</span><span class="dot" style="background:${g.color}"></span><b title="${esc(g.label)}">${esc(g.label)}</b></button>${folded ? `<span class="count">${g.items.length}</span>` : ""}${filterButton}<span class="memo-spacer"></span>${g.pid != null ? `${iconBtn(I.plus, tr("{0} で新しい会話", { 0: g.label }), `data-chat-new-in="${esc(g.key)}"`)}` : ""}</div>
      ${shown.map((x) => item(x) + (runningOnly ? "" : chatPendingChildren(x.id))).join("")}
      ${more ? `<button type="button" class="chat-more" data-chat-grp="${esc(g.key)}" data-open="${open ? 1 : 0}" aria-expanded="${open}">
        <span aria-hidden="true">${I.right}</span>${open ? tr("たたむ") : tr("以前の会話")}
      </button>` : ""}</div>`; }).join("");
  const n = CH.panes.length;
  // 上の見出しは出さない（チャットを縦に広く使う）。使用量は左の一覧の下に。一覧はたためる（chat-side.js）
  const side = chatSideOff() ? chatSideRail() : `<aside class="panel memo-list chat-side reveal" style="--i:1"><div class="chat-side-top"><button class="btn primary" data-chat-new>${I.plus}${tr("新しい会話")}</button><div class="seg chat-openmode" role="group" aria-label="${tr("一覧から開くとき")}"><button class="${CH.openMode !== "new" ? "on" : ""}" data-chat-openmode="switch" aria-label="${tr("この窓で切り替え")}" data-tip="${tr("この窓で切り替え|一覧の会話を、選んでいる窓に開きます（Ctrl・Shift+クリックで逆）")}">${I.swap}</button><button class="${CH.openMode === "new" ? "on" : ""}" data-chat-openmode="new" aria-label="${tr("窓を増やす")}" data-tip="${tr("窓を増やす|一覧の会話を、横に新しい窓を足して開きます（Ctrl・Shift+クリックで逆）")}">${I.split}</button></div>${iconBtn(I.left, tr("一覧をたたむ"), "data-chat-side", { tip: tr("一覧をたたむ|チャットが広がります") })}</div>${packSlot("chat.sidebar", false)}<div class="chat-side-list">${projNote}${list || (projNote || CH.reading ? "" : CH.list ? `<div class="sub" style="padding:8px">${tr("まだ会話はありません")}</div>` : loadingShape("list"))}${CH.reading ? `<div class="sub" style="padding:8px" role="status">${tr("読み込み中…")}</div>` : ""}</div><div class="chat-side-foot">${chatLimitsHtml()}</div></aside>`;
  return `<div class="memo-layout chat-layout ${n > 1 ? "multi" : ""} ${chatSideOff() ? "side-off" : ""}">
    ${side}
    <div class="chat-panes" style="--n:${n}">${CH.panes.map((_, i) => chatPaneHtml(i)).join("")}</div></div>`;
}

// 通常のチャットとパック内の小窓が同じ履歴・入力欄・操作を描く。
function chatPaneHtml(i, compact = false) {
  const n = CH.panes.length, ap = CH.ap;
  return withPane(i, () => {
    const workTask = CH.task && BY_ID[CH.task];
    const busy = chatBusy();
    const spinner = busy ? `<span class="chat-spin" role="img" aria-label="${tr("応答中")}" title="${tr("応答中")}"></span>` : "";
    const titleSpinner = spinner;
    return `<section class="panel chat-main ${!compact && n > 1 && i === ap ? "on" : ""}" data-pane="${i}">
        <div class="chat-where">
          <div class="chat-where-info">${(() => { const ss = CH.cur && chatSess(CH.cur);
          if (ss) {
            const g = chatGroupOf(ss.cwd);
            // A task-linked chat shows the task ID once, so drop the auto-generated "作業: ID " prefix from the title.
            const prefix = workTask ? `作業: ${CH.task} ` : "", raw = String(ss.title || "");
            const shown = prefix && raw.startsWith(prefix) && raw.length > prefix.length ? raw.slice(prefix.length) : raw;
            return `<div class="chat-where-title">${titleSpinner || `<span class="dot" style="background:${g.color}"></span>`}${workTask ? `<button class="task-id chat-work-id" data-task="${esc(CH.task)}" data-tip="${tr("タスクを開く")}">${esc(CH.task)}</button>` : ""}<b title="${esc(ss.title)}" data-chat-rename-dbl="${esc(ss.id)}">${esc(shown)}</b></div>
              <small class="chat-where-cwd" data-tip="${tr("この会話が動くフォルダ|{0}", { 0: esc(ss.cwd) })}">${I.folder}<span>${esc(String(ss.cwd || "").split(/[\\/]/).filter(Boolean).pop() || g.sub)}</span></small>
              ${chatRequestOrigin(ss.bot_request)}${chatRegOffer(ss)}${ss.running ? `<span class="badge st-waiting">${I.alert}${tr("デスクトップで開いている（ここでは読むだけ）")}</span>` : ""}`;
          }
          if (CH.cur) return `<small>${titleSpinner || I.folder}${tr("会話を準備中…")}</small>`;
          const cf = chatFolders(), place = CH.place, curF = cf.find((f) => f.pid === CH.proj && (!place || f.path === place));
          const places = [...new Set([...(place && !curF ? [place] : []), ...chatRecentPlaces()])];
          return `${titleSpinner}<span>${tr("新しい会話を")}</span>${pickHtml({ icon: "folder", label: curF ? curF.label : place ? chatBaseName(place) : tr("ワークスペース"), down: true, cls: "proj-pick", title: tr("会話を始めるフォルダを選ぶ（AI はそのフォルダで動きます）"),
            groups: [{ h: tr("会話を始めるフォルダ"), items: [{ attrs: `data-chat-proj-opt=""`, name: tr("ワークスペース"), note: cwdShort(D.root || ""), on: !curF && !place }, ...cf.map((f) => ({ attrs: `data-chat-proj-opt="${esc(f.pid)}" data-folder-path="${esc(f.path)}"`, name: f.label, note: cwdShort(f.path), on: f === curF }))] },
              { h: tr("登録していない場所"), items: [...places.map((x) => ({ attrs: `data-chat-place-opt="${esc(x)}"`, name: chatBaseName(x), note: cwdShort(x), on: x === place })),
                { attrs: `data-chat-place-pick`, name: tr("ほかのフォルダを選ぶ…"), note: tr("ホームの下ならどこでも") }] }] })}<span>${tr("で始める")}</span>`; })()}</div>
          <div class="chat-where-tools">
            ${workTask ? `<span class="chat-work-btns">${launchWork.pause(workTask.id)}${iconBtn(I.check, tr("作業を終える"), `data-chat-endwork ${busy ? "disabled" : ""}`, { tip: `${tr("作業を終える")}|${tr("今日やったことをまとめて、タスクに記録する作業メモを出してもらう")}` })}${iconBtn(I.unlink, tr("この会話とタスクのひも付けを外す"), "data-chat-unwork")}</span>` : ""}
            ${typeof chatDocPickHtml === "function" ? chatDocPickHtml() : ""}
            ${!compact && typeof chatTools !== "undefined" ? chatTools.outline(CH.panes[i]) : ""}
            ${chatSessMenu(CH.cur && chatSess(CH.cur))}
            <span class="chat-pane-btns" ${compact ? "hidden" : ""}>${n > 1 ? `${closeBtn("data-chat-close", { label: "この窓を閉じる", tip: "この窓を閉じる|返事の途中でも裏で続きます" })}` : ""}</span>${typeof chatPanelBtn === "function" && !compact && i === n - 1 ? chatPanelBtn() : ""}
          </div>
        </div>
        ${chatDevelopmentAvailable(CH.panes[i], chatAgentId()) ? `<label class="chat-development-choice"><input type="checkbox" data-chat-development ${CH.panes[i].development ? "checked" : ""} ${busy ? "disabled" : ""}> ${tr("専用ブランチで自動コミット")}</label>` : ""}
        ${!compact && typeof chatTools !== "undefined" ? chatTools.banner(CH.panes[i]) : ""}
        <div class="chat-log" data-pane="${i}" data-chat-video-log="${esc(CH.cur || "")}">${chatLogHtml(CH.panes[i])}</div>
        ${(() => { const h = chatStatusHtml(i); return `<div class="chat-status${h ? " on" : ""}" data-pane="${i}">${h}</div>`; })()}
        <div class="chat-box">
          ${chatBotRequestsPanel(CH.cur)}
          ${aiAutoSwitch.banner(CH.panes[i],i)}
          ${chatHandoffBarHtml()}
          <div data-claude-billing="${esc(chatAgentId())}">${claudeBilling.banner(chatAgentId())}</div>
          <div class="chat-apps" data-pane="${i}">${chatApps.html(i)}</div>
          <div class="chat-queue" data-pane="${i}">${chatQueueHtml(i)}</div>
          <div class="chat-imgs" data-pane="${i}">${chatImgsHtml(i)}</div>
          ${dictationMeterHtml(CH.panes[i])}
          <div class="chat-draft" ${CH.panes[i].draftRaw ? "data-draft-raw" : ""}>
            <div class="chat-draft-mirror" aria-hidden="true"></div>
          <textarea class="chat-input" data-pane="${i}" aria-label="${tr("メッセージ")}" rows="2" placeholder="${esc(chatBusy() ? tr("返事の途中でも送れます（返事が終わったらすぐ送ります）") : chatLocked() ? tr("処理中も書けます") : (typeof chatSuggestPh === "function" && chatSuggestPh(i)) || tr("話しかける（Enter で送信、Shift+Enter で改行）"))}">\n${esc(CH.draft)}</textarea></div>
          <div class="chat-ctl">${(() => { const ag = chatAgent();
              const models = chatModelOptions(ag);   // Codex は、作業先のフォルダの設定（既定のモデル・選べるモデル）も足す
              const speeds = chatSpeedOptions(ag, models.some(([id]) => id === CH.model) ? CH.model : "");
              const speedNotes = { ...CHAT_PICK.speed.note, fast: ag.fast_models ? "Opus の高速モード。追加の利用クレジットを消費します" : ag.id === "bridge-ai" ? "高速時のモデル単価は標準の2倍です" : CHAT_PICK.speed.note.fast };
              if (ag.chat_defaults?.speed === "fast" && speeds.some(([id]) => id === "default")) speedNotes[""] = speedNotes.fast;
              return chatTuneHtml(ag) + chatAgentPicker(ag) + chatModelEffortHtml(ag, chatVisibleModels(ag, models, CH.model), CH.model, CH.effort)
                + (speeds.length ? chatPickHtml("speed", speeds.some(([id]) => id === CH.speed) ? CH.speed : "", speeds, { notes: speedNotes }) : "")
                + chatPickHtml("mode", chatMode(ag, CH.mode), chatModeOptions(ag), { notes: chatModeNotes(ag) }); })()}
            <span class="memo-spacer"></span>${typeof chatCacheHtml === "function" ? chatCacheHtml() : ""}${CH.cur && clIsClaude(chatSess(CH.cur)?.agent || curRun()?.agent || "claude") ? `${iconBtn(I.file + '<span class="chat-ctl-diff">±</span>', tr("この会話の変更"), `data-aied-session="${esc(chatSess(CH.cur)?.active_session || CH.cur)}"`, { cls: "chat-ctl-icon", tip: tr("この会話の変更|Claude が直したファイルと差分（Edit・Write の記録から）") })}` : ""}
            <div class="chat-actions">
              ${dictationButton(CH.panes[i])}
              ${folderPickHtml(`.chat-input[data-pane="${i}"]`, { compact: true, images: true, files: true })}
              ${chatMicHtml(i)}
              ${chatBusy() ? `<button class="btn chat-action-icon chat-stop" data-chat-stop aria-label="${tr("停止")}" data-tip="${tr("停止|返事の途中で止めます。送信待ちがあれば、止めたあとすぐ送ります")}">${I.pause}</button><button class="btn primary chat-action-icon" data-chat-send aria-label="${tr("送信待ちに入れる")}" data-tip="${tr("送信待ちに入れる|返事が終わったらすぐ送ります（Enter でも）")}">${I.send}</button>` : `<button class="btn primary chat-action-icon" data-chat-send aria-label="${tr("送信")}" data-tip="${tr("送信|Enter で送信、Shift+Enter で改行")}">${I.send}</button>`}
            </div></div>
        </div>
    </section>`;
  });
}
const CHAT_EFFORT_LABEL = { "": "既定", low: "浅め", medium: "ふつう", high: "深め", xhigh: "かなり深め", max: "最大限" };   // 考える深さ（Claude の --effort）
// モデル・許可の選び方（ブラウザ標準の select の代わりに、説明つきのメニュー。下から上へ開く）
const CHAT_PICK = {
  model: { cap: "モデル", icon: "spark", note: { sonnet: "ふだん使い。速さと賢さのバランス", opus: "難しい作業に。じっくり考える", haiku: "軽い作業に。いちばん速い", fable: "最上位。いちばん賢いが重い" } },
  effort: { cap: "深さ", icon: "flame", note: { low: "軽い用事に。速く、使用量が少ない", medium: "ふだん使い", high: "込み入った作業に", xhigh: "設計・難しい直しに", max: "いちばん深く考える。遅く、使用量が多い" } },
  speed: { cap: "速度", icon: "bolt", note: { "": "設定 → AI の速度を使う", default: "標準の速度と利用枠", fast: "対応モデルで返答を速くする。利用枠の消費が増えます" } },
  mode: { cap: "許可", icon: "shield", note: {
    safe: "ファイルの編集とタスクの操作だけ。ほかは毎回確認",
    auto: "危なくない操作は確認なしで実行",
    "auto-deny": "Claude Code が自動で許可した操作を実行し、確認が必要な操作はカードを出さずに拒否します。",
    "allow-all": "PC のファイル操作やネット接続を確認なしで実行します。削除や外部送信も可能です。",
  } },
};
const CODEX_MODE_NOTES = {
  unrestricted: "PC のファイル操作やネット接続を確認なしで実行します。削除や外部送信も可能です。",
  safe: "作業フォルダとワークスペースに書き込めます。範囲外の操作は承認カードで確認します。",
  auto: "ネット接続も使えます。範囲外の操作は承認カードで確認します。",
};
const BRIDGE_AI_MODE_NOTES = {   // DayShirube AI（Cloud 経由）。読むのは自由、書くとき・タスクを更新するときに聞く
  safe: "読むのは確認なし。ファイルの書き換えとタスクの更新は、承認カードで確認します。",
  auto: "ファイルの書き換えとタスクの更新も、確認なしで行います。",
};
const chatModeOptions = (agent) => agent.modes.filter(([id]) => !["auto-deny", "allow-all"].includes(id) || chatAppOk());
const chatModeNotes = (agent) => clIsCodex(agent.id) ? CODEX_MODE_NOTES
  : agent.id === "bridge-ai" ? BRIDGE_AI_MODE_NOTES : CHAT_PICK.mode.note;
function chatMode(agent, selected) {
  const value = selected || agent.chat_defaults?.mode || chatDefaultMode();
  return chatModeOptions(agent).some(([id]) => id === value) ? value : "safe";
}
const chatPickShort = (l) => String(l).replace(/^(モデル|許可):\s*/, "");
// 説明つきのメニュー（汎用）。o = { id, cap, icon, label, title, tip, hot, down, cls, iconOnly, bare, capHidden, disabled, groups: [{ h, items: [{ attrs, name, note, on }] }] }
// iconOnly＝アイコンだけ、bare＝アイコンと ▾ だけ（名前は tip でマウスを近づけたときに出す）、capHidden＝小さい見出し（モデル など）を出さない
// ---- 登録していない場所 ----
function chatSetPlace(path) {
  CH.place = path; CH.proj = "";
  if (chatAgent().id === "codex") CH.model = "";
  chatSavePanes(); render(false);
}
// 「今はしない」と答えた場所（PC ごと。同じ場所では二度と聞かない）
const chatRegDismissed = () => { try { return new Set(JSON.parse(localStorage.getItem("focus-chat-noreg") || "[]")); } catch { return new Set(); } };
function chatRegDismiss(path) {
  const s = chatRegDismissed(); s.add(path);
  try { localStorage.setItem("focus-chat-noreg", JSON.stringify([...s].slice(-200))); } catch {}
}
// 登録していない場所で2件目の会話になったら、大枠の作業フォルダにするかを1回だけ聞く（登録しなくても会話は続けられる）
function chatRegOffer(ss) {
  if (!SERVED || !ss?.cwd || !chatUnregistered(ss.cwd) || chatRegDismissed().has(ss.cwd)) return "";
  const n = (CH.list || []).filter((x) => x.cwd === ss.cwd).length;
  const projects = PROJECTS.filter((p) => p.status !== "done");
  if (n < 2 || !projects.length) return "";
  return `<div class="chat-reg-offer"><small>${tr("この場所での会話が{0}件あります。大枠の作業フォルダにしますか？", { 0: n })}</small>${pickHtml({ icon: "folder", label: tr("大枠を選ぶ"), down: true, cls: "reg-pick", title: tr("この場所を作業フォルダとして登録する大枠を選ぶ"),
    groups: [{ h: tr("登録する大枠"), items: projects.map((p) => ({ attrs: `data-chat-reg-opt="${esc(p.id)}" data-chat-reg-path="${esc(ss.cwd)}"`, name: p.short || p.name, note: p.name !== (p.short || p.name) ? p.name : "" })) }] })}<button type="button" class="btn sm" data-chat-reg-no="${esc(ss.cwd)}">${tr("今はしない")}</button></div>`;
}
async function chatRegisterPlace(path, pid) {
  try {
    const r = await api("/api/folders", { action: "add_work", path, project: pid, scaffold: false });
    apply(r.data, false);
    toast(tr("「{0}」を作業フォルダに登録しました", { 0: r.result.name }));
  } catch (ex) { toast(tr("登録できませんでした: {error}", { error: ex.message }), "err"); }
}

function pickHtml(o) {
  const role = o.actions ? "menu" : "listbox";
  const chev = `<span class="chat-pick-chev">${I.chevronDown}</span>`;
  const caption = o.iconOnly ? "" : o.bare ? (o.short ? `<b>${esc(o.short)}</b>` : "") + chev : `${o.cap && !o.capHidden ? `<small>${esc(o.cap)}</small>` : ""}<b>${esc(o.label)}</b>${chev}`;
  const cur = !o.tip && !o.iconOnly && !o.bare && o.label && o.cap ? tr("（{0}）", { 0: o.label }) : "";   // 幅が狭くて名前を隠すとき（.chat-ctl）も、マウスを近づければ今の値が分かる
  const hint = esc((o.tip || o.title || (o.cap ? tr("{0}を選ぶ", { 0: o.cap }) : o.label)) + cur);
  const hintAttr = o.tip || o.iconOnly || o.bare ? "data-tip" : "title";
  return `<div class="chat-pick ${o.down ? "down" : ""} ${o.cls || ""}"><button type="button" class="chat-pick-btn ${o.hot ? "hot" : ""} ${o.iconOnly ? "chat-action-icon" : ""} ${o.bare ? "bare" : ""}" ${o.id ? `id="${esc(o.id)}"` : ""} data-chat-pick aria-haspopup="${role}" aria-expanded="false" ${o.disabled ? "disabled" : ""} ${o.ariaLabel || o.iconOnly || o.bare ? `aria-label="${esc(o.ariaLabel || o.label)}"` : ""} ${hintAttr}="${hint}">${I[o.icon] || ""}${caption}</button>
    <div class="chat-pick-menu" role="${role}" ${o.multiple ? 'aria-multiselectable="true"' : ""} aria-label="${esc(o.cap || o.label)}">${o.menu ?? pickMenuHtml(o)}</div></div>`;
}
// メニューの中身だけ（資料の階層をたどるときに、開いたまま差し替える）
function pickMenuHtml(o) {
  const opt = (x) => {
    const note = x.slideNote ? `<small class="chat-list-title"><span>${esc(x.note)}</span></small>` : `<small>${esc(x.note)}</small>`;
    const role = o.actions ? 'role="menuitem"' : `role="option" aria-selected="${!!x.on}"`;
    return `<button type="button" ${role} class="chat-pick-opt ${x.on ? "on" : ""}" ${x.attrs}><span><b>${esc(x.name)}</b>${x.note ? note : ""}</span>${x.on ? I.check : ""}</button>`;
  };
  return o.groups.filter((g) => g.items.length).map((g) => `${g.h ? `<div class="chat-pick-h">${esc(g.h)}</div>` : ""}${g.items.map(opt).join("")}`).join("");
}
function chatModelEffortHtml(agent, models, model, effort, pickerOptions) {
  const defaultNote = agent.chat_defaults ? "設定 → AI で既定を変更できます" : "AI の設定のまま";
  const modelPicker = chatPickHtml("model", models.some(([id]) => id === model) ? model : "", models,
    { ...pickerOptions, notes: { ...CHAT_PICK.model.note, ...AI_PRIORITY_NOTE, "": agent.id === "bridge-ai" ? aiDefaultModelNote(agent) : defaultNote } });
  if (!agent.efforts) return modelPicker;
  const efforts = chatEffortOptions(agent, CHAT_EFFORT_LABEL);
  return modelPicker + chatPickHtml("effort", efforts.some(([id]) => id === effort) ? effort : "", efforts,
    { ...pickerOptions, notes: { ...CHAT_PICK.effort.note, "": defaultNote } });
}

// A short name for the permission chip, shown beside its shield when the row has room (hidden with the other names when narrow).
const CHAT_MODE_SHORT = { safe: "確認つき", auto: "おまかせ", "auto-deny": "自動のみ", "allow-all": "すべて許可", unrestricted: "すべて許可" };
const chatModeShort = ([id, label]) => tr(CHAT_MODE_SHORT[id] || chatPickShort(label || "").replace(/[（(].*$/, "").trim());
function chatPickHtml(name, val, opts, { attr = "data-chat-pick-opt", disabled = false, notes } = {}) {
  const k = CHAT_PICK[name], cur = opts.find(([v]) => v === val) || opts[0] || ["", ""];
  const label = tr(chatPickShort(cur[1]));
  const descriptions = notes || k.note;
  return pickHtml({ cap: tr(k.cap), icon: k.icon, label, hot: (name === "speed" && cur[0] === "fast") || (name === "mode" && ["auto", "auto-deny", "allow-all", "unrestricted"].includes(cur[0])),
    bare: name === "mode" || name === "speed", short: name === "mode" ? chatModeShort(cur) : "", ariaLabel: name === "mode" ? "" : `${tr(k.cap)}: ${label}`, capHidden: true, disabled,
    cls: !val && (name === "model" || name === "effort") ? "at-default" : "",   // the icon alone until something else is picked
    tip: `${tr(k.cap)}: ${label}|${tr(descriptions[cur[0]] || k.cap + "を選ぶ")}`,
    groups: [{ h: tr(k.cap), items: opts.map(([v, l]) => ({ attrs: `${attr}="${name}" data-v="${esc(v)}"`, name: tr(chatPickShort(l)), note: descriptions[v] ? tr(descriptions[v]) : "", on: v === val })) }] });
}
// Claude without confirmations: explained and confirmed on every pick, and kept for this conversation only
async function chatAllowAll() {
  const pane = CH.panes[CH.ap], { cur } = pane, agent = chatAgentId();
  const confirmation = pane.allowAllConfirmation = {};
  const text = [tr("この会話で確認なしにしますか？"), tr(CHAT_PICK.mode.note["allow-all"]), tr("鍵のファイルを読むときと、AI が画面を操作するときは確認します。")].join("\n");
  const accepted = await askOk(text, { ok: tr("確認なしにする"), danger: true });
  if (pane.allowAllConfirmation !== confirmation) return;
  delete pane.allowAllConfirmation;
  // History may be replaced and a draft may receive its session ID while the dialog is open.
  if (!accepted || CH.panes[CH.ap] !== pane || !chatVisible(CH.ap) || (cur && pane.cur !== cur) || chatAgentId() !== agent) return;
  pane.mode = "allow-all"; chatSavePanes(); render(false);
}
function chatPickClose(except) { $$(".chat-pick.open").forEach((x) => { if (x !== except) { x.classList.remove("open"); x.querySelector("[data-chat-pick]")?.setAttribute("aria-expanded", "false"); } }); }
document.addEventListener("click", (e) => {
  const opt = e.target.closest?.("[data-chat-pick-opt]");
  if (opt?.dataset.chatPickOpt === "mode" && opt.dataset.v === "allow-all") { chatPickClose(); chatAllowAll(); return; }
  if (opt) { const name = opt.dataset.chatPickOpt, v = opt.dataset.v; chatPickClose();
    if (name === "model") CH.model = v; else if (name === "effort") CH.effort = v; else if (name === "speed") CH.speed = v; else { CH.mode = v; if (v === "auto" && chatAgent().id === "claude") toast(tr("おまかせ: Claude Code の自動判定で、危なくない操作は確認なしで実行します"), "warn"); }
    chatSavePanes(); render(false); return; }
  const ao = e.target.closest?.("[data-chat-agent-opt]");
  if (ao) { chatPickClose(); const pane = CH.panes[CH.ap]; delete pane.allowAllConfirmation; delete pane.autoChoice; delete pane.autoPending; CH.agent = ao.dataset.chatAgentOpt; CH.model = ""; CH.effort = ""; CH.speed = ""; localStorage.setItem("focus-chat-agent", CH.agent); chatSavePanes(); render(false); return; }
  const pj = e.target.closest?.("[data-chat-proj-opt]");
  if (pj) { chatPickClose(); CH.proj = pj.dataset.chatProjOpt; CH.place = pj.dataset.folderPath || ""; if (chatAgent().id === "codex") CH.model = ""; chatSavePanes(); render(false); return; }
  const pl = e.target.closest?.("[data-chat-place-opt]");
  if (pl) { chatPickClose(); chatSetPlace(pl.dataset.chatPlaceOpt); return; }
  if (e.target.closest?.("[data-chat-place-pick]")) {
    chatPickClose();
    api("/api/folders", { action: "pick", kind: "chat", start: CH.place || "" })
      .then((r) => { if (r.path) chatSetPlace(r.path); })
      .catch((ex) => toast(tr("フォルダを選べませんでした: {error}", { error: ex.message }), "err"));
    return;
  }
  const reg = e.target.closest?.("[data-chat-reg-opt]");
  if (reg) { chatPickClose(); chatRegisterPlace(reg.dataset.chatRegPath, reg.dataset.chatRegOpt); return; }
  const regNo = e.target.closest?.("[data-chat-reg-no]");
  if (regNo) { chatRegDismiss(regNo.dataset.chatRegNo); render(false); return; }
  const development = e.target.closest?.("[data-chat-development]");
  if (development) { CH.panes[Number(development.closest("[data-pane]").dataset.pane)].development = development.checked; return; }
  const btn = e.target.closest?.("[data-chat-pick]");
  if (btn) {
    const box = btn.parentElement;
    chatPickClose(box);
    const on = box.classList.toggle("open");
    btn.setAttribute("aria-expanded", String(on));
    if (on) (box.querySelector(".chat-pick-opt.on:not(:disabled)") || box.querySelector(".chat-pick-opt:not(:disabled)"))?.focus();
    return;
  }
  if (!e.target.closest?.(".chat-pick-menu")) chatPickClose();
});
document.addEventListener("keydown", (e) => {
  const box = e.target.closest?.(".chat-pick.open"); if (!box) return;
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); chatPickClose(); box.querySelector("[data-chat-pick]")?.focus(); return; }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); const os = [...box.querySelectorAll(".chat-pick-opt:not(:disabled)")], i = os.indexOf(document.activeElement); os[(i + (e.key === "ArrowDown" ? 1 : -1) + os.length) % os.length]?.focus(); }
}, true);
// 音声入力のボタン（送信の隣。押すと聞き始め、もう一度押すと止まる）
function chatMicHtml(i) {
  const on = (VOICE.on && VOICE.p === CH.panes[i]) || whisperOn(CH.panes[i]);
  const label = esc(tr("音声入力"));
  if (!VOICE.ok && !WHISPER.ready) return `<button class="btn chat-mic chat-action-icon" data-chat-mic disabled aria-label="${label}" data-tip="${label}|${esc(tr("このブラウザは音声入力に対応していません（Chrome か Edge で開いてください）"))}">${I.mic}</button>`;
  const hint = esc(WHISPER.busy && WHISPER.p === CH.panes[i] ? tr("文字にしています…") : on ? tr("音声入力を止める") : WHISPER.ready ? tr("押して話す（PC の中で高精度に聞き取る）") : tr("押して話す"));
  return `<button class="btn chat-mic chat-action-icon ${on ? "rec" : ""}" data-chat-mic aria-label="${label}" aria-pressed="${on}" data-tip="${label}|${hint}（Ctrl+M）">${I.mic}</button>`;
}
function withPane(i, fn) { const prev = CH.ap; CH.ap = i; try { return fn(); } finally { CH.ap = prev; } }
// 音声入力（ブラウザの Web Speech API。Chrome では音声が Google の認識サーバーに送られる）。準備ができていれば Whisper（voice-whisper.js）を使う
const VOICE = { ok: !!(window.SpeechRecognition || window.webkitSpeechRecognition), on: false, rec: null, base: "", p: null };
const voiceIdx = () => CH.panes.indexOf(VOICE.p);
function voiceBtn() {
  $$("[data-chat-mic]").forEach((b) => { const i = +b.closest(".chat-main[data-pane]")?.dataset.pane; if (!isNaN(i)) b.outerHTML = chatMicHtml(i); });
  CH.panes.forEach(dictationPaint);
}
function voiceStop() { VOICE.want = false; if (VOICE.rec) { try { VOICE.rec.stop(); } catch {} } }
// 会話を切り替えるとき: 書き起こしを今の下書きで止め、切り替え先には書かない
function voiceHalt() { const r = VOICE.rec; VOICE.want = false; VOICE.on = false; VOICE.rec = null; if (r) { r.onresult = null; r.onend = null; try { r.stop(); } catch {} } voiceBtn(); }
function voiceToggle() {
  if (WHISPER.ready || WHISPER.on) { if (VOICE.on) voiceHalt(); return whisperToggle(); }
  if (WHISPER.stale && !VOICE.on) { WHISPER.stale = false; return whisperStatus().then(() => voiceToggle()); }   // 画面を開いたときにサーバーが古かったら、押したときに確かめ直す
  if (!VOICE.on) whisperOffer();
  if (VOICE.on) { const same = VOICE.p === CH.panes[CH.ap]; voiceStop(); if (same) return; }
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition; if (!SR) return;
  const r = new SR(); r.lang = uiLocale(); r.continuous = true; r.interimResults = true;
  const P = VOICE.p = CH.panes[CH.ap]; VOICE.base = P.draft || ""; VOICE.rec = r; VOICE.want = true;
  r.onresult = (ev) => {
    let fin = "", mid = "";
    for (let i = ev.resultIndex; i < ev.results.length; i++) (ev.results[i].isFinal ? (fin += ev.results[i][0].transcript) : (mid += ev.results[i][0].transcript));
    if (fin) VOICE.base += fin;
    P.draft = VOICE.base + mid; const ta = chatTa(CH.panes.indexOf(P)); if (ta) { ta.value = P.draft; chatGrow(ta); ta.scrollTop = ta.scrollHeight; }
  };
  r.onerror = (ev) => { if (ev.error === "not-allowed" || ev.error === "service-not-allowed" || ev.error === "audio-capture") VOICE.want = false; if (ev.error === "not-allowed" || ev.error === "service-not-allowed") toast(tr("マイクが許可されていません（アドレスバー左のアイコンから許可）"), "err"); else if (ev.error !== "no-speech" && ev.error !== "aborted") toast(tr("音声入力のエラー: {error}", { error: ev.error }), "err"); };
  r.onend = () => { if (VOICE.rec !== r) return; if (VOICE.want) { try { r.start(); return; } catch {} } VOICE.on = false; VOICE.rec = null; P.draft = VOICE.base; const ta = chatTa(CH.panes.indexOf(P)); if (ta) { ta.value = P.draft; chatGrow(ta); } voiceBtn(); };
  try { r.start(); VOICE.on = true; voiceBtn(); chatTa()?.focus(); } catch (e) { toast(tr("音声入力を始められませんでした: {error}", { error: e.message }), "err"); }
}
document.addEventListener("keydown", (e) => {
  if (chatVisible() && e.ctrlKey && !e.altKey && e.key.toLowerCase() === "m" && (VOICE.ok || WHISPER.ready)) { e.preventDefault(); voiceToggle(); return; }
  if (!e.target.classList?.contains("chat-input")) return;
  chatActivate(+e.target.dataset.pane);
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); chatSend(); }
});
document.addEventListener("input", (e) => { if (e.target.classList?.contains("chat-input")) { chatGrow(e.target); const P = CH.panes[+e.target.dataset.pane]; if (!P) return; P.draft = e.target.value; if (!P.draft) P.dictationKey = null; dictationPaint(P); if (VOICE.on && VOICE.p === P) VOICE.base = e.target.value; } });
document.addEventListener("change", (e) => {
});
