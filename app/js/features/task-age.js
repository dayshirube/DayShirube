/* How long a task has been in progress, and whether that is longer than this person's tasks usually take.
 * Days are working days like the other badges, counted from the log line that moved the task to "進行中"
 * (or from its first log line when there is none). "Usual" is what 85% of the finished tasks stayed within. */
"use strict";

const AGE_USUAL = 5, AGE_LEAST = 3, AGE_SAMPLES = 10, AGE_RECENT = 60, AGE_SHARE = 0.85;

// { from, exact }: the start of the current stretch. A wait in between does not start it over; going back to "未着手" does.
function workStart(t) {
  const log = (t.log || []).filter((l) => l && l.date);
  let from = null;
  for (const l of log) {
    // Written by the app in Japanese whatever the screen language: "[ボード] 未着手 → 進行中", "[作業] 作業開始（未着手 → 進行中）"
    const to = String(l.note || "").match(/^\[(?:ボード|作業|画面)\] (?:作業開始（)?(?:未着手|進行中|待ち|完了|中止) → (未着手|進行中|待ち|完了|中止)/)?.[1];
    if (to === "進行中") from ||= l.date;
    else if (to === "未着手" || (to && t.status !== "done" && to !== "待ち")) from = null;
  }
  const at = pd(from || log[0]?.date);
  return at ? { from: at, exact: !!from } : null;
}
let ageUsual = { tasks: null, days: AGE_USUAL };
function usualDays() {
  if (ageUsual.tasks === TASKS) return ageUsual.days;
  const took = TASKS.filter((t) => t.status === "done" && !t.unplanned && !t.kids.length && t.kind !== "long-term" && t.touchedD)
    .sort((a, b) => b.touchedD - a.touchedD).slice(0, AGE_RECENT)
    .map((t) => { const s = workStart(t); return s && bizDays(s.from, t.touchedD) + 1; }).filter((n) => n > 0).sort((a, b) => a - b);
  const days = took.length < AGE_SAMPLES ? AGE_USUAL : Math.max(AGE_LEAST, took[Math.ceil(took.length * AGE_SHARE) - 1]);
  ageUsual = { tasks: TASKS, days };
  return days;
}
function taskAge(t) {
  const s = t.status === "doing" ? workStart(t) : null;
  if (!s) return null;
  const days = Math.max(1, bizDays(s.from, TODAY) + 1);
  return { ...s, days, long: t.kind !== "long-term" && days > usualDays() };
}
const agedTasks = (ts) => ts.filter((t) => taskAge(t)?.long).sort((a, b) => taskAge(b).days - taskAge(a).days);

function ageBadge(t) {
  const a = taskAge(t);
  if (!a) return "";
  const since = a.exact ? tr("{0} から進行中", { 0: md_(a.from) }) : tr("{0} の最初の記録から数えています", { 0: md_(a.from) });
  const text = tr("{0}日目", { 0: a.days });
  if (!a.long) return `<span class="badge" title="${esc(since)}">${text}</span>`;
  const why = `${since}\n${tr("いつもは{0}営業日以内に終わります", { 0: usualDays() })}`;
  return SERVED ? `<button type="button" class="badge soon b-age" data-age-ask="${esc(t.id)}" title="${esc(`${why}\n${tr("進め方を AI に相談")}`)}">${text}${I.spark}</button>`
    : `<span class="badge soon" title="${esc(why)}">${text}</span>`;
}
// One line at the top of the column, to go through all of them at once
function ageLine(ts) {
  const old = agedTasks(ts);
  if (old.length < 2 || !SERVED) return "";
  return `<button type="button" class="b-age-line" data-age-ask="${esc(old.map((t) => t.id).join(" "))}" title="${esc(tr("進め方を AI に相談"))}">
    <span>${tr("いつも（{0}日以内）より長い", { 0: usualDays() })}</span><b>${tr("{count}件", { count: old.length })}</b>${I.spark}</button>`;
}
function ageAsk(ids) {
  const list = ids.map((id) => BY_ID[id]).filter(Boolean);
  if (!list.length) return;
  const rows = list.map((t) => { const a = taskAge(t);
    return `- ${t.id}「${t.title}」${a ? ` ${tr("{0}日目", { 0: a.days })}` : ""}${t.next_action ? ` / ${tr("次の一手")}: ${t.next_action}` : ""}`; });
  const text = [tr("進行中のまま、いつも（{0}営業日以内）より長くかかっているタスクです。", { 0: usualDays() }), "", ...rows, "",
    tr("記録を読んで、長引いている理由を1行で書き、「続ける・分ける・待ちにする・バックログに戻す・やめる」のどれがよいかを1つずつ提案してください。私が選ぶまで、タスクは変えないでください。")].join("\n");
  const one = list.length === 1 ? list[0] : null;
  chatOpenNew({ proj: one?.project.id || "" }, text, (one ? tr("進め方の相談: {0}", { 0: `${one.id} ${one.title}` }) : tr("長引いているタスクの相談")).slice(0, 60));
}
// Runs before the card's own click, which would open the task.
document.addEventListener("click", (e) => {
  const b = e.target instanceof Element && e.target.closest("[data-age-ask]");
  if (!b) return;
  e.preventDefault(); e.stopPropagation(); ageAsk(b.dataset.ageAsk.split(" "));
}, true);
