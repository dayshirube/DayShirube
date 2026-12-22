/* Messages for the "AI's screen" tab beside the chat (js/features/chat-watch.js).
 * Columns after English: zh-Hans, zh-Hant, ko, vi, es, pt-BR, de, fr. */
"use strict";

for (const [key, [en, ...rest]] of Object.entries({
  "AI の画面": ["AI’s screen", "AI 的屏幕", "AI 的畫面", "AI의 화면", "Màn hình của AI", "Pantalla de la IA", "Tela da IA", "Bildschirm der KI", "Écran de l’IA"],
  "AI が見ているアプリやブラウザー": ["The app or browser AI is looking at", "AI 正在查看的应用或浏览器", "AI 正在查看的應用程式或瀏覽器", "AI가 보고 있는 앱이나 브라우저", "Ứng dụng hoặc trình duyệt AI đang xem", "La app o el navegador que mira la IA", "O app ou navegador que a IA está vendo", "Die App oder der Browser, den die KI ansieht", "L’app ou le navigateur que l’IA regarde"],
  "まだ画面はありません": ["Nothing to show yet", "还没有画面", "還沒有畫面", "아직 화면이 없습니다", "Chưa có màn hình nào", "Aún no hay nada que mostrar", "Nada para mostrar ainda", "Noch nichts zu sehen", "Rien à afficher pour l’instant"],
  "AI がアプリやブラウザーを見ると、ここに出ます": ["Apps and browsers appear here when AI looks at them", "AI 查看应用或浏览器时会显示在这里", "AI 查看應用程式或瀏覽器時會顯示在這裡", "AI가 앱이나 브라우저를 보면 여기에 표시됩니다", "Khi AI xem ứng dụng hoặc trình duyệt, chúng sẽ hiện ở đây", "Las apps y navegadores aparecen aquí cuando la IA los mira", "Apps e navegadores aparecem aqui quando a IA os vê", "Apps und Browser erscheinen hier, wenn die KI sie ansieht", "Les apps et navigateurs s’affichent ici quand l’IA les regarde"],
  "これまでの画面": ["Earlier screens", "之前的画面", "先前的畫面", "이전 화면", "Các màn hình trước", "Pantallas anteriores", "Telas anteriores", "Frühere Bildschirme", "Écrans précédents"],
  "最新に戻る": ["Back to latest", "回到最新", "回到最新", "최신으로 돌아가기", "Về mới nhất", "Volver a lo último", "Voltar ao mais recente", "Zurück zum Neuesten", "Revenir au dernier"],
  "表示中": ["Live", "显示中", "顯示中", "표시 중", "Đang hiển thị", "En vivo", "Ao vivo", "Live", "En direct"],
  "{0}前の画面": ["{0} ago", "{0}前的画面", "{0}前的畫面", "{0} 전 화면", "{0} trước", "Hace {0}", "Há {0}", "Vor {0}", "Il y a {0}"],
  "テスト中のブラウザー": ["Browser under test", "测试中的浏览器", "測試中的瀏覽器", "테스트 중인 브라우저", "Trình duyệt đang kiểm thử", "Navegador en prueba", "Navegador em teste", "Browser im Test", "Navigateur en test"],
  "{0} を操作中": ["Working in {0}", "正在操作 {0}", "正在操作 {0}", "{0} 조작 중", "Đang thao tác trên {0}", "Trabajando en {0}", "Trabalhando em {0}", "Arbeitet in {0}", "Travaille dans {0}"],
  "{0} の操作": ["Work in {0}", "{0} 的操作", "{0} 的操作", "{0} 조작", "Thao tác trên {0}", "Acciones en {0}", "Ações em {0}", "Aktionen in {0}", "Actions dans {0}"],
  "画像ファイル": ["Image file", "图片文件", "圖片檔案", "이미지 파일", "Tệp hình ảnh", "Archivo de imagen", "Arquivo de imagem", "Bilddatei", "Fichier image"],
})) {
  UI_MESSAGES_EN[key] = en;
  if (typeof UI_TRANSLATIONS !== "undefined") UI_TRANSLATIONS[key] = rest;
}
