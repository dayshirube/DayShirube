/* A local preview. Only Continue enables a pack and saves the selected UI values.
 * The language is the exception: it is saved and applied at once, because a preview alone looks like nothing happened. */
"use strict";

function startSkies() {
  const packs = [...lookSkins(), ...lookSkinsToAdd()];
  return Object.keys(START.data.palettes || {}).map((id) => packs.find((p) => p.id === id && (p.official || p.enabled))).filter(Boolean);
}
const startDark = (ui) => ui.theme ? ui.theme === "dark" : matchMedia("(prefers-color-scheme:dark)").matches;

function startLook() {
  const skins = startSkies();
  const fresh = !START.data.existing && !startOpened() && !D.ui?.skin && !D.ui?.accent && !D.ui?.theme && !startStep("hours")?.done && !startStep("projects")?.done;
  const carried = startCarriedLook(skins);
  const first = !START.look, ui = START.look ||= { ...lookPick(D.ui), language: uiLanguage,
    ...(fresh && skins.some((p) => p.id === "skin-aurora") ? { skin: "skin-aurora", theme: "dark" } : {}) };
  if (first) START.lookCarried = false;
  if (carried && !START.lookCarried) {   // after a reload the account answers later than the first drawing
    Object.assign(ui, carried);
    START.lookCarried = true;
  }
  const seg = (attr, items, cur, name) => `<div class="start-look-row"><b>${tr(name)}</b>
    <div class="seg" role="group" aria-label="${esc(tr(name))}">${items.map(([v, label]) =>
      `<button type="button" data-preview="${attr}" value="${v}" class="${cur === v ? "on" : ""}" aria-pressed="${cur === v}">${esc(tr(label))}</button>`).join("")}</div></div>`;
  const swatches = skins.map((p) => {
    const c = startColors(p.id, startDark(ui));
    return `<button type="button" data-preview="skin" value="${p.id}" aria-pressed="${ui.skin === p.id}">
      <i style="background:linear-gradient(125deg,${c.orbs[0]},${c.page},${c.orbs[1]})"></i>${esc(p.official ? tr(p.name) : p.name)}</button>`;
  });
  const accents = LOOK_ACCENTS.map(([k, label, c]) => `<button type="button" class="look-ac${ui.accent === k ? " on" : ""}" style="--c:${c}" title="${esc(tr(label))}" data-preview="accent" value="${k}" aria-label="${esc(tr(label))}" aria-pressed="${ui.accent === k}">${I.check || ""}</button>`).join("");
  const same = carried && Object.keys(carried).length && Object.entries(carried).every(([k, value]) => (ui[k] || "") === value);
  return `<div class="start-look" data-start-look>
    ${same ? `<p class="start-carried-line"><span class="badge">${tr("引き継ぎ")}</span> ${tr("いつもの見た目です。変えると、この PC だけに反映します。")}</p>` : ""}
    ${seg("language", Object.entries(UI_LANGUAGES), ui.language, "表示言語 / Language")}
    ${startSample(ui)}
    <div class="start-skins" role="group" aria-label="${tr("普段の画面の着せ替え")}">${swatches.join("")}
      <button type="button" data-preview="skin" value="" aria-pressed="${!ui.skin}">${tr("標準")}</button>
      <button type="button" data-preview="current">${tr("今の見た目を使う")}</button>
    </div>
    <div class="start-look-row"><b>${tr("差し色")}</b>
      <div class="look-accents" role="group" aria-label="${tr("差し色")}"><button type="button" class="look-ac auto${ui.accent ? "" : " on"}" data-preview="accent" value="" aria-pressed="${!ui.accent}">${tr("着せ替えの色")}</button>${accents}</div></div>
    ${ui.accent ? seg("accent_scope", LOOK_SCOPES, ui.accent_scope, "色を使う場所") : ""}
    ${seg("theme", LOOK_THEMES, ui.theme, "明るさ")}
    ${seg("text_size", LOOK_TEXT_SIZES, ui.text_size || "standard", "文字の大きさ")}
  </div>`;
}

function startColors(id, dark) {
  const c = START.data.palettes?.[id]?.[dark ? "dark" : "light"];
  return c && { ...c, orbs: c.orbs || [c.accent, c["surface-2"], c["ink-3"]] };
}

function startSample(ui) {
  const dark = startDark(ui);
  const colors = startColors(ui.skin, dark);
  const vars = colors ? { ...colors, sky: colors.orbs[0], glow: colors.orbs[1] } : ui.skin ? {} : dark
    ? { page: "#0d0d0d", surface: "#1a1a19", "surface-2": "#232321", line: "#2c2c2a", ink: "#f0efec", "ink-2": "#c3c2b7", accent: "#3987e5" }
    : { page: "#f4f4f1", surface: "#fcfcfb", "surface-2": "#f3f3f0", line: "#e1e0d9", ink: "#0b0b0b", "ink-2": "#52514e", accent: "#2a78d6" };
  const style = Object.entries(vars).filter(([, v]) => typeof v === "string").map(([k, v]) => `--${k}:${v}`).join(";");
  return `<div class="start-sample" data-theme="${dark ? "dark" : "light"}" data-text="${ui.text_size}" style="color-scheme:${dark ? "dark" : "light"};${esc(style)}">
    <div ${ui.accent ? `data-accent="${ui.accent}"${ui.accent_scope === "screen" ? " data-tint" : ""}` : ""}>
      <aside><b>DayShirube</b><strong>${tr("今日")}</strong><span>${tr("チャット")}</span></aside>
      <section><small>${tr("今日の見本")}　·　1 / 3</small><b>${tr("提案書を仕上げる")}</b>
        <i></i><div><span>09:30　${tr("原稿を見直す")}</span><strong>${tr("作業開始")}</strong></div>
        <small>${I.spark || ""} ${tr("午前は集中する時間にしましょう。")}</small></section>
    </div></div>`;
}

