/* Turn a recording into text inside its note (button in the recording list of recorder.js).
 * The server cuts out the sound five minutes at a time (tools/recording_audio.py), this file splits it at pauses,
 * and the local Whisper (tools/voice.py) reads each piece. The sound never leaves the computer. */
"use strict";

const RECT = { id: null, pct: 0, stop: false };
const RECT_RATE = 16000, RECT_FRAME = 480;              // 30 ms
const RECT_MAX = 28, RECT_CUT = 12, RECT_PAUSE = 1.2;   // seconds: Whisper reads 30 at a time

// Split 16 kHz samples where nobody speaks. Returns the pieces and where the unfinished rest starts.
function rectSplit(pcm, final) {
  const n = Math.floor(pcm.length / RECT_FRAME), level = new Float32Array(n), sec = RECT_RATE / RECT_FRAME;
  for (let i = 0; i < n; i++) { let s = 0; for (let j = i * RECT_FRAME; j < (i + 1) * RECT_FRAME; j++) s += pcm[j] * pcm[j]; level[i] = Math.sqrt(s / RECT_FRAME); }
  const floor = n ? Float32Array.from(level).sort()[Math.floor(n * 0.1)] : 0;
  const limit = Math.min(0.02, Math.max(0.003, floor * 2.5)), max = RECT_MAX * sec, pause = RECT_PAUSE * sec, out = [];
  let i = 0;
  for (;;) {
    while (i < n && level[i] < limit) i++;
    if (i >= n) { i = n; break; }
    let end = i, quiet = 0, done = false;
    while (end < n && end - i < max) { quiet = level[end] < limit ? quiet + 1 : 0; end++; if (quiet >= pause) { done = true; break; } }
    if (!done && end - i >= max) {   // a long talk: cut at the quietest moment
      let best = Infinity; const from = i + RECT_CUT * sec | 0, width = 8;
      for (let k = from, cut = end; k + width < cut; k++) { let s = 0; for (let j = k; j < k + width; j++) s += level[j]; if (s < best) { best = s; end = k + width / 2; } }
      quiet = 0; done = true;
    }
    if (!done && !final) break;
    let voiced = 0; for (let k = i; k < end; k++) if (level[k] >= limit) voiced++;
    if (voiced / sec >= 0.25) out.push({ from: Math.max(0, i - 6) * RECT_FRAME, to: Math.min(n, end - Math.max(0, quiet - 8)) * RECT_FRAME });
    i = end;
  }
  return { pieces: out, rest: final ? pcm.length : Math.max(0, i - 6) * RECT_FRAME };
}
async function rectPart(id, part) {
  const r = await fetch(`/rec-file/${encodeURIComponent(id)}?audio=${part}`);
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
  const last = r.headers.get("X-Rec-Last") === "1", raw = await r.arrayBuffer();
  if (!raw.byteLength) return { pcm: new Float32Array(0), last };
  const b = await new OfflineAudioContext(1, 1, RECT_RATE).decodeAudioData(raw);
  const pcm = b.getChannelData(0).slice();
  for (let c = 1; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = 0; i < pcm.length; i++) pcm[i] += d[i]; }
  if (b.numberOfChannels > 1) for (let i = 0; i < pcm.length; i++) pcm[i] /= b.numberOfChannels;
  return { pcm, last };
}
async function rectHear(pcm, prev, project) {
  const q = new URLSearchParams({ lang: uiLocale().slice(0, 2), prev: prev.slice(-120) }); if (project) q.set("project", project);
  const r = await fetch(`/api/voice/transcribe?${q}`, { method: "POST", headers: { "Content-Type": "audio/wav", "X-Focus": "1" }, body: whisperWav([pcm], RECT_RATE).blob });
  const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok || j.error) throw new Error(j.error || `HTTP ${r.status}`);
  return (j.text || "").trim();
}
// All the lines of a recording, or null when stopped
async function rectRead(r, project, turns = null) {
  const lines = []; let who = 0, rest = new Float32Array(0), at = 0, prev = "";
  for (let part = 0, last = false; !last; part++) {
    const p = await rectPart(r.id, part); last = p.last;
    const pcm = new Float32Array(rest.length + p.pcm.length); pcm.set(rest); pcm.set(p.pcm, rest.length);
    const cut = rectSplit(pcm, last);
    for (const x of spkPieces(cut.pieces, turns, at)) {
      if (RECT.stop) return null;
      const text = await rectHear(pcm.subarray(x.from, x.to), prev, project);
      if (text) {
        const seconds = Math.round(at + x.from / RECT_RATE);
        lines.push(`[${recFmt(seconds * 1000)}](#recording:${r.id}:${seconds}) ${spkName(x.who, who)}${text}`);
        who = x.who || who;
        prev = text;
      }
      rectPaint(r, at + x.to / RECT_RATE);
    }
    rest = pcm.slice(cut.rest); at += cut.rest / RECT_RATE;
    if (RECT.stop) return null;
  }
  return lines;
}
const rectHead = (r) => `## ${tr("文字起こし")} ${recTitle(r)}`;

