/* Bridge — 今日の自分時間。勤務と予定が入っている時間から、使える枠を見つける。 */
"use strict";

const personalToday = () => localStorage.getItem("focus-today-view") === "personal";
const personalEntries = (day) => D.personal_schedule?.[iso(day)] || [];
const personalDayKind = (day) => ({
  cls: same(day, TODAY) ? "today" : "",
  label: same(day, TODAY) ? tr("今日") : isWork(day) ? tr("勤務日") : tr("休日"),
});
const personalClock = (minutes) => minutes === 1440 ? tr("翌0:00") : fmtHM(minutes);
const timeSpan = ({ s, e }) => `${personalClock(s)}–${personalClock(e)}`;

function todayViewSwitch() {
  return `<div class="today-controls">
    <nav class="seg today-view-switch" data-seg-keys="cycle" aria-label="${tr("今日の表示")}" title="${tr("x キーで切り替え")}">
      <button type="button" class="${personalToday() ? "" : "on"}" aria-pressed="${!personalToday()}" data-today-view="work">${I.building}${tr("勤務の時間割")}</button>
      <button type="button" class="${personalToday() ? "on" : ""}" aria-pressed="${personalToday()}" data-today-view="personal">${I.moon}${tr("自分時間")}</button>
    </nav>
    ${SERVED ? `<label class="ds-switch">
      <input type="checkbox" data-today-actual ${actualVisible() ? "checked" : ""}>
      <span class="ds-switch-track" aria-hidden="true"></span>${tr("実績を表示")}
    </label>` : ""}
  </div>`;
}

document.addEventListener("change", (event) => {
  if (!event.target.matches("[data-today-actual]")) return;
  localStorage.setItem("focus-today-actual", event.target.checked ? "on" : "off");
  if (personalToday()) updatePersonalTime();
  else {
    render(false);
    $("[data-today-actual]")?.focus({ preventScroll: true });
  }
});

function personalRange(entries, extendToMidnight = false) {
  const { start, end } = P.personal_hours || {};
  const validTime = (t) => typeof t === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t);
  const configured = validTime(start) && (validTime(end) || end === "24:00") && start < end;
  const earliest = Math.min(configured ? hm(start) : 420, ...entries.map((b) => b.s));
  const latest = Math.max(configured ? hm(end) : 1380, ...entries.map((b) => b.e));
  return { s: earliest, e: extendToMidnight ? 1440 : latest };
}

function personalGaps(range, busy) {
  const gaps = [];
  let cursor = range.s;
  for (const { s, e } of [...busy].sort((a, b) => a.s - b.s)) {
    if (s >= range.e) break;
    if (s > cursor) gaps.push({ s: cursor, e: s });
    cursor = Math.max(cursor, e);
    if (cursor >= range.e) break;
  }
  if (cursor < range.e) gaps.push({ s: cursor, e: range.e });
  return gaps;
}

function personalGoogleRange(day) {
  const first = weekStart(day);
  return googleCalendarRange(first, addDays(first, 7));
}

function personalGoogleEvents(day) {
  return googleCalendarEvents(personalGoogleRange(day), day)
    .filter((event) => event.start && event.end && event.busy !== false)
    .map((event) => ({ title: event.title, source: "Google", s: hm(event.start), e: hm(event.end) }))
    .filter(({ s, e }) => s < e);
}

function personalDayPlan(day, excludedId = null, extendToMidnight = false) {
  const entries = personalEntries(day);
  const meetings = meetingsFor(day);
  const blocks = D.daily?.[iso(day)]?.blocks || [];
  const isLeave = (title) => /半休|休暇|有休|有給|代休|振替休|全休/.test(title || "");
  const wh = P.work_hours || { start: "09:00", end: "17:30" };
  const work = isWork(day) ? personalGaps({ s: hm(wh.start), e: hm(wh.end) }, meetings.filter((m) => m.once && isLeave(m.title))) : [];
  const timeOf = (b) => ({ ...b, s: hm(b.start), e: hm(b.end) });
  const daily = blocks.map((b, bi) => ({ ...timeOf(b), bi }))
    .filter((b) => !/不参加/.test(b.title) && !isLeave(b.title));
  const fixed = meetings.filter((m) => !isLeave(m.title) && !blocks.some((b) =>
    hm(b.start) === m.s && b.title.includes(m.title.replace(/（.*$/, ""))));
  const existing = [...fixed, ...daily].filter((b) => b.s < b.e).map((b) => ({
    ...b, title: planTitle(b.title.replace(/^(🎯|🗓|💬|📝)\s*/u, "")), source: "DayShirube",
  }));
  const outsideWork = (plans) => plans.flatMap((plan) =>
    personalGaps(plan, work).map((slot) => ({ ...plan, ...slot })));
  const other = outsideWork([...existing, ...personalGoogleEvents(day)]);
  const saved = outsideWork(entries.map(timeOf));
  const personal = saved.filter((b) => b.id !== excludedId);
  const range = personalRange([...work, ...other, ...saved], extendToMidnight);
  const busy = [...work, ...other, ...personal];
  const available = { ...range, s: same(day, TODAY) ? Math.max(range.s, nowMin()) : range.s };
  return {
    range, work, personal,
    free: personalGaps(available, busy),
    freeAll: personalGaps(range, busy),
    other,
  };
}

