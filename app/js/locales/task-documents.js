// English, simplified and traditional Chinese, Korean, Vietnamese, Spanish, Portuguese, German, French.
for (const [key, [en, ...rest]] of Object.entries({
  "本文の一致　{text}": ["Text match · {text}","正文匹配 · {text}","內文符合 · {text}","본문 일치 · {text}","Khớp nội dung · {text}","Coincidencia en el texto · {text}","Trecho encontrado · {text}","Texttreffer · {text}","Extrait correspondant · {text}"],
  "おすすめの資料": ["Suggested documents","推荐文档","推薦文件","추천 문서","Tài liệu đề xuất","Documentos sugeridos","Documentos sugeridos","Empfohlene Dokumente","Documents suggérés"],
  "似たタスクで使用": ["Used in similar tasks","类似任务用过","類似任務用過","유사 작업에 사용","Đã dùng cho việc tương tự","Usado en tareas similares","Usado em tarefas semelhantes","In ähnlichen Aufgaben verwendet","Utilisé pour des tâches similaires"],
  "共通の言葉　{words}": ["Shared terms · {words}","共同词语 · {words}","共同詞語 · {words}","공통 단어 · {words}","Từ chung · {words}","Términos comunes · {words}","Termos comuns · {words}","Gemeinsame Begriffe · {words}","Termes communs · {words}"],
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
