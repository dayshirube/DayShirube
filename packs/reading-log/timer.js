/* 「10分だけ読む」タイマー。読み始める敷居を下げ、終わったら読んだ時間ごと記録へつなぐ。
   画面を移っても続くよう、開始時刻をこのブラウザに覚えておく。 */
window.ReadingTimer = (() => {
  "use strict";
  // 本体の内部ではなく部品（DSUI）の約束を使う（docs/packs.md の「部品（pack-ui）」）
  const {t: tr, esc} = DSUI;
  const KEY = "reading-log.timer";
  const t = (key, values) => esc(tr(key, values));
  let clock = 0;

  function current() {
    try {
      const value = JSON.parse(localStorage.getItem(KEY) || "null");
      return value && typeof value.start === "number" && Number.isInteger(value.minutes) && typeof value.bookId === "string" ? value : null;
    } catch { return null; }
  }
  function keep(value) {
    try { value ? localStorage.setItem(KEY, JSON.stringify(value)) : localStorage.removeItem(KEY); } catch {}
  }
  const start = (book, minutes = 10) => keep({bookId:book.id, title:book.title, start:Date.now(), minutes});
  const stop = () => keep(null);
  const spent = timer => Math.max(1, Math.round((Date.now() - timer.start) / 60000));
  const left = timer => Math.max(0, timer.start + timer.minutes * 60000 - Date.now());
  const clockText = ms => {
    const seconds = Math.ceil(ms / 1000);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  };

  function card() {
    const timer = current();
    if (!timer) return "";
    const remaining = left(timer), done = remaining === 0;
    const ratio = 1 - remaining / (timer.minutes * 60000);
    return `<aside class="rl-timer${done ? " is-done" : ""}" aria-labelledby="rl-timer-title" style="--rl-timer:${(ratio * 100).toFixed(1)}%">
      <div class="rl-timer-dial" aria-hidden="true"><span></span></div>
      <div class="rl-timer-copy"><small id="rl-timer-title">${done ? t("{n}分、読めました", {n:timer.minutes}) : t("{n}分だけ読む", {n:timer.minutes})}</small>
        <b>${esc(timer.title)}</b>
        ${done ? `<p>${t("ここで閉じても、続けてもかまいません。")}</p>` : `<strong data-rl-timer-left role="timer">${clockText(remaining)}</strong>`}</div>
      <div class="rl-timer-actions">${done
        ? `<button type="button" class="btn sm primary" data-rl-timer="record">${t("記録する")}</button>
           <button type="button" class="btn sm" data-rl-timer="more">${t("あと10分")}</button>`
        : `<button type="button" class="btn sm" data-rl-timer="record">${t("ここまでで記録")}</button>
           <button type="button" class="rl-subtle" data-rl-timer="cancel">${t("やめる")}</button>`}</div></aside>`;
  }

  // 1秒ごとに残り時間だけを書き換え、0 になったら札を描き直す。
  function mount(root, onRecord) {
    clearInterval(clock);
    const host = root.querySelector("[data-rl-timer-host]");
    if (!host) return;
    const paint = () => { host.innerHTML = card(); };
    paint();
    host.onclick = event => {
      const action = event.target.closest("[data-rl-timer]")?.dataset.rlTimer;
      const timer = current();
      if (!action || !timer) return;
      if (action === "cancel") { stop(); paint(); }
      // 読み終えた分を足したまま、10分延ばす（記録する時間は合計になる）。
      else if (action === "more") { keep({...timer, start:Date.now() - timer.minutes * 60000, minutes:timer.minutes + 10}); mount(root, onRecord); }
      else if (action === "record") { stop(); paint(); onRecord(timer.bookId, left(timer) ? spent(timer) : timer.minutes); }
    };
    if (!current()) return;
    clock = setInterval(() => {
      const timer = current();
      if (!host.isConnected || !timer) { clearInterval(clock); if (host.isConnected) paint(); return; }
      const output = host.querySelector("[data-rl-timer-left]");
      if (!left(timer) || !output) { paint(); if (!left(timer)) clearInterval(clock); return; }
      output.textContent = clockText(left(timer));
      host.querySelector(".rl-timer")?.style.setProperty("--rl-timer", `${((1 - left(timer) / (timer.minutes * 60000)) * 100).toFixed(1)}%`);
    }, 1000);
  }
  return {current, start, stop, mount};
})();
