/* DayShirube スマホ — 見た目（着せ替え・差し色・文字の大きさ）を PC と同じ設定で当てる
 * data/ui.yaml の skin（着せ替えのパックの id）・accent（差し色）・text_size（文字の大きさ。look.css の --fs）。明るさ（theme）はスマホでは OS に合わせる。選ぶのは PC の設定の「見た目」。色の定義は ../look.css、着せ替えは skin/<id>.css。
 * m.html からの相対で読む（外からの入口は /<接続口>/m.html の下にある）。ちらつかないよう、この端末のブラウザにも写しを置き、m.html の頭で先に当てる。 */
"use strict";

function mLookApply() {
  const ui = D?.ui || {}, root = document.documentElement;
  const skin = (D?.packs || []).some((p) => p.enabled && p.kind === "skin" && (p.official || p.theme) && !p.error && p.id === ui.skin) ? ui.skin : "";
  root.toggleAttribute("data-aurora", ["skin-aurora", "skin-fuji", "skin-grove", "skin-amber"].includes(skin));
  const accent = /^[a-z]{1,20}$/.test(ui.accent || "") ? ui.accent : "";
  root.toggleAttribute("data-tint", !!accent && ui.accent_scope === "screen");
  if (accent) root.dataset.accent = accent; else root.removeAttribute("data-accent");
  const link = document.getElementById("skinCss"), href = skin ? `skin/${skin}.css` : "";
  if (link && (link.getAttribute("href") || "") !== href) { if (href) link.setAttribute("href", href); else link.removeAttribute("href"); }
  const text = ["small", "large", "xlarge"].includes(ui.text_size) ? ui.text_size : "";
  if (D?.ui) { if (text) root.dataset.text = text; else root.removeAttribute("data-text"); }
  try { localStorage.setItem("bridge.skin", skin); localStorage.setItem("bridge.accent", accent); localStorage.setItem("bridge.tint", ui.accent_scope || ""); if (D?.ui) localStorage.setItem("bridge.text", text); } catch (_) { /* 覚えられなくても動く */ }
}
