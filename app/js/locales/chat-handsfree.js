for (const [key, [en, ...rest]] of Object.entries({
  "高速モード": ["Fast mode","快速模式","快速模式","고속 모드","Chế độ nhanh","Modo rápido","Modo rápido","Schnellmodus","Mode rapide"],
  "短い一文で結論から話します。対応するAIでは考える深さを浅くします。通常のチャット設定は変わりません。": [
    "Starts with a short answer and reduces reasoning effort where supported. Regular chat settings stay the same.",
    "先用一句简短的话给出结论。支持的 AI 会降低推理强度。普通聊天设置保持不变。",
    "先用簡短的一句話說出結論。支援的 AI 會降低推理強度。一般聊天設定保持不變。",
    "짧은 한 문장으로 결론부터 말합니다. 지원하는 AI는 추론 깊이를 낮춥니다. 일반 채팅 설정은 그대로 유지됩니다.",
    "Trả lời ngắn gọn trước và giảm mức suy luận nếu AI hỗ trợ. Cài đặt trò chuyện thông thường không đổi.",
    "Empieza con una respuesta breve y reduce el razonamiento si la IA lo permite. El chat normal conserva sus ajustes.",
    "Começa com uma resposta curta e reduz o esforço de raciocínio quando disponível. As configurações do chat normal não mudam.",
    "Beginnt mit einer kurzen Antwort und reduziert, wenn möglich, den Denkaufwand. Die normalen Chat-Einstellungen bleiben gleich.",
    "Commence par une réponse courte et réduit l’effort de raisonnement si possible. Les réglages du chat habituel restent inchangés."
  ],
  "ハンズフリー音声会話": ["Hands-free voice chat","免提语音对话","免持語音對話","핸즈프리 음성 대화","Trò chuyện rảnh tay","Conversación por voz manos libres","Conversa por voz sem usar as mãos","Freihändig sprechen","Conversation mains libres"],
  "マイクを準備中…": ["Starting microphone…","正在启动麦克风…","正在啟動麥克風…","마이크 준비 중…","Đang bật mic…","Iniciando micrófono…","Iniciando microfone…","Mikrofon startet…","Activation du micro…"],
  "聞き取り中 · 話し終えると送信": ["Listening · sends when you pause","正在听 · 停顿后发送","聆聽中 · 停頓後傳送","듣는 중 · 멈추면 전송","Đang nghe · tạm dừng để gửi","Escuchando · se envía al hacer una pausa","Ouvindo · a pausa envia","Hört zu · sendet bei Pause","Écoute · envoi à la pause"],
  "返事を待っています": ["Waiting for reply","等待回复","等待回覆","답변 대기 중","Đang chờ phản hồi","Esperando respuesta","Aguardando resposta","Warte auf Antwort","En attente de réponse"],
  "読み上げ中 · 話しかけて割り込み": ["Reading · speak to interrupt","朗读中 · 说话可打断","朗讀中 · 說話可打斷","읽는 중 · 말하면 중단","Đang đọc · nói để ngắt","Leyendo · habla para interrumpir","Lendo · fale para interromper","Vorlesen · zum Unterbrechen sprechen","Lecture · parlez pour interrompre"],
  "前の返事が終わると送信 · Escで取消": ["Sends after this reply · Esc to cancel","回复后发送 · Esc 取消","回覆後送出 · Esc 取消","답변 후 전송 · Esc 취소","Gửi sau câu trả lời · Esc để hủy","Se enviará tras la respuesta · Esc para cancelar","Envio após a resposta · Esc para cancelar","Senden nach der Antwort · Esc zum Abbrechen","Envoi après la réponse · Échap pour annuler"],
  "音声会話を終了": ["End voice chat","结束语音对话","結束語音對話","음성 대화 종료","Kết thúc trò chuyện","Finalizar conversación de voz","Encerrar conversa por voz","Sprachchat beenden","Terminer la conversation"],
  "音声会話を開始": ["Start voice chat","开始语音对话","開始語音對話","음성 대화 시작","Bắt đầu trò chuyện","Iniciar conversación de voz","Iniciar conversa por voz","Sprachchat starten","Démarrer la conversation"],
  "高精度の音声入力を準備してください": ["Set up high-accuracy dictation first","请先设置高精度语音输入","請先設定高精度語音輸入","고정밀 음성 입력을 먼저 설정하세요","Thiết lập nhập giọng nói chính xác trước","Configura el dictado de alta precisión","Configure o ditado de alta precisão","Zuerst präzises Diktieren einrichten","Configurez la dictée haute précision"],
  "返事や音声入力が終わり、入力欄と添付が空のときに開始できます": ["Finish the reply or dictation and clear the draft and attachments first.","请等回复或听写结束并清空草稿和附件。","請等回覆或聽寫結束並清空草稿和附件。","응답과 받아쓰기가 끝나면 초안과 첨부 파일을 비워 주세요.","Chờ trả lời hoặc đọc chính tả xong và xóa nháp cùng tệp đính kèm.","Espera a que termine la respuesta o el dictado y quita el borrador y los adjuntos.","Aguarde a resposta ou o ditado e remova o rascunho e os anexos.","Antwort oder Diktat abwarten und Entwurf und Anhänge entfernen.","Attendez la fin de la réponse ou de la dictée et retirez le brouillon et les pièces jointes."],
  "約{0}〜1.3秒黙ると、聞き取った内容をこの会話のAIに自動送信します。読み上げ中もマイクがオンになり、話しかけると割り込めます。Escで終了します。": [
    "After about {0}–1.3 seconds of silence, the transcript goes to this chat’s AI automatically. The mic stays on during playback so you can interrupt by speaking. Press Esc to end.",
    "停顿约{0}–1.3秒后，转录文字会自动发送给当前对话的 AI。朗读时麦克风开启，说话即可打断。按 Esc 结束。",
    "停頓約{0}–1.3秒後，轉錄文字會自動傳送給此對話的 AI。朗讀時麥克風開啟，說話即可打斷。按 Esc 結束。",
    "약 {0}~1.3초간 멈추면 받아쓴 내용이 이 대화의 AI에게 자동 전송됩니다. 읽는 동안에도 마이크가 켜져 있어 말하면 중단됩니다. Esc로 종료합니다.",
    "Sau khoảng {0}–1,3 giây im lặng, nội dung sẽ tự gửi cho AI. Mic vẫn bật khi đọc để bạn có thể nói xen vào. Nhấn Esc để kết thúc.",
    "Tras unos {0}–1,3 s de silencio, el texto se envía automáticamente a la IA de este chat. El micrófono sigue activo durante la lectura para que puedas interrumpir hablando. Esc para salir.",
    "Após cerca de {0}–1,3 s de silêncio, a transcrição é enviada à IA desta conversa. O microfone fica ligado durante a leitura para você interromper falando. Esc para sair.",
    "Nach etwa {0}–1,3 Sekunden Stille wird der Text automatisch an die KI dieses Chats gesendet. Beim Vorlesen bleibt das Mikrofon an, damit Sie durch Sprechen unterbrechen können. Esc beendet den Sprachchat.",
    "Après environ {0}–1,3 s de silence, le texte est envoyé automatiquement à l’IA de cette conversation. Le micro reste actif pendant la lecture pour que vous puissiez interrompre en parlant. Échap pour quitter."
  ],
})) {
  UI_MESSAGES_EN[key] = en;
  if (typeof UI_TRANSLATIONS !== "undefined") UI_TRANSLATIONS[key] = rest;
}
