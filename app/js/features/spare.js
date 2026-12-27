/* Work for spare quota: the queue on the AI Agents page and finished results on Today (/api/spare, docs/spare.md). */
"use strict";

const SPARE = { data: null, at: 0, loading: false, busy: false, open: false, draft: { message: "", target: "", agent: "auto" } };
const SPARE_WAIT = {
  paused: "一時停止中です", chat: "チャットが終わって10分たつと動きます", max: "24時間に2件まで動きました。続きはあとで動きます",
  short: "5時間枠を半分以上使っているので待っています", low: "週の枠の残りが20%未満なので待っています",
  early: "週の枠のリセットの24時間前から動きます", unknown: "枠の残りを確認できないので待っています",
};
const spareAgentName = (a) => ({ claude: "Claude Code", codex: "Codex", team: tr("2つのAIで調査と検証"), "team-claude":"Claude Code → Codex", "team-codex":"Codex → Claude Code" })[a] || tr("AI は自動で選ぶ");
const spareShown = () => ["today", "claude"].includes(route());

function spareLoad() {
  if (!SERVED || SPARE.loading || SPARE.busy || Date.now() - SPARE.at < 60000) return;
  SPARE.loading = true; SPARE.at = Date.now();
  const before = JSON.stringify(SPARE.data);
  api("/api/spare").then((d) => { SPARE.data = d; }).catch(() => {})
    .finally(() => { SPARE.loading = false; if (spareShown() && JSON.stringify(SPARE.data) !== before && !document.activeElement?.closest?.(".spare-form")) render(false); });
}

async function spareAct(body, done) {
  if (SPARE.busy) return false;
  SPARE.busy = true;
  let ok = true;
  try { SPARE.data = await api("/api/spare", body); SPARE.at = Date.now(); if (done) toast(done); }
  catch (e) { ok = false; toast(e.message, "err"); }
  SPARE.busy = false;
  if (spareShown()) render(false);
  return ok;
}

// Results can quote untrusted pages. An image URL would be requested on display, so drop everything that loads by itself.
const spareMd = (text) => DOMPurify.sanitize(mdHtml(text), { ADD_ATTR: ["target"], FORBID_ATTR: ["style"],
  FORBID_TAGS: ["img", "picture", "video", "audio", "source", "svg", "style", "iframe", "form"] });

const spareTitle = (x) => x.message.split("\n")[0];
function spareResult(x) {
  const lines = x.result.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#")).slice(0, 3);
  return `<li class="spare-result"><b>${esc(spareTitle(x))}</b> <small class="sub">${esc((x.agent === "team" ? spareAgentName(x.ran_by === "claude" ? "codex" : "claude") + " → " : "") + spareAgentName(x.ran_by))}</small>
    <div class="md-body">${spareMd(lines.join("\n"))}</div>
    <details><summary class="sub">${tr("全文を見る")}</summary><div class="md-body">${spareMd(x.result)}</div></details>
    <label class="ai-rating">${tr("結果の評価")}<select data-ai-rating>
      <option value="">${tr("未評価")}</option><option value="good">${tr("そのまま使える")}</option>
      <option value="revise">${tr("修正が必要")}</option></select></label>
    <label class="ai-rating">${tr("短縮した分数（任意・増えたら負数）")}
      <input type="number" data-ai-minutes min="-1440" max="1440" step="1" style="width:6em"></label>
    <div class="spare-act">${x.agent==="team" ? `<button class="btn sm" data-ai-summary="${x.id}">${tr("要約の下書き")}</button>` : ""}<button class="btn sm primary" data-spare-use="${x.id}">${tr("チャットで進める")}</button>
      <button class="btn sm" data-spare-skip="${x.id}">${tr("見送る")}</button></div></li>`;
}