const PERSONAL_MINUTE_PX = 1.45;

function personalTimeline(day, range, work, plans, free, editable, meals = "") {
  const firstHour = Math.floor(range.s / 60) * 60;
  const start = actualVisible() ? 0 : firstHour;
  const end = actualVisible() ? 1440 : Math.ceil(range.e / 60) * 60;
  const offset = (minutes) => (minutes - start) * PERSONAL_MINUTE_PX;
  const blocks = [
    ...work.map((b) => ({ ...b, title: tr("勤務時間"), kind: "work" })),
    ...plans.map((b) => ({ ...b, kind: b.id ? "plan" : "external" })),
    ...free.map((b) => ({ ...b, title: tr("空き時間"), kind: "free" })),
  ].filter((b) => b.s < range.e && range.s < b.e);
  const clipped = blocks.map((b) => ({ ...b, original: b, s: Math.max(b.s, range.s), e: Math.min(b.e, range.e) }));
  layoutTimelineBlocks(clipped);
  const now = nowMin(), shown = same(day, TODAY) && start <= now && now <= end;
  const hours = [];
  for (let hour = start; hour <= end; hour += 60) {
    hours.push(`<div class="tl-hour" style="top:${offset(hour)}px">${shown && Math.abs(now - hour) < 12 ? "" : `<span>${personalClock(hour)}</span>`}</div>`);
  }
  const entries = clipped.map((b) => {
    const period = timeSpan(b.original);
    const label = b.kind === "free" && editable ? tr("予定を入れる") : b.title;
    const edit = editable && b.id;
    const add = editable && b.kind === "free";
    const action = edit ? `type="button" data-personal-edit="${esc(b.id)}" aria-label="${esc(tr("{title}を編集（{time}）", { title: b.title, time: period }))}"`
      : add ? `type="button" data-personal-add="${b.s}-${b.e}" aria-label="${tr("{time} に予定を入れる", { time: period })}"`
      : `type="button" data-personal-details='${esc(JSON.stringify({
        title: b.title, period, task: firstTaskId(b.task), action: b.action, bi: b.bi, source: b.source,
      }))}'`;
    const height = Math.max(1, offset(b.e) - offset(b.s) - 2);
    const current = shown && b.kind !== "free" && b.s <= now && now < b.e;
    return `<button class="personal-tl-block personal-tl-${b.kind}${height < 32 ? " short" : ""}${current ? " current" : ""}${shown && b.e <= now ? " past" : ""}" ${action}
      title="${esc(period + ' ' + label)}"
      style="top:${offset(b.s) + 1}px;height:${height}px;left:${100 * b.lane / b.lanes}%;width:calc(${100 / b.lanes}% - 4px)${current ? `;--done:${Math.round(100 * (now - b.s) / (b.e - b.s))}%` : ""}">
      <span class="personal-tl-time">${period}</span><b>${esc(label)}</b>
    </button>`;
  });
  // Drawn before the blocks, as on the work schedule: the red line runs behind them
  const marker = shown ? `<div class="tl-now" style="top:${offset(now)}px" aria-label="${tr("現在")} ${personalClock(now)}"><span>${fmtHM(now)}</span></div>` : "";
  const planHtml = `<div class="timeline personal-timeline" style="height:${offset(end)}px">${hours.join("")}${marker}${entries.join("")}</div>`;
  return `<section class="panel personal-timeline-panel">
    <div class="panel-head"><h2 id="personal-tl-heading">${I.clock}${tr("タイムライン")}</h2>
      ${editable ? `<span class="sub">${tr("空き枠を押すと予定を追加")}</span>` : ""}</div>
    <div class="personal-date-nav">${dayStrip(true)}</div>
    ${meals}
    ${timelineColumns(day, planHtml, {
      rest: planRestOf(D.daily?.[iso(day)], [...meetingsFor(day), ...plans]),
      hiddenActual: work,
      minutePx: PERSONAL_MINUTE_PX,
      scrollAttrs: `class="personal-tl-scroll" tabindex="0" role="region" aria-labelledby="personal-tl-heading" data-day-key="${iso(day)}" data-start="${start}" data-first-hour="${firstHour}"`,
    })}
  </section>`;
}

