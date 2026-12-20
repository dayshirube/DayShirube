/* Messages for AI CLI updates (features/cli-updates.js). Columns after English: zh-Hans, zh-Hant, ko, vi, es, pt-BR, de, fr. */
"use strict";

for (const [key, [en, ...rest]] of Object.entries({
  "最新の版です": ["Up to date", "已是最新版本", "已是最新版本", "최신 버전입니다", "Đang là bản mới nhất", "Está actualizado", "Está atualizado", "Auf dem neuesten Stand", "À jour"],
  "版 {0} が出ています": ["Version {0} is available", "版本 {0} 已发布", "版本 {0} 已推出", "버전 {0}이(가) 나왔습니다", "Đã có phiên bản {0}", "La versión {0} está disponible", "A versão {0} está disponível", "Version {0} ist verfügbar", "La version {0} est disponible"],
  "DayShirube には版 {0} 以降が必要です": ["DayShirube needs version {0} or later", "DayShirube 需要 {0} 或更高版本", "DayShirube 需要 {0} 或更新版本", "DayShirube에는 버전 {0} 이상이 필요합니다", "DayShirube cần phiên bản {0} trở lên", "DayShirube necesita la versión {0} o posterior", "O DayShirube precisa da versão {0} ou posterior", "DayShirube benötigt Version {0} oder neuer", "DayShirube nécessite la version {0} ou ultérieure"],
  "{0} を開いて更新": ["Open {0} to update", "打开 {0} 进行更新", "開啟 {0} 進行更新", "{0} 열어서 업데이트", "Mở {0} để cập nhật", "Abrir {0} para actualizar", "Abrir {0} para atualizar", "{0} zum Aktualisieren öffnen", "Ouvrir {0} pour mettre à jour"],
  "今すぐ更新": ["Update now", "立即更新", "立即更新", "지금 업데이트", "Cập nhật ngay", "Actualizar ahora", "Atualizar agora", "Jetzt aktualisieren", "Mettre à jour"],
  "更新を確かめる": ["Check for updates", "检查更新", "檢查更新", "업데이트 확인", "Kiểm tra bản cập nhật", "Buscar actualizaciones", "Verificar atualizações", "Nach Updates suchen", "Rechercher des mises à jour"],
  "CLI を更新しています…": ["Updating the CLI…", "正在更新 CLI…", "正在更新 CLI…", "CLI를 업데이트하는 중…", "Đang cập nhật CLI…", "Actualizando la CLI…", "Atualizando a CLI…", "CLI wird aktualisiert…", "Mise à jour de la CLI…"],
  "版 {0} に更新しました": ["Updated to version {0}", "已更新到版本 {0}", "已更新至版本 {0}", "버전 {0}(으)로 업데이트했습니다", "Đã cập nhật lên phiên bản {0}", "Actualizado a la versión {0}", "Atualizado para a versão {0}", "Auf Version {0} aktualisiert", "Mis à jour vers la version {0}"],
  "更新しても版が変わりませんでした": ["The version did not change after updating", "更新后版本没有变化", "更新後版本沒有變化", "업데이트해도 버전이 바뀌지 않았습니다", "Phiên bản không đổi sau khi cập nhật", "La versión no cambió tras actualizar", "A versão não mudou após a atualização", "Die Version hat sich nicht geändert", "La version n'a pas changé après la mise à jour"],
  "{0} を開きました。アプリが更新されると、新しい版を使います": ["Opened {0}. The new version is used once the app has updated", "已打开 {0}。应用更新后将使用新版本", "已開啟 {0}。應用程式更新後將使用新版本", "{0}을(를) 열었습니다. 앱이 업데이트되면 새 버전을 사용합니다", "Đã mở {0}. Bản mới sẽ được dùng sau khi ứng dụng cập nhật", "Se abrió {0}. La nueva versión se usará cuando la app se actualice", "{0} foi aberto. A nova versão será usada quando o app for atualizado", "{0} wurde geöffnet. Die neue Version wird nach dem Update der App verwendet", "{0} est ouvert. La nouvelle version sera utilisée après la mise à jour de l'app"],
  "CLI を更新できませんでした": ["Could not update the CLI", "无法更新 CLI", "無法更新 CLI", "CLI를 업데이트하지 못했습니다", "Không thể cập nhật CLI", "No se pudo actualizar la CLI", "Não foi possível atualizar a CLI", "CLI konnte nicht aktualisiert werden", "Impossible de mettre à jour la CLI"],
  "時間内に終わりませんでした": ["It did not finish in time", "未能在时限内完成", "未能在時限內完成", "시간 안에 끝나지 않았습니다", "Không hoàn tất kịp thời gian", "No terminó a tiempo", "Não terminou a tempo", "Nicht rechtzeitig fertig geworden", "L'opération n'a pas fini à temps"],
  "入れたときと同じ方法で更新してください": ["Update it the same way you installed it", "请用安装时的方式更新", "請用安裝時的方式更新", "설치할 때와 같은 방법으로 업데이트하세요", "Hãy cập nhật theo cách bạn đã cài đặt", "Actualízala del mismo modo que la instalaste", "Atualize do mesmo modo que instalou", "Bitte auf dem Installationsweg aktualisieren", "Mettez à jour de la même façon que lors de l'installation"],
  "CLI の更新あり": ["CLI update", "CLI 有更新", "CLI 有更新", "CLI 업데이트 있음", "Có bản cập nhật CLI", "CLI por actualizar", "Atualização da CLI", "CLI-Update", "Mise à jour CLI"],
  "CLI の更新が必要": ["CLI update needed", "需要更新 CLI", "需要更新 CLI", "CLI 업데이트 필요", "Cần cập nhật CLI", "Actualiza la CLI", "Atualize a CLI", "CLI-Update nötig", "Mise à jour CLI requise"],
  "この AI のチャットが動いています。終わってから更新してください": ["A chat is using this AI. Update after it finishes", "有聊天正在使用此 AI。请在结束后更新", "有聊天正在使用此 AI。請在結束後更新", "이 AI를 사용하는 채팅이 실행 중입니다. 끝난 뒤 업데이트하세요", "Có cuộc trò chuyện đang dùng AI này. Hãy cập nhật sau khi xong", "Hay un chat usando esta IA. Actualiza cuando termine", "Há um chat usando esta IA. Atualize quando terminar", "Ein Chat nutzt diese KI. Bitte danach aktualisieren", "Un chat utilise cette IA. Mettez à jour une fois terminé"],
})) {
  UI_MESSAGES_EN[key] = en;
  if (typeof UI_TRANSLATIONS !== "undefined") UI_TRANSLATIONS[key] = rest;
}
