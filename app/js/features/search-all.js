/* Bridge — 横断検索。上の検索欄で Enter を押すと、タスクに加えて、チャットの会話・メモ・議事録・日々の計画・資料の本文をまとめて探す。
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。
 * サーバーは /api/search（tools/parts/24_search.py の search_all）。タスクは画面が持っているので、ここで探して先頭に並べる。 */
"use strict";

const SA = { q: "", data: null, pending: false, err: "" };
const SA_ICON = { task: "target", chat: "chat", memo: "edit", minutes: "cal", daily: "cal", docs: "file" };

function saTaskHits(q) {
  const ws = q.toLowerCase().split(/\s+/).filter(Boolean);
  return TASKS.map((t) => {
    const fields = [t.id, t.title, t.next_action, t.resume_note, t.waiting_for, ...(t.people || []), ...(t.log || []).map((x) => x.note), ...(t.links || []).map((x) => x.title)].filter(Boolean).map(String);
    const low = fields.join("\n").toLowerCase();
    if (!ws.every((w) => low.includes(w))) return null;
    const at = fields.slice(2).find((f) => ws.some((w) => f.toLowerCase().includes(w))) || "";
    return { id: t.id, title: `${t.id} ${t.title}`, date: t.last_touched || "", sub: `${t.project.short || t.project.name}・${STATUS[t.status]}`, snip: at.replace(/\s+/g, " ").slice(0, 140) };
  }).filter(Boolean).sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

function saRow(key, h, q) {
  const attr = key === "task" ? `data-sa-task="${esc(h.id)}"` : key === "chat" ? `data-sa-chat="${esc(h.id)}"` : key === "memo" ? `data-sa-memo="${esc(h.id)}"`
    : key === "daily" && h.kind === "daily" ? `data-sa-day="${esc(h.day)}"` : key === "daily" ? `data-sa-week="${esc(h.day)}"` : `data-sa-doc="${esc(h.path)}"`;
  return `<button type="button" class="sa-row" ${attr}>
    <span class="sa-t">${I[SA_ICON[key]] || I.file}<b>${markWords(h.title || "", q)}</b>${h.sub ? `<small>${esc(h.sub)}</small>` : ""}<time>${esc(mdShort(String(h.date || "").slice(0, 10)))}</time></span>
    ${h.snip ? `<span class="sa-snip">${h.who ? `<i>${esc(h.who)}</i>` : ""}${markWords(h.snip, q)}</span>` : ""}</button>`;
}

function saHtml() {
  const q = SA.q, tasks = saTaskHits(q).slice(0, 30);
  const groups = [...(tasks.length ? [{ key: "task", label: tr("タスク"), total: tasks.length, hits: tasks }] : []), ...(SA.data?.groups || [])];
  const body = groups.map((g) => `<section class="sa-group"><h3>${esc(tr(g.label))}<span>${tr("{0}件{1}", { 0: g.total, 1: g.total > g.hits.length ? tr("（新しい {0}件を表示）", { 0: g.hits.length }) : "" })}</span></h3>${g.hits.map((h) => saRow(g.key, h, q)).join("")}</section>`).join("");
  const state = SA.pending ? `<div class="sub sa-state">${tr("会話・メモ・資料を探しています…")}</div>` : SA.err ? `<div class="readonly-note">${I.alert}<span>${esc(SA.err)}</span></div>`
    : !SERVED ? `<div class="sub sa-state">${tr("会話・メモ・資料の検索は serve 経由（http://localhost:8765）で使えます")}</div>` : !groups.length ? `<div class="ds-empty-line">${tr("「{0}」は見つかりませんでした", { 0: esc(q) })}</div>` : "";
  return `<div class="sa"><div class="sa-head">${I.search || ""}<h2>${tr("「{0}」の検索結果", { 0: esc(q) })}</h2><span class="sub">${tr("スペースで区切ると、全部を含むものを探します")}</span></div>${body}${state}</div>`;
}

async function searchAll(q) {
  q = q.trim(); if (q.length < 2) { toast(tr("2文字以上で検索します")); return; }
  SA.q = q; SA.data = null; SA.err = ""; SA.pending = SERVED;
  openDrawer(saHtml(), false, { center: true });
  if (!SERVED) return;
  try { const j = await apiGet(`/api/search?q=${encodeURIComponent(q)}`); if (SA.q !== q) return; SA.data = j; }
  catch (e) { if (SA.q !== q) return; SA.err = tr("検索できませんでした: {0}", { 0: e.message }); }
  SA.pending = false;
  if ($("#drawerBody .sa")) openDrawer(saHtml(), true);   // 開いたままなら、結果に差し替える
}

$("#search").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); searchAll(e.target.value); } });
document.addEventListener("click", (e) => {
  const row = e.target instanceof Element && e.target.closest(".sa-row"); if (!row) return;
  const d = row.dataset; e.stopPropagation();
  if (d.saTask) { openTask(d.saTask); return; }
  if (d.saDoc) { openDoc(d.saDoc); return; }
  closeDrawer(); const box = $("#search"); if (box.value) { box.value = ""; state.q = ""; }   // 移った先の画面を、検索の言葉で絞り込んだままにしない
  if (d.saChat) { location.hash = "#/chat"; setTimeout(() => chatOpen(d.saChat), 50); }
  else if (d.saMemo) { if (route() !== "memo") location.hash = "#/memo"; setTimeout(() => memoOpen(d.saMemo), 50); }
  else if (d.saDay) { state.day = d.saDay === iso(TODAY) ? null : d.saDay; if (route() === "today") render(false); else location.hash = "#/today"; }
  else if (d.saWeek) { location.hash = "#/retro"; }
}, true);
