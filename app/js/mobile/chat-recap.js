/* Phone: a short written and spoken summary of the open chat, made only on request.
   Uses the phone's own voices. Without one (some in-app browsers) only the text appears. */
"use strict";
const mRecap = (() => {
  const speaker = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 9h4l5-4v14l-5-4H3zM16 8a6 6 0 0 1 0 8M19 5a10 10 0 0 1 0 14"/></svg>';
  const square = '<svg aria-hidden="true" viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/></svg>';
  const synth = window.speechSynthesis;
  const made = new Map();   // chat ID -> { key, text }, so asking again costs nothing
  let strip = null, voice = null;
  const asked = () => M.msgs.filter((m) => m.role === "user").length;
  const body = (m) => (m.text || "").replace(WL_RE, "").replace(/^自動コミット:.*$/gm, "").trim();
  const voices = () => {
    const lang = uiLocale().toLowerCase(), tag = (v) => v.lang.toLowerCase().replace("_", "-");
    return (synth?.getVoices() || []).filter((v) => v.localService && v.lang && tag(v).split("-")[0] === lang.split("-")[0])
      .sort((a, b) => (tag(b) === lang) - (tag(a) === lang) || b.default - a.default);
  };
  voices();   // the list loads asynchronously on first use

  function paint() {
    if (!strip) return;
    const b = strip.box.querySelector("[data-recap-speak]"), label = tr(voice ? "読み上げを停止" : "まとめを読み上げる");
    b.hidden = !voice && !voices().length;
    b.innerHTML = voice ? square : speaker;
    b.setAttribute("aria-label", label);
  }
  function stop() {
    if (!voice) return;
    voice.observer.disconnect();
    clearTimeout(voice.timer);
    voice = null;
    synth.cancel();
    paint();
  }
  // Call inside the tap: iOS allows later speech only after one utterance starts from a gesture.
  function speak(text) {
    stop();
    if (!synth || !window.SpeechSynthesisUtterance) return;
    const box = strip.box;
    const job = voice = { observer: new MutationObserver(() => {
      clearTimeout(job.timer);
      // A redraw puts the strip back at once; leaving the chat does not.
      job.timer = setTimeout(() => { if (voice === job && !box.isConnected) stop(); }, 100);
    }) };
    job.observer.observe($("#m-view"), { childList: true, subtree: true });
    const unlock = job.current = new SpeechSynthesisUtterance(" ");
    unlock.volume = 0;
    synth.speak(unlock);
    paint();
    Promise.resolve(text).then((value) => {
      if (voice !== job) return;
      const found = voices()[0];
      if (!found) return stop();
      const parts = value.replace(/\bDayShirube\b/gi, uiLocale().startsWith("ja") ? "デイシルベ" : "DayShirube").match(/[^。！？!?]+[。！？!?]*/g) || [];
      const next = () => {
        if (voice !== job) return;
        if (!parts.length) return stop();
        const u = job.current = new SpeechSynthesisUtterance(parts.shift());
        u.voice = found; u.lang = found.lang;
        u.onend = next;
        u.onerror = () => { if (voice === job) stop(); };
        synth.speak(u);
      };
      next();
    }).catch(() => { if (voice === job) stop(); });
  }
  function close() {
    stop();
    strip?.box.remove();
    strip = null;
  }
  function open() {
    if (strip) return close();
    const sid = M.chat.sid;
    if (!sid) return;
    const key = asked() + ":" + (M.msgs.at(-1)?.text || "").length, kept = made.get(sid);
    const box = document.createElement("div");
    box.className = "m-recap";
    box.innerHTML = `<p role="status"><b>${esc(tr("これまでの内容"))}</b><span>${esc(tr("これまでの内容をまとめています…"))}</span></p>
      <button type="button" class="ds-btn icon ghost" data-recap-speak></button>
      <button type="button" class="ds-btn icon ghost" data-recap-close aria-label="${esc(tr("まとめを閉じる"))}">${IC.x}</button>`;
    const text = kept?.key === key ? Promise.resolve(kept.text) : api("/api/chat", {
      action: "recap", turns: chatRecapTurns(M.msgs, body), language: uiLocale(), agent: M.chat.agent || "claude",
    }).then((r) => { if (!r.text) throw Error("Empty summary"); made.set(sid, { key, text: r.text }); return r.text; });
    const mine = strip = { box, sid, asked: asked(), text };
    speak(text);
    mount();
    reveal();
    text.then((value) => {
      box.querySelector("span").textContent = value;
      if (strip === mine) reveal();
    }, () => {
      if (strip !== mine) return;
      close();
      toast(tr("まとめを作れませんでした。もう一度お試しください"), { err: true });
    });
  }
  // The strip sits under the latest reply, next to the button that opened it.
  const reveal = () => requestAnimationFrame(() => { if (nearEnd() || strip?.box.getBoundingClientRect().bottom > innerHeight - 150) scrollEnd(); });
  function mount() {
    if (!strip) return;
    if (strip.sid !== M.chat.sid || asked() > strip.asked) return close();
    const slot = $("#m-recap-slot");
    if (slot && strip.box.parentNode !== slot) slot.replaceChildren(strip.box);
    paint();
  }
  document.addEventListener("click", (e) => {
    if (e.target.closest?.("[data-recap-close]")) close();
    else if (e.target.closest?.("[data-recap-speak]") && strip) voice ? stop() : speak(strip.text);
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); });
  window.addEventListener("pagehide", stop);
  return { open, mount, icon: speaker };
})();
