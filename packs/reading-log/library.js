/* 本棚と振り返り。検索中は一覧だけを差し替え、日本語入力のフォーカスを保つ。
   振り返りは1日に数件だけ。思い出せたものは間隔をあけて、また届く。 */
window.ReadingLibrary = (() => {
  "use strict";
  // 本体の内部ではなく部品（DSUI）の約束を使う（docs/packs.md の「部品（pack-ui）」）
  const {t: tr, locale: uiLocale} = DSUI, {parse: pd} = DSUI.date;

  const statuses = ["all", "queued", "reading", "finished"];
  const batch = 24;
  const shelf = {status: "all", query: "", limit: batch};
  const journal = {query: "", open: null, revealed: "", guess: "", limit: batch};
  const ui = () => window.ReadingUI;
  const e = value => ui().esc(String(value ?? ""));

  function matches(text, query) {
    const normalize = s => s.normalize("NFKC").toLowerCase().trim();
    const content = normalize(text);
    return normalize(query).split(/\s+/).every(term => content.includes(term));
  }

  function searchBox(label, value) {
    const prompt = e(tr(label));
    return `<label class="rl-lib-search">${ui().icon("search", 16)}
      <input type="search" aria-label="${prompt}" placeholder="${prompt}" value="${e(value)}" autocomplete="off">
    </label>`;
  }

  function bookTile(book) {
    const {cover, statusLabel} = ui();
    const total = book.totalPages;
    const percent = total ? Math.min(100, Math.round(100 * book.page / total)) : null;
    let detail = total ? tr(total === 1 ? "1 ページ" : "{count} ページ", {count: total}) : "";
    if (book.status === "reading") detail = total ? tr("{page} / {total} ページ", {page: book.page, total})
      : (book.page ? tr("{page} ページまで", {page: book.page}) : "");
    if (book.status === "finished" && book.finishes.length > 1) detail = tr("{n}回読了", {n: book.finishes.length});
    return `<li><button type="button" class="rl-lib-book" data-rl-lib-book="${e(book.id)}" aria-label="${e(tr("{title}の詳細", {title: book.title}))}">
      <span class="rl-lib-jacket rl-tone-${e(book.color)}" aria-hidden="true">${cover(book, "medium")}</span>
      <span class="rl-lib-book-copy">
        <span class="rl-lib-book-head"><b>${e(book.title)}</b>${book.author ? `<span class="rl-lib-by">${e(book.author)}</span>` : ""}</span>
        <span class="rl-lib-book-foot"><span class="rl-lib-status rl-state-${e(book.status)}">${e(statusLabel(book.status))}</span>
          ${book.upNext && book.status === "queued" ? `<span class="rl-pin">${ui().icon("pin", 12)}${tr("次に読む")}</span>` : ""}<small>${e(detail)}</small></span>
        ${book.status === "reading" && percent !== null ? `<span class="rl-lib-meter" aria-hidden="true"><span style="width:${percent}%"></span></span>` : ""}
      </span>
    </button></li>`;
  }

  function shelfRows(books) {
    if (!books.length) return DSUI.empty({icon: ui().icon("book", 26), title: tr("本棚に最初の一冊を迎えましょう。"), button: {label: tr("本を追加"), data: {rlLibAdd: ""}}});
    const filtered = books.filter(book => (shelf.status === "all" || shelf.status === book.status)
      && matches(`${book.title} ${book.author} ${book.publisher || ""}`, shelf.query))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    if (!filtered.length) return DSUI.empty({icon: shelf.query ? "search" : ui().icon("book", 26),
      title: shelf.query ? tr("一致する本はありません。") : tr("{status}の本はまだありません。", {status: ui().statusLabel(shelf.status)}),
      button: {label: tr("本をすべて表示"), primary: false, data: {rlLibReset: ""}}});
    return `<ul class="rl-lib-grid">${filtered.slice(0, shelf.limit).map(bookTile).join("")}</ul>
      ${filtered.length > shelf.limit ? moreButton(filtered.length - shelf.limit, "さらに {count} 冊表示") : ""}`;
  }

  function moreButton(remaining, label) {
    return `<button type="button" class="btn rl-lib-more" data-rl-lib-more>${tr(label, {count: Math.min(batch, remaining)})}</button>`;
  }

  function filters(books) {
    return statuses.map(status => {
      const count = status === "all" ? books.length : books.filter(book => book.status === status).length;
      return DSUI.chip({label: status === "all" ? tr("すべて") : ui().statusLabel(status), count, data: {rlLibStatus: status}}, shelf.status === status);
    }).join("");
  }

  function shelfView(state) {
    return `<section class="rl-lib-shelf" aria-labelledby="rl-shelf-heading">
      <header class="rl-lib-toolbar"><h2 id="rl-shelf-heading">${tr("わたしの本棚")}</h2>${searchBox("書名・著者で検索", shelf.query)}</header>
      <div class="rl-lib-filters ds-chips" role="group" aria-label="${tr("読書の状態")}">${filters(state.books)}</div>
      <div data-rl-lib-results>${shelfRows(state.books)}</div></section>`;
  }

  // 読書メモと抜き書きを、新しい順に一つの一覧へ。
  function archiveRows(state) {
    return state.books.flatMap(book => [
      ...book.sessions.filter(s => s.note).map(item => ({kind: "note", book, item, date: item.date, text: item.note})),
      ...(book.quotes || []).map(item => ({kind: "quote", book, item, date: item.addedOn, text: item.text})),
    ]).sort((a, b) => b.date.localeCompare(a.date));
  }

  const keyOf = row => row ? `${row.book.id}/${row.item.id}` : "";

  function noteDate(date) {
    const options = {month: "numeric", day: "numeric"};
    if (date.slice(0, 4) !== ui().today().slice(0, 4)) options.year = "numeric";
    return pd(date).toLocaleDateString(uiLocale(), options);
  }

  // 一節クイズの選択肢。正解の本と、ほかの本から2冊。並びは抜き書きごとに固定する。
  function choicesFor(row, state) {
    const others = state.books.filter(b => b.id !== row.book.id);
    if (!others.length) return [];
    let seed = [...row.item.id].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) >>> 0, 7);
    const pick = list => { seed = (seed * 1103515245 + 12345) >>> 0; return list.splice(seed % list.length, 1)[0]; };
    const pool = [...others], chosen = [row.book];
    while (pool.length && chosen.length < 3) chosen.push(pick(pool));
    const order = [];
    while (chosen.length) order.push(pick(chosen));
    return order;
  }

  function recallEmpty(queue, rows) {
    const guidance = !rows.length ? "読んだ後にひと言メモや抜き書きを残すと、翌日からここで振り返れます。"
      : queue.done ? "思い出せたものは、1週間後・1か月後・3か月後にまた届きます。" : "これまでのメモと抜き書きは下の一覧で読み返せます。";
    return `<section class="rl-lib-recall rl-lib-recall-empty" aria-labelledby="rl-recall-title">
      <span class="rl-lib-quiet-icon" aria-hidden="true">${ui().icon(rows.length ? "check" : "book", 24)}</span>
      <div><h2 id="rl-recall-title">${tr(queue.done && queue.waiting ? "今日の振り返りはここまで" : "いま振り返るものはありません")}</h2><p>${tr(guidance)}</p>
      ${queue.waiting ? `<button type="button" class="btn sm" data-rl-lib-more-recall>${tr("もう少し振り返る（あと {n} 件）", {n: queue.waiting})}</button>` : ""}</div>
    </section>`;
  }

  function recall(queue, rows, state) {
    const row = queue.items[0];
    if (!row) return recallEmpty(queue, rows);
    const {book, item, kind} = row;
    const revealed = keyOf(row) === journal.revealed;
    const quiz = kind === "quote" ? choicesFor(row, state) : [];
    const guessed = quiz.length && journal.guess && revealed;
    const right = guessed && journal.guess === book.id;
    const source = `<aside class="rl-lib-source rl-tone-${e(book.color)}"><span aria-hidden="true">${ui().cover(book, "medium")}</span>
      <strong>${e(book.title)}</strong>${book.author ? `<small>${e(book.author)}</small>` : ""}</aside>`;
    const page = item.page != null ? `<span>p. ${e(item.page)}</span>` : "";
    let content;
    if (kind === "quote") {
      const ask = quiz.length && !revealed
        ? `<div class="rl-quiz" role="group" aria-label="${e(tr("どの本の一節？"))}">${quiz.map(b => `<button type="button" class="rl-quiz-choice" data-rl-lib-guess="${e(b.id)}">${ui().cover(b, "small")}<span>${e(b.title)}</span></button>`).join("")}</div>`
        : !revealed ? `<button type="button" class="btn" data-rl-lib-reveal>${ui().icon("book", 16)} ${tr("どの本だったか見る")}</button>` : "";
      content = `<p class="rl-lib-day"><time datetime="${e(row.date)}">${e(tr("{date}の抜き書き", {date: noteDate(row.date)}))}</time>${revealed ? page : ""}</p>
        <blockquote class="rl-lib-quote">${e(item.text)}</blockquote>
        <h3>${tr(quiz.length ? "この一節は、どの本のものでしょう？" : "この一節を書き写した場面を、思い出せますか？")}</h3>${ask}
        ${revealed && guessed ? `<p class="rl-quiz-result ${right ? "is-right" : "is-wrong"}" role="status">${tr(right ? "正解です。" : "答えは『{title}』でした。", {title: book.title})}</p>` : ""}`;
    } else {
      content = `<p class="rl-lib-day"><time datetime="${e(row.date)}">${e(tr("{date}のメモ", {date: noteDate(row.date)}))}</time>${page}</p>
        <h3>${tr("この日読んだことを、誰かにひと言で伝えると？")}</h3>
        ${revealed ? `<div class="rl-lib-answer"><h4>${tr("読んだ日のひと言")}</h4><p>${e(item.note)}</p></div>`
          : `<button type="button" class="btn" data-rl-lib-reveal>${ui().icon("book", 16)} ${tr("メモをめくる")}</button>`}`;
    }
    const answer = revealed ? (guessed
      ? `<div class="rl-lib-verdict"><button type="button" class="btn primary" data-rl-lib-answer="${right ? "yes" : "no"}">${tr("次へ")}</button></div>`
      : `<div class="rl-lib-verdict"><button type="button" class="btn primary" data-rl-lib-answer="yes">${ui().icon("check", 16)} ${tr("覚えていた")}</button>
          <button type="button" class="btn" data-rl-lib-answer="no">${tr("あまり覚えていない")}</button></div>
          <p class="rl-lib-verdict-note">${tr("覚えていたものは間をあけて、覚えていないものは明日また届きます。")}</p>`) : "";
    return `<section class="rl-lib-recall" aria-labelledby="rl-recall-title">
      <header class="rl-lib-recall-head"><h2 id="rl-recall-title">${tr("今日の振り返り")}</h2><span>${tr("あと {count} 件", {count: queue.items.length})}</span></header>
      <div class="rl-lib-prompt${kind === "quote" && !revealed ? " is-hidden-source" : ""}">${kind === "quote" && !revealed ? "" : source}
        <div class="rl-lib-prompt-copy">${content}${answer}<p class="rl-lib-error" role="alert" data-rl-lib-error></p></div>
      </div>
    </section>`;
  }

  function archiveList(rows, activeKey) {
    if (!rows.length) return DSUI.empty({icon: false, body: tr("読んだ日のひと言や抜き書きがここに並びます。")});
    const filtered = rows.filter(row => matches(`${row.book.title} ${row.book.author} ${row.text} ${row.date}`, journal.query));
    if (!filtered.length) return DSUI.empty({icon: false, body: tr("一致するメモはありません。")});
    return `<ul class="rl-lib-archive-list">${filtered.slice(0, journal.limit).map(row => {
      const {book} = row;
      const hidden = activeKey && keyOf(row) === activeKey && activeKey !== journal.revealed;
      return `<li><button type="button" class="rl-lib-entry" data-rl-lib-book="${e(book.id)}" aria-label="${e(tr("{title}の詳細、{date}の記録", {title: book.title, date: noteDate(row.date)}))}">
        <span class="rl-lib-entry-date"><time datetime="${e(row.date)}">${e(noteDate(row.date))}</time>${row.kind === "quote" ? `<small>${tr("抜き書き")}</small>` : ""}</span>
        <span class="rl-lib-entry-copy"><b>${e(book.title)}</b><span class="${hidden ? "rl-lib-veiled" : row.kind === "quote" ? "rl-lib-entry-quote" : ""}">${hidden ? tr("振り返り中") : e(row.text)}</span></span>
        <span class="rl-lib-entry-tail" aria-hidden="true">›</span></button></li>`;
    }).join("")}</ul>${filtered.length > journal.limit ? moreButton(filtered.length - journal.limit, "さらに {count} 件表示") : ""}`;
  }

  function finishedBooks(state) {
    const lastDate = book => ui().lastFinish(book) || book.afterword?.updatedOn || "";
    return state.books.filter(book => ui().hasFinished(book) || book.afterword)
      .sort((a,b) => lastDate(b).localeCompare(lastDate(a)) || a.title.localeCompare(b.title, uiLocale()));
  }

  function afterwordTile(book) {
    const line = book.afterword?.text || book.afterword?.passage;
    const last = ui().lastFinish(book);
    const caption = last ? tr("{date} 読了", {date:noteDate(last)}) : tr("読了");
    return `<li><button type="button" class="rl-keepsake" data-rl-action="afterword" data-id="${e(book.id)}" aria-label="${e(tr("『{title}』のあとがきを開く", {title:book.title}))}">
      ${ui().cover(book,"medium")}<span class="rl-keepsake-copy"><small>${e(caption)}</small><b>${e(book.title)}</b>
      ${line ? `<span class="rl-keepsake-line">${e(line)}</span>` : `<span class="rl-keepsake-invite">${tr("この本にあとがきを書く")}</span>`}</span>
      ${ui().icon("chevron-right",15)}</button></li>`;
  }

  function afterwordShelf(state) {
    const books = finishedBooks(state);
    return `<section class="rl-keepsakes" aria-labelledby="rl-keepsakes-title"><header><h2 id="rl-keepsakes-title">${ui().icon("book-open",19)}${tr("読了の余韻")}</h2>
      ${books.length ? `<span>${tr("{n}冊", {n:books.length})}</span>` : ""}</header>
      ${books.length ? `<ul>${books.slice(0,4).map(afterwordTile).join("")}</ul>
        ${books.length > 4 ? `<details><summary>${tr("ほかの {n} 冊を見る", {n:books.length-4})}</summary><ul>${books.slice(4).map(afterwordTile).join("")}</ul></details>` : ""}`
        : `<p>${tr("読み終えた本にあとがきを残すと、ここで読み返せます。")}</p>`}</section>`;
  }

  function reviewView(state) {
    const queue = ui().recallQueue(state), rows = archiveRows(state);
    const activeKey = keyOf(queue.items[0]);
    if (activeKey !== journal.revealed) { journal.revealed = ""; journal.guess = ""; }
    const showArchive = journal.open ?? !queue.items.length;
    return `<div class="rl-lib-review">${recall(queue, rows, state)}
      <details class="rl-lib-archive"${showArchive ? " open" : ""}>
        <summary><span>${tr("読書メモと抜き書き")} <small>${tr("{count} 件", {count: rows.length})}</small></span><span class="rl-lib-chevron" aria-hidden="true"></span></summary>
        <div class="rl-lib-archive-body">${rows.length ? searchBox("書名・メモで検索", journal.query) : ""}
          <div data-rl-lib-results>${archiveList(rows, activeKey)}</div></div>
      </details>${afterwordShelf(state)}</div>`;
  }

  function bind(root, tab, state, actions) {
    const host = root.querySelector(tab === "shelf" ? ".rl-lib-shelf" : ".rl-lib-review");
    if (!host) return;
    const isShelf = tab === "shelf";
    const rows = isShelf ? [] : archiveRows(state);
    const current = isShelf ? null : ui().recallQueue(state).items[0];
    const activeKey = keyOf(current);
    const view = isShelf ? shelf : journal;
    const results = host.querySelector("[data-rl-lib-results]");
    const input = host.querySelector("input[type=search]");
    const updateRows = () => { results.innerHTML = isShelf ? shelfRows(state.books) : archiveList(rows, activeKey); };
    const repaintRecall = focus => {
      host.querySelector(".rl-lib-recall").outerHTML = recall(ui().recallQueue(state), rows, state);
      updateRows();
      host.querySelector(focus)?.focus();
    };
    if (input) input.oninput = () => { view.query = input.value; view.limit = batch; updateRows(); };
    const details = host.querySelector("details.rl-lib-archive");
    if (details) details.ontoggle = () => { journal.open = details.open; };
    host.onclick = async event => {
      const button = event.target.closest("button");
      if (!button || !host.contains(button)) return;
      if (button.hasAttribute("data-rl-lib-book")) return actions.openBook(button.dataset.rlLibBook);
      if (button.hasAttribute("data-rl-lib-add")) return actions.add();
      if (button.hasAttribute("data-rl-lib-more-recall")) { ui().moreRecall(); actions.refresh(); return; }
      if (button.hasAttribute("data-rl-lib-more")) {
        const previous = results.querySelectorAll("[data-rl-lib-book]").length;
        view.limit += batch; updateRows();
        results.querySelectorAll("[data-rl-lib-book]")[previous]?.focus();
      } else if (button.hasAttribute("data-rl-lib-status") || button.hasAttribute("data-rl-lib-reset")) {
        shelf.status = button.dataset.rlLibStatus || "all";
        if (button.hasAttribute("data-rl-lib-reset")) { input.value = ""; shelf.query = ""; }
        shelf.limit = batch;
        for (const filter of host.querySelectorAll("[data-rl-lib-status]")) {
          const on = filter.dataset.rlLibStatus === shelf.status;
          filter.setAttribute("aria-pressed", String(on)); filter.classList.toggle("on", on);
        }
        updateRows();
        if (!button.isConnected) host.querySelector('[data-rl-lib-status="all"]')?.focus();
      } else if (button.hasAttribute("data-rl-lib-reveal") && current) {
        journal.revealed = activeKey;
        repaintRecall("[data-rl-lib-answer]");
      } else if (button.dataset.rlLibGuess && current) {
        journal.revealed = activeKey;
        journal.guess = button.dataset.rlLibGuess;
        repaintRecall("[data-rl-lib-answer]");
      } else if (button.dataset.rlLibAnswer && current) {
        button.disabled = true;
        try {
          await actions.recall(current.kind, current.book.id, current.item.id, button.dataset.rlLibAnswer === "yes");
          const next = document.querySelector(".rl-app .rl-lib-review");
          (next?.querySelector("[data-rl-lib-reveal], [data-rl-lib-guess]") || next?.querySelector("summary"))?.focus({preventScroll: true});
        } catch (error) {
          const message = error.message ? tr(error.message) : tr("保存できませんでした。");
          if (host.isConnected) host.querySelector("[data-rl-lib-error]").textContent = message;
          else if (document.querySelector(".rl-lib-review")) DSUI.toast(message, {kind: "err"});
        } finally { button.disabled = false; }
      }
    };
  }

  return {render: (tab, state) => tab === "shelf" ? shelfView(state) : reviewView(state), bind, finishedBooks, archiveRows};
})();