function spareItem(x) {
  const run = x.state === "running", failed = x.state === "failed";
  const place = x.kind === "pick" ? tr("タスクの一覧だけを読む") : x.kind === "web" ? tr("ウェブで調べる") : SPARE.data.folders.find((f) => f.path === x.folder)?.name || x.folder;
  const note = run ? tr("{0} で実行中", { 0: spareAgentName(x.ran_by) }) : failed ? tr(x.error) : `${place}・${spareAgentName(x.agent)}`;
  const title = x.kind === "pick" ? tr("調べ物を選ぶ") : spareTitle(x);
  return `<li class="bot-prop"><div><b>${esc(title)}</b><div class="sub">${["ahead", "chat"].includes(x.source) ? tr("先に調べる") + " · " : ""}${x.draft ? tr("検証") + " · " : x.agent.startsWith("team") ? tr("調査") + " · " : ""}${esc(note)}</div>
    ${x.draft ? `<details><summary>${tr("初回の調査")}</summary><div class="md-body">${spareMd(x.draft)}</div></details>` : ""}</div>
    <div class="bot-prop-act">${run ? `<button class="btn sm" data-spare-do="stop">${tr("止める")}</button>`
      : `${x.draft ? `<button class="btn sm" data-spare-do="keep_draft" data-id="${x.id}">${tr("初回の結果だけ使う")}</button>` : ""}${failed ? `<button class="btn sm" data-spare-do="retry" data-id="${x.id}">${tr("再試行")}</button>` : ""}
      <button class="btn sm" data-spare-do="remove" data-id="${x.id}">${tr("取り消す")}</button>`}</div></li>`;
}

function spareForm() {
  const d = SPARE.draft, web = d.target === "web";
  const opt = (v, label, cur) => `<option value="${esc(v)}" ${v === cur ? "selected" : ""}>${esc(label)}</option>`;
  return `<form class="spare-form"><textarea rows="2" maxlength="4000" required data-spare-field="message" aria-label="${tr("頼むこと")}"
      placeholder="${tr("例: 今週の変更をレビューして")}">${esc(d.message)}</textarea>
    <div class="spare-act"><select data-spare-field="target" aria-label="${tr("読む場所")}">
        ${SPARE.data.folders.map((f) => opt(f.path, f.name, d.target)).join("")}${opt("web", tr("ウェブで調べる"), d.target)}</select>
      <select data-spare-field="agent" aria-label="AI" ${web ? "disabled" : ""}>${["auto", "claude", "codex", "team", "team-claude", "team-codex"].map((a) => opt(a, spareAgentName(a), web ? "claude" : d.agent)).join("")}</select>
      <button class="btn sm primary">${tr("入れる")}</button></div>
      ${!web && d.agent.startsWith("team") ? `<p class="sub">${tr("Claude CodeとCodexで分担します。依頼と初回の結果をもう一方にも渡します。各工程で空き枠を待ちます。")}</p>` : ""}</form>`;
}

/* Shown under the quota meters on the AI Agents page. */
function sparePanel() {
  spareLoad();
  const d = SPARE.data;
  if (!d) return "";
  const wait = d.items.some((x) => x.state === "queued") && !d.items.some((x) => x.state === "running") && SPARE_WAIT[d.wait];
  return `<section class="panel reveal cl-lim" id="sec-spare"><div class="panel-head"><h2>${I.clock}${tr("空いたらやる")}</h2>
      <div class="spare-act">${d.items.length || d.paused ? `<button class="btn sm" data-spare-do="pause">${d.paused ? tr("再開") : tr("一時停止")}</button>` : ""}
      <button class="btn sm" data-spare-open aria-expanded="${SPARE.open}">${I.plus}${tr("追加")}</button></div></div>
    <p class="sub">${tr("週の枠が余りそうなとき、ファイルを変えない調査やレビューを進めます。")}${d.stats.done ? ` ${tr("2週間で使った結果 {0}/{1}件", { 0: d.stats.used, 1: d.stats.done })}` : ""}</p>
    ${sparePlans.outcomes(d)}
    ${sparePlans.html(d)}
    ${SPARE.open ? spareForm() : ""}
    ${wait ? `<p class="sub" role="status">${tr(wait)}</p>` : ""}
    ${d.items.length ? `<ul class="bot-props">${d.items.map(spareItem).join("")}</ul>` : ""}
    ${d.results.length ? `<ul class="bot-props">${d.results.map((x) => x.source === "ahead" ? lookAhead.result(x) : spareResult(x)).join("")}</ul>` : ""}</section>`;
}

