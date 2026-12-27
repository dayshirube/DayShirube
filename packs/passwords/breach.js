/* Optional Pwned Passwords lookup. Only a range prefix crosses the network.
 * https://haveibeenpwned.com/API/v3#PwnedPasswords */
"use strict";
const PasswordBreach = (() => {
  const {t: tr, esc} = DSUI;

  async function range(prefix, signal) {
    const controller = new AbortController();
    const stop = () => controller.abort();
    signal.addEventListener("abort", stop, {once:true});
    const timer = setTimeout(stop, 12000);
    try {
      const res = await fetch("https://api.pwnedpasswords.com/range/" + prefix, {
        headers: {"Add-Padding": "true"}, credentials: "omit", cache: "no-store",
        redirect: "error", referrerPolicy: "no-referrer", signal: controller.signal,
      });
      if (res.status !== 200) throw new Error("Range unavailable");
      const lines = (await res.text()).trimEnd().split(/\r?\n/);
      // Padded ranges have at least 800 records. A truncated reply is inconclusive.
      if (lines.length < 800) throw new Error("Incomplete range");
      const hits = new Set();
      for (const line of lines) {
        const match = /^([0-9a-f]{35}):([0-9]+)$/i.exec(line);
        if (!match) throw new Error("Invalid range");
        if (Number(match[2]) > 0) hits.add(match[1].toUpperCase());
      }
      if (!hits.size) throw new Error("Empty range");
      return hits;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
    }
  }

  async function index(items, signal) {
    const ranges = new Map();
    for (const {id, value} of items) {
      if (signal.aborted) break;
      // SHA-1 is required for interoperability with the range API only.
      const bytes = new TextEncoder().encode(value);
      const digest = await crypto.subtle.digest("SHA-1", bytes).finally(() => bytes.fill(0));
      const hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("").toUpperCase();
      const prefix = hash.slice(0, 5);
      if (!ranges.has(prefix)) ranges.set(prefix, []);
      ranges.get(prefix).push({id, suffix: hash.slice(5)});
    }
    return ranges;
  }

  async function scan(signal, progress) {
    const missed = new Set(PasswordVault.logins.map(x => x.id)), found = new Set();
    let ranges;
    try { ranges = await index(PasswordVault.logins, signal); }
    catch { return {missed, found}; }
    let completed = 0;
    const queue = ranges.entries();
    async function worker() {
      while (!signal.aborted) {
        const next = queue.next();
        if (next.done) return;
        const [prefix, entries] = next.value;
        try {
          const hits = await range(prefix, signal);
          if (signal.aborted) return;
          for (const {id, suffix} of entries) {
            missed.delete(id);
            if (hits.has(suffix)) found.add(id);
          }
        } catch { /* An unavailable range is never a negative match. */ }
        completed += entries.length;
        if (!signal.aborted) progress(completed);
      }
    }
    await Promise.all([worker(), worker(), worker()]);
    return {missed, found};
  }

  function panel(total, check, filter) {
    if (!total) return "";
    const busy = !!check?.controller;
    const metric = (key, text, count) => `<button type="button" class="btn sm" data-pw-filter="${key}" aria-pressed="${filter === key}">${esc(text)} · ${count}</button>`;
    const status = !check ? tr("ボタンを押して確認したときだけ、外部の漏えいデータと照合します。")
      : busy ? tr("照合中 · {0} / {1}", {0:check.completed, 1:total})
      : check.missed.size ? tr("未照合の登録があります。通信環境を確認して再試行してください。")
      : check.found.size ? tr("同じパスワードが漏えいデータにあります。登録先のサイトから漏れたとは限りません。")
      : tr("一致はありませんでした。安全を保証するものではありません。");
    return `<div class="ps-breach ds-card" data-check="${!check ? "idle" : busy ? "running" : check.missed.size ? "incomplete" : "done"}">
      <div><strong>${esc(tr("漏えいチェック"))}</strong> <a href="https://haveibeenpwned.com/Passwords" target="_blank" rel="noreferrer noopener">Pwned Passwords</a>
        <p role="status">${esc(status)}</p></div>
      <div class="ps-actions">
        ${check?.found?.size ? metric("breach", tr("漏えいデータに一致"), check.found.size) : ""}
        ${check?.missed?.size ? metric("missed", tr("未照合"), check.missed.size) : ""}
        <button type="button" class="btn sm" data-pw-scan>${esc(tr(busy ? "照合を中止" : check ? "再照合" : "漏えいを照合"))}</button>
      </div></div>`;
  }
  return {scan, panel};
})();
