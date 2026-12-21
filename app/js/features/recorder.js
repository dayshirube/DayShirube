/* Bridge — 会議の録音・録画（メモ帳の「⏺ 録音」「⏺ 録画」）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。
 * 自分の声＝マイク（getUserMedia）、相手の声＝画面の共有の「システムの音声」（getDisplayMedia）。2つを混ぜて MediaRecorder で WebM にし、
 * 10秒ごとにサーバー（/api/recording/chunk）へ送る。ブラウザが落ちても、送った分は data/recordings/ に残る。
 * 録音中であることは Teams の相手には出ない。始める前に一言、同意をもらう（開始の画面で文面をコピーできる）。 */
"use strict";

const REC = { on: false, list: null, loading: false, open: true };
const REC_SAY = {
  ja: "メモ用に、この会議を録音させてもらってもいいですか？（自分の議事録を作るためだけに使います）",
  en: "Would you mind if I record this meeting? It's only for my own notes.",
};
const recFmt = (ms) => { const s = Math.max(0, Math.round((ms || 0) / 1000)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return `${h ? h + ":" : ""}${String(m).padStart(h ? 2 : 1, "0")}:${String(s % 60).padStart(2, "0")}`; };
const recSize = (b) => b >= 1e9 ? (b / 1e9).toFixed(1) + " GB" : b >= 1e6 ? Math.round(b / 1e6) + " MB" : Math.max(1, Math.round((b || 0) / 1e3)) + " KB";
const recKey = (c) => c ? `${c.date}|${c.time}|${c.title}` : "";
// 種類: mic＝自分の声だけ（すぐ始まる。画面の共有なし）／ meeting＝会議の録音（相手の声も。画面の共有を通す）／ video＝録画
const recLabel = (k, translate = tr) => translate(k === "video" ? "録画" : k === "meeting" ? "会議の録音" : "録音");

async function loadRecs(force = false) {
  if (!SERVED || REC.loading || (REC.list && !force)) return;
  REC.loading = true;
  try { REC.list = (await apiGet("/api/recordings")).recordings; } catch { REC.list = []; }
  REC.loading = false; if (route() === "memo") render(false);
}
// 開いているメモの録音: メモに結びついたもの ＋ 同じ時間帯（会議の枠）のもの
function recsForMemo(c) {
  if (!c || !REC.list) return [];
  const k = recKey(c.context);
  return REC.list.filter((r) => (c.id && r.memo === c.id) || (k && recKey(r.context) === k));
}

// Recordings no note in the list shows (stopped by a crash, or their note was deleted). The list offers to put them in a note.
function recOrphans() {
  if (!REC.list || !MEMO.list) return [];
  const notes = MEMO.list.filter((m) => !m.source);
  const ids = new Set(notes.map((m) => m.id)), slots = new Set(notes.map((m) => recKey(m.context)).filter(Boolean));
  const shown = new Set(recsForMemo(MEMO.cur).map((r) => r.id));
  return REC.list.filter((r) => r.status !== "recording" && !shown.has(r.id) && !ids.has(r.memo) && !slots.has(recKey(r.context)));
}
const recWhen = (r) => r.started.slice(5, 16).replace("-", "/").replace("T", " ");
const recTitle = (r, translate = tr) => `${recLabel(r.kind, translate)} ${recWhen(r)}`;
const recIcon = (r) => r.kind === "video" ? I.circle : I.mic;
// Put a recording in the note it was started from. A note that was never saved is saved here, even when it is blank.
async function recAttach(r, c) {
  if (c) {
    while (c.saving || (MEMO.busy && MEMO.cur === c)) await new Promise((res) => setTimeout(res, 50));   // never create the note twice
    if (!c.id && MEMO.cur !== c) c = null;   // the unsaved note was discarded: do not bring its text back
  }
  let id = c?.id;
  if (!id) {
    const text = c?.text || "", title = c?.title || (text.trim() ? "" : recTitle(r)), parent = c?.parent || "";
    if (c) c.saving = true;   // makes the automatic save wait
    try {
      const s = await api("/api/memo", { action: "save", title, text, parent, context: c ? c.context : r.context, quiet: true });
      id = s.memo.id; MEMO.list = s.memos;
      if (c) {
        if (!c.title) c.title = title;
        Object.assign(c, { id, meta: s.memo.meta, saved: text, savedTitle: title, savedParent: parent });
        if (s.memo.text != null && c.text === text) { c.text = c.saved = s.memo.text; MEMO.edText = null; loadSecrets(true); }
        c.dirty = memoDirty(c); if (MEMO.cur === c) memoDraftSave();
      }
    } finally { if (c) { c.saving = false; if (c.again || c.dirty) { c.again = false; memoAutoQueue(); } } }
  }
  await api("/api/recording", { action: "link", id: r.id, memo: id });
  return id;
}

// ---------- 開始の前（会議の録音だけ）: 画面の共有の選び方と、同意の一言 ----------
// ブラウザは、相手の声（PC から出ている音）を「画面の共有」を通してしか取れない。会議の録音でも画面は録らず、音だけを使う
function recHowto(kind) {
  return new Promise((resolve) => {
    const dlg = document.createElement("dialog"); dlg.className = "ask rec-ask";
    dlg.innerHTML = `<form method="dialog">
      <h3>${tr("{0} {1}を始める", { 0: kind === "video" ? I.circle : I.mic, 1: recLabel(kind) })}</h3>
      <ol class="rec-howto">
        <li>${tr("次に出る「共有する画面」で")}<b>${tr("画面全体")}</b>${tr("を選ぶ")}</li>
        <li><b>${tr("「システムの音声も共有する」をオン")}</b>${tr("にして「共有」")}</li>
      </ol>
      <div class="sub">${kind === "video" ? tr("画面と音声（自分＋相手）を録ります。") : tr("画面は録りません。相手の声（PC から出ている音）を取るために、ブラウザの決まりで画面の共有を通します。")}</div>
      <details class="rec-say"><summary>${tr("相手に一言（コピー）")}</summary>
        <div class="rec-say-row"><span>${esc(REC_SAY.ja)}</span><button type="button" class="btn sm" data-say="ja">${tr("{0}コピー", { 0: I.copy })}</button></div>
        <div class="rec-say-row"><span>${esc(REC_SAY.en)}</span><button type="button" class="btn sm" data-say="en">${I.copy}Copy</button></div>
      </details>
      ${askActions(tr("始める"), { cancel: tr("やめる"), value: "go", icon: I.circle })}
    </form>`;
    document.body.appendChild(dlg);
    dlg.querySelectorAll("[data-say]").forEach((b) => b.onclick = async () => { try { await navigator.clipboard.writeText(REC_SAY[b.dataset.say]); toast(tr("コピーしました")); } catch { toast(tr("コピーできませんでした"), "err"); } });
    dlg.addEventListener("close", () => { resolve(dlg.returnValue === "go"); dlg.remove(); });
    dlg.showModal(); dlg.querySelector("[value=go]").focus();
  });
}

// ---------- 録音・録画 ----------
async function recStart(kind) {
  if (!SERVED) { toast(tr("録音は serve 経由（http://localhost:8765）で使えます"), "err"); return; }
  if (REC.on) { toast(tr("{0}中です（右下の ■ で止める）", { 0: recLabel(REC.kind) }), "warn"); return; }
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { toast(tr("このブラウザでは録音できません（Chrome か Edge で開く）"), "err"); return; }
  if (kind === "meeting" && !(await recHowto(kind))) return;   // 録画は自分の作業を録る用。すぐ画面の選択へ
  const c = route() === "memo" ? MEMO.cur : null;
  const context = c ? c.context : memoNowCtx();
  const R = { kind, streams: [], seq: 0, queue: [], sending: false, failed: 0, t0: 0, id: null, context, memo: c?.id || null, memoObj: c };
  let display = null, mic;
  if (kind !== "mic") try {
    display = await navigator.mediaDevices.getDisplayMedia({
      video: kind === "video" ? { frameRate: { ideal: 15, max: 30 } } : { frameRate: { ideal: 1, max: 5 }, width: { max: 640 } },
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false },
      systemAudio: "include", selfBrowserSurface: "exclude", surfaceSwitching: kind === "video" ? "include" : "exclude", monitorTypeSurfaces: "include",
    });
  } catch (e) { if (e.name !== "NotAllowedError") toast(tr("画面の共有を始められませんでした: {0}", { 0: e.message }), "err"); return; }
  if (display) R.streams.push(display);
  try { mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); R.streams.push(mic); }
  catch { if (kind === "mic") { toast(tr("マイクが使えません（ブラウザのマイクの許可を見てください）"), "err"); return; } toast(tr("マイクが使えません。相手の声だけ録ります"), "warn"); }
  const sys = display?.getAudioTracks()[0], micTrack = mic?.getAudioTracks()[0];
  if (!sys && !micTrack) { recRelease(R); toast(tr("音が取れません（「システムの音声も共有する」をオンにして、もう一度）"), "err"); return; }
  if (!sys && kind === "meeting") toast(tr("相手の声（システムの音声）が入っていません。画面全体を選び「システムの音声も共有する」をオンにすると入ります"), "warn");
  // マイクとシステムの音声を1本に混ぜる
  const ac = new AudioContext(); R.ac = ac; await ac.resume().catch(() => {});
  const dest = ac.createMediaStreamDestination();
  R.inputs = { mic: recInput(ac, dest, micTrack), system: recInput(ac, dest, sys) };
  const tracks = [...dest.stream.getAudioTracks(), ...(kind === "video" ? display.getVideoTracks() : [])];
  const types = kind === "video" ? ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"] : ["audio/webm;codecs=opus", "audio/webm"];
  const mime = types.find((t) => MediaRecorder.isTypeSupported(t)) || "";
  let mr;
  try { mr = new MediaRecorder(new MediaStream(tracks), { mimeType: mime || undefined, audioBitsPerSecond: 64000, ...(kind === "video" ? { videoBitsPerSecond: 1_000_000 } : {}) }); }
  catch (e) { recRelease(R); toast(tr("録音を始められませんでした: {0}", { 0: e.message }), "err"); return; }
  try { R.id = (await api("/api/recording", { action: "start", kind: kind === "video" ? "video" : "audio", mime, context, memo: R.memo, sys_audio: !!sys, mic: !!micTrack })).id; }
  catch (e) { recRelease(R); toast(tr("サーバーに録音を作れませんでした: {0}", { 0: e.message }), "err"); return; }
  R.mr = mr; R.sys = !!sys;
  mr.ondataavailable = (e) => { if (e.data?.size) { R.queue.push({ seq: R.seq++, blob: e.data }); recPump(R); } };
  mr.onstop = () => recFinish(R);
  display?.getVideoTracks().forEach((t) => t.addEventListener("ended", () => recStop()));   // Chrome の「共有を停止」でも止める
  mr.start(10_000);
  R.t0 = Date.now();
  Object.assign(REC, { on: true, kind, cur: R });
  recBar();
  REC.tick = setInterval(recBar, 1000);
  R.levelTick = setInterval(() => recPaintLevels(R), 100);
  toast(tr("{0}を始めました{1}", { 0: recLabel(kind), 1: R.sys || kind === "mic" ? "" : tr("（自分の声だけ）") }));
  if (route() === "memo") render(false);
}
function recInput(ac, dest, track) {
  if (!track) return null;
  const analyser = ac.createAnalyser();
  analyser.fftSize = 2048;
  ac.createMediaStreamSource(new MediaStream([track])).connect(analyser).connect(dest);
  return { track, analyser, samples: new Float32Array(analyser.fftSize), level: 0 };
}
function recRelease(R) {
  clearInterval(R.levelTick);
  R.streams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
  R.ac?.close().catch(() => {});
}
// かけらを1つずつ順に送る。失敗したら少し待って送り直す（順番は崩さない）
async function recPump(R) {
  if (R.sending) return; R.sending = true;
  while (R.queue.length) {
    const x = R.queue[0];
    try {
      const r = await fetch(`/api/recording/chunk?id=${encodeURIComponent(R.id)}&seq=${x.seq}`, { method: "POST", headers: { "X-Focus": "1", "Content-Type": "application/octet-stream" }, body: x.blob });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { const nx = +((j.error || "").match(/次は (\d+)/) || [])[1]; if (nx > x.seq) { R.queue.shift(); continue; } throw new Error(j.error || "HTTP " + r.status); }   // 届いていたのに返事が失われた分は飛ばす
      R.queue.shift(); R.failed = 0; R.size = j.size;
    } catch (e) {
      R.failed++; recBar();
      if (R.failed === 3) toast(tr("録音をサーバーに送れていません（ブラウザの中にためて、送り直します）: {0}", { 0: e.message }), "err");
      await new Promise((res) => setTimeout(res, Math.min(30_000, 2000 * R.failed)));
    }
  }
  R.sending = false;
  if (R.stopped && !R.queue.length) recDone(R);
}
function recStop() {
  const R = REC.cur; if (!R || R.stopping) return;
  R.stopping = true; R.dur = Date.now() - R.t0;
  try { if (R.mr.state !== "inactive") R.mr.stop(); else recFinish(R); } catch { recFinish(R); }
  recBar();
}
function recFinish(R) {   // MediaRecorder が最後のかけらを出し終えた
  if (R.stopped) return; R.stopped = true;
  recRelease(R);
  if (!R.stopping) recBar();
  if (!R.sending && !R.queue.length) recDone(R); else recPump(R);
}
async function recDone(R) {
  if (R.done) return; R.done = true;
  clearInterval(REC.tick);
  try {
    const m = await api("/api/recording", { action: "stop", id: R.id, duration_ms: R.dur || Date.now() - R.t0 });
    const memo = R.memo || await recAttach(m, R.memoObj);
    REC.open = true;
    const here = route() === "memo" && MEMO.cur?.id === memo;
    toast(tr("{0}を保存しました（{1}・{2}）", { 0: recLabel(R.kind), 1: recFmt(m.duration_ms), 2: recSize(m.size) }), "ok",
      here ? null : { lead: "", label: tr("メモを開く"), run: () => { location.hash = "#/memo"; memoOpen(memo); } });
  } catch (e) { toast(tr("止める処理に失敗しました（録音のファイルは残っています）: {0}", { 0: e.message }), "err"); }
  Object.assign(REC, { on: false, cur: null });
  recBar(); loadRecs(true);
}

