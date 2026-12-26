// English, simplified and traditional Chinese, Korean, Vietnamese, Spanish, Portuguese, German, French.
for (const [key, [en, ...rest]] of Object.entries({
  "関連資料": ["Related documents","相关文档","相關文件","관련 문서","Tài liệu liên quan","Documentos relacionados","Documentos relacionados","Zugehörige Dokumente","Documents associés"],
  "関連タスク": ["Related tasks","相关任务","相關任務","관련 작업","Công việc liên quan","Tareas relacionadas","Tarefas relacionadas","Zugehörige Aufgaben","Tâches associées"],
  "関連タスクはありません": ["No related tasks","没有相关任务","沒有相關任務","관련 작업 없음","Không có công việc liên quan","No hay tareas relacionadas","Nenhuma tarefa relacionada","Keine zugehörigen Aufgaben","Aucune tâche associée"],
  "資料を固定": ["Pin","固定","釘選","고정","Ghim","Fijar","Fixar","Anheften","Épingler"],
  "固定を解除": ["Unpin","取消固定","取消釘選","고정 해제","Bỏ ghim","Desfijar","Desafixar","Loslösen","Détacher"],
  "固定済み": ["Pinned","已固定","已釘選","고정됨","Đã ghim","Fijado","Fixado","Angeheftet","Épinglé"],
  "資料を隠す": ["Hide","隐藏","隱藏","숨기기","Ẩn","Ocultar","Ocultar","Ausblenden","Masquer"],
  "再表示": ["Show again","重新显示","重新顯示","다시 표시","Hiện lại","Volver a mostrar","Mostrar novamente","Wieder anzeigen","Réafficher"],
  "成果物": ["Output","成果","成果","결과물","Sản phẩm","Resultado","Resultado","Ergebnis","Livrable"],
  "参照履歴": ["Recently opened","浏览记录","瀏覽記錄","열람 기록","Đã mở","Consultado","Consultado","Zuletzt geöffnet","Consulté"],
  "親タスク": ["Parent task","父任务","上層任務","상위 작업","Công việc cha","Tarea principal","Tarefa principal","Übergeordnete Aufgabe","Tâche parente"]
})) {
  UI_MESSAGES_EN[key] ??= en;
  UI_TRANSLATIONS[key] ??= rest;
}
