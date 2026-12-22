/* The change history under the timeline of the Today screen.
 * The server writes some of its lines in Japanese, and the plan file keeps them: "画面で" marks a draft edited on the
 * screen (tools/plan_draft.py status). Translate them only where they are shown. Lines written by a person or an AI stay as they are.
 * Plain JS (no build). Loaded by index.html; top-level names are shared across files. */
"use strict";

const PLAN_CHANGES = [
  [/^ルールで自動下書きを作成$/, () => tr("ルールで自動下書きを作成")],                                  // tools/plan_draft.py
  [/^画面で自動の下書きをこのまま確定$/, () => tr("画面で自動の下書きをこのまま確定")],                      // tools/parts/31_plan_draft.py
  [/^画面で朝の確認（変更なし）$/, () => tr("画面で朝の確認（変更なし）")],
  [/^画面で「今週」で (.+) を追加（([\d:]+)–([\d:]+)）$/, (title, start, end) =>                          // tools/parts/36_week_schedule.py
    tr("「今週」で {0} を追加（{1}–{2}）", { 0: planTitle(title), 1: start, 2: end })],
  [/^画面で「今週」で (.+) を移動（(\S+) ([\d:]+) → (\S+) ([\d:]+)）$/, (title, ...times) =>
    tr("「今週」で {0} を移動（{1} → {2}）", { 0: planTitle(title), 1: times.slice(0, 2).join(" "), 2: times.slice(2).join(" ") })],
  [/^([\d:]+–[\d:]+)「(.*)」に (\S+) を付けた（作業の記録から）$/, (time, title, id) =>                    // tools/parts/06_status.py
    tr("{0}「{1}」に {2} を付けた（作業の記録から）", { 0: time, 1: planTitle(title), 2: id })],
  [/^画面で(.+)$/, (change) => tr("画面で {0}", { 0: change })],                                       // the rest was written by the screen, in its language
];

function planChange(line) {
  if (uiLanguage === "ja") return line;
  const [, time, text] = /^(\d{1,2}:\d{2} )?(.*)$/s.exec(line);
  for (const [pattern, show] of PLAN_CHANGES) {
    const found = pattern.exec(text);
    if (found) return (time || "") + show(...found.slice(1));
  }
  return line;
}
