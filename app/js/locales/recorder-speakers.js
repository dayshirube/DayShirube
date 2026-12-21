// Japanese labels, followed by English and the eight translation columns (see recorder.js).
for (const [key, [en, ...rest]] of Object.entries({
  "話者{0}": ["Speaker {0}", "发言人{0}", "發言者{0}", "화자 {0}", "Người nói {0}", "Persona {0}", "Pessoa {0}", "Person {0}", "Personne {0}"],
  "分ける": ["Tell apart", "区分", "區分", "구분하기", "Phân biệt", "Distinguir", "Distinguir", "Unterscheiden", "Distinguer"],
  "話している人も分けますか？\n初回だけ約{0}MB を取り寄せます。音声は PC の外に出ません。": ["Tell the speakers apart too?\nThis needs a one-time download of about {0} MB. The sound stays on your computer.", "要同时区分发言人吗？\n首次需要下载约 {0}MB。音频不会离开电脑。", "要同時區分發言者嗎？\n首次需要下載約 {0}MB。音訊不會離開電腦。", "말하는 사람도 구분할까요?\n처음 한 번 약 {0}MB를 내려받습니다. 소리는 PC 밖으로 나가지 않습니다.", "Phân biệt cả người nói?\nCần tải khoảng {0} MB một lần. Âm thanh không rời khỏi máy tính.", "¿Distinguir también a quienes hablan?\nRequiere una única descarga de unos {0} MB. El audio no sale de tu ordenador.", "Distinguir também quem fala?\nRequer um único download de cerca de {0} MB. O áudio não sai do computador.", "Auch die Sprechenden unterscheiden?\nDafür werden einmalig etwa {0} MB geladen. Der Ton bleibt auf deinem Computer.", "Distinguer aussi les personnes qui parlent ?\nUn téléchargement unique d’environ {0} Mo est nécessaire. Le son reste sur votre ordinateur."],
  "準備しています… {0}%": ["Setting up… {0}%", "正在准备… {0}%", "正在準備… {0}%", "준비 중… {0}%", "Đang chuẩn bị… {0}%", "Preparando… {0}%", "Preparando… {0}%", "Wird vorbereitet… {0} %", "Préparation… {0} %"],
  "話している人を調べています…": ["Finding who is speaking…", "正在识别发言人…", "正在辨識發言者…", "말하는 사람을 찾는 중…", "Đang xác định người nói…", "Identificando quién habla…", "Identificando quem fala…", "Sprechende werden erkannt…", "Identification des personnes…"],
  "話している人を分けずに続けます: {0}": ["Continuing without telling speakers apart: {0}", "将不区分发言人继续：{0}", "將不區分發言者繼續：{0}", "말하는 사람을 구분하지 않고 계속합니다: {0}", "Tiếp tục mà không phân biệt người nói: {0}", "Se continúa sin distinguir a quienes hablan: {0}", "Continuando sem distinguir quem fala: {0}", "Weiter ohne Unterscheidung der Sprechenden: {0}", "Suite sans distinguer les personnes : {0}"],
})) {
  UI_MESSAGES_EN[key] = en;
  if (typeof UI_TRANSLATIONS !== "undefined") UI_TRANSLATIONS[key] = rest;
  ["zh-Hans", "zh-Hant", "ko", "vi", "es", "pt-BR", "de", "fr"].forEach((lang, i) => {
    if (UI_MESSAGES[lang]) UI_MESSAGES[lang][key] = rest[i];
  });
}
