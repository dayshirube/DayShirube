/* Settings > Automatic (#/settings?tab=auto): work that starts by itself. The server is tools/routines.py (/api/routines).
 * Packs declare the work (pack.yaml routines). Every change here is saved at once. */
"use strict";

const AUTO = { data: null, error: "", loading: false, saving: false, at: 0 };
const AUTO_EVERY = [["daily", "毎日"], ["workdays", "営業日"], ["week", "曜日を選ぶ"], ["month", "毎月"]];
const autoShown = () => typeof route === "function" && route() === "settings" && setTab() === "auto";

async function autoLoad() {
  if (!SERVED || AUTO.loading || AUTO.saving) return;
  AUTO.loading = true; AUTO.at = Date.now();
  const before = JSON.stringify([AUTO.data, AUTO.error]);
  try { AUTO.data = await api("/api/routines"); AUTO.error = ""; } catch (e) { AUTO.error = e.message || tr("読み込めませんでした"); }
  AUTO.loading = false;
  const busy = document.activeElement?.closest?.(".auto-item") && !AUTO.error;   // do not redraw under an open field
  if (autoShown() && !busy && JSON.stringify([AUTO.data, AUTO.error]) !== before) render(false);
}
// While the page is open: often during a run, otherwise once a minute. On a slow PC it ticks before router.js has loaded.
setInterval(() => {
  if (!autoShown() || document.hidden) return;
  const running = AUTO.data?.items.some((x) => x.last?.state === "running");
  if (Date.now() - AUTO.at > (running ? 5000 : 60000)) autoLoad();
}, 2500);

async function autoPost(body, focus) {
  if (AUTO.saving) return;
  AUTO.saving = true;
  try { AUTO.data = await api("/api/routines", body); AUTO.at = Date.now(); if (body.action === "save") toast(tr("保存しました"), "ok"); }
  catch (e) { toast(e.message, "err"); }
  AUTO.saving = false;
  if (autoShown()) render(false);
  if (focus) document.getElementById(focus)?.focus({ preventScroll: true });
}

const autoAgents = () => (SETTINGS.data?.chat?.agents || []).filter((a) => ["claude", "codex"].includes(a.account_provider || a.id));
const autoWhen = (iso) => { const d = new Date(iso); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };

function autoPick(x, field, label, options, value) {
  const id = `auto-${x.key.replace("/", "-")}-${field}`, cur = options.find(([v]) => v === value) || options[0];
  return pickHtml({ id, cap: label, label: cur[1], title: `${tr(x.title)} ${label}`, down: true, cls: "set-pick", disabled: AUTO.saving,
    groups: [{ items: options.map(([v, name]) => ({ attrs: `data-auto-pick="${field}" data-v="${esc(v)}"`, name, on: v === cur[0] })) }] });
}

function autoSchedule(x) {
  const days = x.every === "week" ? `<div class="set-days" role="group" aria-label="${tr("曜日")}">${SET_WD.map(([k, n], i) =>
    `<label><input type="checkbox" data-auto-week value="${k}" ${x.week.includes(k) ? "checked" : ""} ${AUTO.saving ? "disabled" : ""}>${uiLanguage === "ja" ? n : esc(uiWeekday(new Date(2024, 0, i + 1)))}</label>`).join("")}</div>`
    : x.every === "month" ? autoPick(x, "day", tr("日付"), Array.from({ length: 31 }, (_, i) => [String(i + 1), tr("{0}日", { 0: i + 1 })]), String(x.day)) : "";
  return `<div class="auto-when">${autoPick(x, "every", tr("くり返し"), AUTO_EVERY.map(([k, n]) => [k, tr(n)]), x.every)}${days}
    <span class="auto-at">${settingsClock("data-auto-at", x.at, tr("始める時刻"), AUTO.saving)}<small class="sub">${tr("以降")}</small></span></div>`;
}