function scrollPersonalTimeline(day, previousMinute) {
  const viewport = $(".personal-tl-scroll");
  if (viewport?.dataset.dayKey !== iso(day)) return;
  const marker = $(".personal-timeline .tl-now", viewport);
  const offset = ((previousMinute ?? Number(viewport.dataset.firstHour)) - Number(viewport.dataset.start)) * PERSONAL_MINUTE_PX;
  viewport.scrollTop = previousMinute == null && marker ? Math.max(0, marker.offsetTop - 45) : offset;
}

function personalScrollMinute(viewport, day) {
  return viewport?.dataset.dayKey === iso(day) ? Number(viewport.dataset.start) + viewport.scrollTop / PERSONAL_MINUTE_PX : null;
}

function viewPersonalTime() {
  const day = VDAY();
  const previousMinute = personalScrollMinute($(".personal-tl-scroll"), day);
  requestAnimationFrame(() => scrollPersonalTimeline(day, previousMinute));
  return `<div class="personal-time">
    <div id="personal-time-body">${personalTimeBody(day)}</div>
  </div>`;
}

// 自分用の大枠（area: personal）と、その未完了のタスク
const personalProjects = () => PROJECTS.filter((p) => p.area === "personal");
const personalTasks = () => TASKS.filter((t) => t.project.area === "personal" && isActive(t)).sort(sortTasks);

// 自分用の大枠に結びついた、これからの単発の予定（schedule_exceptions の project）
function personalNextEvent() {
  const ids = new Set(personalProjects().map((p) => p.id));
  return (P.schedule_exceptions || [])
    .filter((x) => ids.has(x.project) && pd(String(x.date).slice(0, 10)) >= TODAY)
    .map((x) => ({ ...x, d: pd(String(x.date).slice(0, 10)) }))
    .sort((a, b) => a.d - b.d)[0] || null;
}

function personalDayBar(day, range, work, plans, freeAll) {
  const span = range.e - range.s;
  const pos = (m) => `${(100 * (Math.min(Math.max(m, range.s), range.e) - range.s) / span).toFixed(2)}%`;
  const seg = (b, kind) => `<i class="pt-bar-${kind}" style="left:${pos(b.s)};width:calc(${pos(b.e)} - ${pos(b.s)})"></i>`;
  const now = nowMin();
  const isToday = same(day, TODAY);
  const ticks = [];
  for (let h = Math.ceil(range.s / 60) * 60; h < range.e - 60; h += 180) ticks.push(`<span style="left:${pos(h)}">${personalClock(h)}</span>`);
  return `<div class="pt-daybar" role="img" aria-label="${esc(tr("{time} の使い方", { time: timeSpan(range) }))}">
    <div class="pt-bar">
      ${freeAll.map((b) => seg(b, "free")).join("")}${work.map((b) => seg(b, "work")).join("")}${plans.map((b) => seg(b, "plan")).join("")}
      ${isToday && now > range.s ? `<i class="pt-bar-past" style="width:${pos(now)}"></i>` : ""}
      ${isToday && range.s <= now && now <= range.e ? `<i class="pt-bar-now" style="left:${pos(now)}"></i>` : ""}
    </div>
    <div class="pt-bar-ticks">${ticks.join("")}</div>
    <div class="pt-bar-legend"><span><i class="pt-bar-free"></i>${tr("空き")}</span><span><i class="pt-bar-plan"></i>${tr("予定")}</span><span><i class="pt-bar-work"></i>${tr("勤務")}</span></div>
  </div>`;
}

