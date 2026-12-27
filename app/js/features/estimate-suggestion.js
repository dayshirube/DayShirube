/* Only elapsed timetable hours, never chat duration or elapsed calendar days. */
"use strict";

function estimateHistory(tasks, actualHours, today) {
  const parents = new Set(tasks.map(t => t.parent).filter(Boolean));
  const groups = new Map();
  for (const t of tasks) {
    const hours = actualHours?.[t.id];
    if (t.status !== "done" || parents.has(t.id) || (t.last_touched && String(t.last_touched).slice(0,10) >= today)
        || !Number.isFinite(hours) || hours <= 0 || hours > 999) continue;
    const initial = +t.estimate_orig_h || +t.estimate_h;
    if (!groups.has(t.project.id)) groups.set(t.project.id, []);
    groups.get(t.project.id).push({hours, title:t.title, ratio:initial > 0 ? hours / initial : null});
  }
  return groups;
}

// Character pairs work for titles without word separators. Ignore dates and punctuation.
function comparableHistory(samples, title, minimum) {
  function pairs(value) {
    const chars = Array.from(String(value || "").normalize("NFKC").toLowerCase().replace(/[^\p{L}]+/gu, ""));
    return new Set(chars.slice(1).map((c,i) => chars[i]+c));
  }
  const target = pairs(title);
  const similar = target.size ? samples.filter(s => {
    const other = pairs(s.title);
    let common = 0;
    for (const p of other) if (target.has(p)) common++;
    return 2 * common / (target.size + other.size) >= .5;
  }) : [];
  return similar.length >= minimum ? {rows:similar, similar:true} : {rows:samples, similar:false};
}

function estimateSuggestion(projectId, tasks, actualHours, today, title = "") {
  const samples = estimateHistory(tasks, actualHours, today).get(projectId) || [];
  if (samples.length < 2) return null;
  const {rows, similar} = comparableHistory(samples, title, 2);
  const values = rows.map(s => s.hours).sort((a,b) => a-b);
  const mid = Math.floor(values.length / 2);
  const median = values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
  return {hours:Math.max(.25, Math.round(median * 4) / 4), count:values.length,
    low:values[0], high:values[values.length-1], similar};
}

function bindEstimateSuggestion(form, task) {
  const button = form.querySelector("[data-estimate-suggestion]");
  if (!button) return;
  const {estimate_h:estimate, project, title} = form.elements;
  const basis = document.createElement("small");
  basis.className = "sub";
  button.after(basis);
  let suggestion;
  function refresh() {
    suggestion = estimate.value === ""
      ? estimateSuggestion(task?.project.id || project?.value, TASKS, D.retro?.actual_h, iso(TODAY), title.value)
      : null;
    basis.hidden = button.hidden = !suggestion;
    if (!suggestion) return;
    button.textContent = tr("中央値の{hours}時間を入れる", suggestion);
    basis.textContent = (suggestion.similar ? tr("似た仕事") : tr("同じ大枠")) + " · " +
      tr("時間割の記録 {count}件（{low}〜{high}時間）", suggestion);
  }
  title.addEventListener("input", refresh);
  estimate.addEventListener("input", refresh);
  project?.addEventListener("change", refresh);
  button.addEventListener("click", () => {
    if (!suggestion || estimate.value !== "") return;
    estimate.value = String(suggestion.hours);
    estimate.dispatchEvent(new Event("input", {bubbles:true}));
    estimate.focus();
  });
  refresh();
}

