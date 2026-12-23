/* Bridge — 見た目（設定の「見た目」の欄・明るさ・文字の大きさ・差し色・着せ替えの切り替え）
 * data/ui.yaml の skin（着せ替えのパックの id。標準は空）・accent（差し色。着せ替えの色は空）・theme（明るさ。light・dark、空は OS に合わせる）
 * ・text_size（文字の大きさ。look.css の --fs）・nav_style（nav-style.js）。
 * 着せ替えは kind: skin の標準パックで、選んだものだけ /skin/<id>.css を読む（tools/packs.py の skin_css）。見た目は look.css。
 * ちらつかないよう、この PC のブラウザにも写しを置き、index.html の頭で先に当てる。
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

const LOOK_ACCENTS = [["blue", "青", "#2a78d6"], ["indigo", "藍", "#4f5bd5"], ["violet", "紫", "#7a4fd0"], ["pink", "桃", "#d1457c"],
  ["red", "赤", "#c93a32"], ["orange", "橙", "#c9631a"], ["green", "緑", "#2b8a4b"], ["teal", "青緑", "#13827a"], ["graphite", "墨", "#4a4a47"]];
const LOOK_STD_SWATCH = ["#f4f4f1", "#0b0b0b", "#2a78d6"];
const LOOK_THEMES = [["", "自動"], ["light", "明るい"], ["dark", "暗い"]];
const LOOK_TEXT_SIZES = [["small", "小さめ"], ["standard", "標準"], ["large", "大きめ"], ["xlarge", "特大"]];
const LOOK_SCOPES = [["", "差し色だけ"], ["screen", "背景とカードにも"]];
const LOOK_KEYS = ["skin", "accent", "accent_scope", "theme", "text_size"];

// 入っている着せ替え（kind: skin。ほかの人のパックは theme.yaml のものだけ）
const lookSkins = () => (D.packs || []).filter((p) => p.enabled && p.kind === "skin" && (p.official || p.theme) && !p.error);
// まだ入れていない公式の着せ替え。「見た目」にも並べ、押すと入れて選ぶ
const lookSkinsToAdd = () => (D.packs || []).filter((p) => !p.enabled && p.official && p.kind === "skin" && !p.error && (p.swatch || []).length === 3);

// 画面で選んだ直後は、その値を優先する（選ぶ前に作られた画面のデータが後から届いて、元に戻るのを防ぐ）
let LOOK_LOCAL = null;   // { skin, accent, theme, text_size, at }
let LOOK_REV = "";       // 着せ替えを直して保存したとき、CSS を読み直させる印（?r=）
const lookPick = (ui) => Object.fromEntries(LOOK_KEYS.map((k) => [k, ui?.[k] || ""]));

function lookApply() {
  if (LOOK_LOCAL && Date.now() - LOOK_LOCAL.at < 8000 && LOOK_KEYS.some((k) => (D.ui?.[k] || "") !== LOOK_LOCAL[k]))
    D.ui = { ...(D.ui || {}), ...lookPick(LOOK_LOCAL) };
  const root = document.documentElement, ui = D.ui || {};
  const skin = lookSkins().some((p) => p.id === ui.skin) ? ui.skin : "";
  root.toggleAttribute("data-aurora", ["skin-aurora", "skin-fuji", "skin-grove", "skin-amber"].includes(skin));
  const accent = LOOK_ACCENTS.some(([k]) => k === ui.accent) ? ui.accent : "";
  const editing = typeof LOOK_ED !== "undefined" && LOOK_ED;   // 作っている間（look-editor.js）は着せ替えの差し色・直している側の明暗で見る
  root.toggleAttribute("data-tint", !!accent && !editing && ui.accent_scope === "screen");
  if (accent && !editing) root.dataset.accent = accent; else root.removeAttribute("data-accent");
  if (D.ui) {   // 画面のデータが無いうちは、頭で当てた写しのまま
    const theme = ["light", "dark"].includes(ui.theme) ? ui.theme : "";
    if (!editing) { if (theme) root.dataset.theme = theme; else root.removeAttribute("data-theme"); }
    const text = LOOK_TEXT_SIZES.some(([k]) => k === ui.text_size) ? ui.text_size : "standard";
    if (text !== "standard") root.dataset.text = text; else root.removeAttribute("data-text");
    // Update the existing controls with the applied values, including on save rollback.
    for (const [kind, value] of [["theme", theme], ["text", text], ["accent", accent], ["skin", skin]]) {
      const attr = "data-look-" + kind;
      for (const button of document.querySelectorAll(`[data-start-look] [${attr}]`)) {
        const selected = button.getAttribute(attr) === value;
        button.classList.toggle("on", selected);
        button.setAttribute("aria-pressed", String(selected));
      }
    }
    try {
      if (!editing && (localStorage.getItem("focus-theme") || "") !== theme) { if (theme) localStorage.setItem("focus-theme", theme); else localStorage.removeItem("focus-theme"); }
      localStorage.setItem("bridge.text", text === "standard" ? "" : text);
    } catch (_) { /* 覚えられなくても動く */ }
  }
  const link = $("#skinCss");
  if (link && SERVED) {
    const href = skin ? `/skin/${skin}.css` + (LOOK_REV ? `?r=${LOOK_REV}` : "") : "";
    if ((link.getAttribute("href") || "") !== href) { if (href) link.setAttribute("href", href); else link.removeAttribute("href"); }
  }
  try { localStorage.setItem("bridge.skin", skin); localStorage.setItem("bridge.accent", accent); localStorage.setItem("bridge.tint", ui.accent_scope || ""); } catch (_) { /* 覚えられなくても動く */ }
  if (typeof packFramePushStyle === "function") packFramePushStyle();   // 開いているパックの枠へも（core/pack-frame.js）
}
$("#skinCss")?.addEventListener("load", () => { if (typeof packFramePushStyle === "function") packFramePushStyle(); });   // 着せ替えの CSS が届いてから送り直す