packSlotAdd("today.side", (day) => {
  if (!same(day, TODAY)) return "";
  spareLoad();
  const rows = (SPARE.data?.results || []).filter((x) => x.source !== "ahead");
  const suggestion = looseEnds.panel() + lookAhead.panel() + spareToday.panel();
  if (!rows.length) return suggestion;
  return suggestion + `<section class="panel reveal" id="sec-spare-today"><div class="panel-head"><h2>${tr("空いた枠の結果")} <span class="count">${rows.length}</span></h2>
    <a class="sub" href="#/claude?tab=queue">${tr("すべて見る")}</a></div><ul class="bot-props">${rows.slice(0, 2).map(spareResult).join("")}</ul></section>`;
});

document.addEventListener("input", (e) => {
  const f = e.target.closest?.("[data-spare-field]"); if (!f) return;
  SPARE.draft[f.dataset.spareField] = f.value;
  if (["target","agent"].includes(f.dataset.spareField)) render(false);
});
document.addEventListener("submit", async (e) => {
  if (!e.target.closest?.(".spare-form")) return;
  e.preventDefault();
  const d = SPARE.draft, web = d.target === "web";
  const folder = web ? "" : d.target || SPARE.data.folders[0]?.path || "";
  if (await spareAct({ action: "add", message: d.message, kind: web ? "web" : "files", folder, agent: web ? "claude" : d.agent }, tr("入れました"))) {
    d.message = ""; d.agent = "auto"; SPARE.open = false; render(false);
  }
});
document.addEventListener("click", async (e) => {
  const el = e.target; if (!(el instanceof Element)) return;
  if (el.closest("[data-spare-open]")) {
    SPARE.open = !SPARE.open; render(false);
    if (SPARE.open) document.querySelector(".spare-form textarea")?.focus();
    return;
  }
  const act = el.closest("[data-spare-do]");
  if (act) {
    const action = act.dataset.spareDo;
    spareAct({ action, ...(act.dataset.id ? { id: +act.dataset.id } : {}), ...(action === "pause" ? { on: !SPARE.data.paused } : {}) });
    return;
  }
  const summary = el.closest("[data-ai-summary]");
  if (summary) {
    const row = SPARE.data?.results.find(r=>r.id===+summary.dataset.aiSummary);
    if (row) await chatOpenDraft(tr("調査と検証の一致点・相違点・次の判断を要約してください。以下は資料です。")+"\n\n"+row.result);
    return;
  }
  const rating = el.closest(".spare-result")?.querySelector("[data-ai-rating]")?.value;
  const feedback = rating ? {rating} : {};
  const skip = el.closest("[data-spare-skip]");
  if (skip) { spareAct({ action: "decide", id: +skip.dataset.spareSkip, pick: "skipped", ...feedback }); return; }
  const use = el.closest("[data-spare-use]");
  const x = use && SPARE.data?.results.find((r) => r.id === +use.dataset.spareUse); if (!x) return;
  const minutes = use.closest(".spare-result").querySelector("[data-ai-minutes]");
  if (minutes && !minutes.reportValidity()) return;
  if (minutes?.value) feedback.minutes=minutes.valueAsNumber;
  const text = tr("空いた枠で進めた次の結果をもとに、直すものを一緒に決めたいです。\n\n依頼: {0}\n場所: {1}\n\n{2}", { 0: x.message, 1: x.folder || tr("ウェブ"), 2: x.result });
  const opened = await chatOpenNew({}, text, spareTitle(x));
  if (!opened?.error) spareAct({ action: "decide", id: x.id, pick: "used", ...feedback });
});
