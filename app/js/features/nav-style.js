/* Bridge — サイドバーの表示（ラベル付き・アイコンのみ）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// ================= data/ui.yaml の nav_style（labels・icons）。見た目は nav-icons.css。ちらつかないよう、この PC のブラウザにも写しを置く =================
const NAV_STYLE_KEY = "bridge.navStyle";

function navStyleApply() {
  const icons = D.ui?.nav_style === "icons", root = document.documentElement;
  if (icons) root.dataset.nav = "icons"; else root.removeAttribute("data-nav");
  try { localStorage.setItem(NAV_STYLE_KEY, icons ? "icons" : "labels"); } catch (_) { /* 覚えられなくても動く */ }
  // アイコンのみのときは、マウスを乗せると名前と開くキーが出るように（data-tip は tooltip.js）
  $$("#nav a[data-route], .brand").forEach((a) => {
    const name = a.querySelector(":scope > span:not(.nav-run):not(.brand-mark)")?.textContent.trim();
    const key = a.querySelector(".nav-key")?.textContent.trim();
    if (icons && name) a.dataset.tip = key ? `${name}|${tr("キー {0}", { 0: key })}` : name; else a.removeAttribute("data-tip");
  });
  // 下の欄のボタンも、ブラウザの小さな吹き出しではなく同じ吹き出しに
  $$(".sidebar-foot .foot-btn").forEach((b) => {
    if (icons) { if (b.title) { b.dataset.navTitle = b.title; b.removeAttribute("title"); } b.dataset.tip = b.dataset.navTitle || b.getAttribute("aria-label") || ""; }
    else if (b.dataset.navTitle) { b.title = b.dataset.navTitle; b.removeAttribute("data-nav-title"); b.removeAttribute("data-tip"); }
  });
  if (typeof moveIndicator === "function") requestAnimationFrame(moveIndicator);
}

async function navStyleSet(style) {
  const prev = D.ui?.nav_style || "labels";
  D.ui = { ...(D.ui || {}), nav_style: style }; navStyleApply();
  if (!SERVED) { toast(tr("この設定は serve 経由（http://localhost:8765）で保存できます"), "warn"); return; }
  try { const ui = await api("/api/ui", { nav_style: style }); D.ui = { ...D.ui, nav_style: ui.nav_style }; navStyleApply(); }
  catch (ex) { D.ui = { ...(D.ui || {}), nav_style: prev }; navStyleApply(); toast(tr("保存できませんでした: {error}", { error: ex.message }), "err"); }
}

// 「サイドバーを整える」の上に出す切り替え
function navStyleSeg(withLabel = true) {
  const cur = D.ui?.nav_style === "icons" ? "icons" : "labels";
  const b = (v, label) => `<button type="button" data-nav-style="${v}" class="${cur === v ? "on" : ""}" aria-pressed="${cur === v}">${tr(label)}</button>`;
  return `<div class="ne-style">${withLabel ? `<span>${tr("表示")}</span>` : ""}<div class="seg" role="group" aria-label="${tr("サイドバーの表示")}">${b("labels", "ラベル付き")}${b("icons", "アイコンのみ")}</div></div>`;
}

document.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-nav-style]"); if (!btn) return;
  const seg = btn.parentElement;
  await navStyleSet(btn.dataset.navStyle);
  const cur = D.ui?.nav_style === "icons" ? "icons" : "labels";
  seg.querySelectorAll("[data-nav-style]").forEach((x) => { const on = x.dataset.navStyle === cur; x.classList.toggle("on", on); x.setAttribute("aria-pressed", String(on)); });
});

navStyleApply();
