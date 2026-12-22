/* Explicit, foreground-only voice conversations. Never persist a live session. */
import "../locales/chat-handsfree.js";
import { warmQwen, qwenId } from "./chat-qwen.js";
import { monitorVoice, resemblesReply } from "./chat-barge-in.js";

const headphones = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 16v-4a9 9 0 1 1 18 0v4"/><rect x="3" y="12" width="5" height="9" rx="2"/><rect x="16" y="12" width="5" height="9" rx="2"/></svg>';
const labels = {
  opening: "マイクを準備中…", listening: "聞き取り中 · 話し終えると送信",
  processing: "文字にしています…", waiting: "返事を待っています", reading: "読み上げ中 · 話しかけて割り込み",
  queued: "前の返事が終わると送信 · Escで取消",
};
let session = null, stopPlayback;
const foreground = s => !document.hidden && route() === "chat" && CH.panes[CH.ap] === s.pane &&
  s.pane.msgs === s.msgs && !!chatTa();
const empty = p => !p.draft && !chatTa()?.value && !p.files?.length && !p.imgs?.length;
const valid = s => session === s && foreground(s) && empty(s.pane) && !VOICE.on;

function paint() {
  document.querySelectorAll("[data-talk-toggle]").forEach(button => {
    const on = !!session && +button.closest(".chat-main").dataset.pane === CH.ap;
    button.setAttribute("aria-pressed", String(on));
    button.dataset.tip = tr(on ? "音声会話を終了" : "ハンズフリー音声会話");
    button.setAttribute("aria-label", button.dataset.tip);
  });
  if (!session) return;
  const draft = chatTa()?.closest(".chat-draft");
  if (!draft) return;
  const bar = session.bar;
  bar.dataset.phase = session.phase;
  bar.querySelector("[role=status]").textContent = (session.fast ? tr("高速モード") + " · " : "") + tr(labels[session.phase]);
  if (!bar.isConnected) draft.before(bar);
}

function release(ticket) {
  if (ticket) api("/api/chat", { action: "voice-disconnect", ticket }).catch(() => {});
}

function prepare(s) {
  const pane = s.pane;
  if (!s.fast || pane.cur || pane.development || chatAgentId() !== "codex") return;
  const mode = chatMode(chatAgent("codex"), pane.mode);
  api("/api/chat", { action: "voice-connect", agent: "codex", mode,
    project: pane.proj, cwd: pane.place || undefined }).then(({ ticket }) => {
    if (session !== s || s.claimed) release(ticket);
    else s.ticket = ticket;
  }).catch(() => {}); // The regular send path never waits for setup.
}

function end(s) {
  if (!s || s !== session) return;
  session = null;
  release(s.ticket);
  clearTimeout(s.resume);
  clearInterval(s.guard);
  if (WHISPER.turn === s.turn && s.turn) whisperStop(true);
  s.unwatch?.();
  s.output?.close().catch(() => {});
  s.stream?.getTracks().forEach(track => track.stop());
  s.ctx?.close().catch(() => {});
  s.bar.remove();
  stopPlayback();
  paint();
}

function phase(s, value) {
  if (s !== session) return;
  s.phase = value;
  paint();
}

// Keep a pending interruption in this session only. Closing the chat, switching
// panes or pressing Esc must discard it, even if the old run finishes later.
function whenIdle(s, turn, run, action) {
  let idleSince;
  function check() {
    if (!valid(s) || s.turn !== turn || run?.stopped || (curRun() && curRun() !== run)) return end(s);
    if (!chatLocked()) return action();
    if (!curRun() && Date.now() - (idleSince ??= Date.now()) > 5000) return end(s);
    s.resume = setTimeout(check, 200);
  }
  check();
}

