"use strict";
const words = chrome.i18n.getUILanguage().startsWith("ja") ? {
  intro: "入力先を確認してください。登録・変更画面では新しいパスワードを作れます。",
  open: "Dev でパスワードを選ぶ",
  unsupported: "HTTPS のページで、空のパスワード欄を開いてください。",
  waiting: "DayShirube Dev で入力先を確認してください。",
  offline: "Dev に接続できません。アプリと Chrome 連携の設定を確認してください。",
  busy: "別の入力を確認中です。", cancel: "入力を中止しました。",
  missing: "このサイトのパスワードは保管庫にありません。",
  locked: "Dev で「パスワード」を設定してください。",
  done: "入力しました。生成した場合は、手続き後に Dev の「パスワード」で保存してください。",
} : {
  intro: "Check this site before filling. You can also generate a password on registration and reset pages.",
  open: "Choose a password in Dev",
  unsupported: "Open an empty password field on an HTTPS page.",
  waiting: "Confirm the destination in DayShirube Dev.",
  offline: "Check that Dev is running and connected to Chrome.",
  busy: "Another request is pending.", cancel: "Filling cancelled.",
  missing: "No password saved for this site.", locked: "Set up Passwords in Dev.",
  done: "Filled. Save generated passwords in Dev after completing the change."
};
const translated = {
  // zh-Hans, zh-Hant, ko, vi, es, pt-BR, de, fr
  intro: ["请确认网站。注册或更改密码时可生成新密码。","請確認網站。註冊或變更密碼時可產生新密碼。","사이트를 확인하세요. 가입하거나 비밀번호를 변경할 때 새 비밀번호를 만들 수 있습니다.","Kiểm tra trang web. Bạn có thể tạo mật khẩu mới khi đăng ký hoặc đổi mật khẩu.","Comprueba el sitio. Puedes generar una contraseña al registrarte o cambiarla.","Confira o site. Você pode gerar uma senha ao se cadastrar ou trocar a senha.","Prüfe die Website. Beim Registrieren oder Ändern kannst du ein Passwort erstellen.","Vérifiez le site. Vous pouvez générer un mot de passe lors de l’inscription ou du changement."],
  open: ["在 Dev 中选择密码","在 Dev 選擇密碼","Dev에서 비밀번호 선택","Chọn mật khẩu trong Dev","Elegir contraseña en Dev","Escolher senha no Dev","Passwort in Dev auswählen","Choisir dans Dev"],
  unsupported: ["请在 HTTPS 页面打开空密码框。","請在 HTTPS 頁面開啟空白密碼欄。","HTTPS 페이지에서 빈 비밀번호란을 여세요.","Mở ô mật khẩu trống trên trang HTTPS.","Abre un campo de contraseña vacío en una página HTTPS.","Abra um campo de senha vazio em uma página HTTPS.","Öffne ein leeres Passwortfeld auf einer HTTPS-Seite.","Ouvrez un champ de mot de passe vide sur une page HTTPS."],
  waiting: ["请在 DayShirube Dev 确认网站。","請在 DayShirube Dev 確認網站。","DayShirube Dev에서 사이트를 확인하세요.","Xác nhận trang trong DayShirube Dev.","Confirma el sitio en DayShirube Dev.","Confirme o site no DayShirube Dev.","Bestätige die Website in DayShirube Dev.","Confirmez le site dans DayShirube Dev."],
  offline: ["请检查 Dev 是否运行并已连接 Chrome。","請檢查 Dev 是否已啟動並連接 Chrome。","Dev 실행 및 Chrome 연결 상태를 확인하세요.","Kiểm tra Dev và kết nối với Chrome.","Comprueba que Dev esté abierto y conectado a Chrome.","Confira se o Dev está aberto e conectado ao Chrome.","Prüfe, ob Dev läuft und mit Chrome verbunden ist.","Vérifiez que Dev est ouvert et connecté à Chrome."],
  busy: ["另一请求正在等待确认。","另一個要求正在等待確認。","다른 요청이 대기 중입니다.","Có yêu cầu khác đang chờ.","Hay otra solicitud pendiente.","Outra solicitação está pendente.","Eine weitere Anfrage wartet.","Une autre demande est en attente."],
  cancel: ["已取消填写。","已取消填入。","입력이 취소되었습니다.","Đã hủy điền.","Se canceló el llenado.","Preenchimento cancelado.","Ausfüllen abgebrochen.","Remplissage annulé."],
  missing: ["未保存该网站的密码。","未儲存此網站的密碼。","이 사이트에 저장한 비밀번호가 없습니다.","Chưa lưu mật khẩu cho trang này.","No hay contraseña guardada para este sitio.","Nenhuma senha salva para este site.","Kein Passwort für diese Website gespeichert.","Aucun mot de passe enregistré pour ce site."],
  locked: ["请在 Dev 中设置密码库。","請在 Dev 設定密碼庫。","Dev에서 비밀번호 보관함을 설정하세요.","Thiết lập mật khẩu trong Dev.","Configura las contraseñas en Dev.","Configure as senhas no Dev.","Richte Passwörter in Dev ein.","Configurez les mots de passe dans Dev."],
  done: ["已填入。完成更改后请在 Dev 中保存新密码。","已填入。完成變更後請在 Dev 儲存新密碼。","입력했습니다. 변경 후 Dev에서 새 비밀번호를 저장하세요.","Đã điền. Hãy lưu mật khẩu mới trong Dev sau khi đổi.","Listo. Guarda la contraseña nueva en Dev cuando termines.","Preenchido. Salve a nova senha no Dev após a alteração.","Ausgefüllt. Speichere das neue Passwort nach der Änderung in Dev.","Champs remplis. Enregistrez le nouveau mot de passe dans Dev après le changement."],
};
const locale = chrome.i18n.getUILanguage();
const column = /^zh-(TW|HK|Hant)/i.test(locale) ? 1 : ["zh", "zh-Hant", "ko", "vi", "es", "pt", "de", "fr"].indexOf(locale.split("-")[0]);
if (column >= 0) for (const [key, row] of Object.entries(translated)) words[key] = row[column];
