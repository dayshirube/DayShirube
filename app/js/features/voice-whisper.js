/* Bridge — 高精度の音声入力（Whisper を PC の中で動かす。tools/voice.py）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。
 * 準備ができていれば、チャットのマイク（chat.js の voiceToggle）はこちらを使う。話している間は録るだけで、
 * もう一度押すと 16kHz・モノラルの WAV にしてサーバーへ送り、句読点つきの文を入力欄の続きに入れる。
 * 準備ができていなければ、いままでのブラウザの音声認識（Web Speech API）を使い、1回だけ準備を勧める。 */
"use strict";

const WHISPER = { ready: false, can: false, prep: null, on: false, busy: false, p: null, key: "", stream: null, ctx: null, proc: null, bufs: [], rate: 48000, peak: 0, t0: 0, timer: 0, offered: false };
const WHISPER_RATE = 16000, WHISPER_MAX_SEC = 12 * 60;
const whisperOn = (P) => (WHISPER.on || WHISPER.busy) && WHISPER.p === P;
const whisperKey = (P) => P.cur || P.draftSlot || "__new";

function whisperApply(s) {
  WHISPER.ready = !!s.ready; WHISPER.can = !!s.can_prepare; WHISPER.prep = s.prep || null;
}
async function whisperStatus() {
  if (!SERVED) return;
  try { whisperApply(await api("/api/voice", { action: "status" })); WHISPER.stale = false; } catch { WHISPER.stale = true; }
}
// 準備（whisper.cpp とモデル 約570MB）。進み具合をトーストで見せ、終わったら知らせる
async function whisperPrepare() {
  try { whisperApply(await api("/api/voice", { action: "prepare" })); } catch (e) { toast(tr("音声入力の準備を始められませんでした: {error}", { error: e.message }), "err"); return; }
  const tick = async () => {
    await whisperStatus();
    const p = WHISPER.prep || {};
    if (WHISPER.ready) { toast(tr("高精度の音声入力が使えます（マイクを押して話し、もう一度押すと文字になります）")); voiceBtn(); return; }
    if (p.step === "error") { toast(tr("音声入力の準備に失敗しました: {error}", { error: p.error }), "err"); return; }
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

function whisperTip(P) {
  const ta = chatTa(CH.panes.indexOf(P)); if (!ta) return;
  if (WHISPER.on) {
    const s = Math.floor((Date.now() - WHISPER.t0) / 1000);
    ta.placeholder = tr("聞いています… {time}（区切りごとに文字になります。もう一度押すと止まります）", { time: `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` });
  } else if (WHISPER.busy) ta.placeholder = tr("文字にしています…");
  else ta.placeholder = ta.dataset.ph0 ?? ta.placeholder;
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
// 話の区切り（無音が SEG_GAP 秒）ごとに、その区切りの音だけを送って文字にし、入力欄に順に足す（話しながら文字が出る）
const SEG_GAP = 0.6, SEG_MIN_VOICE = 0.25, SEG_MAX = 25;
async function whisperStart() {
  const P = CH.panes[CH.ap];
  try {
    WHISPER.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
  } catch (e) { toast(whisperMicError(e), "err"); return; }
  const ctx = WHISPER.ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === "suspended") ctx.resume().catch(() => {});   // Safari: マイクの許可を待つ間に押した扱いが切れると、止まった状態で作られる
  const src = ctx.createMediaStreamSource(WHISPER.stream);
  const proc = WHISPER.proc = ctx.createScriptProcessor(4096, 1, 1);
  Object.assign(WHISPER, { on: true, p: P, key: whisperKey(P), bufs: [], rate: ctx.sampleRate, peak: 0, t0: Date.now(),
    sid: (WHISPER.sid || 0) + 1, voiced: 0, silent: 0, segSec: 0, segPeak: 0, floor: 0.01, got: "", chain: Promise.resolve(), pending: 0 });
  proc.onaudioprocess = (ev) => {
    const d = ev.inputBuffer.getChannelData(0), sec = d.length / WHISPER.rate; WHISPER.bufs.push(new Float32Array(d)); WHISPER.segSec += sec;
    let s = 0; for (let i = 0; i < d.length; i++) s += d[i] * d[i];
    const rms = Math.sqrt(s / d.length); WHISPER.peak = Math.max(WHISPER.peak, rms); WHISPER.segPeak = Math.max(WHISPER.segPeak, rms); whisperLevel(rms);
    if (rms > Math.max(0.012, WHISPER.floor * 3)) { WHISPER.voiced += sec; WHISPER.silent = 0; }
    else { WHISPER.silent += sec; WHISPER.floor = WHISPER.floor * 0.9 + rms * 0.1; }   // 周りの音の大きさに合わせる
    if (WHISPER.voiced >= SEG_MIN_VOICE && (WHISPER.silent >= SEG_GAP || WHISPER.segSec >= SEG_MAX)) whisperFlush();
    else if (WHISPER.voiced < SEG_MIN_VOICE && WHISPER.segSec > 2) {   // 黙っている間の音はためない（話し始めの0.5秒だけ残す）
      const keep = Math.ceil((0.5 * WHISPER.rate) / d.length); WHISPER.bufs = WHISPER.bufs.slice(-keep); WHISPER.segSec = keep * sec; WHISPER.voiced = 0;
    }
  };
  src.connect(proc); proc.connect(ctx.destination);
  const ta = chatTa(CH.panes.indexOf(P)); if (ta && ta.dataset.ph0 == null) ta.dataset.ph0 = ta.placeholder;
  WHISPER.timer = setInterval(() => { whisperTip(P); if (Date.now() - WHISPER.t0 > WHISPER_MAX_SEC * 1000) whisperStop(); }, 500);
  whisperTip(P); voiceBtn(); ta?.focus();
}
// いまの区切りを送る（順番を守るため、前の区切りの文が返ってから送る）
function whisperFlush() {
  const bufs = WHISPER.bufs, rate = WHISPER.rate, P = WHISPER.p, key = WHISPER.key, sid = WHISPER.sid;
  Object.assign(WHISPER, { bufs: [], segSec: 0, voiced: 0, silent: 0, segPeak: 0 });
  const { blob, sec } = whisperWav(bufs, rate);
  if (sec < 0.3) return;
  WHISPER.pending++; whisperTip(P);
  WHISPER.chain = WHISPER.chain.then(async () => {
    try {
      if (WHISPER.sid !== sid) return;
      const q = new URLSearchParams({ lang: uiLocale().slice(0, 2), prev: WHISPER.got.slice(-120) });
      const r = await fetch(`/api/voice/transcribe?${q}`, { method: "POST", headers: { "Content-Type": "audio/wav", "X-Focus": "1" }, body: blob });
      const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
      if (!r.ok || j.error) throw new Error(j.error || `HTTP ${r.status}`);
      const text = (j.text || "").trim();
      if (!text || WHISPER.sid !== sid) return;
      if (whisperKey(P) !== key) { toast(tr("会話を切り替えたので、書き起こしは入れませんでした"), "err"); return; }
      const cur = P.draft || "", sep = cur && !/\s$/.test(cur) && /[A-Za-z0-9.,!?]$/.test(cur) && /^[A-Za-z0-9]/.test(text) ? " " : "";
      P.draft = cur + sep + text; WHISPER.got += text;
      const ta = chatTa(CH.panes.indexOf(P)); if (ta) { ta.value = P.draft; chatGrow(ta); ta.scrollTop = ta.scrollHeight; }
    } catch (e) { if (WHISPER.sid === sid) toast(tr("文字にできませんでした: {error}", { error: e.message }), "err"); }
    finally { WHISPER.pending--; whisperTip(P); }
  });
}
function whisperRelease() {
  clearInterval(WHISPER.timer); WHISPER.on = false;
  try { WHISPER.proc?.disconnect(); } catch {}
  WHISPER.stream?.getTracks().forEach((t) => t.stop()); WHISPER.ctx?.close().catch(() => {});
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
  if (!WHISPER.on) return;
  const P = WHISPER.p, peak = WHISPER.peak;
  whisperRelease();
  if (cancel) { WHISPER.sid++; WHISPER.bufs = []; WHISPER.p = null; whisperTip(P); voiceBtn(); return; }
  if (WHISPER.voiced >= 0.1 || WHISPER.segPeak >= 0.01) whisperFlush(); else WHISPER.bufs = [];   // 残りの区切り（小さい声も Whisper に任せる）
  WHISPER.busy = true; whisperTip(P); voiceBtn();
  const sid = WHISPER.sid; await WHISPER.chain;
  if (WHISPER.sid !== sid) return;
  if (!WHISPER.got) toast(peak < 0.01 ? tr("声が聞き取れませんでした（マイクの選択と音量を確かめてください）") : tr("声が聞き取れませんでした"), "err");
  WHISPER.busy = false; WHISPER.p = null; whisperTip(P); voiceBtn(); chatTa(CH.panes.indexOf(P))?.focus();
}
function whisperToggle() {
  if (WHISPER.busy) return;
  if (WHISPER.on) { whisperStop(); return; }
  whisperStart();
}
whisperStatus();
