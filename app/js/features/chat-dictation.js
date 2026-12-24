/* In-chat display and proofreading for local dictation. */
"use strict";

let dictationReveal = null;
const DICTATION_LEVELS = 32;

function dictationMeterState(P) {
  if (WHISPER.p !== P) return "";
  if (WHISPER.on) return "recording";
  return WHISPER.busy ? "processing" : "";
}

function dictationMeterLabel(state) {
  if (state === "recording") return tr("録音中");
  return state === "processing" ? tr("文字にしています…") : "";
}

function dictationElapsed() {
  const seconds = Math.floor((Date.now() - WHISPER.t0) / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function dictationWave(levels) {
  return levels.map((level, i) => {
    const half = 1 + Math.round(9 * Math.min(1, Math.max(0, level - 0.008) * 7));
    return `M${i * 4 + 2} ${12 - half}v${2 * half}`;
  }).join("");
}

function dictationMeterHtml(P) {
  const state = dictationMeterState(P), recording = state === "recording";
  return `<div class="chat-dictation-meter" data-dictation-meter="${state}" ${state ? "" : "hidden"}>
    <span class="chat-dictation-label" role="status">${esc(dictationMeterLabel(state))}</span>
    <svg viewBox="0 0 128 24" aria-hidden="true"><path d="${recording ? dictationWave(WHISPER.levels) : ""}"/></svg>
    <span class="chat-dictation-preview" aria-hidden="true">${esc(state && WHISPER.preview?.text || "")}</span>
    <span class="chat-dictation-clock" aria-hidden="true">${recording ? dictationElapsed() : ""}</span>
  </div>`;
}

function dictationMeter(P) {
  return chatTa(CH.panes.indexOf(P))?.closest(".chat-box")?.querySelector("[data-dictation-meter]");
}

function dictationMeterClock(P) {
  const clock = dictationMeter(P)?.querySelector(".chat-dictation-clock");
  if (!clock) return;
  const elapsed = dictationElapsed();
  if (clock.textContent !== elapsed) clock.textContent = elapsed;
}

function dictationMeterPush(P, rms) {
  if (dictationMeterState(P) !== "recording") return;
  const levels = WHISPER.levels;
  levels.shift();
  levels.push(rms);
  dictationMeter(P)?.querySelector("path").setAttribute("d", dictationWave(levels));
}

function dictationSetInput(input, text) {
  input.value = text;
  chatGrow(input);
  input.scrollTop = input.scrollHeight;
}

function dictationFinish() {
  const reveal = dictationReveal;
  if (!reveal) return;
  dictationReveal = null;
  cancelAnimationFrame(reveal.frame);
  if (reveal.input.isConnected && reveal.input.value === reveal.shown) {
    dictationSetInput(reveal.input, reveal.text);
  }
}

function dictationShow(P, prefix, text) {
  dictationFinish();
  const input = chatTa(CH.panes.indexOf(P));
  if (!input) return;
  const chars = Array.from(text);
  if (!chatTypeOn() || chars.length <= 4 || input.value !== prefix || chatDraftComposition.has(input)
      || input.selectionStart !== input.selectionEnd) {
    dictationSetInput(input, P.draft);
    return;
  }
  // Keep the entire draft available from the first frame. User interaction completes the reveal.
  const started = performance.now(), duration = Math.min(220, chars.length * 12);
  const reveal = dictationReveal = { input, text: P.draft, shown: prefix, frame: 0 };
  const show = (now) => {
    if (!input.isConnected || input.value !== reveal.shown || P.draft !== reveal.text) {
      dictationReveal = null;
      return;
    }
    const count = Math.max(1, Math.ceil((now - started) * chars.length / duration));
    reveal.shown = prefix + chars.slice(0, count).join("");
    dictationSetInput(input, reveal.shown);
    if (count < chars.length) reveal.frame = requestAnimationFrame(show);
    else dictationReveal = null;
  };
  show(started);
}

for (const event of ["pointerdown", "keydown", "beforeinput", "compositionstart"]) {
  document.addEventListener(event, dictationFinish, true);
}

function dictationCanEdit(P) {
  return SERVED && !!P.draft?.trim() && P.dictationKey === whisperKey(P) && !whisperOn(P);
}

function dictationButton(P) {
  const label = esc(tr("文章を整える"));
  return `<button type="button" class="btn chat-action-icon chat-dictation-edit" data-dictation-edit aria-label="${label}" data-tip="${label}|${esc(tr("音声入力した下書きを見直す"))}" aria-haspopup="dialog" ${dictationCanEdit(P) ? "" : "hidden"}>${I.spark}</button>`;
}

function dictationPaint(P) {
  const index = CH.panes.indexOf(P);
  const button = $(`.chat-main[data-pane="${index}"] [data-dictation-edit]`);
  if (button) button.hidden = !dictationCanEdit(P);
  const meter = dictationMeter(P), state = dictationMeterState(P);
  if (!meter || meter.dataset.dictationMeter === state) return;
  meter.hidden = !state;
  meter.dataset.dictationMeter = state;
  meter.querySelector("[role=status]").textContent = dictationMeterLabel(state);
  if (state === "recording") {
    meter.querySelector("path").setAttribute("d", dictationWave(WHISPER.levels));
    dictationMeterClock(P);
  }
}

function dictationReview(P, button) {
  if (!dictationCanEdit(P)) return;
  const original = P.draft, key = whisperKey(P);
  const agent = withPane(CH.panes.indexOf(P), chatAgentId);
  const dialog = document.createElement("dialog");
  dialog.className = "chat-markdown-preview chat-dictation-review";
  dialog.setAttribute("aria-labelledby", "chat-dictation-title");
  dialog.innerHTML = `<form method="dialog"><h2 id="chat-dictation-title">${esc(tr("文章を整える"))}</h2>${DSUI.closeButton({ submit: true, attrs: "autofocus" })}</form>
    <div class="chat-dictation-body">
      <div class="chat-dictation-texts">
        <label>${esc(tr("書き起こしの原文"))}<textarea readonly data-dictation-original rows="5"></textarea></label>
        <label hidden data-dictation-result>${esc(tr("修正案"))}<textarea data-dictation-revised rows="5"></textarea></label>
      </div>
      <p role="status">${esc(tr("修正案を作ると、入力欄の原文を接続済みの AI に送ります。"))}</p>
      <div class="chat-dictation-actions">
        <button type="button" class="btn primary" data-dictation-request>${esc(tr("AI で修正案を作る"))}</button>
        <button type="button" class="btn primary chat-dictation-edit" data-dictation-apply hidden>${esc(tr("修正案を入力欄に入れる"))}</button>
      </div>
    </div>`;
  const get = (selector) => dialog.querySelector(selector);
  const request = get("[data-dictation-request]"), apply = get("[data-dictation-apply]");
  const revised = get("[data-dictation-revised]"), status = get("[role=status]");
  get("[data-dictation-original]").value = original;
  request.addEventListener("click", async () => {
    if (original.length > 12000) {
      status.textContent = tr("文章が長すぎます。短く分けてから整えてください。");
      return;
    }
    request.disabled = true;
    status.textContent = tr("文章を整えています…");
    try {
      const result = await api("/api/chat", { action: "edit-dictation", text: original, agent });
      if (!dialog.open) return;
      if (!result.text?.trim()) throw new Error();
      revised.value = result.text;
      get("[data-dictation-result]").hidden = false;
      apply.hidden = false;
      request.hidden = true;
      status.textContent = "";
      revised.focus();
    } catch {
      if (!dialog.open) return;
      status.textContent = tr("修正案を作れませんでした。AI の接続を確認してください。");
      request.disabled = false;
    }
  });
  let focusInput = false;
  apply.addEventListener("click", () => {
    const input = chatTa(CH.panes.indexOf(P));
    if (!input || whisperKey(P) !== key || P.draft !== original || input.value !== original || whisperOn(P)) {
      status.textContent = tr("入力欄が変わりました。修正案はここからコピーできます。");
      return;
    }
    if (!revised.value.trim()) return;
    P.draft = revised.value;
    dictationSetInput(input, P.draft);
    focusInput = true;
    dialog.close();
  });
  dialog.addEventListener("keydown", (event) => event.stopPropagation());
  dialog.addEventListener("close", () => {
    dialog.remove();
    if (focusInput) chatTa(CH.panes.indexOf(P))?.focus();
    else button.focus();
  }, { once: true });
  document.body.append(dialog);
  showDismissibleDialog(dialog);
}

document.addEventListener("click", (event) => {
  const button = event.target.closest?.("[data-dictation-edit]");
  if (!button) return;
  const P = CH.panes[+button.closest(".chat-main").dataset.pane];
  if (P) dictationReview(P, button);
});
