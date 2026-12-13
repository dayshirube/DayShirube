/* DayShirube — phone: overdue triage sheet (same as the PC dialog in js/features/overdue-triage.js).
 * Suggestions come from GET /api/overdue (tools/overdue.py); POST /api/task {action: "triage", items} applies them all
 * with one undo (/api/status {undo}). Opened from "期限超過 N件 · 振り分ける" on Today.
 * Uses mobile.js (api, toast, openSheet, closeSheet, render, D, IC) and the shared parts (DSUI.pick). Plain JS. */
"use strict";

const MO_IC = {
  alert: '<svg viewBox="0 0 24 24"><path d="M12 4 2.5 20h19z"/><path d="M12 10v4M12 17v.5"/></svg>',
  target: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r=".6"/></svg>',
  again: '<svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.4-5.7M20 4v5h-5"/></svg>',
};
const MO_DATES = [["today", "今日"], ["tomorrow", "明日"], ["friday", "今週の金曜"], ["monday", "来週の月曜"]];
const MO_OTHER = [["none", "期限なし"], ["done", "完了"], ["dropped", "中止"], ["keep", "そのまま"]];
const moDay = (s) => { const d = new Date(s + "T00:00"); return `${d.getMonth() + 1}/${d.getDate()}${uiLanguage === "ja" ? `（${uiWeekday(d, "narrow")}）` : ` (${uiWeekday(d, "short")})`}`; };

function moMenu(x, dates) {
  const mark = (k) => k === x.suggest.choice ? tr("おすすめ") : "";
  const when = [
    ...(x.status === "waiting" ? [{ value: "nudge", name: `${tr("催促して延ばす")} ${moDay(dates.nudge)}`, note: mark("nudge") }] : []),
    ...MO_DATES.map(([k, l]) => ({ value: k, name: `${tr(l)} ${moDay(dates[k])}`, note: mark(k) })),
    { value: "pick", name: tr("日付を選ぶ"), note: mark("pick") },
  ];
  return [{ h: tr("新しい期限"), items: when }, { h: tr("ほか"), items: MO_OTHER.map(([k, l]) => ({ value: k, name: tr(l), note: mark(k) })) }];
}

function moRow(x) {
  const tag = (icon, text, cls = "") => `<span class="mo-tag ${cls}">${icon}${text}</span>`;
  return `<div class="mo-row" data-mo-id="${esc(x.id)}">
    <div class="mo-title"><b>${esc(x.id)}</b>${esc(x.title)}</div>
    <div class="mo-why">${tag(x.target ? MO_IC.target : MO_IC.alert, `${moDay(x.due)} · ${tr("{count}日超過", { count: x.over_bd })}`, x.target ? "" : "bad")}${x.postponed >= 2 ? tag(MO_IC.again, tr("{count}回延期", { count: x.postponed }), "bad") : ""}${tag(IC.spark, esc(tr(x.suggest.reason)), "hint")}</div>
    <div class="mo-pick"><div data-mo-choice></div>
      <button type="button" class="ds-chip${x.target ? " on" : ""}" aria-pressed="${x.target}" data-mo-target>${MO_IC.target}${tr("目安")}</button>
      <input class="m-input mo-date" type="date" data-mo-date hidden disabled aria-label="${tr("新しい期限")}"></div>
  </div>`;
}

async function openOverdueSheet() {
  let list;
  try { list = await api("/api/overdue"); }
  catch (e) { toast(tr("期限超過を読めませんでした: {0}", { 0: e.message }), { err: true }); return; }
  if (!list.items?.length) { toast(tr("期限を過ぎたタスクはありません")); return; }
  const promise = list.items.filter((x) => !x.target), target = list.items.filter((x) => x.target);
  const group = (icon, label, xs) => xs.length ? `<div class="mo-group">${icon}${label}<small>${xs.length}</small></div>${xs.map(moRow).join("")}` : "";
  M.sheet = true;
  openSheet(`<div class="m-sheet-head"><b>${tr("期限超過の振り分け")}</b><button class="m-icon" data-sheet-close aria-label="${tr("閉じる")}">${IC.x}</button></div>
    <div class="m-sheet-body mo-body"><p class="mo-hint">${IC.spark}${tr("おすすめを選んであります。変える行だけ直してください。")}</p>
      ${group(MO_IC.alert, tr("約束の期限"), promise)}${group(MO_IC.target, tr("目安"), target)}</div>
    <button class="m-btn mo-apply" data-mo-apply>${IC.check}${tr("まとめて反映")}</button>`, tr("期限超過の振り分け"), "mo-sheet");
  const picks = new Map();
  document.querySelectorAll(".mo-row").forEach((row, i, rows) => {
    const x = list.items.find((it) => it.id === row.dataset.moId);
    const date = row.querySelector("[data-mo-date]");
    date.min = list.dates.today;
    picks.set(x.id, DSUI.pick(row.querySelector("[data-mo-choice]"), {
      value: x.suggest.choice, groups: moMenu(x, list.dates), up: rows.length > 2 && i >= rows.length - 2,
      onChange: (v) => { date.hidden = date.disabled = v !== "pick"; if (v === "pick") date.value ||= list.dates.tomorrow; },
    }));
  });
  M.overdue = { list, picks };
}

function moOps() {
  const { list, picks } = M.overdue, ops = [];
  for (const row of document.querySelectorAll(".mo-row")) {
    const x = list.items.find((i) => i.id === row.dataset.moId);
    const choice = picks.get(x.id).value, target = row.querySelector("[data-mo-target]").getAttribute("aria-pressed") === "true";
    const op = { id: x.id, target: target === x.target ? null : target };
    if (choice === "keep") { if (op.target == null) continue; op.action = "date"; op.due = x.due; }
    else if (choice === "pick") { op.action = "date"; op.due = row.querySelector("[data-mo-date]").value || list.dates.tomorrow; }
    else if (choice === "nudge") { op.action = "nudge"; op.due = list.dates.nudge; }
    else if (["none", "done", "dropped"].includes(choice)) op.action = choice;
    else { op.action = "date"; op.due = list.dates[choice]; }
    ops.push(op);
  }
  return ops;
}

document.addEventListener("click", async (e) => {
  if (!e.target.closest) return;
  if (e.target.closest("[data-overdue-open]")) { openOverdueSheet(); return; }
  const chip = e.target.closest("[data-mo-target]");
  if (chip) { const on = chip.getAttribute("aria-pressed") !== "true"; chip.setAttribute("aria-pressed", on); chip.classList.toggle("on", on); return; }
  const go = e.target.closest("[data-mo-apply]");
  if (!go || !M.overdue) return;
  const ops = moOps();
  if (!ops.length) { closeSheet(); toast(tr("変更はありません")); return; }
  go.disabled = true;
  try {
    const j = await apiOnce("/api/task", { action: "triage", items: ops });
    D = j.data; M.overdue = null; closeSheet(); render();
    if (!j.result.undo) { toast(tr("{count}件を振り分けました", { count: j.result.done.length })); return; }   // a resent request that was already saved
    toast(tr("{count}件を振り分けました", { count: j.result.done.length }), { label: tr("元に戻す"), run: async () => {
      try { D = (await api("/api/status", { undo: j.result.undo })).data; render(); toast(tr("元に戻しました")); }
      catch (err) { toast(tr("元に戻せませんでした: {0}", { 0: err.message }), { err: true }); }
    } });
  } catch (err) { go.disabled = false; toast(tr("振り分けられませんでした: {0}", { 0: err.message }), { err: true }); }
});
