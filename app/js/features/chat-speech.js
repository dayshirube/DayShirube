/* Explicit playback of completed replies. Never fall back to a network voice. */
import "../locales/chat-speech.js";
const chatSpeech = (() => {
  const speaker = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 9h4l5-4v14l-5-4H3zM16 8a6 6 0 0 1 0 8M19 5a10 10 0 0 1 0 14"/></svg>';
  const square = '<svg aria-hidden="true" viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor"/></svg>';
  const label = () => tr("返事を読み上げる");
  const button = () => `<button type="button" class="ds-btn icon ghost ct-act" data-ct-speak aria-label="${esc(label())}" data-tip="${esc(label())}">${speaker}</button>
    <button type="button" class="ds-btn icon ghost ct-act" data-ct-voice aria-label="${esc(tr("声と速さ"))}" data-tip="${esc(tr("声と速さ"))}"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 8h4m4 0h8M4 16h9m4 0h3"/><circle cx="10" cy="8" r="2"/><circle cx="15" cy="16" r="2"/></svg></button>`;
  const key = () => "chat-speech:" + uiLocale();
  const defaultRate = () => uiLocale().startsWith("ja") ? 0.95 : 1;
  function preference() {
    try { return JSON.parse(localStorage.getItem(key())) || {}; } catch { return {}; }
  }
  function voices() {
    const lang = uiLocale().toLowerCase();
    const tag = v => v.lang.toLowerCase().replace("_", "-");
    const score = v => {
      const name = v.name + " " + v.voiceURI;
      const quality = /premium|プレミアム/i.test(name) ? 8 : /enhanced|高品質|拡張/i.test(name) ? 6 : 0;
      return (tag(v) === lang ? 16 : 0) + quality + (v.default ? 2 : 0) + (/Kyoko|Otoya/i.test(name) ? 1 : 0);
    };
    return (window.speechSynthesis?.getVoices() || []).filter(v => v.localService && v.lang &&
      tag(v).split("-")[0] === lang.split("-")[0]).sort((a,b) => score(b) - score(a));
  }
  const id = v => v.voiceURI || v.name;
  function settings(lines) {
    const dialog = document.createElement("dialog");
    dialog.className = "chat-markdown-preview ct-speech-settings";
    dialog.setAttribute("aria-labelledby", "ct-voice-title");
    dialog.innerHTML = `<form method="dialog"><h2 id="ct-voice-title">${esc(tr("声と速さ"))}</h2><button>${esc(tr("閉じる"))}</button></form>
      <div class="chat-dictation-body">
        <label>${esc(tr("声の種類"))}<select></select></label>
        <label>${esc(tr("読み上げ速度"))} <output></output><input type="range" min="0.75" max="1.3" step="0.05"></label>
        <button type="button" class="ds-btn" data-ct-sample></button>
      </div>`;
    const select = dialog.querySelector("select"), slider = dialog.querySelector("input");
    const sample = dialog.querySelector("[data-ct-sample]");
    const pref = preference();
    slider.value = pref.rate || defaultRate();
    const rate = () => { dialog.querySelector("output").textContent = Number(slider.value).toFixed(2) + "×"; };
    function refresh() {
      const list = voices();
      select.replaceChildren(new Option(list.length ? tr("自動選択") + " · " + list[0].name : tr("この言語で端末内の音声を再生できません"), ""));
      for (const v of list) select.add(new Option(v.name + " · " + v.lang, id(v)));
      select.value = list.some(v => id(v) === pref.voice) ? pref.voice : "";
      select.disabled = sample.disabled = !list.length;
    }
    function save() {
      stop();
      rate();
      pref.rate = Number(slider.value);
      try { localStorage.setItem(key(), JSON.stringify(pref)); } catch { /* Session storage may be disabled. */ }
    }
    select.onchange = () => { pref.voice = select.value; save(); };
    slider.oninput = save;
    sample.onclick = () => {
      if (current) stop();
      else begin(sample, [Array.from(lines[0]).slice(0, 80).join("")], () => dialog.open);
    };
    paint(sample, false);
    rate();
    refresh();
    let attempts = 0;
    const timer = setInterval(() => {
      if (select.disabled) refresh();
      if (!select.disabled || ++attempts === 20) clearInterval(timer);
    }, 100);
    window.speechSynthesis?.addEventListener?.("voiceschanged", refresh);
    dialog.addEventListener("close", () => {
      clearInterval(timer);
      window.speechSynthesis?.removeEventListener?.("voiceschanged", refresh);
      if (current?.b === sample) stop();
      dialog.remove();
    });
    document.body.append(dialog);
    showDismissibleDialog(dialog);
  }
  let current;
  function paint(b, playing) {
    if (b.hasAttribute("data-ct-sample")) {
      b.textContent = playing ? tr("読み上げを停止") : tr("試聴する");
      return;
    }
    b.dataset.tip = playing ? tr("読み上げを停止") : label();
    b.setAttribute("aria-label", b.dataset.tip);
    b.toggleAttribute("data-speaking", playing);
    b.innerHTML = playing ? square : speaker;
  }
  function stop(cancel = true) {
    if (!current) return;
    const job = current;
    current = null;
    job.observer.disconnect();
    clearTimeout(job.timer);
    paint(job.b, false);
    if (cancel && job.utterance) window.speechSynthesis.cancel();
  }
  function chunks(m) {
    const tpl = document.createElement("template");
    const body = chatSteps.strip(chatTools.textOf(m).replace(WL_RE, ""), false);
    tpl.innerHTML = mdHtml(cwLooseFence(body));
    const root = tpl.content;
    root.querySelectorAll("pre,table,script,style,template,button,[hidden],svg").forEach(el => el.remove());
    root.querySelectorAll("p,li,br,h1,h2,h3,h4,h5,h6,blockquote").forEach(el => el.after("\n"));
    let text = root.textContent.replace(/https?:\/\/[^\s。！？]+/gi, "").trim();
    if (uiLocale().startsWith("ja")) {
      text = text.replace(/\bDayShirube\b/gi, "デイシルベ").replace(/\bAI\b/g, "エーアイ")
        .replace(/(\d+):(\d{2})(?![\d:])/g, (match, h, m, i) =>
          text[i - 1] === ":" || +h > 23 || +m > 59 ? match : Number(h) + "時" + (+m ? Number(m) + "分" : ""));
    }
    // Keep sentences together for prosody, separating paragraphs and long clauses.
    const lines = [];
    for (const block of text.split(/\n+/)) {
      let rest = Array.from(block.trim());
      while (rest.length) {
        let n = Math.min(140, rest.length);
        if (n < rest.length) {
          const cut = rest.slice(0, n).findLastIndex(c => /[。！？、，,.!?\s]/u.test(c));
          if (cut >= 55) n = cut + 1;
        }
        lines.push(rest.splice(0, n).join(""));
      }
    }
    return lines;
  }
  function unavailable(job) {
    if (job !== current) return;
    stop();
    toast(tr("この言語で端末内の音声を再生できません"), "err");
  }
  function play(job) {
    if (job !== current) return;
    const synth = window.speechSynthesis;
    if (!synth || !window.SpeechSynthesisUtterance) return unavailable(job);
    try {
      if (!job.voice) {
        const list = voices();
        const pref = preference();
        job.voice = list.find(v => id(v) && id(v) === pref.voice) || list[0];
        job.rate = pref.rate >= 0.75 && pref.rate <= 1.3 ? Number(pref.rate) : defaultRate();
        if (!job.voice) {
          if (job.tries++ >= 20) return unavailable(job);
          job.timer = setTimeout(() => play(job), 100);
          return;
        }
      }
      const u = job.utterance = new SpeechSynthesisUtterance(job.lines[job.index++]);
      u.rate = job.rate;
      u.voice = job.voice;
      u.lang = job.voice.lang;
      u.onerror = () => unavailable(job);
      u.onend = () => {
        if (job !== current) return;
        if (job.index === job.lines.length) stop(false);
        else job.timer = setTimeout(() => play(job), 180);
      };
      synth.speak(u);
    } catch { unavailable(job); }
  }
  document.addEventListener("click", e => {
    const b = e.target.closest("[data-ct-speak],[data-ct-voice]");
    if (!b) return;
    const same = current?.b === b;
    stop();
    if (same) return;
    if (VOICE.on || WHISPER.on || WHISPER.starting) return toast(tr("音声入力を止めてから再生してください"));
    const p = CH.panes[b.closest(".chat-log")?.dataset.pane];
    const index = b.closest("[data-ct-msg]")?.dataset.ctMsg;
    const m = p?.msgs[index];
    if (!chatTools.reply(m)) return;
    const lines = chunks(m);
    if (!lines.length) return toast(tr("読み上げる本文がありません"));
    if (b.hasAttribute("data-ct-voice")) return settings(lines);
    begin(b, lines, () => p.msgs[index] === m);
  });
  function begin(b, lines, valid) {
    const observer = new MutationObserver(() => {
      if (!b.isConnected || !valid() || VOICE.on || WHISPER.on) stop();
    });
    current = { b, observer, lines, index: 0, tries: 0 };
    paint(b, true);
    observer.observe(document.body, { childList: true, subtree: true });
    play(current);
  }
  // Prime the platform's asynchronous voice inventory without starting playback.
  document.addEventListener("pointerover", e => {
    if (e.target.closest("[data-ct-speak],[data-ct-voice]")) window.speechSynthesis?.getVoices();
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape") stop(); });
  window.addEventListener("pagehide", () => stop());
  window.addEventListener("hashchange", () => stop());
  return { button };
})();
export const button = chatSpeech.button;
