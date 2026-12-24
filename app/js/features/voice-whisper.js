/* Local dictation with Whisper (tools/voice.py).
 * Send each spoken segment as a 16 kHz mono WAV and append the result to the chat draft. */
"use strict";

const WHISPER = { ready: false, can: false, prep: null, on: false, busy: false, p: null, key: "", stream: null, ctx: null, proc: null, bufs: [], rate: 48000, peak: 0, t0: 0, timer: 0, offered: false };
const WHISPER_RATE = 16000, WHISPER_MAX_SEC = 12 * 60;
const whisperOn = (P) => (WHISPER.on || WHISPER.busy) && WHISPER.p === P;
const whisperKey = (P) => P.cur || P.draftSlot || "__new";

function whisperApply(s) {
  WHISPER.ready = !!s.ready; WHISPER.can = !!s.can_prepare; WHISPER.prep = s.prep || null;
  WHISPER.setup = s;
}
async function whisperStatus() {
  if (!SERVED) return;
  const ready = WHISPER.ready;
  try { whisperApply(await api("/api/voice", { action: "status" })); WHISPER.stale = false; } catch { WHISPER.stale = true; }
  if (ready !== WHISPER.ready && typeof voiceBtn === "function") voiceBtn();
  voiceSetupPaint();   // voice-setup.js
}
// 準備（whisper.cpp とモデル 約570MB）。進み具合をトーストで見せ、終わったら知らせる
async function whisperPrepare() {
  try { whisperApply(await api("/api/voice", { action: "prepare" })); } catch (e) { toast(tr("音声入力の準備を始められませんでした: {error}", { error: e.message }), "err"); return; }
  const tick = async () => {
    await whisperStatus();
    const p = WHISPER.prep || {};
    if (WHISPER.ready) { toast(tr("高精度の音声入力が使えます（マイクを押して話し、もう一度押すと文字になります）")); voiceBtn(); return; }
    if (p.step === "error") { toast(tr("音声入力の準備に失敗しました: {error}", { error: tr(p.error) }), "err", setTab() === "ai" && route() === "settings" ? null : { lead: "", label: tr("設定を開く"), run: () => { location.hash = "#/settings?tab=ai"; } }); return; }
    const pct = p.total ? Math.floor((p.done / p.total) * 100) : 0;
    toast(p.step === "model" ? tr("音声入力のモデルを取り寄せています… {pct}%", { pct }) : tr("音声入力の部品を入れています…"));
    setTimeout(tick, 1500);
  };
  tick();
}
// 準備がまだのとき、マイクを押したら1回だけ勧める（今回はいままでの方式で聞く）
function whisperOffer() {
  if (WHISPER.ready || !WHISPER.can || WHISPER.offered || WHISPER.prep?.running) return;
  WHISPER.offered = true;
  toast(tr("聞き取りの精度を上げられます（PC の中で Whisper を使う。初回に約570MB を取り寄せ）"), "ok", { label: tr("準備する"), run: whisperPrepare });
}

function whisperLevel(v) { $$(".chat-mic.rec").forEach((b) => b.style.setProperty("--lvl", Math.min(1, v * 6).toFixed(2))); }

