/* 英会話パックの画面（#/english）。タブ: 話す・表現帳・動画・記録。データは /api/english（packs/english/server.py）。 */
(() => {
  "use strict";
  const {t: tr, esc} = DSUI;
  const id = "english";
  const UI = EnglishUI;
  const {icon} = UI;
  const tabs = {talk: ["mic", "話す"], phrases: ["phrases", "表現帳"], videos: ["video", "動画"], history: ["history", "記録"]};
  let tab = "talk", state = null, error = "", request = 0, openSession = "";

  function refresh() { if (route() === id) render(false); }
  function go(next) {
    EnglishPractice.stop();
    tab = next;
    history.replaceState(history.state, "", "#/" + id + (next === "talk" ? "" : "?tab=" + next));
    refresh();
    if (SERVED) load();   // チャットの /english が登録した動画・表現も出す
  }
  async function load() {
    const seq = ++request;
    try {
      const next = await api("/api/english");
      if (seq !== request) return;
      // 変わっていなければ描き直さない（入力中の文字を消さない）
      if (state && !error && next.revision === state.revision) return;
      state = next; error = "";
    } catch (e) {
      if (seq !== request) return;
      error = tr("英会話の記録を読み込めませんでした。 {error}", {error: e.message});
    }
    refresh();
  }
  async function save(action, fields = {}) {
    const result = await api("/api/english", {action, ...fields});
    ++request;
    state = result;
    return result;
  }
  const ctx = {get state() { return state; }, save, refresh, go};

  function head() {
    if (!state) return "";
    const s = UI.stats(state);
    const days = s.weekDays.map(d => `<span class="${d.on ? "on" : ""} ${d.future ? "future" : ""}" title="${esc(UI.shortDate(d.day))}"></span>`).join("");
    return `<div class="en-stats">
      <div class="en-week" aria-label="${esc(tr("今週話した日"))}">${days}</div>
      <span><b>${s.minutes}</b>${tr("分")}<small>${tr("今週")}</small></span>
      <span class="en-streak ${s.streak ? "lit" : ""}">${icon("flame", 15)}<b>${s.streak}</b>${tr("日連続")}</span>
      <span><b>${s.phrases}</b>${tr("表現")}</span>
      ${s.due ? `<button type="button" class="en-due" data-en-tab="phrases">${tr("復習 {0}件", {0: s.due})}</button>` : ""}
    </div>`;
  }

  function sessions() {
    const list = [...state.sessions].reverse();
    if (openSession) {
      const s = state.sessions.find(x => x.id === openSession);
      if (s) return `<button type="button" class="btn sm ghost en-back" data-en-action="close-session">← ${tr("記録の一覧")}</button>${EnglishTalk.review(s, {state})}`;
      openSession = "";
    }
    const set = state.settings;
    const voices = UI.voices();
    const current = UI.voice()?.name || "";
    return `<section class="en-card" aria-labelledby="en-hist-h">
        <header class="en-card-head"><h2 id="en-hist-h">${icon("history", 18)}${tr("これまでの会話")} <span class="en-count">${list.length}</span></h2></header>
        ${list.length ? `<ul class="en-sessions">${list.map(s => `<li><button type="button" data-en-session="${esc(s.id)}">
          <span class="en-tag">${UI.shortDate(s.date)}</span>
          <b>${esc(s.topic || tr(UI.MODES[s.mode] || "会話"))}</b>
          <span class="en-sub">${tr(UI.MODES[s.mode] || "")} · ${tr("{0}分", {0: Math.round(s.minutes)})} · ${tr("{0}往復", {0: s.turns.filter(t => t.role === "me").length})}${s.review ? "" : ` · ${tr("振り返りなし")}`}</span>
          <span class="en-sum">${esc(s.review?.summary || "")}</span></button></li>`).join("")}</ul>`
          : DSUI.empty({title: tr("まだ会話がありません"), body: tr("話すと、ここに会話と振り返りが残ります。"), icon: false})}
      </section>
      <section class="en-card" aria-labelledby="en-set-h">
        <header class="en-card-head"><h2 id="en-set-h">${tr("設定")}</h2></header>
        <div class="en-settings">
          <label class="en-field"><span>${tr("レベル（AI の話し方の目安）")}</span>
            <select class="input" data-en-set="level">${[["A2", "A2 ゆっくり・やさしく"], ["B1", "B1 日常の話題なら話せる"], ["B2", "B2 仕事の話もだいたい話せる"], ["C1", "C1 込み入った話もできる"]]
              .map(([v, l]) => `<option value="${v}" ${set.level === v ? "selected" : ""}>${esc(tr(l))}</option>`).join("")}</select></label>
          <label class="en-field"><span>${tr("1回の目安")}</span>
            <select class="input" data-en-set="goalMinutes">${[5, 10, 15, 20, 30].map(n => `<option value="${n}" ${set.goalMinutes === n ? "selected" : ""}>${tr("{0}分", {0: n})}</option>`).join("")}</select></label>
          <label class="en-field wide"><span>${tr("興味のあること（話題と動画選びに使います）")}</span>
            <input class="input" data-en-set="interests" maxlength="300" value="${esc(set.interests)}" placeholder="${esc(tr("例: クラウド、AI、旅行、料理、サッカー"))}"></label>
          <label class="en-field"><span>${tr("AI の声")}</span>
            <select class="input" data-en-voice>${voices.length ? voices.map(v => `<option value="${esc(v.name)}" ${v.name === current ? "selected" : ""}>${esc(v.name)} (${esc(v.lang)})</option>`).join("")
              : `<option>${esc(tr("使える英語の声がありません"))}</option>`}</select></label>
          <label class="en-field"><span>${tr("話す速さ")}</span>
            <select class="input" data-en-rate>${[[0.8, "ゆっくり"], [0.9, "少しゆっくり"], [1, "ふつう"], [1.1, "少し速く"]]
              .map(([v, l]) => `<option value="${v}" ${UI.rate() === v ? "selected" : ""}>${esc(tr(l))}</option>`).join("")}</select></label>
          <label class="en-field"><span>${tr("話し終えてから送るまで")}</span>
            <select class="input" data-en-pause>${[[1.5, "1.5秒（短め）"], [2.5, "2.5秒"], [4, "4秒（考えながら話す）"]]
              .map(([v, l]) => `<option value="${v}" ${(Number(UI.prefs().pause) || 2.5) === v ? "selected" : ""}>${esc(tr(l))}</option>`).join("")}</select></label>
          <button type="button" class="btn sm en-try" data-en-speak="Hi! How was your weekend? Did you do anything fun?">${icon("speaker", 14)}${tr("声を試す")}</button>
        </div>
        <p class="en-note">${tr("声の聞き取りは Chrome・Edge の音声認識を使います（音声は Google などの認識サーバーに送られます）。AI の声はこの PC の読み上げです。macOS は「システム設定 › アクセシビリティ › 読み上げコンテンツ」で高品質な声を足せます。")}</p>
      </section>`;
  }

  function body() {
    if (tab === "phrases") return EnglishPhrases.html(state);
    if (tab === "videos") return EnglishVideos.html(state);
    if (tab === "history") return sessions();
    return EnglishTalk.html(ctx);
  }

  function view() {
    const requested = new URLSearchParams(location.hash.split("?")[1]).get("tab");
    tab = Object.hasOwn(tabs, requested) ? requested : "talk";
    const notice = !SERVED ? tr("英会話は編集サーバーで開きます。") : error;
    return `<div class="en-app">
      ${head()}
      <nav class="en-tabs" aria-label="${esc(tr("英会話の画面"))}">${Object.entries(tabs).map(([key, [symbol, label]]) =>
        `<button type="button" data-en-tab="${key}" aria-current="${key === tab ? "page" : "false"}">${icon(symbol, 17)}${tr(label)}</button>`).join("")}</nav>
      ${notice ? `<div class="en-alert" role="alert">${esc(notice)} ${SERVED ? `<button type="button" class="btn sm" data-en-action="retry">${tr("読み直す")}</button>` : ""}</div>` : ""}
      ${state ? `<div class="en-body">${body()}</div>` : !notice ? `<p class="en-empty" role="status">${tr("開いています…")}</p>` : ""}
    </div>`;
  }

  async function setSetting(key, value) {
    try { await save("settings", {[key]: value}); refresh(); DSUI.toast(tr("保存しました")); } catch (e) { DSUI.toast(e.message, {kind: "err"}); }
  }

  function bind({el, quiet}) {
    const root = el.querySelector(".en-app");
    if (!root) return;
    root.onclick = async event => {
      const button = event.target.closest("button");
      if (!button || button.disabled) return;
      if (button.dataset.enTab) { go(button.dataset.enTab); return; }
      if (button.dataset.enSpeak) { UI.speak(button.dataset.enSpeak); return; }
      if (button.dataset.enMode) { EnglishTalk.mode(button.dataset.enMode); return; }
      if (button.dataset.enSession) { openSession = button.dataset.enSession; refresh(); return; }
      if (!state) { if (button.dataset.enAction === "retry") load(); return; }
      if (await EnglishPhrases.click(button, ctx) || await EnglishVideos.click(button, ctx) || await EnglishPractice.click(button, ctx)) return;
      const action = button.dataset.enAction;
      if (!action) return;
      if (action === "retry") return load();
      if (action === "close-session") { openSession = ""; refresh(); return; }
      if (action === "review-again") {
        button.disabled = true;
        DSUI.toast(tr("振り返りを作っています…"));
        try { const r = await save("review-again", {id: button.dataset.id}); refresh(); if (r.added) DSUI.toast(tr("表現帳に {0}個入れました", {0: r.added})); }
        catch (e) { button.disabled = false; DSUI.toast(e.message, {kind: "err"}); }
        return;
      }
      if (["more", "phrase-add"].includes(action)) return EnglishPhrases.act(action, button, ctx);
      if (["find-videos", "add-video"].includes(action)) return EnglishVideos.act(action, button, ctx);
      return EnglishTalk.act(action, button);
    };
    root.querySelectorAll("[data-en-set]").forEach(input => input.addEventListener("change", () => {
      const key = input.dataset.enSet;
      setSetting(key, key === "goalMinutes" ? Number(input.value) : input.value);
    }));
    root.querySelector("[data-en-voice]")?.addEventListener("change", e => UI.setPref("voice", e.target.value));
    root.querySelector("[data-en-rate]")?.addEventListener("change", e => UI.setPref("rate", Number(e.target.value)));
    root.querySelector("[data-en-pause]")?.addEventListener("change", e => UI.setPref("pause", Number(e.target.value)));
    if (state && tab === "talk") EnglishTalk.bind(root, ctx);
    if (state && tab === "phrases") EnglishPhrases.bind(root, ctx);
    if (!quiet && SERVED) load();
  }
  // 声の一覧は少し遅れて届くので、届いたら設定を描き直す
  window.speechSynthesis?.addEventListener?.("voiceschanged", () => { if (tab === "history") refresh(); });

  packView({route: id, title: "英会話", icon: '<svg viewBox="0 0 24 24"><path d="M4 5h11a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H9l-4 3v-3H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z"/><path d="M17 9h3a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-1v3l-4-3h-3"/></svg>', group: "record", render: view});
  VIEW_AFTER[id] = bind;
})();
