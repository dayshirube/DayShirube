/* Bridge — チャットの会話一覧の、まとまり（フォルダ）の並び替え
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// 見出しをドラッグして、まとまりの順を自由に変える。並べたものが上、まだ並べていないものはその下に新しい順。ブラウザに覚える
const CHORD = { keys: (() => { try { return JSON.parse(localStorage.getItem("focus-chat-grp-order") || "[]"); } catch { return []; } })(), drag: null };
function chatGrpSort(groups) {
  const at = new Map(CHORD.keys.map((k, i) => [k, i]));
  return groups.map((g, i) => ({ g, i })).sort((a, b) => (at.get(a.g.key) ?? 1e6 + a.i) - (at.get(b.g.key) ?? 1e6 + b.i)).map((x) => x.g);
}
function chatGrpMove(from, to, after) {
  const shown = [...document.querySelectorAll(".chat-side-list .chat-grp[data-grp]")].map((el) => el.dataset.grp).filter((k) => k !== from);
  let i = shown.indexOf(to); if (i < 0) return; if (after) i++;
  shown.splice(i, 0, from);
  CHORD.keys = [...shown, ...CHORD.keys.filter((k) => !shown.includes(k))];   // 絞り込みで見えていないものの順も残す
  try { localStorage.setItem("focus-chat-grp-order", JSON.stringify(CHORD.keys)); } catch {}
  render(false);
}
const chatGrpMark = (el, pos) => { document.querySelectorAll(".chat-grp.drop-before, .chat-grp.drop-after").forEach((x) => x !== el && x.classList.remove("drop-before", "drop-after")); if (el) { el.classList.toggle("drop-before", pos === "before"); el.classList.toggle("drop-after", pos === "after"); } };
document.addEventListener("dragstart", (e) => {
  const h = e.target instanceof Element && e.target.closest(".chat-grp-h[data-chat-fold]"); if (!h) return;
  CHORD.drag = h.dataset.chatFold; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", CHORD.drag);
  h.closest(".chat-grp")?.classList.add("dragging");
});
document.addEventListener("dragover", (e) => {
  if (!CHORD.drag) return; const g = e.target instanceof Element && e.target.closest(".chat-side-list .chat-grp[data-grp]");
  if (!g || g.dataset.grp === CHORD.drag) { chatGrpMark(null); return; }
  e.preventDefault(); e.dataTransfer.dropEffect = "move";
  const r = g.getBoundingClientRect(); chatGrpMark(g, e.clientY < r.top + Math.min(r.height, 40) / 2 ? "before" : "after");
});
document.addEventListener("drop", (e) => {
  if (!CHORD.drag) return; const g = document.querySelector(".chat-grp.drop-before, .chat-grp.drop-after"); if (!g) return;
  e.preventDefault(); const after = g.classList.contains("drop-after"); chatGrpMark(null); chatGrpMove(CHORD.drag, g.dataset.grp, after);
});
document.addEventListener("dragend", () => { if (!CHORD.drag) return; CHORD.drag = null; chatGrpMark(null); document.querySelectorAll(".chat-grp.dragging").forEach((x) => x.classList.remove("dragging")); });
