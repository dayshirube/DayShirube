/* 読書記録の各画面で使う、本の装丁・栞・日付・振り返りの順番。 */
(() => {
  "use strict";
  // 本体の内部ではなく部品（DSUI）の約束を使う（docs/packs.md の「部品（pack-ui）」）
  const {t: tr, esc, locale: uiLocale} = DSUI, {iso, parse: pd, addDays} = DSUI.date;
  const openBook = '<path d="M12 6.1C9.8 4.4 6.3 4 2.5 4.6v14.2c3.8-.6 7.3-.2 9.5 1.5 2.2-1.7 5.7-2.1 9.5-1.5V4.6c-3.8-.6-7.3-.2-9.5 1.5Zm0 0v14.2"/>';
  const custom = {
    "book-open": openBook,
    library: '<path d="M3 4h4v16H3zM10 4h3v16h-3zM15.5 5.6l3.6-1 3.5 14.8-3.6.9z"/>',
    activity: '<path d="M4 4v16h17M8 16v-4m5 4V7m5 9v-6"/>',
    bookmark: '<path d="M6 4.5A1.5 1.5 0 0 1 7.5 3h9A1.5 1.5 0 0 1 18 4.5V21l-6-4-6 4z"/>',
    quote: '<path d="M9 7H4v6h5v2a3 3 0 0 1-3 3m14-11h-5v6h5v2a3 3 0 0 1-3 3"/>',
    layers: '<path d="m3 8 9-5 9 5-9 5zM3 12l9 5 9-5M3 16l9 5 9-5"/>',
    search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
    leaf: '<path d="M20 3C11 3 4 6 4 13a6 6 0 0 0 6 6c7 0 10-7 10-16Zm-17 18L15 9"/>',
    more: '<path d="M5 12h.1M12 12h.1M19 12h.1" stroke-width="3"/>',
    timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9.5 2.5h5"/>',
    flame: '<path d="M12 21c-4 0-7-2.8-7-6.6 0-3.1 2-5.2 3.6-6.9.4 1.7 1.3 2.8 2.4 3.4C11 7.3 12.4 4.6 15 3c-.4 3 1 4.6 2.4 6.2C18.6 10.6 19 12 19 14.4 19 18.2 16 21 12 21Z"/>',
    pin: '<path d="M9 3h6l-1 6 3 3H7l3-3zM12 12v9"/>',
    camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  };
  const hostIcons = {"pencil":"edit","arrow-right":"arrow","chevron-right":"right","calendar":"cal",
    "rotate-ccw":"log","sparkles":"spark","notebook":"note"};
  function icon(name, size = 18) {
    const svg = I[hostIcons[name] || name] || `<svg viewBox="0 0 24 24">${custom[name] || openBook}</svg>`;
    return svg.replace("<svg ", `<svg aria-hidden="true" focusable="false" class="rl-icon" style="--rl-icon:${size}px" `);
  }
  // 表紙の写真（data URL）。本棚とは別に読み込み、無い本は布装の表紙で見せる。
  const covers = {};
  const colors = ["pine","ochre","clay","slate"];
  function cover(book, size = "small") {
    const photo = book.cover && covers[book.id];
    if (photo && /^data:image\/(?:jpeg|png|webp);base64,/.test(photo)) {
      return `<span class="rl-cover rl-cover-${size} rl-cover-photo" aria-hidden="true"><img src="${esc(photo)}" alt="" loading="lazy" decoding="async"></span>`;
    }
    const color = colors.includes(book.color) ? book.color : "pine";
    return `<span class="rl-cover rl-cover-${size} rl-cover-${color}" aria-hidden="true"><span class="rl-cover-face"><b>${esc(book.title)}</b><i></i><small>${esc(book.author)}</small></span></span>`;
  }
  const today = () => iso(new Date());
  const shortDate = date => date ? pd(date).toLocaleDateString(uiLocale(),{month:uiLocale().startsWith("ja") ? "numeric" : "short",day:"numeric"}) : "";
  const statusLabel = status => tr(({queued:"積読", reading:"読書中", finished:"読了"})[status] || "");
  const hasFinished = book => (book.finishes || []).length > 0;
  const lastFinish = book => (book.finishes || []).filter(Boolean).at(-1) || "";

  // 1日に振り返る数。続けるほど増えて重荷にならないよう、既定は3件まで（「もう少し」で足せる）。
  const DAILY = 3;
  let extra = 0;
  function recallQueue(state) {
    const day = today();
    const items = [], done = [];
    for (const book of state.books) {
      for (const session of book.sessions) {
        if (!session.note || !session.recall) continue;
        if (session.recall.last === day) done.push(session);
        else if (session.recall.due && session.recall.due <= day) items.push({kind:"note", book, item:session, date:session.date});
      }
      for (const quote of book.quotes || []) {
        if (quote.recall?.last === day) done.push(quote);
        else if (quote.recall?.due && quote.recall.due <= day) items.push({kind:"quote", book, item:quote, date:quote.addedOn});
      }
    }
    items.sort((a,b) => a.item.recall.due.localeCompare(b.item.recall.due) || a.date.localeCompare(b.date));
    const room = Math.max(0, DAILY + extra - done.length);
    return {items: items.slice(0, room), waiting: items.length, done: done.length};
  }
  const moreRecall = () => { extra += DAILY; };

  const readDays = state => new Set(state.books.flatMap(b => b.sessions.map(s => s.date)));
  const mondayOf = day => iso(addDays(pd(day), -((pd(day).getDay() + 6) % 7)));
  // 週の目標を続けて達成した週の数。今週は達成したときだけ数える。
  function streak(state) {
    const days = readDays(state);
    const weekCount = monday => Array.from({length:7}, (_, i) => iso(addDays(pd(monday), i))).filter(d => days.has(d)).length;
    let monday = mondayOf(today()), count = 0;
    if (weekCount(monday) < state.goal) monday = iso(addDays(pd(monday), -7));
    while (weekCount(monday) >= state.goal && count < 520) { count++; monday = iso(addDays(pd(monday), -7)); }
    return count;
  }
  window.ReadingUI = {esc, cover, covers, icon, today, shortDate, statusLabel, hasFinished, lastFinish,
    recallQueue, moreRecall, DAILY, readDays, mondayOf, streak, openBook};
})();
