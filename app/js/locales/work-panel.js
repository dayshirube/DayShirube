/* Messages for the right edge panel (features/work-panel.js). Columns after English: zh-Hans, zh-Hant, ko, vi, es, pt-BR, de, fr. */
"use strict";

for (const [key, [en, ...rest]] of Object.entries({
  "動いている処理": ["Running now", "正在运行", "正在執行", "실행 중인 작업", "Đang chạy", "En curso", "Em execução", "Läuft gerade", "En cours"],
  "今日終わった会話": ["Finished today", "今天结束的对话", "今天結束的對話", "오늘 끝난 대화", "Đã xong hôm nay", "Terminadas hoy", "Concluídas hoje", "Heute beendet", "Terminées aujourd’hui"],
  "定時の AI": ["Scheduled AI", "定时 AI", "定時 AI", "예약된 AI", "AI theo lịch", "IA programada", "IA agendada", "Geplante KI", "IA planifiée"],
  "空いた枠の作業": ["Spare quota work", "剩余额度任务", "剩餘額度工作", "여유 한도 작업", "Việc dùng hạn mức dư", "Trabajo con cuota sobrante", "Trabalho com cota restante", "Arbeit mit freiem Kontingent", "Travail sur quota restant"],
  "止める？": ["Stop it?", "确定停止？", "確定停止？", "중지할까요?", "Dừng nhé?", "¿Detener?", "Parar?", "Stoppen?", "Arrêter ?"],
  "止めています…": ["Stopping…", "正在停止…", "正在停止…", "중지하는 중…", "Đang dừng…", "Deteniendo…", "Parando…", "Wird gestoppt…", "Arrêt en cours…"],
  "途中で終了": ["Ended early", "中途结束", "中途結束", "도중에 종료됨", "Kết thúc giữa chừng", "Interrumpida", "Interrompida", "Vorzeitig beendet", "Interrompue"],
  "すべての履歴": ["All history", "全部历史", "全部歷史", "전체 기록", "Toàn bộ lịch sử", "Todo el historial", "Todo o histórico", "Gesamter Verlauf", "Tout l’historique"],
  "処理の一覧を読み込めませんでした": ["Could not load what is running", "无法读取运行列表", "無法讀取執行清單", "실행 목록을 불러오지 못했습니다", "Không tải được danh sách đang chạy", "No se pudo cargar la lista", "Não foi possível carregar a lista", "Die Liste konnte nicht geladen werden", "Impossible de charger la liste"],
  "操作履歴": ["Recent changes", "操作历史", "操作歷史", "작업 기록", "Lịch sử thao tác", "Cambios recientes", "Alterações recentes", "Letzte Änderungen", "Modifications récentes"],
  "AI が操作": ["By AI", "由 AI 操作", "由 AI 操作", "AI가 조작", "AI thao tác", "Hecho por la IA", "Feito pela IA", "Von der KI", "Par l’IA"],
  "戻しました": ["Undone", "已撤销", "已復原", "되돌렸습니다", "Đã hoàn tác", "Deshecho", "Desfeito", "Rückgängig gemacht", "Annulé"],
  "タイトルを変更": ["Changed the title", "更改了标题", "變更了標題", "제목 변경", "Đổi tiêu đề", "Título cambiado", "Título alterado", "Titel geändert", "Titre modifié"],
  "次の一手を変更": ["Changed the next step", "更改了下一步", "變更了下一步", "다음 단계 변경", "Đổi bước tiếp theo", "Siguiente paso cambiado", "Próximo passo alterado", "Nächster Schritt geändert", "Prochaine étape modifiée"],
  "待ちの内容を変更": ["Changed what it waits for", "更改了等待内容", "變更了等待內容", "대기 내용 변경", "Đổi nội dung chờ", "Espera cambiada", "Espera alterada", "Wartegrund geändert", "Attente modifiée"],
  "期限の種類を変更": ["Changed the kind of due date", "更改了期限类型", "變更了期限類型", "기한 종류 변경", "Đổi loại hạn", "Tipo de fecha cambiado", "Tipo de prazo alterado", "Art der Frist geändert", "Type d’échéance modifié"],
  "タスクを変更": ["Changed the task", "更改了任务", "變更了任務", "작업 변경", "Đổi công việc", "Tarea cambiada", "Tarefa alterada", "Aufgabe geändert", "Tâche modifiée"],
  "タスクを足した": ["Added", "已添加", "已新增", "추가함", "Đã thêm", "Añadida", "Adicionada", "Hinzugefügt", "Ajoutée"],
  "催促を記録": ["Logged a reminder", "记录了催促", "記錄了催促", "독촉 기록", "Ghi lần nhắc", "Recordatorio registrado", "Cobrança registrada", "Erinnerung notiert", "Relance notée"],
  "作業を開始": ["Started work", "开始工作", "開始工作", "작업 시작", "Bắt đầu làm", "Trabajo iniciado", "Trabalho iniciado", "Arbeit begonnen", "Travail commencé"],
  "作業を記録": ["Logged work", "记录了工作", "記錄了工作", "작업 내용 기록", "Ghi công việc", "Trabajo registrado", "Trabalho registrado", "Arbeit notiert", "Travail noté"],
  "期限超過を振り分け（{0}件）": ["Sorted overdue tasks ({0})", "处理了逾期任务（{0} 项）", "處理了逾期任務（{0} 項）", "기한 지난 작업 정리({0}건)", "Xử lý việc quá hạn ({0})", "Tareas vencidas ordenadas ({0})", "Tarefas atrasadas triadas ({0})", "Überfälliges sortiert ({0})", "Retards triés ({0})"],
  "下書きを計画として確定": ["Confirmed the draft plan", "确认了草稿计划", "確認了草稿計畫", "초안을 계획으로 확정", "Chốt bản nháp kế hoạch", "Borrador confirmado", "Rascunho confirmado", "Entwurf bestätigt", "Brouillon confirmé"],
  "時間割を変更": ["Changed the timetable", "更改了时间表", "變更了時間表", "시간표 변경", "Đổi thời gian biểu", "Horario cambiado", "Horário alterado", "Zeitplan geändert", "Emploi du temps modifié"],
  "期限 {0} → {1}": ["Due {0} → {1}", "期限 {0} → {1}", "期限 {0} → {1}", "기한 {0} → {1}", "Hạn {0} → {1}", "Fecha {0} → {1}", "Prazo {0} → {1}", "Fällig {0} → {1}", "Échéance {0} → {1}"],
  "優先度 {0} → {1}": ["Priority {0} → {1}", "优先级 {0} → {1}", "優先順序 {0} → {1}", "우선순위 {0} → {1}", "Ưu tiên {0} → {1}", "Prioridad {0} → {1}", "Prioridade {0} → {1}", "Priorität {0} → {1}", "Priorité {0} → {1}"],
  "見積 {0} → {1}": ["Estimate {0} → {1}", "估时 {0} → {1}", "估時 {0} → {1}", "예상 {0} → {1}", "Ước tính {0} → {1}", "Estimación {0} → {1}", "Estimativa {0} → {1}", "Schätzung {0} → {1}", "Estimation {0} → {1}"],
  "{0} の計画": ["Plan for {0}", "{0} 的计划", "{0} 的計畫", "{0} 계획", "Kế hoạch {0}", "Plan del {0}", "Plano de {0}", "Plan für {0}", "Plan du {0}"],
  "タスク {0}件に記録": ["Logged to {0} tasks", "记录到 {0} 项任务", "記錄到 {0} 項任務", "작업 {0}건에 기록", "Ghi vào {0} việc", "Registrado en {0} tareas", "Registrado em {0} tarefas", "In {0} Aufgaben notiert", "Noté dans {0} tâches"],
  "{0} に記録": ["Logged to {0}", "记录到 {0}", "記錄到 {0}", "{0}에 기록", "Ghi vào {0}", "Registrado en {0}", "Registrado em {0}", "In {0} notiert", "Noté dans {0}"],
  "決定 {0}件": ["Decisions: {0}", "决定 {0} 项", "決定 {0} 項", "결정 {0}건", "Quyết định: {0}", "Decisiones: {0}", "Decisões: {0}", "Entscheidungen: {0}", "Décisions : {0}"],
  "許可 {0}件": ["Approvals: {0}", "授权 {0} 次", "授權 {0} 次", "승인 {0}건", "Cho phép: {0}", "Permisos: {0}", "Permissões: {0}", "Freigaben: {0}", "Autorisations : {0}"],
})) {
  UI_MESSAGES_EN[key] = en;
  if (typeof UI_TRANSLATIONS !== "undefined") UI_TRANSLATIONS[key] = rest;
}
