/* Bridge — アプリ（PC に入っているアプリの一覧と、バージョンアップの管理）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。
 * 一覧はサーバーの tools/installed_apps.py が OS に合わせて作る（/api/apps）。 */
"use strict";

const APPS = { data: null, loading: false, busy: false, mode: localStorage.getItem("focus-apps-mode") || "updated" };
async function loadApps() {
  if (!SERVED || APPS.loading || APPS.data) return;
  APPS.loading = true;
  try { APPS.data = await apiGet("/api/apps"); } catch (e) { APPS.data = { error: e.message }; }
  APPS.loading = false; if (route() === "apps") render(false);
}
async function appsRefresh() {
  if (APPS.busy) return; APPS.busy = true; render(false);
  try { APPS.data = await api("/api/apps", { action: "refresh" }); const n = appsChanged().length; toast(n ? tr("更新があったアプリ: {0}件", { 0: n }) : tr("アプリの一覧を取り直しました")); }
  catch (e) { toast(tr("取得できませんでした: {error}", { error: e.message }), "err"); }
  APPS.busy = false; render(false);
}
async function appsAck(key) {
  try { APPS.data = await api("/api/apps", { action: "ack", key: key || undefined }); render(false); } catch (e) { toast(e.message, "err"); }
}
const appsChanged = () => (APPS.data?.items || []).filter((x) => x.prev && x.ack !== x.version);
const appsNew = () => (APPS.data?.items || []).filter((x) => x.new_at);
function viewApps() {
  if (SERVED) loadApps();
  const d = APPS.data;
  const mac = d?.platform === "macos";
  const head = `<div class="page-head reveal"><div><div class="eyebrow">PC › APPS</div><h1>${tr("アプリ")}</h1><div class="sub">${tr("この PC に入っているアプリと版。取り直すたびに前回と比べ、更新・新しく入ったもの・消えたものを出します。一覧はこの PC の中に保存します。")}</div></div>
    <div class="head-tools">${subSeg("apps")}<div class="memo-actions"><button class="btn primary" data-apps-refresh ${APPS.loading || APPS.busy ? "disabled" : ""} title="${tr("アプリの一覧を読み直す（数秒）")}">${I.refresh}${APPS.loading || APPS.busy ? tr("取得中…") : tr("取り直す")}</button></div></div></div>`;
  if (!SERVED) return head + `<div class="readonly-note reveal">${I.alert}<span><code>python3 tools/tasks.py serve</code> ${tr("経由（http://localhost:8765）で使えます。")}</span></div>`;
  if (!d) return head + `<div class="sub" style="padding:20px">${tr("読み込み中…")}</div>`;
  if (d.error) return head + `<div class="readonly-note reveal">${I.alert}<span>${esc(d.error)}</span></div>`;
  if (!d.items) return head + `<div class="readonly-note reveal" style="background:var(--accent-soft)">${I.note}<span>${tr("「取り直す」でインストール済みのアプリを読み込みます。2回目からは前回との違いも表示します。")}</span></div>`;
  const ch = appsChanged(), nw = appsNew(), rm = d.removed || [];
  const q = state.q.toLowerCase().trim();
  const modes = [["updated", tr("更新あり {0}", { 0: ch.length })], ["new", tr("入った・消えた {0}", { 0: nw.length + rm.length })], ["old", tr("古い順")], ["all", tr("名前順")]];
  let list = d.items;
  if (APPS.mode === "updated") list = ch;
  else if (APPS.mode === "new") list = nw;
  else if (APPS.mode === "old") list = [...list].sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999") || a.name.localeCompare(b.name));
  if (q) list = list.filter((x) => (x.name + " " + x.publisher + " " + x.version).toLowerCase().includes(q));
  const row = (x) => `<div class="app-row ${x.prev && x.ack !== x.version ? "upd" : ""}">
      <div class="app-n"><b title="${esc(x.name)}">${esc(x.name)}</b><small>${esc(x.publisher || "")}</small></div>
      <div class="app-v">${x.prev && x.ack !== x.version ? `<s>${esc(x.prev)}</s> → ` : ""}<code>${esc(x.version || "—")}</code></div>
      <div class="app-d" title="${mac ? tr("アプリの情報ファイルの更新日") : x.source === "store" ? tr("フォルダの更新日") : tr("インストール・更新の日（アプリが書いたもの）")}">${x.date ? esc(x.date.replace(/-/g, "/")) : "—"}</div>
      <span class="badge">${mac ? "macOS" : x.source === "store" ? tr("ストア") : tr("デスクトップ")}</span>
      <div class="app-a">${x.prev && x.ack !== x.version ? `<button class="btn sm" data-apps-ack="${esc(x.key)}" title="${tr("{0}に見つけた更新。作業を終えたら確認済みに", { 0: esc(agoText(x.changed_at)) })}">${tr("確認済み")}</button>` : x.new_at ? `<small class="sub">${tr("{0}に入った", { 0: esc(agoText(x.new_at)) })}</small>` : ""}</div></div>`;
  const stats = [
    { l: tr("アプリ"), v: d.items.length, sub: mac ? tr("アプリケーションフォルダ") : tr("デスクトップ {0}・ストア {1}", { 0: d.items.filter((x) => x.source === "win").length, 1: d.items.filter((x) => x.source === "store").length }) },
    { l: tr("更新あり"), v: ch.length, sub: tr("前回から版が変わった（未確認）") },
    { l: tr("新しく入った"), v: nw.length, sub: tr("初回の取得の後に見つけたもの") },
    { l: tr("消えた"), v: rm.length, sub: tr("60日分") },
  ];
  return head + `<section class="stats">${stats.map((x, k) => `<div class="stat reveal" style="--i:${k}"><div class="stat-label">${x.l}</div><div class="stat-value">${x.v}</div><div class="rt-sub">${esc(x.sub)}</div></div>`).join("")}</section>
    <div class="apps-bar reveal"><div class="seg" data-seg-keys="cycle" role="group" aria-label="${tr("アプリの表示")}" title="${tr("x キーで切り替え")}">${modes.map(([k, v]) => `<button class="${APPS.mode === k ? "on" : ""}" data-apps-mode="${k}">${esc(v)}</button>`).join("")}</div>
      <span class="sub">${tr("{0}に取得{1}", { 0: esc(agoText(d.fetched_at)), 1: d.prev_fetched_at ? tr("（前回 {0}）", { 0: esc(d.prev_fetched_at.slice(5, 16).replace("T", " ").replace("-", "/")) }) : "" })}</span><span class="memo-spacer"></span>
      ${APPS.mode === "updated" && ch.length > 1 ? `<button class="btn sm" data-apps-ack="">${tr("全部を確認済みに")}</button>` : ""}</div>
    <section class="panel reveal apps-list" style="--i:4">${list.length ? list.map(row).join("") : `<div class="empty">${APPS.mode === "updated" ? tr("前回から更新されたアプリはありません") : APPS.mode === "new" ? tr("新しく入ったアプリはありません") : tr("該当なし")}</div>`}
      ${APPS.mode === "new" && rm.length ? `<h4 class="apps-h">${tr("消えたアプリ")}</h4>${rm.map((r) => `<div class="app-row gone"><div class="app-n"><b>${esc(r.name)}</b></div><div class="app-v"><code>${esc(r.version || "—")}</code></div><div class="app-d">${esc(agoText(r.removed_at))}</div><span class="badge">${tr("消えた")}</span><div></div></div>`).join("")}` : ""}</section>
    <p class="ask-hint">${mac ? tr("本体・ユーザー・システムのアプリケーションフォルダを読みます。「古い順」はアプリの情報ファイルの更新日順です。") : tr("版はアプリがレジストリ・パッケージに書いたものです。「古い順」はインストール・更新の日の古い順（日付の無いアプリは最後）。ランチャーのタイルの版表示（ランチャーの画面）とは別に、PC 全体を見ます。")}</p>`;
}
document.addEventListener("click", (e) => {
  const el = e.target; if (!(el instanceof Element)) return;
  if (el.closest("[data-apps-refresh]")) { appsRefresh(); return; }
  const m = el.closest("[data-apps-mode]"); if (m) { APPS.mode = m.dataset.appsMode; try { localStorage.setItem("focus-apps-mode", APPS.mode); } catch {} render(false); return; }
  const a = el.closest("[data-apps-ack]"); if (a) appsAck(a.dataset.appsAck);
});