function listen(s, interruption = null) {
  if (!valid(s) || !document.hasFocus() || (!interruption && chatLocked()) ||
      WHISPER.on || WHISPER.busy || WHISPER.starting) return end(s);
  const key = whisperKey(s.pane);
  const turn = s.turn = {
    fast: s.fast, stream: s.stream, input: s.ctx, lastVoice: Date.now(), prefix: interruption?.audio,
    cancel: () => end(s),
    processing: () => phase(s, "processing"),
    reading(job) {
      phase(s, "reading");
      turn.detach = monitorVoice(s.ctx, s.stream, job, audio => {
        if (!valid(s) || s.turn !== turn) return end(s);
        turn.interrupted = true;
        // Discard scheduled audio as well as cancelling the synthesis request.
        s.output.close().catch(() => {});
        s.output = null;
        stopPlayback();
        const run = job.run;
        if (curRun() === run) {
          const watch = packet => {
            if (!packet || packet.events.some(e => e.k === "done" && (e.stopped || e.ok === false))) end(s);
            if (!packet || packet.done || session !== s) s.unwatch?.();
          };
          run.readReply = watch;
          s.unwatch = () => {
            if (run.readReply === watch) delete run.readReply;
            s.unwatch = null;
          };
        }
        listen(s, { audio, lines: job.lines, run });
      });
    },
    submit(text) {
      if (!valid(s) || s.phase !== "processing" || s.turn !== turn || key !== whisperKey(s.pane) ||
          turn.failed || !text.trim() || chatHistoryLoading(s.pane)) return end(s);
      const command = text.toLowerCase().replace(/[\s。、.!！?？]/g, "");
      if (/^(?:音声会話(?:を)?(?:終了|終わり|停止)(?:します|して(?:ください)?)?|音声モード(?:を)?終了|endvoicechat|stopvoicechat)$/.test(command)) return end(s);
      if (interruption) {
        if (resemblesReply(text, interruption.lines) || /^(?:ストップ|読み上げを止めて|ちょっと待って|stop)$/.test(command)) {
          return listen(s, { run: interruption.run, lines: [], audio: null });
        }
        if (chatLocked()) phase(s, "queued");
        return whenIdle(s, turn, interruption.run, () => send(text));
      }
      return send(text);
    },
    finished(success) {
      turn.detach?.();
      turn.detach = null;
      if (turn.interrupted) return;
      if (!success || !valid(s) || s.turn !== turn) return end(s);
      s.resume = setTimeout(() => whenIdle(s, turn, null, () => listen(s)), 400);
    },
  };
  async function send(text) {
    if (!valid(s) || key !== whisperKey(s.pane) || chatLocked() || chatHistoryLoading(s.pane)) return end(s);
    phase(s, "waiting");
    s.pending = true;
    try {
      turn.ctx = s.output ||= new (window.AudioContext || window.webkitAudioContext)();
      const result = await chatSend(text);
      if (!result || result.error || s.pending) end(s);
      else s.ticket = null;
    } catch { end(s); }
  }
  s.stream.getAudioTracks().forEach(track => { track.enabled = true; });
  phase(s, "listening");
  whisperStart(turn).catch(error => {
    if (session === s) toast(whisperMicError(error), "err");
    end(s);
  });
}

const fastKey = "chat-handsfree-fast";

function confirmConversation() {
  const dialog = document.createElement("dialog");
  dialog.className = "ask ask-ok";
  dialog.innerHTML = `<form method="dialog">
    <h3>${esc(tr("ハンズフリー音声会話"))}</h3>
    <p class="ask-hint" data-talk-consent></p>
    <div class="ds-check"><input type="checkbox" id="talk-fast" data-talk-fast aria-describedby="talk-fast-hint">
      <label for="talk-fast">${esc(tr("高速モード"))}</label></div>
    <p class="ask-hint" id="talk-fast-hint">${esc(tr("短い一文で結論から話します。対応するAIでは考える深さを浅くします。通常のチャット設定は変わりません。"))}</p>
    ${askActions(tr("音声会話を開始"))}</form>`;
  const fast = dialog.querySelector("[data-talk-fast]");
  try { fast.checked = localStorage.getItem(fastKey) === "on"; } catch { /* Optional preference. */ }
  function updateConsent() {
    const pause = (fast.checked ? 0.6 : 0.8).toLocaleString(uiLocale());
    dialog.querySelector("[data-talk-consent]").textContent = tr("約{0}〜1.3秒黙ると、聞き取った内容をこの会話のAIに自動送信します。読み上げ中もマイクがオンになり、話しかけると割り込めます。Escで終了します。", { 0: pause });
  }
  fast.addEventListener("change", updateConsent);
  updateConsent();
  document.body.appendChild(dialog);
  return new Promise(resolve => {
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(dialog.returnValue === "ok" ? fast.checked : null);
    }, { once: true });
    showDismissibleDialog(dialog);
    dialog.querySelector('button[value="ok"]').focus();
  });
}

