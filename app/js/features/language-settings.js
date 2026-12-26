/* 「はじめに」と「設定」からワークスペースの表示言語を切り替える。 */
"use strict";

let savingUiLanguage = false;

function languageSettings() {
  if (!SERVED) return "";
  return `<section class="panel reveal set-language"><div class="set-block">
    <div class="set-agent"><div><b>${tr("表示言語 / Language")}</b><small class="sub" id="ui-language-hint">${tr("チャットの返答と音声入力にも使います。")}</small></div>
      <span class="memo-spacer"></span>
      ${pickHtml({ icon: "globe", label: UI_LANGUAGES[uiLanguage] || uiLanguage, down: true, cls: "set-pick set-pick-end", title: tr("表示言語 / Language"),
        groups: [{ items: Object.entries(UI_LANGUAGES).map(([code, name]) => ({ attrs: `data-ui-language="${code}" lang="${code}" ${savingUiLanguage ? "disabled" : ""}`, name, on: code === uiLanguage })) }] })}
    </div>
  </div></section>`;
}

document.addEventListener("click", async (e) => {
  const opt = e.target.closest?.("[data-ui-language]");
  if (!opt) return;
  chatPickClose();
  const lang = opt.dataset.uiLanguage;
  if (savingUiLanguage || lang === uiLanguage) return;
  savingUiLanguage = true;
  const screen = route();
  try {
    const ui = await api("/api/ui", { language: lang });
    D.ui = { ...D.ui, language: ui.language };
    renderChrome();
    toast(tr("表示言語を保存しました"), "ok");
  } catch (error) {
    toast(tr("保存できませんでした: {error}", { error: error.message }), "err");
  } finally {
    savingUiLanguage = false;
    render(false);
    if (screen === route()) $(".set-pick-end .chat-pick-btn")?.focus({ preventScroll: true });
  }
});
