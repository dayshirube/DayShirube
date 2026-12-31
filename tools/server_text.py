"""Short texts the server writes itself: OS and phone notifications, and the rule-based plan draft.

The Japanese text is the key, as in the screen's tr(). `say(language, "日本語", n=3)` returns the text in the display
language (data/ui.yaml). A text without a translation stays Japanese, so tests/test_server_text.py checks every call.
Names of buttons and screens follow app/js/locales/.
"""
from __future__ import annotations

import datetime as dt
from pathlib import Path
import re

ORDER = ("en", "zh-Hans", "zh-Hant", "ko", "vi", "es", "pt-BR", "de", "fr")

TEXTS = {
    # AI sessions: the confirmation, the actual follow-up and the reply-only constraint.
    "完了後、同じAIが依頼と結果の抜粋から次の指示を考えます。必要な場合だけ、この会話に下書き・点検・比較・手順整理のいずれかを1回依頼します。": (
        "After completion, the same AI considers excerpts of the request and result. Only if useful, it asks once in this conversation for a draft, check, comparison or plan.",
        "完成后，同一 AI 会根据请求和结果的摘录考虑下一条指令。仅在必要时，才在此对话中请求一次起草、检查、比较或整理步骤。",
        "完成後，同一個 AI 會根據請求和結果的摘錄考慮下一道指令。只在必要時於此對話中要求一次起草、檢查、比較或整理步驟。",
        "완료 후 같은 AI가 요청과 결과의 발췌문을 보고 다음 지시를 검토합니다. 필요한 경우에만 이 대화에서 초안 작성, 점검, 비교, 절차 정리 중 하나를 한 번 요청합니다.",
        "Sau khi hoàn tất, cùng AI sẽ xem trích đoạn yêu cầu và kết quả để cân nhắc chỉ dẫn tiếp theo. Chỉ khi cần, AI mới yêu cầu một lần trong cuộc trò chuyện này để soạn thảo, kiểm tra, so sánh hoặc sắp xếp các bước.",
        "Al terminar, la misma IA considera el siguiente paso a partir de extractos de la solicitud y del resultado. Solo si hace falta, pide una vez en este chat un borrador, una revisión, una comparación o un plan.",
        "Ao concluir, a mesma IA avalia a próxima instrução com base em trechos do pedido e do resultado. Só se necessário, pede uma única vez nesta conversa um rascunho, uma revisão, uma comparação ou um plano.",
        "Nach Abschluss prüft dieselbe KI anhand von Auszügen aus Auftrag und Ergebnis den nächsten Schritt. Nur bei Bedarf bittet sie einmal in diesem Chat um einen Entwurf, eine Prüfung, einen Vergleich oder einen Ablaufplan.",
        "Après la fin du travail, la même IA examine des extraits de la demande et du résultat pour déterminer la suite. Seulement si nécessaire, elle demande une seule fois dans cette discussion un brouillon, une vérification, une comparaison ou un plan.",
    ),
    "直前の依頼と結果を照合し、満たした条件、抜け、まだ確認できていないことを根拠付きで短く整理してください。": (
        "Check the last result against the request. Briefly list what was met, what was missed and what remains unverified, with evidence.",
        "请对照上次请求检查结果，简要列出已满足的条件、遗漏和未验证的内容，并附上依据。",
        "請對照上次請求檢查結果，簡要列出已符合的條件、遺漏與尚未驗證的內容，並附上依據。",
        "직전 요청과 결과를 대조하고 충족한 조건, 누락된 부분, 아직 확인하지 못한 내용을 근거와 함께 간단히 정리해 주세요.",
        "Đối chiếu kết quả với yêu cầu vừa rồi. Nêu ngắn gọn những gì đã đáp ứng, còn thiếu và chưa xác minh, kèm bằng chứng.",
        "Compara el último resultado con la solicitud. Resume con pruebas qué se cumplió, qué faltó y qué queda por verificar.",
        "Compare o último resultado com o pedido. Resuma com evidências o que foi atendido, o que faltou e o que ainda não foi verificado.",
        "Vergleiche das letzte Ergebnis mit dem Auftrag. Nenne kurz mit Belegen, was erfüllt wurde, was fehlt und was noch ungeprüft ist.",
        "Compare le dernier résultat à la demande. Résume avec des éléments à l’appui les conditions remplies, les oublis et les points à vérifier.",
    ),
    "直前の依頼と結果を踏まえ、次に進める仕事を一つ選び、そのまま使える下書きと、本人が決める点を分けて示してください。": (
        "Use the last request and result to pick one next step. Prepare a usable draft and list decisions for the user separately.",
        "请根据上次请求和结果选出下一项工作。提供可直接使用的草稿，并单独列出需要用户决定的事项。",
        "請根據上次請求與結果選出下一項工作。提供可直接使用的草稿，並另外列出需要使用者決定的事項。",
        "직전 요청과 결과를 바탕으로 다음 작업 하나를 고르세요. 바로 쓸 수 있는 초안과 사용자가 결정할 사항을 구분해 주세요.",
        "Dựa vào yêu cầu và kết quả vừa rồi, chọn một việc tiếp theo. Soạn bản nháp có thể dùng ngay và liệt kê riêng các điểm người dùng cần quyết định.",
        "Según la última solicitud y su resultado, elige un siguiente paso. Prepara un borrador listo para usar y enumera por separado las decisiones que debe tomar el usuario.",
        "Com base no último pedido e no resultado, escolha um próximo passo. Prepare um rascunho pronto para uso e liste à parte as decisões que cabem ao usuário.",
        "Wähle anhand des letzten Auftrags und Ergebnisses einen nächsten Schritt. Erstelle einen direkt nutzbaren Entwurf und führe offene Entscheidungen für den Nutzer gesondert auf.",
        "À partir de la dernière demande et du résultat, choisis une prochaine étape. Prépare un brouillon utilisable et indique séparément les décisions à prendre par l’utilisateur.",
    ),
    "この会話の情報だけで回答し、変更や送信、承認は行わないでください。": (
        "Use only this conversation. Do not make changes, send anything or approve actions.",
        "仅根据本次对话回答。不要做任何更改，不要发送或批准任何内容。",
        "僅根據本次對話回答。請勿做任何變更，也不要傳送或核准任何內容。",
        "이 대화의 정보만으로 답하세요. 변경, 전송, 승인은 하지 마세요.",
        "Chỉ trả lời dựa trên thông tin trong cuộc trò chuyện này. Không thay đổi, gửi hay phê duyệt bất cứ điều gì.",
        "Usa solo la información de esta conversación. No hagas cambios, no envíes nada ni apruebes acciones.",
        "Use apenas as informações desta conversa. Não faça alterações, não envie nada nem aprove ações.",
        "Nutze nur Informationen aus diesem Gespräch. Nichts ändern, versenden oder genehmigen.",
        "Utilise uniquement les informations de cette discussion. Ne modifie rien, n’envoie rien et n’approuve aucune action.",
    ),
    "「{subject}」の下書きを作り、未確定の点は本文と分けてください。": (
        "Draft “{subject}”. List unresolved details separately.",
        "请起草“{subject}”，单独列出未确定的事项。",
        "請起草「{subject}」，另外列出尚未確定的事項。",
        "‘{subject}’의 초안을 작성하고 미정 사항을 따로 정리하세요.",
        "Soạn bản nháp “{subject}” và liệt kê riêng những điểm chưa chốt.",
        "Redacta «{subject}» y enumera por separado las cuestiones pendientes.",
        "Redija “{subject}” e liste separadamente as questões em aberto.",
        "Erstelle einen Entwurf für „{subject}“. Führe offene Punkte gesondert auf.",
        "Rédige un brouillon pour « {subject} » et liste séparément les points en suspens.",
    ),
    "「{subject}」について、依頼に対して抜けている点を根拠とともに整理してください。": (
        "Check “{subject}” against the request. Identify gaps with evidence.",
        "请对照请求检查“{subject}”，说明遗漏并附上依据。",
        "請對照請求檢查「{subject}」，說明遺漏並附上依據。",
        "‘{subject}’을 요청과 대조해 누락된 점과 근거를 정리하세요.",
        "Đối chiếu “{subject}” với yêu cầu. Nêu thiếu sót kèm bằng chứng.",
        "Contrasta «{subject}» con la solicitud. Indica omisiones con pruebas.",
        "Compare “{subject}” com o pedido. Indique as lacunas com evidências.",
        "Prüfe „{subject}“ anhand des Auftrags und belege, was fehlt.",
        "Compare « {subject} » à la demande et indique les lacunes avec des éléments à l’appui.",
    ),
    "「{subject}」の選択肢を目的に沿って比較し、選ぶ条件を整理してください。": (
        "Compare the options for “{subject}” against the goal and explain when each fits.",
        "请围绕目标比较“{subject}”的各个选项，并说明各自适用的条件。",
        "請依目標比較「{subject}」的各個選項，並說明各自適用的條件。",
        "‘{subject}’의 선택지를 목표에 맞춰 비교하고 각각 어떤 경우에 적합한지 설명하세요.",
        "So sánh các phương án cho “{subject}” theo mục tiêu và nêu khi nào nên chọn từng phương án.",
        "Compara las opciones de «{subject}» según el objetivo y explica cuándo conviene cada una.",
        "Compare as opções de “{subject}” com o objetivo e explique quando escolher cada uma.",
        "Vergleiche die Optionen für „{subject}“ mit dem Ziel und erkläre, wann welche passt.",
        "Compare les options pour « {subject} » selon l’objectif et précise quand choisir chacune.",
    ),
    "「{subject}」を進める手順と、各手順が終わったと判断できる条件を整理してください。": (
        "Outline the steps for “{subject}” and give a completion criterion for each.",
        "请列出推进“{subject}”的步骤和每一步的完成条件。",
        "請列出推進「{subject}」的步驟和每一步的完成條件。",
        "‘{subject}’을 진행할 단계와 각 단계의 완료 기준을 정리하세요.",
        "Liệt kê các bước thực hiện “{subject}” và tiêu chí hoàn tất từng bước.",
        "Indica los pasos para «{subject}» y un criterio de finalización para cada uno.",
        "Descreva as etapas para “{subject}” e um critério de conclusão para cada uma.",
        "Beschreibe die Schritte für „{subject}“ und ein Abschlusskriterium für jeden Schritt.",
        "Indique les étapes pour « {subject} » et un critère d’achèvement pour chacune.",
    ),
    # tools/plan_draft.py: goals, with the reason a task was picked (tools/decide.py rank_tasks)
    "{id} {title} を進める（{why}）": (
        "Work on {id} {title} ({why})", "推进 {id} {title}（{why}）", "推進 {id} {title}（{why}）", "{id} {title} 진행하기({why})",
        "Làm tiếp {id} {title} ({why})", "Avanzar con {id} {title} ({why})", "Avançar com {id} {title} ({why})",
        "{id} {title} voranbringen ({why})", "Avancer sur {id} {title} ({why})"),
    "前日の持ち越し": (
        "carried over", "前一天未完成", "前一天未完成", "전날에서 이월", "chuyển từ hôm trước", "pendiente del día anterior",
        "pendente do dia anterior", "vom Vortag übernommen", "reporté de la veille"),
    "期限超過": (
        "overdue", "已逾期", "已逾期", "기한 초과", "quá hạn", "vencida", "atrasada", "überfällig", "en retard"),
    "期限が近く優先度が高い": (
        "due soon, high priority", "临近截止且优先级高", "期限將近且優先度高", "기한이 가깝고 우선순위 높음", "sắp đến hạn, ưu tiên cao",
        "vence pronto, prioridad alta", "vence em breve, prioridade alta", "bald fällig, hohe Priorität", "échéance proche, priorité haute"),
    "目安を過ぎた": (
        "past its target date", "已过目标日期", "已過目標日期", "목표일 지남", "quá ngày dự kiến", "pasó la fecha prevista",
        "passou da data prevista", "Zieldatum überschritten", "date visée dépassée"),
    "長期のタスク（週1回30分）": (
        "long-term, 30 minutes a week", "长期任务，每周30分钟", "長期任務，每週30分鐘", "장기 작업, 주 1회 30분", "dài hạn, 30 phút mỗi tuần",
        "a largo plazo, 30 minutos por semana", "longo prazo, 30 minutos por semana", "langfristig, 30 Minuten pro Woche",
        "long terme, 30 minutes par semaine"),
    "進行中の続き": (
        "in progress", "继续进行中的任务", "繼續進行中的任務", "진행 중", "đang làm", "en curso", "em andamento", "in Arbeit", "en cours"),
    "期限と優先度の順": (
        "next by due date and priority", "按期限和优先级排序", "依期限和優先度排序", "기한과 우선순위 순", "theo hạn và mức ưu tiên",
        "siguiente por fecha y prioridad", "próxima por prazo e prioridade", "nach Termin und Priorität", "selon l’échéance et la priorité"),
    # tools/plan_draft.py: notes under the plan
    "ルールで作った下書きです。AI がつながっていれば「おはよう」（/morning）で整えられます。画面のタイムラインでも直せます。": (
        "This draft was made by rules. If an AI is connected, /morning can refine it. You can also edit it on the timeline.",
        "这是按规则生成的草稿。已连接 AI 时，可用 /morning 调整，也可以直接在时间线上修改。",
        "這是依規則產生的草稿。已連接 AI 時，可用 /morning 調整，也可以直接在時間軸上修改。",
        "규칙으로 만든 초안입니다. AI가 연결되어 있으면 /morning으로 다듬을 수 있고, 타임라인에서도 수정할 수 있습니다.",
        "Đây là bản nháp tạo theo quy tắc. Nếu đã kết nối AI, bạn có thể chỉnh bằng /morning hoặc sửa ngay trên dòng thời gian.",
        "Este borrador se creó con reglas. Si hay una IA conectada, puedes ajustarlo con /morning. También puedes editarlo en la línea de tiempo.",
        "Este rascunho foi criado por regras. Com uma IA conectada, ajuste-o com /morning. Você também pode editá-lo na linha do tempo.",
        "Dieser Entwurf wurde nach Regeln erstellt. Mit einer verbundenen KI lässt er sich über /morning anpassen, oder direkt in der Zeitleiste.",
        "Ce brouillon a été créé selon des règles. Si une IA est connectée, /morning peut l’ajuster. Vous pouvez aussi le modifier dans la chronologie."),
    "期限超過が {n} 件あります（下書きには{cap}件まで）。今日の画面の「振り分ける」で期限を決め直してください。": (
        "Overdue tasks: {n} (a draft includes up to {cap}). Use “Triage” on Today to set new dates.",
        "有 {n} 项任务已逾期（草稿最多放入 {cap} 项）。请在“今天”中用“分拣”重新设定期限。",
        "有 {n} 項任務已逾期（草稿最多放入 {cap} 項）。請在「今天」用「分類處理」重新設定期限。",
        "기한이 지난 작업이 {n}건 있습니다(초안에는 최대 {cap}건). ‘오늘’의 ‘분류하기’에서 기한을 다시 정하세요.",
        "Có {n} việc quá hạn (bản nháp chỉ đưa vào tối đa {cap}). Dùng “Phân loại” ở mục Hôm nay để đặt lại hạn.",
        "Tareas vencidas: {n} (el borrador incluye hasta {cap}). Usa «Clasificar» en Hoy para fijar nuevas fechas.",
        "Tarefas atrasadas: {n} (o rascunho inclui até {cap}). Use “Triagem” em Hoje para definir novas datas.",
        "Überfällige Aufgaben: {n} (höchstens {cap} im Entwurf). Lege unter „Heute“ mit „Einordnen“ neue Termine fest.",
        "Tâches en retard : {n} (le brouillon en contient au plus {cap}). Utilisez « Trier » dans Aujourd’hui pour fixer de nouvelles dates."),
    "見積が無いため仮に60分で置きました: {ids}": (
        "No estimate, so 60 minutes were set aside: {ids}", "没有预计用时，暂按60分钟安排：{ids}", "沒有預估時間，暫以60分鐘安排：{ids}",
        "예상 시간이 없어 임시로 60분을 잡았습니다: {ids}", "Chưa có ước tính nên tạm xếp 60 phút: {ids}",
        "Sin estimación; se reservaron 60 minutos: {ids}", "Sem estimativa; foram reservados 60 minutos: {ids}",
        "Ohne Schätzung, vorläufig 60 Minuten eingeplant: {ids}", "Sans estimation, 60 minutes réservées par défaut : {ids}"),
    "未整理のタスク {n} 件は入れていません（棚卸で整理）。": (
        "Inbox tasks left out: {n} (sort them in the end-of-day review).", "未放入收件箱中的 {n} 项任务（请在每日回顾时整理）。",
        "未放入收件箱中的 {n} 項任務（請在每日回顧時整理）。", "인박스의 작업 {n}건은 넣지 않았습니다(하루 돌아보기에서 정리).",
        "Chưa đưa vào {n} việc trong hộp thư đến (sắp xếp khi tổng kết).", "Tareas de la bandeja de entrada no incluidas: {n} (ordénalas en la revisión).",
        "Tarefas da caixa de entrada não incluídas: {n} (organize-as na revisão).", "Nicht eingeplante Aufgaben im Posteingang: {n} (im Tagesrückblick sortieren).",
        "Tâches de la boîte de réception non incluses : {n} (à trier lors du bilan)."),
    "置ける時間か、手を付けられるタスクがありませんでした。": (
        "There was no free time, or no task ready to work on.", "没有可安排的时间，或没有可以着手的任务。", "沒有可安排的時間，或沒有可以著手的任務。",
        "배치할 시간이나 시작할 수 있는 작업이 없었습니다.", "Không có thời gian trống hoặc không có việc nào có thể làm.",
        "No había tiempo libre o tareas listas para empezar.", "Não havia tempo livre ou tarefas prontas para começar.",
        "Es gab keine freie Zeit oder keine Aufgabe, die begonnen werden kann.", "Aucun créneau libre, ou aucune tâche prête à commencer."),
    "ルールで自動下書きを作成": (
        "Draft made by rules", "按规则自动生成草稿", "依規則自動產生草稿", "규칙으로 초안 자동 작성", "Tự động tạo bản nháp theo quy tắc",
        "Borrador creado con reglas", "Rascunho criado por regras", "Entwurf nach Regeln erstellt", "Brouillon créé selon les règles"),
    # Load until a due date (draft notes and the midday notification). The marks are CAP_MARK in tools/parts/09_load_report.py
    "{mark} {date}まで: 見積 {need}h ／ 空き {free}h": (
        "{mark} by {date}: {need}h estimated / {free}h free", "{mark} 截至 {date}：预计 {need}h / 空闲 {free}h", "{mark} 至 {date}：預估 {need}h / 空閒 {free}h",
        "{mark} {date}까지: 예상 {need}h / 여유 {free}h", "{mark} đến {date}: ước tính {need}h / trống {free}h",
        "{mark} hasta el {date}: {need}h estimadas / {free}h libres", "{mark} até {date}: {need}h estimadas / {free}h livres",
        "{mark} bis {date}: {need}h geschätzt / {free}h frei", "{mark} d’ici le {date} : {need}h estimées / {free}h libres"),
    "{mark} {date}まで 見積 {need}h ／ 空き {free}h": (
        "{mark} by {date}: {need}h estimated / {free}h free", "{mark} 截至 {date}：预计 {need}h / 空闲 {free}h", "{mark} 至 {date}：預估 {need}h / 空閒 {free}h",
        "{mark} {date}까지: 예상 {need}h / 여유 {free}h", "{mark} đến {date}: ước tính {need}h / trống {free}h",
        "{mark} hasta el {date}: {need}h estimadas / {free}h libres", "{mark} até {date}: {need}h estimadas / {free}h livres",
        "{mark} bis {date}: {need}h geschätzt / {free}h frei", "{mark} d’ici le {date} : {need}h estimées / {free}h libres"),
    "🔴 不足": (
        "🔴 Not enough time", "🔴 时间不足", "🔴 時間不足", "🔴 시간 부족", "🔴 Thiếu thời gian", "🔴 Falta tiempo", "🔴 Falta tempo", "🔴 Zu wenig Zeit", "🔴 Temps insuffisant"),
    "🟠 余裕なし": (
        "🟠 Tight", "🟠 时间紧张", "🟠 時間緊湊", "🟠 여유 없음", "🟠 Sát thời gian", "🟠 Muy justo", "🟠 Apertado", "🟠 Knapp", "🟠 Serré"),
    # Titles the app writes into a plan. The file keeps the Japanese (app/js/core/i18n.js planTitle)
    "細切れ作業（連絡・返信・小さなタスク）": (
        "Small tasks (messages, replies, quick jobs)", "零碎工作（联络、回复、小任务）", "零碎工作（聯絡、回覆、小任務）", "자투리 작업(연락·답장·작은 작업)",
        "Việc lặt vặt (liên lạc, trả lời, việc nhỏ)", "Tareas breves (mensajes, respuestas, tareas pequeñas)",
        "Tarefas rápidas (mensagens, respostas, pequenas tarefas)", "Kleine Aufgaben (Nachrichten, Antworten, Kleinigkeiten)",
        "Petites tâches (messages, réponses, tâches rapides)"),
    # tools/parts/19_plan_notify.py: the plan of the day
    "おはようございます。{title}": (
        "Good morning. {title}", "早上好。{title}", "早安。{title}", "좋은 아침입니다. {title}", "Chào buổi sáng. {title}", "Buenos días. {title}",
        "Bom dia. {title}", "Guten Morgen. {title}", "Bonjour. {title}"),
    "ルールで作った今日の下書きがあります": (
        "Today’s draft plan is ready", "今天的计划草稿已准备好", "今天的計畫草稿已準備好", "오늘 계획 초안이 준비되었습니다", "Bản nháp kế hoạch hôm nay đã sẵn sàng",
        "El borrador del plan de hoy está listo", "O rascunho do plano de hoje está pronto", "Der Planentwurf für heute ist fertig", "Le brouillon du plan du jour est prêt"),
    "今日の計画": (
        "Today’s plan", "今天的计划", "今天的計畫", "오늘의 계획", "Kế hoạch hôm nay", "Plan de hoy", "Plano de hoje", "Plan für heute", "Plan du jour"),
    "今日の計画がまだありません": (
        "No plan yet for today", "今天还没有计划", "今天還沒有計畫", "오늘 계획이 아직 없습니다", "Hôm nay chưa có kế hoạch", "Aún no hay plan para hoy",
        "Ainda não há plano para hoje", "Noch kein Plan für heute", "Pas encore de plan pour aujourd’hui"),
    "DayShirube の今日の画面から「朝の確認」（/morning）を頼めます": (
        "Start the morning check-in (/morning) from Today in DayShirube", "可在 DayShirube 的“今天”中开始“早间确认”（/morning）",
        "可在 DayShirube 的「今天」開始「早間確認」（/morning）", "DayShirube의 ‘오늘’에서 ‘아침 확인’(/morning)을 시작할 수 있습니다",
        "Bắt đầu “Kiểm tra buổi sáng” (/morning) ở mục Hôm nay của DayShirube", "Inicia la revisión matinal (/morning) desde Hoy en DayShirube",
        "Inicie a revisão matinal (/morning) em Hoje no DayShirube", "Starte den Morgencheck (/morning) unter „Heute“ in DayShirube",
        "Lancez le point du matin (/morning) depuis Aujourd’hui dans DayShirube"),
    "今日の画面で「このままでよい」か「AI と直す」を選べます": (
        "On Today, choose “Looks good” or “Fix with AI”", "可在“今天”中选择“就这样”或“用 AI 修改”", "可在「今天」選擇「就這樣」或「用 AI 修改」",
        "‘오늘’에서 ‘이대로 좋아요’ 또는 ‘AI로 수정’을 선택하세요", "Ở mục Hôm nay, chọn “Giữ nguyên” hoặc “Sửa bằng AI”",
        "En Hoy, elige «Dejar así» o «Corregir con la IA»", "Em Hoje, escolha “Manter assim” ou “Corrigir com a IA”",
        "Wähle unter „Heute“ „So lassen“ oder „Mit KI anpassen“", "Dans Aujourd’hui, choisissez « Garder tel quel » ou « Corriger avec l’IA »"),
    "期限超過 {n}件。今日の画面の「振り分ける」で日付を決め直せます": (
        "Overdue tasks: {n}. Use “Triage” on Today to set new dates", "{n} 项已逾期。可在“今天”中用“分拣”重新设定日期",
        "{n} 項已逾期。可在「今天」用「分類處理」重新設定日期", "기한 초과 {n}건. ‘오늘’의 ‘분류하기’에서 날짜를 다시 정할 수 있습니다",
        "{n} việc quá hạn. Dùng “Phân loại” ở mục Hôm nay để đặt lại ngày", "Tareas vencidas: {n}. Usa «Clasificar» en Hoy para fijar nuevas fechas",
        "Tarefas atrasadas: {n}. Use “Triagem” em Hoje para definir novas datas", "Überfällige Aufgaben: {n}. Lege unter „Heute“ mit „Einordnen“ neue Termine fest",
        "Tâches en retard : {n}. Utilisez « Trier » dans Aujourd’hui pour fixer de nouvelles dates"),
    "{n}分後 {title}": (
        "In {n} min: {title}", "{n} 分钟后 {title}", "{n} 分鐘後 {title}", "{n}분 후 {title}", "{n} phút nữa: {title}", "En {n} min: {title}",
        "Em {n} min: {title}", "In {n} Min.: {title}", "Dans {n} min : {title}"),
    "{task} は予定どおり？": (
        "Is {task} on track?", "{task} 按计划进行吗？", "{task} 按計畫進行嗎？", "{task} 계획대로 되었나요?", "{task} có đúng kế hoạch không?",
        "¿{task} va según lo previsto?", "{task} está dentro do previsto?", "Läuft {task} nach Plan?", "{task} : comme prévu ?"),
    "ずれたら今日の画面で「進んだ／ずれた」を。組み直しは Claude に頼めます": (
        "If not, update it on Today. You can ask the AI to rearrange the plan", "如有偏差，请在“今天”中更新。也可以让 AI 重新安排",
        "如有偏差，請在「今天」更新。也可以請 AI 重新安排", "달라졌다면 ‘오늘’에서 업데이트하세요. 일정 재조정은 AI에게 부탁할 수 있습니다",
        "Nếu không, hãy cập nhật ở mục Hôm nay. Bạn có thể nhờ AI sắp xếp lại", "Si no, actualízalo en Hoy. Puedes pedir a la IA que reorganice el plan",
        "Se não, atualize em Hoje. Você pode pedir à IA para reorganizar o plano", "Falls nicht, aktualisiere es unter „Heute“. Die KI kann den Plan neu ordnen",
        "Sinon, mettez-la à jour dans Aujourd’hui. L’IA peut réorganiser le plan"),
    "外部予定は未確認です": (
        "External events are unverified", "外部日程尚未确认", "外部行程尚未確認", "외부 일정 미확인", "Chưa xác nhận lịch bên ngoài",
        "Eventos externos sin verificar", "Eventos externos não verificados", "Externe Termine ungeprüft", "Événements externes non vérifiés"),
    "負荷は収まっています": (
        "Your workload fits the time you have", "工作量在可用时间内", "工作量在可用時間內", "작업량이 가용 시간 안에 들어갑니다", "Khối lượng việc vừa với thời gian hiện có",
        "La carga cabe en el tiempo disponible", "A carga cabe no tempo disponível", "Die Arbeit passt in die verfügbare Zeit", "La charge tient dans le temps disponible"),
    "午後の見直し": (
        "Afternoon check", "下午安排确认", "下午安排確認", "오후 점검", "Xem lại buổi chiều", "Revisión de la tarde", "Revisão da tarde", "Nachmittags-Check", "Point de l’après-midi"),
    "午後の作業: {ids}": (
        "This afternoon: {ids}", "下午的工作：{ids}", "下午的工作：{ids}", "오후 작업: {ids}", "Việc buổi chiều: {ids}", "Esta tarde: {ids}", "Esta tarde: {ids}",
        "Heute Nachmittag: {ids}", "Cet après-midi : {ids}"),
    "棚卸しますか？": (
        "Ready for your end-of-day review?", "要开始每日回顾吗？", "要開始每日回顧嗎？", "하루를 돌아볼까요?", "Bắt đầu tổng kết ngày nhé?", "¿Hacemos la revisión del día?",
        "Vamos fazer a revisão do dia?", "Bereit für den Tagesrückblick?", "On fait le bilan de la journée ?"),
    "まもなく終業です。棚卸しますか？": (
        "Your workday ends soon. Ready for your review?", "快下班了。要开始每日回顾吗？", "快下班了。要開始每日回顧嗎？", "곧 업무가 끝납니다. 하루를 돌아볼까요?",
        "Sắp hết giờ làm. Bắt đầu tổng kết nhé?", "Tu jornada termina pronto. ¿Hacemos la revisión?", "Seu expediente termina em breve. Vamos fazer a revisão?",
        "Bald ist Feierabend. Bereit für den Tagesrückblick?", "La journée se termine bientôt. On fait le bilan ?"),
    "今日をふりかえって、{date}の計画を作ります。「今日」から棚卸を始めましょう。": (
        "Look back on today and plan {date}. Start the review from Today.", "回顾今天，并制定 {date} 的计划。请从“今天”开始回顾。",
        "回顧今天，並制定 {date} 的計畫。請從「今天」開始回顧。", "오늘을 돌아보고 {date} 계획을 세웁니다. ‘오늘’에서 시작하세요.",
        "Nhìn lại hôm nay và lập kế hoạch cho {date}. Bắt đầu từ mục Hôm nay.", "Repasa el día y prepara el plan del {date}. Empieza desde Hoy.",
        "Reveja o dia e prepare o plano de {date}. Comece em Hoje.", "Blicke auf heute zurück und plane {date}. Starte unter „Heute“.",
        "Revenez sur la journée et préparez le plan du {date}. Commencez depuis Aujourd’hui."),
    # Chats, bots, sync and the PC
    "チャットの返答が届きました": (
        "Your chat has a reply", "聊天已有回复", "聊天已有回覆", "채팅 답변이 도착했습니다", "Cuộc trò chuyện có câu trả lời", "Tu chat tiene una respuesta",
        "Seu chat tem uma resposta", "Antwort im Chat", "Réponse dans votre chat"),
    "許可待ち": (
        "Approval needed", "等待授权", "等待授權", "권한 대기 중", "Chờ cấp quyền", "Esperando permiso", "Aguardando permissão", "Warten auf Freigabe", "En attente d’autorisation"),
    "DayShirube のテスト通知": (
        "DayShirube test notification", "DayShirube 测试通知", "DayShirube 測試通知", "DayShirube 테스트 알림", "Thông báo thử của DayShirube",
        "Notificación de prueba de DayShirube", "Notificação de teste do DayShirube", "DayShirube-Testmitteilung", "Notification de test DayShirube"),
    "表示と通知音を確認できます": (
        "Check how it looks and sounds", "可确认显示和提示音", "可確認顯示和提示音", "표시와 알림음을 확인할 수 있습니다", "Kiểm tra hiển thị và âm báo",
        "Comprueba cómo se ve y suena", "Confira como aparece e soa", "Prüfe Anzeige und Ton", "Vérifiez l’affichage et le son"),
    "{name}: 案が {n} 件": (
        "{name}: suggestions waiting ({n})", "{name}：有 {n} 条建议", "{name}：有 {n} 則建議", "{name}: 제안 {n}건", "{name}: {n} đề xuất", "{name}: propuestas ({n})",
        "{name}: sugestões ({n})", "{name}: Vorschläge ({n})", "{name} : propositions ({n})"),
    "{name} が失敗しました": (
        "{name} failed", "{name} 失败", "{name} 失敗", "{name} 실패", "{name} thất bại", "{name}: error", "{name} falhou", "{name} ist fehlgeschlagen", "{name} a échoué"),
    "{name} の結果": (
        "{name}: result", "{name} 的结果", "{name} 的結果", "{name} 결과", "Kết quả của {name}", "Resultado de {name}", "Resultado de {name}", "Ergebnis von {name}", "Résultat de {name}"),
    "Bridge: ほかの PC の変更と競合": (
        "DayShirube: conflict with changes from another PC", "DayShirube：与其他电脑的更改冲突", "DayShirube：與其他電腦的變更衝突", "DayShirube: 다른 PC의 변경과 충돌",
        "DayShirube: xung đột với thay đổi từ máy khác", "DayShirube: conflicto con cambios de otro equipo", "DayShirube: conflito com alterações de outro PC",
        "DayShirube: Konflikt mit Änderungen eines anderen PCs", "DayShirube : conflit avec les modifications d’un autre PC"),
    "取り込めていません。Claude に「同期の競合を直して」と頼んでください": (
        "The changes were not merged. Ask Claude to “fix the sync conflict”", "尚未合并。请让 Claude“解决同步冲突”", "尚未合併。請讓 Claude「解決同步衝突」",
        "변경을 가져오지 못했습니다. Claude에게 ‘동기화 충돌을 고쳐 줘’라고 부탁하세요", "Chưa nhập được thay đổi. Hãy nhờ Claude “sửa xung đột đồng bộ”",
        "No se integraron los cambios. Pide a Claude que «arregle el conflicto de sincronización»", "As alterações não foram integradas. Peça ao Claude para “corrigir o conflito de sincronização”",
        "Die Änderungen wurden nicht übernommen. Bitte Claude, „den Sync-Konflikt zu beheben“", "Les modifications n’ont pas été intégrées. Demandez à Claude de « résoudre le conflit de synchronisation »"),
    "Mac の負荷が高くなっています": (
        "High load on your Mac", "Mac 负载过高", "Mac 負載過高", "Mac의 부하가 높습니다", "Máy Mac đang tải cao", "Carga alta en tu Mac", "Carga alta no seu Mac", "Hohe Last auf deinem Mac", "Charge élevée sur votre Mac"),
    "PC の負荷が高くなっています": (
        "High load on your PC", "电脑负载过高", "電腦負載過高", "PC의 부하가 높습니다", "Máy tính đang tải cao",
        "Carga alta en tu PC", "Carga alta no seu PC", "Hohe Last auf deinem PC", "Charge élevée sur votre PC"),
    "物理メモリの使用率が {n}% になりました。": (
        "Physical memory reached {n}%.", "物理内存使用率达到 {n}%。", "實體記憶體使用率達到 {n}%。",
        "물리 메모리 사용률이 {n}%에 도달했습니다.", "Mức sử dụng bộ nhớ vật lý đạt {n}%.",
        "El uso de la memoria física llegó al {n}%.", "O uso da memória física chegou a {n}%.",
        "Die Auslastung des physischen Speichers erreichte {n}%.", "L’utilisation de la mémoire physique a atteint {n} %."),
    "WSL のメモリの使用率が {n}% になりました。": (
        "WSL memory usage reached {n}%.", "WSL 的内存使用率已达到 {n}%。", "WSL 的記憶體使用率已達到 {n}%。", "WSL 메모리 사용률이 {n}%에 도달했습니다.",
        "Mức sử dụng bộ nhớ của WSL đã đạt {n}%.", "El uso de memoria de WSL llegó al {n}%.", "O uso de memória do WSL chegou a {n}%.",
        "Die Speicherauslastung von WSL erreichte {n}%.", "L’utilisation de la mémoire de WSL a atteint {n} %."),
    "CPU が最大 {n}% になりました。": (
        "CPU reached {n}%.", "CPU 最高达到 {n}%。", "CPU 最高達到 {n}%。", "CPU가 최대 {n}%에 도달했습니다.", "CPU đạt tới {n}%.", "La CPU llegó al {n}%.", "A CPU chegou a {n}%.",
        "Die CPU erreichte {n}%.", "Le processeur a atteint {n}%."),
    # Weekly disk measurement (tools/pc_tidy.py)
    "ディスクの空きが少なくなっています": (
        "Your disk is running low", "磁盘可用空间不足", "磁碟可用空間不足", "디스크 여유 공간이 부족합니다", "Ổ đĩa sắp hết dung lượng trống",
        "Queda poco espacio en el disco", "Resta pouco espaço no disco", "Der freie Speicherplatz wird knapp", "L’espace disque devient faible"),
    "ディスクの使用量が増えています": (
        "Disk usage has grown", "磁盘使用量增加", "磁碟使用量增加", "디스크 사용량이 늘었습니다", "Dung lượng ổ đĩa đã dùng tăng lên",
        "Ha aumentado el uso del disco", "O uso do disco aumentou", "Die Speicherbelegung ist gestiegen", "L’utilisation du disque a augmenté"),
    "空きは {n} GB です。減らせるものを確かめられます。": (
        "{n} GB is free. See what you can clear.", "可用空间为 {n} GB。可以查看能清理的内容。", "可用空間為 {n} GB。可以查看能清理的內容。",
        "여유 공간은 {n} GB입니다. 줄일 수 있는 항목을 확인하세요.", "Còn trống {n} GB. Hãy xem những gì có thể dọn.",
        "Quedan {n} GB libres. Consulta qué puedes liberar.", "Há {n} GB livres. Veja o que pode ser liberado.",
        "{n} GB sind frei. Sehen Sie nach, was sich freigeben lässt.", "{n} Go sont libres. Voyez ce que vous pouvez libérer."),
    "前回の測定から {n} GB 増えました。減らせるものを確かめられます。": (
        "Up {n} GB since the last measurement. See what you can clear.", "比上次测量增加了 {n} GB。可以查看能清理的内容。", "比上次測量增加了 {n} GB。可以查看能清理的內容。",
        "지난 측정보다 {n} GB 늘었습니다. 줄일 수 있는 항목을 확인하세요.", "Tăng {n} GB so với lần đo trước. Hãy xem những gì có thể dọn.",
        "{n} GB más desde la última medición. Consulta qué puedes liberar.", "{n} GB a mais desde a última medição. Veja o que pode ser liberado.",
        "{n} GB mehr seit der letzten Messung. Sehen Sie nach, was sich freigeben lässt.", "{n} Go de plus depuis la dernière mesure. Voyez ce que vous pouvez libérer."),
    "メモリプレッシャーの上昇が続きました。": (
        "Memory pressure stayed elevated.", "内存压力持续偏高。", "記憶體壓力持續偏高。", "메모리 압력이 계속 높았습니다.", "Áp lực bộ nhớ duy trì ở mức cao.", "La presión de memoria se mantuvo alta.",
        "A pressão de memória continuou alta.", "Der Speicherdruck blieb hoch.", "La pression mémoire est restée élevée."),
    "CPU の高負荷とメモリプレッシャーの上昇が続きました。": (
        "CPU load and memory pressure stayed elevated.", "CPU 负载和内存压力持续偏高。", "CPU 負載和記憶體壓力持續偏高。", "CPU 부하와 메모리 압력이 계속 높았습니다.",
        "Tải CPU và áp lực bộ nhớ duy trì ở mức cao.", "La carga de la CPU y la presión de memoria se mantuvieron altas.", "A carga da CPU e a pressão de memória continuaram altas.",
        "CPU-Last und Speicherdruck blieben hoch.", "La charge du processeur et la pression mémoire sont restées élevées."),
    # tools/hooks/notify_done.py
    "{title}: 終わりました（{n}分）": (
        "{title}: done ({n} min)", "{title}：已完成（{n} 分钟）", "{title}：已完成（{n} 分鐘）", "{title}: 완료({n}분)", "{title}: đã xong ({n} phút)", "{title}: listo ({n} min)",
        "{title}: concluído ({n} min)", "{title}: fertig ({n} Min.)", "{title} : terminé ({n} min)"),
    # tools/webpush.py: the phone's lock screen
    "PC の AI が承認を待っています": (
        "The AI on your PC is waiting for approval", "电脑上的 AI 正在等待授权", "電腦上的 AI 正在等待授權", "PC의 AI가 승인을 기다리고 있습니다", "AI trên PC đang chờ bạn cho phép",
        "La IA de tu PC espera tu permiso", "A IA do seu PC aguarda permissão", "Die KI auf deinem PC wartet auf Freigabe", "L’IA de votre PC attend votre autorisation"),
    "PC の AI の作業が完了しました": (
        "The AI on your PC has finished", "电脑上的 AI 已完成工作", "電腦上的 AI 已完成工作", "PC의 AI가 작업을 마쳤습니다", "AI trên PC đã làm xong",
        "La IA de tu PC ha terminado", "A IA do seu PC terminou", "Die KI auf deinem PC ist fertig", "L’IA de votre PC a terminé"),
    "PC の AI が作業を完了できませんでした": (
        "The AI on your PC could not finish", "电脑上的 AI 未能完成工作", "電腦上的 AI 未能完成工作", "PC의 AI가 작업을 마치지 못했습니다", "AI trên PC không thể hoàn thành",
        "La IA de tu PC no pudo terminar", "A IA do seu PC não conseguiu terminar", "Die KI auf deinem PC konnte nicht fertig werden", "L’IA de votre PC n’a pas pu terminer"),
    "PC の AI の作業が停止しました": (
        "The AI on your PC has stopped", "电脑上的 AI 已停止工作", "電腦上的 AI 已停止工作", "PC의 AI 작업이 중지되었습니다", "AI trên máy tính đã dừng", "La IA de tu PC se ha detenido",
        "A IA no seu PC parou", "Die KI auf deinem PC wurde angehalten", "L’IA de votre PC s’est arrêtée"),
    "タップして会話を開きます。": (
        "Tap to open the chat.", "点按打开对话。", "點按開啟對話。", "탭하여 대화를 엽니다.", "Chạm để mở cuộc trò chuyện.", "Toca para abrir el chat.", "Toque para abrir a conversa.",
        "Tippe, um den Chat zu öffnen.", "Touchez pour ouvrir la conversation."),
    "［PC の AI に依頼］で確認してください。": (
        "Check it under “Ask the AI on your PC”.", "请在“委托电脑上的 AI”中查看。", "請在「委託電腦上的 AI」中查看。", "‘PC의 AI에게 요청’에서 확인하세요.", "Xem trong “Nhờ AI trên máy tính”.",
        "Compruébalo en «Pedir a la IA del PC».", "Confira em “Pedir à IA do PC”.", "Sieh unter „KI auf dem PC beauftragen“ nach.", "Vérifiez dans « Demander à l’IA du PC »."),
    "タップして操作を確認してください。": (
        "Tap to review the action.", "点按确认操作。", "點按確認操作。", "탭하여 작업을 확인하세요.", "Chạm để xem lại thao tác.", "Toca para revisar la acción.", "Toque para revisar a ação.",
        "Tippe, um die Aktion zu prüfen.", "Touchez pour vérifier l’action."),
    "タップして作業結果を確認してください。": (
        "Tap to see the result.", "点按查看结果。", "點按查看結果。", "탭하여 결과를 확인하세요.", "Chạm để xem kết quả.", "Toca para ver el resultado.", "Toque para ver o resultado.",
        "Tippe, um das Ergebnis zu sehen.", "Touchez pour voir le résultat."),
    "このスマホに通知が届きます": (
        "This phone will receive notifications", "此手机可以接收通知", "此手機可以接收通知", "이 휴대폰으로 알림이 옵니다", "Điện thoại này sẽ nhận thông báo", "Este teléfono recibirá notificaciones",
        "Este celular receberá notificações", "Dieses Smartphone erhält Mitteilungen", "Ce téléphone recevra les notifications"),
}

