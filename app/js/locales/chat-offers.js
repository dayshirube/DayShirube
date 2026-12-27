// Japanese labels, followed by English and the eight translation columns.
for (const [key, [en, ...rest]] of Object.entries({
  "続きをやっておきますか？": ["Shall I take care of the next step?","要我接着处理吗？","要我接著處理嗎？","이어서 해 둘까요?","Tôi làm tiếp bước sau nhé?","¿Me encargo del siguiente paso?","Quer que eu cuide do próximo passo?","Soll ich den nächsten Schritt übernehmen?","Je m’occupe de la suite ?"],
  "お願いする": ["Go ahead","开始处理","開始處理","부탁하기","Làm giúp tôi","Adelante","Pode fazer","Ja, bitte","Oui, vas-y"],
  "「{0}」をお願いします。{1}": ["Please do this: {0}. {1}","请帮我“{0}”。{1}","請幫我「{0}」。{1}","“{0}” 부탁해요. {1}","Hãy làm giúp tôi: {0}. {1}","Haz esto, por favor: {0}. {1}","Faça isto, por favor: {0}. {1}","Bitte erledige das: {0}. {1}","Fais ceci, s’il te plaît : {0}. {1}"],
  "AI の設定を開く": ["Show AI settings","打开 AI 设置","開啟 AI 設定","AI 설정 열기","Mở cài đặt AI","Mostrar ajustes de IA","Mostrar ajustes de IA","KI-Einstellungen öffnen","Afficher les réglages de l’IA"],
  "AI の設定をたたむ": ["Hide AI settings","收起 AI 设置","收合 AI 設定","AI 설정 접기","Thu gọn cài đặt AI","Ocultar ajustes de IA","Ocultar ajustes de IA","KI-Einstellungen einklappen","Masquer les réglages de l’IA"],
  "使う AI・賢さ・速さ・確認の仕方を選べます。そのままでも使えます": ["Choose the AI, how hard it thinks, its speed and when it asks. The defaults work too","可选择 AI、思考程度、速度和确认方式。保持默认也能使用","可選擇 AI、思考程度、速度和確認方式。維持預設也能使用","AI, 생각의 깊이, 속도, 확인 방식을 고를 수 있습니다. 그대로 써도 됩니다","Chọn AI, độ suy nghĩ, tốc độ và cách xác nhận. Để mặc định vẫn dùng được","Elige la IA, cuánto piensa, la velocidad y cuándo pregunta. También funciona sin cambios","Escolha a IA, quanto ela pensa, a velocidade e quando pergunta. O padrão também funciona","KI, Denktiefe, Tempo und Rückfragen wählen. Die Standardwerte genügen auch","Choisissez l’IA, sa réflexion, sa vitesse et ses confirmations. Les réglages par défaut conviennent aussi"],
  "今日の予定を見て、何から始めるか教えて": ["Look at my day and tell me where to start","看看我今天的日程，告诉我从哪里开始","看看我今天的行程，告訴我從哪裡開始","오늘 일정을 보고 무엇부터 할지 알려 줘","Xem lịch hôm nay và cho tôi biết nên bắt đầu từ đâu","Mira mi día y dime por dónde empezar","Veja meu dia e diga por onde começar","Sieh dir meinen Tag an und sag mir, womit ich anfangen soll","Regarde ma journée et dis-moi par quoi commencer"],
  "メールの返事を一緒に考えて": ["Help me write a reply to an email","帮我一起想邮件回复","幫我一起想郵件回覆","메일 답장을 같이 생각해 줘","Giúp tôi viết thư trả lời email","Ayúdame a responder un correo","Ajude-me a responder um e-mail","Hilf mir, eine E-Mail zu beantworten","Aide-moi à répondre à un e-mail"],
  "貼り付けた文章を短くまとめて": ["Shorten the text I paste","把我粘贴的文字简短总结","把我貼上的文字簡短整理","붙여 넣은 글을 짧게 정리해 줘","Tóm tắt ngắn đoạn văn tôi dán","Resume el texto que pego","Resuma o texto que eu colar","Fasse den eingefügten Text kurz zusammen","Résume le texte que je colle"],
  "やることを書き出すのを手伝って": ["Help me list what I need to do","帮我列出要做的事","幫我列出要做的事","할 일을 적는 것을 도와줘","Giúp tôi liệt kê việc cần làm","Ayúdame a listar lo que tengo que hacer","Ajude-me a listar o que preciso fazer","Hilf mir, meine Aufgaben aufzuschreiben","Aide-moi à lister ce que j’ai à faire"],
})) {
  UI_MESSAGES_EN[key] = en;
  if (typeof UI_TRANSLATIONS !== "undefined") UI_TRANSLATIONS[key] = rest;
  ["zh-Hans", "zh-Hant", "ko", "vi", "es", "pt-BR", "de", "fr"].forEach((lang, i) => {
    if (UI_MESSAGES[lang]) UI_MESSAGES[lang][key] = rest[i];
  });
}