// マイクを開けなかった理由を、直し方が分かる言葉に（e.name は getUserMedia の DOMException）
function whisperMicError(e) {
  const n = e?.name || "";
  if (!navigator.mediaDevices?.getUserMedia) return tr("この開き方ではマイクを使えません（http://localhost:… のアドレスで開いてください）");
  if (n === "NotAllowedError" || n === "SecurityError") return tr("マイクが許可されていません（アドレスバー左のアイコンでこのページを許可し、システム設定 › プライバシーとセキュリティ › マイクでブラウザをオン）");
  if (n === "NotFoundError" || n === "OverconstrainedError") return tr("マイクが見つかりません（システム設定 › サウンド › 入力を確かめてください）");
  if (n === "NotReadableError" || n === "AbortError") return tr("マイクを開けませんでした（ほかのアプリが使っているかもしれません）");
  return tr("マイクが使えません: {error}", { error: `${n} ${e?.message || ""}`.trim() });
}
// Give short utterances more time for a following word.
const SEG_GAP = 0.4, SHORT_SEG_GAP = 0.6, SEG_MIN_VOICE = 0.25, SEG_MAX = 25;
function whisperProject(P) {
  if (!P.cur && !P.place) return P.proj || "";
  const cwd = chatCwd(P);
  const folders = (D.folders || []).filter((f) => f.project && chatPathIn(cwd, f.path));
  return folders.sort((a, b) => b.path.length - a.path.length)[0]?.project || "";
}
async function whisperStart(turn = null) {
  const P = CH.panes[CH.ap], key = whisperKey(P);
  let stream;
  try {
    stream = turn?.stream || await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
  } catch (e) { toast(whisperMicError(e), "err"); return; }
  if (CH.panes[CH.ap] !== P || whisperKey(P) !== key || !chatVisible(CH.ap)) {
    stream.getTracks().forEach((t) => t.stop());
    return;
  }
  const preview = { enabled: false, pending: 0, text: "", next: 0.8 };
  api("/api/voice", { action: "warmup" }).then(r => { preview.enabled = !!r.warmed; }).catch(() => {});
  WHISPER.stream = stream;
  WHISPER.turn = turn;
  const ctx = WHISPER.ctx = turn?.input || new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === "suspended") ctx.resume().catch(() => {});   // Safari: マイクの許可を待つ間に押した扱いが切れると、止まった状態で作られる
  const src = WHISPER.src = ctx.createMediaStreamSource(WHISPER.stream);
  const proc = WHISPER.proc = ctx.createScriptProcessor(2048, 1, 1);
  Object.assign(WHISPER, { on: true, p: P, key, project: whisperProject(P), bufs: [], rate: ctx.sampleRate, peak: 0, t0: Date.now(),
    sid: (WHISPER.sid || 0) + 1, voiced: 0, silent: 0, segSec: 0, segPeak: 0, floor: 0.01, got: "",
    preview, levels: Array(DICTATION_LEVELS).fill(0), chain: Promise.resolve() });
  // The interruption detector already heard the first syllables on this clock.
  if (turn?.prefix?.length) {
    WHISPER.bufs = turn.prefix;
    WHISPER.segSec = turn.prefix.reduce((n, b) => n + b.length, 0) / ctx.sampleRate;
    WHISPER.voiced = SEG_MIN_VOICE;
    turn.heard = true;
    turn.prefix = null;
  }
  proc.onaudioprocess = (ev) => {
    const d = ev.inputBuffer.getChannelData(0), sec = d.length / WHISPER.rate; WHISPER.bufs.push(new Float32Array(d)); WHISPER.segSec += sec;
    let s = 0; for (let i = 0; i < d.length; i++) s += d[i] * d[i];
    const rms = Math.sqrt(s / d.length); WHISPER.peak = Math.max(WHISPER.peak, rms); WHISPER.segPeak = Math.max(WHISPER.segPeak, rms); whisperLevel(rms);
    dictationMeterPush(P, rms);
    if (rms > Math.max(0.012, WHISPER.floor * 3)) { WHISPER.voiced += sec; WHISPER.silent = 0; }
    else { WHISPER.silent += sec; WHISPER.floor = WHISPER.floor * 0.9 + rms * 0.1; }   // 周りの音の大きさに合わせる
    if (turn) {
      if (!WHISPER.silent) {
        turn.lastVoice = Date.now();
        // A resumed phrase invalidates the entire speculative transcript.
        turn.early = null;
      }
      if (WHISPER.voiced >= SEG_MIN_VOICE) turn.heard = true;
      // Start full-quality recognition during the existing silence window.
      // Only a continuous pause can commit it. Never submit preview captions.
      const decodeGap = WHISPER.voiced >= 0.5 ? 0.24 : 0.4;
      if (turn.heard && WHISPER.silent >= decodeGap && WHISPER.voiced >= 0.1 &&
          !preview.pending && !turn.early && !turn.decoding) {
        const { blob } = whisperWav(WHISPER.bufs, WHISPER.rate);
        turn.decoding = true;
        const early = turn.early = {};
        early.result = whisperRecognize(blob, true).then(text => {
          // Shorten the wait only after explicit endings, never for a partial caption.
          early.complete = /[?？]$|(?:ですか|ますか|ください|お願いします)[。！!]?$/u.test(text);
          return text;
        }).catch(() => "").finally(() => { turn.decoding = false; });
      }
      const endGap = turn.fast ? 0.6 : 0.8;
      if (turn.heard && WHISPER.silent >= (turn.early?.complete ? endGap : 1.3)) {
        turn.processing();
        whisperStop();
        return;
      }
    }
    const gap = WHISPER.voiced >= 0.7 ? SEG_GAP : SHORT_SEG_GAP;
    if (WHISPER.voiced >= SEG_MIN_VOICE && ((!turn && WHISPER.silent >= gap) || WHISPER.segSec >= SEG_MAX)) whisperFlush();
    else if (!WHISPER.silent && WHISPER.voiced >= preview.next) whisperPreview(preview, P, key);
    else if (WHISPER.voiced < SEG_MIN_VOICE && WHISPER.segSec > 2) {   // 黙っている間の音はためない（話し始めの0.5秒だけ残す）
      const keep = Math.ceil((0.5 * WHISPER.rate) / d.length); WHISPER.bufs = WHISPER.bufs.slice(-keep); WHISPER.segSec = keep * sec; WHISPER.voiced = 0;
    }
  };
  src.connect(proc); proc.connect(ctx.destination);
  WHISPER.timer = setInterval(() => { dictationMeterClock(P); if (Date.now() - WHISPER.t0 > WHISPER_MAX_SEC * 1000) whisperStop(); }, 250);
  voiceBtn(); chatTa(CH.panes.indexOf(P))?.focus();
}
function whisperCaption(P, preview, text) {
  preview.text = text;
  const node = dictationMeter(P)?.querySelector(".chat-dictation-preview");
  if (node) {
    node.textContent = text;
    node.scrollLeft = node.scrollWidth;
  }
}

