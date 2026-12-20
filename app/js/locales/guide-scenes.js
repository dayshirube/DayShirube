/* Messages for the moving samples and folds in the user guide (features/guide-scenes.js).
 * Columns after English: zh-Hans, zh-Hant, ko, vi, es, pt-BR, de, fr. */
"use strict";

for (const [key, [en, ...rest]] of Object.entries({
  "この画面を開く": ["Open this screen", "打开此页面", "開啟此畫面", "이 화면 열기", "Mở màn hình này", "Abrir esta pantalla", "Abrir esta tela", "Diese Ansicht öffnen", "Ouvrir cet écran"],
  "もう一度見る": ["Watch again", "再看一次", "再看一次", "다시 보기", "Xem lại", "Ver de nuevo", "Ver de novo", "Noch einmal ansehen", "Revoir"],
  "続きを見る": ["Keep watching", "继续观看", "繼續觀看", "이어서 보기", "Xem tiếp", "Seguir viendo", "Continuar vendo", "Weiter ansehen", "Continuer"],
  "くわしく": ["Details", "详情", "詳細", "자세히", "Chi tiết", "Detalles", "Detalhes", "Details", "Détails"],
  "補足（{0}件）": ["Notes ({0})", "补充（{0} 条）", "補充（{0} 則）", "참고({0}개)", "Ghi chú ({0})", "Notas ({0})", "Notas ({0})", "Hinweise ({0})", "Remarques ({0})"],
  "すべて開く": ["Open all", "全部展开", "全部展開", "모두 펼치기", "Mở tất cả", "Abrir todo", "Abrir tudo", "Alle öffnen", "Tout ouvrir"],
  "すべて閉じる": ["Close all", "全部收起", "全部收合", "모두 접기", "Đóng tất cả", "Cerrar todo", "Fechar tudo", "Alle schließen", "Tout fermer"],
  "拡大して見る": ["View larger", "放大查看", "放大檢視", "크게 보기", "Xem lớn hơn", "Ver más grande", "Ver maior", "Vergrößern", "Agrandir"],
  // features/guide-search.js
  "使い方を検索": ["Search the guide", "搜索使用指南", "搜尋使用指南", "사용법 검색", "Tìm trong hướng dẫn", "Buscar en la guía", "Pesquisar no guia", "Anleitung durchsuchen", "Rechercher dans le guide"],
  "{0}件見つかりました": ["{0} found", "找到 {0} 条", "找到 {0} 則", "{0}개 찾음", "Tìm thấy {0}", "Resultados: {0}", "Resultados: {0}", "{0} gefunden", "Résultats : {0}"],
  "「{0}」に近い内容です": ["Close matches for “{0}”", "与“{0}”相近的内容", "與「{0}」相近的內容", "‘{0}’와(과) 비슷한 내용", "Nội dung gần với “{0}”", "Resultados parecidos a «{0}»", "Resultados próximos de “{0}”", "Ähnliche Treffer für „{0}“", "Résultats proches de « {0} »"],
  "「{0}」は見つかりませんでした": ["Nothing found for “{0}”", "未找到“{0}”", "找不到「{0}」", "‘{0}’을(를) 찾지 못했습니다", "Không tìm thấy “{0}”", "No se encontró «{0}»", "Nada encontrado para “{0}”", "Nichts zu „{0}“ gefunden", "Aucun résultat pour « {0} »"],
  "AI に聞く": ["Ask AI", "询问 AI", "詢問 AI", "AI에게 묻기", "Hỏi AI", "Preguntar a la IA", "Perguntar à IA", "KI fragen", "Demander à l’IA"],
  "DayShirube の使い方で「{0}」について教えて": ["How do I use “{0}” in DayShirube?", "请告诉我在 DayShirube 中如何使用“{0}”", "請告訴我在 DayShirube 中如何使用「{0}」", "DayShirube에서 ‘{0}’ 사용법을 알려줘", "Hãy cho tôi biết về “{0}” trong DayShirube", "Explícame «{0}» en DayShirube", "Explique “{0}” no DayShirube", "Erkläre mir „{0}“ in DayShirube", "Explique-moi « {0} » dans DayShirube"],
})) {
  UI_MESSAGES_EN[key] = en;
  if (typeof UI_TRANSLATIONS !== "undefined") UI_TRANSLATIONS[key] = rest;
}
