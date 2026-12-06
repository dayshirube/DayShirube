/* あとがきは一冊に一枚。読んでいたときの本人のメモを、書き添えるときにも読み返せる。 */
window.ReadingAfterword = (() => {
  "use strict";
  // 本体の内部ではなく部品（DSUI）の約束を使う（docs/packs.md の「部品（pack-ui）」）
  const {t: tr, locale: uiLocale} = DSUI;
  const {esc, icon, cover} = window.ReadingUI;
  const t = (key, values) => esc(tr(key, values));
  const has = book => Boolean(book.afterword?.text || book.afterword?.passage);

  function detail(book) {
    if (!window.ReadingUI.hasFinished(book) && !has(book)) return "";
    const saved = has(book);
    const fragment = book.afterword?.text || book.afterword?.passage;
    return `<section class="rl-aw-detail"><div><h4>${icon("book-open",16)}${t("この本のあとがき")}</h4>
      ${saved ? `<p>${esc(fragment)}</p>` : ""}</div>
      <button type="button" class="btn sm" data-ed-action="afterword">${t(saved ? "あとがきを開く" : "あとがきを書く")}${icon("chevron-right",14)}</button></section>`;
  }

  function heading(book, dateLabel) {
    const days = new Set(book.sessions.map(s => s.date)).size;
    const stats = [];
    if (days) stats.push(t(days === 1 ? "1日の読書" : "{days}日の読書", {days}));
    if (book.totalPages) stats.push(t("全{n}ページ", {n:book.totalPages.toLocaleString(uiLocale())}));
    const minutes = book.sessions.reduce((sum, s) => sum + (s.minutes || 0), 0);
    if (minutes) stats.push(t("{n}分", {n:minutes.toLocaleString(uiLocale())}));
    if ((book.quotes || []).length) stats.push(t("抜き書き {n}", {n:book.quotes.length}));
    const last = window.ReadingUI.lastFinish(book), times = (book.finishes || []).length;
    return `<div class="rl-aw-heading"><div class="rl-aw-cover-stage" aria-hidden="true">${cover(book, "large")}</div>
      <div class="rl-aw-book-title"><div class="rl-aw-finished">${icon("check", 14)}
        ${t(times > 1 ? "{n}回目の読了" : "読了", {n:times})}${last ? `<time datetime="${esc(last)}">${esc(dateLabel(last))}</time>` : ""}</div>
        <h3>${esc(book.title)}</h3>${book.author ? `<p>${esc(book.author)}</p>` : ""}
        ${stats.length ? `<div class="rl-aw-stats">${stats.map(item => `<span>${item}</span>`).join("")}</div>` : ""}</div></div>`;
  }

  function entry(session, dateLabel) {
    const text = esc(session.note);
    const hasMore = Array.from(session.note).length > 160;
    const note = hasMore
      ? `<details class="rl-aw-full"><summary><span>${esc(Array.from(session.note).slice(0, 160).join(""))}…</span><small>${t("メモの全文")}</small></summary><p>${text}</p></details>`
      : `<p>${text}</p>`;
    return `<blockquote>${note}<footer><time datetime="${esc(session.date)}">${esc(dateLabel(session.date))}</time>
      ${session.page != null ? `<span>${t("{page} ページまで", {page:session.page.toLocaleString(uiLocale())})}</span>` : ""}</footer></blockquote>`;
  }

  function memories(book, dateLabel) {
    const notes = [...book.sessions].reverse().filter(s => s.note).sort((a,b) => b.date.localeCompare(a.date));
    if (!notes.length) {
      if (!book.intention) return "";
      return `<aside class="rl-aw-memories"><h4>${icon("bookmark",16)}${t("読む前に残した理由")}</h4><p>${esc(book.intention)}</p></aside>`;
    }
    const earlier = notes.slice(1);
    return `<aside class="rl-aw-memories"><h4>${icon("quote",17)}${t("読んでいたときのメモ")}</h4>
      ${entry(notes[0], dateLabel)}${earlier.length ? `<details class="rl-aw-earlier"><summary>${t(earlier.length === 1 ? "以前のメモをもう1件読む" : "以前のメモをあと{n}件読む", {n:earlier.length})}</summary>
        ${earlier.map(s => entry(s,dateLabel)).join("")}</details>` : ""}</aside>`;
  }

  function fields(book) {
    const afterword = book.afterword || {};
    return `<div class="rl-aw-fields"><label class="rl-ed-field"><span>${t("自分のあとがき")}</span>
      <span class="rl-ed-prompt">${t("本を閉じた今、何が心に残っていますか？")}</span>
      <textarea name="text" rows="4" maxlength="3000" placeholder="${t("あとで読み返したい、自分の言葉で")}"${has(book) ? " data-ed-focus" : ""}>${esc(afterword.text)}</textarea></label>
      <label class="rl-ed-field rl-aw-passage-field"><span>${icon("bookmark", 15)}${t("もう一度開きたいページ・場面")} <small>${t("任意")}</small></span>
        <textarea name="passage" rows="2" maxlength="1000" placeholder="${t("ページ番号、好きな場面、心に残った一節など")}">${esc(afterword.passage)}</textarea></label></div>`;
  }

  function read(book, dateLabel) {
    const note = book.afterword;
    return `<article class="rl-aw-prose"><h4>${t("自分のあとがき")}</h4>
      ${note.text ? `<p>${esc(note.text)}</p>` : ""}
      ${note.passage ? `<section class="rl-aw-passage"><h5>${icon("bookmark", 15)}${t("もう一度開きたいページ・場面")}</h5><p>${esc(note.passage)}</p></section>` : ""}
      ${note.updatedOn ? `<small>${t("{date} 記", {date:dateLabel(note.updatedOn)})}</small>` : ""}</article>`;
  }

  function render(book, edit, dateLabel) {
    const writing = edit || !has(book);
    const prior = memories(book, dateLabel);
    return `${heading(book, dateLabel)}
      <div class="rl-aw-page${prior ? " rl-aw-with-memory" : ""}">${prior}
        ${writing ? fields(book) : read(book,dateLabel)}</div>`;
  }
  return {has, detail, render};
})();