function autoDetail(x) {
  const agents = autoAgents(), agent = agents.find((a) => a.id === x.agent);
  // Models depend on the AI, so they can be chosen after it
  const models = agent ? settingsChatModels(agent) : [], efforts = agent?.efforts?.map(([k, n]) => [k, k ? tr(CHAT_EFFORT_LABEL[k] || n) : tr("自動で選ぶ")]);
  const known = (list, v) => (v && !list.some(([k]) => k === v) ? [...list, [v, v]] : list);
  return `<details class="auto-more" data-detail-key="auto ${esc(x.key)}"><summary>${tr("AI の設定")}</summary>
    <div class="set-chat-picks">${autoPick(x, "agent", "AI", known([["", tr("自動で選ぶ")], ...agents.filter((a) => a.ok).map((a) => [a.id, a.label])], x.agent), x.agent)}
      ${models.length > 1 ? autoPick(x, "model", tr("モデル"), known(models, x.model), x.model) : ""}
      ${efforts ? autoPick(x, "effort", tr("深さ"), known(efforts, x.effort), x.effort) : ""}</div>
    <details data-detail-key="auto ask ${esc(x.key)}"><summary>${tr("AI に送る依頼文")}</summary><pre class="auto-ask">${esc(x.ask)}</pre></details></details>`;
}

function autoState(x) {
  const last = x.last, chat = last?.session ? ` <button type="button" class="btn sm" data-auto-chat="${esc(last.session)}">${tr("会話を開く")}</button>` : "";
  const text = { running: ["実行中です"], done: ["前回: {0} にできました"], made: ["前回: {0} の時点で、もうできていました"], stopped: ["前回: {0} に止めました"], failed: ["前回: {0} に失敗しました"] }[last?.state];
  const rows = [];
  if (x.changed) rows.push(`<span class="auto-bad">${I.alert}${tr("パックの依頼文が変わったので止めています。確かめてから、オンにし直してください")}</span>`);
  if (text) rows.push(`<span${last.state === "failed" ? ' class="auto-bad"' : ""}>${esc(tr(text[0], { 0: autoWhen(last.at) }))}${last.state === "failed" && last.error ? ` — ${esc(tr(last.error))}` : ""}${last.found == null ? "" : " — " + (last.found ? tr("{0}件を調べました。「今日」で読めます", { 0: last.found }) : tr("AI だけで調べられるものはありませんでした"))}${chat}</span>`);
  if (x.next && last?.state !== "running") rows.push(`<span>${tr("次回: {0}", { 0: autoWhen(x.next) })}</span>`);
  return rows.length ? `<div class="auto-state sub" role="status">${rows.join("")}</div>` : "";
}

function autoItem(x) {
  const running = x.last?.state === "running", title = tr(x.title), on = x.on && !x.changed;
  return `<div class="auto-item" data-auto-key="${esc(x.key)}">
    <div class="set-agent"><div><b>${esc(tr(x.pack_name))}<span class="sub"> · ${esc(title)}</span></b>${x.note ? `<small class="sub">${esc(tr(x.note))}</small>` : ""}</div><span class="memo-spacer"></span>
      ${x.made ? `<span class="badge st-done">${I.check}${tr("今回の分はできています")}</span>`
        : x.idle && !running ? `<span class="badge">${tr("今は対象なし")}</span>`
        : `${iconBtn(running ? I.clock : I.play, `${tr("今すぐ始める")}: ${title}`, `data-auto-run ${running || AUTO.saving ? "disabled" : ""}`, { cls: "", tip: tr("今すぐ始める") })}`}
      <label class="ds-switch"><input type="checkbox" data-auto-on aria-label="${esc(tr(x.pack_name))} ${esc(title)}" ${on ? "checked" : ""} ${AUTO.saving ? "disabled" : ""}><span class="ds-switch-track" aria-hidden="true"></span></label></div>
    ${on ? autoSchedule(x) : ""}${autoState(x)}${x.key!=="pc/action-weekly" && (on || x.changed || !x.official) ? autoDetail(x) : ""}</div>`;
}

