/* Settings > AI: local dictation (Whisper). Get the program and the model ready with one press, or from files brought along
 * when this PC cannot reach the download sites. The server is tools/voice_setup.py; the state is WHISPER in voice-whisper.js. */
"use strict";

const VOICE_SETUP = { asked: false, sending: false };

function voiceSetupPanel() {
  if (!VOICE_SETUP.asked) { VOICE_SETUP.asked = true; whisperStatus(); }
  const s = WHISPER.setup, busy = VOICE_SETUP.sending || !!s?.prep?.running;
  const wrap = (actions, body) => `<section class="panel" data-voice-setup><div class="panel-head"><h2>${I.mic}${tr("高精度の音声入力")}</h2><span class="voice-setup-actions">${actions}</span></div>
    <div class="set-block"><p class="sub">${esc(tr("声を PC の中の Whisper で文字にします。音声は外に送りません。"))}</p>${body}</div></section>`;
  if (!s) return wrap("", WHISPER.stale ? `<p class="sub" role="status">${esc(tr("読み込めませんでした"))} <button type="button" class="btn sm" data-voice-retry>${tr("再試行")}</button></p>` : loadingShape("rows"));
  if (s.ready) return wrap(`<span class="badge st-done">${I.check}${tr("準備済み")}</span>`, "");
  if (!s.cli && !s.homebrew && !s.files.some((f) => f.id === "tool")) return wrap("", `<p class="sub">${esc(tr("この PC では文字起こしを使えません"))}</p>`);
  const files = s.files, p = s.prep || {}, pct = p.total ? Math.floor(p.done / p.total * 100) : 0;
  const line = p.step === "file" ? tr("ファイルを取り込んでいます… {pct}%", { pct })
    : p.step === "model" ? tr("音声入力のモデルを取り寄せています… {pct}%", { pct }) : tr("音声入力の部品を入れています…");
  const note = busy ? `<p class="sub voice-setup-note" role="status"><span class="motion-spinner" aria-hidden="true"></span><span>${esc(line)}</span></p>`
    : p.step === "error" ? `<p class="sub voice-setup-note" role="status">${I.alert}<span>${esc(tr(p.error))}</span></p>` : "";
  const rows = files.map((f) => `<li><span class="voice-setup-name">${esc(f.name)}</span><small class="sub">${f.size < 1e8 ? (f.size / 1e6).toFixed(1) : Math.round(f.size / 1e6)} MB</small>
    ${f.ready ? `<span class="badge st-done">${I.check}${tr("入っています")}</span>` : iconBtn(I.external, tr("配布元から取り寄せる"), "", { href: f.url }) + iconBtn(I.copy, tr("リンクをコピー"), `data-voice-url="${esc(f.url)}"`)}</li>`).join("");
  return wrap(`${s.can_prepare ? `<button type="button" class="btn sm primary" data-voice-prepare ${busy ? "disabled" : ""}>${tr("準備する")}</button>` : ""}
    <button type="button" class="btn sm" data-voice-files ${busy ? "disabled" : ""}>${I.upload}${tr("ファイルから入れる")}</button><input type="file" multiple hidden data-voice-input>`,
  `${note}${s.runtime_url ? `<p class="sub voice-setup-note">${I.alert}<span>${esc(tr("Microsoft Visual C++ の実行部品が足りません。入れてから、もう一度お試しください"))}</span>${iconBtn(I.external, tr("Microsoft から取り寄せる"), "", { href: s.runtime_url })}</p>` : ""}
    ${!s.cli && s.homebrew ? `<p class="sub">${esc(tr("聞き取りのプログラムは Homebrew の whisper-cpp を使います。"))}</p>` : ""}
    <ul class="voice-setup-files">${rows}</ul>
    <p class="sub">${esc(tr("この PC から配布元につながらないときは、別の PC で上のファイルを取り寄せ、［ファイルから入れる］で選んでください。"))}</p>`);
}

function voiceSetupPaint() {
  const panel = document.querySelector("[data-voice-setup]");
  if (!panel) return;
  const next = voiceSetupPanel();
  if (panel.outerHTML === next) return;
  const held = panel.contains(document.activeElement) && ["data-voice-prepare", "data-voice-files", "data-voice-retry"].find((a) => document.activeElement.hasAttribute(a));
  panel.outerHTML = next;
  if (held) document.querySelector(`[${held}]`)?.focus({ preventScroll: true });
}

async function voiceSetupSend(chosen) {
  if (VOICE_SETUP.sending || !chosen.length) return;
  const fail = (error) => toast(tr("ファイルを取り込めませんでした: {error}", { error }), "err");
  const known = chosen.filter((file) => WHISPER.setup.files.some((f) => f.size === file.size));   // the server checks the content
  if (known.length < chosen.length) { fail(tr("このファイルは使えません。一覧にあるファイルを選んでください")); if (!known.length) return; }
  VOICE_SETUP.sending = true;
  WHISPER.setup.prep = { running: true, step: "file", done: 0, total: 1 };
  voiceSetupPaint();
  const timer = setInterval(whisperStatus, 1000);
  try {
    for (const file of known) {
      const r = await fetch("/api/voice/file", { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-Focus": "1" }, body: file });
      const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
      if (!r.ok || j.error) throw new Error(j.error || `HTTP ${r.status}`);
    }
  } catch (e) { fail(tr(e.message)); }
  clearInterval(timer);
  VOICE_SETUP.sending = false;
  await whisperStatus();
  if (WHISPER.ready) toast(tr("高精度の音声入力が使えます（マイクを押して話し、もう一度押すと文字になります）"));
}

document.addEventListener("click", (e) => {
  const hit = (a) => e.target.closest?.(`[${a}]`);
  if (hit("data-voice-prepare")) whisperPrepare();
  else if (hit("data-voice-files")) document.querySelector("[data-voice-input]").click();
  else if (hit("data-voice-retry")) whisperStatus();
  else if (hit("data-voice-url")) copyText(hit("data-voice-url").dataset.voiceUrl, tr("コピーしました"));
});
document.addEventListener("change", (e) => { if (e.target.matches?.("[data-voice-input]")) voiceSetupSend([...e.target.files]); });
