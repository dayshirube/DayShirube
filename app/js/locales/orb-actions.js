// Shared by the desktop and mobile screen launchers.
for (const [key, [en, ...rest]] of Object.entries({
  "画面の一部を選ぶ": ["Select part of the screen", "选择屏幕区域", "選取畫面區域", "화면 일부 선택", "Chọn một phần màn hình", "Seleccionar parte de la pantalla", "Selecionar parte da tela", "Bildschirmbereich auswählen", "Choisir une partie de l’écran"],
  "質問したい項目を選んでください": ["Select an item to ask about", "请选择要提问的项目", "請選擇要詢問的項目", "질문할 항목을 선택하세요", "Chọn mục bạn muốn hỏi", "Selecciona el elemento de tu pregunta", "Escolha o item sobre o qual quer perguntar", "Wähle aus, wozu du eine Frage hast", "Choisissez l’élément qui vous intéresse"],
  "「{0}」は何ですか？": ["What is “{0}”?", "“{0}”是什么？", "「{0}」是什麼？", "‘{0}’은 무엇인가요?", "“{0}” là gì?", "¿Qué es «{0}»?", "O que é “{0}”?", "Was ist „{0}“?", "Qu’est-ce que « {0} » ?"],
  "{0}（左から{1}%、上から{2}%）": ["{0} ({1}% from the left, {2}% from the top)", "{0}（距左侧{1}%，距顶部{2}%）", "{0}（距左側{1}%，距頂端{2}%）", "{0}(왼쪽에서 {1}%, 위에서 {2}%)", "{0} (từ trái {1}%, từ trên {2}%)", "{0} ({1}% desde la izquierda, {2}% desde arriba)", "{0} ({1}% da esquerda, {2}% do topo)", "{0} ({1}% von links, {2}% von oben)", "{0} ({1}% depuis la gauche, {2}% depuis le haut)"],
  "この項目は選べません": ["You can’t select this item", "无法选择此项", "無法選取此項", "이 항목은 선택할 수 없습니다", "Không thể chọn mục này", "No se puede seleccionar este elemento", "Não é possível selecionar este item", "Dieses Element kann nicht ausgewählt werden", "Cet élément ne peut pas être sélectionné"],
  "キーボードの音声入力をお使いください": ["Use dictation on your keyboard", "请使用键盘语音输入", "請使用鍵盤的語音輸入", "키보드 음성 입력을 사용하세요", "Hãy dùng nhập liệu bằng giọng nói trên bàn phím", "Usa el dictado del teclado", "Use o ditado do teclado", "Nutze die Diktierfunktion der Tastatur", "Utilisez la dictée du clavier"],
})) {
  UI_MESSAGES_EN[key] = en;
  UI_TRANSLATIONS[key] = rest;
}
