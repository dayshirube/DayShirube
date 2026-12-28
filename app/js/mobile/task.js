/* Bridge — スマホの画面: タスク（タスクタブ・今日のフォーカスの行と、押すと下から出る詳細）
 * 詳細では、状態の切り替え（未着手・進行中・待ち・完了）・次の一手の書き換え・再開メモ・記録・リンクを見る。
 * 使う API は PC の画面と同じ: /api/status（状態。元に戻せる）・/api/task（action: update で次の一手・待っているもの）
 * mobile.js より先に読み込む。M・D・$・esc・api・toast・render・openSheet・closeSheet・IC・STATUS は mobile.js のもの */
"use strict";

const ST_ALL = { todo: "未着手", doing: "進行中", waiting: "待ち", done: "完了" };
const PRI_JA = { high: "優先度 高", low: "優先度 低" };
const taskById = (id) => tasks().find((t) => t.id === id);
function dueBadge(t) {
  if (!t.due) return "";
  const today = iso(new Date()), soon = iso(new Date(Date.now() + 3 * 864e5)), d = String(t.due).slice(0, 10), [, m, dd] = d.split("-").map(Number);
  const target = t.due_type === "target";   // a self-set aim: passing it is not "overdue"
  const cls = d < today ? (target ? "soon" : "over") : d === today ? "today" : d <= soon ? "soon" : "";
  const weekday = uiWeekday(new Date(d + "T00:00"), uiLanguage === "ja" ? "narrow" : "short");
  const label = target ? tr("目安") + " " : d < today ? tr("期限切れ") + " " : d === today ? tr("今日まで") + " " : "";
  return `<span class="badge ${cls}">${label}${m}/${dd}${uiLanguage === "ja" ? `（${weekday}）` : ` (${weekday})`}</span>`;
}
// 一覧の1行。丸で完了、ほかの所を押すと詳細
function taskRow(t, { compact = false } = {}) {
  // 札は「進行中」「待ち」だけ（未着手は札なし）。札も期限も無ければ行を出さない
  const meta = (t.status !== "todo" ? `<span class="badge st-${t.status}">${tr(STATUS[t.status] || t.status)}</span>` : "") + dueBadge(t) + (t.status === "waiting" && t.waiting_for ? `<span>${esc(t.waiting_for)}</span>` : "");
  return `<div class="m-task${compact ? " compact" : ""}" style="--pc:${t.pc}"><button class="m-check" data-done="${esc(t.id)}" aria-label="${tr("{0} を完了にする", { 0: esc(t.title) })}">${IC.check}</button>
    <div class="m-task-body" role="button" tabindex="0" data-task-open="${esc(t.id)}" aria-label="${tr("{0} の詳細", { 0: esc(t.title) })}">
      <div class="m-task-top"><i class="dot"></i><span class="m-proj">${esc(t.proj.short || t.proj.name || "")}</span><span class="m-task-id">${esc(t.id)}</span></div>
      <div class="m-task-title">${esc(t.title)}</div>
      ${meta ? `<div class="m-task-meta">${meta}</div>` : ""}
      ${t.next_action && !compact ? `<div class="m-task-next">${IC.corner}<span>${esc(t.next_action)}</span></div>` : ""}</div></div>`;
}

// ================= タスクタブ =================
const FILTERS = { open: "すべて", doing: "進行中", waiting: "待ち", due: "期限あり" };
const FILTER_FN = { open: () => true, doing: (t) => t.status === "doing", waiting: (t) => t.status === "waiting", due: (t) => !!t.due };
const byDue = (a, b) => (a.due && b.due ? String(a.due).localeCompare(String(b.due)) : a.due ? -1 : b.due ? 1 : 0) || ({ doing: 0, todo: 1, waiting: 2 }[a.status] - { doing: 0, todo: 1, waiting: 2 }[b.status]);
function viewTasks() {
  const all = tasks().filter((t) => STATUS[t.status]);
  const xs = all.filter(FILTER_FN[M.filter]).sort(byDue);
  const seg = `<div class="m-seg" role="group" aria-label="${tr("絞り込み")}">${Object.entries(FILTERS).map(([k, n]) => `<button data-filter="${k}" class="${M.filter === k ? "on" : ""}" aria-pressed="${M.filter === k}">${tr(n)}<small>${all.filter(FILTER_FN[k]).length}</small></button>`).join("")}</div>`;
  const add = mobileTaskProjects().length
    ? `<button type="button" class="m-icon" data-mobile-task-add aria-label="${tr("タスクを追加")}">${IC.plus}</button>` : "";
  return `<div class="m-seg-row">${seg}${add}</div><section class="m-panel">${xs.length ? xs.map((t) => taskRow(t)).join("") : `<div class="m-empty"><b>${M.filter === "open" ? tr("終わっていないタスクはありません") : tr("{0}のタスクはありません", { 0: tr(FILTERS[M.filter]) })}</b></div>`}</section>`;
}