WEEKDAYS = {   # Monday first
    "ja": "月火水木金土日", "en": ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"),
    "zh-Hans": ("周一", "周二", "周三", "周四", "周五", "周六", "周日"), "zh-Hant": ("週一", "週二", "週三", "週四", "週五", "週六", "週日"),
    "ko": "월화수목금토일", "vi": ("T2", "T3", "T4", "T5", "T6", "T7", "CN"), "es": ("lun", "mar", "mié", "jue", "vie", "sáb", "dom"),
    "pt-BR": ("seg", "ter", "qua", "qui", "sex", "sáb", "dom"), "de": ("Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"),
    "fr": ("lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."),
}
DAY_FIRST = {"vi", "es", "pt-BR", "de", "fr"}
MARK = re.compile(r"((?:🎯|🗓|💬|📝)\s*)?(.*)", re.S)


def say(language: str, text: str, **values) -> str:
    row = TEXTS.get(text) if language in ORDER else None
    out = row[ORDER.index(language)] if row else text
    # One pass, so a brace inside a task title is never read as a placeholder
    return re.sub(r"\{(\w+)\}", lambda m: str(values[m[1]]) if m[1] in values else m[0], out)


def joined(language: str, items) -> str:
    return ("、" if language in ("ja", "zh-Hans", "zh-Hant") else ", ").join(items)


