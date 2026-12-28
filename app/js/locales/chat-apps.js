// Japanese labels, followed by English and the eight translation columns.
for (const [key, [en, ...rest]] of Object.entries({
  "裏で起動中": ["Running in the background","正在后台运行","正在背景執行","백그라운드에서 실행 중","Đang chạy nền","En segundo plano","Em segundo plano","Läuft im Hintergrund","En arrière-plan"],
  "止める|この作業だけを止めます。会話はそのまま続けられます": ["Stop|Stops only this. The conversation can go on","停止|仅停止此项，对话可以继续","停止|僅停止此項，對話可以繼續","중지|이 작업만 중지합니다. 대화는 계속할 수 있습니다","Dừng|Chỉ dừng tác vụ này. Bạn vẫn có thể tiếp tục trò chuyện","Detener|Solo detiene esto. El chat puede continuar","Parar|Para apenas isto. A conversa pode continuar","Stoppen|Stoppt nur dies. Der Chat kann weitergehen","Arrêter|Arrête uniquement ceci. La conversation peut continuer"],
  "設定を変えて送ったため、裏の作業を止めました: {0}": ["Stopped background work because the chat settings changed: {0}","由于更改了对话设置，已停止后台工作：{0}","由於變更了對話設定，已停止背景工作：{0}","대화 설정이 바뀌어 백그라운드 작업을 중지했습니다: {0}","Đã dừng tác vụ nền vì cài đặt trò chuyện thay đổi: {0}","Se detuvo el trabajo en segundo plano porque cambió la configuración del chat: {0}","O trabalho em segundo plano foi parado porque as configurações do chat mudaram: {0}","Hintergrundarbeit wurde gestoppt, weil sich die Chat-Einstellungen geändert haben: {0}","Le travail en arrière-plan a été arrêté car les réglages du chat ont changé : {0}"],
})) {
  UI_MESSAGES_EN[key] = en;
  if (typeof UI_TRANSLATIONS !== "undefined") UI_TRANSLATIONS[key] = rest;
  ["zh-Hans", "zh-Hant", "ko", "vi", "es", "pt-BR", "de", "fr"].forEach((lang, i) => {
    if (UI_MESSAGES[lang]) UI_MESSAGES[lang][key] = rest[i];
  });
}
