/* Reactions: would the reader tell someone about this story, and if not, why. skills/trend/voice.cjs reads them when the next issue is planned.
 * store.voice = { "YYYY-MM-DD/id": { r: "tell" | "so" | "no", why: "A".."E" | "", note, at } } */
"use strict";
const TWVoice = (() => {
  const esc = DSUI.esc;
  const PICK = { tell: "話したい", so: "ふつう", no: "いまひとつ" };
  const WHY = { A: "興味がわかない", B: "何が言いたいか分からない", C: "途中で飽きた", D: "本当かなと思った", E: "もう知っていた" };
  const picks = (key, v, where) => `<div class="tw-picks" role="group" aria-label="この記事を人に話したいか">${Object.entries(PICK).map(([r, name]) =>
    `<button type="button" class="tw-pick" data-voice="${r}" data-key="${esc(key)}" data-where="${where}" aria-pressed="${v?.r === r}">${name}</button>`).join("")}</div>`;
  /** Under the story: one press is enough. The reason and the line are optional. */
  function html(key, v) {
    const why = v?.r === "no" ? `<div class="tw-whys" role="group" aria-label="いちばんの理由">${Object.entries(WHY).map(([k, name]) =>
      `<button type="button" class="tw-why-pick" data-why="${k}" data-key="${esc(key)}" aria-pressed="${v.why === k}">${name}</button>`).join("")}</div>` : "";
    const line = v && v.r !== "so" ? `<input class="ds-input" type="text" maxlength="120" data-voice-note="${esc(key)}" value="${esc(v.note || "")}" placeholder="${v.r === "tell" ? "話すなら、何と言う？（任意）" : "ひとこと（任意）"}" aria-label="${v.r === "tell" ? "話すなら何と言うか" : "ひとこと"}">` : "";
    return `<div class="tw-voice"><b>人に話したい？</b>${picks(key, v, "story")}${why}${line}</div>`;
  }
  /** Stories that were opened but not answered, newest first. */
  const card = (rows) => rows.length ? `<div class="ds-card" data-voice-card><div class="ds-h">前に開いた記事の感想<small>残り${rows.length}件</small></div><ul class="tw-voices">${rows.slice(0, 3).map((s) =>
    `<li><a href="#" data-open="${esc(s.key)}">${esc(s.title)}</a>${picks(s.key, null, "card")}</li>`).join("")}</ul></div>` : "";
  /** Pressing the same answer again takes it back. "liked" keeps the star on the map. */
  function set(store, key, r) {
    const old = store.voice[key];
    if (old?.r === r) delete store.voice[key];
    else store.voice[key] = { r, why: "", note: old?.note || "", at: DSUI.today() };
    if (store.voice[key]?.r === "tell") store.liked[key] = DSUI.today(); else delete store.liked[key];
  }
  const why = (store, key, k) => { const v = store.voice[key]; if (v) v.why = v.why === k ? "" : k; };
  const note = (store, key, text) => { const v = store.voice[key]; if (v) v.note = text.trim(); };
  return { PICK, html, card, set, why, note };
})();
