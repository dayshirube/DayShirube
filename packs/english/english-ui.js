/* 英会話の各画面で使う部品: アイコン・読み上げ（ブラウザの speechSynthesis）・聞き取り（Chrome の音声認識）・集計。 */
(() => {
  "use strict";
  const {t: tr} = DSUI, {iso, parse: pd, addDays} = DSUI.date;
  const paths = {
    talk: '<path d="M4 5h11a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H9l-4 3v-3H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z"/><path d="M17 9h3a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-1v3l-4-3h-3"/>',
    phrases: '<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h11M9 8h6"/>',
    video: '<rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="m10 9 5 3-5 3z"/>',
    history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>',
    mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4M8 22h8"/>',
    speaker: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19.5 5.5a9 9 0 0 1 0 13"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
    send: '<path d="m4 12 16-8-6 16-2-7z"/>',
    flame: '<path d="M12 21c-4 0-7-2.8-7-6.6 0-3.1 2-5.2 3.6-6.9.4 1.7 1.3 2.8 2.4 3.4C11 7.3 12.4 4.6 15 3c-.4 3 1 4.6 2.4 6.2C18.6 10.6 19 12 19 14.4 19 18.2 16 21 12 21Z"/>',
    spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
    check: '<path d="m5 12 4.5 4.5L19 7"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    link: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 3.5 5.7 3.5 9s-1 6.3-3.5 9c-2.5-2.7-3.5-5.7-3.5-9s1-6.3 3.5-9Z"/>',
  };
  function icon(name, size = 18) {
    return `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" class="en-icon" style="--en-icon:${size}px">${paths[name] || paths.talk}</svg>`;
  }
  const today = () => iso(new Date());
  const mondayOf = day => iso(addDays(pd(day), -((pd(day).getDay() + 6) % 7)));
  const shortDate = date => date ? pd(date).toLocaleDateString(DSUI.locale(), {month: DSUI.locale().startsWith("ja") ? "numeric" : "short", day: "numeric"}) : "";
  const MODES = {chat: "雑談", work: "仕事", video: "動画", free: "自由"};
  // 言い直しの種類（packs/english/server.py の _EN_KINDS と同じ並び）
  const KINDS = {tense: "時制", article: "冠詞", preposition: "前置詞", plural: "単数・複数", agreement: "三単現の -s",
    word_order: "語順", word_choice: "言葉の選び方", other: "その他"};

  // ---- 読み上げ ----
  const PREF = "english-voice";
  const prefs = () => { try { return JSON.parse(localStorage.getItem(PREF) || "{}"); } catch { return {}; } };
  const setPref = (k, v) => { try { localStorage.setItem(PREF, JSON.stringify({...prefs(), [k]: v})); } catch {} };
  const LIKED = ["Samantha", "Ava", "Allison", "Aria", "Jenny", "Google US English", "Daniel", "Karen", "Serena"];
  function voices() {
    if (!window.speechSynthesis) return [];
    return speechSynthesis.getVoices().filter(v => /^en[-_]/i.test(v.lang));
  }
  function voice() {
    const list = voices(), want = prefs().voice;
    const rank = v => (/(premium|enhanced|natural)/i.test(v.name) ? 0 : 10) + (LIKED.findIndex(n => v.name.includes(n)) + 1 || 9) + (/en[-_]US/i.test(v.lang) ? 0 : 3);
    return list.find(v => v.name === want) || [...list].sort((a, b) => rank(a) - rank(b))[0] || null;
  }
  const rate = () => Number(prefs().rate) || 1;
  let speaking = null;
  function speak(text, {onend} = {}) {
    if (!window.speechSynthesis || !text) { onend?.(); return false; }
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const v = voice();
    if (v) u.voice = v;
    u.lang = v?.lang || "en-US";
    u.rate = rate();
    u.onend = u.onerror = () => { if (speaking === u) speaking = null; onend?.(); };
    speaking = u;
    speechSynthesis.speak(u);
    return true;
  }
  const hush = () => { speaking = null; window.speechSynthesis?.cancel(); };
  window.speechSynthesis?.addEventListener?.("voiceschanged", () => {});

  // ---- 聞き取り（Chrome・Edge の音声認識。音声は Google などの認識サーバーに送られる） ----
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  // onText(確定した文, 途中の文)・onEnd()。止めるまで続け、ブラウザが勝手に切ったら掛け直す。lang は聞き取る言葉（既定は英語）。
  function listen({onText, onEnd, onError, lang = "en-US"}) {
    if (!Recognition) { onError?.(tr("このブラウザは音声入力に対応していません（Chrome か Edge で開いてください）")); return null; }
    const r = new Recognition();
    r.lang = lang; r.continuous = true; r.interimResults = true;
    let finals = "", want = true;
    r.onresult = e => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) finals = (finals + " " + t).trim(); else interim += t;
      }
      onText(finals, interim.trim());
    };
    r.onerror = e => {
      if (e.error === "no-speech" || e.error === "aborted") return;
      want = false;
      onError?.(e.error === "not-allowed" ? tr("マイクが許可されていません。ブラウザのアドレス欄の左から許可してください") : tr("音声入力でエラーが起きました（{0}）", {0: e.error}));
    };
    r.onend = () => { if (want) { try { r.start(); return; } catch {} } onEnd?.(); };
    try { r.start(); } catch (e) { onError?.(e.message); return null; }
    return {stop() { want = false; try { r.stop(); } catch {} }, abort() { want = false; try { r.abort(); } catch {} }};
  }

  // ---- 集計 ----
  function stats(state) {
    const day = today(), monday = mondayOf(day);
    const week = state.sessions.filter(s => s.date >= monday && s.date <= day);
    const days = new Set(state.sessions.map(s => s.date));
    let streak = 0, d = pd(day);
    if (!days.has(day)) d = addDays(d, -1);   // 今日まだ話していなくても、昨日まで続いていれば数える
    while (days.has(iso(d)) && streak < 3650) { streak++; d = addDays(d, -1); }
    const due = state.phrases.filter(p => p.recall?.due && p.recall.due <= day);
    return {sessions: week.length, minutes: Math.round(week.reduce((n, s) => n + (s.minutes || 0), 0)),
      streak, talkedToday: days.has(day), phrases: state.phrases.length, due: due.length,
      weekDays: Array.from({length: 7}, (_, i) => { const x = iso(addDays(pd(monday), i)); return {day: x, on: days.has(x), future: x > day}; })};
  }
  window.EnglishUI = {icon, today, mondayOf, shortDate, MODES, KINDS, speak, hush, voices, voice, rate, prefs, setPref, listen,
    canListen: !!Recognition, canSpeak: !!window.speechSynthesis, stats};
})();
