// Today: "add from screenshot" button. Opens a chat draft; the AI reads the pasted calendar screenshot
// and adds the events with `tasks.py event import` (tools/schedule_import.py, skills/morning step 2).
function scheduleShotBtn(day) {
  if (!EDIT) return "";
  return `<button class="btn sm tl-shot" data-schedule-shot="${iso(day)}" title="${tr("Outlook・Teams などの予定の画面を貼ると、AI が読んで予定に足します")}">${I.image}${tr("スクショから予定")}</button>`;
}

function scheduleShotDraft(date) {
  return tr("{0} の予定のスクショを貼ります。読み取って単発の予定として取り込み、今日の計画とぶつかれば組み直してください。", { 0: date }) + "\n";
}

document.addEventListener("click", (event) => {
  const b = event.target.closest?.("[data-schedule-shot]");
  if (!b) return;
  chatOpenDraft(scheduleShotDraft(b.dataset.scheduleShot));
});