def short_date(language: str, day: dt.date) -> str:
    return f"{day:%d.%m.}" if language == "de" else f"{day:%d/%m}" if language in DAY_FIRST else f"{day:%m/%d}"


def date_with_weekday(language: str, day: dt.date) -> str:
    name = WEEKDAYS.get(language, WEEKDAYS["ja"])[day.weekday()]
    if language not in ORDER:
        return f"{day.month}/{day.day}（{name}）"
    return f"{name} {short_date(language, day)}" if language in DAY_FIRST or language == "en" else f"{day.month}/{day.day} ({name})"


def plan_title(language: str, title: str) -> str:
    """A title from a plan. Only the ones the app writes itself are translated."""
    mark, name = MARK.fullmatch(title or "").groups()
    return (mark or "") + say(language, name) if name in PLAN_TITLES else title


PLAN_TITLES = {"細切れ作業（連絡・返信・小さなタスク）"}   # the lunch break is never announced


def workspace_language(ws: Path) -> str:
    """The display language of a workspace, for code that runs outside tasks.py (there: load_ui()["language"])."""
    try:
        import yaml
        data = yaml.safe_load((Path(ws) / "data" / "ui.yaml").read_text(encoding="utf-8"))
        language = data.get("language")
    except Exception:   # no file, broken YAML or no PyYAML: the text is still sent
        return "ja"
    return language if language in ORDER else "ja"