// ---------- どの画面でも出る、右下の録音中の印 ----------
function recPaintLevels(R) {
  if (R.stopping || R.stopped) return;
  for (const meter of document.querySelectorAll("#recBar meter[data-rec-level]")) {
    const input = R.inputs[meter.dataset.recLevel];
    const { track, analyser, samples } = input;
    let level = 0;
    if (track.readyState === "live" && track.enabled && !track.muted) {
      analyser.getFloatTimeDomainData(samples);
      let squares = 0;
      for (const sample of samples) squares += sample * sample;
      const dbfs = 10 * Math.log10(squares / samples.length);
      level = Math.max(0, Math.min(100, (dbfs + 60) * 100 / 54));
    }
    input.level = Math.max(level, input.level * 0.65);
    meter.value = Math.round(input.level);
  }
}
function recLevelsHtml(R) {
  if (R.stopping || R.stopped) return "";
  const labels = [["mic", "マイク", "利用不可"], ["system", "PCの音", "未共有"]];
  if (R.kind === "mic") labels.pop();
  return `<span class="rec-levels">${labels.map(([key, label, missing]) => {
    const input = R.inputs[key], name = esc(tr(label));
    const level = input?.track.readyState === "live"
      ? `<meter min="0" max="100" value="${Math.round(input.level)}" data-rec-level="${key}" aria-label="${name}"></meter>`
      : `<span class="rec-level-off">${tr(missing)}</span>`;
    return `<span class="rec-level"><span>${name}</span>${level}</span>`;
  }).join("")}</span>`;
}
function recBar() {
  let el = $("#recBar");
  const R = REC.cur;
  if (!REC.on || !R) { el?.remove(); return; }
  if (!el) { el = document.createElement("div"); el.id = "recBar"; el.className = "rec-bar"; document.body.appendChild(el); }
  const pend = R.queue.length;
  el.innerHTML = `<span class="rec-dot"></span><b>${tr("{0}中", { 0: recLabel(R.kind) })}</b><span class="rec-time">${recFmt(R.stopping ? R.dur : Date.now() - R.t0)}</span>
    ${recLevelsHtml(R)}
    ${pend > 1 || R.failed ? `<span class="rec-warn" title="${tr("サーバーに送れていない分")}">${tr("未送信 {0}", { 0: pend })}</span>` : ""}
    ${R.context ? `<span class="rec-ctx">${esc(ctxLabel(R.context))}</span>` : ""}
    <button class="btn sm" data-rec-stop ${R.stopping ? "disabled" : ""}>${R.stopping ? tr("保存中…") : tr("■ 止める")}</button>`;
}
window.addEventListener("beforeunload", (e) => { if (REC.on) { e.preventDefault(); e.returnValue = ""; } });

