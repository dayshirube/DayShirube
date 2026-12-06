/* 英会話の「話す」: 場面を選んで AI と声で話し、終えたら振り返り（言い直し・覚えたい表現）を受け取る。
 * 会話の途中は画面の中だけに持ち、「終えて振り返る」でまとめてサーバーに送る（tasks.py english の finish）。 */
(() => {
  "use strict";
  const {t: tr, esc} = DSUI;
  const UI = EnglishUI;
  const {icon} = UI;
  // 話し終えてから自動で送るまで（ミリ秒）。考えながら話す間で切れないよう、既定は 2.5 秒（「記録」→「設定」で変えられる）
  const silenceMs = () => (Number(UI.prefs().pause) || 2.5) * 1000;
  const T = {phase: "setup", mode: "chat", topic: "", videoId: "", turns: [], started: 0, waiting: false,
    listening: false, lang: "en-US", final: "", interim: "", handsFree: UI.prefs().handsFree !== false, error: "", sessionId: "", showJa: {},
    targets: [], practice: UI.prefs().practice !== false};
  let rec = null, silence = 0, clock = 0, ctx = null;

  const PLACE = {chat: "例: 週末にしたこと／最近ハマっていること", work: "例: 明日の定例で進捗を報告する／障害の説明",
    video: "", free: "話したいこと（例: 好きな映画、転職の相談）"};
  const elapsed = () => T.started ? (Date.now() - T.started) / 60000 : 0;
  const fmt = min => { const s = Math.floor(min * 60); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
  const goal = () => ctx?.state?.settings?.goalMinutes || 10;
  const paint = () => ctx?.refresh();
  // ---- 途中の会話をブラウザに残す（再読み込み・タブを閉じても続きから話せる。振り返りを作れたら消す） ----
  const DRAFT = "english-draft";
  function keepDraft() {
    if (T.phase !== "talking" || !T.turns.some(t => t.role === "me")) return;
    try {
      localStorage.setItem(DRAFT, JSON.stringify({mode: T.mode, topic: T.topic, videoId: T.videoId, minutes: elapsed(), targets: T.targets,
        savedOn: UI.today(), turns: T.turns.map(({role, text, ja, hint}) => ({role, text, ja, hint}))}));
    } catch {}
  }
  function draft() {
    try {
      const d = JSON.parse(localStorage.getItem(DRAFT) || "null");
      return d && Array.isArray(d.turns) && d.turns.some(t => t?.role === "me") ? d : null;
    } catch { return null; }
  }
  const dropDraft = () => { try { localStorage.removeItem(DRAFT); } catch {} };

  // 使ってみる表現を、自分の発言で使えたか（目安。振り返りで AI が確かめる）
  const usedNow = t => { const k = EnglishPractice.key(t.en); return !!k && T.turns.some(m => m.role === "me" && ` ${EnglishPractice.key(m.text)} `.includes(` ${k} `)); };
  function targetsBar() {
    const f = ctx?.state?.focus;
    const focus = f ? `<span class="en-target focus" title="${esc(tr(f.tip || ""))}">${icon("spark", 13)}${tr("意識すること")}: <b>${esc(tr(f.label))}</b></span>` : "";
    if (!T.targets.length) return focus ? `<div class="en-targets">${focus}</div>` : "";
    return `<div class="en-targets" aria-label="${esc(tr("使ってみる表現"))}">${focus}<span class="en-targets-h">${tr("使ってみる表現")}</span>
      ${T.targets.map(t => { const used = usedNow(t); return `<span class="en-target ${used ? "used" : ""}" title="${esc(t.ja || "")}">
        ${used ? icon("check", 13) : ""}<b lang="en">${esc(t.en)}</b>${t.ja ? `<small>${esc(t.ja)}</small>` : ""}</span>`; }).join("")}</div>`;
  }

  // 聞いている途中の吹き出し（確定した文 ＋ 薄い字の途中の文。まだ何も無ければ …）
  const liveText = () => `${esc(T.final)} <i>${esc(T.interim || (T.final ? "" : "…"))}</i>`;

  // ---- 画面 ----
  function setup(state) {
    const watched = state.videos.filter(v => v.status === "watched");
    const modes = Object.entries(UI.MODES).map(([k, label]) => `<button type="button" class="en-mode" data-en-mode="${k}" aria-pressed="${k === T.mode}"
      ${k === "video" && !watched.length ? `disabled title="${esc(tr("見た動画があると選べます"))}"` : ""}>${tr(label)}</button>`).join("");
    const videoPick = T.mode === "video" ? `<label class="en-field"><span>${tr("どの動画について話す？")}</span>
      <select class="input" data-en-video>${watched.map(v => `<option value="${esc(v.id)}" ${v.id === T.videoId ? "selected" : ""}>${esc(v.title)}</option>`).join("")}</select></label>` : "";
    const d = draft();
    const resume = d ? `<div class="en-resume" role="group" aria-label="${esc(tr("途中の会話"))}">
      <p>${tr("途中の会話があります（{0} · {1}往復）", {0: `${UI.shortDate(d.savedOn)} ${esc(tr(UI.MODES[d.mode] || "会話"))}${d.topic ? ` · ${esc(d.topic)}` : ""}`, 1: d.turns.filter(t => t.role === "me").length})}</p>
      <button type="button" class="btn sm primary" data-en-action="resume">${tr("続きから話す")}</button>
      <button type="button" class="btn sm" data-en-action="resume-finish">${tr("振り返る")}</button>
      <button type="button" class="btn sm ghost" data-en-action="drop-draft">${tr("捨てる")}</button></div>` : "";
    const learning = state.phrases.some(p => p.recall?.due);
    const practice = learning ? `<label class="en-switch"><input type="checkbox" data-en-practice ${T.practice ? "checked" : ""}> ${tr("表現帳から3つ使ってみる")}</label>` : "";
    const support = !UI.canListen ? `<p class="en-note">${tr("このブラウザは音声入力に対応していません。Chrome か Edge で開くと声で話せます（文字でも話せます）。")}</p>` : "";
    const f = state.focus;
    const focus = f ? `<div class="en-focus">${icon("spark", 15)}<div><p><span>${tr("今日意識すること")}</span> <b>${esc(tr(f.label))}</b> ${f.tip ? `<span class="en-focus-tip">${esc(tr(f.tip))}</span>` : ""}</p>
      <small>${tr("最近の{0}回の会話で言い直し {1}回", {0: f.sessions, 1: f.count})}${f.example?.natural ? ` · <span lang="en"><s>${esc(f.example.said)}</s> → ${esc(f.example.natural)}</span>` : ""}</small></div></div>` : "";
    return `<section class="en-card en-setup" aria-labelledby="en-setup-h">
      <h2 id="en-setup-h">${tr("今日は何を話しますか？")}</h2>${resume}${focus}
      <div class="en-modes" role="group" aria-label="${esc(tr("場面"))}">${modes}</div>
      ${videoPick}
      ${T.mode !== "video" ? `<label class="en-field"><span>${tr("話題（空でも AI が選びます）")}</span>
        <input class="input" data-en-topic value="${esc(T.topic)}" maxlength="200" placeholder="${esc(tr(PLACE[T.mode]))}"></label>` : ""}
      <div class="en-setup-foot">
        <button type="button" class="btn primary en-start" data-en-action="start">${icon("mic", 17)}${tr("{0}分話す", {0: goal()})}</button>
        <label class="en-switch"><input type="checkbox" data-en-handsfree ${T.handsFree ? "checked" : ""}> ${tr("ハンズフリー（AI が話し終えたら自動で聞く）")}</label>
        ${practice}
      </div>${support}
    </section>`;
  }

  function bubble(t, i) {
    if (t.role === "me") return `<div class="en-msg me"><p>${esc(t.text)}</p></div>`;
    const ja = T.showJa[i];
    return `<div class="en-msg ai"><p lang="en">${esc(t.text)}</p>
      ${ja && t.ja ? `<p class="en-ja">${esc(t.ja)}</p>` : ""}
      <div class="en-msg-tools">
        <button type="button" class="en-mini" data-en-action="say" data-i="${i}" aria-label="${esc(tr("もう一度聞く"))}">${icon("speaker", 15)}</button>
        ${t.ja ? `<button type="button" class="en-mini" data-en-action="ja" data-i="${i}" aria-pressed="${!!ja}">${tr("訳")}</button>` : ""}
      </div></div>`;
  }

  function talking() {
    const last = [...T.turns].reverse().find(t => t.role === "ai");
    const over = elapsed() >= goal();
    const live = T.listening ? `<div class="en-msg me live" data-en-live><p>${liveText()}</p></div>` : "";
    const ja = T.lang === "ja-JP";
    const status = T.waiting ? tr("考えています…") : T.listening ? (ja ? tr("日本語で聞いています。言いたいことを日本語で話してください") : tr("聞いています。話し終えると自動で送ります")) : "";
    return `<section class="en-card en-talk" aria-label="${esc(tr("会話"))}">
      <header class="en-talk-head">
        <span class="en-tag">${tr(UI.MODES[T.mode])}${T.topic ? ` · ${esc(T.topic)}` : ""}</span>
        <span class="en-clock ${over ? "over" : ""}" data-en-clock>${fmt(elapsed())} / ${goal()}:00</span>
        <button type="button" class="btn sm" data-en-action="finish" ${T.turns.some(t => t.role === "me") ? "" : "disabled"}>${tr("終えて振り返る")}</button>
      </header>
      ${targetsBar()}
      <div class="en-goal-reached" data-en-goal ${over ? "" : "hidden"}>${icon("check", 15)}${tr("{0}分たちました。区切りのいいところで「終えて振り返る」を押してください", {0: goal()})}</div>
      <div class="en-log" data-en-log aria-live="polite">${T.turns.map(bubble).join("")}${live}
        ${T.waiting ? `<div class="en-msg ai wait"><span></span><span></span><span></span></div>` : ""}</div>
      ${last?.hint && !T.waiting ? `<details class="en-hint"><summary>${tr("返し方のヒント")}</summary><p lang="en">${esc(last.hint)}</p></details>` : ""}
      ${T.error ? `<p class="en-error" role="alert">${esc(T.error)}</p>` : ""}
      <div class="en-input">
        <button type="button" class="en-mic ${T.listening && !ja ? "on" : ""}" data-en-action="mic" ${T.waiting || !UI.canListen ? "disabled" : ""}
          aria-pressed="${T.listening && !ja}" aria-label="${esc(T.listening && !ja ? tr("聞くのをやめる") : tr("話す"))}" title="${esc(tr("話す（Space）"))}">${icon(T.listening && !ja ? "stop" : "mic", 22)}</button>
        <button type="button" class="btn sm en-mic-ja ${T.listening && ja ? "on" : ""}" data-en-action="mic-ja" ${T.waiting || !UI.canListen ? "disabled" : ""}
          aria-pressed="${T.listening && ja}" title="${esc(tr("言い方が分からないとき、日本語で話すと英語の言い方を教えます"))}">${T.listening && ja ? tr("止める") : tr("日本語で")}</button>
        <textarea class="input" rows="1" data-en-text placeholder="${esc(tr("文字で話す（Enter で送る）。日本語で「〜って何て言う？」も OK"))}" ${T.waiting ? "disabled" : ""}></textarea>
        <button type="button" class="btn icon" data-en-action="send" aria-label="${esc(tr("送る"))}" ${T.waiting ? "disabled" : ""}>${icon("send", 17)}</button>
      </div>
      <p class="en-status" role="status">${esc(status)}</p>
    </section>`;
  }

  function review(session, {fresh = false, state = ctx?.state} = {}) {
    const r = session.review;
    const transcript = `<details class="en-transcript"><summary>${tr("会話の全文（{0}往復）", {0: session.turns.filter(t => t.role === "me").length})}</summary>
      ${session.turns.map(t => `<p class="${t.role}"><b>${t.role === "me" ? "You" : "AI"}</b> <span lang="en">${esc(t.text)}</span></p>`).join("")}</details>`;
    if (!r) return `<section class="en-card en-review"><h2>${tr("振り返りを作れませんでした")}</h2>
      <p class="en-note">${esc(session.reviewError || tr("AI の返事が届きませんでした。会話は残っています。"))}</p>
      <button type="button" class="btn" data-en-action="review-again" data-id="${esc(session.id)}">${tr("振り返りを作り直す")}</button>${transcript}</section>`;
    return `<section class="en-card en-review" aria-labelledby="en-review-h">
      <header class="en-review-head"><div><span class="en-tag">${UI.shortDate(session.date)} · ${tr(UI.MODES[session.mode] || "会話")} · ${tr("{0}分", {0: Math.round(session.minutes)})}</span>
        <h2 id="en-review-h">${fresh ? tr("おつかれさまでした！") : tr("会話の振り返り")}</h2></div>
        ${fresh ? `<button type="button" class="btn primary" data-en-action="again">${icon("mic", 16)}${tr("もう一度話す")}</button>` : ""}</header>
      ${r.summary ? `<p class="en-summary">${esc(r.summary)}</p>` : ""}
      ${session.focus ? (() => { const n = r.better.filter(b => b.kind === session.focus).length; return `<p class="en-focus-result ${n ? "" : "good"}">
        ${icon(n ? "spark" : "check", 15)}${tr("意識したこと")}: <b>${esc(tr(UI.KINDS[session.focus] || ""))}</b> — ${n ? tr("今回の言い直し {0}件", {0: n}) : tr("今回は言い直しなし")}</p>`; })() : ""}
      ${r.good.length ? `<h3 class="en-h">${icon("check", 15)}${tr("よかったところ")}</h3><ul class="en-good">${r.good.map(g => `<li>${esc(g)}</li>`).join("")}</ul>` : ""}
      ${r.targets?.length ? `<h3 class="en-h">${icon("phrases", 15)}${tr("使ってみる表現")}</h3><ul class="en-used">${r.targets.map(t => `<li class="${t.used ? "used" : ""}">
        ${t.used ? icon("check", 14) : `<span class="en-dot"></span>`}<b lang="en">${esc(t.en)}</b><span>${t.used ? tr("使えた") : tr("次の会話でも")}</span></li>`).join("")}</ul>` : ""}
      ${r.better.length ? `<h3 class="en-h">${icon("spark", 15)}${tr("こう言うと自然")}</h3>
        <p class="en-note">${tr("聞いてから「言ってみる」で声に出すと、聞き取りと比べます。")}</p>
        <ol class="en-better">${r.better.map((b, i) => EnglishPractice.item(b, `${session.id}:${i}`, {state, date: session.date})).join("")}</ol>` : ""}
      ${r.phrases.length ? `<h3 class="en-h">${icon("phrases", 15)}${tr("表現帳に入れた表現")}</h3><ul class="en-phrase-list">${r.phrases.map(p => `<li>
        <b lang="en">${esc(p.en)}</b> <button type="button" class="en-mini" data-en-speak="${esc(p.en)}" aria-label="${esc(tr("聞く"))}">${icon("speaker", 14)}</button>
        <span>${esc(p.ja)}</span>${p.example ? `<i lang="en">${esc(p.example)}</i>` : ""}</li>`).join("")}</ul>
        <p class="en-note">${tr("明日から表現帳の「今日の復習」に出てきます。")}</p>` : ""}
      ${transcript}
    </section>`;
  }

  function html(c) {
    ctx = c;
    if (T.phase === "reviewing") return `<section class="en-card en-wait" role="status"><div class="en-spinner"></div>
      <h2>${tr("振り返りを作っています…")}</h2><p class="en-note">${tr("言い直しと覚えたい表現をまとめています（30秒ほど）。")}</p></section>`;
    if (T.phase === "done") {
      const s = c.state.sessions.find(x => x.id === T.sessionId);
      if (s) return review(s, {fresh: true});
      T.phase = "setup";
    }
    return T.phase === "talking" ? talking() : setup(c.state);
  }

  // ---- 会話の動き ----
  function scrollLog() { const log = document.querySelector("[data-en-log]"); if (log) log.scrollTop = log.scrollHeight; }
  function stopListen() { clearTimeout(silence); rec?.stop(); rec = null; T.listening = false; T.final = T.interim = ""; }
  function halt() { stopListen(); UI.hush(); clearInterval(clock); clock = 0; }

  function paintLive() {
    const el = document.querySelector("[data-en-live] p");
    if (el) { el.innerHTML = liveText(); scrollLog(); }
  }
  function startListen(lang = "en-US") {
    if (T.listening || T.waiting || T.phase !== "talking") return;
    UI.hush();
    T.error = ""; T.final = T.interim = ""; T.lang = lang;
    rec = UI.listen({lang,
      onText(final, interim) {
        T.final = final; T.interim = interim; paintLive();
        clearTimeout(silence);
        if (final && !interim) silence = setTimeout(() => { const text = T.final; stopListen(); send(text); }, silenceMs());
      },
      onError(message) { T.error = message; stopListen(); paint(); },
      onEnd() { if (T.listening) { T.listening = false; paint(); } },
    });
    T.listening = !!rec;
    paint(); scrollLog();
  }

  async function ai() {
    T.waiting = true; T.error = ""; paint(); scrollLog();
    try {
      const res = await api("/api/english", {action: "talk", mode: T.mode, topic: T.topic, videoId: T.videoId || undefined,
        practice: T.practice, targets: T.targets.map(t => t.id), history: T.turns.map(({role, text}) => ({role, text}))});
      if (T.phase !== "talking") return;
      if (Array.isArray(res.targets)) T.targets = res.targets;   // 最初の返事で決まる
      T.turns.push({role: "ai", text: res.reply, ja: res.ja, hint: res.hint});
      T.waiting = false; keepDraft(); paint(); scrollLog();
      UI.speak(res.reply, {onend: () => { if (T.handsFree && T.phase === "talking" && route() === "english") startListen(); }});
    } catch (e) {
      T.waiting = false; T.error = e.message; paint();
    }
  }
  function send(text) {
    text = (text || "").trim();
    if (!text || T.waiting) return;
    T.turns.push({role: "me", text});
    keepDraft();
    ai();
  }
  function start() {
    const topic = document.querySelector("[data-en-topic]");
    if (topic) T.topic = topic.value.trim();
    if (T.mode === "video") {
      T.videoId = document.querySelector("[data-en-video]")?.value || "";
      T.topic = ctx.state.videos.find(v => v.id === T.videoId)?.title || "";
    }
    dropDraft();
    Object.assign(T, {phase: "talking", turns: [], targets: [], started: Date.now(), showJa: {}, error: "", waiting: false});
    clearInterval(clock);
    clock = setInterval(tick, 1000);
    ai();
  }
  // 残しておいた途中の会話に戻る。最後が自分の発言なら AI の返事から続ける
  function resume({reply = true} = {}) {
    const d = draft();
    if (!d) return paint();
    Object.assign(T, {phase: "talking", mode: UI.MODES[d.mode] ? d.mode : "chat", topic: d.topic || "", videoId: d.videoId || "",
      turns: d.turns.filter(t => t && (t.role === "me" || t.role === "ai") && typeof t.text === "string"),
      targets: Array.isArray(d.targets) ? d.targets.filter(t => t && typeof t.id === "string" && typeof t.en === "string") : [],
      started: Date.now() - (Number(d.minutes) || 0) * 60000, showJa: {}, error: "", waiting: false});
    clearInterval(clock);
    clock = setInterval(tick, 1000);
    return reply && T.turns.at(-1)?.role === "me" ? ai() : paint();
  }
  function tick() {
    if (T.phase !== "talking") { clearInterval(clock); clock = 0; return; }
    const el = document.querySelector("[data-en-clock]");
    if (!el) return;
    const over = elapsed() >= goal();
    el.textContent = `${fmt(elapsed())} / ${goal()}:00`;
    el.classList.toggle("over", over);
    const g = document.querySelector("[data-en-goal]");
    if (g && over && g.hidden) g.hidden = false;
  }
  async function finish() {
    halt();
    const minutes = Math.round(elapsed() * 10) / 10;
    T.phase = "reviewing"; paint();
    try {
      const res = await ctx.save("finish", {mode: T.mode, topic: T.topic, videoId: T.videoId || null, minutes, targets: T.targets.map(t => t.id),
        turns: T.turns.map(({role, text}) => ({role, text}))});
      T.sessionId = res.sessionId; T.phase = "done";
      dropDraft();   // 会話はサーバーに残った（振り返りを作れなかったときも「記録」から作り直せる）
      if (res.reviewError) {
        const s = ctx.state.sessions.find(x => x.id === res.sessionId);
        if (s) s.reviewError = res.reviewError;
      } else if (res.added) DSUI.toast(tr("表現帳に {0}個入れました", {0: res.added}));
    } catch (e) {
      T.phase = "talking"; T.error = e.message; clock = setInterval(tick, 1000);
    }
    paint();
  }

  function bind(root, c) {
    ctx = c;
    if (T.phase === "talking" && !clock) clock = setInterval(tick, 1000);
    scrollLog();
    const text = root.querySelector("[data-en-text]");
    text?.addEventListener("keydown", e => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); const v = text.value; text.value = ""; stopListen(); send(v); }
    });
    root.querySelector("[data-en-handsfree]")?.addEventListener("change", e => { T.handsFree = e.target.checked; UI.setPref("handsFree", T.handsFree); });
    root.querySelector("[data-en-practice]")?.addEventListener("change", e => { T.practice = e.target.checked; UI.setPref("practice", T.practice); });
    root.querySelector("[data-en-video]")?.addEventListener("change", e => { T.videoId = e.target.value; });
    root.querySelector("[data-en-topic]")?.addEventListener("input", e => { T.topic = e.target.value; });
  }
  async function act(action, button) {
    if (action === "start") return start();
    if (action === "mic" || action === "mic-ja") {
      const lang = action === "mic-ja" ? "ja-JP" : "en-US";
      if (!T.listening) return startListen(lang);
      const v = T.final, same = T.lang === lang;
      stopListen();
      if (v) send(v);
      return same || v ? paint() : startListen(lang);   // 英語で聞いている途中に「日本語で」を押したら切り替える
    }
    if (action === "send") { const el = document.querySelector("[data-en-text]"); const v = el?.value || ""; if (el) el.value = ""; stopListen(); return send(v || T.final); }
    if (action === "finish") return finish();
    if (action === "say") { const t = T.turns[+button.dataset.i]; if (t) { stopListen(); UI.speak(t.text); } return; }
    if (action === "ja") { const i = +button.dataset.i; T.showJa[i] = !T.showJa[i]; return paint(); }
    if (action === "again") { T.phase = "setup"; T.turns = []; return paint(); }
    if (action === "resume") return resume();
    if (action === "resume-finish") { resume({reply: false}); return finish(); }
    if (action === "drop-draft") { dropDraft(); return paint(); }
  }
  function mode(m) { T.mode = m; if (m === "video" && !T.videoId) T.videoId = ctx?.state.videos.find(v => v.status === "watched")?.id || ""; paint(); }
  // 動画の画面の「この動画について話す」から
  function aboutVideo(id) { halt(); Object.assign(T, {phase: "setup", mode: "video", videoId: id, turns: []}); }
  // Space で話す・止める（文字を入力していないとき）
  document.addEventListener("keydown", e => {
    if (route() !== "english" || T.phase !== "talking" || e.code !== "Space" || e.repeat) return;
    if (e.target.closest?.("input, textarea, select, button, [contenteditable]") || document.querySelector("dialog[open]")) return;
    e.preventDefault();
    act("mic");
  });
  // 画面を移ったら、聞き取りと読み上げを止める（会話は残るので、戻れば続けられる）
  window.addEventListener("hashchange", () => { if (route() !== "english") { stopListen(); UI.hush(); } });

  window.EnglishTalk = {html, bind, act, mode, review, aboutVideo};
})();
