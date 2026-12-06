(() => {
  "use strict";
  // 本体の内部ではなく部品（DSUI）の約束を使う（docs/packs.md の「部品（pack-ui）」）
  const {t: tr, esc, locale: uiLocale} = DSUI, {iso, parse: pd, addDays} = DSUI.date;
  const ja = () => uiLocale().startsWith("ja");
  const id = "reading-log";
  const UI = ReadingUI;
  const {icon, cover, statusLabel, today, shortDate} = UI;
  const tabs = {desk:["book-open","読書の机"], shelf:["library","本棚"], activity:["activity","読書の歩み"], review:["notebook","振り返り"]};
  let tab = "desk", state = null, error = "", request = 0, coverMark = null;
  // 次に読む印のある本を先に、あとは登録した順。
  const orderedQueue = books => books.filter(b => b.status === "queued")
    .sort((a,b) => Number(b.upNext) - Number(a.upNext) || a.createdAt.localeCompare(b.createdAt));
  const latestFirst = (a,b) => (b.sessions.at(-1)?.date || "").localeCompare(a.sessions.at(-1)?.date || "") ||
    b.updatedAt.localeCompare(a.updatedAt);
  const readToday = book => book.sessions.some(s => s.date === today());
  // しおりは最後に書いたもの（しおり無しの「今日読んだ」で消さない）。
  const bookmark = book => [...book.sessions].reverse().find(s => s.next)?.next || "";
  function go(next) {
    tab = next;
    history.replaceState(history.state, "", "#/" + id + (next === openingTab() ? "" : "?tab=" + next));
    refresh();
    document.querySelector(`[data-rl-tab="${next}"]`)?.focus({preventScroll:true});
  }
  function hero(current, next, finished) {
    const book = current || next || finished;
    const mark = current ? bookmark(current) : "";
    const label = tr(current ? "続きから読む" : next ? (next.upNext ? "次に読む本" : "積読から選ぶ") : finished ? "読み終えた一冊" : "読書をはじめる");
    const title = book?.title || tr("最初の一冊を、本棚へ。");
    const hint = current ? (mark || tr("1ページでも、開いたら「今日読んだ」。")) :
      next ? (next.intention || tr("本棚に登録した順に、次の一冊を紹介します。")) :
      finished ? (finished.afterword?.text || finished.afterword?.passage || tr("本を閉じたあと、いちばん心に残ったものは？")) :
      tr("書名か ISBN を入れると、表紙やページ数も探せます。");
    const progress = current?.page ? (current.totalPages ? tr("{page} / {total} ページ", {page:current.page,total:current.totalPages}) :
      tr("{page} ページまで", {page:current.page})) : "";
    const percent = current?.page && current.totalPages ? Math.min(100, Math.round(100 * current.page / current.totalPages)) : null;
    let actions;
    if (current) {
      const done = readToday(current);
      actions = `${done
        ? `<button type="button" class="btn rl-hero-action" data-rl-action="note-today" data-id="${esc(current.id)}">${icon("quote",16)}${tr("ひと言を残す")}</button>`
        : `<button type="button" class="btn rl-hero-action" data-rl-action="read-today" data-id="${esc(current.id)}">${icon("check",16)}${tr("今日読んだ")}</button>`}
        <button type="button" class="btn rl-hero-ghost" data-rl-action="timer" data-id="${esc(current.id)}">${icon("timer",16)}${tr("10分だけ読む")}</button>
        <button type="button" class="rl-hero-link" data-rl-action="log" data-id="${esc(current.id)}">${tr("ページも記録")}</button>`;
    } else {
      actions = `<button type="button" class="btn rl-hero-action" data-rl-action="${next ? "start" : finished ? "afterword" : "add"}" data-id="${esc(book?.id)}">
        ${icon(next || finished ? "book-open" : "plus",16)}${tr(next ? "読み始める" : finished ? "あとがきを開く" : "本を登録する")}</button>`;
    }
    return `<section class="rl-hero" aria-labelledby="rl-hero-title">
      ${book ? `<div class="rl-hero-book" aria-hidden="true">${cover(book, "large")}</div>` : ""}
      <div class="rl-hero-copy">
      <div class="rl-hero-label">${icon(next?.upNext && !current ? "pin" : "bookmark",15)}${label}${current && readToday(current) ? `<span class="rl-hero-today">${icon("check",13)}${tr("今日は記録済み")}</span>` : ""}</div>
      <h2 id="rl-hero-title">${book ? `<button type="button" class="rl-hero-title-link" data-rl-action="detail" data-id="${esc(book.id)}" aria-label="${esc(tr("{title}の詳細",{title}))}">${esc(title)} ${icon("chevron-right",16)}</button>` : esc(title)}</h2>
      ${book?.author ? `<p class="rl-byline">${esc(book.author)}</p>` : ""}
      <p class="rl-hero-hint">${mark ? `<b>${tr("次回のしおり")}</b>` : ""}${esc(hint)}</p>
      ${percent !== null ? `<div class="rl-hero-meter" role="img" aria-label="${esc(progress)}"><span style="width:${percent}%"></span></div>` : ""}
      <div class="rl-hero-foot">${actions}${progress ? `<span>${esc(progress)}</span>` : ""}</div></div></section>`;
  }
  function weekly() {
    const day = today(), monday = UI.mondayOf(day);
    const days = Array.from({length:7},(_,i) => iso(addDays(pd(monday),i)));
    const read = UI.readDays(state);
    const count = days.filter(d => read.has(d)).length, goal = state.goal;
    const completed = count >= goal, run = UI.streak(state);
    const year = day.slice(0,4);
    const finishedThisYear = state.books.filter(b => (b.finishes || []).some(f => f && f.startsWith(year))).length;
    const message = completed ? tr("今週の目標を達成しました。") : count ? tr("あと {n} 日で今週の目標達成です。",{n:goal-count}) : tr("1ページでも読んだら、その日に印がつきます。");
    return `<section class="rl-panel rl-week"><header class="rl-panel-head"><h2>${icon("calendar")}${tr("今週の読書")}</h2>
      <button class="rl-subtle" type="button" data-rl-action="goal" aria-label="${tr("週の目標を変更")}">${tr("目標設定")}${icon("pencil",13)}</button></header>
      <div class="rl-week-total"><strong>${count}</strong><span>${ja() ? "日" : count === 1 ? "day" : "days"}</span><small>${tr("／ 目標 {n} 日",{n:goal})}</small></div>
      <div class="rl-week-days">${days.map(d => `<div class="rl-day ${read.has(d) ? "is-read" : ""} ${day === d ? "is-today" : ""}" aria-label="${shortDate(d)} ${day === d ? tr("今日") + " " : ""}${tr(read.has(d) ? "記録あり" : "記録なし")}">
        <small>${pd(d).toLocaleDateString(uiLocale(),{weekday: ja() ? "narrow" : "short"})}</small><span>${read.has(d) ? icon("check",16) : Number(d.slice(-2))}</span></div>`).join("")}</div>
      <p class="rl-week-note">${icon(completed ? "check" : "leaf",15)}${message}</p>
      <div class="rl-week-badges">
        <span class="${run ? "is-lit" : ""}" title="${esc(tr("週の目標を続けて達成した週の数"))}">${icon("flame",15)}${run ? tr("{n}週つづけて達成",{n:run}) : tr("達成した週が続くと灯ります")}</span>
        <span>${icon("book-open",15)}${tr("{year}年の読了 {n}冊",{year,n:finishedThisYear})}</span></div>
      </section>`;
  }
  function readingPanel(others) {
    if (!others.length) return "";
    return `<section class="rl-panel rl-reading-also"><header class="rl-panel-head"><h2>${icon("layers")}${tr("並行して読んでいる本")}<span class="rl-count">${tr("{n}冊",{n:others.length})}</span></h2></header>
      ${others.map(b => `<div class="rl-also-row"><button type="button" class="rl-also-book" data-rl-action="detail" data-id="${esc(b.id)}">${cover(b)}<span><b>${esc(b.title)}</b>
        <small>${esc(bookmark(b) || (b.sessions.at(-1) ? tr("{date} に読んだ",{date:shortDate(b.sessions.at(-1).date)}) : statusLabel("reading")))}</small></span></button>
        ${readToday(b) ? `<span class="rl-also-done">${icon("check",14)}${tr("今日読んだ")}</span>`
          : `<button type="button" class="btn sm" data-rl-action="read-today" data-id="${esc(b.id)}">${tr("今日読んだ")}</button>`}</div>`).join("")}</section>`;
  }
  function queuePanel(books) {
    const heading = `<header class="rl-panel-head"><h2>${icon("library")}${tr("積読の本")}<span class="rl-count">${tr("{n}冊",{n:books.length})}</span></h2>
      <button type="button" class="rl-subtle" data-rl-action="shelf">${tr("本棚へ")}${icon("chevron-right",14)}</button></header>`;
    const rows = books.slice(0,3).map(b => `<button type="button" class="rl-queue-row" data-rl-action="detail" data-id="${esc(b.id)}">
      ${cover(b)}<span><b>${b.upNext ? `<em class="rl-pin">${icon("pin",12)}${tr("次に読む")}</em>` : ""}${esc(b.title)}</b><small>${esc(b.intention || b.author || statusLabel("queued"))}</small></span>${icon("chevron-right",16)}</button>`).join("");
    return `<section class="rl-panel rl-queue">${heading}${rows || DSUI.empty({icon: icon("library",24), title: tr("積読の本はまだありません"),
      body: tr("気になる本を見つけたら、「本を登録」で本棚に置けます。")})}</section>`;
  }
  function recallPanel() {
    const queue = UI.recallQueue(state), first = queue.items[0];
    const hasAny = state.books.some(b => b.sessions.some(s => s.note) || b.quotes?.length);
    const body = first
      ? first.kind === "quote"
        // 一節クイズは答え（本の題名）を伏せる。
        ? `<strong>${tr("一節クイズ")}</strong><p>${tr("書き写した一節は、どの本のものでしょう？")}</p>`
        : `<strong>${esc(first.book.title)}</strong><p>${tr("{date} に読んで、どんなことが心に残りましたか？",{date:shortDate(first.date)})}</p>`
      : `<strong>${tr(queue.done ? "今日の振り返りはここまで" : hasAny ? "いま振り返るものはありません" : "覚えておきたいことを、一言。")}</strong>
        <p>${tr(queue.done ? "思い出せたものは、1週間後・1か月後にまた届きます。" : "読書メモや抜き書きが、翌日から少しずつ届きます。")}</p>`;
    return `<section class="rl-panel rl-recall"><header class="rl-panel-head"><h2>${icon("quote")}${tr("今日の振り返り")}</h2>${first ? `<span class="rl-count">${tr("あと {n} 件",{n:queue.items.length})}</span>` : ""}</header>
      <div class="rl-recall-body">${body}</div>
      ${first || hasAny ? `<button class="rl-subtle" type="button" data-rl-action="review">${tr(first ? "思い出してみる" : "メモを読み返す")}${icon("arrow-right",15)}</button>` : ""}</section>`;
  }
  function desk() {
    const queued = orderedQueue(state.books);
    const reading = state.books.filter(b => b.status === "reading").sort(latestFirst);
    const current = reading[0];
    const finished = !current && !queued.length ? ReadingLibrary.finishedBooks(state)[0] : null;
    const column = (key, panels) => {
      const layout = packValue(id, key, {order: Object.keys(panels), hidden: []});
      return layout.order.filter(panel => !layout.hidden.includes(panel)).map(panel => panels[panel]?.() || "").join("");
    };
    const main = column("desk-main", {reading: () => readingPanel(reading.slice(1)), queue: () => queuePanel(queued)});
    const side = column("desk-side", {week: weekly, recall: recallPanel});
    return `<div class="rl-desk${side ? "" : " rl-desk-single"}"><div class="rl-desk-main">${hero(current,queued[0],finished)}${main}</div>
      ${side ? `<div class="rl-desk-side">${side}</div>` : ""}</div>`;
  }
  function body() {
    if (tab === "desk") return desk();
    if (tab === "activity") return ReadingActivity.render(state);
    return ReadingLibrary.render(tab,state);
  }
  const openingTab = () => {
    const chosen = packValue(id, "opening-tab", "desk");
    return Object.hasOwn(tabs, chosen) ? chosen : "desk";
  };
  function view() {
    const requested = new URLSearchParams(location.hash.split("?")[1]).get("tab");
    tab = Object.hasOwn(tabs, requested) ? requested : openingTab();
    const bookCount = key => state.books.filter(b => b.status === key).length;
    const notice = !SERVED ? tr("読書記録は編集サーバーで開きます。") : error;
    return `<div class="rl-app rl-main">${state ? `<header class="rl-main-head">
      <p>${["queued","reading","finished"].map(k => `<span>${statusLabel(k)} ${tr("{n}冊",{n:`<b>${bookCount(k)}</b>`})}</span>`).join('<i aria-hidden="true">·</i>')}</p>
      ${SERVED ? `<button class="btn rl-add" type="button" data-rl-action="add">${icon("plus",16)}${tr("本を登録")}</button>` : ""}</header>` : ""}
      <nav class="rl-tabs" aria-label="${tr("読書記録の画面")}">${Object.entries(tabs).map(([key,[symbol,label]]) => `<button type="button" data-rl-tab="${key}"
        aria-current="${key === tab ? 'page' : 'false'}">${icon(symbol,17)}${esc(key === "desk" ? packText(id, "desk-tab", label) : tr(label))}</button>`).join("")}</nav>
      ${notice ? `<div class="rl-alert" role="alert">${esc(notice)} ${SERVED ? `<button type="button" class="btn sm" data-rl-action="retry">${tr("読み直す")}</button>` : ""}</div>` : ""}
      ${state ? body() : !notice ? `<p class="rl-loading" role="status">${tr("本棚を開いています…")}</p>` : ""}
      <div data-rl-timer-host></div></div>`;
  }
  function refresh() { if (route() === id) render(false); }
  // 表紙の写真は本棚とは別に、表紙が変わったときだけ読み直す。
  async function loadCovers() {
    const mark = state.books.map(b => b.id + ":" + b.cover).join(",");
    if (mark === coverMark) return false;
    coverMark = mark;
    try {
      const {covers} = await api("/api/reading-covers");
      for (const key of Object.keys(UI.covers)) delete UI.covers[key];
      Object.assign(UI.covers, covers);
      return true;
    } catch { coverMark = null; return false; }
  }
  async function adopt(next) {
    state = next; error = "";
    if (await loadCovers()) refresh();
  }
  async function load() {
    const seq = ++request;
    try {
      const incoming = await api("/api/reading-log");
      if (seq !== request) return;
      await adopt(incoming);
    } catch (e) {
      if (seq !== request) return;
      const health = e.message.includes("404") ? await api("/api/health").catch(() => null) : null;
      if (seq !== request) return;
      error = health?.reload?.pending ? tr("サーバーの更新を待っています。切り替え後に「読み直す」を押してください。") :
        tr("本棚を読み込めませんでした。 {error}",{error:e.message});
    }
    refresh();
  }
  // 版のずれで保存できなかったときは、本棚を読み直して呼び出し元に伝える（入力はそのまま残す）。
  async function save(action, fields) {
    try {
      const result = await api("/api/reading-log", {action,...fields,revision:state.revision});
      ++request;
      await adopt(result);
      return state;
    } catch (e) {
      if (e.message.includes("別の画面")) {
        await load();
        const conflict = new Error(tr("別の画面で同じ本が更新されました。最新の内容を確かめて、もう一度保存してください。"));
        conflict.code = "READING_CONFLICT";
        throw conflict;
      }
      throw e;
    }
  }
  function editor(mode, bookId, opener, extra = {}) {
    const ctx = {get state() { return state; }, opener, refresh, save, ...extra};
    ReadingEditor.open(mode, state.books.find(b => b.id === bookId) || null, ctx);
  }
  async function markRead(button) {
    button.disabled = true;
    try {
      await save("log", {id:button.dataset.id, date:today()});
      refresh();
      DSUI.toast(tr("今日の読書を記録しました"));
      document.querySelector('.rl-main [data-rl-action="note-today"]')?.focus({preventScroll:true});
    } catch (e) { button.disabled = false; DSUI.toast(e.message,{kind:"err"}); }
  }
  function bind({el,quiet}) {
    const root = el.querySelector(".rl-main");
    if (!root) return;
    root.onclick = async event => {
      const button = event.target.closest("button");
      if (!button || button.closest("[data-rl-timer-host]")) return;
      if (button.dataset.rlTab) { go(button.dataset.rlTab); return; }
      const action = button.dataset.rlAction;
      if (!action) return;
      if (action === "retry") { await load(); return; }
      if (!state) return;
      if (action === "shelf" || action === "review") {go(action); return;}
      if (action === "read-today") { await markRead(button); return; }
      if (action === "timer") {
        const book = state.books.find(b => b.id === button.dataset.id);
        if (book) { ReadingTimer.start(book); ReadingTimer.mount(root, onTimerRecord); }
        return;
      }
      if (action === "note-today") {
        const book = state.books.find(b => b.id === button.dataset.id);
        const session = book?.sessions.filter(s => s.date === today()).at(-1);
        if (session) editor("edit-note", book.id, button, {sessionId:session.id});
        return;
      }
      if (action === "start") {
        button.disabled = true;
        try {await save("start",{id:button.dataset.id}); refresh(); DSUI.toast(tr("読書中にしました"));}
        catch (e) {button.disabled = false; DSUI.toast(e.message,{kind:"err"});}
        return;
      }
      editor(action,button.dataset.id,button);
    };
    const onTimerRecord = (bookId, minutes) => {
      if (state?.books.some(b => b.id === bookId)) editor("log", bookId, document.activeElement, {minutes});
    };
    ReadingTimer.mount(root, onTimerRecord);
    const openBook = bookId => editor("detail",bookId,document.activeElement);
    if (tab === "activity" && state) ReadingActivity.bind(root,state,{openBook});
    if ((tab === "shelf" || tab === "review") && state) ReadingLibrary.bind(root,tab,state,{
      openBook,
      add:() => editor("add",null,document.activeElement),
      async recall(kind, bookId, itemId, remembered) {
        await save("recall",{id:bookId,[kind === "quote" ? "quoteId" : "sessionId"]:itemId,remembered});
        refresh();
      },
      refresh,
    });
    if (!quiet && SERVED) load();
  }
  // 今日の「自分時間」の右の列: 読んでいる本と今週の読書、「今日読んだ」のひと押し（features/packs.js の packSlotAdd）
  let cardLoading = false;
  function card() {
    if (!SERVED) return "";
    if (!state) {
      if (!cardLoading && !error) {
        cardLoading = true;
        load().finally(() => { cardLoading = false; if (typeof updatePersonalTime === "function") updatePersonalTime(); });
      }
      return "";
    }
    const reading = state.books.filter(b => b.status === "reading").sort(latestFirst);
    const book = reading[0] || orderedQueue(state.books)[0];
    const monday = UI.mondayOf(today()), read = UI.readDays(state);
    const count = Array.from({length:7},(_,i) => iso(addDays(pd(monday),i))).filter(d => read.has(d)).length;
    const done = book && readToday(book);
    const action = !book ? `<a class="btn sm" href="#/${id}">${tr("本を登録")}</a>`
      : book.status !== "reading" ? `<a class="btn sm" href="#/${id}">${tr("読みはじめる")}</a>`
      : done ? `<span class="rl-card-done">${icon("check",14)}${tr("今日読んだ")}</span>`
      : `<button type="button" class="btn sm primary" data-rl-card="read" data-id="${esc(book.id)}">${tr("今日読んだ")}</button>`;
    return `<section class="panel rl-card"><div class="panel-head"><h2>${icon("book-open")}${tr("読書")}</h2>
      <a class="sub" href="#/${id}">${tr("今週 {n} / {goal} 日",{n:count,goal:state.goal})}</a></div>
      <div class="rl-card-row">${book ? cover(book) : ""}<div class="rl-card-text"><b>${esc(book?.title || tr("最初の一冊を、本棚へ。"))}</b>
        <small>${esc(book ? (book.status === "reading" ? bookmark(book) || tr("1ページでも、開いたら「今日読んだ」。") : tr("次に読む本")) : "")}</small></div>${action}</div></section>`;
  }
  packSlotAdd("today.personal.side", card);
  document.addEventListener("click", async event => {
    const button = event.target.closest("[data-rl-card]");
    if (!button || !state) return;
    button.disabled = true;
    try {
      await save("log", {id:button.dataset.id, date:today()});
      DSUI.toast(tr("今日の読書を記録しました"));
    } catch (e) { DSUI.toast(e.message,{kind:"err"}); }
    if (typeof updatePersonalTime === "function") updatePersonalTime();
  });
  packView({route:id,title:"読書記録",icon:ReadingUI.openBook,group:"record",render:view});
  VIEW_AFTER[id] = bind;
})();
