// The check for secrets before sending, and the approval card for key files. English, then the eight translation columns.
for (const [key, [en, ...rest]] of Object.entries({
  "秘密の値かもしれない文字があります": ["This may contain a secret", "内容中可能包含机密信息", "內容中可能包含機密資訊", "비밀 값으로 보이는 문자가 있습니다", "Có thể có thông tin bí mật", "Puede contener un dato secreto", "Pode conter um dado secreto", "Enthält möglicherweise ein Geheimnis", "Contient peut-être un secret"],
  "長いランダムな文字列": ["Long random string", "较长的随机字符串", "較長的隨機字串", "긴 무작위 문자열", "Chuỗi ngẫu nhiên dài", "Cadena aleatoria larga", "Sequência aleatória longa", "Lange zufällige Zeichenfolge", "Longue chaîne aléatoire"],
  "決済や AI の鍵・秘密鍵は、そのままでは送れません。": ["Payment keys, AI keys and private keys can’t be sent as they are.", "支付密钥、AI 密钥和私钥不能原样发送。", "付款金鑰、AI 金鑰和私密金鑰無法原樣傳送。", "결제 키, AI 키, 개인 키는 그대로 보낼 수 없습니다.", "Không thể gửi nguyên văn khóa thanh toán, khóa AI và khóa riêng tư.", "Las claves de pago, de IA y privadas no se pueden enviar tal cual.", "Chaves de pagamento, de IA e privadas não podem ser enviadas como estão.", "Zahlungs-, KI- und private Schlüssel können nicht unverändert gesendet werden.", "Les clés de paiement, d’IA et privées ne peuvent pas être envoyées telles quelles."],
  "AI に渡す前に選んでください。": ["Choose before it goes to the AI.", "请在发送给 AI 之前选择。", "請在傳送給 AI 之前選擇。", "AI에 전달하기 전에 선택하세요.", "Hãy chọn trước khi gửi cho AI.", "Elige antes de enviarlo a la IA.", "Escolha antes de enviar à IA.", "Wähle, bevor es an die KI geht.", "Choisissez avant l’envoi à l’IA."],
  "そのまま送る": ["Send as is", "原样发送", "原樣傳送", "그대로 보내기", "Gửi nguyên văn", "Enviar tal cual", "Enviar como está", "Unverändert senden", "Envoyer tel quel"],
  "伏せて送る": ["Hide and send", "隐藏后发送", "隱藏後傳送", "가리고 보내기", "Ẩn rồi gửi", "Ocultar y enviar", "Ocultar e enviar", "Verbergen und senden", "Masquer et envoyer"],
  "保管庫に入れて送る": ["Save to vault and send", "存入保管库后发送", "存入保管庫後傳送", "보관함에 넣고 보내기", "Lưu vào kho rồi gửi", "Guardar en la bóveda y enviar", "Guardar no cofre e enviar", "Im Tresor speichern und senden", "Mettre au coffre et envoyer"],
  "チャットから（{0}）": ["From the chat ({0})", "来自聊天（{0}）", "來自聊天（{0}）", "채팅에서({0})", "Từ cuộc trò chuyện ({0})", "Desde el chat ({0})", "Do chat ({0})", "Aus dem Chat ({0})", "Depuis le chat ({0})"],
  "鍵や接続情報が入っている可能性があるファイルを読みます：{0}": ["Reads a file that may hold keys or connection details: {0}", "将读取可能包含密钥或连接信息的文件：{0}", "將讀取可能包含金鑰或連線資訊的檔案：{0}", "키나 연결 정보가 들어 있을 수 있는 파일을 읽습니다: {0}", "Đọc tệp có thể chứa khóa hoặc thông tin kết nối: {0}", "Lee un archivo que puede contener claves o datos de conexión: {0}", "Lê um arquivo que pode conter chaves ou dados de conexão: {0}", "Liest eine Datei, die Schlüssel oder Verbindungsdaten enthalten kann: {0}", "Lit un fichier pouvant contenir des clés ou des informations de connexion : {0}"],
  "この会話では、表示されたファイルを次回から確認せずに読めます": ["In this chat, the files shown can be read without asking again", "在此对话中，以后读取所示文件不再确认", "在此對話中，之後讀取所示檔案不再確認", "이 대화에서는 표시된 파일을 다음부터 확인 없이 읽습니다", "Trong cuộc trò chuyện này, các tệp hiển thị có thể được đọc mà không hỏi lại", "En este chat, los archivos mostrados se podrán leer sin volver a preguntar", "Neste chat, os arquivos exibidos poderão ser lidos sem perguntar de novo", "In diesem Chat können die angezeigten Dateien ohne erneute Rückfrage gelesen werden", "Dans ce chat, les fichiers affichés pourront être lus sans redemander"],
})) {
  UI_MESSAGES_EN[key] = en;
  if (typeof UI_TRANSLATIONS !== "undefined") UI_TRANSLATIONS[key] = rest;
  ["zh-Hans", "zh-Hant", "ko", "vi", "es", "pt-BR", "de", "fr"].forEach((lang, i) => {
    if (UI_MESSAGES[lang]) UI_MESSAGES[lang][key] = rest[i];
  });
}
