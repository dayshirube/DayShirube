/* Who is speaking in a transcript (recorder-text.js). The whole recording is compared first by tools/speakers.py on this
 * computer, then each stretch of speech is cut where the voice changes, so that a line holds one person. */
"use strict";

const SPK = { asked: false };
const SPK_MIN = 0.6;   // seconds: a shorter stretch stays with its neighbour
const spkApi = (action, job) => api("/api/voice/speakers", { action, job });
const spkWait = (ms) => new Promise((ok) => setTimeout(ok, ms));
function spkNote(text) { RECT.note = text; const b = $("[data-rec-text-stop]"); if (b) b.firstElementChild.textContent = rectLabel(); }

// True when voices can be told apart. Offers the one-time download once per session
async function spkReady() {
  try {
    let s = await spkApi("status");
    if (s.ready || !s.can_prepare) return s.ready;
    if (!s.prep.running) {
      if (SPK.asked) return false;
      SPK.asked = true;
      if (!await askOk(tr("話している人も分けますか？\n初回だけ約{0}MB を取り寄せます。音声は PC の外に出ません。", { 0: s.size_mb }), { ok: tr("分ける") })) return false;
      s = await spkApi("prepare");
    }
    while (s.prep.running && !RECT.stop) {
      spkNote(tr("準備しています… {0}%", { 0: s.prep.total ? Math.floor(s.prep.done / s.prep.total * 100) : 0 }));
      await spkWait(700); s = await spkApi("status");
    }
    if (s.prep.step === "error") throw new Error(s.prep.error);
    return s.ready;
  } catch (e) { toast(tr("話している人を分けずに続けます: {0}", { 0: e.message }), "warn"); return false; }
  finally { spkNote(""); }
}

// [[start, end, speaker]] in seconds, or null to go on without names
async function spkTurns(r) {
  let job = "";
  try {
    job = (await spkApi("open")).job;
    for (let part = 0, last = false; !last && !RECT.stop; part++) {
      spkNote(tr("話している人を調べています…"));
      const p = await rectPart(r.id, part); last = p.last;
      if (!p.pcm.length) continue;
      const pcm = new Int16Array(p.pcm.length);
      for (let i = 0; i < pcm.length; i++) pcm[i] = Math.max(-1, Math.min(1, p.pcm[i])) * 32767;
      const sent = await fetch(`/api/voice/speakers/sound?job=${encodeURIComponent(job)}`, { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-Focus": "1" }, body: pcm });
      const j = await sent.json(); if (!sent.ok || j.error) throw new Error(j.error || `HTTP ${sent.status}`);
    }
    if (RECT.stop) return null;
    let s = await spkApi("find", job);
    while (s.state === "finding" && !RECT.stop) { await spkWait(800); s = await spkApi("poll", job); }
    if (s.state === "error") throw new Error(s.error);
    return new Set((s.turns || []).map((t) => t[2])).size > 1 ? s.turns : null;   // one voice needs no label
  } catch (e) { toast(tr("話している人を分けずに続けます: {0}", { 0: e.message }), "warn"); return null; }
  finally { spkNote(""); if (job) spkApi("close", job).catch(() => {}); }
}

// Cut pieces {from, to} (samples, starting at `at` seconds) where the speaker changes, and add who speaks
function spkPieces(pieces, turns, at) {
  if (!turns) return pieces;
  const out = [];
  for (const x of pieces) {
    const start = at + x.from / RECT_RATE, end = at + x.to / RECT_RATE, runs = [];
    for (const [a, b, who] of turns) {
      const from = Math.max(a, start), to = Math.min(b, end), last = runs.at(-1);
      if (to - from <= 0) continue;
      if (last?.who === who) last.to = Math.max(last.to, to);
      else if (to - from >= SPK_MIN || !last) runs.push({ from, to, who });
    }
    if (runs.length > 1 && runs[0].to - runs[0].from < SPK_MIN) runs.shift();
    if (!runs.length) { out.push(x); continue; }
    runs.forEach((run, i) => {
      const cut = (p, q) => Math.round(((p.to + q.from) / 2 - at) * RECT_RATE);
      out.push({ from: i ? cut(runs[i - 1], run) : x.from, to: i < runs.length - 1 ? cut(run, runs[i + 1]) : x.to, who: run.who });
    });
  }
  return out;
}
const spkName = (who, before) => who && who !== before ? `**${tr("話者{0}", { 0: who })}** ` : "";
