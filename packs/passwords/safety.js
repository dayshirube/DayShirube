/* Combine local checks with any explicitly requested range lookups. */
"use strict";
const PasswordSafety = (() => {
  // Group current values before filtering. Only transient group numbers reach the UI.
  function reuseGroups(items) {
    const buckets = new Map(), groups = new Map();
    for (const item of items) {
      if (!item.value) continue;
      if (!buckets.has(item.value)) buckets.set(item.value, []);
      buckets.get(item.value).push(item.id);
    }
    let number = 0;
    for (const ids of buckets.values()) {
      if (ids.length < 2) continue;
      number++;
      for (const key of ids) groups.set(key, number);
    }
    return groups;
  }
  // Only whole-value repetitions or runs. Never infer strength from character classes.
  function simple(chars) {
    const n = chars.length;
    if (n < 2) return false;
    for (let width = 1; width <= 4 && width * 2 <= n; width++) {
      if (n % width === 0 && chars.every((c, i) => c === chars[i % width])) return true;
    }
    if (n < 4) return false;
    const value = chars.join("").toLowerCase();
    // A digit run can wrap around the number row in either direction.
    if (/^[0-9]+$/.test(value)) {
      return [1, 9].some(step => chars.every((c, i) => !i || (+chars[i - 1] + step) % 10 === +c));
    }
    return ["abcdefghijklmnopqrstuvwxyz", "qwertyuiop", "asdfghjkl", "zxcvbnm"]
      .some(run => run.includes(value) || [...run].reverse().join("").includes(value));
  }

  function inspect(items, check) {
    const groups = reuseGroups(items);
    const counts = {review: 0, reuse: 0, short: 0, simple: 0};
    const rows = [];
    for (const {id, title, user, url, value} of items) {
      const chars = [...value], reasons = [];
      if (check?.found?.has(id)) reasons.push("breach");
      if (groups.has(id)) reasons.push("reuse");
      if (chars.length < 15) reasons.push("short");
      if (simple(chars)) reasons.push("simple");
      const issues = reasons.length;
      if (issues) counts.review++;
      for (const reason of reasons) if (reason !== "breach") counts[reason]++;
      if (check?.missed?.has(id)) reasons.push("missed");
      if (!reasons.length) continue;
      rows.push({id, title, user, url, reasons, issues, group: groups.get(id)});
    }
    return {counts, rows};
  }

  function ordered(rows, filter) {
    return rows.filter(x => filter === "review" ? x.issues > 0 : x.reasons.includes(filter))
      .sort((a,b) => (filter === "reuse" ? a.group - b.group :
        Number(b.reasons.includes("breach")) - Number(a.reasons.includes("breach")) || b.issues - a.issues)
        || a.title.localeCompare(b.title, undefined, {numeric:true}));
  }
  function targets(items, filter, check) {
    if (filter === "missed" || check?.controller) return [];
    return ordered(inspect(items, check).rows, filter).map(x => x.id);
  }

  function labelsForCheck() {
    const {t: tr} = DSUI;
    return {
      breach: tr("漏えいデータに一致"), missed: tr("未照合"),
      review: tr("見直し対象"), reuse: tr("使い回し"), short: tr("15文字未満"), simple: tr("単純な並び"),
    };
  }
  function tagsFor(x, labels = labelsForCheck()) {
    const {t: tr, esc} = DSUI;
    return x.reasons.map(k => `<span class="badge ps-${k === "breach" ? "breach-hit" : k}">${esc(k === "reuse" ? tr("使い回し #{0}", {0:x.group}) : labels[k])}</span>`).join("");
  }

  function view(items, filter, check) {
    const {t: tr, esc} = DSUI;
    const {counts, rows} = inspect(items, check);
    const labels = labelsForCheck();
    const notes = {
      breach: check?.missed?.size ? tr("同じパスワードが漏えいデータにあります。登録先のサイトから漏れたとは限りません。") : "",
      missed: "",
      review: check?.found?.size ? tr("漏えいデータに一致した登録を先に表示します。") : tr("複数の理由がある登録から表示します。"),
      reuse: tr("同じ番号の登録は、同じパスワードを使っています。"),
      short: tr("15文字は目安です。サイトごとに条件は異なります。"),
      simple: tr("短い文字列の繰り返しや、連続する英字・数字・キーボードの並びです。"),
    };
    const visible = ordered(rows, filter);
    const card = key => `<button type="button" data-pw-filter="${key}" aria-pressed="${key === filter}">
      <span>${esc(labels[key])}</span><b>${counts[key]}</b>
      <span class="ps-track" aria-hidden="true"><span style="width:${items.length ? counts[key] / items.length * 100 : 0}%"></span></span>
    </button>`;
    const start = !check?.controller && (PasswordRotation.pending || (visible.length && filter !== "missed"));
    const row = x => {
      const site = tr("ログインページを開く");
      let host = "";
      try { const u = new URL(x.url); if (/^https?:$/.test(u.protocol)) host = u.host; } catch { /* optional URL */ }
      return `<li>
        <div class="ps-name"><b>${esc(x.title)}</b><span>${esc([x.user, host].filter(Boolean).join(" · "))}</span></div>
        <div class="ps-tags">${tagsFor(x, labels)}</div>
        <div class="ps-actions">${host ? `<a class="icon-btn" href="${esc(x.url)}" target="_blank" rel="noopener noreferrer" title="${esc(site)}" aria-label="${esc(x.title + " · " + site)}">${I.link}</a>` : ""}
          <button type="button" class="btn sm" data-pw-edit="${esc(x.id)}" aria-label="${esc(tr("{0} を編集", {0:x.title}))}">${I.edit}${esc(tr("編集"))}</button></div>
      </li>`;
    };
    const empty = !items.length ? tr("まだ何も入っていません") :
      filter !== "review" ? tr("該当する登録はありません") : tr("今回の3項目に該当する登録はありません");
    return `<section class="pw-safety">
      <div class="ds-bar">
        <button class="btn" type="button" data-pw-back>${I.left}${esc(tr("一覧に戻る"))}</button>
        <span class="ds-spacer"></span>
        <button class="btn" type="button" data-pw-close>${I.shield}${esc(tr("鍵をかける"))}</button>
      </div>
      <header class="ps-head"><span class="ps-icon">${I.shield}</span>
        <div><h2>${esc(tr("安全性チェック"))}</h2><p>${esc(tr("保管庫の{0}件をこの端末で確認しました。", {0:items.length}))}</p></div>
      </header>
      <div class="ps-filters">${Object.keys(counts).map(card).join("")}</div>
      ${PasswordBreach.panel(items.length, check, filter)}
      <div class="ps-results ds-card">
        <div class="ps-caption"><strong>${esc(labels[filter])} · ${visible.length}</strong>${notes[filter] ? `<p>${esc(notes[filter])}</p>` : ""}
          ${start ? PasswordRotation.launchButton(visible.length) : ""}
        </div>
        ${visible.length ? `<ul>${visible.map(row).join("")}</ul>` : `<div class="ps-empty">${items.length ? I.check : I.list}${esc(empty)}</div>`}
      </div>
      ${visible.length ? `<p class="ps-tip">${esc(tr("先にサイトでパスワードを変更し、次に［編集］で保管庫の登録を更新してください。"))}</p>` : ""}
    </section>`;
  }
  return {reuseGroups, inspect, targets, tagsFor, view};
})();
