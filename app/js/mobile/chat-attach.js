/* Bridge — スマホの画面のチャットへのファイルの添付（m.html。chat.js の後、mobile.js の前に読み込む）
 * PC の画面の features/chat-attach.js の小さい版。画像は画像として送り（chat.js の addImages）、それ以外（PDF・Word・Excel など）は
 * 選んだらすぐ /api/chat-file（tools/chat_files.py）に送って data/chat_logs/files/ に置き、送るときに発言の最後に「［添付ファイル］」として場所を書き足す。
 * 吹き出し・送信待ちでは、書き足した部分を出さずにファイルの札にする。 */
"use strict";

const MATT_MARK = "［添付ファイル］";
const MATT_HINT = "（次のファイルを読んでから答えてください。Word・Excel・PowerPoint は、文字だけ取り出したものも横に置いてあります）";
const MATT_IMG = /^image\/(png|jpeg|gif|webp|heic|heif)$/;
const mattExt = (name) => ((String(name).match(/\.([^.]+)$/) || [])[1] || "FILE").slice(0, 4).toUpperCase();
async function mattUpload(file) {
  const r = await fetch("api/chat-file?name=" + encodeURIComponent(file.name || "file"), { method: "POST", credentials: "same-origin", headers: { "X-Focus": "1", "Content-Type": "application/octet-stream" }, body: file });
  const j = await r.json().catch(() => ({ error: r.status === 413 ? tr("大きすぎます") : `HTTP ${r.status}` }));
  if (!r.ok || j.error) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}
// 選んだファイルを、画像（AI が画像を読めるとき）とそれ以外に分ける
async function addFiles(files) {
  const imgs = curAgent()?.images ? files.filter((f) => MATT_IMG.test(f.type)) : [];
  const rest = files.filter((f) => !imgs.includes(f));
  if (imgs.length) await addImages(imgs);
  const up = rest.map((f) => { const x = { name: f.name || "file", uploading: true }; M.files.push(x); return [f, x]; });
  if (!up.length) return;
  const end = nearEnd(); paintBar(); if (end) scrollEnd();
  await Promise.all(up.map(async ([f, x]) => {
    try { Object.assign(x, await mattUpload(f), { uploading: false }); }
    catch (e) { M.files.splice(M.files.indexOf(x), 1); toast(`${x.name}: ${e.message}`, { err: true }); }
    paintBar();
  }));
}
const filesBusy = () => M.files.some((x) => x.uploading);
// 送る発言に書き足す文（送り終わったものだけ）
function attachNote(list) {
  const xs = (list || []).filter((x) => x.path);
  if (!xs.length) return "";
  return `\n\n${MATT_MARK}${MATT_HINT}\n` + xs.map((x) => `- ${x.path}${x.text ? `\n  （文字だけ取り出したもの: ${x.text}）` : ""}`).join("\n");
}
// 発言の本文と、書き足した添付のパスに分ける
function attachSplit(text) {
  const s = String(text || ""), i = s.indexOf(MATT_MARK);
  if (i < 0) return { body: s, files: [] };
  const files = s.slice(i).split("\n").filter((l) => /^- (\/|[A-Za-z]:\\)/.test(l)).map((l) => l.slice(2).trim());
  return { body: s.slice(0, i).trimEnd(), files };
}
// 入力欄の上の札（× で外す）
const filesHtml = () => M.files.map((x, k) => `<span class="m-att${x.uploading ? " up" : ""}"><span class="m-file-ic">${esc(mattExt(x.name))}</span><span class="m-att-t">${esc(x.name)}${x.uploading ? `<small>${tr("送っています…")}</small>` : ""}</span><button data-file-del="${k}" aria-label="${tr("{0} を外す", { 0: x.name })}">${IC.x}</button></span>`).join("");
// 吹き出しの中の札（開ける形式は押すと資料のシートで開く）
const attachBubbleHtml = (paths) => paths.length ? `<div class="m-msg-atts">${paths.map((p) => { const name = p.split(/[\\/]/).pop(), inner = `<span class="m-file-ic">${esc(mattExt(name))}</span><span class="m-att-t">${esc(name)}</span>`;
  return MDOC_RE.test(name) ? `<button type="button" class="m-att" data-mdoc="${esc(p)}">${inner}</button>` : `<span class="m-att">${inner}</span>`; }).join("")}</div>` : "";

document.addEventListener("click", (e) => {
  if (e.target.closest?.("[data-file-add]")) { $("#m-file-in")?.click(); return; }
  const del = e.target.closest?.("[data-file-del]"); if (del) { M.files.splice(+del.dataset.fileDel, 1); paintBar(); }
});
document.addEventListener("change", (e) => {
  if (e.target.id === "m-file-in") { addFiles([...e.target.files]); e.target.value = ""; }
});
