/* Bridge — 議事録
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= 議事録（各作業フォルダの minutes/ ＋ 整理待ちの AI の会議の要約・会議メモ） =================
const MIN = { data: null, loading: null, deleting: false, sel: null, view: null, meeting: localStorage.getItem("focus-min-meeting") || "" };
async function loadMinutes(force = false) {
  if (!SERVED || (!force && (MIN.loading || MIN.data))) return;
  while (MIN.loading) await MIN.loading;
  MIN.loading = apiGet("/api/minutes").then((data) => { MIN.data = data; }).catch((e) => {
    MIN.data ||= { minutes: [], pending: [] };
    toast(tr("議事録を読めませんでした: {error}", { error: e.message }), "err");
  }).finally(() => {
    MIN.loading = null;
    if (route() === "minutes") render(false);
  });
  await MIN.loading;
}
const mdHtml = (t, options) => DOMPurify.sanitize(marked.parse(t || "", { gfm: true, ...options }), { ADD_ATTR: ["target"] }).replace(/<a href="(https?:[^"]+)"/g, '<a target="_blank" rel="noopener" href="$1"');
async function minSelect(key) {
  const loading = { loading: true };
  MIN.sel = key; MIN.view = loading; render(false);
  let view;
  try {
    if (key.startsWith("m:")) { const j = await apiGet("/api/memo?id=" + encodeURIComponent(key.slice(2))); view = { memo: j, html: mdHtml(j.text) }; }
    else { const j = await apiGet("/api/md?path=" + encodeURIComponent(key.slice(2))); view = { path: key.slice(2), editable: j.editable, html: mdHtml(j.text) }; }
  } catch (e) { view = { err: e.message }; }
  if (MIN.view !== loading) return;
  MIN.view = view;
  if (route() === "minutes") { render(false); $(".min-doc")?.scrollTo(0, 0); }
}

async function minDelete() {
  const view = MIN.view;
  const minute = view?.editable && MIN.data?.minutes.find((m) => m.path === view.path);
  if (!minute || MIN.deleting) return;
  MIN.deleting = true;
  try {
    const prompt = tr("「{title}」をゴミ箱に移しますか？", { title: minute.title });
    const hint = tr("元のメモとタスクは残ります。議事録は minutes/.trash/ から元のフォルダに戻せます。");
    if (!await askOk(prompt + "\n" + hint, { ok: tr("ゴミ箱に移す"), danger: true })) return;
    await api("/api/minutes/trash", { path: minute.path });
    if (MIN.sel === "f:" + minute.path) { MIN.sel = null; MIN.view = null; }
    await loadMinutes(true);
    void loadMemos(true);
    window.dispatchEvent(new Event("focus"));
    toast(tr("議事録をゴミ箱に移しました"));
  } catch (e) {
    toast(tr("削除できませんでした: {error}", { error: e.message }), "err");
  } finally {
    MIN.deleting = false;
  }
}
function viewMinutes() {
  const head = (extra = "") => `<div class="page-head reveal"><div><div class="eyebrow">MEMO › MINUTES</div><h1>${tr("議事録")}</h1><div class="sub">${tr("各プロジェクトの作業フォルダの")} <code>minutes/</code> ${tr("にある議事録。会議の AI の要約（Teams の Copilot・Google Meet の Gemini など）は「議事録を取り込む」で貼り付け →「AI で整理する」で、ここに整理済みとして並びます")}</div></div><div class="head-tools">${subSeg("minutes")}${extra}</div></div>`;
  if (!SERVED) return head() + `<div class="readonly-note reveal">${I.alert}<span>${tr("議事録は")} <code>python3 tools/tasks.py serve</code> ${tr("経由（http://localhost:8765）で使えます。")}</span></div>`;
  loadMinutes();
  const data = MIN.data || { minutes: [], pending: [] }; const q = state.q.toLowerCase().trim();
  const proj = (id) => PROJECTS.find((p) => p.id === id);
  const inProj = (pid) => !state.proj.size || state.proj.has(pid);
  const meetings = [...new Set(data.minutes.map((m) => m.meeting))];
  const list = data.minutes.filter((m) => inProj(m.project) && (!MIN.meeting || m.meeting === MIN.meeting) && (!q || (m.title + " " + m.meeting + " " + m.text).toLowerCase().includes(q)));
  const pend = data.pending.filter((m) => !q || (m.title + " " + m.preview).toLowerCase().includes(q));
  if (!MIN.sel && MIN.data && !MIN.loading) { const first = pend[0] ? "m:" + pend[0].id : list[0] ? "f:" + list[0].path : null; if (first) setTimeout(() => { if (!MIN.sel && route() === "minutes") minSelect(first); }); }
  const row = (m) => { const p = proj(m.project); const on = MIN.sel === "f:" + m.path;
    return `<button class="memo-item ${on ? "on" : ""}" data-min="f:${esc(m.path)}"><span class="memo-item-t"><span class="dot" style="background:${p ? p.color : "var(--ink-3)"}"></span><b>${esc(m.meeting)}</b><small class="min-date">${m.date ? esc(mdw(pd(m.date))) : ""}</small></span><small>${esc(m.title)}</small></button>`; };
  const prow = (m) => { const c = m.context || {}; const on = MIN.sel === "m:" + m.id;
    return `<button class="memo-item ${on ? "on" : ""}" data-min="m:${esc(m.id)}"><span class="memo-item-t"><b>${esc((c.title || m.title).replace(/^\S+\s/, ""))}</b>${MIN.busy.has(m.id) ? `<span class="memo-src chat-run">${tr("整理中…")}</span>` : `<span class="memo-src">${m.source ? esc(recapLabel(m.source)) : tr("メモ")}</span>`}<small class="min-date">${c.date ? esc(mdw(pd(c.date))) : ""}</small></span><small>${esc(m.title)}</small></button>`; };
  const byMonth = {}; list.forEach((m) => (byMonth[(m.date || tr("日付なし")).slice(0, 7)] ||= []).push(m));
  const listHtml = MIN.data == null ? `<div class="sub" style="padding:10px">${tr("読み込み中…")}</div>` :
    (pend.length ? `<div class="memo-day min-pend">${tr("{0}整理待ち {1}件 {2}", { 0: I.clock, 1: pend.length, 2: pend.filter((m) => !MIN.busy.has(m.id)).length > 1 ? `<button class="btn sm" data-min-organize="*" title="${tr("整理待ちを全部、1つの会話でまとめて整理してもらう（この画面のまま裏で動く）")}">${tr("まとめて AI で整理")}</button>` : "" })}</div>${pend.map(prow).join("")}` : "") +
    (list.length ? Object.entries(byMonth).map(([mo, ms]) => `<div class="memo-day">${esc(mo.replace("-", "年") + (mo.includes("-") ? tr("月") : ""))}</div>${ms.map(row).join("")}`).join("") : `<div class="empty">${q || MIN.meeting ? tr("見つかりません") : tr("まだ議事録はありません")}</div>`);
  const v = MIN.view; let doc = `<div class="empty">${tr("左から議事録を選んでください")}</div>`;
  if (v?.loading) doc = `<div class="sub" style="padding:20px">${tr("読み込み中…")}</div>`;
  else if (v?.err) doc = `<div class="readonly-note">${I.alert}<span>${esc(v.err)}</span></div>`;
  else if (v?.memo) { const mt = v.memo.meta || {}; const c = mt.context || {};
    doc = `<div class="min-bar"><span class="badge st-waiting">${I.clock}${MIN.busy.has(v.memo.id) ? tr("AI が整理中…") : tr("整理待ち")}</span><span class="sub">${esc(ctxLabel(c))}</span>${(mt.links || []).filter((l) => /^https?:/.test(l.url || "")).map((l) => `<a class="badge" href="${esc(l.url)}" target="_blank" rel="noopener">${I.link}${esc(l.title || tr("リンク"))}</a>`).join("")}<span class="memo-spacer"></span><button class="btn sm primary" data-min-organize="${esc(v.memo.id)}" ${MIN.busy.has(v.memo.id) ? "disabled" : ""} title="${tr("AI に整理してもらう（決定事項・ToDo に整えて作業フォルダの minutes/ に保存し、タスクに反映）。この画面のまま裏で動き、終わったら知らせます")}">${I.target}${MIN.busy.has(v.memo.id) ? tr("整理中…") : tr("AI で整理する")}</button></div>
      <p class="ask-hint" style="margin:0 0 6px">${tr("まだ整理していない原文です。「AI で整理する」を押すと、この画面のまま AI が裏で決定事項・ToDo に整えて作業フォルダの minutes/ に保存し、タスクに反映します。終わったら知らせます（やり取りはチャットに残ります）。")}</p><article class="md-body min-doc">${v.html}</article>`; }
  else if (v?.path) {
    const trash = v.editable ? `<button class="icon-btn sm" data-min-del title="${tr("ゴミ箱に移す")}" aria-label="${tr("ゴミ箱に移す")}">${I.trash}</button>` : "";
    doc = `<div class="min-bar"><span class="sub" title="${esc(v.path)}">${esc(v.path.replace(/^\/home\/[^/]+\/projects\//, ""))}</span><span class="memo-spacer"></span>${copyBtn(winPath(fileUrl(v.path)), tr("パスをコピーしました"))}<button class="btn sm" data-doc="${esc(v.path)}" title="${tr("資料のビューアで開く（MD・リッチのコピー、図の拡大）")}">${tr("{0}コピー用に開く", { 0: I.copy })}</button>${trash}</div><article class="md-body min-doc">${v.html}</article>`;
  }
  const chips = meetings.length > 1 ? `<div class="min-chips">${["", ...meetings].map((n) => `<button class="chip ${MIN.meeting === n ? "on" : ""}" data-min-meeting="${esc(n)}">${n ? esc(n) : tr("すべて")}</button>`).join("")}</div>` : "";
  return head(`<div class="memo-actions"><button class="btn" data-min-refresh title="${tr("読み直す")}">${I.refresh}</button><button class="btn primary" data-memo-import title="${tr("会議の AI の要約（Teams の Copilot・Google Meet の Gemini など）を貼り付けて保存")}">${tr("{0}議事録を取り込む", { 0: I.plus })}</button></div>`) + chips + `
  <div class="memo-layout">
    <aside class="panel memo-list reveal" style="--i:1">${listHtml}</aside>
    <section class="panel memo-editor reveal" style="--i:2">${doc}</section>
  </div>`;
}

// 議事録の整理を AI に頼む。チャットの画面へは移らず裏で動かし、議事録の画面に「整理中」を出す。終わったら知らせて読み直す（会話はチャットに残る）
// id はメモの id、"*" は整理待ちの全部
MIN.busy = new Set();
async function minOrganize(id) {
  if (!SERVED) { toast(tr("議事録の整理は serve 経由（http://localhost:8765）で使えます"), "err"); return; }
  const pend = MIN.data?.pending || [];
  const one = id !== "*" && (pend.find((m) => m.id === id) || (MEMO.list || []).find((m) => m.id === id) || { id, title: "" });
  const ids = one ? [one.id] : pend.map((m) => m.id).filter((x) => !MIN.busy.has(x));
  if (!ids.length || (one && MIN.busy.has(one.id))) { toast(tr("整理中です。終わったら知らせます")); return; }
  const name = (m) => { const c = m.context || {}; return `${(c.title || m.title || "").replace(/^\S+\s/, "")} ${c.date || ""}`.trim(); };
  const bg = "裏で動かしていて途中では答えられないので、曖昧なところは聞かずに議事録の「確認したいこと」に残し、最後に反映した内容と確認したいことを短く報告してください。";
  const text = one
    ? `${name(one)} の議事録を整理して（メモ ${one.id}）。/memo の手順で、決定事項・ToDo・待ちに整えて大枠の作業フォルダの minutes/ に保存し、タスクに反映してください。${bg}`
    : `整理待ちの議事録を全部整理して（メモ ${ids.join("、")}）。/memo の手順で、1件ずつ決定事項・ToDo・待ちに整えて大枠の作業フォルダの minutes/ に保存し、タスクに反映してください。${bg}`;
  const label = one ? name(one) : tr("{0}件", { 0: ids.length });
  ids.forEach((x) => MIN.busy.add(x)); if (route() === "minutes") render(false);
  toast(tr("議事録を整理しています（{0}）。終わったら知らせます", { 0: label }));
  const done = async (run, failed) => {
    ids.forEach((x) => MIN.busy.delete(x));
    if (MIN.sel && ids.includes(MIN.sel.slice(2))) MIN.sel = null;   // 整理し終えた原文を見ていたら、読み直した後に新しい議事録を選び直す
    MEMO.list = null; await loadMinutes(true); window.dispatchEvent(new Event("focus"));   // タスクへの反映も取り込む
    const see = run.sid ? { label: tr("会話を見る"), run: () => { location.hash = "#/chat"; chatOpen(run.sid); } } : null;
    toast(failed ? tr("議事録の整理がうまくいきませんでした（{0}）", { 0: label }) : tr("議事録を整理しました（{0}）。確認したいことは議事録と会話に", { 0: label }), failed ? "err" : "ok", see);
  };
  if (!(await chatRunBg(text, (one ? tr("議事録の整理: {0}", { 0: name(one) }) : tr("議事録の整理（{0}件）", { 0: ids.length })).slice(0, 60), done))) { ids.forEach((x) => MIN.busy.delete(x)); if (route() === "minutes") render(false); }
}
document.addEventListener("click", (e) => {
  if (!(e.target instanceof Element)) return;
  const organize = e.target.closest("[data-min-organize]");
  if (organize) minOrganize(organize.dataset.minOrganize);
  if (e.target.closest("[data-min-del]")) minDelete();
});