// Reflect preview tokens on the wizard without touching the app's root theme or storage.
function startPreviewPaint() {
  const sample = document.querySelector("[data-start-look] .start-sample");
  const wizard = sample?.closest(".start-wizard");
  if (!wizard || !START.look) return;
  const colors = startColors(START.look.skin, sample.dataset.theme === "dark");
  const swatch = getComputedStyle(sample.firstElementChild);
  const tint = sample.firstElementChild.hasAttribute("data-tint");
  const current = START.look.skin && !colors;
  for (const key of ["page", "surface", "surface-2", "ink", "ink-2", "ink-3", "line", "accent"]) {
    const source = tint || current || (key === "accent" && START.look.accent) ? swatch : sample.style;
    wizard.style.setProperty("--" + key, source.getPropertyValue("--" + key));
  }
  wizard.style.colorScheme = sample.dataset.theme;
  const lights = document.querySelector(".bg-orbs");
  if (lights) {
    if (tint || current) {
      lights.style.setProperty("--preview-page", swatch.getPropertyValue("--page"));
      lights.style.setProperty("--preview-sky", swatch.getPropertyValue("--skin-texture") || "none");
      for (const i of [0, 1, 2]) lights.style.setProperty("--preview-orb-" + i, swatch.getPropertyValue("--orb-" + (i + 1)));
      return;
    }
    const tinted = colors && START.look.skin !== "skin-aurora";
    const sky = tinted ? `radial-gradient(ellipse at 50% 42%, ${colors.orbs[0]}80, transparent 52%),
      radial-gradient(ellipse at 10% 95%, ${colors.orbs[1]}73, transparent 54%)` : colors && sample.dataset.theme === "light" ? "var(--aurora-day)" : "";
    lights.style.setProperty("--preview-sky", sky);
    lights.style.setProperty("--preview-page", colors?.page || "");
    for (const i of [0, 1, 2]) lights.style.setProperty("--preview-orb-" + i, colors?.orbs[i] || "");
  }
}

async function startSaveLook() {
  if (START.saving) return;
  START.saving = true;
  const ui = START.look;
  try {
    if (lookSkinsToAdd().some((p) => p.id === ui.skin)) {
      const result = await api("/api/packs", { id: ui.skin, enabled: true, confirm: false });
      D.packs = result.packs;
    }
    const saved = await api("/api/ui", ui);
    D.ui = { ...D.ui, ...saved };
    LOOK_LOCAL = { ...lookPick(saved), at: Date.now() };
    lookApply();
    renderChrome();
    START.look = null;
    if (startSigninOn()) startSigninRemember({ look: true });
    START.saving = false;
    if (route() === "start") startGo("ai");
  } catch (err) {
    START.saving = false;
    START.saveError = tr("保存できませんでした: {msg}", { msg: err.message });
    render(false);
  }
}

async function startSetLanguage(language) {
  if (language === uiLanguage) return;
  START.saving = true;
  try {
    const saved = await api("/api/ui", { language });
    D.ui = { ...D.ui, language: saved.language };
    if (START.look) START.look.language = saved.language;   // keep the other choices that are not saved yet
    renderChrome();
    await loadStart(true);   // the step texts come from the server in the display language
  } catch (err) {
    toast(tr("保存できませんでした: {error}", { error: err.message }), "err");
  } finally {
    START.saving = false;
  }
  if (route() !== "start") return;
  render(false);
  document.querySelector('[data-start-look] [data-preview="language"][aria-pressed="true"]')?.focus({ preventScroll: true });
}

document.addEventListener("click", (e) => {
  const button = e.target.closest?.("[data-start-look] [data-preview]");
  if (!button || START.saving) return;
  const key = button.dataset.preview;
  if (key === "language") { startSetLanguage(button.value); return; }
  let revealed = false;
  if (key === "current") Object.assign(START.look, lookPick(D.ui));
  else {
    // A full-screen tint hides the new skin. Keep the accent, reveal the chosen background.
    if (key === "skin" && START.look.skin !== button.value && START.look.accent && START.look.accent_scope === "screen") {
      START.look.accent_scope = "";
      revealed = true;
    }
    START.look[key] = button.value;
  }
  const box = button.closest("[data-start-look]");
  box.outerHTML = startLook();
  startPreviewPaint();
  if (revealed) {
    const message = document.createElement("small");
    message.setAttribute("role", "status");
    message.textContent = tr("着せ替えの背景に切り替えました。差し色はそのままです。");
    document.querySelector("[data-start-look] .start-skins").after(message);
  }
  document.querySelector(`[data-start-look] [data-preview="${key}"]${key === "current" ? "" : '[aria-pressed="true"]'}`)?.focus({ preventScroll: true });
});