// Never enqueue previews. A new segment replaces the buffer array, invalidating late replies.
async function whisperPreview(preview, P, key) {
  if (!preview.enabled || preview.pending || preview.running) return;
  const { bufs, rate } = WHISPER;
  preview.running = true;
  const started = performance.now(), voiced = WHISPER.voiced;
  preview.next = voiced + 1.0;
  try {
    const tail = bufs.slice(-Math.ceil(6 * rate / bufs[0].length));
    const q = new URLSearchParams({ lang: uiLocale().slice(0, 2), preview: "1" });
    const r = await fetch(`/api/voice/transcribe?${q}`, { method: "POST", headers: { "Content-Type": "audio/wav", "X-Focus": "1" }, body: whisperWav(tail, rate).blob });
    if (!r.ok) throw new Error("Preview unavailable");
    const { text } = await r.json();
    if (text && WHISPER.on && WHISPER.bufs === bufs && whisperKey(P) === key) whisperCaption(P, preview, text);
  } catch {
    preview.enabled = false;
  } finally {
    // Leave the decoder time for final segments on slower machines.
    if (WHISPER.bufs === bufs) {
      const elapsed = (performance.now() - started) / 1000;
      preview.next = Math.max(preview.next, voiced + Math.min(1.8, 2 * elapsed));
    }
    preview.running = false;
  }
}

async function whisperRecognize(blob, conversation = false) {
  const q = new URLSearchParams({ lang: uiLocale().slice(0, 2), prev: WHISPER.got.slice(-120) });
  if (conversation) q.set("conversation", "1");
  if (WHISPER.project) q.set("project", WHISPER.project);
  const r = await fetch(`/api/voice/transcribe?${q}`, { method: "POST", headers: { "Content-Type": "audio/wav", "X-Focus": "1" }, body: blob });
  const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok || j.error) throw new Error(j.error || `HTTP ${r.status}`);
  return (j.text || "").trim();
}

