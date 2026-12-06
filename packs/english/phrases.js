/* 英会話の「表現帳」: 会話・動画で集めた表現を、日本語から英語を思い出す形で復習する（1→3→7→21→60日）。 */
(() => {
  "use strict";
  const {t: tr, esc} = DSUI;
  const UI = EnglishUI;
  const {icon} = UI;
  const DAILY = 5;
  let extra = 0, shown = {}, query = "", removing = "";

  function queue(state) {
    const day = UI.today();
    const done = state.phrases.filter(p => p.recall?.last === day).length;
    const due = state.phrases.filter(p => p.recall?.due && p.recall.due <= day && p.recall.last !== day)
      .sort((a, b) => a.recall.due.localeCompare(b.recall.due) || a.addedOn.localeCompare(b.addedOn));
    return {items: due.slice(0, Math.max(0, DAILY + extra - done)), waiting: due.length, done};
  }

  // 声で答えたら（聞き取りと比べた結果が出たら）答えを開く。9割以上合っていれば「言えた」をすすめる
  function card(p) {
    const k = "quiz:" + p.id, said = EnglishPractice.done(k);
    const open = shown[p.id] || !!said?.heard;   // 何も聞き取れなかったら、答えは開かずにもう一度
    const good = said ? said.heard && said.score >= 0.9 : true;
    return `<article class="en-quiz ${open ? "open" : ""}">
      <p class="en-quiz-ja">${esc(p.ja || tr("（意味なし）"))}</p>
      ${open ? `<p class="en-quiz-en" lang="en">${esc(p.en)} <button type="button" class="en-mini" data-en-speak="${esc(p.en)}" aria-label="${esc(tr("聞く"))}">${icon("speaker", 14)}</button></p>
        ${p.example ? `<p class="en-quiz-ex" lang="en">${esc(p.example)}</p>` : ""}
        ${EnglishPractice.result(k)}
        <div class="en-quiz-foot"><button type="button" class="btn ${good ? "" : "primary"}" data-en-recall="${esc(p.id)}" data-ok="0">${tr("まだ")}</button>
          <button type="button" class="btn ${good ? "primary" : ""}" data-en-recall="${esc(p.id)}" data-ok="1">${icon("check", 15)}${tr("言えた")}</button></div>`
      : `<p class="en-note">${tr("英語で言ってみてから、答えを見てください。")}</p>
        ${EnglishPractice.result(k)}
        <div class="en-quiz-foot">${EnglishPractice.tryButton(k, p.en, tr("声で答える"))}
          <button type="button" class="btn" data-en-reveal="${esc(p.id)}">${tr("答えを見る")}</button></div>`}
      <span class="en-quiz-src">${esc(p.source || "")}</span>
    </article>`;
  }

  function html(state) {
    const q = queue(state);
    const review = q.items.length ? `<div class="en-quiz-grid">${q.items.map(card).join("")}</div>`
      : q.waiting ? DSUI.empty({title: tr("今日の分は終わりました（残り {0}件は明日以降に）。", {0: q.waiting}), icon: "check",
          button: {label: tr("もう少し復習する"), primary: false, data: {enAction: "more"}}})
      : DSUI.empty(state.phrases.length ? {title: tr("今日の復習はありません。"), icon: "check"} : {title: tr("まだ表現がありません"), body: tr("会話を振り返ると、ここに覚えたい表現が届きます。")});
    const needle = query.toLowerCase();
    const list = state.phrases.filter(p => !needle || (p.en + " " + p.ja + " " + (p.example || "")).toLowerCase().includes(needle))
      .slice().reverse();
    const next = p => !p.recall?.due ? tr("覚えた") : p.recall.due <= UI.today() ? tr("今日") : UI.shortDate(p.recall.due);
    return `<section class="en-card" aria-labelledby="en-due-h">
        <header class="en-card-head"><h2 id="en-due-h">${icon("phrases", 18)}${tr("今日の復習")}</h2>
          <span class="en-sub">${q.done ? tr("今日 {0}個復習しました", {0: q.done}) : ""}</span></header>
        ${review}
      </section>
      <section class="en-card" aria-labelledby="en-book-h">
        <header class="en-card-head"><h2 id="en-book-h">${tr("表現帳")} <span class="en-count">${state.phrases.length}</span></h2>
          <input class="input en-search" type="search" data-en-q value="${esc(query)}" placeholder="${esc(tr("探す"))}" aria-label="${esc(tr("表現を探す"))}"></header>
        <div class="en-add" role="group" aria-label="${esc(tr("表現を足す"))}">
          <input class="input" data-en-new-en maxlength="160" placeholder="${esc(tr("英語の表現（例: That makes sense.）"))}" lang="en">
          <input class="input" data-en-new-ja maxlength="160" placeholder="${esc(tr("日本語の意味"))}">
          <button type="button" class="btn" data-en-action="phrase-add">${icon("plus", 15)}${tr("足す")}</button>
        </div>
        ${list.length ? `<ul class="en-book">${list.map(p => `<li>
          <div><b lang="en">${esc(p.en)}</b> <button type="button" class="en-mini" data-en-speak="${esc(p.en)}" aria-label="${esc(tr("聞く"))}">${icon("speaker", 14)}</button>
            <span>${esc(p.ja)}</span>${p.example ? `<i lang="en">${esc(p.example)}</i>` : ""}</div>
          <span class="en-book-meta">${esc(p.source || "")}<br>${tr("次の復習")}: ${next(p)}</span>
          <button type="button" class="en-mini ${removing === p.id ? "danger" : ""}" data-en-remove="${esc(p.id)}"
            aria-label="${esc(tr("消す"))}" title="${esc(removing === p.id ? tr("もう一度押すと消します") : tr("消す"))}">${removing === p.id ? tr("消す？") : icon("x", 14)}</button></li>`).join("")}</ul>`
          : DSUI.empty(query ? {title: tr("見つかりません"), icon: "search"} : {title: tr("まだ表現がありません"), icon: false})}
      </section>`;
  }

  function bind(root, ctx) {
    root.querySelector("[data-en-q]")?.addEventListener("input", e => {
      query = e.target.value; const pos = e.target.selectionStart;
      ctx.refresh();
      const el = document.querySelector("[data-en-q]"); el?.focus(); el?.setSelectionRange(pos, pos);
    });
    root.querySelectorAll("[data-en-new-en], [data-en-new-ja]").forEach(el => el.addEventListener("keydown", e => {
      if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); act("phrase-add", null, ctx); }
    }));
  }

  async function click(button, ctx) {
    if (button.dataset.enReveal) { shown[button.dataset.enReveal] = true; ctx.refresh(); return true; }
    if (button.dataset.enRecall) {
      const id = button.dataset.enRecall, ok = button.dataset.ok === "1";
      button.disabled = true;
      EnglishPractice.stop();
      try { await ctx.save("recall", {id, remembered: ok}); delete shown[id]; EnglishPractice.clear("quiz:" + id); ctx.refresh(); }
      catch (e) { button.disabled = false; DSUI.toast(e.message, {kind: "err"}); }
      return true;
    }
    if (button.dataset.enRemove) {
      const id = button.dataset.enRemove;
      if (removing !== id) { removing = id; ctx.refresh(); setTimeout(() => { if (removing === id) { removing = ""; ctx.refresh(); } }, 4000); return true; }
      removing = "";
      try { await ctx.save("phrase-remove", {id}); ctx.refresh(); DSUI.toast(tr("表現を消しました")); } catch (e) { DSUI.toast(e.message, {kind: "err"}); }
      return true;
    }
    return false;
  }

  async function act(action, button, ctx) {
    if (action === "more") { extra += DAILY; ctx.refresh(); return; }
    if (action === "phrase-add") {
      const en = document.querySelector("[data-en-new-en]"), ja = document.querySelector("[data-en-new-ja]");
      if (!en?.value.trim()) { en?.focus(); return; }
      try {
        await ctx.save("phrase-add", {en: en.value, ja: ja?.value || "", source: tr("自分で追加")});
        ctx.refresh(); DSUI.toast(tr("表現帳に足しました"));
        document.querySelector("[data-en-new-en]")?.focus();
      } catch (e) { DSUI.toast(e.message, {kind: "err"}); }
    }
  }
  window.EnglishPhrases = {html, bind, click, act, queue};
})();
