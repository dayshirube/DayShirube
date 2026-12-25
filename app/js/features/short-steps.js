/* A time budget is not an estimate. Only promise a fit for explicit durations. */
"use strict";

const shortSteps = (() => {
  function resume(t) {
    const text = String(t?.resume_note || "").trim();
    if (!text || !isActive(t)) return "";
    return `<small class="step-resume">${tr("再開メモ")} · ${esc(text.slice(0,120))}${text.length > 120 ? "…" : ""}</small>`;
  }
  function picks(minutes, tasks = TASKS) {
    if (minutes < 5) return [];
    const pool = [];
    for (const t of tasks) {
      if (!isActive(t) || t.inbox || !["doing","todo"].includes(t.status) ||
          ["paused","dropped"].includes(t.project.status) || t.kids?.some(isActive) ||
          t.depends_on?.some(id => !["done","dropped"].includes(BY_ID[id]?.status))) continue;
      const action = String(t.next_action || "").trim();
      const whole = Math.ceil(t.estimate_h * 60);
      // Read a duration only from a leading or bracketed label, never from a time of day.
      const explicit = action.match(/(?:^|[（(【\[])\s*(\d{1,3})\s*(?:分(?!間後|後)|mins?\b|minutes?\b)/i);
      const step = Number(explicit?.[1]);
      const fits = whole > 0 && whole <= minutes;
      if (!fits && (!action || step > minutes)) continue;
      const n = fits ? whole : step || minutes;
      const kind = fits ? 0 : step ? 1 : 2;
      pool.push({ t, kind, n, action: action || t.title });
    }
    return pool.sort((a,b) => a.kind - b.kind || sortTasks(a.t,b.t) ||
      Number(b.t.status === "doing") - Number(a.t.status === "doing") ||
      Number(!!b.t.resume_note) - Number(!!a.t.resume_note)).slice(0,5);
  }
  function card({ t, kind, n, action }) {
    const label = [tr("完了まで"), tr("次の一手"), tr("途中まで")][kind];
    const stop = kind === 2 ? tr("{0}で区切る", {0:fmtHM(nowMin() + n)}) : uiMinutes(n);
    return `<button type="button" class="ct-item step-item" data-task="${esc(t.id)}">
      <small class="ct-min">${label}<br>${esc(stop)}</small>
      <span><small>${esc(t.id)} · ${esc(t.title)}</small>${esc(action)}${resume(t)}</span></button>`;
  }
  return { picks, card, resume };
})();