// ---------- メモ帳: ボタンと、このメモの録音の一覧 ----------
function recBarHtml(c) {
  if (!SERVED) return "";
  loadRecs();
  const mine = recsForMemo(c);
  const btns = REC.on ? `<button class="btn sm rec-on" data-rec-stop title="${tr("{0}を止めて保存", { 0: recLabel(REC.kind) })}">${tr("{0}{1}中 ■", { 0: I.circle, 1: recLabel(REC.kind) })}</button>`
    : `<button class="btn sm" data-rec-start="mic" title="${tr("マイクで録音（自分の声・対面の会話）。すぐ始まる")}">${tr("{0}録音", { 0: I.mic })}</button>
       <button class="btn sm" data-rec-start="video" title="${tr("自分の作業を録画（選んだ画面・ウィンドウ・タブ＋マイクの声）。渡せる動画ファイルにする")}">${tr("{0}録画", { 0: I.circle })}</button>`;
  const list = mine.length ? `<button class="badge ${REC.open ? "on" : ""}" data-rec-toggle aria-expanded="${REC.open}" title="${tr("このメモ（会議の枠）の録音・録画")}">${tr("{0}録音・録画 {1}", { 0: I.play, 1: mine.length })}</button>` : "";
  return btns + list;
}
// In the list of notes: a mark on notes that have recordings
function recMark(m) {
  const mine = recsForMemo(m); if (!mine.length) return "";
  const label = tr("録音・録画 {0}件", { 0: mine.length });
  return `<span class="rec-mark" role="img" title="${label}" aria-label="${label}">${recIcon(mine[0])}</span>`;
}
// Above the list of notes: recordings that are in no note
function recOrphanHtml() {
  const list = recOrphans(); if (!list.length) return "";
  return `<div class="rec-orphans"><div class="memo-day">${tr("メモに入っていない録音・録画")}</div>${list.map((r) => `<div class="rec-orphan">
      <span class="rec-orphan-t" title="${esc(recTitle(r))}"><b>${recIcon(r)}${esc(recWhen(r))}</b><small>${r.duration_ms ? recFmt(r.duration_ms) + " · " : ""}${recSize(r.size)}</small></span>
      <button type="button" class="btn sm" data-rec-note="${esc(r.id)}">${tr("メモにする")}</button>
      <button type="button" class="icon-btn sm" data-rec-del="${esc(r.id)}" title="${tr("削除")}" aria-label="${tr("削除")}">${I.trash}</button></div>`).join("")}</div>`;
}
function recListHtml(c) {
  if (!REC.open) return "";
  const mine = recsForMemo(c); if (!mine.length) return "";
  const st = { recording: tr("録音中"), interrupted: tr("中断（途中まで）"), done: "" };
  return `<div class="rec-list">${mine.map((r) => `<div class="rec-item" data-rec-item="${esc(r.id)}">
      <div class="rec-item-h"><b>${r.kind === "video" ? "🎬" : "🎙"} ${esc(r.started.slice(5, 16).replace("T", " "))}</b>
        <span class="sub">${r.duration_ms ? recFmt(r.duration_ms) + " · " : ""}${recSize(r.size)}${r.sys_audio ? "" : tr(" · 自分の声だけ")}</span>
        ${st[r.status] ? `<span class="badge st-waiting">${st[r.status]}</span>` : ""}
        <span class="memo-spacer"></span>
        ${rectBtnHtml(r)}
        <a class="btn sm" href="/rec-file/${encodeURIComponent(r.id)}?dl=1" download>${tr("保存")}</a>
        <button class="icon-btn sm" data-rec-del="${esc(r.id)}" title="${tr("削除")}" aria-label="${tr("削除")}" ${r.status === "recording" && REC.cur?.id === r.id ? "disabled" : ""}>${I.trash}</button></div>
      ${r.status === "recording" && REC.cur?.id === r.id ? "" : r.kind === "video" ? `<video controls preload="metadata" src="/rec-file/${encodeURIComponent(r.id)}"></video>` : `<audio controls preload="metadata" src="/rec-file/${encodeURIComponent(r.id)}"></audio>`}
    </div>`).join("")}<div class="sub rec-note">${REC_KEEP_NOTE()}</div></div>`;
}
const REC_KEEP_NOTE = () => { const d = P?.preferences?.recordings_keep_days ?? 0; return +d > 0 ? tr("{0}日で自動で消えます", { 0: d }) : tr("自動では消しません"); };

document.addEventListener("click", async (e) => {
  if (!(e.target instanceof Element)) return;
  const s = e.target.closest("[data-rec-start]"); if (s) { recStart(s.dataset.recStart); return; }
  if (e.target.closest("[data-rec-stop]")) { recStop(); return; }
  if (e.target.closest("[data-rec-toggle]")) { REC.open = !REC.open; render(false); return; }
  const n = e.target.closest("[data-rec-note]");
  if (n) {
    const r = REC.list?.find((x) => x.id === n.dataset.recNote); if (!r || n.disabled) return;
    n.disabled = true;
    try { const memo = await recAttach(r, null); REC.open = true; await loadRecs(true); await memoOpen(memo); }
    catch (err) { n.disabled = false; toast(tr("メモにできませんでした: {0}", { 0: err.message }), "err"); }
    return;
  }
  const d = e.target.closest("[data-rec-del]");
  if (d) {
    if (!await askOk(tr("この録音を削除しますか？（元に戻せません）"))) return;
    try { await api("/api/recording", { action: "delete", id: d.dataset.recDel }); toast(tr("削除しました")); loadRecs(true); }
    catch (err) { toast(tr("削除できませんでした: {error}", { error: err.message }), "err"); }
  }
});