// The headline of the blue card today: what is going on now, or the free time until the next thing. Same shape as nowPanel() in today.js.
function personalNow({ work, free, freeAll }, plans, editable) {
  const now = nowMin();
  const blocks = [...plans, ...work.map((b) => ({ ...b, title: tr("勤務時間"), work: true }))].sort((a, b) => a.s - b.s);
  const current = blocks.find((b) => b.s <= now && now < b.e);
  const gap = current ? null : freeAll.find((b) => b.s <= now && now < b.e);
  const next = blocks.find((b) => b.s > now || (b.s === now && b !== current));
  const slot = current || gap, task = BY_ID[firstTaskId(current?.task)];
  const title = current ? current.title : gap ? tr("空き時間")
    : next ? tr("空き時間です（次の枠まで{time}）", { time: minsStr(next.s - now) }) : tr("このあとの予定はありません");
  const open = editable ? free.find((b) => b.s <= now && now < b.e) || free[0] : null;
  const acts = [
    canStartWork(task) ? workStartButton(task) : "",
    open ? `<button type="button" class="btn sm ${gap ? "primary" : ""}" data-personal-add="${open.s}-${open.e}" aria-label="${tr("{time} に予定を入れる", { time: timeSpan(open) })}">${I.plus}${tr("予定を入れる")}</button>` : "",
    canStartWork(task) && launchWork.entry(task.id) ? moreMenu("pt-more", [menuItem(I.pkg, tr("続き・仕事セット"), `data-lw="task" data-lw-id="${esc(task.id)}"`)]) : "",
  ].join("");
  return `<section class="now-card" aria-label="${tr("今の予定")}"><div class="now-cur ${slot ? "" : "k-free"}"><div class="now-body">
      ${slot ? `<div class="now-time">${gap ? I.moon : current.work ? I.building : I.cal}${timeSpan(slot)}<span>${tr("あと{time}", { time: minsStr(slot.e - now) })}</span></div>` : ""}
      <div class="now-title">${task ? `<button type="button" class="task-id" data-open-task="${esc(task.id)}" title="${tr("タスクを開く")}">${esc(task.id)}</button>` : ""}<b>${esc(title)}</b></div>
    </div></div>
    <div class="now-foot">${acts ? `<div class="now-acts">${acts}</div>` : ""}${next ? `<div class="now-next"><small>${tr("次")}</small><span class="now-nt">${personalClock(next.s)}</span>${next.work ? I.building : I.cal}<span class="now-nl">${esc(next.title)}</span>${slot && next.s === slot.e ? "" : `<span class="sub">${tr("あと{time}", { time: minsStr(next.s - now) })}</span>`}</div>` : ""}</div>
  </section>`;
}

// Beside the headline, where the work schedule lists the goals: how much free time is left today.
function personalFreeLeft(free) {
  const longest = [...free].sort((a, b) => (b.e - b.s) - (a.e - a.s))[0];
  return `<div class="hero-goals pt-free"><h2>${tr("残りの空き時間")}</h2><b>${minsStr(freeMinutes(free))}</b>
    <span>${longest ? tr("いちばん長い枠 {time}", { time: timeSpan(longest) }) : tr("空きはありません")}</span></div>`;
}
const freeMinutes = (free) => free.reduce((sum, b) => sum + b.e - b.s, 0);

// Nothing to count without a personal project; the task panel says how to add one.
function personalStats() {
  if (!personalProjects().length) return '<div data-pt-part="stats"></div>';
  const tasks = personalTasks();
  const overdue = tasks.filter(isOverdue).length;
  const soon = tasks.filter((t) => t.dueD && t.dueD >= TODAY && (t.dueD - TODAY) / 864e5 <= 7).length;
  const event = personalNextEvent();
  const days = event ? Math.round((event.d - TODAY) / 864e5) : null;
  const stat = (icon, label, value, note, cls = "") => `<div class="stat pt-stat ${cls}">
    <div class="stat-label">${icon}${label}</div><div class="stat-value">${value}</div>${note ? `<span class="stat-note">${note}</span>` : ""}</div>`;
  return `<div class="day-stats-box" data-pt-part="stats"><section class="stats day-stats pt-stats">
    ${stat(I.target, tr("自分のタスク"), `${tasks.length}<small>${tr("件")}</small>`,
      overdue ? tr("期限超過 {count}件", { count: overdue }) : soon ? tr("1週間以内が期限 {count}件", { count: soon }) : "",
      overdue ? "is-critical" : soon ? "is-warning" : tasks.length ? "" : "is-zero")}
    ${stat(I.spark, tr("次のイベント"), event ? (days ? `${tr("あと")}${days}<small>${tr("日")}</small>` : tr("今日")) : tr("なし"),
      event ? `${md_(event.d)} ${esc(event.title)}` : "", event ? "" : "is-zero")}
  </section></div>`;
}

