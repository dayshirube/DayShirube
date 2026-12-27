/* Desktop-only speech. Schedule contiguous PCM buffers on the audio clock. */
const endpoint = "/api/voice/speech";
const headers = { "Content-Type": "application/json", "X-Focus": "1" };
const Audio = window.AudioContext || window.webkitAudioContext;
export const qwenId = "qwen3-tts:ono_anna";
export const qwenName = "Ono_Anna · Qwen3-TTS";
export async function installed() {
  if (!Audio || !uiLocale().startsWith("ja") || !/^https?:$/.test(location.protocol)) return false;
  try {
    const r = await fetch(endpoint, { method: "POST", headers, body: '{"action":"status","profiles":true}', signal: AbortSignal.timeout(3000) });
    return r.ok ? await r.json() : null;
  } catch { return false; }
}

export async function prepareSpeech() {
  const result = await fetch(endpoint, { method: "POST", headers, body: '{"action":"prepare"}' });
  if (!result.ok) throw Error("Voice setup unavailable");
  return result.json();
}

export function warmQwen(profile) {
  fetch(endpoint, { method: "POST", headers, body: JSON.stringify({action:"warmup", profile}) }).catch(() => {});
}

async function* frames(text, rate, signal, profile, fast, voice) {
  const response = await fetch(endpoint, { method: "POST", headers, signal, body: JSON.stringify({ text, rate, profile, voice, fast: profile ? fast : undefined }) });
  if (!response.ok) throw Error("Local speech unavailable");
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let pending = "", complete = false;
  for (;;) {
    const { value, done } = await reader.read();
    if (done && complete) return;
    if (done) throw Error("Incomplete speech");
    pending += decoder.decode(value, { stream: true });
    const lines = pending.split("\n");
    pending = lines.pop();
    for (const line of lines) {
      const record = JSON.parse(line);
      if (record.done) { complete = true; continue; }
      const bytes = Uint8Array.from(atob(record.pcm), c => c.charCodeAt(0));
      yield Float32Array.from(new Int16Array(bytes.buffer), n => n / 32768);
    }
  }
}

// Avoid a new model prefill and a second startup pause for each short list item.
function paragraphs(lines) {
  const groups = [];
  for (const line of lines) {
    const previous = groups.at(-1);
    if (previous && previous.length + line.length < 56) {
      groups[groups.length - 1] += (/[。！？，、.!?]$/.test(previous) ? "" : "。") + line;
    } else groups.push(line);
  }
  return groups;
}

export async function readQwen(job, rate, profile, fast, voice) {
  const controller = new AbortController(), signal = controller.signal;
  const ctx = job.turn?.ctx || new Audio();
  job.closeAudio = (cancel = true) => {
    if (cancel) controller.abort();
    if (!job.turn) ctx.close().catch(() => {});
  };
  await ctx.resume();
  let next = 0, finished;
  function schedule(samples) {
    const buffer = ctx.createBuffer(1, samples.length, 24000);
    buffer.copyToChannel(samples, 0);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    finished = new Promise(resolve => { source.onended = resolve; });
    next = Math.max(next, ctx.currentTime + 0.05);
    source.start(next);
    job.b.removeAttribute("aria-busy");
    job.started = true;
    next += buffer.duration;
  }
  for await (const text of job.stream || paragraphs(job.lines)) {
    if (signal.aborted) return;
    const waiting = [];
    const length = Array.from(text).length;
    // A complete short answer often runs past 16 characters in Japanese.
    const fastLead = job.turn?.fast && !job.started && length <= 24;
    const short = fastLead || (job.turn && length <= 16);
    const estimate = short ? Math.max(1.6, length * 0.24 / rate) : Math.max(3.5, length * 0.23 / rate);
    let start = ctx.currentTime, seconds = 0, playing = false;
    let firstFrame;
    for await (const samples of frames(text, rate, signal, profile, fast, voice)) {
      while (!signal.aborted && next - ctx.currentTime > 5) await new Promise(r => setTimeout(r, 100));
      if (signal.aborted) return;
      // Irodori completes synthesis before sending PCM. No decoder reserve needed.
      if (profile) {
        seconds += samples.length / 24000;
        schedule(samples);
        continue;
      }
      if (!seconds) start = Math.max(start, ctx.currentTime - 0.85);
      seconds += samples.length / 24000;
      waiting.push(samples);
      // A slow decoder needs more initial audio than a fast one. Count any
      // remaining playback of the previous paragraph towards that headroom.
      firstFrame ??= ctx.currentTime;
      // The first decode includes a one-off startup cost. Only discount it
      // once a second batch confirms that the decoder can keep up.
      const elapsed = ctx.currentTime - start;
      const recent = (ctx.currentTime - firstFrame) / Math.max(0.1, seconds - 0.3);
      const cost = fastLead && seconds >= 0.59 && recent > 0 && recent <= 1
        ? Math.max(recent, (elapsed - 0.2) / seconds) : elapsed / seconds;
      const remaining = Math.max(0, estimate - seconds);
      const lead = seconds + Math.max(0, next - ctx.currentTime);
      // Play the first 300 ms batch only if synthesis is comfortably ahead
      // of playback. Keep the larger buffer for slow starts and long replies.
      const reserve = short ? (cost <= 0.8 ? 0.3 : 0.55) : 0.8;
      if (!playing && lead < reserve + remaining * Math.max(0, cost - 0.9)) continue;
      playing = true;
      waiting.splice(0).forEach(schedule);
    }
    if (signal.aborted) return;
    if (!seconds) throw Error("Empty speech");
    waiting.forEach(schedule);
    next += 0.12;
  }
  await finished;
}