function settingsAuto(prefs) {
  if (!AUTO.at || (!AUTO.loading && Date.now() - AUTO.at > 60000)) autoLoad();
  if (AUTO.error) return `<div class="readonly-note reveal">${I.alert}<span>${esc(AUTO.error)}</span><button class="btn sm" data-auto-reload>${tr("再試行")}</button></div>`;
  const d = AUTO.data;
  if (!d) return loadingShape("form");
  const ext = (x) => { const now = (D.pack_extensions || []).find((e) => e.id === x.id);
    return `<div class="set-agent"><div><b>${esc(x.name)}</b>${x.description ? `<small class="sub">${esc(x.description)}</small>` : ""}</div><span class="memo-spacer"></span>
      <label class="ds-switch"><input type="checkbox" data-pack-ext="${esc(x.id)}" aria-label="${esc(x.name)}" ${(now ? now.own_enabled : x.own_enabled) ? "checked" : ""}><span class="ds-switch-track" aria-hidden="true"></span></label></div>`; };
  const local=d.items.filter(x=>x.key==="pc/action-weekly"), ai=d.items.filter(x=>x.key!=="pc/action-weekly");
  return `<section class="panel reveal" style="--i:0"><div class="panel-head"><h2>${I.clock}${tr("AI が自動で始める仕事")}</h2></div>
    <div class="set-block"><p class="sub auto-lead">${tr("決めた時刻を過ぎていれば、DayShirube を開いたあとに始めます。結果は新しいチャットに残ります。")}</p>
      ${d.local_off ? `<p class="auto-bad">${I.alert}${tr("この PC では止めています（data/local.yaml の skip）")}</p>` : ""}
      ${ai.length ? ai.map(autoItem).join("") : `<p class="sub">${tr("自動で始められる仕事を持つパックがありません。")}</p>`}</div></section>
  <section class="panel reveal" style="--i:1"><div class="panel-head"><h2>${I.sliders}${tr("AI を使わない自動処理")}</h2></div>
    <div class="set-block">${prefs?.labels.plan_draft ? setPrefSwitch(prefs, "plan_draft", tr("前の日の夜か当日の朝に、タスクの期限と優先度から作ります")) : ""}${local.map(autoItem).join("")}${d.background.map(ext).join("")}</div></section>`;
}

const autoKey = (el) => el.closest("[data-auto-key]")?.dataset.autoKey;
const autoSave = (el, change, focus) => autoPost({ action: "save", key: autoKey(el), change }, focus);
document.addEventListener("click", (e) => {
  const hit = (name) => e.target.closest?.(`[data-auto-${name}]`);
  if (hit("reload")) { AUTO.error = ""; autoLoad(); return; }
  const chat = hit("chat"); if (chat) { openChatSession(chat.dataset.autoChat); return; }
  const run = hit("run"); if (run) { autoPost({ action: "run", key: autoKey(run) }); return; }
  const opt = hit("pick"); if (!opt) return;
  const field = opt.dataset.autoPick, v = opt.dataset.v, id = opt.closest(".chat-pick").querySelector("[data-chat-pick]").id;
  chatPickClose();
  if (opt.getAttribute("aria-selected") === "true") { document.getElementById(id)?.focus({ preventScroll: true }); return; }
  autoSave(opt, { [field]: field === "day" ? Number(v) : v }, id);
});
document.addEventListener("change", (e) => {
  const el = e.target;
  if (el.matches?.("[data-auto-on]")) autoSave(el, { on: el.checked });
  else if (el.matches?.("[data-auto-week]")) {
    const week = $$("[data-auto-week]:checked", el.closest(".set-days")).map((x) => x.value);
    if (!week.length) { el.checked = true; toast(tr("曜日を1つ以上選んでください"), "err"); return; }
    autoSave(el, { week });
  } else if (el.matches?.("[data-auto-at]")) {   // core/time-menu.js has already checked the value
    if (el.value !== AUTO.data.items.find((x) => x.key === autoKey(el))?.at) autoSave(el, { at: el.value });
  }
});