function personalWeekPanel(day) {
  const first = weekStart(day);
  const days = Array.from({ length: 7 }, (_, i) => addDays(first, i)).map((d) => {
    const plan = personalDayPlan(d);
    const free = plan.freeAll.reduce((sum, b) => sum + b.e - b.s, 0);
    return { d, free, span: plan.range.e - plan.range.s };
  });
  const max = Math.max(...days.map((x) => x.span), 1);
  const total = days.reduce((sum, x) => sum + x.free, 0);
  return `<section class="panel pt-week" data-pt-part="week">
    <div class="panel-head"><h2>${I.chart}${tr("今週の空き時間")}</h2><span class="sub">${tr("合計 {time}", { time: minsStr(total) })}</span></div>
    <div class="pt-week-bars">${days.map(({ d, free }) => `<button type="button" class="pt-week-day ${same(d, day) ? "on" : ""} ${same(d, TODAY) ? "today" : ""} ${d < TODAY ? "past" : ""}"
      data-vday="${iso(d)}" aria-pressed="${same(d, day)}" title="${esc(`${md_(d)} ${minsStr(free)}`)}">
      <span class="pt-week-val">${free >= 60 ? `${Math.round(free / 6) / 10}h` : `${free}m`}</span>
      <span class="pt-week-track"><i style="height:${(100 * free / max).toFixed(1)}%"></i></span>
      <b>${uiLanguage === "ja" ? WD[d.getDay()] : uiWeekday(d)}</b></button>`).join("")}</div>
  </section>`;
}

function personalTasksPanel() {
  if (!personalProjects().length) {
    return `<section class="panel" data-pt-part="tasks"><div class="panel-head"><h2>${I.target}${tr("自分のタスク")}</h2></div>
      <div class="ds-empty-line">${tr("大枠（プロジェクト）に area: personal を付けると、そのタスクがここに出ます。AI に「プライベートの大枠を自分用にして」と頼めます。")}</div></section>`;
  }
  const tasks = personalTasks();
  return `<section class="panel" data-pt-part="tasks"><div class="panel-head"><h2>${I.target}${tr("自分のタスク")} <span class="count">${tasks.length}</span></h2></div>
    ${taskList(todayMore("personal") ? tasks : tasks.slice(0, TODAY_FOLD), { compact: true, empty: tr("やることはありません 🎉") })}${moreBtn("personal", tasks.length)}</section>`;
}

// 1分ごとの描き直しでは、変わった欄だけを置き換える（パックの欄の枠を読み直さない）
let PT_PARTS = null;

function personalMealSlots({ free, personal, other }) {
  return [["breakfast", "朝食"], ["dinner", "夕食"]].flatMap(([key, name]) => {
    const period = P[key];
    if (!period?.start || !period?.end) return [];
    const s = hm(period.start), e = hm(period.end), title = tr(name);
    const alreadyPlanned = [...personal, ...other].some((entry) => entry.title === title || entry.title === name);
    return !alreadyPlanned && s < e && free.some((gap) => gap.s <= s && e <= gap.e) ? [{ key, s, e, title }] : [];
  });
}

