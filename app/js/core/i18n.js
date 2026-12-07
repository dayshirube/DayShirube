/* 日本語の画面文言を原文として、対応する訳があれば使う。保存データの本文には適用しない。 */
"use strict";

const UI_LANGUAGES = { ja: "日本語", en: "English" };
const UI_MESSAGES = { en: UI_MESSAGES_EN };
const UI_LOCALES = { ja: "ja-JP", en: "en-US" };
let uiLanguage = null;

// 数が1のときは「原文#one」の訳を先に探す（英語の単数形。例: "In 1 day"）
function tr(message, values = {}) {
  const catalog = UI_MESSAGES[uiLanguage];
  const one = values.count === 1 && catalog && Object.hasOwn(catalog, message + "#one") ? message + "#one" : null;
  const text = one ? catalog[one] : catalog && Object.hasOwn(catalog, message) ? catalog[message] : message;
  return text.replace(/\{(\w+)\}/g, (token, name) => Object.hasOwn(values, name) ? values[name] : token);
}

const uiLocale = () => UI_LOCALES[uiLanguage] || UI_LOCALES.ja;
const uiWeekday = (day, width = "short") => day.toLocaleDateString(uiLocale(), { weekday: width });
const uiDayTitle = (day) => uiLanguage === "ja"
  ? `${day.getMonth() + 1}月${day.getDate()}日（${uiWeekday(day, "narrow")}）`
  : day.toLocaleDateString(uiLocale(), { weekday: "short", month: "short", day: "numeric" });

function uiMinutes(total) {
  if (total < 60) return tr("{count}分", { count: total });
  const hours = Math.floor(total / 60), minutes = total % 60;
  return tr("{hours}時間{minutes}", { hours, minutes: minutes ? tr("{count}分", { count: minutes }) : "" }).trimEnd();
}

// サイドバーと固定ボタンは描き直さないため、最初に DOM にある原文を覚える。
const uiShellSource = new WeakMap();
function setUiLanguage(language) {
  const next = Object.hasOwn(UI_LANGUAGES, language) ? language : "ja";
  if (next === uiLanguage) return;
  uiLanguage = next;
  document.documentElement.lang = next;
  document.querySelectorAll("[data-l10n], [data-l10n-attrs]").forEach((el) => {
    if (!uiShellSource.has(el)) {
      const attrs = (el.dataset.l10nAttrs || "").split(" ").filter(Boolean);
      uiShellSource.set(el, {
        text: el.hasAttribute("data-l10n") ? el.textContent : null,
        key: el.dataset.l10n || null,   // data-l10n="キー" なら、訳はそのキーで引く（同じ字で訳が違うとき）。訳が無ければ原文のまま
        attrs: attrs.map((name) => [name, el.getAttribute(name)]),
      });
    }
    const source = uiShellSource.get(el);
    if (source.text !== null) el.textContent = source.key && Object.hasOwn(UI_MESSAGES[uiLanguage] || {}, source.key) ? tr(source.key) : tr(source.text);
    for (const [name, text] of source.attrs) el.setAttribute(name, tr(text));
  });
}

setUiLanguage(window.TASK_DATA?.ui?.language);