async function begin() {
  const pane = CH.panes[CH.ap];
  const s = { pane, msgs: pane.msgs, phase: "opening" };
  if (!WHISPER.ready) {
    await whisperStatus();
    if (!WHISPER.ready) {
      if (WHISPER.can && !WHISPER.prep?.running) toast(tr("高精度の音声入力を準備してください"), "warn",
        { label: tr("準備する"), run: whisperPrepare });
      else toast(tr("高精度の音声入力を準備してください"), "warn");
      return;
    }
  }
  const canStart = () => !session && foreground(s) && empty(pane) && !chatLocked() && !chatHistoryLoading(pane)
    && !VOICE.on && !WHISPER.on && !WHISPER.busy && !WHISPER.starting;
  if (!canStart()) return toast(tr("返事や音声入力が終わり、入力欄と添付が空のときに開始できます"));
  if (document.querySelector("[data-talk-fast]")) return;
  s.fast = await confirmConversation();
  if (s.fast === null || !canStart()) return;
  try { localStorage.setItem(fastKey, s.fast ? "on" : "off"); } catch { /* Session only. */ }
  stopPlayback();
  session = s;
  // Load weights during the first question, after explicit opt-in.
  if (uiLocale().startsWith("ja")) {
    try {
      const voice = JSON.parse(localStorage.getItem("chat-speech:" + uiLocale()))?.voice;
      if (!voice || voice === qwenId) warmQwen();
      else if (typeof voice === "string" && voice.startsWith("iro:")) warmQwen(voice.slice(4));
    } catch { /* A missing preference store must not block recording. */ }
  }
  s.bar = document.createElement("div");
  s.bar.className = "ct-talk-bar";
  s.bar.innerHTML = headphones + '<span role="status"></span><button type="button" class="ds-btn sm" data-talk-end>' +
    esc(tr("音声会話を終了")) + '</button>';
  paint();
  const started = Date.now();
  s.guard = setInterval(() => {
    if (!valid(s) || Date.now() - started > WHISPER_MAX_SEC * 1000 ||
        (s.phase === "listening" && Date.now() - s.turn.lastVoice > 60000)) end(s);
  }, 250);
  try {
    s.ctx = new (window.AudioContext || window.webkitAudioContext)();
    s.output = new (window.AudioContext || window.webkitAudioContext)();
    const resume = Promise.all([s.ctx.resume(), s.output.resume()]).catch(() => end(s));
    const stream = await navigator.mediaDevices.getUserMedia({ audio: {
      echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1,
    } });
    if (session !== s) { stream.getTracks().forEach(t => t.stop()); return; }
    s.stream = stream;
    prepare(s);
    stream.getAudioTracks().forEach(t => t.addEventListener("ended", () => end(s)));
    await resume;
    listen(s);
  } catch (error) {
    if (session === s) toast(whisperMicError(error), "err");
    end(s);
  }
}

function mount(stop) {
  stopPlayback = stop;
  if (session && !valid(session)) end(session);
  if (typeof route !== "function" || !SERVED || route() !== "chat") return;
  for (const mic of document.querySelectorAll(".chat-actions [data-chat-mic]")) {
    if (mic.parentElement.querySelector("[data-talk-toggle]")) continue;
    const button = document.createElement("button");
    button.className = "btn chat-action-icon";
    button.type = "button";
    button.dataset.talkToggle = "";
    button.innerHTML = headphones;
    mic.before(button);
  }
  paint();
}

function claim(run) {
  const s = session;
  if (!s) return;
  if (!s.pending || s.msgs !== run.msgs || !valid(s)) return end(s);
  s.pending = false;
  if (s.fast) run.voiceFast = true;
  s.claimed = true;
  if (s.ticket) run.voiceTicket = s.ticket;
  return s.turn;
}

document.addEventListener("click", event => {
  if (event.target.closest("[data-talk-toggle],[data-talk-end]")) {
    if (session) end(session);
    else begin();
  } else if (session && event.target.closest("[data-chat-mic],[data-chat-send],[data-chat-stop],[data-ct-voice],[data-ct-speak],[data-ct-recap],[data-ct-recap-speak]")) {
    // A click on a red microphone means stop, not start another recording.
    if (WHISPER.turn && event.target.closest("[data-chat-mic]")) event.stopPropagation();
    end(session);
  }
}, true);
document.addEventListener("input", e => { if (session && e.target === chatTa()) end(session); }, true);
document.addEventListener("keydown", e => {
  if (e.key === "Escape" || (e.ctrlKey && e.key.toLowerCase() === "m")) end(session);
}, true);
document.addEventListener("visibilitychange", () => { if (document.hidden) end(session); });
window.addEventListener("blur", () => { if (session?.phase !== "opening") end(session); });
window.addEventListener("pagehide", () => end(session));
window.addEventListener("hashchange", () => end(session));
export const handsFree = { mount, claim };
