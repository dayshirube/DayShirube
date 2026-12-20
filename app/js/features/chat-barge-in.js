/* Keep the microphone clock running while pausing just the reply. No audio
 * goes to the recognizer until voice continues past the speaker's tail. */
export function monitorVoice(input, stream, job, interrupt) {
  const source = input.createMediaStreamSource(stream);
  const proc = input.createScriptProcessor(2048, 1, 1);
  const step = proc.bufferSize / input.sampleRate;
  const recent = [];
  let voiced = 0, elapsed = 0, confirmed = 0, paused = false, native = false;
  const output = job.turn.ctx;
  function resume() {
    if (!paused) return;
    paused = false;
    if (native) window.speechSynthesis.resume();
    else if (output.state !== "closed") output.resume().catch(() => {});
    voiced = elapsed = confirmed = 0;
  }
  function detach() {
    proc.onaudioprocess = null;
    source.disconnect();
    proc.disconnect();
    stream.getAudioTracks().forEach(t => { t.enabled = false; });
    resume();
  }
  proc.onaudioprocess = event => {
    const data = event.inputBuffer.getChannelData(0);
    recent.push(data.slice());
    if (recent.length * step > 0.95) recent.shift();
    let power = 0;
    for (const sample of data) power += sample * sample;
    const loud = power / data.length > 0.024 ** 2;
    if (!paused) {
      voiced = Math.max(0, voiced + (loud ? step : -2 * step));
      if (voiced < 0.15) return;
      paused = true;
      native = !!job.utterance;
      if (native) window.speechSynthesis.pause();
      else output.suspend().catch(() => {});
      return;
    }
    elapsed += step;
    // A click or playback leaking through the echo canceller should die away.
    if (elapsed > 0.14 && loud) confirmed += step;
    if (confirmed >= 0.1) {
      interrupt(recent);
    } else if (elapsed >= 0.36) resume();
  };
  source.connect(proc);
  proc.connect(input.destination);
  stream.getAudioTracks().forEach(t => { t.enabled = true; });
  return detach;
}

export function resemblesReply(text, lines) {
  const clean = s => s.normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "");
  const heard = clean(text), reply = clean(lines.join(""));
  if (!heard || reply.includes(heard)) return true;
  // Allow small spelling differences in longer echo transcripts.
  if (heard.length < 6) return false;
  let hits = 0;
  for (let i = 1; i < heard.length; i++) {
    if (reply.includes(heard.slice(i - 1, i + 1))) hits++;
  }
  return hits / (heard.length - 1) >= 0.8;
}