// Older transcripts have bold timestamps under a localized heading, with no recording ID.
const rectTranslations = (key) => [key, UI_MESSAGES_EN[key], ...(UI_TRANSLATIONS[key] || [])];
function rectLegacyHeading(text) {
  return / \d{2}\/\d{2} \d{2}:\d{2}$/.test(text)
    && rectTranslations("文字起こし").some(label => label && text.startsWith(label + " ")) ? text : "";
}
function rectLegacyHref(heading, time) {
  if (!heading || !/^\d+:[0-5]\d(?::[0-5]\d)?$/.test(time)) return "";
  const seconds = time.split(":").reduce((total, digit) => total * 60 + Number(digit), 0);
  return `#recording-heading:${encodeURIComponent(heading)}:${seconds}`;
}
function rectPreview(root) {
  if (!root) return;
  let heading = "";
  for (const block of root.children) {
    if (block.matches("h1,h2")) heading = rectLegacyHeading(block.textContent);
    const stamp = block.matches("p") && block.firstChild;
    if (stamp?.nodeName !== "STRONG" || stamp.childElementCount) continue;
    const href = rectLegacyHref(heading, stamp.textContent);
    if (!href) continue;
    const a = document.createElement("a");
    a.href = href;
    a.textContent = stamp.textContent;
    stamp.replaceWith(a);
  }
}
function rectEditorPlugin({ pmState: { Plugin }, pmView: { Decoration, DecorationSet } }) {
  const plugin = new Plugin({ props: {
    decorations(state) {
      const links = [];
      let heading = "";
      state.doc.forEach((block, pos) => {
        if (block.type.name === "heading" && block.attrs.level <= 2) heading = rectLegacyHeading(block.textContent);
        const stamp = block.type.name === "paragraph" && block.firstChild;
        if (!stamp?.isText || stamp.marks.length !== 1 || stamp.marks[0].type.name !== "strong") return;
        const href = rectLegacyHref(heading, stamp.text);
        if (href) links.push(Decoration.inline(pos + 1, pos + 1 + stamp.nodeSize, { nodeName: "a", href, tabindex: "0" }));
      });
      return DecorationSet.create(state.doc, links);
    },
  } });
  return { wysiwygPlugins: [() => plugin] };
}
function rectFindRecording(target, legacy) {
  const recordings = recsForMemo(MEMO.cur).filter(r => r.status !== "recording");
  if (!legacy) return recordings.find(r => r.id === target);
  const matches = recordings.filter(r => rectTranslations("文字起こし").some((label, i) => {
    const title = recTitle(r, key => rectTranslations(key)[i] || key);
    return label && encodeURIComponent(`${label} ${title}`) === target;
  }));
  return matches.length === 1 ? matches[0] : null;
}
async function rectPlay(a) {
  const link = a.getAttribute("href").match(/^#recording(-heading)?:([^:]+):(\d+)$/);
  if (!link) return;
  const seconds = Number(link[3]);
  const recording = rectFindRecording(link[2], link[1]);
  if (!recording || !Number.isSafeInteger(seconds)) {
    toast(tr("対応する録音・録画を特定できません"), "warn");
    return;
  }
  if (!REC.open) { REC.open = true; render(false); }
  const player = $(`[data-rec-item="${CSS.escape(recording.id)}"] :is(audio, video)`);
  if (!player) return;
  for (const other of document.querySelectorAll(".rec-item audio, .rec-item video")) {
    if (other !== player) other.pause();
  }
  player.currentTime = Number.isFinite(player.duration) ? Math.min(seconds, Math.max(0, player.duration - 0.01)) : seconds;
  if (player.matches("video")) player.scrollIntoView({ block: "nearest" });
  try { await player.play(); }
  catch (err) {
    if (player.isConnected && err.name !== "AbortError") toast(tr("録音・録画を再生できませんでした"), "err");
  }
}
function rectActivate(e) {
  const link = e.target.closest?.('.memo-body a:is([href^="#recording:"], [href^="#recording-heading:"])');
  if (!link || route() !== "memo") return;
  e.preventDefault();
  e.stopPropagation();
  rectPlay(link);
}
document.addEventListener("click", rectActivate, true);
document.addEventListener("keydown", (e) => { if (e.key === "Enter") rectActivate(e); }, true);

async function rectPut(r, memo, lines) {
  const add = (t) => `${t.trimEnd()}${t.trim() ? "\n\n" : ""}${rectHead(r)}\n\n${lines.join("\n\n")}\n`;
  const c = MEMO.cur;
  if (c?.id === memo) {   // open now: keep what is being typed
    c.text = add(c.text); c.dirty = memoDirty(c); MEMO.edText = null; memoDraftSave();
    if (route() === "memo") render(false);
    await memoAutoSave(c); return;
  }
  const m = await apiGet("/api/memo?id=" + encodeURIComponent(memo));
  MEMO.list = (await api("/api/memo", { action: "save", id: memo, text: add(m.text), quiet: true })).memos; memoListRefresh();
}
const rectLabel = () => RECT.note || tr("文字にしています… {0}%", { 0: RECT.pct });
function rectPaint(r, sec) {
  if (r.duration_ms) RECT.pct = Math.min(99, Math.round(sec * 1e5 / r.duration_ms));
  const b = $("[data-rec-text-stop]"); if (b) b.firstElementChild.textContent = rectLabel();
}
function rectBtnHtml(r) {
  if (r.status === "recording") return "";
  if (RECT.id === r.id) return `<button type="button" class="btn sm" data-rec-text-stop title="${tr("文字起こしをやめる")}"><span>${rectLabel()}</span> ■</button>`;
  return `<button type="button" class="btn sm" data-rec-text="${esc(r.id)}" ${RECT.id ? "disabled" : ""} title="${tr("話した内容を文字にして、このメモに入れる（音声は PC の外に出ません）")}">${tr("文字にする")}</button>`;
}
async function rectStart(id) {
  const r = REC.list?.find((x) => x.id === id), c = MEMO.cur; if (!r || !c || RECT.id) return;
  Object.assign(RECT, { id, pct: 0, stop: false, note: "" });
  const end = () => { RECT.id = null; if (route() === "memo") render(false); };
  try {
    await whisperStatus();
    if (!WHISPER.ready) {
      if (WHISPER.prep?.running) toast(tr("文字起こしの準備中です。終わったらもう一度押してください"), "warn");
      else if (WHISPER.can) toast(tr("文字起こしには準備が要ります（初回だけ約570MB を取り寄せ）"), "warn", { lead: "", label: tr("準備する"), run: whisperPrepare });
      else toast(tr("この PC では文字起こしを使えません"), "err");
      return end();
    }
    if (c.text.includes(rectHead(r)) && !await askOk(tr("この文字起こしはもうメモにあります。もう一度入れますか？"))) return end();
    RECT.speakers = await spkReady();
    const memo = (MEMO.list || []).some((m) => m.id === r.memo) ? r.memo : await recAttach(r, c);
    r.memo = memo;
    if (route() === "memo") render(false);
    const turns = RECT.speakers ? await spkTurns(r) : null;
    const lines = RECT.stop ? null : await rectRead(r, BY_ID[r.context?.task]?.project, turns);
    if (lines?.length) {
      await rectPut(r, memo, lines);
      toast(tr("文字起こしをメモに入れました"), "ok", route() === "memo" && MEMO.cur?.id === memo ? null : { lead: "", label: tr("メモを開く"), run: () => { location.hash = "#/memo"; memoOpen(memo); } });
    } else toast(lines ? tr("話している声が見つかりませんでした") : tr("文字起こしをやめました"), "warn");
  } catch (e) { toast(tr("文字にできませんでした: {error}", { error: e.message }), "err"); }
  end();
}
document.addEventListener("click", (e) => {
  if (!(e.target instanceof Element)) return;
  const b = e.target.closest("[data-rec-text]"); if (b) { rectStart(b.dataset.recText); return; }
  if (e.target.closest("[data-rec-text-stop]")) { RECT.stop = true; e.target.closest("button").disabled = true; }
});
window.addEventListener("beforeunload", (e) => { if (RECT.id) { e.preventDefault(); e.returnValue = ""; } });
