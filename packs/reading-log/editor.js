/* 本棚の一冊を開く・加える・読書を記録する。入力中は本体が再描画されても残す。
   別の画面と同じ本を同時に直したときも、入力を残したまま最新の版でもう一度保存できる。 */
window.ReadingEditor = (() => {
  "use strict";
  // 本体の内部ではなく部品（DSUI）の約束を使う（docs/packs.md の「部品（pack-ui）」）
  const {t: tr, esc, locale: uiLocale} = DSUI, {parse: pd} = DSUI.date;
  const colors = {pine: "深緑", ochre: "黄土", clay: "赤土", slate: "青灰"};
  const modes = {
    add: ["本を登録", "library"], edit: ["本の情報を編集", "pencil"],
    log: ["読書を記録", "pencil"], detail: ["本の詳細", "book-open"],
    "edit-note": ["読書メモ", "quote"], quote: ["抜き書き", "quote"], "remove-quote": ["抜き書きを削除", "trash"],
    afterword: ["読了のあとがき", "book-open"], "edit-afterword": ["あとがきを編集", "pencil"],
    "clear-afterword": ["あとがきを削除", "trash"],
    goal: ["週の読書目標", "target"], remove: ["本棚から削除", "trash"],
  };
  const ui = () => window.ReadingUI;
  const e = text => ui().esc(text ?? "");
  const t = (key, values) => e(tr(key, values));
  const dateLabel = day => uiLocale() === "ja-JP" ? day.replaceAll("-", "/")
    : pd(day).toLocaleDateString(uiLocale(), {month:"short", day:"numeric", year:"numeric"});
  const icon = name => `<span class="rl-ed-icon" aria-hidden="true">${ui().icon(name)}</span>`;
  const button = (key, label, style = "", glyph = "") =>
    `<button type="button" class="btn ${style}" data-ed-action="${key}">${glyph ? icon(glyph) : ""}${t(label)}</button>`;
  const submit = text => `<button type="submit" class="btn primary" data-ed-submit>${t(text)}</button>`;
  const remoteCover = url => /^https:\/\/(?:covers\.openlibrary\.org|cover\.openbd\.jp)\//.test(url || "") ? url : "";

  // 写真を表紙の大きさ（幅360px まで）の JPEG にしてから保存する。
  async function shrink(file) {
    if (!file.type.startsWith("image/")) throw new Error(tr("画像のファイルを選んでください。"));
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 360 / bitmap.width, 520 / bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    return canvas.toDataURL("image/jpeg", .82);
  }

  function findFields() {
    return `<div class="rl-ed-find"><label class="rl-ed-field"><span>${icon("search")}${t("書名か ISBN で探す")}</span>
        <span class="rl-ed-find-row"><input type="search" name="lookup" autocomplete="off" placeholder="${t("例　コンビニ人間 / 978-4-...")}" data-ed-lookup>
        ${button("lookup", "探す")}</span></label>
      <div class="rl-ed-results" data-ed-results role="status" aria-live="polite"></div></div>`;
  }

  function candidateRow(item, index) {
    const cover = remoteCover(item.coverUrl);
    const meta = [item.author, [item.publisher, item.published].filter(Boolean).join(" "), item.totalPages ? tr("{n}ページ", {n:item.totalPages}) : ""].filter(Boolean);
    return `<li><button type="button" class="rl-ed-candidate" data-ed-pick="${index}">
      ${cover ? `<img src="${e(cover)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="rl-ed-candidate-blank" aria-hidden="true">${ui().icon("book-open",16)}</span>`}
      <span><b>${e(item.title)}</b><small>${e(meta.join(" · "))}</small>${item.pressReviews?.length ? `<small class="rl-ed-candidate-press">${t("新聞などの書評 {n} 件", {n:item.pressReviews.length})}</small>` : ""}</span></button></li>`;
  }

  function bookFields(book) {
    const b = book || {title: "", author: "", color: "pine", intention: "", totalPages: null, isbn: "", publisher: "", published: ""};
    const choices = Object.entries(colors).map(([value, label]) =>
      `<label class="rl-ed-color"><input type="radio" name="color" value="${value}"${value === b.color ? " checked" : ""}>
        <span><i class="rl-swatch-${value}"></i>${t(label)}</span></label>`).join("");
    return `${findFields()}
      <div class="rl-ed-binding"><div class="rl-ed-cover-tools"><div class="rl-ed-preview" aria-hidden="true" data-ed-preview></div>
        <input type="file" accept="image/*" hidden data-ed-photo>
        <button type="button" class="rl-subtle" data-ed-action="photo">${ui().icon("camera",14)}${t("写真を表紙に")}</button>
        <button type="button" class="rl-subtle" data-ed-action="drop-cover" hidden>${t("表紙を外す")}</button></div>
      <div class="rl-ed-main-fields"><label class="rl-ed-field"><span>${t("書名")} <small>${t("必須")}</small></span>
        <input data-ed-focus name="title" type="text" required maxlength="240" value="${e(b.title)}" placeholder="${t("本のタイトル")}"></label>
      <label class="rl-ed-field"><span>${t("著者")}</span><input name="author" maxlength="240" value="${e(b.author)}" placeholder="${t("著者名")}"></label></div></div>
      <label class="rl-ed-field"><span>${t("この本を読みたい理由")}</span><textarea name="intention" rows="2" maxlength="1000" placeholder="${t("例　朝の時間の使い方を見直したい")}">${e(b.intention)}</textarea></label>
      <details class="rl-ed-more"${b.isbn || b.publisher ? " open" : ""}><summary>${t("ページ数・出版社・表紙の色")}</summary>
        <div class="rl-ed-more-grid">
          <label class="rl-ed-field rl-ed-total"><span>${t("総ページ数")}</span><span class="rl-ed-number"><input name="totalPages" type="number" inputmode="numeric" min="1" max="999999" step="1" value="${e(b.totalPages)}" placeholder="${t("未設定")}"><span>${t("ページ")}</span></span></label>
          <label class="rl-ed-field"><span>ISBN</span><input name="isbn" inputmode="numeric" maxlength="20" value="${e(b.isbn)}" placeholder="978-4-..."></label>
          <label class="rl-ed-field"><span>${t("出版社")}</span><input name="publisher" maxlength="120" value="${e(b.publisher)}"></label>
          <label class="rl-ed-field"><span>${t("出版年")}</span><input name="published" maxlength="10" value="${e(b.published)}" placeholder="2024"></label>
        </div>
        <fieldset class="rl-ed-choice"><legend>${t("写真が無いときの表紙の色")}</legend><div>${choices}</div></fieldset></details>`;
  }

  function orderedSessions(book) {
    return [...book.sessions].reverse().sort((a, b) => b.date.localeCompare(a.date));
  }

  function pageLabel(book) {
    if (book.totalPages != null) return tr("{page} / {total} ページ", {page:book.page.toLocaleString(uiLocale()), total:book.totalPages.toLocaleString(uiLocale())});
    return book.page ? tr("{page} ページまで", {page:book.page.toLocaleString(uiLocale())}) : "";
  }

  function bookHeading(book, compact = false) {
    const meta = [book.publisher, book.published].filter(Boolean).join(" ");
    const reads = book.finishes.length > 1 ? tr("{n}回読了", {n:book.finishes.length}) : "";
    return `<div class="rl-ed-book${compact ? " rl-ed-book-compact" : ""}"><div aria-hidden="true">${ui().cover(book, compact ? "small" : "medium")}</div>
      <div><span class="rl-ed-status">${e(ui().statusLabel(book.status))}${book.status === "reading" && ui().hasFinished(book) ? t("（再読）") : ""}</span><h3>${e(book.title)}</h3>
      ${book.author ? `<p>${e(book.author)}</p>` : ""}${!compact && (meta || reads) ? `<p class="rl-ed-meta">${e([meta, reads].filter(Boolean).join(" · "))}</p>` : ""}</div></div>`;
  }

  function quotesSection(book) {
    const quotes = [...(book.quotes || [])].reverse();
    return `<section class="rl-ed-section rl-ed-quotes"><h4>${icon("quote")}${t("抜き書き")} <small>${t("{n} 件", {n:quotes.length})}</small></h4>
      ${quotes.length ? `<ul>${quotes.map(q => `<li><blockquote>${e(q.text)}</blockquote><div>${q.page != null ? `<span>p. ${e(q.page)}</span>` : ""}
        <button type="button" class="rl-ed-amend" data-ed-action="quote" data-quote="${e(q.id)}">${icon("pencil")}${t("直す")}</button></div></li>`).join("")}</ul>`
        : `<p class="rl-ed-muted">${t("心に残った一文を書き写しておくと、振り返りで「どの本の一節？」と出題されます。")}</p>`}
      <button type="button" class="btn sm" data-ed-action="quote">${ui().icon("plus",14)}${t("抜き書きを足す")}</button></section>`;
  }

  function details(book) {
    const sessions = orderedSessions(book);
    const next = book.status === "reading" && sessions.find(s => s.next)?.next;
    const progress = pageLabel(book);
    const timeline = sessions.map(s => `<li><div><time datetime="${e(s.date)}">${e(dateLabel(s.date))}</time>
      ${s.page != null ? `<span>${t("{page} ページまで", {page:s.page.toLocaleString(uiLocale())})}</span>` : ""}
      ${s.minutes ? `<span>${t("{n}分", {n:s.minutes})}</span>` : ""}</div>
      ${s.note ? `<p>${e(s.note)}</p>` : ""}
      ${s.next ? `<p class="rl-ed-history-next">${icon("bookmark")}${e(s.next)}</p>` : ""}
      <button type="button" class="rl-ed-amend" data-ed-action="edit-note" data-session="${e(s.id)}" aria-label="${t(s.note || s.next ? "{date} のメモを編集" : "{date} のメモを追加", {date:uiLocale() === "ja-JP" ? s.date : dateLabel(s.date)})}">${icon("pencil")}${t(s.note || s.next ? "メモを編集" : "メモを追加")}</button>
      </li>`).join("");
    return `${bookHeading(book)}
      ${progress ? `<div class="rl-ed-progress"><p><span>${t("読書の進み具合")}</span><strong>${e(progress)}</strong></p>
        ${book.totalPages ? `<progress value="${book.page}" max="${book.totalPages}" aria-label="${t("読書の進み具合")}"></progress>` : ""}</div>` : ""}
      ${next ? `<section class="rl-ed-mark"><h4>${icon("bookmark")}${t("次回のしおり")}</h4><p>${e(next)}</p></section>` : ""}
      ${book.intention ? `<section class="rl-ed-section"><h4>${t("読みたい理由")}</h4><p>${e(book.intention)}</p></section>` : ""}
      ${ReadingAfterword.detail(book)}
      ${book.status !== "queued" || book.quotes?.length ? quotesSection(book) : ""}
      <section class="rl-ed-section"><h4>${t("読書の記録")} <small>${t(sessions.length === 1 ? "1 件" : "{n} 件", {n:sessions.length})}</small></h4>
      ${sessions.length ? `<ol class="rl-ed-history">${timeline}</ol>` : `<p class="rl-ed-muted">${t("まだ読書の記録はありません。")}</p>`}</section>
      ${window.ReadingReception?.section(book) || ""}`;
  }

  function noteFields(session) {
    return `<label class="rl-ed-field rl-ed-reflection"><span>${icon("quote")}${t("読書メモ")} <small>${t("任意")}</small></span>
      <span class="rl-ed-prompt">${t(session ? "この日に読んだところを誰かに話すなら、どう伝えますか？" : "今日読んだところを誰かに話すなら、どう伝えますか？")}</span>
      <textarea ${session ? "data-ed-focus " : ""}name="note" rows="3" maxlength="6000" placeholder="${t("一言で十分です")}">${e(session?.note)}</textarea></label>
      <label class="rl-ed-field"><span>${icon("bookmark")}${t("次回のしおり")} <small>${t("任意")}</small></span><textarea name="next" rows="2" maxlength="1000" placeholder="${t("次に読む章や、確かめたい問い")}">${e(session?.next)}</textarea></label>`;
  }

  function logFields(book, session, minutes) {
    if (session) return `${bookHeading(book, true)}
      <div class="rl-ed-log-meta"><time datetime="${e(session.date)}">${icon("calendar")}${e(dateLabel(session.date))}</time>
      ${session.page == null ? "" : `<span>${t("{page} ページまで", {page:session.page.toLocaleString(uiLocale())})}</span>`}</div>${noteFields(session)}`;
    const today = ui().today();
    const next = orderedSessions(book).find(s => s.next)?.next;
    const pageHint = book.page ? tr("現在 {page} ページ", {page:book.page}) : tr("未入力でも可");
    return `${bookHeading(book, true)}${next ? `<div class="rl-ed-mark rl-ed-last"><h4>${icon("bookmark")}${t("前回のしおり")}</h4><p>${e(next)}</p></div>` : ""}
      <div class="rl-ed-field-trio"><label class="rl-ed-field"><span>${t("読んだ日")}</span><input name="date" type="date" required max="${today}" value="${today}"></label>
        <label class="rl-ed-field"><span>${t("到達ページ")}</span><span class="rl-ed-number"><input data-ed-focus type="number" name="page" inputmode="numeric" step="1" min="0" max="${book.totalPages ?? 999999}" placeholder="${e(pageHint)}"><span>${t("ページ")}</span></span></label>
        <label class="rl-ed-field"><span>${t("読んだ時間")}</span><span class="rl-ed-number"><input type="number" name="minutes" inputmode="numeric" step="1" min="1" max="1440" value="${e(minutes)}" placeholder="${t("任意")}"><span>${t("分")}</span></span></label></div>
      ${noteFields()}
      <div class="rl-ed-log-end"><label><input type="checkbox" name="finished">${t("この本を読了にする")}</label>
      <small data-ed-end-hint>${t("読んだ日だけでも記録できます。")}</small></div>`;
  }

  function quoteFields(book, quote) {
    return `${bookHeading(book, true)}
      <label class="rl-ed-field"><span>${icon("quote")}${t("心に残った一文")}</span>
        <textarea data-ed-focus name="text" rows="4" maxlength="1000" required placeholder="${t("本の言葉をそのまま書き写す")}">${e(quote?.text)}</textarea></label>
      <label class="rl-ed-field rl-ed-total"><span>${t("ページ")} <small>${t("任意")}</small></span><span class="rl-ed-number"><input name="page" type="number" inputmode="numeric" min="0" max="${book.totalPages ?? 999999}" step="1" value="${e(quote?.page)}"><span>${t("ページ")}</span></span></label>`;
  }

  function goalFields(state) {
    const days = new Intl.NumberFormat(uiLocale(), {style:"unit", unit:"day", unitDisplay:"long"});
    const choices = Array.from({length: 7}, (_, i) => {
      const day = i + 1;
      const unit = days.formatToParts(day).find(part => part.type === "unit").value;
      return `<label><input type="radio" name="goal" value="${day}"${state.goal === day ? " checked data-ed-focus" : ""}><span>${day}<small>${e(unit)}</small></span></label>`;
    }).join("");
    return `<fieldset class="rl-ed-choice rl-ed-goal"><legend>${t("一週間に何日、読書をしますか？")}</legend>
      <div>${choices}</div></fieldset><p class="rl-ed-muted">${t("1ページでも読んだ日を、目標の一日に数えます。無理のない日数から始めましょう。")}</p>`;
  }

  function footer(mode, book, quote) {
    if (mode === "clear-afterword") return `${button("edit-afterword", "戻る")}${button("erase-afterword","削除する","danger")}`;
    if (mode === "afterword" && ReadingAfterword.has(book)) {
      return `${button("edit-afterword","あとがきを編集","","pencil")}<span class="rl-ed-spacer"></span>${button("close","完了","primary")}`;
    }
    if (mode === "afterword" || mode === "edit-afterword") {
      const back = mode === "edit-afterword" ? button("afterword","戻る") : button("close","また今度");
      return `${back}<span class="rl-ed-spacer"></span>${submit("あとがきを保存")}`;
    }
    if (mode === "detail") {
      const pin = book.status === "queued" ? button("pin", book.upNext ? "次に読む印を外す" : "次に読む", "", "pin") : "";
      const read = book.status === "queued" ? button("start", "読み始める", "primary", "book-open")
        : book.status === "finished" ? button("start", "もう一度読む", "", "book-open") : "";
      const log = book.status !== "queued" ? button("log", "読書を記録", "primary", "pencil") : "";
      return `${button("edit", "本を編集", "", "pencil")}<span class="rl-ed-spacer"></span>${pin}${read}${log}`;
    }
    if (mode === "remove") return `${button("edit", "戻る")} ${button("delete", "削除する", "danger")}`;
    if (mode === "remove-quote") return `${button("quote", "戻る")} ${button("delete-quote", "削除する", "danger")}`;
    if (mode === "quote") {
      return `${quote ? button("remove-quote", "削除", "rl-ed-delete", "trash") : ""}<span class="rl-ed-spacer"></span>${button("detail", "戻る")}${submit("抜き書きを保存")}`;
    }
    const cancel = mode === "edit" || mode === "edit-note" ? button("detail", "戻る") : button("close", "キャンセル");
    const remove = mode === "edit" ? button("remove", "本棚から削除", "rl-ed-delete", "trash") : "";
    return `${remove}<span class="rl-ed-spacer"></span>${cancel}${submit({add:"本棚に追加", edit:"変更を保存", log:"記録を保存", goal:"目標を保存", "edit-note":"メモを保存"}[mode])}`;
  }

  function open(initialMode, initialBook, ctx) {
    if (document.querySelector("dialog.rl-editor[open]")) return;
    const opener = ctx.opener || document.activeElement;
    const dialog = document.createElement("dialog");
    dialog.className = "rl-editor";
    dialog.setAttribute("aria-labelledby", "rl-ed-title");
    let mode = initialMode;
    let book = initialBook;
    let writing = false;
    let dirty = false;
    let editDraft = null;
    let session = ctx.sessionId ? book?.sessions.find(s => s.id === ctx.sessionId) || null : null;
    let quote = null;
    // 本探しで選んだ候補・写真の表紙・表紙を外す指定（登録と編集で使う）。
    let found = [], pick = null, photo = "", dropCover = false;

    function focusEntry() {
      const target = dialog.querySelector("[data-ed-focus]") || dialog.querySelector("#rl-ed-title");
      target.focus({preventScroll:true});
    }

    function paintPreview() {
      const preview = dialog.querySelector("[data-ed-preview]");
      if (!preview) return;
      const form = dialog.querySelector("form");
      const draft = {...(book || {}), title:form.elements.title.value.trim() || tr("書名"), author:form.elements.author.value.trim(),
        color:form.elements.color.value || "pine", cover:dropCover ? 0 : book?.cover || 0};
      const remote = !photo && remoteCover(pick?.coverUrl);
      preview.innerHTML = photo || remote
        ? `<span class="rl-cover rl-cover-medium rl-cover-photo"><img src="${e(photo || remote)}" alt="" referrerpolicy="no-referrer"></span>`
        : ui().cover(draft, "medium");
      const drop = dialog.querySelector('[data-ed-action="drop-cover"]');
      if (drop) drop.hidden = !(photo || remote || (draft.cover && ui().covers[book?.id]));
    }

    function render(newMode) {
      mode = newMode;
      dirty = false;
      const [title, glyph] = modes[mode];
      let body;
      if (mode === "detail") body = details(book);
      else if (mode === "afterword" || mode === "edit-afterword") body = ReadingAfterword.render(book, mode === "edit-afterword", dateLabel);
      else if (mode === "clear-afterword") body = `<p>${t("「{book}」のあとがきと、もう一度開きたい場面を削除します。", {book:book.title})}</p>`;
      else if (mode === "log") body = logFields(book, null, ctx.minutes);
      else if (mode === "edit-note") body = logFields(book, session);
      else if (mode === "quote") body = quoteFields(book, quote);
      else if (mode === "remove-quote") body = `<p>${t("この抜き書きを削除します。")}</p><blockquote class="rl-ed-quote-preview">${e(quote?.text)}</blockquote>`;
      else if (mode === "goal") body = goalFields(ctx.state);
      else if (mode === "remove") body = `<p>${t("「{book}」を本棚から削除します。", {book:book.title})}${book.sessions.length ? " " + t(book.sessions.length === 1 ? "読書の記録 1 件も削除されます。" : "読書の記録 {n} 件も削除されます。", {n:book.sessions.length}) : ""}</p>`;
      else body = bookFields(mode === "edit" && editDraft ? editDraft : book);
      dialog.dataset.mode = mode;
      dialog.innerHTML = `<form class="rl-ed-form"><header><div>${icon(glyph)}<h2 id="rl-ed-title" tabindex="-1">${t(title)}</h2></div>
        <button type="button" class="icon-btn" aria-label="${t("閉じる")}" title="${t("閉じる")}" data-ed-action="close">${icon("x")}</button></header>
        <div class="rl-ed-scroll">${body}</div><p class="rl-ed-error" role="alert"></p><footer>${footer(mode, book, quote)}</footer></form>`;
      if (mode === "detail") window.ReadingReception?.bind(dialog, book);
      if (mode === "add" || mode === "edit") paintPreview();
      if (mode === "log" && ctx.minutes) ctx.minutes = null;   // タイマーの時間は最初の記録だけに入れる
      if (dialog.open) focusEntry();
    }

    function report(message) {
      dialog.querySelector("[role=alert]").textContent = message;
    }

    // steps: [[action, fields], ...] を順に保存する。途中で失敗したら、そこで止めて入力を残す。
    async function write(steps, after) {
      if (writing) return;
      writing = true;
      report("");
      const controls = [...dialog.querySelectorAll("button, input, textarea")];
      controls.forEach(control => { control.disabled = true; });
      dialog.setAttribute("aria-busy", "true");
      const [action, fields] = steps[0];
      try {
        let state;
        for (const [name, data] of steps) state = await ctx.save(name, data);
        if (!dialog.open) return;
        const key = fields.id || book?.id;
        book = state.books.find(item => item.id === key) || book;
        ctx.refresh();
        if (after) after(state);
        else if (action === "afterword" || (action === "log" && fields.finished)) {
          render(action === "afterword" && !ReadingAfterword.has(book) ? "detail" : "afterword");
        } else if (["edit", "start", "edit-note", "quote", "edit-quote", "remove-quote", "pin"].includes(action)) {
          render("detail");
        } else {
          dismiss();
        }
        const done = {add:"本棚に追加しました", edit:"本の情報を保存しました", "edit-note":"読書メモを保存しました", start:"読書中にしました",
          log:"読書を記録しました", goal:"週の目標を保存しました", remove:"本棚から削除しました", quote:"抜き書きを保存しました",
          "edit-quote":"抜き書きを保存しました", "remove-quote":"抜き書きを削除しました", pin:book?.upNext ? "次に読む本にしました" : "次に読む印を外しました",
          afterword:book?.afterword ? "あとがきを保存しました" : "あとがきを削除しました"}[action];
        if (done) DSUI.toast(tr(done));
      } catch (err) {
        if (dialog.open) {
          report(err.message || tr("保存できませんでした。もう一度お試しください。"));
          if (err.code === "READING_CONFLICT" && book) {
            // 最新の本で続ける。入力欄はそのまま残し、もう一度保存すれば反映される。
            book = ctx.state.books.find(item => item.id === book.id) || null;
            if (!book) dialog.querySelector("footer").remove();
          }
        }
      } finally {
        writing = false;
        dialog.removeAttribute("aria-busy");
        controls.forEach(control => { if (control.isConnected) control.disabled = false; });
      }
    }

    async function lookup() {
      const input = dialog.querySelector("[data-ed-lookup]");
      const results = dialog.querySelector("[data-ed-results]");
      const query = input?.value.trim();
      if (!query || !results) return;
      const trigger = dialog.querySelector('[data-ed-action="lookup"]');
      trigger.disabled = true;
      results.innerHTML = `<p class="rl-ed-muted">${t("探しています…")}</p>`;
      try {
        const data = await api("/api/reading-search?" + new URLSearchParams({q:query}));
        if (!results.isConnected) return;
        found = data.candidates || [];
        results.innerHTML = data.status !== "ok" ? `<p class="rl-ed-muted">${t("書誌の検索につながりませんでした。書名だけでも登録できます。")}</p>`
          : found.length ? `<ul>${found.map(candidateRow).join("")}</ul><p class="rl-ed-source">${t("出典 Open Library・openBD")}</p>`
          : `<p class="rl-ed-muted">${t("見つかりませんでした。ISBN（本の裏の978から始まる番号）だと見つかりやすくなります。")}</p>`;
      } catch (error) {
        if (results.isConnected) results.innerHTML = `<p class="rl-ed-muted">${e(error.message)}</p>`;
      } finally { trigger.disabled = false; }
    }

    function choose(index) {
      const item = found[index];
      if (!item) return;
      pick = item;
      photo = ""; dropCover = false;
      const form = dialog.querySelector("form").elements;
      form.title.value = item.title;
      if (item.author) form.author.value = item.author;
      if (item.totalPages) form.totalPages.value = item.totalPages;
      for (const key of ["isbn", "publisher", "published"]) if (item[key]) form[key].value = item[key];
      dialog.querySelector("details.rl-ed-more").open = true;
      dialog.querySelector("[data-ed-results]").innerHTML = `<p class="rl-ed-picked">${icon("check")}${t("「{title}」の情報を入れました。", {title:item.title})}</p>`;
      dirty = true;
      paintPreview();
      form.title.focus({preventScroll:true});
    }

    function bookPayload(data) {
      const text = name => (data.get(name) || "").trim();
      return {title:text("title"), author:text("author"), intention:text("intention"), isbn:text("isbn"),
        publisher:text("publisher"), published:text("published"), color:data.get("color") || "pine",
        totalPages:text("totalPages") === "" ? null : Number(text("totalPages")),
        ...(pick && pick.isbn === text("isbn").replace(/[^\dXx]/g, "") ? {pressReviews:pick.pressReviews || []} : {})};
    }

    dialog.onsubmit = event => {
      event.preventDefault();
      if (writing) return;
      const data = new FormData(event.target);
      if (mode === "edit-afterword" || (mode === "afterword" && !ReadingAfterword.has(book))) {
        const text = data.get("text").trim(), passage = data.get("passage").trim();
        if (!text && !passage) {
          if (ReadingAfterword.has(book)) render("clear-afterword");
          else report(tr("あとがきか、もう一度開きたい場面を書いてください。"));
          return;
        }
        return write([["afterword", {id:book.id, text, passage}]]);
      }
      if (mode === "goal") return write([["goal", {goal:Number(data.get("goal"))}]]);
      if (mode === "edit-note") return write([["edit-note", {
        id:book.id, sessionId:session.id, note:data.get("note").trim(), next:data.get("next").trim(),
      }]]);
      if (mode === "quote") {
        const fields = {id:book.id, text:data.get("text").trim(), page:data.get("page") === "" ? null : Number(data.get("page"))};
        if (!fields.text) { report(tr("書き写す一文を入れてください。")); return; }
        return write([quote ? ["edit-quote", {...fields, quoteId:quote.id}] : ["quote", fields]]);
      }
      if (mode === "log") return write([["log", {
        id:book.id, date:data.get("date"), page:data.get("page") === "" ? null : Number(data.get("page")),
        minutes:data.get("minutes") === "" ? null : Number(data.get("minutes")),
        note:data.get("note").trim(), next:data.get("next").trim(), finished:data.has("finished"),
      }]]);
      if (mode !== "edit" && mode !== "add") return;
      const fields = bookPayload(data);
      if (!fields.title) {
        report(tr("書名を入力してください。"));
        event.target.elements.title.focus();
        return;
      }
      const coverFields = photo ? {coverData:photo} : remoteCover(pick?.coverUrl) ? {coverUrl:pick.coverUrl} : null;
      if (mode === "add") return write([["add", {...fields, ...(coverFields || {})}]]);
      const steps = [["edit", {id:book.id, ...fields}]];
      if (coverFields) steps.push(["cover", {id:book.id, ...coverFields}]);
      else if (dropCover && book.cover) steps.push(["cover", {id:book.id, clear:true}]);
      write(steps);
    };
    dialog.onkeydown = event => {
      if (event.key === "Enter" && !event.isComposing && event.target.matches?.("[data-ed-lookup]")) {
        event.preventDefault();
        lookup();
      }
    };
    dialog.onchange = async event => {
      if (!event.target.matches("[data-ed-photo]")) return;
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file) return;
      try { photo = await shrink(file); dropCover = false; dirty = true; paintPreview(); }
      catch (error) { report(error.message || tr("写真を読み込めませんでした。")); }
    };
    dialog.oninput = event => {
      if (event.target.matches("[data-ed-lookup], [data-ed-photo]")) return;
      dirty = true;
      report("");
      if (["title", "author", "color"].includes(event.target.name)) paintPreview();
      if (event.target.name === "finished") {
        dialog.querySelector("[data-ed-end-hint]").textContent = event.target.checked && book.totalPages
          ? tr("しおりを最終の {page} ページに移します。", {page:book.totalPages}) : tr("読んだ日だけでも記録できます。");
      }
    };
    dialog.onclick = event => {
      if (writing) return;
      const target = event.target.closest("[data-ed-action], [data-ed-pick]");
      if (target?.dataset.edPick) { choose(Number(target.dataset.edPick)); return; }
      const action = target?.dataset.edAction;
      if (action === "close") dismiss();
      else if (action === "lookup") lookup();
      else if (action === "photo") dialog.querySelector("[data-ed-photo]")?.click();
      else if (action === "drop-cover") { photo = ""; pick = pick && {...pick, coverUrl:""}; dropCover = true; dirty = true; paintPreview(); }
      else if (action === "start") write([["start", {id:book.id}]]);
      else if (action === "pin") write([["pin", {id:book.id, upNext:!book.upNext}]]);
      else if (action === "delete") write([["remove", {id:book.id}]]);
      else if (action === "delete-quote") write([["remove-quote", {id:book.id, quoteId:quote.id}]]);
      else if (action === "erase-afterword") write([["afterword", {id:book.id, text:"", passage:""}]]);
      else if (action) {
        if (action === "edit-note") {
          session = book.sessions.find(item => item.id === target.closest("[data-session]").dataset.session);
          if (!session) return;
        }
        if (action === "quote" && mode !== "remove-quote") quote = book.quotes.find(item => item.id === target.dataset.quote) || null;
        if (action === "remove") editDraft = Object.fromEntries(new FormData(dialog.querySelector("form")));
        else if (mode !== "remove") editDraft = null;
        if (action === "edit" || action === "add") { found = []; pick = null; photo = ""; dropCover = false; }
        render(action);
      } else if (event.target === dialog && !dirty && outside(event)) dismiss();
    };
    function outside(event) {
      const r = dialog.getBoundingClientRect();
      return event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom;
    }
    const currentHash = location.hash;
    const leave = () => { if (location.hash !== currentHash) dismiss(); };
    function dismiss() {
      if (!dialog.isConnected) return;
      if (dialog.open) dialog.close();
      window.removeEventListener("hashchange", leave);
      dialog.remove();
      requestAnimationFrame(() => {
        if (location.hash !== currentHash || document.querySelector("dialog[open]")) return;
        if (opener?.isConnected) opener.focus({preventScroll:true});
        else document.querySelector(".rl-app button:not([disabled])")?.focus({preventScroll:true});
      });
    }
    dialog.oncancel = event => { event.preventDefault(); if (!writing) dismiss(); };
    dialog.addEventListener("close", dismiss, {once:true});
    window.addEventListener("hashchange", leave);
    document.body.append(dialog);
    render(mode);
    dialog.showModal();
    focusEntry();
    return dialog;
  }
  return {open};
})();
