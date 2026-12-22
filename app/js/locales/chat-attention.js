/* Messages for the question about work outside the chat (features/chat-attention.js). Columns after English: zh-Hans, zh-Hant, ko, vi, es, pt-BR, de, fr. */
"use strict";

for (const [key, [en, ...rest]] of Object.entries({
  "ひとつ前の返事について": ["About the previous reply", "关于上一条回复", "關於上一則回覆", "이전 답변에 대해", "Về câu trả lời trước", "Sobre la respuesta anterior", "Sobre a resposta anterior", "Zur vorherigen Antwort", "À propos de la réponse précédente"],
  "前の返事のあと、約{0}分チャットを離れていました。その返事の確認や手直しをしましたか？": ["You were away from chat for about {0} min after the previous reply. Did you check or revise it?", "上一条回复后，您离开了聊天约 {0} 分钟。您查看或修改了那条回复吗？", "上一則回覆後，您離開了聊天約 {0} 分鐘。您查看或修改了那則回覆嗎？", "이전 답변이 온 뒤 약 {0}분 동안 채팅을 떠나 있었어요. 그 답변을 확인하거나 수정하셨나요?", "Bạn đã rời cuộc trò chuyện khoảng {0} phút sau câu trả lời trước. Bạn có kiểm tra hoặc chỉnh sửa câu trả lời đó không?", "Estuviste fuera del chat unos {0} min tras la respuesta anterior. ¿La revisaste o corregiste?", "Você ficou cerca de {0} min fora do chat após a resposta anterior. Você a conferiu ou ajustou?", "Nach der vorherigen Antwort waren Sie etwa {0} Min. nicht im Chat. Haben Sie die Antwort geprüft oder überarbeitet?", "Vous avez quitté le chat pendant environ {0} min après la réponse précédente. L’avez-vous vérifiée ou retouchée ?"],
  "していない": ["No", "没有", "沒有", "하지 않았어요", "Không", "No", "Não", "Nein", "Non"],
  "約1分": ["About 1 min", "约1分钟", "約1分鐘", "약 1분", "Khoảng 1 phút", "Aprox. 1 min", "Cerca de 1 min", "Etwa 1 Min.", "Environ 1 min"],
  "約5分": ["About 5 min", "约5分钟", "約5分鐘", "약 5분", "Khoảng 5 phút", "Aprox. 5 min", "Cerca de 5 min", "Etwa 5 Min.", "Environ 5 min"],
  "10分以上": ["10 min or more", "10分钟以上", "10分鐘以上", "10분 이상", "Từ 10 phút trở lên", "10 min o más", "10 min ou mais", "10 Min. oder mehr", "10 min ou plus"],
})) {
  UI_MESSAGES_EN[key] = en;
  if (typeof UI_TRANSLATIONS !== "undefined") UI_TRANSLATIONS[key] = rest;
}
