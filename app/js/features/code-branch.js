/* The whole branch in the code screen: everything a pull request from it would contain.
 * It is the second half of the "changes" tab (code-view.js). Server: /api/code?action=branch and branch-file (tools/pr_check.py).
 * Nothing is fetched here, so the screen says how old its picture of the base branch is. */
"use strict";

const codeSpanBar = () => segBar("data-code-span", [
  ["work", tr("最後のコミットから"), `title="${tr("まだコミットしていない変更")}"`],
  ["branch", tr("ブランチ全体"), `title="${tr("分かれてからコミットした変更の全部（PR に入る差分）")}"`]], CODEV.span);

async function codeBranch() {
  const body = drawer.querySelector(".code-body"), path = CODEV.path;
  const here = () => CODEV.path === path && CODEV.tab === "changes" && CODEV.span === "branch";
  const note = (icon, html) => { body.innerHTML = `<div class="readonly-note">${icon}<span>${html}</span></div>`; };
  body.innerHTML = loadingShape("lines");
  let j;
  try { [j] = await Promise.all([apiGet("/api/code?action=branch&path=" + encodeURIComponent(path)), loadMonaco()]); }
  catch (e) { if (here()) note(I.alert, esc(e.message)); return; }
  if (!here()) return;
  if (!j.repo) { note(I.note, tr("このフォルダは Git のリポジトリではないので、変更・履歴は出せません。")); return; }
  if (!j.base) { note(I.note, tr("比べる相手のブランチ（main など）が見つかりません。")); return; }
  const base = esc(j.base), clash = new Set(j.conflicts || []);
  const warn = [clash.size ? tr("{0} とぶつかるファイル {1}件", { 0: base, 1: clash.size }) : "",
    j.behind ? tr("{0} の新しいコミット {1}件が未取り込み", { 0: base, 1: j.behind }) : ""].filter(Boolean);
  const mine = j.files.find((f) => f.path === path) || j.files[0];
  const rows = j.files.map((f) => `<button class="code-file" data-code-bfile="${esc(f.rel)}" data-old-rel="${esc(f.old_rel || "")}" title="${esc(f.rel)}">${stBadge(f.st)}<span>${shortRel(f.rel)}</span>${clash.has(f.rel) ? `<small class="del">${tr("ぶつかる")}</small>` : ""}${f.add != null ? `<small class="add">+${f.add}</small><small class="del">−${f.del}</small>` : ""}</button>`).join("");
  body.innerHTML = `<div class="code-split"><aside class="code-side"><div class="code-side-h">${tr("{0} との差分 {1}件", { 0: base, 1: j.files.length })}<small>${esc(j.branch || j.to.slice(0, 7))}・${tr("コミット {0}件", { 0: j.ahead })}</small>${warn.map((w) => `<small class="code-warn">${w}</small>`).join("")}</div>${rows || `<div class="sub" style="padding:8px">${tr("変更はありません")}</div>`}${j.hidden ? `<div class="sub" style="padding:8px">${tr("ほか {0}件は、秘密の値が入りうるため出していません", { 0: j.hidden })}</div>` : ""}</aside>
    <div class="code-main"><div class="code-cap"><b class="code-bname"></b><span class="sub">${tr("左＝{0} から分かれた時点・右＝最後のコミット", { 0: base })}${j.fetched ? "・" + tr("{0} は {1} に取得", { 0: base, 1: esc(j.fetched) }) : ""}</span></div><div class="code-host diff"></div></div></div>`;
  CODEV.branch = { from: j.from, to: j.to };
  if (mine) codeBranchFile(mine.rel, mine.old_rel);
}

async function codeBranchFile(rel, oldRel) {
  const host = drawer.querySelector(".code-main .code-host"), path = CODEV.path, at = CODEV.branch;
  if (!host || !at) return;
  drawer.querySelectorAll("[data-code-bfile]").forEach((b) => b.classList.toggle("on", b.dataset.codeBfile === rel));
  drawer.querySelector(".code-bname").textContent = rel;
  const wanted = () => host.isConnected && drawer.querySelector("[data-code-bfile].on")?.dataset.codeBfile === rel;
  try {
    const q = new URLSearchParams({ action: "branch-file", path, from: at.from, to: at.to, rel, ...(oldRel ? { old_rel: oldRel } : {}) });
    const d = await apiGet("/api/code?" + q);
    if (wanted()) codeShowDiff(host, d.old, d.new, rel);
  } catch (e) { if (wanted()) host.innerHTML = `<div class="readonly-note">${I.alert}<span>${esc(e.message)}</span></div>`; }
}

document.addEventListener("click", (e) => {
  const el = e.target instanceof Element ? e.target : null;
  const span = el?.closest("[data-code-span]"), file = el?.closest("[data-code-bfile]");
  if (span) { e.preventDefault(); CODEV.span = span.dataset.codeSpan; codeTools(); codeChanges(); }
  if (file) { e.preventDefault(); codeBranchFile(file.dataset.codeBfile, file.dataset.oldRel || null); }
}, true);
