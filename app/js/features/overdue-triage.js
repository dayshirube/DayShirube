/* DayShirube — overdue triage on the Today screen.
 * A band "期限超過 N件 [振り分ける] [あとで]" and a dialog that suggests a new date for each overdue task
 * (rules in tools/overdue.py, GET /api/overdue) and applies all choices at once with one undo
 * (POST /api/task {action: "triage", items}). The 期限超過 stat card opens the same dialog.
 * Uses the shared parts (DSUI.pick, .ds-chip, .ds-input). Plain JS (no build); top-level names are shared. */
"use strict";

const OVERDUE_LATER_KEY = "overdue-later";   // the day the band was put off ("あとで")

function overdueStyle() {
  if (document.getElementById("overdue-triage-style")) return;
  const s = document.createElement("style");
  s.id = "overdue-triage-style";
  s.textContent = `
dialog.ask.ot-dlg { width: min(720px, calc(100vw - 32px)); }
.ot-dlg .ask-hint { display: flex; align-items: center; gap: 6px; margin: 4px 0 0; }
.ot-dlg .ask-hint svg, .ot-group svg, .ot-tag svg { width: 14px; height: 14px; flex: none; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.ot-list { display: grid; gap: 6px; }
.ot-group { display: flex; align-items: center; gap: 6px; font-size: calc(12px * var(--fs, 1)); font-weight: 700; color: var(--ink-2); margin-top: 6px; }
.ot-group small { font-weight: 600; color: var(--ink-3); }
.ot-row { display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center; padding: 10px 12px; border-radius: 14px; background: var(--surface-2); }
.ot-main { flex: 1 1 260px; min-width: 0; }
.ot-title { font-size: calc(13.5px * var(--fs, 1)); color: var(--ink); overflow-wrap: anywhere; }
.ot-title b { font-weight: 600; margin-right: 6px; color: var(--ink-3); font-size: .9em; }
.ot-why { display: flex; flex-wrap: wrap; gap: 4px 12px; margin-top: 4px; }
.ot-tag { display: inline-flex; align-items: center; gap: 4px; font-size: calc(12px * var(--fs, 1)); color: var(--ink-2); }
.ot-tag.bad { color: var(--critical); }
.ot-tag.hint { color: var(--ink-3); }
.ot-pick { display: flex; align-items: center; gap: 8px; margin-left: auto; }
.ot-pick .ds-pick-btn { min-width: 168px; justify-content: space-between; background: var(--surface); }
.ot-pick input[type=date].ds-input { padding: 7px 8px; }`;
  document.head.appendChild(s);
}

// Band on Today: only promise dates count as overdue; passed targets are mentioned softly.
function overdueBand(ts) {
  if (!EDIT) return "";
  const over = ts.filter(isOverdue).length, past = ts.filter(isPastTarget).length;
  if (!over && !past) return "";
  if (localStorage.getItem(OVERDUE_LATER_KEY) === iso(TODAY)) return "";
  const text = [over ? `<b>${tr("期限超過 {count}件", { count: over })}</b>` : "", past ? `<span class="sub">${tr("目安を過ぎた {count}件", { count: past })}</span>` : ""].filter(Boolean).join(" · ");
  return `<div class="readonly-note reveal overdue-band" role="status" style="${over ? "background:var(--critical-soft)" : ""};align-items:center">${I.alert}<div style="flex:1;display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px"><span>${text}</span><span style="display:flex;gap:8px;margin-left:auto"><button class="btn sm primary" data-overdue-triage>${planDraftIcon(I.check)}${tr("振り分ける")}</button><button class="btn sm" data-overdue-later>${tr("あとで")}</button></span></div></div>`;
}

// Menu of one row (DSUI.pick). Dates come from the server (GET /api/overdue "dates").
const OT_DATES = [["today", "今日"], ["tomorrow", "明日"], ["friday", "今週の金曜"], ["monday", "来週の月曜"]];
const OT_OTHER = [["none", "期限なし"], ["done", "完了"], ["dropped", "中止"], ["keep", "そのまま"]];

function overdueMenu(x, dates) {
  const mark = (k) => k === x.suggest.choice ? tr("おすすめ") : "";
  const day = (d) => mdw(pd(d));
  const when = [
    ...(x.status === "waiting" ? [{ value: "nudge", name: `${tr("催促して延ばす")} ${day(dates.nudge)}`, note: mark("nudge") }] : []),
    ...OT_DATES.map(([k, l]) => ({ value: k, name: `${tr(l)} ${day(dates[k])}`, note: mark(k) })),
    { value: "pick", name: tr("日付を選ぶ"), note: mark("pick") },
  ];
  return [{ h: tr("新しい期限"), items: when }, { h: tr("ほか"), items: OT_OTHER.map(([k, l]) => ({ value: k, name: tr(l), note: mark(k) })) }];
}