function personalTimeBody(day) {
  const plan = personalDayPlan(day);
  const { range, work, personal, free, freeAll, other } = plan;
  const editable = SERVED && day >= TODAY && !D.personal_schedule_error;
  const mealSlots = editable ? personalMealSlots(plan) : [];
  const upcoming = same(day, TODAY);
  const calendar = personalGoogleRange(day);
  const calendarStatus = calendar?.pending && calendar?.data?.configured ? "loading" : calendar?.data?.errors?.length ? "error" : "";
  const plans = [...personal, ...other].sort((a, b) => a.s - b.s || a.e - b.e);
  const parts = {
    hero: `<section class="hero day-hero personal-hero ${upcoming ? "has-now" : ""}" data-pt-part="hero">
    <div class="hero-row">
      <div class="hero-day">
        ${upcoming ? "" : `<div class="eyebrow">${personalDayKind(day).label}</div>`}
        <h1>${uiDayTitle(day)}</h1>
        <div class="hero-tags">
          <span class="hero-tag">${work.length ? I.building + tr("勤務 {time}", { time: work.map(timeSpan).join(" ／ ") }) : I.moon + tr("勤務なし")}</span>
          <span class="hero-tag">${I.cal}${tr("予定 {count}件", { count: plans.length })}</span>
          ${upcoming ? "" : `<span class="hero-tag">${I.clock}${tr("空き")} ${minsStr(freeMinutes(free))}</span>`}
        </div>
      </div>
      ${upcoming ? `<div class="clock" id="clock"></div>` : ""}
    </div>
    ${upcoming ? `<div class="hero-main">${personalNow(plan, plans, editable)}${personalFreeLeft(free)}</div>` : ""}
    ${personalDayBar(day, range, work, plans, freeAll)}
  </section>`,
    status: `<div data-pt-part="status">
  ${D.personal_schedule_error ? `<p class="notice err" role="alert">${esc(D.personal_schedule_error)}</p>` : ""}
  ${SERVED && calendarStatus === "loading" ? `<p class="pt-status" role="status">${tr("Google カレンダーを確認中…")}</p>` : ""}
  ${SERVED && calendarStatus === "error" ? `<p class="pt-status" role="status">${tr("Google の一部またはすべての予定を取得できませんでした")} <button type="button" class="btn sm" data-personal-retry>${tr("再試行")}</button></p>` : ""}
  </div>`,
    stats: personalStats(),
    left: `<div class="stack" style="gap:20px" data-pt-part="left">
  ${personalTimeline(day, range, work, plans, free, editable, mealSlots.length ? `<div class="pt-meals"><span>${tr("食事の予定を入れる")}</span>${mealSlots.map((meal) => `<button class="btn sm" type="button" data-personal-meal="${meal.key}">${esc(meal.title)} ・ ${timeSpan(meal)}</button>`).join("")}</div>` : "")}
  <details class="panel personal-list-details">
  <summary>${tr("時間枠を一覧で見る")}</summary>
  <div class="personal-columns">
    <section>
      <div class="panel-head"><h2>${I.clock}${tr("空いている時間")}</h2></div>
      ${free.length ? `<ul class="personal-list">${free.map((b) => `<li class="personal-row">
        <div><b class="personal-time-label">${timeSpan(b)}</b><small>${minsStr(b.e - b.s)}</small></div>
        ${editable ? `<button type="button" class="btn sm" data-personal-add="${b.s}-${b.e}" aria-label="${tr("{time} に予定を入れる", { time: timeSpan(b) })}">${I.plus}${tr("予定を入れる")}</button>` : ""}
      </li>`).join("")}</ul>` : `<p class="ds-empty-line">${upcoming ? tr("今日の空き時間はありません") : tr("空き時間はありません")}</p>`}
    </section>
    <section>
      <div class="panel-head"><h2>${I.cal}${tr("勤務時間外の予定")}</h2></div>
      ${plans.length ? `<ul class="personal-list">${plans.map((b) => `<li class="personal-row">
        <div>
          <b class="personal-time-label">${timeSpan(b)}</b>
          <span class="personal-event-title">${esc(b.title)}</span>
          ${b.source ? `<small>${b.source}</small>` : ""}
          ${b.task && BY_ID[b.task] ? `<button type="button" class="task-id" data-open-task="${esc(b.task)}">${esc(b.task)}</button>` : ""}
        </div>
        ${editable && b.id ? `${iconBtn(I.edit, tr("{title}を編集", { title: b.title }), `data-personal-edit="${esc(b.id)}"`)}` : ""}
      </li>`).join("")}</ul>` : `<p class="ds-empty-line">${tr("予定はまだありません")}</p>`}
    </section>
  </div></details>
    </div>`,
    tasks: personalTasksPanel(),
    week: personalWeekPanel(day),
  };
  // パックの欄は1つずつ別の部分にする（隣の欄が変わっても、枠の中のパックを読み直さない）
  packSlotList("today.personal", day).forEach((html, i) => { parts[`slot-${i}`] = `<div data-pt-part="slot-${i}">${html}</div>`; });
  packSlotList("today.personal.side", day).forEach((html, i) => { parts[`side-${i}`] = `<div class="pt-side" data-pt-part="side-${i}">${html}</div>`; });
  const pick = (prefix) => Object.keys(parts).filter((key) => key.startsWith(prefix)).map((key) => parts[key]).join("");
  PT_PARTS = { day: iso(day), html: parts };
  return `${parts.hero}${parts.status}${parts.stats}${pick("slot-")}
  <div class="grid-2 pt-grid">${parts.left}
    <div class="stack" style="gap:20px">${parts.tasks}${parts.week}${pick("side-")}</div>
  </div>`;
}