function whisperFlush() {
  const bufs = WHISPER.bufs, rate = WHISPER.rate, P = WHISPER.p, key = WHISPER.key, sid = WHISPER.sid;
  Object.assign(WHISPER, { bufs: [], segSec: 0, voiced: 0, silent: 0, segPeak: 0 });
  const preview = WHISPER.preview, turn = WHISPER.turn;
  const early = turn?.early?.result;
  if (turn) turn.early = null;
  if (bufs.reduce((size, buf) => size + buf.length, 0) < rate * 0.3) return;
  preview.next = 0.8;
  preview.pending++;
  WHISPER.chain = WHISPER.chain.then(async () => {
    try {
      if (WHISPER.sid !== sid) return;
      const cached = await early;
      if (WHISPER.sid !== sid) return;
      const text = cached || await whisperRecognize(whisperWav(bufs, rate).blob);
      if (WHISPER.sid !== sid) return;
      if (turn) {
        if (!text) turn.failed = true;
        else WHISPER.got += (WHISPER.got ? " " : "") + text;
        return;
      }
      if (!text) return;
      if (whisperKey(P) !== key) { toast(tr("会話を切り替えたので、書き起こしは入れませんでした"), "err"); return; }
      const cur = P.draft || "", sep = cur && !/\s$/.test(cur) && /[A-Za-z0-9.,!?]$/.test(cur) && /^[A-Za-z0-9]/.test(text) ? " " : "";
      P.draft = cur + sep + text; WHISPER.got += text;
      P.dictationKey = key;
      dictationShow(P, cur, sep + text);
    } catch (e) {
      if (turn) turn.failed = true;
      if (WHISPER.sid === sid) toast(tr("文字にできませんでした: {error}", { error: e.message }), "err"); }
    finally {
      preview.pending--;
      if (WHISPER.sid === sid) whisperCaption(P, preview, "");
    }
  });
}
function whisperRelease() {
  clearInterval(WHISPER.timer); WHISPER.on = false;
  if (WHISPER.proc) WHISPER.proc.onaudioprocess = null;
  try { WHISPER.proc?.disconnect(); } catch {}
  WHISPER.src?.disconnect();
  WHISPER.src = null;
  if (WHISPER.turn) {
    WHISPER.stream?.getAudioTracks().forEach(t => { t.enabled = false; });
  } else {
    WHISPER.stream?.getTracks().forEach(t => t.stop());
    WHISPER.ctx?.close().catch(() => {});
  }
  WHISPER.stream = WHISPER.ctx = WHISPER.proc = null;
}
// 録った音を 16kHz・モノラルに落とす（区間の平均。折り返しの雑音を抑える）→ 16bit の WAV
function whisperWav(bufs, rate) {
  let n = 0; for (const b of bufs) n += b.length;
  const all = new Float32Array(n); let o = 0; for (const b of bufs) { all.set(b, o); o += b.length; }
  const step = rate / WHISPER_RATE, len = Math.floor(n / step), pcm = new Int16Array(len);
  for (let i = 0; i < len; i++) {
    const a = Math.floor(i * step), z = Math.max(a + 1, Math.floor((i + 1) * step)); let s = 0;
    for (let j = a; j < z && j < n; j++) s += all[j];
    const v = Math.max(-1, Math.min(1, s / (z - a))); pcm[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  const buf = new ArrayBuffer(44 + pcm.length * 2), dv = new DataView(buf), w = (p, s) => [...s].forEach((c, i) => dv.setUint8(p + i, c.charCodeAt(0)));
  w(0, "RIFF"); dv.setUint32(4, 36 + pcm.length * 2, true); w(8, "WAVE"); w(12, "fmt "); dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, WHISPER_RATE, true); dv.setUint32(28, WHISPER_RATE * 2, true);
  dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, "data"); dv.setUint32(40, pcm.length * 2, true);
  new Int16Array(buf, 44).set(pcm);
  return { blob: new Blob([buf], { type: "audio/wav" }), sec: len / WHISPER_RATE };
}
// 止める → 残りの区切りを文字にして、入力欄の続きに入れる（cancel のときは捨てる）
async function whisperStop(cancel = false) {
  if (!WHISPER.on && !(cancel && WHISPER.busy)) return;
  const P = WHISPER.p, peak = WHISPER.peak, turn = WHISPER.turn;
  whisperRelease();
  if (cancel) {
    whisperCaption(P, WHISPER.preview, "");
    Object.assign(WHISPER, { sid: WHISPER.sid + 1, busy: false, bufs: [], p: null });
    WHISPER.turn = null;
    voiceBtn();
    turn?.cancel();
    return;
  }
  if (turn ? WHISPER.voiced >= 0.1 : WHISPER.voiced >= 0.1 || WHISPER.segPeak >= 0.01) whisperFlush();
  else WHISPER.bufs = [];
  WHISPER.busy = true; voiceBtn();
  const sid = WHISPER.sid; await WHISPER.chain;
  if (WHISPER.sid !== sid) return;
  if (!WHISPER.got) toast(peak < 0.01 ? tr("声が聞き取れませんでした（マイクの選択と音量を確かめてください）") : tr("声が聞き取れませんでした"), "err");
  WHISPER.busy = false; WHISPER.p = null; WHISPER.turn = null; voiceBtn();
  if (turn) return turn.submit(WHISPER.got);
  if (CH.panes[CH.ap] === P) chatTa()?.focus();
}
function whisperToggle() {
  if (WHISPER.busy || WHISPER.starting) return;
  if (WHISPER.on) { whisperStop(); return; }
  WHISPER.starting = true;
  whisperStart().catch((e) => {
    whisperRelease();
    toast(whisperMicError(e), "err");
  }).finally(() => { WHISPER.starting = false; });
}
whisperStatus();
