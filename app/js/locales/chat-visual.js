"use strict";

// English, zh-Hans, zh-Hant, ko, vi, es, pt-BR, de, fr.
for (const [key, [en, ...rest]] of Object.entries({
  "直前の回答の{0}を変更して。完成版を同じ形式で1つ返して。": [
    "Revise the {0} from the last reply. Return one complete version in the same format.",
    "修改上条回复中的{0}，以相同格式返回一个完整版本。", "修改上一則回覆中的{0}，以相同格式傳回一個完整版本。",
    "직전 답변의 {0}을 수정하고 같은 형식의 완성본 하나를 보내 주세요.", "Sửa {0} trong câu trả lời trước. Trả về một bản hoàn chỉnh cùng định dạng.",
    "Modifica {0} en la última respuesta. Devuelve una versión completa en el mismo formato.", "Edite {0} na última resposta. Retorne uma versão completa no mesmo formato.",
    "Überarbeite {0} aus der letzten Antwort. Gib eine vollständige Version im selben Format zurück.", "Modifie {0} dans la dernière réponse. Renvoie une version complète au même format."],
  "チャットで変更": ["Revise in chat", "在聊天中修改", "在聊天中修改", "채팅으로 수정", "Sửa trong trò chuyện", "Editar en el chat", "Editar na conversa", "Im Chat ändern", "Modifier dans le chat"],
  "前の表示に戻す": ["Restore previous view", "恢复上个视图", "還原上個檢視", "이전 보기 복원", "Khôi phục chế độ xem trước", "Restaurar vista anterior", "Restaurar visualização anterior", "Zur vorherigen Ansicht", "Rétablir la vue précédente"],
  "直近から{0}番目の回答の{1}（{2}個目）を修正し、同じ形式で完成版を1つ返して。": [
    "In reply #{0} counting back from the latest, revise {1} #{2}. Return one complete version in the same format.",
    "从最近的回复往前数，在第{0}条回复中修改第{2}个{1}，并以相同格式返回一个完整版本。",
    "從最近的回覆往前數，在第{0}則回覆中修改第{2}個{1}，並以相同格式傳回一個完整版本。",
    "최신 답변부터 {0}번째 답변의 {1} 중 {2}번째를 수정하고 같은 형식의 완성본 하나를 보내 주세요.",
    "Ở câu trả lời thứ {0} tính từ mới nhất, sửa {1} thứ {2}. Trả về một bản hoàn chỉnh cùng định dạng.",
    "En la respuesta n.º {0} contando desde la última, modifica {1} n.º {2}. Devuelve una versión completa en el mismo formato.",
    "Na resposta nº {0} a partir da mais recente, edite {1} nº {2}. Retorne uma versão completa no mesmo formato.",
    "Überarbeite in Antwort Nr. {0} ab der neuesten das Element {1} Nr. {2}. Gib eine vollständige Version im selben Format zurück.",
    "Dans la réponse nº {0} en partant de la plus récente, modifie {1} nº {2}. Renvoie une version complète au même format."],
  "更新する表示を1つに絞れないため、元のままにしました": [
    "No single matching view found. The original is unchanged.", "未找到唯一匹配的视图，保留原样。", "找不到唯一相符的檢視，已保留原樣。", "일치하는 보기를 하나로 정할 수 없어 원본을 유지했습니다.",
    "Không tìm được một kết quả duy nhất. Đã giữ nguyên bản gốc.", "No hay una única vista coincidente. Se conservó la original.", "Não há uma visualização única correspondente. A original foi mantida.", "Keine eindeutige Ansicht gefunden. Das Original bleibt erhalten.", "Aucune vue unique correspondante. L’original est conservé."],
  "操作画面": ["Interactive view", "交互界面", "互動介面", "대화형 화면", "Màn hình tương tác", "Vista interactiva", "Vista interativa", "Interaktive Ansicht", "Vue interactive"],
  "変更履歴 · {0}": ["Version history · {0}", "版本历史 · {0}", "版本記錄 · {0}", "버전 기록 · {0}", "Lịch sử phiên bản · {0}", "Historial de versiones · {0}", "Histórico de versões · {0}", "Versionsverlauf · {0}", "Historique des versions · {0}"],
  "版の名前": ["Version name", "版本名称", "版本名稱", "버전 이름", "Tên phiên bản", "Nombre de la versión", "Nome da versão", "Versionsname", "Nom de la version"],
  "変更理由": ["Reason for change", "更改原因", "變更原因", "변경 이유", "Lý do thay đổi", "Motivo del cambio", "Motivo da alteração", "Änderungsgrund", "Motif de la modification"],
  "名前と変更理由を編集": ["Edit name and reason for change", "编辑名称和更改原因", "編輯名稱和變更原因", "이름과 변경 이유 편집", "Sửa tên và lý do thay đổi", "Editar nombre y motivo del cambio", "Editar nome e motivo da alteração", "Name und Änderungsgrund bearbeiten", "Modifier le nom et le motif du changement"],
  "タブを閉じた後も残すには、［履歴ごと保存］を使います。": ["Use Save with history to keep these details after closing the tab.", "使用“保存所有版本”可在关闭标签页后保留这些信息。", "使用「儲存所有版本」即可在關閉分頁後保留這些資訊。", "탭을 닫은 후에도 유지하려면 ‘기록과 함께 저장’을 사용하세요.", "Chọn Lưu cả lịch sử để giữ thông tin sau khi đóng thẻ.", "Usa Guardar con historial para conservar estos datos al cerrar la pestaña.", "Use Salvar com histórico para manter os dados depois de fechar a aba.", "Mit „Mit Verlauf speichern“ bleiben die Angaben nach dem Schließen des Tabs erhalten.", "Utilisez « Enregistrer avec l’historique » pour conserver ces informations après la fermeture de l’onglet."],
  "第{0}版": ["Version {0}", "第 {0} 版", "第 {0} 版", "버전 {0}", "Phiên bản {0}", "Versión {0}", "Versão {0}", "Version {0}", "Version {0}"],
  "全{0}版": ["{0} versions", "共 {0} 版", "共 {0} 版", "총 {0}개 버전", "{0} phiên bản", "{0} versiones", "{0} versões", "{0} Versionen", "{0} versions"],
  "初版": ["Original", "初版", "初版", "최초 버전", "Bản gốc", "Original", "Original", "Original", "Original"],
  "第{0}版から変更": ["From version {0}", "基于第 {0} 版", "基於第 {0} 版", "버전 {0}에서 변경", "Từ phiên bản {0}", "De la versión {0}", "Da versão {0}", "Aus Version {0}", "Depuis la version {0}"],
  "表示中": ["Current", "当前", "目前", "현재", "Hiện tại", "Actual", "Atual", "Aktuell", "Actuelle"],
  "比較": ["Compare", "比较", "比較", "비교", "So sánh", "Comparar", "Comparar", "Vergleichen", "Comparer"],
  "比較対象": ["Selected", "所选版本", "所選版本", "선택한 버전", "Đã chọn", "Seleccionada", "Selecionada", "Ausgewählt", "Sélectionnée"],
  "比較対象（閲覧のみ）": ["Selected (read-only)", "所选版本（只读）", "所選版本（唯讀）", "선택한 버전(읽기 전용)", "Đã chọn (chỉ đọc)", "Seleccionada (solo lectura)", "Selecionada (somente leitura)", "Ausgewählt (schreibgeschützt)", "Sélectionnée (lecture seule)"],
  "この版を開く": ["Open version", "打开此版", "開啟此版", "이 버전 열기", "Mở phiên bản", "Abrir versión", "Abrir versão", "Version öffnen", "Ouvrir cette version"],
  "履歴ごと保存": ["Save with history", "保存所有版本", "儲存所有版本", "기록과 함께 저장", "Lưu cả lịch sử", "Guardar con historial", "Salvar com histórico", "Mit Verlauf speichern", "Enregistrer avec l’historique"],
  "全{0}版を保存します。別の会話でも履歴を開けます。": ["Save all {0} versions and reopen them in other chats.", "保存全部 {0} 个版本，可在其他对话中打开。", "儲存全部 {0} 個版本，可在其他對話中開啟。", "버전 {0}개를 모두 저장합니다. 다른 대화에서도 열 수 있습니다.", "Lưu cả {0} phiên bản để mở trong cuộc trò chuyện khác.", "Guarda las {0} versiones para abrirlas en otros chats.", "Salve as {0} versões para abrir em outras conversas.", "Alle {0} Versionen speichern und in anderen Chats öffnen.", "Enregistrez les {0} versions pour les ouvrir dans d’autres conversations."],
  "変更前と比較": ["Compare changes", "与更改前比较", "與變更前比較", "변경 전과 비교", "So sánh thay đổi", "Comparar cambios", "Comparar alterações", "Änderungen vergleichen", "Comparer les modifications"],
  "比較を閉じる": ["Close comparison", "关闭对比", "關閉比較", "비교 닫기", "Đóng so sánh", "Cerrar comparación", "Fechar comparação", "Vergleich schließen", "Fermer la comparaison"],
  "変更前": ["Before", "更改前", "變更前", "변경 전", "Trước", "Antes", "Antes", "Vorher", "Avant"],
  "変更前（閲覧のみ）": ["Before (read-only)", "更改前（只读）", "變更前（唯讀）", "변경 전(읽기 전용)", "Trước (chỉ đọc)", "Antes (solo lectura)", "Antes (somente leitura)", "Vorher (schreibgeschützt)", "Avant (lecture seule)"],
  "変更後": ["After", "更改后", "變更後", "변경 후", "Sau", "Después", "Depois", "Nachher", "Après"],
  "同じ位置で比べたセルの違い　{0}件": ["Cell differences by position: {0}", "按位置比较的单元格差异：{0}", "按位置比較的儲存格差異：{0}", "위치별 셀 차이: {0}", "Số ô khác nhau theo vị trí: {0}", "Diferencias por posición de celda: {0}", "Diferenças por posição da célula: {0}", "Zellunterschiede nach Position: {0}", "Écarts par position de cellule : {0}"],
  "横に開く": ["Open alongside", "在旁边打开", "在旁邊開啟", "옆에 열기", "Mở bên cạnh", "Abrir al lado", "Abrir ao lado", "Daneben öffnen", "Ouvrir à côté"],
  "元の返事に戻る": ["Back to the reply", "返回原回复", "回到原回覆", "원래 답변으로 돌아가기", "Quay lại câu trả lời", "Volver a la respuesta", "Voltar à resposta", "Zurück zur Antwort", "Revenir à la réponse"],
  "元の返事が見つかりません": ["The original reply is unavailable", "找不到原回复", "找不到原回覆", "원래 답변을 찾지 못했습니다", "Không tìm thấy câu trả lời gốc", "No se encuentra la respuesta original", "Resposta original indisponível", "Antwort nicht gefunden", "Réponse d’origine introuvable"],
  "文献一覧": ["References", "参考文献", "參考文獻", "참고 문헌", "Tài liệu tham khảo", "Referencias", "Referências", "Quellen", "Références"],
})) {
  UI_MESSAGES_EN[key] = en;
  if (typeof UI_TRANSLATIONS !== "undefined") UI_TRANSLATIONS[key] = rest;
}