/* A projection of timetable demand, not an automatic change to tasks or dates. */
const planningOutlook = (() => {
  const RUNS = 500, MIN_PAIRS = 10;

  function project(c, jobs, history, elapsed) {
    // Replay the same draws on redraw. Each job samples a past elapsed/original estimate ratio.
    let seed = 12345;
    const totals = new Float64Array(RUNS);
    const dates = new Map(c.rows.map(row => [row.due, row.tasks]));
    const unknown = [];
    let thin = false, blocked = false;
    return c.checkpoints.map(point => {
      const overdue = (dates.get(point.due) || []).some(item => item.overdue);
      unknown.push(...point.unknown);
      const free = Math.max(0, point.free_min - elapsed);
      const result = {due:point.due, missing:unknown.length, remaining:free-point.need_min, ids:point.unknown};
      for (const item of dates.get(point.due) || []) {
        const t = jobs[item.id];
        blocked ||= !!t?.depends_on?.some(id => !["done","dropped"].includes(jobs[id]?.status));
        if (!t) thin = true;
        if (thin || unknown.length || blocked) continue;
        const past = (history.get(t.project.id) || []).filter(x => x.ratio > 0);
        if (past.length < MIN_PAIRS) { thin = true; continue; }
        const {rows} = comparableHistory(past, t.title, MIN_PAIRS);
        for (let i=0; i<RUNS; i++) {
          seed = (Math.imul(1664525,seed) + 1013904223) >>> 0;
          totals[i] += item.est * 60 * rows[Math.floor(seed / 4294967296 * rows.length)].ratio;
        }
      }
      if (unknown.length || thin || blocked || overdue) return {...result, thin, blocked, overdue};
      const sorted = totals.slice().sort();
      const finish = q => c.budget.find(b => b.free_min - elapsed >= sorted[Math.ceil(q*RUNS)-1])?.date;
      return {...result, percent:Math.round(100 * sorted.filter(x => x <= free).length / RUNS),
        early:finish(.2), late:finish(.8)};
    });
  }

  function forecast(c) {
    if (!c.checkpoints?.length || c.as_of !== iso(TODAY) || calendarPending()) return "";
    const now = nowMin();
    const elapsed = c.today_free.reduce((n,[s,e]) => n + Math.max(0,Math.min(now,e)-s),0);
    const points = project(c, BY_ID, estimateHistory(TASKS,D.retro?.actual_h,c.as_of),elapsed);
    function line(p) {
      let message;
      if (p.missing) {
        message = tr("見積なし {count}件", {count:p.missing}) + " · " + (p.remaining >= 0
          ? tr("合計が{time}を超えると不足", {time:uiMinutes(p.remaining)})
          : tr("{0}h 不足", {0:Math.ceil(-p.remaining/6)/10}));
      } else if (p.overdue) message = tr("期限超過");
      else if (p.blocked) message = tr("前提課題の完了待ち");
      else if (p.thin) message = tr("見積と時間割の記録が10件未満");
      else {
        const date = d => d ? mdw(pd(d)) : tr("集計期間後");
        const range = p.early === p.late ? date(p.early) : date(p.early) + " – " + date(p.late);
        message = tr("期限内 {rate}%（試算）", {rate:p.percent}) + " · " + range;
      }
      return `<div class="cap-head"><b>${tr("{0}まで", {0:mdw(pd(p.due))})}</b><span>${esc(message)}</span>
        ${p.ids.map(id => `<button type="button" class="cap-task" data-open-task="${esc(id)}">${esc(id)}</button>`).join(" ")}</div>`;
    }
    const note = points.some(p => p.percent != null)
      ? `<p class="sub">${tr("期限順に空きを使う想定。時間割と当初見積の比率で500回試算。日付は中央60%の幅です。")}</p>` : "";
    return `<details class="d-sec" data-forecast><summary>${tr("時間割に基づく完了の見込み")} · ${tr("{0}まで", {0:mdw(pd(points[0].due))})}
      ${points[0].percent != null ? " · " + tr("期限内 {rate}%（試算）", {rate:points[0].percent}) : ""}</summary>
      ${note}<div class="cap-list">${points.map(line).join("")}</div></details>`;
  }

  function goalPanel() {
    const c = D.capacity;
    if (!c?.goals?.length || c.as_of !== iso(TODAY) || calendarPending()) return "";
    const g = c.goals.find(x => BY_ID[x.goal] && BY_ID[x.id] && (matches(BY_ID[x.goal]) || matches(BY_ID[x.id])));
    if (!g) return "";
    const root = BY_ID[g.goal], job = BY_ID[g.id], slot = g.slot;
    const valid = slot && (slot.date > iso(TODAY) || hm(slot.start) >= nowMin());
    const when = valid ? mdw(pd(slot.date)) + " " + slot.start + "–" + slot.end : "";
    return `<section class="panel reveal" data-goal-panel>
      <div class="panel-head"><h2>${I.target}${tr("今週まだ枠のない長期目標")}</h2></div>
      <button type="button" class="cap-task" data-open-task="${esc(root.id)}">${esc(root.title)}</button>
      ${g.by ? `<p class="sub">${tr("{0}まで", {0:mdw(pd(g.by))})} ${esc(g.milestone)}</p>` : ""}
      <p>${esc(job.next_action || job.title)}</p>
      <div class="cap-foot">${valid && EDIT && SERVED ?
        `<button type="button" class="btn sm primary" data-goal-book="${esc(g.goal)}">${I.cal}${tr("{time} に入れる", {time:when})}</button>` :
        `<span class="sub">${when || tr("今週は条件に合う空き枠がありません")}</span>`}</div>
      ${c.missing?.length ? `<small class="sub">${tr("見積なし {count}件", {count:c.missing.length})}</small>` : ""}
    </section>`;
  }

  document.addEventListener("click", async e => {
    const b = e.target.closest?.("[data-goal-book]");
    if (!b || !EDIT || b.disabled) return;
    const g = D.capacity.goals.find(x => x.goal === b.dataset.goalBook);
    if (!g?.slot) return;
    b.disabled = true;
    try {
      if (!await askOk([BY_ID[g.id].title, g.slot.date + " " + g.slot.start + "–" + g.slot.end].join("\n"), {ok:tr("時間割に反映"), danger:false})) return;
      const j = await api("/api/daily", {action:"week_schedule", goal:g.goal, id:g.id, ...g.slot});
      apply(j.data,false);
      toast(tr("時間割に反映しました"), "ok", {label:tr("元に戻す"), run:() => undoChange(j.result.undo)});
    } catch (err) {
      toast(tr(err.message),"err");
      try { apply((await api("/api/data")).data,false); } catch {}
    } finally { b.disabled = false; }
  });
  return {project, forecast, goalPanel};
})();