function updatePersonalTime() {
  const body = $("#personal-time-body");
  if (!body) return;
  const day = VDAY();
  const focused = document.activeElement;
  const viewport = $(".personal-tl-scroll", body);
  const previousMinute = personalScrollMinute(viewport, day);
  const listOpen = $(".personal-list-details", body).open;
  const selector = focused.closest(".personal-timeline-panel") ? ".personal-timeline-panel" : focused.closest(".personal-list-details") ? ".personal-list-details" : "#personal-time-body";
  const buttons = ["data-vday", "data-dstep", "data-personal-meal", "data-personal-add", "data-personal-edit", "data-personal-details", "data-personal-retry", "data-open-task", "data-start-work"];
  const attr = body.contains(focused) && buttons.find((key) => focused.hasAttribute(key));
  const value = attr && focused.getAttribute(attr);
  const previous = PT_PARTS;
  const html = personalTimeBody(day);
  const keep = previous?.day === iso(day) && $$("[data-pt-part]", body).length === Object.keys(PT_PARTS.html).length;
  if (!keep) body.innerHTML = html;
  else {
    for (const [key, part] of Object.entries(PT_PARTS.html)) {
      if (previous.html[key] === part) continue;
      const shown = $(`[data-pt-part="${key}"]`, body);
      if (shown.querySelector(":popover-open")) PT_PARTS.html[key] = previous.html[key];   // an open "…" menu waits for the next minute
      else shown.outerHTML = part;
    }
  }
  $(".personal-list-details", body).open = listOpen;
  scrollPersonalTimeline(day, previousMinute);
  if (focused === viewport) $(".personal-tl-scroll", body).focus({ preventScroll: true });
  if (attr) {
    const replacement = $$("button", $(selector)).find((button) => button.getAttribute(attr) === value);
    (replacement || $(".today-view-switch .on"))?.focus({ preventScroll: true });
  }
  tickClock();
}

