/* Today and short steps. Columns after English: zh-Hans, zh-Hant, ko, vi, es, pt-BR, de, fr. */
"use strict";

for (const [key, [en, ...rest]] of Object.entries({
  "午後を組み直す": ["Replan afternoon","重排下午","重排下午","오후 일정 조정","Xếp lại buổi chiều","Reorganizar la tarde","Replanejar a tarde","Nachmittag neu planen","Replanifier l’après-midi"],
  "変わった仕事だけ選んでください。": ["Only update tasks that changed.","只需调整有变化的任务。","只需調整有變化的工作。","변경된 작업만 선택하세요.","Chỉ cập nhật việc đã thay đổi.","Actualiza solo las tareas que cambiaron.","Atualize só as tarefas que mudaram.","Nur geänderte Aufgaben anpassen.","Modifiez uniquement les tâches qui ont changé."],
  "内容を確認してから反映してください。": ["Review the changes before applying.","请确认后再应用。","請確認後再套用。","적용하기 전에 확인하세요.","Kiểm tra trước khi áp dụng.","Revisa los cambios antes de aplicarlos.","Revise antes de aplicar.","Vor dem Übernehmen prüfen.","Vérifiez avant d’appliquer."],
  "残り（分）": ["Minutes left","剩余分钟","剩餘分鐘","남은 분","Số phút còn lại","Minutos restantes","Minutos restantes","Restminuten","Minutes restantes"],
  "見積なし": ["No estimate","未估时","未估時","예상 시간 없음","Chưa ước tính","Sin estimación","Sem estimativa","Keine Schätzung","Sans estimation"],
  "割り込み・時間の変更": ["Interruptions and schedule changes","临时事项和时间变动","臨時事項與時間變動","돌발 업무와 일정 변경","Việc đột xuất và đổi giờ","Interrupciones y cambios de horario","Interrupções e mudanças de horário","Unterbrechungen und Änderungen","Interruptions et changements d’horaire"],
  "割り込み": ["Interruption","临时事项","臨時事項","돌발 업무","Việc đột xuất","Interrupción","Interrupção","Unterbrechung","Interruption"],
  "急な依頼": ["Urgent request","临时请求","臨時請求","긴급 요청","Yêu cầu gấp","Petición urgente","Pedido urgente","Eilanfrage","Demande urgente"],
  "障害・不具合": ["Incident or bug","故障或缺陷","故障或缺陷","장애 및 오류","Sự cố hoặc lỗi","Incidencia o error","Incidente ou erro","Störung oder Fehler","Incident ou bug"],
  "質問・相談": ["Question or advice","提问或咨询","提問或諮詢","질문 및 상담","Hỏi đáp","Consulta","Dúvida","Rückfrage","Question ou conseil"],
  "急な会議": ["Unplanned meeting","临时会议","臨時會議","긴급 회의","Họp đột xuất","Reunión imprevista","Reunião imprevista","Spontanes Meeting","Réunion imprévue"],
  "会議の変更": ["Meeting change","会议变动","會議變動","회의 변경","Đổi lịch họp","Cambio de reunión","Mudança de reunião","Terminänderung","Réunion déplacée"],
  "勤務時間の変更": ["Work hours changed","工时变动","工時變動","근무 시간 변경","Đổi giờ làm","Cambio de jornada","Mudança de horário","Geänderte Arbeitszeit","Changement d’horaires"],
  "確認・承認": ["Review or approval","确认或审批","確認或核准","확인 및 승인","Xem xét hoặc duyệt","Revisión o aprobación","Revisão ou aprovação","Prüfung oder Freigabe","Vérification ou validation"],
  "記録する分数": ["Minutes to log","记录分钟数","記錄分鐘數","기록할 분","Số phút ghi lại","Minutos a registrar","Minutos a registrar","Minuten erfassen","Minutes à consigner"],
  "空ける時間の開始": ["Block time from","预留开始","保留開始","비울 시간 시작","Để trống từ","Reservar desde","Reservar a partir de","Freihalten ab","Réserver à partir de"],
  "作業終了の上限": ["Stop work by","最晚结束","最晚結束","작업 종료 한도","Dừng làm trước","Terminar antes de","Terminar até","Arbeitsende bis","Fin au plus tard"],
  "分数は記録のみ。空ける時間は予定に追加し、終了の上限は今回だけ使います。": ["Minutes are for the log. Reserved time goes on the schedule. The cutoff applies to this plan only.","分钟数仅作记录。预留时间加入日程，结束上限只用于本次。","分鐘數僅供記錄。保留時間加入行程，結束上限只用於本次。","분은 기록용입니다. 비울 시간은 일정에 추가되고 종료 한도는 이번에만 적용됩니다.","Số phút chỉ để ghi lại. Thời gian giữ chỗ được thêm vào lịch. Giờ dừng chỉ áp dụng lần này.","Los minutos solo se registran. Se añade la reserva al calendario. El límite solo vale para este plan.","Os minutos são só para registro. A reserva entra na agenda. O limite vale só para este plano.","Minuten werden nur protokolliert. Reservierte Zeit kommt in den Plan. Das Zeitlimit gilt nur diesmal.","Les minutes sont consignées. Le créneau réservé est ajouté au planning. La limite vaut uniquement cette fois."],
  "予定あり": ["Busy","忙碌","忙碌","일정 있음","Bận","Ocupado","Ocupado","Belegt","Occupé"],
  "前提課題の完了待ち": ["Waiting for prerequisites","等待前置任务","等待前置工作","선행 작업 대기","Chờ việc trước","Pendiente de requisitos","Aguardando pré-requisitos","Wartet auf Vorarbeiten","En attente des prérequis"],
  "期限に注意": ["Deadline at risk","期限有风险","期限有風險","기한 주의","Có thể trễ hạn","Plazo en riesgo","Prazo em risco","Frist gefährdet","Échéance à risque"],
  "これからの予定": ["Remaining schedule","接下来的安排","接下來的安排","남은 일정","Lịch còn lại","Agenda restante","Agenda restante","Restlicher Zeitplan","Reste du planning"],
  "置ける作業はありません": ["No tasks fit.","没有合适的任务","沒有合適的工作","배치할 작업 없음","Không có việc phù hợp","No cabe ninguna tarea","Nenhuma tarefa cabe","Keine Aufgabe passt","Aucune tâche ne convient"],
  "完了まで": ["To finish","到完成","至完成","완료까지","Đến khi xong","Para terminar","Para concluir","Bis zum Abschluss","Pour finir"],
  "途中まで": ["Make a start","先做一部分","先做一部分","일부 진행","Làm một phần","Avanzar","Avançar","Teilschritt","Avancer"],
  "{0}で区切る": ["Stop at {0}","{0}暂停","{0}暫停","{0}에 멈추기","Dừng lúc {0}","Parar a las {0}","Parar às {0}","Bis {0}","Arrêt à {0}"],
  "今できる一手がありません": ["No next step fits right now.","目前没有合适的下一步","目前沒有合適的下一步","지금 가능한 단계 없음","Chưa có bước phù hợp","No hay pasos que encajen","Nenhum passo disponível","Kein passender Schritt","Aucune étape adaptée"]
})) {
  UI_MESSAGES_EN[key] = en;
  if (typeof UI_TRANSLATIONS !== "undefined") UI_TRANSLATIONS[key] = rest;
}
