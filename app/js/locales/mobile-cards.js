// Japanese labels, followed by English and the eight translation columns.
for (const [key, [en, ...rest]] of Object.entries({
  "カードを読み込めませんでした": ["Could not load this card", "无法加载此卡片", "無法載入此卡片", "카드를 불러오지 못했습니다", "Không tải được thẻ này", "No se pudo cargar esta tarjeta", "Não foi possível carregar este cartão", "Karte konnte nicht geladen werden", "Impossible de charger cette carte"],
  "延長する時間": ["Extra time", "延长时间", "延長時間", "연장할 시간", "Thời gian kéo dài", "Tiempo adicional", "Tempo adicional", "Zusätzliche Zeit", "Temps supplémentaire"],
  "この変更を下書きに入れる": ["Draft this change", "将此更改放入草稿", "將此變更放入草稿", "이 변경을 초안에 넣기", "Đưa thay đổi này vào bản nháp", "Preparar este cambio", "Preparar esta alteração", "Änderung als Entwurf einfügen", "Préparer cette modification"],
  "PC の画面での手順": ["Steps on your PC", "电脑上的操作步骤", "電腦上的操作步驟", "PC 화면에서 할 일", "Các bước trên PC", "Pasos en tu PC", "Passos no seu PC", "Schritte am PC", "Étapes sur votre PC"],
  "PC でこの会話を開くと、押す場所を光らせて案内します。": ["Open this chat on your PC to see each place lit up.", "在电脑上打开此对话，会高亮显示要按的位置。", "在電腦上開啟此對話，會標示要按的位置。", "PC에서 이 대화를 열면 누를 곳을 빛으로 안내합니다.", "Mở cuộc trò chuyện này trên PC để được chỉ rõ chỗ cần nhấn.", "Abre este chat en tu PC para ver resaltado cada lugar.", "Abra este chat no seu PC para ver cada local destacado.", "Öffne diesen Chat am PC, um die Stellen hervorgehoben zu sehen.", "Ouvrez ce chat sur votre PC pour voir chaque endroit mis en évidence."],
  "同梱パックの公開判断": ["Bundled pack review", "内置功能包的发布判断", "內建功能包的發布判斷", "기본 포함 팩의 공개 판단", "Quyết định phát hành gói đi kèm", "Decisión de publicar los paquetes incluidos", "Decisão de publicar os pacotes incluídos", "Freigabe der mitgelieferten Pakete", "Décision de publication des packs inclus"],
  "検査結果の確認と判断は、PC でこの会話を開いて行います。": ["Open this chat on your PC to review the results and decide.", "请在电脑上打开此对话，查看检查结果并作出判断。", "請在電腦上開啟此對話，查看檢查結果並作出判斷。", "검사 결과 확인과 판단은 PC에서 이 대화를 열어 진행합니다.", "Hãy mở cuộc trò chuyện này trên PC để xem kết quả và quyết định.", "Abre este chat en tu PC para revisar los resultados y decidir.", "Abra este chat no seu PC para rever os resultados e decidir.", "Öffne diesen Chat am PC, um die Ergebnisse zu prüfen und zu entscheiden.", "Ouvrez ce chat sur votre PC pour examiner les résultats et décider."],
  "外部予定": ["External event","外部日程","外部行程","외부 일정","Lịch bên ngoài","Evento externo","Evento externo","Externer Termin","Événement externe"],
  "外部予定は未確認です。カレンダーの更新後にもう一度お試しください。": ["External events are unverified. Try again after the calendar refreshes.","外部日程尚未确认，请在日历更新后重试。","外部行程尚未確認，請在日曆更新後重試。","외부 일정을 확인하지 못했습니다. 캘린더 업데이트 후 다시 시도하세요.","Chưa xác nhận lịch bên ngoài. Hãy thử lại sau khi lịch cập nhật.","Eventos externos sin verificar. Vuelve a intentarlo cuando se actualice el calendario.","Eventos externos não verificados. Tente novamente após atualizar o calendário.","Externe Termine sind ungeprüft. Nach der Kalenderaktualisierung erneut versuchen.","Événements externes non vérifiés. Réessayez après la mise à jour du calendrier."],
})) {
  UI_MESSAGES_EN[key] = en;
  if (typeof UI_TRANSLATIONS !== "undefined") UI_TRANSLATIONS[key] = rest;
  ["zh-Hans", "zh-Hant", "ko", "vi", "es", "pt-BR", "de", "fr"].forEach((lang, i) => {
    if (UI_MESSAGES[lang]) UI_MESSAGES[lang][key] = rest[i];
  });
}