function mobileTaskProjects() {
  return (D?.projects || []).filter((project) => !["done", "paused", "dropped"].includes(project.status));
}

function openMobileTaskAdd() {
  const projects = mobileTaskProjects();
  if (!projects.length) return;
  const label = tr("タスクを追加");
  const last = localStorage.getItem("focus-add-proj");
  const selected = projects.find((project) => project.id === last)
    || projects.find((project) => project.id === "misc") || projects[0];
  const sheet = openSheet(`<div class="m-sheet-head"><b>${label}</b>${mClose()}</div>
    <div class="m-sheet-body">
      <form class="m-edit" data-mobile-task-form>
        <label>${tr("タイトル")}<input class="m-input" name="title" type="text" maxlength="200" required></label>
        <label>${tr("大枠")}<select class="m-input" name="project">${projects.map((project) =>
          `<option value="${esc(project.id)}"${project.id === selected.id ? " selected" : ""}>${esc(project.name || project.id)}</option>`
        ).join("")}</select></label>
        <div class="m-edit-foot"><button class="m-btn" type="submit">${tr("追加")}</button></div>
      </form>
    </div>`, label, "m-task-sheet");
  M.sheet = true;
  sheet.querySelector("input").focus();
}

const taskWrite = (body) => apiOnce("/api/task", body);   // resend-safe (mobile.js)

document.addEventListener("submit", async (event) => {
  const form = event.target.closest?.("[data-mobile-task-form]");
  if (!form) return;
  event.preventDefault();
  if (form.elements.title.disabled) return;
  const title = form.elements.title.value.trim();
  if (!title) { form.elements.title.focus(); return; }
  const project = form.elements.project.value;
  for (const field of form.elements) field.disabled = true;
  try {
    const { data, result } = await taskWrite({ action: "add", project, title });
    localStorage.setItem("focus-add-proj", project);
    D = data;
    mcache.set("data", D);
    M.filter = "open";
    if (form.closest(".m-sheet-bg:not(.out)")?.isConnected) closeSheet();
    render();
    toast(tr("{0} を追加しました{1}", { 0: result.id, 1: result.inbox ? tr("（未整理）") : "" }));
  } catch (error) {
    for (const field of form.elements) field.disabled = false;
    if (form.closest(".m-sheet-bg:not(.out)")?.isConnected) form.querySelector("button[type=submit]").focus({ preventScroll: true });
    toast(tr("追加できませんでした: {0}", { 0: error.message }), { err: true });
  }
});

// ================= 状態を変える（元に戻せる） =================
async function setStatus(id, status, extra = {}) {
  const t = taskById(id); if (!t || t.status === status) return false;
  try {
    const j = await api("/api/status", { id, status, ...extra });
    const prev = { id, status: t.status, ...j.result.prev };
    D = j.data; render(); paintTaskSheet();
    toast(tr("{0} を「{1}」にしました", { 0: id, 1: tr(ST_ALL[status]) }), { label: tr("元に戻す"), run: async () => {
      try { D = (await api("/api/status", { undo: j.result.undo, fallback: prev })).data; render(); paintTaskSheet(); toast(tr("元に戻しました")); }
      catch (e) { toast(tr("元に戻せませんでした: {0}", { 0: e.message }), { err: true }); }
    } });
    return true;
  } catch (e) { toast(tr("更新できませんでした: {0}", { 0: e.message }), { err: true }); return false; }
}
async function doneTask(id, btn) {
  const row = btn.closest(".m-task"); row?.classList.add("done"); btn.disabled = true;
  if (!(await setStatus(id, "done"))) { row?.classList.remove("done"); btn.disabled = false; }
}
async function updateTask(id, fields, label) {
  try {
    const j = await taskWrite({ action: "update", id, fields });
    if (!j.result.changed?.length) { toast(tr("変更はありません")); return true; }
    D = j.data; render(); paintTaskSheet();
    if (!j.result.undo) { toast(tr("{0}を変えました", { 0: label })); return true; }   // a resent request that was already saved
    toast(tr("{0}を変えました", { 0: label }), { label: tr("元に戻す"), run: async () => {
      try { D = (await api("/api/status", { undo: j.result.undo })).data; render(); paintTaskSheet(); toast(tr("元に戻しました")); }
      catch (e) { toast(tr("元に戻せませんでした: {0}", { 0: e.message }), { err: true }); }
    } });
    return true;
  } catch (e) { toast(tr("変えられませんでした: {0}", { 0: e.message }), { err: true }); return false; }
}

