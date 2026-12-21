/* Messages for the question about work outside the chat (features/chat-attention.js). Columns after English: zh-Hans, zh-Hant, ko, vi, es, pt-BR, de, fr. */
"use strict";

for (const [key, [en, ...rest]] of Object.entries({
  "ひとつ前の返事について": ["About the previous reply", "关于上一条回复", "關於上一則回覆", "이전 답변에 대해", "Về câu trả lời trước", "Sobre la respuesta anterior", "Sobre a resposta anterior", "Zur vorherigen Antwort", "À propos de la réponse précédente"],
  "ひとつ前の返事を、ほかの場所でも確認・手直ししましたか？": ["Did you also check or fix the previous reply somewhere else?", "您是否还在其他地方检查或修改了上一条回复？", "您是否也在其他地方檢查或修改了上一則回覆？", "이전 답변을 다른 곳에서도 확인하거나 고치셨나요?", "Bạn có kiểm tra hoặc sửa câu trả lời trước ở nơi khác không?", "¿También revisaste o corregiste la respuesta anterior en otro lugar?", "Você também conferiu ou corrigiu a resposta anterior em outro lugar?", "Haben Sie die vorherige Antwort auch anderswo geprüft oder korrigiert?", "Avez-vous aussi vérifié ou corrigé la réponse précédente ailleurs ?"],
  "約1分": ["About 1 min", "约1分钟", "約1分鐘", "약 1분", "Khoảng 1 phút", "Aprox. 1 min", "Cerca de 1 min", "Etwa 1 Min.", "Environ 1 min"],
  "約5分": ["About 5 min", "约5分钟", "約5分鐘", "약 5분", "Khoảng 5 phút", "Aprox. 5 min", "Cerca de 5 min", "Etwa 5 Min.", "Environ 5 min"],
  "10分以上": ["10 min or more", "10分钟以上", "10分鐘以上", "10분 이상", "Từ 10 phút trở lên", "10 min o más", "10 min ou mais", "10 Min. oder mehr", "10 min ou plus"],
})) {
  UI_MESSAGES_EN[key] = en;
  if (typeof UI_TRANSLATIONS !== "undefined") UI_TRANSLATIONS[key] = rest;
}
