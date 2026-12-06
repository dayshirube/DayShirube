/* Bridge — 長期
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= ビュー: 長期 =================
function viewLong() {
  const ts = active();
  const longs = ts.filter((t) => t.kind === "long-term" || (t.dueD && bizDays(TODAY, t.dueD) > 5));
  const nodue = ts.filter((t) => !t.dueD);
  const dated = longs.filter((t) => t.dueD).sort(sortTasks);
  const projDue = PROJECTS.filter((p) => p.due && p.status !== "done" && (!state.proj.size || state.proj.has(p.id)));

  // 期間: 今日 〜 最遠の期限 + 1週
  const start = addDays(TODAY, -((TODAY.getDay() + 6) % 7));
  const last = [...dated.map((t) => t.dueD), ...projDue.map((p) => pd(p.due)), addDays(TODAY, 42)].reduce((a, b) => (a > b ? a : b));
  const endD = addDays(last, 10);
  const span = (endD - start) / 864e5;
  const pos = (d) => `${(((d - start) / 864e5) / span) * 100}%`;
  let ticks = "", grid = "";
  for (let d = new Date(start); d <= endD; d = addDays(d, 7)) {
    const first = d.getDate() <= 7;
    ticks += `<div class="g-tick" style="left:${pos(d)}">${first ? `<b>${uiLanguage === "ja" ? `${d.getMonth() + 1}月` : d.toLocaleDateString(uiLocale(), { month: "short" })}</b> ` : ""}${d.getDate()}</div>`;
    grid += `<div class="g-grid" style="left:${pos(d)}"></div>`;
  }
  const row = (t, i) => `<div class="g-row reveal" style="--i:${i}" data-task="${esc(t.id)}" data-tip="${tr("{0}|{1} · 期限 {2} · あと{3}営業日", { 0: esc(t.title), 1: esc(t.project.name), 2: mdw(t.dueD), 3: bizDays(TODAY, t.dueD) })}">
      <div class="g-label"><div class="t">${esc(t.title)}</div><div class="p"><span class="dot" style="--pc:${t.project.color}"></span>${esc(t.id)} · ${esc(t.project.name)}</div></div>
      <div class="g-track">${grid}<div class="g-bar" style="--pc:${t.project.color};--i:${i};left:${pos(TODAY)};width:calc(${pos(t.dueD)} - ${pos(TODAY)})"></div>
        <div class="g-due" style="left:calc(${pos(t.dueD)} + 18px)">${mdw(t.dueD)}</div></div></div>`;
  // 期限が過ぎた大枠は、表の左端より前に描くとはみ出すので、バーを出さず今日の線の横に「期限切れ」と出す
  const prow = (p, i) => { const d = pd(p.due); const over = d < TODAY; return `<div class="g-row reveal" style="--i:${i}" data-project="${esc(p.id)}" data-tip="${tr("{0}|大枠の期限 {1}{2}", { 0: esc(p.name), 1: mdw(d), 2: over ? tr("（期限切れ）") : "" })}">
      <div class="g-label"><div class="t g-proj">${I.target}${esc(p.name)}</div><div class="p"><span class="dot" style="--pc:${p.color}"></span>${tr("大枠の期限")}</div></div>
      <div class="g-track">${grid}${over
        ? `<div class="g-due" style="left:calc(${pos(TODAY)} + 8px);color:var(--critical)">${tr("期限切れ {0}", { 0: mdw(d) })}</div>`
        : `<div class="g-bar" style="--pc:${p.color};--i:${i};left:${pos(TODAY)};width:calc(${pos(d)} - ${pos(TODAY)});opacity:.6"></div><div class="g-due" style="left:calc(${pos(d)} + 18px)">${mdw(d)}</div>`}</div></div>`; };

  return `
  ${calendarHeader("long", "", `
    <div class="seg" data-seg-keys="cycle" title="${tr("x キーで切り替え")}">
      <button data-long="gantt" class="${state.longMode === "gantt" ? "on" : ""}">${tr("タイムライン")}</button>
      <button data-long="list" class="${state.longMode === "list" ? "on" : ""}">${tr("リスト")}</button>
    </div>
  `)}
  ${state.longMode === "gantt" ? `
  <section class="panel reveal" style="--i:1;overflow-x:auto">
    <div class="gantt" style="min-width:820px">
      <div class="g-axis">${ticks}<div class="g-today" style="left:${pos(TODAY)};top:0;height:calc(${(dated.length + projDue.length) * 47 + 28}px)"><span>${tr("今日")}</span></div></div>
      ${projDue.map(prow).join("")}${dated.map((t, i) => row(t, i + projDue.length)).join("")}
      ${!dated.length && !projDue.length ? `<div class="empty" style="margin-top:12px">${tr("期限付きの長期タスクはありません")}</div>` : ""}
    </div>
  </section>` : `<section class="panel reveal" style="--i:1"><div class="panel-head"><h2>${tr("{0}期限が先のもの", { 0: I.cal })} <span class="count">${dated.length}</span></h2></div>${taskList(dated)}</section>`}
  <section class="panel reveal" style="--i:2;margin-top:20px">
    <div class="panel-head"><h2>${tr("{0}期限なし（長期・定常・待ち）", { 0: I.list })} <span class="count">${nodue.length}</span></h2><span class="sub">${tr("期限を決められるものは決めると忘れにくい")}</span></div>
    ${taskList(nodue)}
  </section>`;
}

packSub({ route: "long", render: viewLong });
