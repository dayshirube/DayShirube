/* Messages for the AI's work on a screen shown to the person (js/core/act-show.js) and for a guide that names a missing screen.
 * Columns after English: zh-Hans, zh-Hant, ko, vi, es, pt-BR, de, fr. */
"use strict";

for (const [key, [en, ...rest]] of Object.entries({
  "AI が入れた内容": ["Filled in by AI", "AI 填写的内容", "AI 填寫的內容", "AI가 입력한 내용", "Nội dung AI đã nhập", "Rellenado por la IA", "Preenchido pela IA", "Von der KI ausgefüllt", "Rempli par l’IA"],
  "ここを入れました": ["Filled in here", "已填写此处", "已填寫此處", "여기를 입력했습니다", "Đã nhập ở đây", "Se ha rellenado aquí", "Preenchido aqui", "Hier ausgefüllt", "Rempli ici"],
  "合っていれば、ここを押してください。AI は押しません。": ["If this is right, press here. AI will not press it.", "确认无误后，请按这里。AI 不会代按。", "確認無誤後，請按這裡。AI 不會代按。", "맞으면 여기를 누르세요. AI는 누르지 않습니다.", "Nếu đúng, hãy nhấn vào đây. AI sẽ không nhấn.", "Si es correcto, pulsa aquí. La IA no lo pulsará.", "Se estiver certo, pressione aqui. A IA não pressiona.", "Wenn alles stimmt, hier drücken. Die KI drückt nicht.", "Si tout est correct, appuyez ici. L’IA n’appuie pas."],
  "（空）": ["(empty)", "（空）", "（空）", "(비어 있음)", "(trống)", "(vacío)", "(vazio)", "(leer)", "(vide)"],
  "案内の画面「{name}」が見つかりません。画面名が違うか、パックがオフです。": ["The guide's screen “{name}” was not found. The name is wrong, or the pack is off.", "找不到引导的屏幕“{name}”。名称有误，或扩展包已关闭。", "找不到引導的螢幕「{name}」。名稱有誤，或套件已關閉。", "안내할 화면 ‘{name}’을(를) 찾을 수 없습니다. 이름이 다르거나 팩이 꺼져 있습니다.", "Không tìm thấy màn hình “{name}” của hướng dẫn. Tên sai hoặc gói đang tắt.", "No se encontró la pantalla «{name}» de la guía. El nombre es incorrecto o el paquete está desactivado.", "A tela “{name}” do guia não foi encontrada. O nome está errado ou o pacote está desativado.", "Die Ansicht „{name}“ der Anleitung wurde nicht gefunden. Der Name ist falsch oder das Paket ist aus.", "L’écran « {name} » du guide est introuvable. Le nom est erroné ou le pack est désactivé."],
})) {
  UI_MESSAGES_EN[key] = en;
  if (typeof UI_TRANSLATIONS !== "undefined") UI_TRANSLATIONS[key] = rest;
}
