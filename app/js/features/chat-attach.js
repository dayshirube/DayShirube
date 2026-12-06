/* Bridge — チャット・AI bot へのファイルの添付（Word・PDF・Excel など）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。
 * 選んだファイルはすぐサーバー（/api/chat-file。tools/chat_files.py）に送って data/chat_logs/files/ に置き、
 * 送るときに、その場所を発言の最後に「［添付ファイル］」として書き足す（AI が自分で読む）。画像はこれまでどおり画像として送る。 */
"use strict";

const ATTACH_MARK = "［添付ファイル］";
const ATTACH_HINT = "（次のファイルを読んでから答えてください。Word・Excel・PowerPoint は、文字だけ取り出したものも横に置いてあります）";
const attachIsImage = (f) => /^image\/(png|jpeg|gif|webp)$/.test(f.type);
const attachExt = (name) => ((String(name).match(/\.([^.]+)$/) || [])[1] || "file").slice(0, 4).toUpperCase();

async function attachUpload(file) {
  const r = await fetch("/api/chat-file?name=" + encodeURIComponent(file.name || "file"), { method: "POST", headers: { "X-Focus": "1", "Content-Type": "application/octet-stream" }, body: file });
  const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok || j.error) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}
// 選んだファイルを、画像（onImage）とそれ以外（送って list に足す）に分ける。終わったら paint
async function attachAdd(files, list, onImage, paint) {
  const up = [];
  for (const f of files) {
    if (attachIsImage(f) && onImage) { await onImage(f); continue; }
    const tmp = { name: f.name || "file", uploading: true }; list.push(tmp); up.push([f, tmp]);
  }
  paint();
  await Promise.all(up.map(async ([f, tmp]) => {
    try { Object.assign(tmp, await attachUpload(f), { uploading: false }); }
    catch (err) { list.splice(list.indexOf(tmp), 1); toast(err.message, "err"); }
    paint();
  }));
}
// 送る発言に書き足す文（送り終わっていないファイルは外す）
function attachNote(list) {
  const xs = (list || []).filter((x) => x.path);
  if (!xs.length) return "";
  return `\n\n${ATTACH_MARK}${ATTACH_HINT}\n` + xs.map((x) => `- ${x.path}${x.text ? `\n  （文字だけ取り出したもの: ${x.text}）` : ""}`).join("\n");
}
const attachBusy = (list) => (list || []).some((x) => x.uploading);
// 発言の本文と、書き足した添付に分ける（吹き出しで添付をカードにして出すため）
function attachSplit(text) {
  const s = String(text || ""), i = s.indexOf(ATTACH_MARK);
  if (i < 0) return { body: s, files: [] };
  const files = s.slice(i).split("\n").filter((l) => l.startsWith("- /") || /^- [A-Za-z]:\\/.test(l)).map((l) => l.slice(2).trim());
  return { body: s.slice(0, i).trimEnd(), files };
}
// 入力欄の上に出す、添付したファイルの札（× で外す）
const attachChipsHtml = (list, delAttr) => (list || []).map((x, k) => `<span class="chat-attach${x.uploading ? " up" : ""}" title="${esc(x.path || x.name)}"><span class="chat-attach-ic">${esc(attachExt(x.name))}</span><span class="chat-attach-t">${esc(x.name)}${x.uploading ? `<small>${tr("送っています…")}</small>` : ""}</span><button type="button" class="icon-btn sm" ${delAttr}="${k}" title="${tr("外す")}">${I.x}</button></span>`).join("");
// 吹き出しの中の添付（押すと資料のビューアで開く。開けない形式はパスをコピー）
function attachBubbleHtml(paths) {
  if (!paths.length) return "";
  return `<div class="chat-battach">${paths.map((p) => {
    const name = p.split(/[\\/]/).pop(), open = typeof CHAT_DOC_RE !== "undefined" && CHAT_DOC_RE.test(name);
    return `<button type="button" class="chat-attach" ${open ? `data-doc="${esc(p)}"` : `data-copy="${esc(p)}" data-copy-msg="${esc(tr("パスをコピーしました"))}"`} title="${esc(p)}"><span class="chat-attach-ic">${esc(attachExt(name))}</span><span class="chat-attach-t">${esc(name)}</span></button>`;
  }).join("")}</div>`;
}
// 本人の発言の本文を、添付のカードつきで（改行は <br>）
function attachUserHtml(text) {
  const { body, files } = attachSplit(text);
  return attachBubbleHtml(files) + esc(body).replace(/\n/g, "<br>");
}
// ファイルを選ぶ（何でも。画像は画像として扱う）
function attachPick(onFiles) {
  const inp = document.createElement("input"); inp.type = "file"; inp.multiple = true;
  inp.onchange = () => onFiles([...inp.files]); inp.click();
}