function overdueRow(x) {
  const tag = (icon, text, cls = "") => `<span class="ot-tag ${cls}">${icon}${text}</span>`;
  return `<div class="ot-row" data-ot-id="${esc(x.id)}">
    <div class="ot-main"><div class="ot-title"><b>${esc(x.id)}</b>${esc(x.title)}</div>
      <div class="ot-why">${tag(x.target ? I.target : I.alert, `${md_(pd(x.due))} · ${tr("{count}日超過", { count: x.over_bd })}`, x.target ? "" : "bad")}${x.postponed >= 2 ? tag(I.refresh, tr("{count}回延期", { count: x.postponed }), "bad") : ""}${tag(I.spark, esc(tr(x.suggest.reason)), "hint")}</div></div>
    <div class="ot-pick"><div data-ot-choice></div>
      <input class="ds-input" type="date" data-ot-date min="${iso(TODAY)}" hidden disabled aria-label="${tr("新しい期限")}">
      <button type="button" class="ds-chip${x.target ? " on" : ""}" aria-pressed="${x.target}" data-ot-target title="${tr("自分で決めた目安の期限にする（過ぎても期限超過に数えない）")}">${I.target}${tr("目安")}</button></div>
  </div>`;
}

function overdueDialog(list) {
  overdueStyle();
  const promise = list.items.filter((x) => !x.target), target = list.items.filter((x) => x.target);
  const group = (icon, label, xs) => xs.length ? `<div class="ot-group">${icon}${label}<small>${xs.length}</small></div>${xs.map(overdueRow).join("")}` : "";
  return new Promise((resolve) => {
    const dlg = document.createElement("dialog"); dlg.className = "ask ot-dlg";
    dlg.innerHTML = `<form method="dialog">
      <div><h3>${tr("期限超過の振り分け")}</h3><p class="ask-hint">${I.spark}${tr("おすすめを選んであります。変える行だけ直してください。")}</p></div>
      <div class="ot-list">${group(I.alert, tr("約束の期限"), promise)}${group(I.target, tr("目安"), target)}</div>
      ${askActions(tr("まとめて反映"), { icon: planDraftIcon(I.check) })}
    </form>`;
    document.body.appendChild(dlg);
    const picks = new Map();
    $$(".ot-row", dlg).forEach((row, i, rows) => {
      const x = list.items.find((it) => it.id === row.dataset.otId);
      const date = $("[data-ot-date]", row);
      picks.set(x.id, DSUI.pick($("[data-ot-choice]", row), {
        value: x.suggest.choice, groups: overdueMenu(x, list.dates), right: true, up: rows.length > 3 && i >= rows.length - 2,
        onChange: (v) => { date.hidden = date.disabled = v !== "pick"; if (v === "pick") { date.value ||= list.dates.tomorrow; date.focus(); } },
      }));
    });
    dlg.addEventListener("click", (e) => {
      const chip = e.target.closest?.("[data-ot-target]"); if (!chip) return;
      const on = chip.getAttribute("aria-pressed") !== "true";
      chip.setAttribute("aria-pressed", on); chip.classList.toggle("on", on);
    });
    dlg.addEventListener("close", () => {
      let ops = null;
      if (dlg.returnValue === "ok") {
        ops = [];
        for (const row of $$(".ot-row", dlg)) {
          const x = list.items.find((i) => i.id === row.dataset.otId);
          const choice = picks.get(x.id).value, target = $("[data-ot-target]", row).getAttribute("aria-pressed") === "true";
          const op = { id: x.id, target: target === x.target ? null : target };
          if (choice === "keep") { if (op.target == null) continue; op.action = "date"; op.due = x.due; }
          else if (choice === "pick") { op.action = "date"; op.due = $("[data-ot-date]", row).value || list.dates.tomorrow; }
          else if (choice === "nudge") { op.action = "nudge"; op.due = list.dates.nudge; }
          else if (["none", "done", "dropped"].includes(choice)) op.action = choice;
          else { op.action = "date"; op.due = list.dates[choice]; }
          ops.push(op);
        }
      }
      dlg.remove(); resolve(ops);
    });
    dlg.showModal();
  });
}

async function openOverdueTriage() {
  if (!EDIT) { toast(tr("編集はオフです（右上のペンでオン）"), "warn"); return; }
  let list;
  try { list = await apiGet("/api/overdue"); }
  catch (err) { toast(tr("期限超過を読めませんでした: {0}", { 0: err.message }), "err"); return; }
  if (!list.items?.length) { toast(tr("期限を過ぎたタスクはありません")); return; }
  const ops = await overdueDialog(list);
  if (!ops) return;
  if (!ops.length) { toast(tr("変更はありません")); return; }
  try {
    const j = await api("/api/task", { action: "triage", items: ops });
    apply(j.data, false);
    toast(tr("{count}件を振り分けました", { count: j.result.done.length }), "ok", { label: tr("元に戻す"), run: () => undoChange(j.result.undo) });
  } catch (err) { toast(tr("振り分けられませんでした: {0}", { 0: err.message }), "err"); }
}

document.addEventListener("click", (e) => {
  if (!(e.target instanceof Element)) return;
  if (e.target.closest("[data-overdue-later]")) {
    localStorage.setItem(OVERDUE_LATER_KEY, iso(TODAY));
    e.target.closest(".overdue-band")?.remove();
    return;
  }
  // The band button, and the 期限超過 stat card when editing is on (otherwise the card scrolls to the focus list).
  if (e.target.closest("[data-overdue-triage]") || (EDIT && e.target.closest('[data-jump="over"]') && TASKS.some((t) => isActive(t) && (isOverdue(t) || isPastTarget(t))))) {
    e.stopPropagation();
    openOverdueTriage();
  }
}, true);
