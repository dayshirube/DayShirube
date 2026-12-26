/* Messages for the picture tab beside the chat.
 * Columns after English: zh-Hans, zh-Hant, ko, vi, es, pt-BR, de, fr. */
"use strict";

for (const [key, [en, ...rest]] of Object.entries({
  "画像を横に開く": ["Open image alongside", "在旁边打开图片", "在旁邊開啟圖片", "이미지를 옆에 열기", "Mở ảnh bên cạnh", "Abrir imagen al lado", "Abrir imagem ao lado", "Bild daneben öffnen", "Ouvrir l’image à côté"],
  "画像の比較": ["Compare images", "对比图片", "比較圖片", "이미지 비교", "So sánh ảnh", "Comparar imágenes", "Comparar imagens", "Bilder vergleichen", "Comparer les images"],
  "前の画像": ["Previous", "上一张", "上一張", "이전 이미지", "Ảnh trước", "Anterior", "Anterior", "Vorheriges Bild", "Précédente"],
  "新しい画像": ["New", "新图片", "新圖片", "새 이미지", "Ảnh mới", "Nueva", "Nova", "Neues Bild", "Nouvelle"],
  "枠を消す": ["Clear outline", "清除标框", "清除標框", "테두리 지우기", "Xóa khung", "Quitar marco", "Remover moldura", "Rahmen entfernen", "Effacer le cadre"],
  "赤枠付きで添付": ["Attach with red outline", "附上带红框的图片", "附上帶紅框的圖片", "빨간 테두리와 함께 첨부", "Đính kèm ảnh có khung đỏ", "Adjuntar con marco rojo", "Anexar com moldura vermelha", "Mit rotem Rahmen anhängen", "Joindre avec le cadre rouge"],
  "この AI は画像を読めません": ["This AI cannot read images", "此 AI 无法读取图片", "此 AI 無法讀取圖片", "이 AI는 이미지를 읽을 수 없습니다", "AI này không đọc được ảnh", "Esta IA no puede leer imágenes", "Esta IA não consegue ler imagens", "Diese KI kann keine Bilder lesen", "Cette IA ne peut pas lire les images"],
  "画像をドラッグして範囲を囲みます": ["Drag on the image to outline an area.", "在图片上拖动以框选区域。", "在圖片上拖曳以框選範圍。", "이미지 위를 드래그하여 영역을 표시하세요.", "Kéo trên ảnh để khoanh vùng.", "Arrastra sobre la imagen para marcar una zona.", "Arraste sobre a imagem para marcar uma área.", "Markiere einen Bereich durch Ziehen auf dem Bild.", "Faites glisser sur l’image pour encadrer une zone."],
  "赤枠を付けた画像全体を入力欄に追加します": ["This adds the entire image with the red outline to your draft.", "将整张带红框的图片添加到输入框。", "將整張帶紅框的圖片加入輸入欄。", "빨간 테두리가 표시된 전체 이미지를 입력란에 추가합니다.", "Thêm toàn bộ ảnh có khung đỏ vào bản nháp.", "Se añade al borrador la imagen completa con el marco rojo.", "A imagem inteira com a moldura vermelha será anexada ao rascunho.", "Das ganze Bild mit rotem Rahmen wird dem Entwurf hinzugefügt.", "L’image entière avec le cadre rouge sera ajoutée au brouillon."],
})) {
  UI_MESSAGES_EN[key] = en;
  if (typeof UI_TRANSLATIONS !== "undefined") UI_TRANSLATIONS[key] = rest;
}
