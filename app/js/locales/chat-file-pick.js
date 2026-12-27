// Japanese labels, followed by English and the eight translation columns.
for (const [key, [en, ...rest]] of Object.entries({
  "Finder で表示": ["Show in Finder","在访达中显示","在 Finder 中顯示","Finder에서 보기","Hiện trong Finder","Mostrar en el Finder","Mostrar no Finder","Im Finder zeigen","Afficher dans le Finder"],
  "フォルダで表示": ["Show in folder","在文件夹中显示","在資料夾中顯示","폴더에서 보기","Hiện trong thư mục","Mostrar en la carpeta","Mostrar na pasta","Im Ordner zeigen","Afficher dans le dossier"],
  "ファイルをコピー": ["Copy file","复制文件","複製檔案","파일 복사","Sao chép tệp","Copiar archivo","Copiar arquivo","Datei kopieren","Copier le fichier"],
  "{0} をコピーしました。貼り付け先で ⌘V を押せます": ["Copied {0}. Press ⌘V where you want it","已复制 {0}。在目标位置按 ⌘V 粘贴","已複製 {0}。在目標位置按 ⌘V 貼上","{0}을(를) 복사했습니다. 붙여넣을 곳에서 ⌘V를 누르세요","Đã sao chép {0}. Nhấn ⌘V ở nơi cần dán","{0} copiado. Pulsa ⌘V donde quieras pegarlo","{0} copiado. Pressione ⌘V onde quiser colar","{0} kopiert. Am Ziel ⌘V drücken","{0} copié. Appuyez sur ⌘V à l’endroit voulu"],
  "{0} をコピーしました。貼り付け先で Ctrl+V を押せます": ["Copied {0}. Press Ctrl+V where you want it","已复制 {0}。在目标位置按 Ctrl+V 粘贴","已複製 {0}。在目標位置按 Ctrl+V 貼上","{0}을(를) 복사했습니다. 붙여넣을 곳에서 Ctrl+V를 누르세요","Đã sao chép {0}. Nhấn Ctrl+V ở nơi cần dán","{0} copiado. Pulsa Ctrl+V donde quieras pegarlo","{0} copiado. Pressione Ctrl+V onde quiser colar","{0} kopiert. Am Ziel Strg+V drücken","{0} copié. Appuyez sur Ctrl+V à l’endroit voulu"],
  "ファイルをコピーできませんでした: {0}": ["Could not copy the file: {0}","无法复制文件：{0}","無法複製檔案：{0}","파일을 복사하지 못했습니다: {0}","Không sao chép được tệp: {0}","No se pudo copiar el archivo: {0}","Não foi possível copiar o arquivo: {0}","Datei konnte nicht kopiert werden: {0}","Impossible de copier le fichier : {0}"],
})) {
  UI_MESSAGES.en[key] = en;
  if (typeof UI_TRANSLATIONS !== "undefined") UI_TRANSLATIONS[key] = rest;
  ["zh-Hans", "zh-Hant", "ko", "vi", "es", "pt-BR", "de", "fr"].forEach((lang, i) => {
    if (UI_MESSAGES[lang]) UI_MESSAGES[lang][key] = rest[i];
  });
}
