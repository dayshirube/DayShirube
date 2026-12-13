/* Bridge — 着せ替えを作る（設定の「見た目」→「自分で作る」「直す」）
 * 色と決まった言葉だけを選び、試し見の CSS も点検もサーバー（/api/theme → tools/theme_editor.py・theme.py）で作る。
 * 保存するとワークスペースの packs/<id>/theme.yaml になり、入れて選んだ状態になる。作っている間は画面全体で試し見する。
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

// 標準の見た目と同じ値（tasks.py pack new --skin の雛形と同じ）
const LOOK_ED_STD = { version: 1,
  light: { page: "#f4f4f1", surface: "#fcfcfb", ink: "#0b0b0b", accent: "#2a78d6" },
  dark: { page: "#0d0d0d", surface: "#1a1a19", ink: "#f0efec", accent: "#3987e5" },
  shape: { radius: "standard", shadow: "standard" }, texture: "none", font: "standard", glass: true };
const LOOK_ED_COLORS = [["page", "背景"], ["surface", "カード"], ["ink", "文字"], ["accent", "差し色"]];
const LOOK_ED_CHOICES = [
  ["radius", "角の丸み", [["small", "控えめ"], ["standard", "標準"], ["large", "大きめ"]]],
  ["shadow", "影", [["none", "なし"], ["soft", "やわらか"], ["standard", "標準"]]],
  ["texture", "模様", [["none", "なし"], ["paper", "和紙"], ["dots", "点"], ["grain", "ざらつき"], ["aurora", "オーロラ"]]],
  ["font", "書体", [["standard", "標準"], ["rounded", "丸ゴシック"], ["serif", "明朝"]]],
  ["glass", "サイドバー", [["true", "半透明"], ["false", "不透明"]]]];
let LOOK_ED = null;
let lookEdTimer = 0;
let lookEdRequest = 0;

const lookEdGet = (key) => key === "radius" || key === "shadow" ? LOOK_ED.theme.shape?.[key] || "standard"
  : key === "glass" ? String(LOOK_ED.theme.glass !== false) : LOOK_ED.theme[key] || (key === "font" ? "standard" : "none");

async function lookEdOpen(fromId, fork = false) {
  const request = ++lookEdRequest;
  const routeAtOpen = location.hash;
  let id = "", name = tr("わたしの着せ替え"), t = structuredClone(LOOK_ED_STD), base = "", baseName = "";
  if (fromId) {
    try {
      const r = await api("/api/theme", { action: "load", id: fromId });
      if (request !== lookEdRequest || location.hash !== routeAtOpen) return;
      const edit = r.editable && !fork;
      const sourceName = r.official ? tr(r.name) : r.name;
      t = r.theme; id = edit ? r.id : ""; name = edit ? r.name : tr("{0}をもとに", { 0: sourceName });
      base = edit ? "" : r.id;
      baseName = edit ? lookEdParentName(r.based_on) : sourceName;
    } catch (ex) { toast(tr("読み込めませんでした: {error}", { error: ex.message }), "err"); return; }
  }
  const root = document.documentElement;
  LOOK_ED = { id, name, base, baseName, theme: t, original: base || baseName ? structuredClone(t) : null,
    mode: root.dataset.theme === "dark" || (!root.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches) ? "dark" : "light",
    errors: [], warnings: [], saving: false, prevTheme: root.dataset.theme || "" };
  root.removeAttribute("data-accent");   // 作っている間は、着せ替えの差し色で見る
  render(false); lookEdPreview(true);
}

function lookEdParentName(parent) {
  return parent ? (parent.source === "official" ? tr(parent.name) : parent.name) : "";
}

function lookEdClose() {
  if (!LOOK_ED) return;
  const prev = LOOK_ED.prevTheme; LOOK_ED = null;
  $("#themePreview")?.remove();
  if (prev) document.documentElement.dataset.theme = prev; else document.documentElement.removeAttribute("data-theme");
  lookApply(); render(false);
}

// 試し見: サーバーで CSS と点検の結果を作り、画面全体に当てる
function lookEdPreview(now) {
  clearTimeout(lookEdTimer);
  const ed = LOOK_ED, request = ++lookEdRequest;
  lookEdTimer = setTimeout(async () => {
    if (!ed || ed !== LOOK_ED || request !== lookEdRequest) return;
    document.documentElement.dataset.theme = ed.mode;   // 直している側の明暗で見る
    try {
      const r = await api("/api/theme", { action: "preview", theme: ed.theme });
      if (ed !== LOOK_ED || request !== lookEdRequest) return;
      ed.errors = r.errors; ed.warnings = r.warnings;
      if (r.css) {
        let st = $("#themePreview");
        if (!st) { st = document.createElement("style"); st.id = "themePreview"; document.head.appendChild(st); }
        st.textContent = r.css;
      }
    } catch (ex) {
      if (ed !== LOOK_ED || request !== lookEdRequest) return;
      ed.errors = [ex.message];
    }
    const box = $("#lookEdChecks"); if (box) box.innerHTML = lookEdChecks();
    const save = $("[data-look-ed-save]"); if (save) save.disabled = !!LOOK_ED.errors.length || LOOK_ED.saving;
  }, now ? 0 : 160);
}

function lookEdChecks() {
  const { errors, warnings } = LOOK_ED;
  if (!errors.length && !warnings.length) return `<div class="look-ed-ok">${I.check || ""}${tr("明るい・暗いの両方で、文字が読みやすい色です")}</div>`;
  return [...errors.map((x) => `<li class="err">${esc(x)}</li>`), ...warnings.map((x) => `<li>${esc(x)}</li>`)].join("").replace(/^/, "<ul class=\"look-ed-msgs\">") + "</ul>";
}

function lookEdHtml() {
  if (!LOOK_ED) return "";
  const m = LOOK_ED.theme[LOOK_ED.mode] || {};
  const seg = (attr, items, cur) => `<div class="seg" role="group">${items.map(([v, label]) => `<button type="button" ${attr}="${v}" class="${cur === v ? "on" : ""}" aria-pressed="${cur === v}">${esc(tr(label))}</button>`).join("")}</div>`;
  const colors = LOOK_ED_COLORS.map(([k, label]) => `<label class="look-ed-color"><input type="color" value="${esc(m[k] || "#000000")}" data-look-ed-color="${k}" aria-label="${esc(tr(label))}"><span>${esc(tr(label))}</span></label>`).join("");
  const choices = LOOK_ED_CHOICES.map(([k, label, items]) => `<div class="set-agent"><div><b>${esc(tr(label))}</b></div><span class="memo-spacer"></span>${seg(`data-look-ed-${k}`, items, lookEdGet(k))}</div>`).join("");
  return `<div class="look-ed" id="lookEd">
    <div class="look-ed-head"><input class="ds-input" data-look-ed-name maxlength="40" value="${esc(LOOK_ED.name)}" aria-label="${tr("着せ替えの名前")}">
      ${seg("data-look-ed-mode", [["light", "明るい"], ["dark", "暗い"]], LOOK_ED.mode)}</div>
    ${LOOK_ED.baseName ? `<p class="look-ed-base">${esc(tr("「{0}」をもとにしています。変えていない色や形は、元の更新についていきます。", { 0: LOOK_ED.baseName }))}</p>` : ""}
    <div class="look-ed-colors">${colors}</div>
    <div class="look-ed-choices">${choices}</div>
    <div id="lookEdChecks">${lookEdChecks()}</div>
    <div class="look-ed-acts"><button type="button" class="btn" data-look-ed-cancel>${tr("やめる")}</button>
      <button type="button" class="btn primary" data-look-ed-save ${LOOK_ED.errors.length || LOOK_ED.saving ? "disabled" : ""}>${LOOK_ED.id ? tr("保存") : tr("保存して使う")}</button></div>
  </div>`;
}

async function lookEdSave() {
  if (!LOOK_ED || LOOK_ED.saving) return;
  LOOK_ED.saving = true; lookEdPreview(true);
  try {
    const r = await api("/api/theme", { action: "save", id: LOOK_ED.id, base: LOOK_ED.base, name: LOOK_ED.name, theme: LOOK_ED.theme, original: LOOK_ED.original });
    D.packs = r.packs; D.ui = { ...D.ui, ...r.ui };
    LOOK_LOCAL = { ...lookPick(D.ui), at: Date.now() };
    LOOK_REV = String(Date.now());   // 同じ id で直したときも CSS を読み直す
    lookEdClose(); toast(tr("保存しました"), "ok");
  } catch (ex) { if (LOOK_ED) { LOOK_ED.saving = false; lookEdPreview(true); } toast(tr("保存できませんでした: {error}", { error: ex.message }), "err"); }
}

document.addEventListener("input", (e) => {
  if (!LOOK_ED) return;
  const c = e.target.closest?.("[data-look-ed-color]");
  if (c) { LOOK_ED.theme[LOOK_ED.mode] = { ...(LOOK_ED.theme[LOOK_ED.mode] || {}), [c.dataset.lookEdColor]: c.value }; lookEdPreview(); return; }
  const n = e.target.closest?.("[data-look-ed-name]"); if (n) LOOK_ED.name = n.value;
});

document.addEventListener("click", (e) => {
  const fork = e.target.closest?.("[data-look-fork]");
  if (fork) {
    if (fork.closest("#drawer")) closeDrawer();
    if (location.hash !== "#/settings?tab=look") location.hash = "#/settings?tab=look";
    lookEdOpen(fork.dataset.lookFork, true);
    return;
  }
  const open = e.target.closest?.("[data-look-ed-open]");
  if (open) { lookEdOpen(open.dataset.lookEdOpen); return; }
  if (!LOOK_ED) return;
  if (e.target.closest("[data-look-ed-cancel]")) { lookEdClose(); return; }
  if (e.target.closest("[data-look-ed-save]")) { lookEdSave(); return; }
  const b = e.target.closest("#lookEd .seg button"); if (!b) return;
  const [attr] = b.getAttributeNames().filter((x) => x.startsWith("data-look-ed-"));
  const key = attr.slice("data-look-ed-".length), v = b.getAttribute(attr), t = LOOK_ED.theme;
  if (key === "mode") { LOOK_ED.mode = v; document.documentElement.dataset.theme = v; }
  else if (key === "radius" || key === "shadow") t.shape = { ...(t.shape || {}), [key]: v };
  else if (key === "glass") t.glass = v === "true";
  else t[key] = v;
  const ed = $("#lookEd"); if (ed) ed.outerHTML = lookEdHtml();
  lookEdPreview(true);
});

// 設定のほかの欄へ移ったら、試し見をやめる
window.addEventListener("hashchange", () => { if (LOOK_ED && !location.hash.includes("tab=look")) lookEdClose(); });
