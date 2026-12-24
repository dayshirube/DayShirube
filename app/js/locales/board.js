/* Messages for the board (js/views/board.js).
 * Columns after English: zh-Hans, zh-Hant, ko, vi, es, pt-BR, de, fr. */
"use strict";

for (const [key, [en, ...rest]] of Object.entries({
  "次にやる": ["Up next", "接下来做", "接下來做", "다음에 할 일", "Làm tiếp theo", "A continuación", "A seguir", "Als Nächstes", "À faire ensuite"],
  "{0}実績": ["{0}Achievements", "{0}成果", "{0}成果", "{0}성과", "{0}Thành quả", "{0}Logros", "{0}Conquistas", "{0}Erreichtes", "{0}Réalisations"],
  "ほか": ["More", "其他", "其他", "그 외", "Khác", "Más", "Mais", "Weitere", "Autres"],
  "しばらく動いていない": ["No recent activity", "近期无进展", "近期無進展", "한동안 진행 없음", "Lâu chưa có tiến triển", "Sin actividad reciente", "Sem atividade recente", "Länger nicht bearbeitet", "Sans activité récente"],
  "登録なし": ["Unplanned", "计划外", "計畫外", "등록 없이", "Ngoài kế hoạch", "No planificado", "Não planejado", "Ungeplant", "Non planifié"],
  "タスクに登録せずにやった仕事": ["Work done without registering a task first", "未登记任务就完成的工作", "未登錄任務就完成的工作", "작업으로 등록하지 않고 한 일", "Việc đã làm mà không đăng ký trước", "Trabajo hecho sin registrar antes una tarea", "Trabalho feito sem registrar uma tarefa antes", "Arbeit, die vorher nicht als Aufgabe angelegt war", "Travail fait sans tâche enregistrée au préalable"],
  "それより前": ["Earlier", "更早", "更早", "그 이전", "Trước đó", "Anteriores", "Anteriores", "Früher", "Plus ancien"],
  "「次にやる」に入れる": ["Add to Up next", "加入“接下来做”", "加入「接下來做」", "‘다음에 할 일’에 추가", "Thêm vào Làm tiếp theo", "Añadir a A continuación", "Adicionar a A seguir", "Zu „Als Nächstes“ hinzufügen", "Ajouter à « À faire ensuite »"],
  "「次にやる」に選べるのは{count}件までです。先に1件をバックログへ戻してください": ["You can pick up to {count} tasks for Up next. Move one back to the backlog first", "“接下来做”最多可选 {count} 项。请先将一项移回待办池", "「接下來做」最多可選 {count} 項。請先將一項移回待辦清單", "‘다음에 할 일’은 {count}건까지 고를 수 있습니다. 먼저 1건을 백로그로 돌려놓으세요", "Chỉ chọn được tối đa {count} việc cho Làm tiếp theo. Hãy chuyển một việc về danh sách tồn đọng trước", "Puedes elegir hasta {count} tareas para A continuación. Devuelve una a pendientes primero", "Você pode escolher até {count} tarefas para A seguir. Devolva uma ao backlog primeiro", "Für „Als Nächstes“ sind höchstens {count} Aufgaben möglich. Verschiebe zuerst eine zurück ins Backlog", "Vous pouvez choisir jusqu’à {count} tâches pour « À faire ensuite ». Remettez-en d’abord une dans le backlog"],
  "期限が近いタスクは「次にやる」に出ます": ["Tasks due soon stay in Up next", "临近截止的任务会显示在“接下来做”", "即將到期的任務會顯示在「接下來做」", "마감이 가까운 작업은 ‘다음에 할 일’에 표시됩니다", "Việc sắp đến hạn luôn nằm trong Làm tiếp theo", "Las tareas próximas a vencer permanecen en A continuación", "Tarefas com prazo próximo ficam em A seguir", "Bald fällige Aufgaben bleiben in „Als Nächstes“", "Les tâches bientôt dues restent dans « À faire ensuite »"],
  "AI が作業中": ["Working", "AI 工作中", "AI 工作中", "AI 작업 중", "AI đang làm", "IA trabajando", "IA trabalhando", "KI arbeitet", "IA au travail"],
  "カードのない会話": ["Chats without a card", "没有卡片的对话", "沒有卡片的對話", "카드가 없는 대화", "Cuộc trò chuyện không có thẻ", "Chats sin tarjeta", "Conversas sem cartão", "Chats ohne Karte", "Discussions sans carte"],
})) {
  UI_MESSAGES_EN[key] = en;
  if (typeof UI_TRANSLATIONS !== "undefined") UI_TRANSLATIONS[key] = rest;
}
