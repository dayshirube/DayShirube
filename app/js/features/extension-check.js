/* After an app update: do the person's own customizations (extensions/) still fit, and did the update put back files edited
 * inside the app? The server compares names (tools/extension_check.py, tools/core_edits.py); here every screen an extension
 * adds is drawn once, off screen. Problems use the bar of core/extensions.js (extBarPaint). It comes back until it is answered. */
"use strict";

const EXT_CHECK = { from: null, to: "", edits: null };
const EXT_CHECK_EDITS = "core-edits";

async function extCheckAfterUpdate() {
  if (!SERVED || SAFE_MODE) return;
  let found;
  try { found = await api("/api/extensions/check"); } catch (ex) { console.warn("extension check failed", ex); return; }
  Object.assign(EXT_CHECK, { from: found.from, to: found.to, edits: found.core_edits });
  const active = EXT_LOADED.filter((x) => x.enabled);
  if (found.from) {
    for (const route of Object.keys(EXT_OWNER)) { try { VIEWS[route]?.(); } catch { /* recorded by registerView */ } }
    for (const { id, missing } of found.items) { const rec = active.find((x) => x.id === id); if (rec) rec.missing = missing; }
    await new Promise((done) => setTimeout(done, 1200));   // errors that come a moment after loading
  }
  if (active.some((x) => x.error || x.missing) || EXT_CHECK.edits) { extBarPaint(); return; }
  if (!found.from) return;
  if (active.length && releaseNewer(found.to, found.from)) toast(tr("{0} に更新しました。自分の改造 {count} 件に問題は見つかりませんでした", { 0: found.to, count: active.length }));
  extCheckSeen();
}

// The message of the bar: about this extension, or (when none is left) about files the update put back
function extCheckBar(rec) {
  const { from, to, edits } = EXT_CHECK;
  if (rec) return from ? tr("{0} への更新で「{1}」が合わなくなったかもしれません。", { 0: esc(to), 1: esc(rec.name || rec.id) }) : null;
  if (!edits || EXT_BAR.closed.has(EXT_CHECK_EDITS)) return null;
  return `${I.alert}<span>${tr("更新で、本体を直接直した {count} ファイルが元に戻りました。", { count: edits.files.length })}</span>
      <button type="button" class="btn sm" data-ext-edits>${I.spark}${tr("AI に作り直してもらう")}</button>
      <button type="button" class="icon-btn sm" data-ext-bar-close="${EXT_CHECK_EDITS}" aria-label="${tr("閉じる")}">${I.x}</button>`;
}

function extCheckDraft(rec) {
  const { from, to } = EXT_CHECK;
  if (!from) return "";
  const signs = [rec.error && tr("エラー: {0}", { 0: rec.error }), rec.missing && tr("本体から無くなった名前: {0}", { 0: rec.missing.join(", ") })].filter(Boolean);
  return tr("DayShirube を {0} から {1} に更新したら、自分の改造「{2}」（extensions/{3}）が合わなくなったようです。直してください。", { 0: from, 1: to, 2: rec.name || rec.id, 3: rec.id })
    + `\n${signs.join("\n")}\n`;
}

// Once every problem has been answered, the server remembers this version and does not ask again
async function extCheckSeen() {
  const left = EXT_LOADED.some((x) => x.enabled && (x.error || x.missing) && !EXT_BAR.closed.has(x.id));
  if ((!EXT_CHECK.from && !EXT_CHECK.edits) || left || (EXT_CHECK.edits && !EXT_BAR.closed.has(EXT_CHECK_EDITS))) return;
  try { await api("/api/extensions/check", { seen: true }); EXT_CHECK.edits = null; } catch (ex) { console.warn("extension check not saved", ex); }
}

document.addEventListener("click", (e) => {
  if (!(e.target instanceof Element && e.target.closest("[data-ext-edits]")) || !EXT_CHECK.edits) return;
  const { version, files, path } = EXT_CHECK.edits;
  EXT_BAR.closed.add(EXT_CHECK_EDITS); extBarPaint(); extCheckSeen();
  chatOpenDraft(tr("DayShirube の更新で、アプリ本体（{0}）を直接直していた変更が元に戻りました。控えを見て、更新しても消えない自分の改造（extensions/）として作り直してください。\n控え: {1}", { 0: version, 1: path })
    + `\n${files.slice(0, 20).map((f) => `- ${f}`).join("\n")}\n`);
});
