/* 日本語の画面文言を原文として、対応する訳があれば使う。保存データの本文には適用しない。 */
"use strict";

const UI_LANGUAGES = {
  ja: "日本語", en: "English", "zh-Hans": "简体中文", "zh-Hant": "繁體中文",
  ko: "한국어", vi: "Tiếng Việt", es: "Español", "pt-BR": "Português (Brasil)", de: "Deutsch", fr: "Français",
};
const UI_TRANSLATION_LANGUAGES = ["zh-Hans", "zh-Hant", "ko", "vi", "es", "pt-BR", "de", "fr"];
const UI_MESSAGES = { en: UI_MESSAGES_EN };
const UI_LOCALES = {
  ja: "ja-JP", en: "en-US", "zh-Hans": "zh-CN", "zh-Hant": "zh-TW",
  ko: "ko-KR", vi: "vi-VN", es: "es-ES", "pt-BR": "pt-BR", de: "de-DE", fr: "fr-FR",
};
let uiLanguage = null;
let uiColumn = -1;

// Cache hits only. Feature scripts can register more messages after startup.
function uiMessage(key) {
  const selected = UI_MESSAGES[uiLanguage];
  if (!selected) return undefined;
  if (Object.hasOwn(selected, key)) return selected[key];
  if (uiColumn >= 0 && Object.hasOwn(UI_TRANSLATIONS, key)) {
    selected[key] = UI_TRANSLATIONS[key][uiColumn];
    return selected[key];
  }
  return undefined;
}

function tr(message, values = {}) {
  let text = uiMessage(message);
  if (text !== undefined && values.count === 1) text = uiMessage(message + "#one") ?? text;
  if (text === undefined && uiLanguage !== "ja") {
    const key = values.count === 1 && Object.hasOwn(UI_MESSAGES_EN, message + "#one") ? message + "#one" : message;
    if (Object.hasOwn(UI_MESSAGES_EN, key)) text = UI_MESSAGES_EN[key];
  }
  return (text ?? message).replace(/\{(\w+)\}/g, (token, name) => Object.hasOwn(values, name) ? values[name] : token);
}

// Titles the app itself writes into a plan (tools/plan_draft.py, tools/parts/36_week_schedule.py). The saved plan keeps the
// Japanese words, because notifications and totals look for them. Translate only where a title is shown.
const PLAN_TITLES = new Set(["昼休み", "細切れ作業（連絡・返信・小さなタスク）"]);
function planTitle(title) {
  const [, mark = "", name] = /^((?:🎯|🗓|💬|📝)\uFE0F?\s*)?(.*)$/su.exec(title || "");
  return PLAN_TITLES.has(name) ? mark + tr(name) : title;
}

const uiLocale = () => UI_LOCALES[uiLanguage] || UI_LOCALES.ja;
const uiWeekday = (day, width = "short") => day.toLocaleDateString(uiLocale(), { weekday: width });
const uiDayTitle = (day) => uiLanguage === "ja"
  ? `${day.getMonth() + 1}月${day.getDate()}日（${uiWeekday(day, "narrow")}）`
  : day.toLocaleDateString(uiLocale(), { weekday: "short", month: "short", day: "numeric" });

// Short timestamps in the UI language. `at` is a Date or epoch seconds (the server's unit).
const uiDate = (at) => at instanceof Date ? at : new Date(at * 1000);
const uiStamp = (at) => uiDate(at).toLocaleString(uiLocale(), { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
const uiClock = (at) => uiDate(at).toLocaleTimeString(uiLocale(), { hour: "2-digit", minute: "2-digit" });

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
  uiColumn = UI_TRANSLATION_LANGUAGES.indexOf(next);
  if (uiColumn >= 0) UI_MESSAGES[next] ??= Object.create(null);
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
    if (source.text !== null) el.textContent = source.key && uiLanguage !== "ja" && Object.hasOwn(UI_MESSAGES_EN, source.key) ? tr(source.key) : tr(source.text);
    for (const [name, text] of source.attrs) el.setAttribute(name, tr(text));
  });
}

setUiLanguage(window.TASK_DATA?.ui?.language);
