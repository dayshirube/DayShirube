/* Japanese labels, followed by English and the eight translation columns. */
"use strict";
for (const [key, [en, ...rest]] of Object.entries({
  "高音質の声を準備する（約460 MB）": ["Set up high-quality voices (about 460 MB)","准备高品质语音（约 460 MB）","準備高品質語音（約 460 MB）","고음질 음성 준비 (약 460 MB)","Thiết lập giọng chất lượng cao (khoảng 460 MB)","Preparar voces de alta calidad (aprox. 460 MB)","Preparar vozes de alta qualidade (cerca de 460 MB)","Hochwertige Stimmen einrichten (ca. 460 MB)","Configurer les voix de haute qualité (environ 460 Mo)"],
  "高音質の声を準備中…": ["Preparing voices…","正在准备语音…","正在準備語音…","음성 준비 중…","Đang chuẩn bị giọng…","Preparando voces…","Preparando vozes…","Stimmen werden eingerichtet…","Préparation des voix…"],
  "声の準備を再試行": ["Retry voice setup","重试语音设置","重試語音設定","음성 설정 다시 시도","Thử lại thiết lập giọng","Reintentar configuración de voces","Tentar configurar vozes novamente","Stimmen erneut einrichten","Réessayer la configuration des voix"],
  "声と速さ": ["Voice and speed","声音和语速","聲音和語速","음성 및 속도","Giọng và tốc độ","Voz y velocidad","Voz e velocidade","Stimme und Tempo","Voix et vitesse"],
  "自動選択": ["Automatic","自动选择","自動選擇","자동 선택","Tự động","Automática","Automática","Automatisch","Automatique"],
  "声の種類": ["Voice","声音","聲音","음성","Giọng","Voz","Voz","Stimme","Voix"],
  "読み上げ速度": ["Reading speed","朗读速度","朗讀速度","읽기 속도","Tốc độ đọc","Velocidad de lectura","Velocidade de leitura","Lesetempo","Vitesse de lecture"],
  "試聴する": ["Preview voice","试听","試聽","미리 듣기","Nghe thử","Probar voz","Ouvir amostra","Probehören","Écouter un extrait"],
  "返事を読み上げる": ["Read reply aloud","朗读回复","朗讀回覆","답변 읽기","Đọc câu trả lời","Leer respuesta en voz alta","Ler resposta em voz alta","Antwort vorlesen","Lire la réponse à voix haute"],
  "読み上げを停止": ["Stop reading","停止朗读","停止朗讀","읽기 중지","Dừng đọc","Detener lectura","Parar leitura","Vorlesen stoppen","Arrêter la lecture"],
  "この言語で端末内の音声を再生できません": ["Cannot play an on-device voice in this language","无法使用设备上的此语言语音","無法使用裝置上的此語言語音","이 언어의 기기 음성을 재생할 수 없습니다","Không thể phát giọng đọc trên thiết bị bằng ngôn ngữ này","No se puede usar una voz local en este idioma","Não foi possível usar uma voz local neste idioma","Keine lokale Stimme für diese Sprache verfügbar","Impossible de lire dans cette langue avec une voix locale"],
  "読み上げる本文がありません": ["No text to read aloud","没有可朗读的正文","沒有可朗讀的內文","읽을 본문이 없습니다","Không có nội dung để đọc","No hay texto para leer","Não há texto para ler","Kein Text zum Vorlesen","Aucun texte à lire"],
  "音声入力を止めてから再生してください": ["Stop dictation before playback","请先停止听写","請先停止聽寫","먼저 음성 입력을 중지하세요","Hãy dừng nhập bằng giọng nói trước","Detén el dictado antes de reproducir","Pare o ditado antes de reproduzir","Bitte zuerst das Diktat beenden","Arrêtez la dictée avant la lecture"],
})) {
  UI_MESSAGES_EN[key] = en;
  if (typeof UI_TRANSLATIONS !== "undefined") UI_TRANSLATIONS[key] = rest;
  ["zh-Hans", "zh-Hant", "ko", "vi", "es", "pt-BR", "de", "fr"].forEach((lang, i) => {
    if (UI_MESSAGES[lang]) UI_MESSAGES[lang][key] = rest[i];
  });
}
