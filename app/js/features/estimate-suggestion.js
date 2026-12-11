/* Estimate suggestions from the same project, using actual hours from Retrospective. */
"use strict";

function estimateSuggestion(projectId, tasks, actualHours, today) {
  const parents = new Set(tasks.map((task) => task.parent).filter(Boolean));
  const samples = tasks.filter((task) =>
    task.project.id === projectId && task.status === "done" && !parents.has(task.id)
    && (!task.last_touched || String(task.last_touched).slice(0, 10) < today)
  ).map((task) => actualHours?.[task.id]).filter((hours) =>
    Number.isFinite(hours) && hours > 0 && hours <= 999
  ).sort((a, b) => a - b);

  if (samples.length < 2) return null;
  const mid = Math.floor(samples.length / 2);
  const median = samples.length % 2 ? samples[mid] : (samples[mid - 1] + samples[mid]) / 2;
  return { hours: Math.max(.25, Math.round(median * 4) / 4), count: samples.length };
}

function bindEstimateSuggestion(form, task) {
  const button = form.querySelector("[data-estimate-suggestion]");
  if (!button) return;
  const estimate = form.elements.estimate_h;
  const project = form.elements.project;
  let suggestion;
  function refresh() {
    suggestion = estimate.value === ""
      ? estimateSuggestion(task?.project.id || project?.value, TASKS, D.retro?.actual_h, iso(TODAY))
      : null;
    button.hidden = !suggestion;
    if (suggestion) button.textContent = tr("実績の中央値 {hours}時間を入れる（{count}件）", suggestion);
  }
  estimate.addEventListener("input", refresh);
  project?.addEventListener("change", refresh);
  button.addEventListener("click", () => {
    if (!suggestion || estimate.value !== "") return;
    estimate.value = String(suggestion.hours);
    estimate.focus();
    refresh();
  });
  refresh();
}