function lookToggleTheme() {
  const current = document.documentElement.dataset.theme ||
    (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  lookSetTheme(current === "dark" ? "light" : "dark");
}

// Animate appearance changes from Settings and the command palette.
function lookSetTheme(theme) {
  const go = () => { lookSave({ theme }); };   // 保存の返事は待たない（待つと、その間の画面が固まる）
  const motion = document.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (motion && route() === "start" && typeof startThemeReveal === "function") startThemeReveal(go);   // start.js
  else if (motion && route() !== "start") document.startViewTransition(go);
  else go();
}

let LOOK_SEQ = 0;   // 続けて選んだとき、前の保存の返事で後の選択を戻さない
async function lookSave(patch) {
  const prev = { ...(D.ui || {}) }, seq = ++LOOK_SEQ;
  D.ui = { ...prev, ...patch }; LOOK_LOCAL = { ...lookPick(D.ui), at: Date.now() };
  lookApply(); if (route() === "settings") render(false);
  if (!SERVED) { toast(tr("この設定は serve 経由（http://localhost:8765）で保存できます"), "warn"); return; }
  try {
    const ui = await api("/api/ui", patch);
    if (seq !== LOOK_SEQ) return;
    D.ui = { ...D.ui, ...lookPick(ui) }; LOOK_LOCAL = { ...lookPick(ui), at: Date.now() }; lookApply();
  } catch (ex) {
    if (seq !== LOOK_SEQ) return;
    D.ui = prev; LOOK_LOCAL = null; lookApply(); toast(tr("保存できませんでした: {error}", { error: ex.message }), "err");
  }
  if (route() === "settings") render(false);
}

function lookPreview([bg, ink, ac]) {
  return `<span class="look-prev" style="--p-bg:${esc(bg)};--p-ink:${esc(ink)};--p-ac:${esc(ac)}" aria-hidden="true"></span>`;
}

// 設定の「見た目」の欄（settings.js の look）
// 選んでいる着せ替えから派生を作る。手元の着せ替えには「直す」も出す（look-editor.js）
function lookMakeButtons(cur) {
  const own = cur && !cur.official && !cur.source_catalog && cur.theme;
  return (own ? `<button type="button" class="btn sm" data-look-ed-open="${esc(cur.id)}">${I.edit || ""}${tr("直す")}</button>` : "")
    + (cur?.theme ? `<button type="button" class="btn sm" data-look-fork="${esc(cur.id)}">${I.plus || ""}${tr("これをもとに作る")}</button>` : "")
    + `<button type="button" class="btn sm" data-look-ed-open="">${I.plus || ""}${tr(cur?.theme ? "新しく作る" : "自分で作る")}</button>`
    + `<button type="button" class="btn sm" data-look-ai>${I.spark || ""}${tr("AI に頼む")}</button>`;
}

function settingsLook() {
  if (typeof LOOK_ED !== "undefined" && LOOK_ED)   // 作っている間は、作る欄だけ（look-editor.js）
    return `<section class="panel reveal" style="--i:0"><div class="panel-head"><h2>${I.image || ""}${tr("着せ替えを作る")}</h2></div>${lookEdHtml()}</section>`;
  const ui = D.ui || {}, skins = lookSkins();
  const curSkin = skins.some((p) => p.id === ui.skin) ? ui.skin : "";
  const skinName = packDisplayName;
  const card = (id, name, sw, based) => `<button type="button" class="look-skin${curSkin === id ? " on" : ""}" data-look-skin="${esc(id)}" aria-pressed="${curSkin === id}"${based ? ` data-tip="${esc(tr("「{0}」をもとに", { 0: based.name }))}"` : ""}>
    ${lookPreview(sw.length === 3 ? sw : LOOK_STD_SWATCH)}<b>${esc(name)}</b></button>`;
  const curAc = ui.accent || "";
  const ac = LOOK_ACCENTS.map(([k, label, c]) => `<button type="button" class="look-ac${curAc === k ? " on" : ""}" style="--c:${c}" data-look-accent="${k}" data-tip="${esc(tr(label))}" aria-label="${esc(tr(label))}" aria-pressed="${curAc === k}">${I.check || ""}</button>`).join("");
  const seg = (attr, items, cur) => segBar(attr, items.map(([v, label]) => [v, esc(tr(label))]), cur);
  const theme = ["light", "dark"].includes(ui.theme) ? ui.theme : "";
  const text = LOOK_TEXT_SIZES.some(([k]) => k === ui.text_size) ? ui.text_size : "standard";
  return `<section class="panel reveal" style="--i:0"><div class="panel-head"><h2>${I.image || ""}${tr("見た目")}</h2></div>
    <div class="set-block"><div class="set-agent"><div><b>${tr("明るさ")}</b></div><span class="memo-spacer"></span>${seg("data-look-theme", LOOK_THEMES, theme)}</div>
      <div class="set-agent"><div><b>${tr("文字の大きさ")}</b></div><span class="memo-spacer"></span>${seg("data-look-text", LOOK_TEXT_SIZES, text)}</div></div>
    <div class="set-block"><h3>${tr("着せ替え")}</h3>
      <div class="look-skins">${card("", tr("標準"), LOOK_STD_SWATCH)}${skins.map((p) => card(p.id, skinName(p), p.swatch || [], p.based_on)).join("")}${lookSkinsToAdd().map((p) =>
        `<button type="button" class="look-skin add" data-look-add="${esc(p.id)}" data-tip="${esc(tr("入れて使う") + "|" + (packDisplayDescription(p) || ""))}">${lookPreview(p.swatch)}<b>${esc(skinName(p))}</b><i>${I.plus || ""}${tr("入れる")}</i></button>`).join("")}</div>
      <div class="look-make">${lookMakeButtons(skins.find((p) => p.id === curSkin))}</div>
      <div class="look-more">${tr("ほかの人が作った着せ替えは「パック」で探して入れると、ここに並びます。")} <a href="#/packs">${tr("パックを見る")}</a></div></div>
    <div class="set-block"><h3>${tr("差し色")}</h3>
      <div class="look-accents"><button type="button" class="look-ac auto${curAc ? "" : " on"}" data-look-accent="" aria-pressed="${!curAc}">${tr("着せ替えの色")}</button>${ac}</div>
      ${curAc ? `<div class="set-agent"><b>${tr("色を使う場所")}</b><span class="memo-spacer"></span>${seg("data-look-scope", LOOK_SCOPES, ui.accent_scope || "")}</div>` : ""}</div>
    <div class="set-block"><div class="set-agent"><div><b>${tr("サイドバー")}</b></div><span class="memo-spacer"></span>${typeof navStyleSeg === "function" ? navStyleSeg(false) : ""}</div></div>
  </section>`;
}

// Install an official skin and select it from either setup or Settings.
async function lookAddSkin(btn, id = btn.dataset.lookAdd) {
  if (!SERVED) { toast(tr("この設定は serve 経由（http://localhost:8765）で保存できます"), "warn"); return; }
  btn.disabled = true;
  try {
    const res = await api("/api/packs", { id, enabled: true, confirm: false });
    D.packs = res.packs;
    await lookSave({ skin: id });
  } catch (ex) { toast(tr("入れられませんでした: {error}", { error: ex.message }), "err"); }
  finally { btn.disabled = false; }
}

// 「AI に頼む」: 雰囲気を言葉で伝えて着せ替えを作ってもらう（スキル make-pack）。下書きの最後に雰囲気を書いて送る
function lookAiDraft() {
  const cur = lookSkins().find((p) => p.id === D.ui?.skin);
  return [tr("着せ替え（見た目）を作りたい。/make-pack で、明るい・暗いの両方を作って入れてください。"),
    cur ? tr("今は「{0}」を使っています。", { 0: cur.name }) : "", tr("雰囲気: ")].filter(Boolean).join("\n");
}

document.addEventListener("click", (e) => {
  if (e.target.closest?.("[data-look-ai]")) { chatOpenDraft(lookAiDraft()); return; }
  const add = e.target.closest?.("[data-look-add]"); if (add) { lookAddSkin(add); return; }
  const s = e.target.closest?.("[data-look-skin]");
  if (s) {
    const skin = s.dataset.lookSkin;
    if (skin && lookSkinsToAdd().some((p) => p.id === skin)) lookAddSkin(s, skin);
    else if (skin !== (D.ui?.skin || "")) lookSave({ skin });
    return;
  }
  const scope = e.target.closest?.("[data-look-scope]");
  if (scope) { lookSave({ accent_scope: scope.dataset.lookScope }); return; }
  const a = e.target.closest?.("[data-look-accent]"); if (a) { if (a.dataset.lookAccent !== (D.ui?.accent || "")) lookSave({ accent: a.dataset.lookAccent }); return; }
  const t = e.target.closest?.("[data-look-theme]"); if (t) { if (t.dataset.lookTheme !== (D.ui?.theme || "")) lookSetTheme(t.dataset.lookTheme); return; }
  const z = e.target.closest?.("[data-look-text]"); if (z && z.dataset.lookText !== (D.ui?.text_size || "standard")) lookSave({ text_size: z.dataset.lookText });
});

lookApply();
