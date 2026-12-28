/* Bridge — イベントと起動
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= イベント =================
document.addEventListener("click", async (e) => {
  const el = e.target;
  if (el.closest("#drawerClose")) return; // drawer 自身が data-task を持つため、再オープンされるのを防ぐ
  const copy = el.closest("[data-copy]");
  if (copy) { e.preventDefault(); e.stopPropagation(); copyText(copy.dataset.copy, copy.dataset.copyMsg); return; }
  if (el.closest("#addBtn")) { addTask(); return; }
  if (el.closest("#notifyBtn")) { showNotifications(); return; }
  if (el.closest("#editBtn")) { toggleEdit(); return; }
  const rt = el.closest("[data-retro]"); if (rt) { const v = +rt.dataset.retro, n = (D.retro?.weeks || []).length; state.retroIdx = v === 0 ? null : Math.min(n - 1, Math.max(0, (state.retroIdx ?? n - 1) + v)); render(false); return; }
  const step = el.closest("[data-ai-step]");
  if (step) { e.stopPropagation(); await taskAdvice.draft(step.dataset.aiStep); return; }
  const sw = el.closest("[data-start-work]"); if (sw) { e.stopPropagation(); startWork(sw.dataset.startWork); return; }
  const dsk = el.closest("[data-day-skill]"); if (dsk) { e.stopPropagation(); startDaySkill(dsk.dataset.daySkill); return; }
  if (el.closest("[data-now-memo]")) { e.stopPropagation(); memoLeaveOk().then((ok) => { if (!ok) return; if (MEMO.cur) MEMO.cur.dirty = false; location.hash = "#/memo"; setTimeout(memoNew, 30); }); return; }
  const et = el.closest("[data-edit-task]"); if (et) { e.stopPropagation(); editTask(et.dataset.editTask); return; }
  const ng = el.closest("[data-nudge]"); if (ng) { e.stopPropagation(); nudgeTask(ng.dataset.nudge); return; }
  const rp = el.closest("[data-report]"); if (rp) { e.stopPropagation(); openReport(+rp.dataset.report); return; }
  if (el.closest("[data-doc-tree]")) { docTreeToggle(); return; }
  const dc = el.closest("[data-doc]"); if (dc) { e.preventDefault(); e.stopPropagation(); openDoc(dc.dataset.doc, { from: dc.closest(".pcard,.doc-row,.link-wrap") || dc }).then(() => { if (dc.dataset.hash) document.getElementById(dc.dataset.hash)?.scrollIntoView(); }); return; }
  if (el.closest("[data-doc-max]")) { docMaxToggle(); return; }
  if (el.closest("[data-doc-back]")) { docBack(); return; }
  if (el.closest("[data-ver-refresh]")) { loadVersions(true); return; }
  const mg = el.closest("[data-memo-go]"); if (mg) { e.stopPropagation(); const id = mg.dataset.memoGo;
    if (mg.dataset.src) { location.hash = "#/minutes"; setTimeout(() => minSelect("m:" + id), 50); } else { if (route() !== "memo") location.hash = "#/memo"; setTimeout(() => memoOpen(id), 50); } return; }
  const cho = el.closest("[data-chat-open]"); if (cho) { chatOpen(cho.dataset.chatOpen, (CH.openMode === "new") !== (e.ctrlKey || e.metaKey || e.shiftKey)); return; }
  const com = el.closest("[data-chat-openmode]"); if (com) { CH.openMode = com.dataset.chatOpenmode; localStorage.setItem("focus-chat-open", CH.openMode); render(false); return; }
  const projectChat = el.closest("[data-project-chat]");
  if (projectChat) {
    e.stopPropagation();
    const { projectChat: proj, workFolder: place } = projectChat.dataset;
    await chatWhenReady();
    const valid = () => chatFolders().some(f => f.pid === proj && f.path === place);
    if (!valid()) return toast(tr("作業先が見つかりません。プロジェクトから選び直してください。"), "err");
    const pane = await chatOpenDraft("", { proj, place, valid, open: false });
    if (pane) {
      await closeDrawer();
      await chatShowDraft(pane);
    }
    return;
  }
  const cni = el.closest("[data-chat-new-in]"); if (cni) { e.stopPropagation(); chatNewConversation("", chatFolderOf(cni.dataset.chatNewIn),true); return; }
  const running = el.closest("[data-chat-running-only]");
  if (running) {
    const key = running.dataset.chatRunningOnly;
    if (!CH.runningOnly.delete(key)) CH.runningOnly.add(key);
    render(false);
    const selector = CSS.escape(key);
    ($(`[data-chat-running-only="${selector}"]`) || $(`[data-chat-fold="${selector}"] .chat-grp-toggle`))?.focus({ preventScroll: true });
    return;
  }
  const cfd = el.closest("[data-chat-fold]");
  if (cfd) {
    const key = cfd.dataset.chatFold;
    if (CH.runningOnly.delete(key)) CH.fold.delete(key);
    else if (!CH.fold.delete(key)) CH.fold.add(key);
    delete CH.open[key];
    try { localStorage.setItem("focus-chat-fold", JSON.stringify([...CH.fold])); } catch {}
    render(false);
    return;
  }
  const cgp = el.closest("[data-chat-grp]");
  if (cgp) {
    const key = cgp.dataset.chatGrp;
    CH.open[key] = cgp.dataset.open !== "1";
    render(false);
    $(`[data-chat-grp="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
    return;
  }
  if (el.closest("[data-chat-new]")) { chatNewConversation("",null,true); return; }
  if (el.closest("[data-chat-split]")) { if (CH.panes.length < CHAT_MAX_PANES && await chatPanelCanSwitch()) { CH.panes.splice(CH.ap + 1, 0, chatPane({ ...chatNextFolder(CH.panes[CH.ap]), agent: CH.agent })); CH.ap++; chatSavePanes(); render(false); chatTa()?.focus(); } return; }
  if (el.closest("[data-chat-close]")) { if (CH.panes.length > 1 && await chatPanelCanSwitch()) { if (VOICE.on && VOICE.p === CH.panes[CH.ap]) voiceStop(); CH.panes.splice(CH.ap, 1); CH.ap = Math.min(CH.ap, CH.panes.length - 1); chatSavePanes(); render(false); } return; }
  if (el.closest("[data-chat-send]")) { chatSend(); return; }
  const at = el.closest("[data-chat-attach]"); if (at) {
    const pi = +at.closest("[data-pane]")?.dataset.pane;
    chatPickClose(); at.closest(".chat-pick")?.querySelector("[data-chat-pick]")?.focus();
    chatPickImages(isNaN(pi) ? CH.ap : pi); return;
  }
  const dfl = el.closest("[data-chat-file-del]"); if (dfl) { const pi = +dfl.closest("[data-pane]")?.dataset.pane; const P = CH.panes[pi]; if (P) { (P.files || []).splice(+dfl.dataset.chatFileDel, 1); chatPaintImgs(pi); } return; }
  const ew = el.closest("[data-chat-endwork]"); if (ew) { const pi = +ew.closest("[data-pane]")?.dataset.pane; if (!isNaN(pi)) chatActivate(pi); chatEndWork(); return; }
  if (el.closest("[data-chat-skill]")) { chatLearnSkill(); return; }
  const rec = el.closest("[data-chat-record]"); if (rec) { const pi = +rec.closest("[data-pane]")?.dataset.pane; if (!isNaN(pi)) chatActivate(pi); chatRecord(); return; }
  const uw = el.closest("[data-chat-unwork]"); if (uw) { const pi = +uw.closest("[data-pane]")?.dataset.pane; if (!isNaN(pi)) chatActivate(pi); CH.task = null; chatSavePanes(); render(false); return; }
  const wlb = el.closest("[data-worklog]"); if (wlb) { saveWorklog(wlb.dataset.worklog, wlb); return; }
  if (el.closest("[data-chat-mic]")) { voiceToggle(); return; }
  if (el.closest("[data-chat-stop]")) { const cr = curRun(); if (cr && !cr.job.startsWith("pending:")) api("/api/chat", { action: "stop", job: cr.job }).catch(() => {}); return; }
  const chs = el.closest("[data-chat-sugg]"); if (chs) { const ta = chatTa(); if (ta) { ta.value = chs.dataset.chatSugg; CH.draft = ta.value; chatGrow(ta); ta.focus(); } return; }
  const clr = el.closest("[data-cl-range]"); if (clr) { CL.range = +clr.dataset.clRange; render(false); return; }
  if (el.closest("[data-cl-refresh]")) { loadClaude(true); return; }
  if (el.closest("[data-cl-usage-details]")) { openClUsageDetails(); return; }
  const cla = el.closest("[data-cl-agent]"); if (cla) { clSetAgent(cla.dataset.clAgent); return; }
  const clSetup = el.closest("[data-cl-setup]");
  if (clSetup) { openAgentSetup(clSetup.dataset.clSetup || undefined); return; }
  const agt = el.closest("[data-agent-test]"); if (agt) { agentTest(agt.dataset.agent, agt.dataset.agentTest); return; }
  const mn = el.closest("[data-min]"); if (mn) { minSelect(mn.dataset.min); return; }
  const mmt = el.closest("[data-min-meeting]"); if (mmt) { MIN.meeting = mmt.dataset.minMeeting; localStorage.setItem("focus-min-meeting", MIN.meeting); render(false); return; }
  const mo_ = el.closest("[data-memo-open]"); if (mo_) { memoOpen(mo_.dataset.memoOpen); return; }
  if (el.closest("[data-memo-new]")) { memoNew(); return; }
  if (el.closest("[data-memo-import]")) { memoImport(); return; }
  if (el.closest("[data-memo-save]")) { memoSave(); return; }
  if (el.closest("[data-memo-del]")) { memoDelete(); return; }
  const mm_ = el.closest("[data-memo-mode]"); if (mm_) { memoSetMode(mm_.dataset.memoMode); return; }
  const la = el.closest("[data-launch-all]"); if (la) { e.stopPropagation(); launchAll(la); return; }
  if (el.closest("[data-launch-add]")) { addLaunch(); return; }
  const le = el.closest("[data-launch-edit]"); if (le) { e.stopPropagation(); editLaunch(le.dataset.launchEdit); return; }
  const ld = el.closest("[data-launch-del]"); if (ld) { e.stopPropagation(); delLaunch(ld.dataset.launchDel); return; }
  const lmd = el.closest("[data-launch-mode]"); if (lmd) { LAUNCH.mode = lmd.dataset.launchMode; localStorage.setItem("focus-launch-mode2", LAUNCH.mode); render(false); return; }
  const lst = el.closest("[data-launch-set]"); if (lst) { e.stopPropagation(); launchSet(lst); return; }
  const lhd = el.closest("[data-launch-hide]"); if (lhd) { e.stopPropagation(); hideAutoLaunch(lhd.dataset.launchHide, true); return; }
  const lsh = el.closest("[data-launch-unhide]"); if (lsh) { e.stopPropagation(); hideAutoLaunch(lsh.dataset.launchUnhide, false); return; }
  const ll = el.closest("[data-launch-link]"); if (ll) { e.stopPropagation(); doLaunch(ll); return; }
  const lb = el.closest("[data-launch]"); if (lb) { e.stopPropagation(); doLaunch(lb); return; }
  const mc = el.closest("[data-md-copy]");
  if (mc) {
    e.stopPropagation();
    const picker = mc.closest(".doc-copy-pick");
    if (picker) {
      picker.querySelector("[data-chat-pick]").focus();
      chatPickClose();
    }
    copyDoc(mc.dataset.mdCopy);
    return;
  }
  const mmb = el.closest("[data-mm]"); if (mmb) { e.stopPropagation(); mermaidAction(mmb); return; }
  if (el.closest("[data-docs-add]")) { docsAddDlg(); return; }
  if (el.closest("[data-docs-retry]")) { docsRetryCatalog(); return; }
  const dl = el.closest("[data-docs-library]"); if (dl) { docsSelectLibrary(dl.dataset.docsLibrary); return; }
  const dr = el.closest("[data-docs-remove]"); if (dr) { docsRemove(dr.dataset.docsRemove); return; }
  const dlayout = el.closest("[data-docs-layout]"); if (dlayout) { docsSetLayout(dlayout.dataset.docsLayout); return; }
  const dm = el.closest("[data-docs-mode]"); if (dm) { docsSetMode(dm.dataset.docsMode); return; }
  const mz = el.closest(".md-body .mermaid svg, .md-body .mermaid"); if (mz && mz.querySelector?.("svg") !== undefined) { const sv = mz.tagName === "svg" ? mz : mz.querySelector("svg"); if (sv) { zoomDiagram(sv); return; } }
  const an = el.closest("[data-anchor]"); if (an) { e.preventDefault(); document.getElementById(an.dataset.anchor)?.scrollIntoView({ behavior: "smooth" }); return; }
  if (el.closest("a.link, a.inline-link")) return;
  const tk = el.closest("[data-tick]"); if (tk) { e.stopPropagation(); tickTask(tk); return; }
  const op = el.closest("[data-open-proj]"); if (op) { e.stopPropagation(); openProject(op.dataset.openProj, op.closest(".pcard") || op); return; }
  const ot = el.closest("[data-open-task]"); if (ot) { e.stopPropagation(); openTask(ot.dataset.openTask); return; }
  const ss = el.closest("[data-set-status]"); if (ss) { changeStatus(ss.dataset.id, ss.dataset.setStatus); return; }
  const per = el.closest("[data-person]");
  const task = el.closest("[data-task]");
  // アバター（タスクカード内も含む）→ 人物、メンバーカード内のタスク → タスク
  if (per && (!task || task.contains(per))) { openPerson(per.dataset.person); return; }
  if (task) { openTask(task.dataset.task); return; }
  const proj = el.closest("[data-proj]");
  if (proj) {
    const id = proj.dataset.proj;
    if (!id) state.proj.clear(); else state.proj.has(id) ? state.proj.delete(id) : state.proj.add(id);
    localStorage.setItem("focus-proj", JSON.stringify([...state.proj])); renderChrome(); render(false); return;
  }
  const pr = el.closest("[data-project]"); if (pr) { state.proj = new Set([pr.dataset.project]); renderChrome(); location.hash = "#/projects"; return; }
  const day = el.closest("[data-day]"); if (day) { openDay(day.dataset.day); return; }
  const wk = el.closest("[data-week]"); if (wk) { const v = +wk.dataset.week; state.weekOffset = v === 0 ? 0 : state.weekOffset + v; render(); return; }
  const mo = el.closest("[data-month]"); if (mo) { const v = +mo.dataset.month; state._calDir = v || -state.monthOffset; state.monthOffset = v === 0 ? 0 : state.monthOffset + v; render(false); return; }
  const vo = el.closest("[data-vday-open]"); if (vo) { state.day = vo.dataset.vdayOpen === iso(TODAY) ? null : vo.dataset.vdayOpen; state.tlExtra = 0; closeDrawer(); if (route() === "today") render(false); else location.hash = "#/today"; return; }
  const vd = el.closest("[data-vday]"); if (vd) { state.day = vd.dataset.vday && vd.dataset.vday !== iso(TODAY) ? vd.dataset.vday : null; state.tlExtra = 0; render(false); return; }
  const ds = el.closest("[data-dstep]"); if (ds) { stepDay(+ds.dataset.dstep); render(false); return; }
  const tx = el.closest("[data-tl-extra]"); if (tx) { state.tlExtra = Math.max(0, (state.tlExtra || 0) + +tx.dataset.tlExtra); render(false); return; }
  const lm = el.closest("[data-long]"); if (lm) { state.longMode = lm.dataset.long; render(); return; }
  const j = el.closest("[data-jump]"); if (j) { j.dataset.jump === "week" ? (location.hash = "#/week") : $("#sec-focus")?.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
});
document.addEventListener("change", (e) => { if (e.target.id === "showDone") { state.showDone = e.target.checked; render(false); } });

// リップル（押した場所から波紋）
document.addEventListener("pointerdown", (e) => {
  const host = e.target.closest(".btn, .icon-btn, .chip, .stat, .task, .link, .cal-cell, .seg button, .seg a, .pk-tabs a, .chp-tab, .set-nav a, .guide-nav a");
  if (!host) return;
  const r = host.getBoundingClientRect(); const size = Math.max(r.width, r.height) * 2;
  if (getComputedStyle(host).position === "static") host.style.position = "relative";
  host.style.overflow = "hidden";
  const s = document.createElement("span"); s.className = "ripple";
  Object.assign(s.style, { width: `${size}px`, height: `${size}px`, left: `${e.clientX - r.left - size / 2}px`, top: `${e.clientY - r.top - size / 2}px` });
  host.appendChild(s); setTimeout(() => s.remove(), 650);
});

// Keys that open a screen: which one belongs to which is decided in nav-keys.js. Hidden screens get none.
let NAV_KEY_LIST = [], NAV_KEYS = {};
function applyNav() {
  // 隠した画面と、外したパックの画面。切り替えのある項目（ボード ＝ 状態別・カテゴリ別・Jira など）は、中の画面が全部外れたときだけ隠す
  const off = packOffRoutes(), hidden = new Set(D.ui?.nav_hidden || []);
  const packHide = (r) => NAV_SUBS[r] ? NAV_SUBS[r].every(([x]) => off.has(x) || !subShown(x)) : off.has(r);
  const links = $$("#nav a[data-route]");
  links.forEach((a) => {
    const label = a.querySelector("span");
    if (!label) return;
    const source = uiShellSource.get(label);
    const fallback = tr(source?.key || source?.text || (label.dataset.packDefaultLabel ??= label.textContent));
    const title = packNavTitle(a.dataset.route, fallback);
    if (label.textContent !== title) label.textContent = title;
  });
  links.forEach((a) => { if (packHide(a.dataset.route)) hidden.add(a.dataset.route); });
  links.forEach((a) => { a.hidden = a.dataset.route !== "chat" && hidden.has(a.dataset.route); const k = a.querySelector(".nav-key"); if (k) k.outerHTML = ""; });
  const vis = links.filter((a) => !a.hidden).map((a) => a.dataset.route);
  const { of: keyOf, kept } = navKeysAssign(vis, D.ui?.nav_keys, typeof PACK_KEYS === "object" ? PACK_KEYS : {});
  navKeysKept = kept;
  navKeysRemember();
  const byKey = "1234567890";   // the overview lists numbers first, then letters
  NAV_KEY_LIST = vis.filter((r) => keyOf[r]).map((r) => [keyOf[r], r])
    .sort(([a], [b]) => (byKey.indexOf(a) + 1 || 11) - (byKey.indexOf(b) + 1 || 11));
  // 単独のサイドバー項目から移した画面も、親が表示されている間は直接キーで開ける。
  NAV_KEY_LIST.push(...Object.entries(NAV_LETTERS).filter(([, r]) =>
    NAV_ALIAS[r] !== r && vis.includes(NAV_ALIAS[r]) && !off.has(r) && subShown(r)));
  NAV_KEYS = Object.fromEntries(NAV_KEY_LIST);
  NAV_KEY_LIST.forEach(([k, r]) => { const a = $(`#nav a[data-route="${r}"]`); if (a && !a.querySelector(".nav-key")) a.insertAdjacentHTML("beforeend", `<kbd class="nav-key">${k}</kbd>`); });
  if (typeof navTarget === "function") Object.keys(NAV_SUBS).forEach((g) => $(`#nav a[data-route="${g}"]`)?.setAttribute("href", "#/" + navTarget(g)));   // サイドバーの項目は、その中で最後に見た画面を開く
  navFoldersApply(links);
  $(".brand")?.setAttribute("href", "#/" + homeRoute());
  packWelcomeBadge();
  if (typeof navStyleApply === "function") navStyleApply();   // パック・拡張の項目にも名前の吹き出し
  if (typeof lookApply === "function") lookApply();   // 着せ替えのパックを入れた・外したとき
  if (typeof moveIndicator === "function") moveIndicator();
}
applyNav();
// showKeys（ショートカットキーの一覧）は app/js/features/keys.js
// Safari の全画面では Esc が「全画面の解除」になる。画面の Esc として使い切ったことにして解除させない
// （ほかの Esc の処理が済んでから。ダイアログの Esc は閉じるのに要るので除く）
addEventListener("load", () => addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !e.isComposing && !document.querySelector("dialog[open]")) e.preventDefault();
}));

let qTimer;
$("#search").addEventListener("input", (e) => { clearTimeout(qTimer); qTimer = setTimeout(() => { state.q = e.target.value.trim(); render(false); }, 120); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && drag) { endDrag(e, true); return; }
  if (e.key === "Escape" && $("#zoomOv")) { $("#zoomOv").remove(); return; }
  if (e.key === "Escape" && e.target.closest?.(".monaco-editor")) return;   // コードのエディタの中の Esc は、エディタのもの（検索を閉じるなど）
  if (e.key === "Escape" && e.target.closest?.("dialog[open]")) return;   // ダイアログの中の Esc は、そのダイアログを閉じるだけ（下の資料までは閉じない）
  if (e.key === "Escape") { if (drawer.classList.contains("open")) closeDrawer(); else if (document.activeElement.id === "search") { e.target.value = ""; state.q = ""; e.target.blur(); render(false); } }
  if (document.querySelector("dialog[open], .ds-modal")) return;
  const typing = (() => { const a = document.activeElement; return !!a && (/INPUT|TEXTAREA|SELECT/.test(a.tagName) || a.isContentEditable || !!a.closest?.("[contenteditable=true], .toastui-editor-popup, .monaco-editor")); })();  // 入力中（メモの見たままエディタも）は、ショートカットを効かせない
  if (e.key === "/" && !typing) { e.preventDefault(); $("#search").focus(); }
  // 入力中でも画面を移れるように: Alt+数字（数字キーと同じ画面へ。Alt+文字はブラウザのショートカットとぶつかるので数字だけ）
  const dg = !e.ctrlKey && !e.metaKey && e.altKey && (e.code.match(/^(?:Digit|Numpad)(\d)$/) || [])[1];
  if (dg && NAV_KEYS[dg]) { e.preventDefault(); location.hash = `#/${navTarget(NAV_KEYS[dg])}`; return; }
  // 入力欄で Esc → 入力欄から出る（その後は 1 や c などのキーがそのまま効く）。検索欄は上で消している
  if (e.key === "Escape" && typing && !drawer.classList.contains("open") && document.activeElement.id !== "search" && !e.target.closest?.(".monaco-editor")) { document.activeElement.blur(); return; }
  if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
    if (!e.defaultPrevented && !e.isComposing && route() === "today" && e.shiftKey && !drawer.classList.contains("open") && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { e.preventDefault(); stepDay(e.key === "ArrowLeft" ? -1 : 1); render(false); return; }
    if (e.key === "n" && EDIT) { e.preventDefault(); addTask(); return; }
    if (e.key === "?") { e.preventDefault(); showKeys(); return; }
    if (e.key === "m" || e.key === "M") { e.preventDefault(); voiceKey(); return; }   // 音声入力（チャットは入力欄へ、ほかは検索欄へ。voice-key.js）
    if (NAV_KEYS[e.key]) location.hash = `#/${navTarget(NAV_KEYS[e.key])}`;
  }
});
$("#keysBtn").addEventListener("click", showKeys);
$("#drawerClose").addEventListener("click", closeDrawer);
backdrop.addEventListener("click", closeDrawer);

async function copyText(s, msg) {
  try { await navigator.clipboard.writeText(s); }
  catch {
    const ta = document.createElement("textarea"); ta.value = s; document.body.appendChild(ta);
    try {
      ta.select();
      if (!document.execCommand("copy")) throw new Error();
    } catch {
      toast(tr("コピーできませんでした"), "err");
      return false;
    } finally { ta.remove(); }
  }
  toast(msg || tr("パスをコピーしました"));
  return true;
}
let toastT;
function toastHide() {
  $("#toast").classList.remove("show");
  clearTimeout(toastT);
  toastT = null;
}
// A toast moves above any chat composer it would cover, so a press meant for the composer never lands on it.
function toastPlace() {
  const t = $("#toast");
  if (typeof webNativeNotices === "function") webNativeNotices();   // beside the page drawn by the Mac app
  const half = t.offsetWidth / 2, mid = t.offsetLeft;
  const tops = $$(".chat-box:not(.orb-morph *)").map((el) => el.getBoundingClientRect())
    .filter((r) => r.width && r.left < mid + half && r.right > mid - half && r.bottom > innerHeight - 28 - t.offsetHeight)
    .map((r) => r.top);
  const bottom = tops.length ? Math.min(innerHeight - Math.min(...tops) + 10, innerHeight - t.offsetHeight - 10) : 28;
  document.body.style.setProperty("--toast-bottom", `${Math.round(bottom)}px`);
}
addEventListener("resize", () => { if (toastT) toastPlace(); });
document.addEventListener("input", () => { if (toastT) requestAnimationFrame(toastPlace); });   // the composer grows while typing
// tap: what pressing anywhere on the toast does (e.g. open the clipped memo). Such a toast stays a little longer
function toast(msg, kind = "ok", action = null, tap = null) {
  const t = $("#toast");
  if (typeof motionToastStack === "function") motionToastStack(t);   // the toast on screen steps back behind the new one
  t.className = `toast ${kind}${tap ? " tap" : ""}`;
  const actionBtn = action?.icon
    ? `<button type="button" class="toast-act" aria-label="${esc(action.label)}" title="${esc(action.label)}">${action.icon}</button>`
    : action ? `<button type="button" class="toast-act">${action.lead ?? I.undo}${esc(action.label)}</button>` : "";
  t.innerHTML = `${kind === "ok" ? I.check : I.alert}<span>${esc(msg)}</span>${actionBtn}`;
  if (action) $(".toast-act", t).onclick = (e) => { e.stopPropagation(); toastHide(); action.run?.(); };
  t.onclick = tap ? () => { toastHide(); tap(); } : null;
  t.title = tap ? tr("押すと開きます") : "";
  toastPlace();
  t.classList.add("show");
  clearTimeout(toastT);
  toastT = setTimeout(toastHide, action || tap ? 8000 : 6000);
}
// 別の場所（Claude など）で YAML が更新されたら、画面に戻ったときに取り込む
if (SERVED) {
  let busy = false, lastInput = 0, pullLater = 0;
  // スクロール・入力・クリックの最中に描き直すと画面が動いて見える。手が止まって少したつまで待つ
  ["wheel", "scroll", "pointerdown", "keydown", "touchmove"].forEach((ev) => document.addEventListener(ev, () => { lastInput = Date.now(); }, { capture: true, passive: true }));
  const pull = async () => {
    if (busy || drag || document.hidden) return;
    const idle = Date.now() - lastInput;
    if (idle < 1500) { clearTimeout(pullLater); pullLater = setTimeout(pull, 1500 - idle + 50); return; }
    busy = true;
    try {
      const j = await api("/api/data");
      if (JSON.stringify([j.data.projects, j.data.daily, j.data.people, j.data.contacts, j.data.profile, j.data.ui, j.data.capacity?.as_of, j.data.capacity?.external, j.data.meeting_notes]) !== JSON.stringify([D.projects, D.daily, D.people, D.contacts, D.profile, D.ui, D.capacity?.as_of, D.capacity?.external, D.meeting_notes])) {
        apply(j.data, false, { ifChanged: true });   // 今の画面の中身が変わらなければ描き直さない
        if (!toastT) toast(tr("最新のデータを取り込みました"));
      } else if (packWelcomeRefresh(j.data.packs) && route() === "packs") render(false);
    } catch {}
    busy = false;
  };
  window.addEventListener("focus", pull); document.addEventListener("visibilitychange", pull);
  setInterval(() => {
    const c = D.capacity?.external;
    if (c?.pending || (c?.at && Date.now() / 1000 >= c.at + 900)) pull();
  }, 60000);
  if (D.capacity?.as_of !== iso(new Date()) || calendarPending()) pull(); // 日付が変わってから初めて開いたとき
}

function redirectCodexBookmark() {
  if (!/^#\/?codex(?=\?|$)/.test(location.hash)) return;
  history.replaceState(history.state, "", location.hash.replace(/^#\/?codex/, "#/claude"));
  CL.agent = "codex";
  CL.data = CL.cache.codex || null;
}

window.addEventListener("hashchange", () => {
  if (drawer.classList.contains("open")) closeDrawer();
  redirectCodexBookmark();
  const session = chatNoticeSession();
  render(!session);
  if (session) chatOpenNotice(session);
});
window.addEventListener("resize", moveIndicator);

if (EDIT) $("#addBtn").hidden = false;
const eb = $("#editBtn");
if (eb) { eb.hidden = !SERVED; eb.classList.toggle("on", EDIT); eb.setAttribute("aria-pressed", EDIT); eb.title = eb.ariaLabel = EDIT ? tr("編集モード: オン（押すとオフ）") : tr("編集モード: オフ（押すとオン）"); eb.removeAttribute("data-l10n-attrs"); }
// A first-day draft can be on a later workday. Keep that day across the edit-mode reload.
const editViewDay = sessionStorage.getItem("edit-view-day");
sessionStorage.removeItem("edit-view-day");
if (editViewDay && route() === "today" && /^\d{4}-\d{2}-\d{2}$/.test(editViewDay)) {
  state.day = editViewDay === iso(TODAY) ? null : editViewDay;
}
// Right after switching, say what the mode allows (the switch reloads the page)
{ const was = sessionStorage.getItem("edit-toggled"); sessionStorage.removeItem("edit-toggled"); if (was && SERVED) setTimeout(() => toast(EDIT ? tr("編集モードをオンにしました。完了のチェック・ドラッグ・時間割・タスクの追加と編集ができます") : tr("編集モードをオフにしました。画面は見るだけになります")), 400); }
const settingsBtn = $("#settingsBtn");
if (settingsBtn) settingsBtn.innerHTML = I.settings;
if (!COLUMN_FRAME) { renderNotifyBtn(); loadNotifyWin().then(notifyCheck); syncNotificationHistory(); }
redirectCodexBookmark();
const noticeSession = chatNoticeSession();
Bridge.on("render", startAfterPaint);
Bridge.on("data", () => {
  navFoldersApply(navFolderLinks());
  moveIndicator();
});
packRestoreScroll();
renderChrome(); render(false); startupDone();
if (SERVED) chatOutbox.read().then(queued => {
  if (queued.length) chatRecoverOutbox();
}).catch(() => {});
if (noticeSession) chatOpenNotice(noticeSession);
if (params.get("task")) openTask(params.get("task"));
if (params.get("day")) openDay(params.get("day"));
// 個人の拡張（ワークスペースの extensions/）を読み込み、画面が増えていれば描き直す
loadDeps();   // 部品の版と脆弱性（サーバーが1日1回調べた結果。古ければ調べ直す）
if (COLUMN_FRAME) $("#view").addEventListener("click", event => {
  if (event.target.closest("[data-column-reload]") && !Object.hasOwn(VIEWS, route())) location.reload();
});
loadExtensions().then((xs) => {
  columnViewsReady = true;
  if (xs.length || (COLUMN_FRAME && !Object.hasOwn(VIEWS, route()))) {
    const r = (location.hash.replace(/^#\/?/, "").split("?")[0] || homeRoute());
    if (EXT_OWNER[r] || $("#view").dataset.route !== route()) render(false);
    else if (r !== "chat") render(false, { ifChanged: true });   // blocks added with Bridge.slot, and errors on the Packs screen
    refreshDeveloperViews();
    renderChrome(); moveIndicator();
  }
  restoreScreenColumns();
  globalThis.extCheckAfterUpdate?.();   // does not hold up the first drawing
});
