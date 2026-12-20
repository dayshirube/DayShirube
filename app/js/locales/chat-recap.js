// Japanese labels, followed by English and the eight translation columns.
for (const [key, [en, ...rest]] of Object.entries({
  "これまでの内容を聞く": ["Hear what this chat is about","听听此对话的概要","聽聽此對話的概要","이 대화의 내용 듣기","Nghe tóm tắt cuộc trò chuyện","Escuchar de qué trata este chat","Ouvir do que trata este chat","Anhören, worum es hier geht","Écouter le résumé de ce chat"],
  "2〜3文にまとめて、文字と声で出します": ["A two or three sentence summary, shown and read aloud","以两三句话总结，并显示和朗读","以兩三句話總結，並顯示和朗讀","두세 문장으로 요약해 글과 음성으로 알려 줍니다","Tóm tắt trong hai hoặc ba câu, hiển thị và đọc to","Un resumen de dos o tres frases, en texto y voz","Um resumo de duas ou três frases, em texto e voz","Zwei bis drei Sätze, angezeigt und vorgelesen","Deux ou trois phrases, affichées et lues à voix haute"],
  "これまでの内容": ["So far","目前概要","目前概要","지금까지의 내용","Nội dung đến nay","Hasta ahora","Até agora","Bisher","Jusqu’ici"],
  "これまでの内容をまとめています…": ["Summarizing this chat…","正在总结此对话…","正在總結此對話…","대화를 요약하는 중…","Đang tóm tắt cuộc trò chuyện…","Resumiendo este chat…","Resumindo este chat…","Chat wird zusammengefasst…","Résumé du chat en cours…"],
  "まとめを読み上げる": ["Read summary aloud","朗读概要","朗讀概要","요약 읽기","Đọc bản tóm tắt","Leer el resumen","Ler o resumo","Zusammenfassung vorlesen","Lire le résumé"],
  "まとめを閉じる": ["Close summary","关闭概要","關閉概要","요약 닫기","Đóng bản tóm tắt","Cerrar el resumen","Fechar o resumo","Zusammenfassung schließen","Fermer le résumé"],
  "まとめを作れませんでした。もう一度お試しください": ["Could not summarize this chat. Please try again","无法总结此对话，请重试","無法總結此對話，請重試","요약하지 못했습니다. 다시 시도해 주세요","Không thể tóm tắt. Vui lòng thử lại","No se pudo resumir. Inténtalo de nuevo","Não foi possível resumir. Tente novamente","Zusammenfassung fehlgeschlagen. Bitte erneut versuchen","Résumé impossible. Veuillez réessayer"],
})) {
  UI_MESSAGES_EN[key] = en;
  if (typeof UI_TRANSLATIONS !== "undefined") UI_TRANSLATIONS[key] = rest;
  ["zh-Hans", "zh-Hant", "ko", "vi", "es", "pt-BR", "de", "fr"].forEach((lang, i) => {
    if (UI_MESSAGES[lang]) UI_MESSAGES[lang][key] = rest[i];
  });
}
