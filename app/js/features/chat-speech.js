/* Manual playback and opt-in reading of foreground replies. Local voices only. */
import { handsFree } from "./chat-handsfree.js";
import { replyReader, incomingLines } from "./chat-live-speech.js";
import "../locales/chat-speech.js";
import { prepareSpeech, installed, qwenId, qwenName, readQwen, warmQwen } from "./chat-qwen.js";
const chatSpeech = (() => {
  const styles = [
    ["03A", "中性", "フラット"], ["03B", "中性", "軽快"],
    ["F1", "女性", "落ち着き"], ["F2", "女性", "明るさ"],
    ["M1", "男性", "深い低音"], ["M2", "男性", "穏やか"],
  ];
  let ready = false, iro = false, preview, win = null;
  const winVoice = pref => win?.voices.find(code => pref.voice === "supertonic:" + code);
  const profile = pref => styles.find(([code]) => pref.voice === "iro:" + code)?.[0];
  const useQwen = pref => ready && uiLocale().startsWith("ja") && (!pref.voice || (win ? !!winVoice(pref) : pref.voice === qwenId) || (iro && !!profile(pref)));
  const qwenRate = pref => pref.qwenRate >= 0.75 && pref.qwenRate <= 1.3 ? Number(pref.qwenRate) : 1.08;
  function updateVoice(status) {
    win = status?.engine === "supertonic" ? status : null;
    ready = status?.ready === true;
    iro = ready && status.irodori === true;
  }
  const checkVoice = () => installed().then(updateVoice);
  checkVoice();
  const speaker = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 9h4l5-4v14l-5-4H3zM16 8a6 6 0 0 1 0 8M19 5a10 10 0 0 1 0 14"/></svg>';
  const square = '<svg aria-hidden="true" viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor"/></svg>';
  const label = () => tr("返事を読み上げる");
  const button = () => `${DSUI.iconButton(speaker, label(), { cls: "ct-act", data: { ctSpeak: "" } })}
    ${DSUI.iconButton('<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 8h4m4 0h8M4 16h9m4 0h3"/><circle cx="10" cy="8" r="2"/><circle cx="15" cy="16" r="2"/></svg>', tr("声と速さ"), { cls: "ct-act", data: { ctVoice: "" } })}`;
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
    dialog.innerHTML = `<form method="dialog"><h2 id="ct-voice-title">${esc(tr("声と速さ"))}</h2>${DSUI.closeButton({ submit: true })}</form>
      <div class="chat-dictation-body">
        <label>${esc(tr("声の種類"))}<select></select></label>
        <button type="button" class="ds-btn" data-win-speech hidden></button>
        <section class="ct-iro" hidden></section>
        <label>${esc(tr("読み上げ速度"))} <output></output><input type="range" min="0.75" max="1.3" step="0.05"></label>
        <label><input type="checkbox" data-ct-auto> ${esc(tr("返事を一文目から自動で読み上げる"))}</label>
        <button type="button" class="ds-btn" data-ct-sample></button>
      </div>`;
    const select = dialog.querySelector("select"), slider = dialog.querySelector("input");
    const sample = dialog.querySelector("[data-ct-sample]"), auto = dialog.querySelector("[data-ct-auto]");
    const pref = preference();
    const panel = dialog.querySelector(".ct-iro");
    function showStyles() {
      panel.hidden = !iro;
      if (!iro) return;
      if (!panel.childElementCount) {
        panel.innerHTML = `<strong>Irodori · 日本語</strong>
          <p>▶ で見本を再生。声の名前を押すとこの端末に保存します。</p>
          <div class="ct-iro-grid">${styles.map(([code, type, name]) =>
            `<div><button data-style="${code}"><small>${type} · ${code}</small>${name}</button>
              <button data-demo="${code}" aria-label="${type}・${name}の見本" aria-pressed="false">▶</button></div>`).join("")}</div>
          <label><input type="checkbox" data-iro-fast> Irodoriの高速生成</label>
          <p role="status">話す速さを保って、読み始めるまでの時間を短縮します。声の違いが気になるときはオフにしてください。見本は固定です。</p>`;
        const fast = panel.querySelector("[data-iro-fast]");
        fast.onchange = () => { pref.iroFast = fast.checked; save(); };
        panel.onclick = e => {
          const b = e.target.closest("button");
          if (!b) return;
          if (b.dataset.style) {
            select.value = "iro:" + b.dataset.style;
            select.onchange();
            return;
          }
          const active = b.getAttribute("aria-pressed") === "true";
          stop();
          if (active) return;
          const track = new Audio("/voice-samples/" + b.dataset.demo + ".webm");
          const finish = () => {
            if (preview !== finish) return;
            preview = null;
            track.pause();
            b.textContent = "▶";
            b.setAttribute("aria-pressed","false");
          };
          preview = finish;
          track.onended = finish;
          track.onerror = () => {
            if (preview !== finish) return;
            finish();
            panel.querySelector("[role=status]").textContent = "見本を再生できません。";
          };
          b.textContent = "■";
          b.setAttribute("aria-pressed","true");
          track.play().catch(track.onerror);
        };
      }
      panel.querySelector("[data-iro-fast]").checked = pref.iroFast !== false;
      for (const b of panel.querySelectorAll("[data-style]"))
        b.setAttribute("aria-pressed", String(b.dataset.style === profile(pref)));
    }
    const rateKey = () => useQwen(pref) ? (profile(pref) ? "iroRate" : "qwenRate") : "rate";
    function loadRate() {
      slider.step = useQwen(pref) ? "0.01" : "0.05";
      slider.value = rateKey() === "iroRate" ? pref.iroRate || 1 : useQwen(pref) ? qwenRate(pref) : pref.rate || defaultRate();
      rate();
    }
    const rate = () => { dialog.querySelector("output").textContent = Number(slider.value).toFixed(2) + "×"; };
    const setup = dialog.querySelector("[data-win-speech]");
    let progressTimer;
    setup.onclick = async () => {
      setup.disabled = true;
      try {
        updateVoice(await prepareSpeech());
        if (dialog.open) refresh();
      }
      catch { setup.disabled = false; setup.textContent = tr("再試行"); }
    };
    function refresh() {
      clearTimeout(progressTimer);
      setup.hidden = !win || ready;
      if (!setup.hidden) {
        setup.disabled = win.preparing;
        setup.textContent = win.preparing ? tr("高音質の声を準備中…") : win.failed ? tr("声の準備を再試行") : tr("高音質の声を準備する（約460 MB）");
        if (win.preparing) progressTimer = setTimeout(async () => {
          await checkVoice();
          if (dialog.open) refresh();
        }, 2000);
      }
      const list = voices();
      auto.checked = pref.automatic === true;
      const anna = useQwen({});
      const name = anna ? (win ? "Supertonic 3 · F1" : qwenName) : list[0]?.name;
      select.replaceChildren(new Option(name ? tr("自動選択") + " · " + name : tr("この言語で端末内の音声を再生できません"), ""));
      if (anna && win) for (const voice of win.voices)
        select.add(new Option("Supertonic 3 · " + voice, "supertonic:" + voice));
      if (anna && !win) select.add(new Option(qwenName, qwenId));
      if (iro) for (const [code,type,name] of styles)
        select.add(new Option("Irodori · " + type + " · " + name, "iro:" + code));
      showStyles();
      for (const v of list) select.add(new Option(v.name + " · " + v.lang, id(v)));
      select.value = Array.from(select.options).some(v => v.value === pref.voice) ? pref.voice : "";
      select.disabled = sample.disabled = !name;
      loadRate();
    }
    function save() {
      stop();
      rate();
      pref[rateKey()] = Number(slider.value);
      try { localStorage.setItem(key(), JSON.stringify(pref)); }
      catch {
        Object.assign(pref, {voice:"", automatic:false, iroFast:true}, preference());
        refresh();
        if (iro) panel.querySelector("[role=status]").textContent = "保存できませんでした。端末の保存設定をご確認ください。";
      }
    }
    select.onchange = () => {
      pref.voice = select.value;
      loadRate();
      save();
      showStyles();
      if (profile(pref)) warmQwen(profile(pref));
    };
    slider.oninput = save;
    auto.onchange = () => { pref.automatic = auto.checked; save(); };
    sample.onclick = () => {
      if (current) stop();
      else begin(sample, [Array.from(lines[0]).slice(0, 80).join("")], () => dialog.open);
    };
    paint(sample, false);
    refresh();
    if (!ready) checkVoice().then(() => { if (dialog.open) refresh(); });
    let attempts = 0;
    const timer = setInterval(() => {
      if (select.disabled) refresh();
      if (!select.disabled || ++attempts === 20) clearInterval(timer);
    }, 100);
    window.speechSynthesis?.addEventListener?.("voiceschanged", refresh);
    dialog.addEventListener("close", () => {
      preview?.();
      clearInterval(timer);
      clearTimeout(progressTimer);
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
    b.title = playing ? tr("読み上げを停止") : b.dataset.idle || label();
    b.setAttribute("aria-label", b.title);
    b.toggleAttribute("data-speaking", playing);
    b.innerHTML = playing ? square : speaker;
  }
  function stop(cancel = true) {
    preview?.();
    if (!current) return;
    const job = current;
    current = null;
    job.observer.disconnect();
    if (job.run) {
      delete job.run.readReply;
      job.cancelled = true;
      job.wake?.();
      job.b.remove();
    }
    job.closeAudio?.(cancel);
    job.b.removeAttribute("aria-busy");
    clearTimeout(job.timer);
    paint(job.b, false);
    if (cancel && job.utterance) window.speechSynthesis.cancel();
    job.turn?.finished(!cancel && job.ended);
  }
  function chunks(m) {
    const tpl = document.createElement("template");
    const body = chatSteps.strip(chatTools.textOf(m).replace(WL_RE, ""), !!m.live);
    // Keep a not-yet-complete Markdown table header out of live speech.
    tpl.innerHTML = mdHtml(cwLooseFence(m.live ? body.replace(/^[ \t]*\|[^\n]*$/gm, "") : body));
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
    if (!job.lines.length) { job.waiting = true; return; }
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
        if (job.index === job.lines.length) {
          if (!job.run || job.ended) stop(false);
          else job.waiting = true;
        } else job.timer = setTimeout(() => play(job), 180);
      };
      synth.speak(u);
    } catch { unavailable(job); }
  }
  document.addEventListener("click", e => {
    // Stopping the reply of another conversation leaves the one being read alone.
    if (e.target.closest("[data-chat-mic],[data-ct-live-stop]") ||
        (e.target.closest("[data-chat-stop]") && !current?.away?.())) stop();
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
  // Start from the click, which unlocks audio, and speak once the text arrives.
  function readLater(b, text, valid) {
    const same = current?.b === b;
    stop();
    paint(b, false);
    if (same || VOICE.on || WHISPER.on || WHISPER.starting) return;
    const qwen = useQwen(preference());
    if (qwen) warmQwen(profile(preference()));
    const job = begin(b, [], valid, qwen);
    Promise.resolve(text).then(value => {
      if (job !== current) return;
      job.lines.push(...chunks({ text: value }));
      job.ended = true;
      if (!job.lines.length) stop();
      else if (job.waiting) play(job);
      else job.wake?.();
    }).catch(() => { if (job === current) stop(); });
  }
  function begin(b, lines, valid, stream = false) {
    const observer = new MutationObserver(() => {
      if (!b.isConnected || !valid() || VOICE.on || WHISPER.on) stop();
    });
    const job = current = { b, observer, lines, index: 0, tries: 0 };
    if (stream) job.stream = incomingLines(job);
    paint(b, true);
    observer.observe(document.body, { childList: true, subtree: true });
    startVoice(job);
    return job;
  }
  function startVoice(job) {
    const b = job.b, pref = preference();
    if (!useQwen(pref)) return play(job);
    b.setAttribute("aria-busy", "true");
    const code = profile(pref);
    readQwen(job, code ? Number(pref.iroRate) || 1 : qwenRate(pref), code, pref.iroFast !== false, winVoice(pref)).then(() => {
      if (job === current) stop(false);
    }).catch(() => {
      if (job !== current) return;
      if (job.started || code || winVoice(pref) || pref.voice === qwenId || job.run) return unavailable(job);
      job.closeAudio?.();
      b.removeAttribute("aria-busy");
      job.closeAudio = null;
      play(job);
    });
  }
  function startReply(run) {
    const away = () => {
      const pane = CH.panes[CH.ap];
      return pane?.msgs !== run.msgs && !(run.sid && pane?.cur === run.sid);
    };
    const audible = () => chatVisible(CH.ap) &&
      !document.hidden && !VOICE.on && !WHISPER.on && !WHISPER.starting;
    const shown = audible() && !away();
    // A queued question sent from a background conversation must not cut the current voice.
    if (shown) stop();
    const turn = handsFree.claim(run);
    if (!shown) return turn?.cancel();
    if (!turn && preference().automatic !== true) return;
    // A reply that has begun keeps playing after a switch; voice conversations end there.
    const allowed = () => audible() && (!away() || (!turn && job.lines.length > 0));
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ds-btn icon ghost ct-act";
    b.dataset.ctLiveStop = "";
    let shownTitle = "";
    const sync = () => {
      if (job !== current) return;
      if (!allowed()) return stop();
      if (away() && !job.ended) receive({ events: [] });
      if (job !== current) return;
      const title = away() ? chatSess(run.sid)?.title || run.title || "" : "";
      if (title !== shownTitle) {
        shownTitle = title;
        paint(b, true);
        b.classList.toggle("icon", !title);
        if (title) {
          b.title = title + " · " + tr("読み上げを停止");
          b.setAttribute("aria-label", b.title);
          b.insertAdjacentHTML("beforeend", `<span class="ct-live-title">${esc(title)}</span>`);
        }
      }
      if (!b.isConnected && job.lines.length) {
        document.querySelector(`.chat-main[data-pane="${CH.ap}"] .chat-actions [data-chat-mic]`)?.before(b);
      }
    };
    const observer = new MutationObserver(sync);
    const job = current = { run, turn, away, b, observer, lines: [], index: 0, tries: 0 };
    paint(b, true);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
    const qwen = useQwen(preference());
    if (qwen) {
      warmQwen(profile(preference()));
      // Unlock Web Audio inside the submit gesture, before any async reply.
      job.stream = incomingLines(job);
      startVoice(job);
    }
    const receive = replyReader(chunks, lines => {
      const first = !job.lines.length;
      job.lines.push(...lines);
      if (first) turn?.reading(job);
      sync();
      if (job !== current) return;
      if (first && !qwen) {
        play(job);
      } else if (job.waiting) {
        job.waiting = false;
        play(job);
      } else job.wake?.();
    }, () => {
      job.ended = true;
      job.wake?.();
      if (!job.lines.length || job.waiting) stop(false);
    }, () => stop(), away);
    run.readReply = packet => {
      if (job !== current || job.ended) return;
      if (!allowed()) return stop();
      try { receive(packet); } catch { unavailable(job); }
    };
  }
  document.addEventListener("visibilitychange", () => { if (document.hidden && current?.run) stop(); });
  // Prime the platform's asynchronous voice inventory without starting playback.
  document.addEventListener("pointerover", e => {
    if (e.target.closest("[data-ct-speak],[data-ct-voice]")) window.speechSynthesis?.getVoices();
  });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" || (e.ctrlKey && !e.altKey && e.key.toLowerCase() === "m" && chatVisible())) stop();
  });
  window.addEventListener("pagehide", () => stop());
  window.addEventListener("hashchange", () => {
    // Opening a conversation from a notice also changes the hash.
    if (!current?.run || current.turn || route() !== "chat") stop();
  });
  return { button, startReply, readLater, mountConversation: () => handsFree.mount(stop) };
})();
export const { button, startReply, readLater, mountConversation } = chatSpeech;
