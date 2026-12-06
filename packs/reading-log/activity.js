/* 読書日を8週ずつ振り返る。同じ日に複数の本やメモがあっても、読んだ日は一日。 */
window.ReadingActivity = (() => {
  "use strict";
  // 本体の内部ではなく部品（DSUI）の約束を使う（docs/packs.md の「部品（pack-ui）」）
  const {t: tr, esc, locale: uiLocale} = DSUI, {iso, parse: pd, addDays} = DSUI.date;
  const weeksPerPage = 8;
  const daysPerPage = weeksPerPage * 7;
  let page = 0, selectedWeek = "";
  const dateAt = (day, offset) => iso(addDays(pd(day), offset));
  const escape = value => ReadingUI.esc(value);
  const number = value => value.toLocaleString(uiLocale());
  const dayCount = count => tr(count === 1 ? "1 日" : "{count} 日", {count: number(count)});
  function dateText(day, style) {
    const options = {month: "numeric", day: "numeric"};
    if (style === "full") options.year = "numeric";
    if (style === "weekday") options.weekday = "short";
    return pd(day).toLocaleDateString(uiLocale(), options);
  }
  function range(start, end, style) {
    if (start === end) return dateText(start, style);
    return tr("{from}〜{to}", {from: dateText(start, style), to: dateText(end, style)});
  }

  function history(state) {
    const days = new Map();
    const today = ReadingUI.today();
    let earliest = today;
    for (const book of state.books) {
      for (const session of book.sessions) {
        if (session.date > today) continue;
        if (!days.has(session.date)) days.set(session.date, []);
        days.get(session.date).push({book, session});
        if (session.date < earliest) earliest = session.date;
      }
    }
    const monday = dateAt(today, -(pd(today).getDay() + 6) % 7);
    const sunday = dateAt(monday, 6);
    const maxPage = Math.floor((Date.parse(sunday) - Date.parse(earliest)) / (86400000 * daysPerPage));
    return {days, today, monday, maxPage, state};
  }

  function period(history) {
    page = Math.min(page, history.maxPage);
    const first = dateAt(history.monday, -7 * (weeksPerPage - 1) - page * daysPerPage);
    const books = new Set();
    let notes = 0, minutes = 0;
    const weeks = Array.from({length: weeksPerPage}, (_, n) => {
      const start = dateAt(first, n * 7), read = [];
      for (let i = 0; i < 7; i++) {
        const day = dateAt(start, i), entries = history.days.get(day);
        if (!entries) continue;
        read.push(day);
        for (const {book, session} of entries) {
          books.add(book.id);
          if (session.note) notes++;
          minutes += session.minutes || 0;
        }
      }
      const sunday = dateAt(start, 6);
      return {start, end: sunday > history.today ? history.today : sunday, read};
    });
    const selected = weeks.find(week => week.start === selectedWeek) ||
      weeks.findLast(week => week.read.length) || weeks.at(-1);
    selectedWeek = selected.start;
    return {weeks, selected, books: books.size, notes, minutes, days: weeks.reduce((sum, week) => sum + week.read.length, 0)};
  }

  function metrics(data) {
    return `<dl class="rl-ac-metrics">${[["読書した日数", dayCount(data.days), "calendar"],
      ["開いた本", tr(data.books === 1 ? "1 冊" : "{count} 冊", {count: number(data.books)}), "book-open"],
      ["残したメモ", tr(data.notes === 1 ? "1 件のメモ" : "{count} 件のメモ", {count: number(data.notes)}), "notebook"],
      ...(data.minutes ? [["タイマーで読んだ時間", tr("{count} 分", {count: number(data.minutes)}), "timer"]] : [])]
      .map(([label, value, icon]) => `<div><dt>${ReadingUI.icon(icon, 15)} ${tr(label)}</dt><dd>${value}</dd></div>`).join("")}</dl>`;
  }
  function chart(data, hist) {
    const first = data.weeks[0].start, last = data.weeks.at(-1).end;
    return `<section class="rl-panel rl-ac-chart" aria-labelledby="rl-ac-chart-title">
      <header class="rl-ac-header"><div><h2 id="rl-ac-chart-title">${tr("読書日数の推移")}</h2>
        <p class="rl-ac-range">${escape(range(first, last, "full"))}</p></div>
        <div class="rl-ac-nav" role="group" aria-label="${tr("グラフの表示期間")}">
          <button type="button" class="btn sm" data-rl-ac-period="previous"${page >= hist.maxPage ? " disabled" : ""}><span aria-hidden="true">‹</span> ${tr("前の8週")}</button>
          <button type="button" class="btn sm" data-rl-ac-period="next"${!page ? " disabled" : ""}>${tr("次の8週")} <span aria-hidden="true">›</span></button>
          ${page ? `<button type="button" class="rl-subtle" data-rl-ac-period="latest">${tr("直近8週に戻る")}</button>` : ""}
        </div></header>
      ${metrics(data)}
      <div class="rl-ac-plot" role="group" aria-label="${tr("各週の読書日数。週を選ぶとその週の記録が開きます。")}">
        <div class="rl-ac-axis" aria-hidden="true"><span>7</span><span>4</span><span>0</span></div>
        <div class="rl-ac-bars">${data.weeks.map(week => {
          const count = week.read.length, label = dateText(week.start);
          const a11y = tr("{range}の読書日数　{days}", {range: range(week.start, week.end, "full"), days: dayCount(count)});
          return `<button type="button" class="rl-ac-week" data-rl-ac-week="${week.start}" aria-label="${escape(a11y)}" aria-controls="rl-ac-week-details" aria-pressed="${week.start === data.selected.start}">
            <span class="rl-ac-well" aria-hidden="true"><span class="rl-ac-fill" style="--rl-ac-level:${count / 7 * 100}%"><b>${count}</b></span></span>
            <span class="rl-ac-week-label" aria-hidden="true">${label}</span></button>`;
        }).join("")}</div>
      </div>
      <p class="rl-ac-caption">${tr(page === 0 ? "月曜始まり。今週は今日までの記録です。" : "月曜始まりの8週間です。")}</p>
    </section>`;
  }

  function weekDetails(week, hist) {
    const content = week.read.length ? week.read.slice().reverse().map(day => {
      const entries = hist.days.get(day);
      return `<section class="rl-ac-day"><h4><time datetime="${day}">${dateText(day, "weekday")}</time></h4>
        <ul>${entries.map(({book, session}) => {
          const facts = [session.page != null ? tr("p. {page}", {page: number(session.page)}) : "",
            session.minutes ? tr("{count} 分", {count: number(session.minutes)}) : "", session.note ? tr("メモあり") : ""].filter(Boolean);
          return `<li><button type="button" class="rl-ac-entry" data-rl-ac-book="${escape(book.id)}">
            ${ReadingUI.cover(book, "small")}<span class="rl-ac-entry-text"><span class="rl-ac-entry-head"><strong>${escape(book.title)}</strong></span>
            <small>${escape(facts.join(" · ") || tr("読書日のみの記録"))}</small></span>
            ${ReadingUI.icon("chevron-right", 16)}</button></li>`;
        }).join("")}</ul></section>`;
    }).join("") : DSUI.empty({icon: false, body: tr("この週の読書記録はまだありません。読んだ日を記録すると、ここで本やメモを見返せます。")});
    return `<section class="rl-panel rl-ac-details" id="rl-ac-week-details" aria-labelledby="rl-ac-detail-title">
      <header class="rl-ac-header"><div><h3 id="rl-ac-detail-title">${tr("選んだ週の記録")}</h3><p class="rl-ac-range">${escape(range(week.start, week.end, "full"))}</p></div>
        <span class="rl-ac-day-count">${escape(dayCount(week.read.length))}</span></header>${content}</section>`;
  }
  // 今年読み終えた本を表紙で並べる（再読も一冊として数える）。
  function yearShelf(state) {
    const year = ReadingUI.today().slice(0, 4);
    const books = state.books.map(book => ({book, last: (book.finishes || []).filter(f => f && f.startsWith(year)).at(-1)}))
      .filter(row => row.last).sort((a, b) => b.last.localeCompare(a.last));
    return `<section class="rl-panel rl-ac-year" aria-labelledby="rl-ac-year-title"><header class="rl-ac-header"><div>
      <h3 id="rl-ac-year-title">${escape(tr("{year}年に読み終えた本", {year}))}</h3></div><span class="rl-ac-day-count">${escape(tr("{n}冊", {n: books.length}))}</span></header>
      ${books.length ? `<ul class="rl-ac-wall">${books.map(({book, last}) => `<li><button type="button" data-rl-ac-book="${escape(book.id)}" aria-label="${escape(tr("{title}の詳細", {title: book.title}))}">
        ${ReadingUI.cover(book, "medium")}<small>${escape(dateText(last))}</small></button></li>`).join("")}</ul>`
        : DSUI.empty({icon: false, body: tr("読み終えた本が、ここに表紙で並びます。")})}</section>`;
  }
  function contents(hist) {
    const data = period(hist);
    return chart(data, hist) + weekDetails(data.selected, hist) + yearShelf(hist.state);
  }
  function bind(root, state, actions) {
    const host = root.querySelector(".rl-activity");
    if (!host) return;
    const hist = history(state);
    const repaint = selector => {
      host.innerHTML = contents(hist);
      const button = host.querySelector(selector);
      (button && !button.disabled ? button : host.querySelector('[data-rl-ac-week][aria-pressed="true"]'))?.focus({preventScroll: true});
    };
    host.onclick = event => {
      const button = event.target.closest("button");
      if (!button || !host.contains(button)) return;
      if (button.dataset.rlAcBook) {actions.openBook(button.dataset.rlAcBook); return;}
      const move = button.dataset.rlAcPeriod;
      if (move) {
        page = move === "previous" ? Math.min(page + 1, hist.maxPage) : move === "next" ? Math.max(0, page - 1) : 0;
        selectedWeek = "";
        repaint(`[data-rl-ac-period="${move}"]`);
      } else if (button.dataset.rlAcWeek) {
        selectedWeek = button.dataset.rlAcWeek;
        repaint(`[data-rl-ac-week="${selectedWeek}"]`);
      }
    };
    host.onkeydown = event => {
      const week = event.target.closest("[data-rl-ac-week]");
      if (!week || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      const buttons = [...host.querySelectorAll("[data-rl-ac-week]")];
      const step = event.key === "ArrowLeft" ? -1 : 1;
      const index = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : buttons.indexOf(week) + step;
      event.preventDefault();
      event.stopPropagation();
      buttons[Math.min(buttons.length - 1, Math.max(0, index))].click();
    };
  }
  return {render: state => `<div class="rl-activity">${contents(history(state))}</div>`, bind};
})();
