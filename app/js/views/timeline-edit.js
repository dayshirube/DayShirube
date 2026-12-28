/* Bridge — 時間割の編集
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= タイムラインの編集（serve 経由で daily の時間割に書き込む） =================
const KINDS_TL = [["🎯", "集中作業"], ["🗓", "会議"], ["💬", "連絡・ヒアリング"], ["📝", "棚卸"], ["", "その他（記号なし）"]];
const splitKind = (title) => { const m = String(title || "").match(/^(🎯|🗓|💬|📝)\s*/u); return m ? [m[1], title.slice(m[0].length)] : ["", title || ""]; };
const blockLabel = (b) => { const name = planTitle(splitKind(b.title)[1]) || tr("無題"); return uiLanguage === "ja" ? `「${name}」` : `“${name}”`; };
function planBlocks() {
  const plan = D.daily?.[iso(VDAY())];
  if (plan?.blocks?.length) return plan.blocks.map((b) => ({ ...b }));
  // 計画が無い日は、固定会議と昼休みを土台にする
  const out = meetingsFor(VDAY()).map((m) => ({ start: fmtHM(m.s), end: fmtHM(m.e), title: `🗓 ${m.title}`, task: null, action: null }));
  if (lunchFor(VDAY())) out.push({ start: lunchFor(VDAY()).start, end: lunchFor(VDAY()).end, title: "昼休み", task: null, action: null });
  return out;
}
async function saveBlocks(blocks, change) {
  try {
    const d = VDAY();
    const j = await api("/api/daily", { date: iso(d), blocks, change: same(d, TODAY) ? change : tr("{0}の{1}", { 0: mdw(d), 1: change }) });
    apply(j.data);
    toast(tr("時間割を更新しました"), "ok", { label: tr("元に戻す"), run: () => undoChange(j.result.undo) });
    return true;
  } catch (err) { toast(tr("保存できませんでした: {0}", { 0: err.message }), "err"); apply(D, false); return false; }
}
function editBlock(bi, preset) {
  const blocks = planBlocks();
  const isNew = bi == null; const b = isNew ? preset : blocks[bi];
  const [kind, body] = splitKind(b.title), shown = planTitle(body);   // left as shown, the saved title stays as it was
  const opts = TASKS.filter((t) => isActive(t) || t.id === b.task).sort(sortTasks);
  return new Promise((resolve) => {
    const dlg = document.createElement("dialog"); dlg.className = "ask tl-dlg";
    dlg.innerHTML = `<form method="dialog">
      <h3>${isNew ? tr("予定を追加") : tr("予定を編集")}</h3>
      <div class="row2"><label>${tr("開始")}<input type="time" name="start" step="300" value="${esc(b.start)}" required></label><label>${tr("終了")}<input type="time" name="end" step="300" value="${esc(b.end)}" required></label></div>
      <label>${tr("種類")}<select name="kind">${KINDS_TL.map(([k, l]) => `<option value="${k}" ${k === kind ? "selected" : ""}>${k ? k + " " : ""}${tr(l)}</option>`).join("")}</select></label>
      <label>${tr("内容")}<input name="title" value="${esc(shown)}" placeholder="${tr("例: Jiraダッシュボード：仕上げ")}" required></label>
      <label>${tr("タスク")}<select name="task"><option value="">${tr("なし")}</option>${opts.map((t) => `<option value="${esc(t.id)}" ${t.id === b.task ? "selected" : ""}>${esc(t.id)} ${esc(t.title)}</option>`).join("")}</select></label>
      <label>${tr("一手（任意）")}<input name="action" value="${esc(b.action || "")}" placeholder="${tr("この枠でやる具体的な一手")}"></label>
      <p class="err" hidden></p>
      ${askActions(isNew ? tr("追加") : tr("保存"), { left: isNew ? "" : `<button value="delete" class="btn danger" formnovalidate>${tr("{0}削除", { 0: I.trash })}</button>` })}
    </form>`;
    document.body.appendChild(dlg);
    const f = $("form", dlg);
    // タスクを選んだら、内容・一手が空なら埋める
    f.task.addEventListener("change", () => { const t = BY_ID[f.task.value]; if (!t) return; if (!f.kind.value) f.kind.value = "🎯";   // タスクを付けた枠は集中作業に（記号が無いと、見積と実績に数えない）
      if (!f.title.value.trim()) f.title.value = t.title; if (!f.action.value.trim()) f.action.value = t.next_action || ""; });
    f.addEventListener("submit", (e) => {
      if (e.submitter?.value === "ok" && f.end.value <= f.start.value) { e.preventDefault(); const er = $(".err", dlg); er.hidden = false; er.textContent = tr("終了は開始より後にしてください"); }
    });
    dlg.addEventListener("close", async () => {
      const v = dlg.returnValue; const vals = { start: f.start.value, end: f.end.value, title: `${f.kind.value ? f.kind.value + " " : ""}${f.title.value.trim() === shown ? body : f.title.value.trim()}`, task: f.task.value || null, action: f.action.value.trim() || null };
      dlg.remove();
      if (v === "ok") {
        if (isNew) { blocks.push(vals); resolve(await saveBlocks(blocks, tr("{0}（{1}-{2}）を追加", { 0: blockLabel(vals), 1: vals.start, 2: vals.end }))); }
        else { blocks[bi] = vals; resolve(await saveBlocks(blocks, tr("{0}を編集{1}", { 0: blockLabel(b), 1: b.start !== vals.start || b.end !== vals.end ? (uiLanguage === "ja" ? `（${b.start}-${b.end} → ${vals.start}-${vals.end}）` : ` (${b.start}–${b.end} → ${vals.start}–${vals.end})`) : "" }))); }
      } else if (v === "delete") {
        blocks.splice(bi, 1); resolve(await saveBlocks(blocks, tr("{0}（{1}-{2}）を削除", { 0: blockLabel(b), 1: b.start, 2: b.end })));
      } else resolve(false);
    });
    dlg.showModal(); (isNew ? f.title : f.start).focus();
  });
}
// 枠にタスクを付ける。記号の無い枠は 🎯（集中作業）にする（🎯・💬 の枠だけが、見積と実績に数えられる）
function linkedBlock(b, id) {
  const [kind, body] = splitKind(b.title); const t = BY_ID[id];
  return { ...b, title: kind ? b.title : `🎯 ${body}`, task: id, action: b.action || t?.next_action || null };
}
// 枠の「＋タスク」: 終わっていないタスクから選ぶ。合うものが無ければ、その場で作って付ける
function linkBlock(bi) {
  const blocks = planBlocks(); const b = blocks[bi]; if (!b) return;
  const opts = TASKS.filter(isActive).sort((x, y) => String(y.last_touched || "").localeCompare(String(x.last_touched || "")) || sortTasks(x, y));
  const projs = PROJECTS.filter((p) => p.status !== "done"); const defaultProject = taskAddProject(projs);
  const dlg = document.createElement("dialog"); dlg.className = "ask tl-dlg tl-link-dlg";
  dlg.innerHTML = `<form method="dialog">
    <h3>${tr("{0}–{1} {2} のタスク", { 0: esc(b.start), 1: esc(b.end), 2: esc(blockLabel(b)) })}</h3>
    ${opts.length > 8 ? `<input name="q" type="search" placeholder="${tr("タスクを絞り込む")}" autocomplete="off">` : ""}
    <div class="tl-link-list">${opts.map((t) => `<button type="button" class="tl-link-opt" data-id="${esc(t.id)}" style="--pc:${t.project.color}"><span class="task-id">${esc(t.id)}</span><b>${esc(t.title)}</b><small>${esc(t.project.short || t.project.name)}・${tr(STATUS[t.status] || t.status)}</small></button>`).join("") || `<div class="sub">${tr("終わっていないタスクがありません。下で作れます。")}</div>`}</div>
    ${projs.length ? `<div class="tl-link-new"><input name="title" placeholder="${tr("新しいタスクを作って付ける（タイトル）")}" value="" autocomplete="off"><select name="project" aria-label="${tr("大枠")}">${projs.map((p) => `<option value="${esc(p.id)}" ${p.id === defaultProject ? "selected" : ""}>${esc(p.short || p.name)}</option>`).join("")}</select><button type="button" class="btn primary" data-new>${tr("作って付ける")}</button></div>` : ""}
    <p class="err" hidden></p>
    ${askActions(null)}
  </form>`;
  document.body.appendChild(dlg);
  const f = dlg.querySelector("form");
  const link = async (id) => { dlg.close(); blocks[bi] = linkedBlock(b, id); await saveBlocks(blocks, tr("{0}に {1} を紐づけ", { 0: blockLabel(b), 1: id })); };
  f.q?.addEventListener("input", () => { const q = f.q.value.trim().toLowerCase(); dlg.querySelectorAll(".tl-link-opt").forEach((x) => (x.hidden = !!q && !x.textContent.toLowerCase().includes(q))); });
  dlg.addEventListener("click", async (e) => {
    const o = e.target.closest(".tl-link-opt"); if (o) { link(o.dataset.id); return; }
    if (!e.target.closest("[data-new]")) return;
    const title = f.title.value.trim(), er = dlg.querySelector(".err"); if (!title) { f.title.focus(); return; }
    try { const j = await api("/api/task", { action: "add", project: f.project.value, title, next_action: b.action || title }); apply(j.data, false); localStorage.setItem("focus-add-proj", f.project.value); link(j.result.id); }
    catch (err) { er.hidden = false; er.textContent = tr("作れませんでした: {0}", { 0: err.message }); }
  });
  f.title?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); dlg.querySelector("[data-new]").click(); } });
  dlg.addEventListener("close", () => dlg.remove());
  dlg.showModal(); (f.q || f.title || dlg.querySelector(".tl-link-opt"))?.focus();
}
document.addEventListener("click", (e) => { const b = e.target instanceof Element && e.target.closest("[data-tl-link]"); if (!b) return; e.stopPropagation(); linkBlock(+b.dataset.tlLink); }, true);
// チャットで作業を記録したとき: 今の時刻の枠にそのタスクを付ける（会議・棚卸・昼休み・空きは除く。別のタスクがあれば並べる）
async function linkNowBlock(id) {
  const day = iso(new Date()), plan = D.daily?.[day]; if (!SERVED || !plan?.blocks?.length || !BY_ID[id]) return;
  const now = nowMin(), blocks = plan.blocks.map((x) => ({ ...x }));
  const bi = blocks.findIndex((x) => hm(x.start) <= now && now < hm(x.end) && !/🗓|📝|不参加|昼休み|空き/.test(x.title)); if (bi < 0) return;
  const b = blocks[bi], have = String(b.task || "").match(/[A-Z][A-Z0-9]*-\d+/g) || []; if (have.includes(id)) return;
  // 別のタスクが付いていれば並べる（実績は等分）。tasks.py worklog の link_now_block と同じ動き
  blocks[bi] = have.length ? { ...b, title: /^(🎯|💬)/u.test(b.title) ? b.title : `🎯 ${b.title}`, task: [...have, id].join(", ") } : linkedBlock(b, id);
  try { const j = await api("/api/daily", { date: day, blocks, change: tr("{0}に {1} を紐づけ（作業の記録から）", { 0: blockLabel(b), 1: id }) }); apply(j.data, false);
    toast(tr("今の枠（{0}–{1} {2}）に {3} を付けました", { 0: b.start, 1: b.end, 2: planTitle(splitKind(b.title)[1]), 3: id }), "ok", { label: tr("元に戻す"), run: () => undoChange(j.result.undo) }); } catch {}
}
// ドラッグで移動・下端で長さ変更（5分刻み）。動かさずに離したら編集ダイアログ
let tl = null;
document.addEventListener("pointerdown", (e) => {
  if (!EDIT || e.button !== 0) return;
  const line = e.target.closest(".timeline.tl-edit"); if (!line || e.target.closest(".tl-note, .tl-personal")) return;
  const blk = e.target.closest(".tl-block[data-bi]");
  const t0 = +line.dataset.t0, px = +line.dataset.px;
  if (!blk) {
    // 空き（または空き時間ブロック）をクリック → 追加
    const y = e.clientY - line.getBoundingClientRect().top; const at = Math.floor((t0 + y / px) / 15) * 15;
    tl = { add: true, at, free: e.target.closest("[data-free]")?.dataset.free };
    return;
  }
  e.preventDefault();
  const b = planBlocks()[+blk.dataset.bi];
  tl = { el: blk, bi: +blk.dataset.bi, mode: e.target.closest(".tl-resize") ? "resize" : "move", y0: e.clientY, s: hm(b.start), e: hm(b.end), top: blk.offsetTop, h: blk.offsetHeight, px, moved: false };
  blk.setPointerCapture?.(e.pointerId);
});
document.addEventListener("pointermove", (e) => {
  if (!tl || tl.add) return;
  const dy = e.clientY - tl.y0;
  if (!tl.moved && Math.abs(dy) < 4) return;
  if (!tl.moved) { tl.moved = true; tl.el.classList.add("tl-dragging"); document.body.classList.add("tl-busy"); }
  const d = Math.round(dy / tl.px / 5) * 5;
  let s = tl.s, en = tl.e;
  if (tl.mode === "move") { s = tl.s + d; en = tl.e + d; } else { en = Math.max(tl.s + 5, tl.e + d); }
  tl.ns = s; tl.ne = en;
  if (tl.mode === "move") tl.el.style.top = `${tl.top + (s - tl.s) * tl.px}px`; else tl.el.style.height = `${tl.h + (en - tl.e) * tl.px}px`;
  const tm = $(".tl-time", tl.el); if (tm) tm.firstChild.textContent = `${fmtHM(s)}–${fmtHM(en)}`;
});
document.addEventListener("pointerup", async () => {
  if (!tl) return; const d = tl; tl = null;
  suppressClick = true; setTimeout(() => (suppressClick = false), 0);
  if (d.add) {
    const [fs, fe] = d.free ? d.free.split("-").map(Number) : [d.at, d.at + 30];
    const s0 = d.free ? Math.max(fs, d.at) : d.at; const e0 = Math.min(s0 + 30, d.free ? fe : s0 + 30);
    editBlock(null, { start: fmtHM(s0), end: fmtHM(e0 > s0 ? e0 : s0 + 15), title: "🎯 ", task: null, action: null });
    return;
  }
  document.body.classList.remove("tl-busy");
  if (!d.moved) { editBlock(d.bi); return; }
  d.el.classList.remove("tl-dragging");
  if (d.ns == null || (d.ns === d.s && d.ne === d.e)) { apply(D, false); return; }
  const blocks = planBlocks(); const b = blocks[d.bi];
  const from = `${b.start}-${b.end}`; b.start = fmtHM(d.ns); b.end = fmtHM(d.ne);
  await saveBlocks(blocks, tr("{0}を{1}（{2} → {3}-{4}）", { 0: blockLabel(b), 1: d.mode === "move" ? tr("移動") : tr("延長・短縮"), 2: from, 3: b.start, 4: b.end }));
});
