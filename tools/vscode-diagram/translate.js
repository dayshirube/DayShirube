const locale = (document.documentElement.lang || navigator.language || "en").toLowerCase();
const language = locale.split("-")[0];
const column = language === "zh" ? (/-(hant|tw|hk|mo)/.test(locale) ? 1 : 0)
  : ["zh-hans", "zh-hant", "ko", "vi", "es", "pt", "de", "fr"].indexOf(language);
function tr(key, values = {}) {
  const message = language === "ja" ? key : UI_TRANSLATIONS[key]?.[column] || UI_MESSAGES_EN[key] || key;
  return message.replace(/\{(\w+)\}/g, (match, name) => values[name] ?? match);
}