async function personalEventDialog(day, original, slot) {
  const date = iso(day);
  const id = original?.id || crypto.randomUUID();
  const start = original?.start || fmtHM(slot.s);
  const end = original?.end || fmtHM(slot.title ? slot.e : Math.min(slot.s + 30, slot.e));
  const tasks = TASKS.filter((task) => isActive(task) || task.id === original?.task).sort(sortTasks);
  const canStart = tasks.some(canStartWork);
  const taskOptions = [{ value: "", label: tr("なし") },
    ...tasks.map((task) => ({ value: task.id, label: `${task.project.name} ・ ${task.title}` }))];
  if (original?.task && !BY_ID[original.task]) taskOptions.push({ value: original.task });

  const save = async (action, fields = {}) => {
    const { start, title, task } = fields;
    const end = fields.midnight ? "24:00" : fields.end;
    const result = await api("/api/personal-schedule", { action, date, id, previous: original, start, end, title, task: task || null });
    D.personal_schedule = result.schedule;
    return { action };
  };
  const result = await DSUI.dialog({
    title: tr(original ? "自分時間の予定を編集" : "自分時間に予定を入れる"),
    body: slot ? `${date} ・ ${timeSpan(slot)}` : date,
    ok: tr("保存"),
    fields: [
      { name: "title", label: tr("予定名"), value: original?.title || slot?.title || "", maxlength: 120, required: true },
      { row: [
        { name: "start", label: tr("開始"), type: "time", value: start, required: true },
        { name: "end", label: tr("終了"), type: "time", value: end === "24:00" ? "23:59" : end, required: true, disabled: end === "24:00" },
      ] },
      { name: "midnight", label: tr("翌0:00に終了"), type: "check", value: end === "24:00" },
      { name: "task", label: tr("タスク（任意）"), type: "select", value: original?.task || "", options: taskOptions },
    ],
    onChange(control, dialog) {
      if (control.name === "midnight") $('[name="end"]', dialog).disabled = control.checked;
      if (control.name === "task") {
        const title = $('[name="title"]', dialog);
        const task = BY_ID[control.value];
        const startButton = $('[data-r="save-and"]', dialog);
        if (startButton) startButton.disabled = !canStartWork(task);
        if (!title.value.trim() && task) title.value = task.title.slice(0, 120);
      }
    },
    validate(fields) {
      const { start, midnight } = fields;
      const end = midnight ? "24:00" : fields.end;
      if (start >= end) return tr("終了は開始より後にしてください");
      if (start !== original?.start || end !== original?.end) {
        const ranges = personalDayPlan(day, id, midnight)[original ? "freeAll" : "free"];
        if (!ranges.some((b) => b.s <= hm(start) && hm(end) <= b.e)) {
          return tr("勤務や他の予定と重ならない空き時間を選んでください");
        }
      }
    },
    onSave: (fields) => save("save", fields),
    saveAnd: canStart ? {
      label: tr("保存して作業開始"),
      disabled: !canStartWork(BY_ID[original?.task]),
      async onSave(fields) {
        if (!canStartWork(BY_ID[fields.task])) throw new Error(tr("作業を開始するタスクを選んでください"));
        await save("save", fields);
        return { action: "save", task: fields.task };
      },
    } : null,
    more: original ? {
      label: tr("削除"), danger: true, confirm: tr("「{0}」を削除しますか？", { 0: original.title }),
    } : null,
    onMore: () => save("delete"),
  });
  if (!result) return;
  const { action, task } = result;
  if (personalToday()) updatePersonalTime();
  else render(false);
  if (task) {
    startWork(task);
    return;
  }
  (action === "save" && $(`[data-personal-edit="${id}"]`) || $(".today-view-switch .on"))?.focus({ preventScroll: true });
  DSUI.toast(action === "delete" ? tr("予定を削除しました") : tr("予定を保存しました"));
}

async function showPersonalDetails(day, entry) {
  const task = BY_ID[entry.task];
  const canStart = canStartWork(task);
  const canEdit = SERVED && day >= TODAY && Number.isInteger(entry.bi);
  const body = [`${iso(day)} ・ ${entry.period}`, entry.source,
    task ? `${task.id} ${task.title}` : "", entry.action === "-" ? "" : entry.action].filter(Boolean).join("\n");
  const result = await DSUI.dialog({
    title: entry.title,
    body,
    ok: tr(canStart ? "作業開始" : canEdit ? "編集" : "閉じる"),
    cancel: canStart || canEdit,
    more: canStart && canEdit ? { label: tr("編集") } : null,
  });
  if (!result) return;
  if (canEdit && (result.$more || !canStart)) await editBlock(entry.bi);
  else if (canStart) startWork(task.id);
}

document.addEventListener("click", (event) => {
  const target = event.target.closest("[data-today-view], [data-personal-add], [data-personal-edit], [data-personal-retry], [data-personal-meal], [data-personal-details]");
  if (!target) return;
  const day = VDAY();
  if (target.dataset.todayView) {
    localStorage.setItem("focus-today-view", target.dataset.todayView);
    state.tlExtra = 0;
    render(false);
    $(".today-view-switch .on")?.focus({ preventScroll: true });
  } else if (target.hasAttribute("data-personal-retry")) {
    const calendar = personalGoogleRange(day);
    if (calendar) { fetchGoogleCalendar(calendar); updatePersonalTime(); }
    updatePersonalTime();
  } else if (target.dataset.personalDetails) {
    showPersonalDetails(day, JSON.parse(target.dataset.personalDetails));
  } else if (SERVED && day >= TODAY) {
    if (target.dataset.personalMeal) {
      const meal = personalMealSlots(personalDayPlan(day)).find(({ key }) => key === target.dataset.personalMeal);
      if (meal) personalEventDialog(day, null, meal);
    } else if (target.dataset.personalAdd) {
      const [s, e] = target.dataset.personalAdd.split("-").map(Number);
      personalEventDialog(day, null, { s, e });
    } else {
      const event = personalEntries(day).find((b) => b.id === target.dataset.personalEdit);
      if (event) personalEventDialog(day, event, null);
    }
  }
});
