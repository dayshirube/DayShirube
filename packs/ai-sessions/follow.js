/* Drafts never submit. Automatic requests require a separate, single-use reservation. */
(() => {
  "use strict";
  const {t: tr, esc} = DSUI;
  // English, zh-Hans, zh-Hant, ko, vi, es, pt-BR, de, fr.
  for (const [key, [en, ...rest]] of Object.entries({
    "次の指示を秘書に任せる": ["Let the secretary decide", "让秘书决定下一条指令", "讓秘書決定下一條指令", "다음 지시를 비서에게 맡기기", "Để trợ lý quyết định chỉ dẫn tiếp theo", "Delegar la siguiente instrucción al asistente", "Delegar a próxima instrução ao assistente", "Nächste Anweisung der Assistenz überlassen", "Confier la prochaine instruction à l’assistant"],
    "秘書が次の指示を検討中": ["Considering the next instruction", "秘书正在考虑下一条指令", "秘書正在考慮下一條指令", "비서가 다음 지시를 검토 중입니다", "Trợ lý đang cân nhắc chỉ dẫn tiếp theo", "El asistente está evaluando la siguiente instrucción", "O assistente está avaliando a próxima instrução", "Die Assistenz prüft die nächste Anweisung", "L’assistant étudie la prochaine instruction"],
    "秘書が選んだ理由": ["Why the secretary chose this", "秘书选择的理由", "秘書選擇的理由", "비서가 선택한 이유", "Lý do trợ lý chọn", "Motivo de la elección del asistente", "Motivo da escolha do assistente", "Grund für die Wahl der Assistenz", "Raison du choix de l’assistant"],
    "秘書からの依頼": ["Request from the secretary", "秘书的请求", "秘書的請求", "비서의 요청", "Yêu cầu từ trợ lý", "Solicitud del asistente", "Pedido do assistente", "Anfrage der Assistenz", "Demande de l’assistant"],
    "追加の依頼は不要と判断しました": ["The secretary found no need for another request", "秘书认为无需追加请求", "秘書認為無需追加請求", "비서가 추가 요청이 필요 없다고 판단했습니다", "Trợ lý nhận thấy không cần yêu cầu thêm", "El asistente no considera necesaria otra solicitud", "O assistente concluiu que não é preciso outro pedido", "Die Assistenz hält keine weitere Anfrage für nötig", "L’assistant estime qu’aucune relance n’est nécessaire"],
    "指示を作れませんでした。元の報告を確認してください": ["Could not prepare an instruction. Review the original result.", "未能生成指令。请查看原始报告。", "未能生成指令。請檢視原始報告。", "지시를 만들지 못했습니다. 원래 보고를 확인하세요.", "Không thể tạo chỉ dẫn. Hãy xem lại báo cáo ban đầu.", "No se pudo preparar la instrucción. Revisa el informe original.", "Não foi possível criar a instrução. Confira o relatório original.", "Anweisung konnte nicht erstellt werden. Prüfen Sie den ursprünglichen Bericht.", "Impossible de préparer l’instruction. Vérifiez le rapport initial."],
    "定額プランの利用枠を判断に1回、返信に最大1回使います。指示文は再確認なしで送り、変更や承認は行いません。": ["Uses your plan once to decide and at most once to reply. The instruction is sent without another confirmation. No changes or approvals.", "判断会使用 1 次订阅额度，回复最多再用 1 次。指令会直接发送，不再确认。不会更改或批准任何内容。", "判斷會使用 1 次訂閱額度，回覆最多再用 1 次。指令會直接傳送，不再確認。不會更改或批准任何內容。", "판단에 구독 한도를 1회, 답변에 최대 1회 사용합니다. 추가 확인 없이 지시를 보냅니다. 변경하거나 승인하지 않습니다.", "Dùng hạn mức thuê bao 1 lần để quyết định và tối đa 1 lần để trả lời. Chỉ dẫn được gửi mà không hỏi lại. Không thay đổi hay phê duyệt gì.", "Se utiliza la cuota de tu plan una vez para decidir y como máximo otra para responder. La instrucción se envía sin volver a pedir confirmación. No se modifica ni aprueba nada.", "Usa a cota do plano uma vez para decidir e no máximo mais uma para responder. A instrução é enviada sem nova confirmação. Nada é alterado nem aprovado.", "Das Abo-Kontingent wird einmal für die Entscheidung und höchstens einmal für die Antwort genutzt. Die Anweisung wird ohne erneute Bestätigung gesendet. Es wird nichts geändert oder genehmigt.", "Le quota de l’abonnement est utilisé une fois pour décider et au plus une fois pour répondre. L’instruction est envoyée sans nouvelle confirmation. Rien n’est modifié ni approuvé."],
    "次の依頼案": ["Suggested follow-up", "建议的后续请求", "建議的後續請求", "다음 요청 제안", "Yêu cầu tiếp theo được đề xuất", "Siguiente solicitud sugerida", "Sugestão de próximo pedido", "Vorgeschlagene Folgeanfrage", "Suggestion de relance"],
    "返信欄に入れる": ["Insert into reply", "填入回复框", "填入回覆框", "답변란에 넣기", "Chèn vào ô trả lời", "Insertar en la respuesta", "Inserir na resposta", "Ins Antwortfeld einfügen", "Insérer dans la réponse"],
    "完了後に一度だけ": ["Once after completion", "完成后仅一次", "完成後僅一次", "완료 후 한 번만", "Chỉ một lần sau khi hoàn tất", "Solo una vez al terminar", "Apenas uma vez após concluir", "Einmal nach Abschluss", "Une seule fois à la fin"],
    "抜けを点検": ["Check for gaps", "检查遗漏", "檢查遺漏", "누락 확인", "Kiểm tra thiếu sót", "Buscar omisiones", "Verificar omissões", "Auf Lücken prüfen", "Vérifier les oublis"],
    "次の仕事を準備": ["Prepare the next step", "准备下一项工作", "準備下一項工作", "다음 작업 준비", "Chuẩn bị việc tiếp theo", "Preparar la siguiente tarea", "Preparar a próxima tarefa", "Nächste Aufgabe vorbereiten", "Préparer la tâche suivante"],
    "追加依頼を予約済み": ["Scheduled", "已预约", "已預約", "예약됨", "Đã lên lịch", "Programado", "Agendado", "Eingeplant", "Planifié"],
    "追加の返事を作成中": ["Preparing the follow-up", "正在撰写后续回复", "正在撰寫後續回覆", "추가 답변 작성 중", "Đang soạn câu trả lời tiếp theo", "Preparando otra respuesta", "Preparando resposta adicional", "Weitere Antwort wird erstellt", "Préparation d’une réponse complémentaire"],
    "完了後に同じAIへ1回だけ送ります。定額プランの利用枠を使い、返事だけを作成します。": ["Send once to the same AI after completion. Uses your plan allowance for a text-only reply.", "完成后仅向同一 AI 发送一次。使用订阅额度，只生成回复。", "完成後僅向同一 AI 傳送一次。使用訂閱額度，只生成回覆。", "완료 후 같은 AI에 한 번만 보냅니다. 구독 한도를 사용해 답변만 작성합니다.", "Chỉ gửi một lần cho cùng AI sau khi hoàn tất. Dùng hạn mức thuê bao để chỉ tạo câu trả lời.", "Se envía una sola vez a la misma IA al terminar. Usa la cuota de tu plan solo para redactar la respuesta.", "Envia uma única vez à mesma IA após a conclusão. Usa a cota do plano apenas para gerar a resposta.", "Nach Abschluss einmal an dieselbe KI senden. Das Abo-Kontingent wird nur für die Antwort genutzt.", "Envoi unique à la même IA une fois le travail terminé. Le quota de l’abonnement sert uniquement à rédiger la réponse."],
    "失敗・判断待ち・決定との食い違いがあるときは中止します。": ["Stops on failure, a pending decision or a possible conflict.", "遇到失败、待决定事项或与决定冲突时会停止。", "遇到失敗、待決定事項或與決定衝突時會停止。", "실패하거나 판단을 기다리거나 결정과 충돌하면 중지합니다.", "Dừng nếu thất bại, đang chờ quyết định hoặc có mâu thuẫn với quyết định.", "Se detiene si hay un fallo, una decisión pendiente o un conflicto con una decisión.", "Interrompe em caso de falha, decisão pendente ou conflito com uma decisão.", "Bei Fehlern, ausstehenden Entscheidungen oder Widersprüchen zu Beschlüssen wird abgebrochen.", "Arrêt en cas d’échec, de décision en attente ou de contradiction avec une décision."],
    "予約できませんでした。状況を確認してください。": ["Could not schedule. Check the current status.", "未能预约。请检查当前状态。", "未能預約。請檢查目前狀態。", "예약할 수 없습니다. 상태를 확인하세요.", "Không thể lên lịch. Kiểm tra trạng thái.", "No se pudo programar. Revisa el estado.", "Não foi possível agendar. Verifique o status.", "Planung fehlgeschlagen. Prüfen Sie den Status.", "Planification impossible. Vérifiez l’état."],
    "追加依頼を見送りました": ["Follow-up skipped", "已跳过后续请求", "已跳過後續請求", "추가 요청을 건너뛰었습니다", "Đã bỏ qua yêu cầu tiếp theo", "Se omitió la solicitud adicional", "Pedido adicional ignorado", "Folgeanfrage übersprungen", "Relance ignorée"],
    "定額ログインを確認できません": ["Could not verify a subscription", "无法确认订阅登录状态", "無法確認訂閱登入狀態", "구독 계정 로그인을 확인할 수 없습니다", "Không xác minh được đăng nhập thuê bao", "No se pudo verificar el acceso con suscripción", "Não foi possível confirmar o acesso por assinatura", "Anmeldung mit Abo konnte nicht bestätigt werden", "Impossible de vérifier la connexion avec abonnement"],
    "会話やタスクが変わりました": ["The conversation or task changed", "对话或任务已更改", "對話或任務已更改", "대화 또는 작업이 변경되었습니다", "Cuộc trò chuyện hoặc công việc đã thay đổi", "Cambió la conversación o la tarea", "A conversa ou a tarefa mudou", "Chat oder Aufgabe wurde geändert", "La discussion ou la tâche a changé"],
    "元の報告を確認してください": ["Check the original result", "请查看原始报告", "請檢視原始報告", "원래 보고를 확인하세요", "Xem lại báo cáo ban đầu", "Revisa el informe original", "Confira o relatório original", "Ursprünglichen Bericht prüfen", "Vérifiez le rapport initial"],
    "決定や対象を確認してください": ["Check the decisions and scope", "请检查决定和对象", "請檢查決定和對象", "결정과 대상을 확인하세요", "Kiểm tra quyết định và đối tượng", "Revisa las decisiones y el alcance", "Confira as decisões e o escopo", "Entscheidungen und Umfang prüfen", "Vérifiez les décisions et le périmètre"],
    "追加の依頼を開始できませんでした": ["Could not start the follow-up", "未能启动后续请求", "未能啟動後續請求", "추가 요청을 시작하지 못했습니다", "Không thể bắt đầu yêu cầu tiếp theo", "No se pudo iniciar la solicitud adicional", "Não foi possível iniciar o pedido adicional", "Folgeanfrage konnte nicht gestartet werden", "Impossible de lancer la relance"],
    "追加の依頼の前の報告": ["Original result before the follow-up", "追加请求前的报告", "追加請求前的報告", "추가 요청 전 보고", "Báo cáo trước yêu cầu tiếp theo", "Informe previo a la solicitud adicional", "Relatório anterior ao pedido adicional", "Bericht vor der Folgeanfrage", "Rapport avant la relance"],
    "予約する": ["Schedule", "预约", "預約", "예약하기", "Lên lịch", "Programar", "Agendar", "Einplanen", "Planifier"],
    "追加依頼の予約を取り消す": ["Cancel follow-up", "取消预约", "取消預約", "예약 취소", "Hủy lịch", "Cancelar programación", "Cancelar agendamento", "Planung aufheben", "Annuler la planification"],
    "追加依頼の予約を取り消しました": ["Canceled", "已取消", "已取消", "취소됨", "Đã hủy", "Cancelado", "Cancelado", "Abgebrochen", "Annulé"],
    "決定 {id} と今回の作業を照合し、食い違う箇所と修正案を示してください。まだ変更しないでください。": ["Compare decision {id} with this work. Identify discrepancies and propose a fix without changing anything.", "请根据决定 {id} 核对本次工作，指出不一致之处并提出修正建议。暂不更改。", "請根據決定 {id} 核對本次工作，指出不一致之處並提出修正建議。暫不更改。", "결정 {id}와 이번 작업을 대조해 불일치와 수정안을 제시하세요. 아직 변경하지 마세요.", "Đối chiếu công việc này với quyết định {id}. Nêu điểm mâu thuẫn và cách sửa. Chưa thay đổi gì.", "Compara este trabajo con la decisión {id}. Indica discrepancias y propón correcciones. No cambies nada aún.", "Compare este trabalho com a decisão {id}. Aponte divergências e sugira correções. Não altere nada ainda.", "Vergleiche diese Arbeit mit Entscheidung {id}. Zeige Abweichungen und schlage Korrekturen vor. Ändere noch nichts.", "Compare ce travail à la décision {id}. Signale les écarts et propose des corrections. Ne modifie rien pour le moment."],
    "失敗した試験{count}件について、原因の候補と切り分ける順番を整理してください。": ["For the {count} failed tests, list possible causes and the order to investigate them.", "针对 {count} 项失败的测试，列出可能的原因和排查顺序。", "針對 {count} 項失敗的測試，列出可能的原因和排查順序。", "실패한 시험 {count}건의 가능한 원인과 확인 순서를 정리하세요.", "Liệt kê nguyên nhân có thể và thứ tự kiểm tra cho {count} thử nghiệm thất bại.", "Para las {count} pruebas fallidas, enumera posibles causas y el orden de investigación.", "Para os {count} testes com falha, liste causas possíveis e a ordem de investigação.", "Nenne mögliche Ursachen für die fehlgeschlagenen Tests ({count}) und die Reihenfolge der Prüfung.", "Pour les tests en échec ({count}), indique les causes possibles et l’ordre des vérifications."],
    "止まった原因と、やり直さずに済む作業、再開に必要な確認を整理してください。": ["Identify the blocker, reusable work and checks needed to resume.", "请说明停止原因、无需重做的工作和恢复前要确认的事项。", "請說明停止原因、無需重做的工作和恢復前要確認的事項。", "중단 원인, 다시 하지 않아도 되는 작업, 재개 전 확인할 사항을 정리하세요.", "Nêu lý do dừng, việc không cần làm lại và điều cần kiểm tra trước khi tiếp tục.", "Explica por qué se detuvo el trabajo, qué no hay que repetir y qué revisar antes de reanudar.", "Explique o motivo da interrupção, o que não precisa ser refeito e o que verificar antes de retomar.", "Erkläre den Grund für den Stopp, was nicht wiederholt werden muss und was vor der Fortsetzung zu prüfen ist.", "Explique la cause de l’arrêt, ce qui est réutilisable et les vérifications à faire avant la reprise."],
    "提案の{count}案を、当初の目的に照らして比較し、選ぶ理由と注意点を示してください。実行は保留してください。": ["Compare the {count} options against the original goal. Explain the trade-offs without acting.", "对照最初目标比较 {count} 个方案，说明各自的选择理由和注意事项。暂不执行。", "對照最初目標比較 {count} 個方案，說明各自的選擇理由和注意事項。暫不執行。", "처음 목표를 기준으로 제안 {count}개를 비교하고 선택 이유와 주의점을 설명하세요. 아직 실행하지 마세요.", "So sánh {count} đề xuất với mục tiêu ban đầu. Nêu lý do lựa chọn và điểm cần lưu ý. Chưa thực hiện.", "Compara las {count} propuestas con el objetivo original. Explica los motivos y precauciones de cada opción. No ejecutes nada aún.", "Compare as {count} propostas com o objetivo inicial. Explique motivos e cuidados para cada escolha. Ainda não execute.", "Vergleiche die Vorschläge ({count}) mit dem ursprünglichen Ziel. Nenne Gründe und Risiken jeder Wahl. Noch nichts ausführen.", "Compare les {count} propositions à l’objectif initial. Précise les raisons et les précautions pour chaque choix. N’exécute rien pour le moment."],
    "判断に必要な情報と、選択によって結果がどう変わるかを整理してください。": ["List the information needed for my decision and how the outcome changes with each choice.", "列出做决定所需的信息，并说明各选项对结果的影响。", "列出做決定所需的資訊，並說明各選項對結果的影響。", "판단에 필요한 정보와 선택에 따라 결과가 어떻게 달라지는지 정리하세요.", "Nêu thông tin cần để quyết định và cách mỗi lựa chọn ảnh hưởng đến kết quả.", "Indica qué información hace falta para decidir y cómo afecta cada opción al resultado.", "Liste as informações necessárias à decisão e como cada escolha afeta o resultado.", "Nenne die nötigen Entscheidungsgrundlagen und wie jede Wahl das Ergebnis beeinflusst.", "Indique les informations nécessaires à la décision et l’effet de chaque choix sur le résultat."],
    "変更した{count}件のファイルについて、依頼の抜けと未検証の点を整理し、確認手順を作ってください。": ["Review the {count} changed files for missing requirements and unverified work. Prepare a checklist.", "检查已更改的 {count} 个文件，列出遗漏的要求和未验证的内容，并制定验证步骤。", "檢查已更改的 {count} 個檔案，列出遺漏的要求和未驗證的內容，並制定驗證步驟。", "변경한 파일 {count}개에서 빠진 요구 사항과 미검증 항목을 정리하고 확인 절차를 작성하세요.", "Kiểm tra {count} tệp đã thay đổi, nêu yêu cầu bị bỏ sót và điểm chưa xác minh, rồi lập các bước kiểm tra.", "Revisa los {count} archivos modificados. Indica requisitos omitidos y puntos sin verificar. Prepara los pasos de comprobación.", "Revise os {count} arquivos alterados. Liste requisitos esquecidos e itens não verificados. Prepare os passos de verificação.", "Prüfe die geänderten Dateien ({count}) auf übersehene Anforderungen und ungetestete Punkte. Erstelle Prüfschritte.", "Examine les {count} fichiers modifiés, relève les exigences omises et les points non vérifiés, puis indique les étapes de vérification."],
    "当初の目的と今回の結果から、次に進める仕事を一つ選び、依頼文と完了条件を下書きしてください。": ["Based on the initial goal and result, pick one next step and draft instructions and acceptance criteria.", "根据最初目标和本次结果，选出下一项工作，起草请求和完成条件。", "根據最初目標和本次結果，選出下一項工作，起草請求和完成條件。", "처음 목표와 이번 결과를 바탕으로 다음 작업 하나를 고르고 요청문과 완료 조건을 작성하세요.", "Dựa vào mục tiêu ban đầu và kết quả này, chọn một việc tiếp theo rồi soạn yêu cầu và tiêu chí hoàn tất.", "Según el objetivo original y este resultado, elige una tarea siguiente y redacta la solicitud y sus criterios de finalización.", "Com base na meta inicial e neste resultado, escolha a próxima tarefa e redija o pedido e os critérios de conclusão.", "Wähle ausgehend von Ziel und Ergebnis eine nächste Aufgabe. Entwirf einen Auftrag und Kriterien für den Abschluss.", "Selon l’objectif initial et ce résultat, choisis une prochaine tâche et rédige la demande et les critères d’achèvement."],
  })) {
    if (typeof UI_MESSAGES_EN !== "undefined") UI_MESSAGES_EN[key] ??= en;
    if (typeof UI_TRANSLATIONS !== "undefined") UI_TRANSLATIONS[key] ??= rest;
  }

  const names = {check:"抜けを点検", prepare:"次の仕事を準備", secretary:"次の指示を秘書に任せる"};
  const held = {planning:"指示を作れませんでした。元の報告を確認してください", billing:"定額ログインを確認できません", changed:"会話やタスクが変わりました",
    scope:"決定や対象を確認してください", start:"追加の依頼を開始できませんでした"};
  function draft(item, brief, result) {
    const count = item.work?.tests?.filter(t => !t.ok).length;
    if (brief?.conflict) return tr("決定 {id} と今回の作業を照合し、食い違う箇所と修正案を示してください。まだ変更しないでください。", {id:brief.conflict.id});
    if (count) return tr("失敗した試験{count}件について、原因の候補と切り分ける順番を整理してください。", {count});
    if (brief?.state === "failed" || item.kind === "failed" || ["failed","interrupted"].includes(item.outcome)) return tr("止まった原因と、やり直さずに済む作業、再開に必要な確認を整理してください。");
    if (result.opts?.length) return tr("提案の{count}案を、当初の目的に照らして比較し、選ぶ理由と注意点を示してください。実行は保留してください。", {count:result.opts.length});
    if (result.ask || brief?.state === "question") return tr("判断に必要な情報と、選択によって結果がどう変わるかを整理してください。");
    if (item.work?.file_count) return tr("変更した{count}件のファイルについて、依頼の抜けと未検証の点を整理し、確認手順を作ってください。", {count:item.work.file_count});
    return tr("当初の目的と今回の結果から、次に進める仕事を一つ選び、依頼文と完了条件を下書きしてください。");
  }

  function suggestion(item, brief, result) {
    return `<div class="sf-draft"><b>${tr("次の依頼案")}</b><p>${esc(draft(item, brief, result))}</p>
      <button type="button" class="btn sm" data-sf-insert>${tr("返信欄に入れる")}</button></div>`;
  }
  function insert(b) {
    const input = b.closest("[data-sq-card]")?.querySelector("[data-sq-message]");
    if (!input) return;
    const text = b.closest(".sf-draft").querySelector("p").textContent;
    if (!input.value.endsWith(text)) input.value += (input.value ? "\n" : "") + text;
    input.rows = Math.max(3, input.rows);
    input.focus();
  }
  function notice(f) {
    if (!f?.hold) return "";
    if (f.hold === "enough") return `<p>${tr("追加の依頼は不要と判断しました")}</p>`;
    return `<p class="sf-hold">${tr("追加依頼を見送りました")} · ${tr(held[f.hold] || "元の報告を確認してください")}</p>`;
  }
  function controls(r, data) {
    const f = r.follow;
    if (f?.hold) return notice(f);
    if (f?.child && r.live) return `<small>${tr("追加の返事を作成中")}</small>`;
    if (f?.ticket) return `<div class="sf-actions"><b>${f.thinking ? tr("秘書が次の指示を検討中") : tr("追加依頼を予約済み") + " · " + tr(names[f.kind])}</b>
      <button type="button" class="btn sm" data-sf="cancel" data-job="${esc(r.job)}" data-ticket="${esc(f.ticket)}">${tr("追加依頼の予約を取り消す")}</button></div>`;
    if (!data?.prompts || !r.live || !r.can_follow || r.conflict || r.state !== "running" || data.unavailable) return "";
    return `<div class="sf-actions"><span>${tr("完了後に一度だけ")}</span>
      ${Object.entries(names).filter(([k]) => data.prompts.ja?.[k]).map(([k,label]) => `<button type="button" class="btn sm" data-sf="${k}" data-job="${esc(r.job)}">${tr(label)}</button>`).join("")}</div>`;
  }
  async function schedule(b, desk, data, agentName, paint) {
    const kind = b.dataset.sf, job = b.dataset.job, cancel = kind === "cancel";
    const r = desk.runs.find(x => x.job === job) || data?.items.find(x => x.job === job);
    if (!r) return;
    const session = r.id || r.session, agent = r.agent;
    // The page language is the catalog key (e.g. zh-Hant), unlike the formatting locale (zh-TW).
    const code = document.documentElement.lang;
    const language = Object.hasOwn(data?.prompts ?? {}, code) ? code : DSUI.locale().startsWith("ja") ? "ja" : "en";
    const message = data?.prompts?.[language]?.[kind];
    const title = desk.sessions.get(session)?.title || r.title || tr("名前のない会話");
    if (!cancel && (!message || !await DSUI.confirm(tr(names[kind]), {
      body:[agentName(agent) + " · " + title, message,
        kind === "secretary" ? tr("定額プランの利用枠を判断に1回、返信に最大1回使います。指示文は再確認なしで送り、変更や承認は行いません。")
          : tr("完了後に同じAIへ1回だけ送ります。定額プランの利用枠を使い、返事だけを作成します。"),
        tr("失敗・判断待ち・決定との食い違いがあるときは中止します。")].join("\n"), ok:tr("予約する")}))) return;
    b.disabled = true;
    try {
      const res = await api("/api/ai-sessions/follow", {job,session,agent,...(cancel ? {action:"cancel",ticket:b.dataset.ticket}
        : {action:"arm",kind,message,language,consent:true})});
      for (const x of [...desk.runs, ...(data?.items || [])]) if (x.job === job) x.follow = res.follow;
      paint();
      DSUI.toast(tr(cancel ? "追加依頼の予約を取り消しました" : "追加依頼を予約済み"));
    } catch (ex) {
      DSUI.toast(ex.message || tr("予約できませんでした。状況を確認してください。"), {kind:"warn"});
    } finally { b.disabled = false; }
  }
  window.sessionFollow = {suggestion, insert, controls, schedule};
})();