// ================= 詳細（下から出るシート） =================
// M.taskSheet = { id, edit: null | "next" | "waiting", logAll }
const linkUrl = (l) => typeof l === "string" ? l : l?.url || "";
const linkTitle = (l) => typeof l === "string" ? l.replace(/^https?:\/\//, "").slice(0, 60) : l?.title || linkUrl(l);
function taskSheetHtml(t) {
  const S = M.taskSheet, log = (t.log || []).slice().reverse(), links = (t.links || []).filter((l) => /^https?:\/\//.test(linkUrl(l)) || mdocTaskPath(l));
  const field = (k, label, val, ph) => S.edit === k
    ? `<form class="m-edit" data-task-save="${k}"><textarea class="m-input" name="v" rows="3" maxlength="300" placeholder="${esc(ph)}" aria-label="${esc(label)}">${esc(val || "")}</textarea>
        <div class="m-edit-foot"><button type="button" class="m-btn ghost" data-task-edit="">${tr("やめる")}</button><button class="m-btn" type="submit">${k === "waiting" && t.status !== "waiting" ? tr("待ちにする") : tr("保存")}</button></div></form>`
    : `<textarea class="m-inline" data-inline="${k}" rows="1" maxlength="300" placeholder="${esc(ph)}" aria-label="${esc(label)}" enterkeyhint="done">${esc(val || "")}</textarea>`;
  return `<div class="m-sheet-head" style="--pc:${t.pc}"><div class="m-task-top"><i class="dot"></i><span class="m-proj">${esc(t.proj.name || "")}</span><span class="m-task-id">${esc(t.id)}</span></div>
      ${mClose()}</div>
    <div class="m-sheet-body">
      <h2 class="m-ts-title">${esc(t.title)}</h2>
      ${t.assignee ? `<div>${tr("担当")} · ${esc(t.assignee)}</div>` : ""}
      <div class="m-task-meta">${dueBadge(t)}${PRI_JA[t.priority] ? `<span class="badge">${tr(PRI_JA[t.priority])}</span>` : ""}${t.estimate_h ? `<span class="badge">${tr("見積")} ${esc(t.estimate_h)}${tr("時間")}</span>` : ""}</div>
      <div class="m-seg m-ts-st" role="group" aria-label="${tr("状態")}">${Object.entries(ST_ALL).map(([k, n]) => `<button data-task-st="${k}" class="${t.status === k ? "on" : ""}" aria-pressed="${t.status === k}">${tr(n)}</button>`).join("")}</div>
      ${S.edit === "waiting" || t.status === "waiting" ? `<div class="m-ts-sec"><h3>${tr("待っているもの")}</h3>${field("waiting", tr("待っているもの"), t.waiting_for, tr("誰の・何を待っていますか"))}</div>` : ""}
      <div class="m-ts-sec"><h3>${tr("次の一手")}</h3>${field("next", tr("次の一手"), t.next_action, tr("15〜60分で手を付けられる具体的な行動"))}</div>
      ${t.resume_note ? `<div class="m-ts-sec"><h3>${tr("再開メモ")}</h3><div class="m-ts-note">${esc(String(t.resume_note).trim())}</div></div>` : ""}
      ${links.length ? `<div class="m-ts-sec"><h3>${tr("リンク")}</h3>${links.map((l) => mdocTaskPath(l) ? `<button type="button" class="m-ts-link" data-mdoc="${esc(mdocTaskPath(l))}">${esc(linkTitle(l))}</button>` : `<a class="m-ts-link" href="${esc(linkUrl(l))}" target="_blank" rel="noopener">${esc(linkTitle(l))}</a>`).join("")}</div>` : ""}
      ${log.length ? `<div class="m-ts-sec"><h3>${tr("記録")}</h3><ul class="m-ts-log">${(S.logAll ? log : log.slice(0, 5)).map((x) => `<li><time>${esc(String(x.date || "").slice(5).replace("-", "/"))}</time><span>${esc(x.note || "")}</span></li>`).join("")}</ul>
        ${log.length > 5 && !S.logAll ? `<button class="m-more" data-task-logall>${tr("{0}{1}件を見る", { 0: tr("残り"), 1: log.length - 5 })}</button>` : ""}</div>` : ""}
      <button class="m-btn ghost m-ts-chat" data-task-chat="${esc(t.id)}">${IC.chat}${tr("このタスクをチャットで相談")}</button>
    </div>`;
}
function openTask(id) { if (!taskById(id)) return; M.taskSheet = { id, edit: null, logAll: false }; paintTaskSheet(); }
function paintTaskSheet() {
  const S = M.taskSheet; if (!S) return;
  const t = taskById(S.id); if (!t) { closeSheet(); return; }
  const statusFocus = document.activeElement?.matches("[data-task-st]:focus-visible, .m-task-sheet #m-toast button:focus-visible");
  const scroll = $(".m-sheet-body")?.scrollTop || 0;
  openSheet(taskSheetHtml(t), tr("{0} の詳細", { 0: t.id }), "m-task-sheet");
  const b = $(".m-sheet-body"); if (b) b.scrollTop = scroll;
  if (statusFocus) $(".m-task-sheet [data-task-st].on")?.focus({ preventScroll: true });
  document.querySelectorAll(".m-inline").forEach(grow);
  const ta = $(".m-edit textarea"); if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
}
document.addEventListener("click", (e) => {
  if (!e.target.closest) return;
  if (e.target.closest("[data-mobile-task-add]")) { openMobileTaskAdd(); return; }
  const o = e.target.closest("[data-task-open]"); if (o) { openTask(o.dataset.taskOpen); return; }
  const S = M.taskSheet; if (!S) return;
  const st = e.target.closest("[data-task-st]");
  if (st) {
    const to = st.dataset.taskSt, t = taskById(S.id);
    if (to === "waiting" && t.status !== "waiting") { S.edit = "waiting"; paintTaskSheet(); return; }   // 待ちは、何を待っているかを書いてから
    setStatus(S.id, to); return;
  }
  const ed = e.target.closest("[data-task-edit]"); if (ed) { S.edit = ed.dataset.taskEdit || null; paintTaskSheet(); return; }
  if (e.target.closest("[data-task-logall]")) { S.logAll = true; paintTaskSheet(); return; }
  const ch = e.target.closest("[data-task-chat]");
  if (ch) { const t = taskById(ch.dataset.taskChat); closeSheet(); chatDraft(tr("{0}「{1}」について、", { 0: t.id, 1: t.title })); }
});
document.addEventListener("keydown", (e) => { const o = e.target.closest?.("[data-task-open]"); if (o && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openTask(o.dataset.taskOpen); } });
document.addEventListener("submit", async (e) => {
  const f = e.target.closest?.("[data-task-save]"); if (!f) return;
  e.preventDefault();
  const S = M.taskSheet, t = taskById(S.id), v = f.v.value.trim(), k = f.dataset.taskSave;
  f.querySelectorAll("button, textarea").forEach((x) => (x.disabled = true));
  let ok;
  if (k === "waiting" && t.status !== "waiting") {
    if (!v) { toast(tr("何を待っているかを書いてください"), { err: true }); ok = false; }
    else ok = await setStatus(S.id, "waiting", { waiting_for: v });
  } else if (k === "next" && !v) { toast(tr("次の一手は空にできません"), { err: true }); ok = false; }
  else ok = await updateTask(S.id, k === "next" ? { next_action: v } : { waiting_for: v }, k === "next" ? tr("次の一手") : tr("待っているもの"));
  if (ok) S.edit = null;
  paintTaskSheet();
});

// ================= 次の一手・待っているもの: 文字をそのまま押して書き換え、離れたら保存（元に戻せる） =================
const grow = (ta) => { ta.style.height = "auto"; ta.style.height = ta.scrollHeight + "px"; };
const inlineOld = (k) => { const t = taskById(M.taskSheet?.id); return (k === "next" ? t?.next_action : t?.waiting_for) || ""; };
document.addEventListener("input", (e) => { if (e.target.classList?.contains("m-inline")) grow(e.target); });
document.addEventListener("keydown", (e) => {
  const ta = e.target.closest?.(".m-inline"); if (!ta) return;
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); ta.blur(); }
  if (e.key === "Escape") { e.stopPropagation(); ta.value = inlineOld(ta.dataset.inline); grow(ta); ta.blur(); }
});
document.addEventListener("focusout", (e) => {
  const ta = e.target.closest?.(".m-inline"); if (!ta || !M.taskSheet) return;
  const k = ta.dataset.inline, v = ta.value.trim(), old = inlineOld(k).trim();
  if (v === old) return;
  if (k === "next" && !v) { ta.value = old; grow(ta); toast(tr("次の一手は空にできません"), { err: true }); return; }
  updateTask(M.taskSheet.id, k === "next" ? { next_action: v } : { waiting_for: v }, k === "next" ? tr("次の一手") : tr("待っているもの"));
});
