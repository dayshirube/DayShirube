// Localized separately so loading the speech module does not change the active language.
const key = "返事を一文目から自動で読み上げる";
const [english, ...translations] = ["Read replies aloud from the first sentence","从第一句开始自动朗读回复","從第一句開始自動朗讀回覆","첫 문장부터 답변 자동 읽기","Tự đọc phản hồi từ câu đầu tiên","Leer respuestas desde la primera frase","Ler respostas desde a primeira frase","Antworten ab dem ersten Satz vorlesen","Lire les réponses dès la première phrase"];
UI_MESSAGES_EN[key] = english;
if (typeof UI_TRANSLATIONS !== "undefined") UI_TRANSLATIONS[key] = translations;
["zh-Hans", "zh-Hant", "ko", "vi", "es", "pt-BR", "de", "fr"].forEach((lang, i) => {
  if (UI_MESSAGES[lang]) UI_MESSAGES[lang][key] = translations[i];
});
