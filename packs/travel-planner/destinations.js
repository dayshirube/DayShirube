(() => {
  const checked = "2026-12-02";
  const lisbon = "https://www.visitlisboa.com/en/places/";
  const seoul = "https://english.visitseoul.net/";
  const bukchon = seoul + "area/Bukchon-Hanok-Village/ENP000261";
  const cities = [
    {
      id: "lisbon", name: "リスボン", english: "Lisbon", country: "ポルトガル", currency: "EUR",
      theme: "坂の街とテージョ川",
      description: "アルファマの赤い屋根を見渡し、川沿いのベレンへ。旅の締めくくりにファドを聴く。",
      photoTitle: "Lisboa Sunrise - Miradouro das Portas do Sol",
      image: "assets/lisbon.webp", alt: "朝焼けのアルファマ。ポルタス・ド・ソル展望台から見下ろす屋根とテージョ川",
      credit: "Theo Crazzolara · CC BY 2.0",
      source: "https://commons.wikimedia.org/wiki/File:Lisboa_Sunrise_-_Miradouro_das_Portas_do_Sol_(48659416258).jpg",
      licenseUrl: "https://creativecommons.org/licenses/by/2.0/",
      items: [
        { id: "l-square", kind: "sight", name: "コメルシオ広場", day: 1, time: "10:00", end: "11:00",
          place: "バイシャ", lat: 38.7077, lon: -9.1365, amount: 0,
          address: "Praça do Comércio, 1100-148 Lisboa", hours: "川に面した屋外の広場。観光局の案内に開閉時刻の記載はない。",
          note: "黄色い回廊をくぐってテージョ川の岸へ。広場の散策のみ。", url: lisbon + "praca-do-comercio-terreiro-do-paco" },
        { id: "l-view", kind: "sight", name: "サンタ・ルジア展望台", day: 1, time: "14:00", end: "15:00", moveMin: 20, moveBy: "徒歩",
          place: "アルファマ", lat: 38.7118, lon: -9.1306, amount: 0,
          address: "Largo das Portas do Sol e de Santa Luzia, Lisboa", hours: "屋外の展望テラス。観光局の案内に開閉時刻の記載はない。",
          note: "絵タイルのパネルを見てからテラスへ。広場からは石畳の上り坂なので、休憩を挟む。", url: lisbon + "miradouro-de-santa-luzia" },
        { id: "l-stay", kind: "stay", name: "ホテル・リスボア・プラザ", day: 1, time: "17:00", moveMin: 25, moveBy: "地下鉄・徒歩",
          place: "リベルダーデ大通り周辺", lat: 38.7179, lon: -9.1451, amount: 280,
          address: "Travessa do Salitre 7, 1269-066 Lisboa", hours: "チェックアウトは12:00まで。入室可能な時刻は予約内容を確認。",
          note: "仮予算は1室2泊分。希望日の宿泊料・朝食・市の宿泊税を確認して更新する。", url: "https://lisbonheritagehotels.com/faqs-heritage-lisboa-plaza/" },
        { id: "l-ride", kind: "move", name: "フィゲイラ広場からベレンへ", day: 2, time: "09:00", end: "09:40",
          place: "フィゲイラ広場", lat: 38.7136, lon: -9.1373, mode: "市電・バス（15E）",
          address: "Praça da Figueira → Mosteiro Jerónimos, Lisboa", hours: "15EのAlgés方面。公式の路線ページで利用する停留所・方向の時刻表を開く。",
          closed: "停留所の変更や代行輸送は、乗車当日のCARRISの案内を確認。",
          note: "15Eの当日の運行案内を確認。工事や区間によってバスで運行することがある。", url: "https://www.carris.pt/viaje/carreiras/15E" },
        { id: "l-monastery", kind: "sight", name: "ジェロニモス修道院", day: 2, time: "10:30", end: "12:30", moveMin: 5, moveBy: "徒歩",
          place: "ベレン", lat: 38.6979, lon: -9.2068,
          address: "Praça do Império, 1400-206 Lisboa", hours: "回廊 09:30〜17:30、最終入場17:00。教会は別時間。",
          closed: "月曜、1月1日、復活祭の日曜、5月1日、6月13日、12月25日。国の行事による臨時休館あり。",
          note: "石彫が連なる回廊を訪ねる。入場枠と休館日を確かめ、チケット代を加える。", url: "https://mosteirojeronimos.torrebelem.gov.pt/en/visitar" },
        { id: "l-pastry", kind: "food", name: "パステイス・デ・ベレン", day: 2, time: "13:00", end: "13:45", moveMin: 5, moveBy: "徒歩",
          place: "Rua de Belém", lat: 38.6975, lon: -9.2032, amount: 8,
          address: "Rua de Belém 84–92, 1300-085 Lisboa", hours: "08:00〜21:00。7〜9月は22:00まで。12月24・25・31日と1月1日は19:00まで。",
          closed: "年中営業。年末年始は短縮営業。",
          note: "焼き菓子と飲み物の休憩。8ユーロは1人分の仮予算。", url: "https://pasteisdebelem.pt/en/contact/" },
        { id: "l-music", kind: "sight", name: "ファド博物館", day: 3, time: "10:30", end: "12:00",
          place: "アルファマ", lat: 38.7112, lon: -9.1274,
          address: "Largo do Chafariz de Dentro 1, 1100-139 Lisboa", hours: "10:00〜18:00、最終入館17:30。",
          closed: "月曜、1月1日、5月1日、12月24・25・31日。",
          note: "昔の録音を聴き比べながら、街の歌の歴史をたどる。訪問日の開館情報を確認。", url: "https://www.museudofado.pt/en/visit" },
        { id: "l-maat", kind: "sight", name: "MAAT（美術・建築・技術博物館）",
          place: "ベレンの河岸", lat: 38.6959, lon: -9.1944,
          address: "Avenida Brasília, Belém, 1300-598 Lisboa", hours: "10:00〜19:00。12月24・31日は15:00閉館。混雑時は窓口が早く締め切られる。",
          closed: "火曜、1月1日、5月1日、12月25日。",
          note: "ベレンで時間が取れたら。川沿いの新館と発電所の建物を巡る。", url: "https://www.maat.pt/en/plan-a-visit" }
      ],
      guide: [
        { id: "l-culture", kind: "culture", title: "夕食は少し遅めに", note: "ポルトガル観光局が案内する夕食の目安は19時半〜22時半。早い時間に食べたい日は店の営業開始時刻を確かめる。", url: "https://www.visitportugal.com/en/node/195722" },
        { id: "l-etiquette", kind: "manners", title: "地下鉄ではドアの脇で待つ", note: "リスボン地下鉄は降りる人が先。乗ったら扉の周りを空け、大きな荷物が通路に出ないようにする。", url: "https://www.metrolisboa.pt/en/better-manners-better-rides/" },
        { id: "l-tax", kind: "law", title: "市の宿泊税を宿代に見込む", note: "リスボン市の対象施設では、成人の宿泊税は1人1泊4ユーロ。連泊では1滞在7泊が上限。予約額に含まれるかを確認する。", url: "https://informacoeseservicos.lisboa.pt/fileadmin/informacoes_servicos/pedidos/pagamentos_taxas_tarifas/taxa_turistica_flyer_2024_EN.pdf" }
      ]
    },
    {
      id: "kyoto", name: "京都", english: "Kyoto", country: "日本", currency: "JPY",
      theme: "東山の路地と嵐山の水辺",
      description: "東山から祇園へ坂を下り、翌日は嵐山の川辺に出る。最後の昼は錦市場で。",
      photoTitle: "Yasaka-dori early morning with street lanterns and the Tower of Yasaka (Hokan-ji Temple), Kyoto, Japan",
      image: "assets/kyoto.webp", alt: "早朝の八坂通。軒下の明かりと町家の向こうに見える法観寺の五重塔",
      credit: "Basile Morin · CC BY-SA 4.0",
      source: "https://commons.wikimedia.org/wiki/File:Yasaka-dori_early_morning_with_street_lanterns_and_the_Tower_of_Yasaka_(Hokan-ji_Temple),_Kyoto,_Japan.jpg",
      licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
      items: [
        { id: "k-temple", kind: "sight", name: "清水寺", day: 1, time: "09:00", end: "10:30",
          place: "東山・清水", lat: 34.9949, lon: 135.7850,
          address: "京都市東山区清水一丁目294", hours: "通常06:00〜18:00。7・8月は18:30まで。夜間特別拝観・行事の日は公式の参拝案内を確認。",
          note: "本堂の舞台から東山を望む。参道の坂を歩く時間と拝観料を見込む。", url: "https://www.kiyomizudera.or.jp/news/open-hour.php" },
        { id: "k-shrine", kind: "sight", name: "八坂神社", day: 1, time: "14:00", end: "15:00", moveMin: 25, moveBy: "徒歩",
          place: "祇園", lat: 35.0036, lon: 135.7785, amount: 0,
          address: "京都市東山区祇園町北側625", hours: "境内の参拝は24時間。社務所は09:00〜17:00。",
          note: "東山の町並みを抜けて境内へ。祇園祭ゆかりの神社を参拝する。", url: "https://www.yasaka-jinja.or.jp/access/" },
        { id: "k-stay", kind: "stay", name: "ホテルオークラ京都", day: 1, time: "16:00", moveMin: 20, moveBy: "徒歩",
          place: "河原町御池", lat: 35.0117, lon: 135.7692, amount: 48000,
          address: "京都市中京区一之船入町537番地の4（河原町御池）", hours: "標準はチェックイン15:00、チェックアウト11:00。予約したプランの案内を確認。",
          note: "仮予算は1室2泊分。予約時に宿泊料・税・朝食の有無を確認する。", url: "https://www.hotel.kyoto/okura/" },
        { id: "k-train", kind: "move", name: "京都河原町駅から嵐山駅へ", day: 2, time: "09:00", end: "09:35",
          place: "阪急・京都河原町駅", lat: 35.0038, lon: 135.7687, mode: "阪急電車",
          address: "阪急京都河原町駅 → 桂駅で嵐山線に乗り換え → 阪急嵐山駅", hours: "京都河原町駅の大阪梅田方面。平日と土曜・休日の時刻表を選び、桂駅での接続を確認。",
          closed: "運行状況は当日、阪急電鉄の公式案内を確認。",
          note: "桂駅で嵐山線に乗り換える。乗車する列車と運賃は当日の時刻表で確認。", url: "https://www.hankyu.co.jp/station/kawaramachi.html" },
        { id: "k-bridge", kind: "sight", name: "渡月橋", day: 2, time: "10:30", end: "11:30", moveMin: 10, moveBy: "徒歩",
          place: "嵐山", lat: 35.0134, lon: 135.6778, amount: 0,
          address: "京都市右京区嵯峨中ノ島町", hours: "屋外の橋を散策。京都市観光案内では営業時間の設定なし。",
          note: "橋を渡って桂川の岸へ。上流の山並みを眺めながら休憩する。", url: "https://ja.kyoto.travel/tourism/single01.php?category_id=8&tourism_id=2682" },
        { id: "k-market", kind: "food", name: "錦平野で昼御膳", day: 3, time: "11:30", end: "12:30",
          place: "錦市場・堺町通", lat: 35.0049511, lon: 135.7634788, amount: 1800,
          address: "京都市中京区錦小路通堺町東入ル中魚屋町489-1", hours: "朝食08:30〜10:15、昼御膳11:00〜16:00。売り切れで終了することがある。",
          closed: "年末年始・臨時休業あり。訪問前に店舗案内を確認。",
          note: "錦市場の惣菜店で、だし巻きを使った昼食。1,800円は1人分の仮予算。", url: "https://nishikihirano.com/jp/shopinfo/" },
        { id: "k-nanzenji", kind: "sight", name: "南禅寺の水路閣",
          place: "左京区・南禅寺", lat: 35.0115, lon: 135.7933,
          address: "京都市左京区南禅寺福地町", hours: "水路閣は境内の屋外。方丈・三門などの有料拝観は3〜11月08:40〜17:00、12〜2月08:40〜16:30。受付は各20分前まで。",
          closed: "12月28〜31日の一般拝観は休み。水路閣の散策と有料施設の拝観は別。",
          note: "東山をもう少し歩きたい日に。境内に残る赤れんがの水路を訪ねる。", url: "https://nanzenji.or.jp/about_rinzaishu/visit" }
      ],
      guide: [
        { id: "k-culture", kind: "culture", title: "神社とお寺の参拝", note: "神社では手水で身を清めてお参りする。お寺では静かに手を合わせ、堂内は靴を脱ぐ案内があるか確かめる。", url: "https://www.japan.travel/en/guide/shrine-and-temple-traditions/" },
        { id: "k-etiquette", kind: "manners", title: "祇園では私道と撮影の表示を確認", note: "花見小路周辺には住まいとお茶屋が並ぶ。通行を止めて舞妓さんを撮らず、立入禁止の私道は避ける。", url: "https://plus.kyoto.travel/entry/manner_kyoto" },
        { id: "k-law", kind: "law", title: "路上喫煙の対策強化区域", note: "京都市は市内全域の屋外公共空間で路上喫煙をしない努力義務を定めている。清水・祇園などの指定区域では違反が過料の対象。市の区域図を確認する。", url: "https://www.city.kyoto.lg.jp/bunshi/page/0000291969.html" }
      ]
    },
    {
      id: "seoul", name: "ソウル", english: "Seoul", country: "韓国", currency: "KRW",
      theme: "王宮と韓屋の路地",
      description: "仁寺洞を拠点に、景福宮と北村を歩く。川沿いをたどった先の市場で緑豆チヂミを味わう。",
      photoTitle: "경복궁경회루",
      image: "assets/seoul.webp", alt: "雪の景福宮。池のほとりの慶会楼と枝に積もった雪",
      credit: "신재미 · CC BY 4.0",
      source: "https://commons.wikimedia.org/wiki/File:%EA%B2%BD%EB%B3%B5%EA%B6%81%EA%B2%BD%ED%9A%8C%EB%A3%A8.jpg",
      licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
      items: [
        { id: "s-rail", kind: "move", name: "仁川空港からソウル駅へ", day: 1, time: "10:00", end: "11:00",
          place: "ソウル駅（到着）", lat: 37.5547, lon: 126.9707, mode: "空港鉄道 A’REX",
          address: "仁川国際空港 第2・第1ターミナル駅 → ソウル駅", hours: "直通列車の一例は第2ターミナル10:00発、第1ターミナル10:08発、ソウル駅10:51着。利用日の時刻表を確認。一般列車は別ダイヤ。",
          note: "直通列車と一般列車がある。空港の到着ターミナルと乗車時刻に合わせて選ぶ。", url: "https://www.airportrailroad.com/train/express/info" },
        { id: "s-craft", kind: "sight", name: "サムジキル", day: 1, time: "14:00", end: "15:30", moveMin: 30, moveBy: "地下鉄・徒歩",
          place: "仁寺洞", lat: 37.5744, lon: 126.9845, amount: 0,
          address: "44 Insadong-gil, Jongno-gu, Seoul", hours: "10:30〜20:30（現地時間）。",
          closed: "正月・秋夕の営業日は公式案内を確認。",
          note: "中庭を囲む回廊を上りながら工芸店を巡る。買い物代は別に加える。", url: seoul + "shopping/Ssamzi-gil/ENP037934" },
        { id: "s-stay", kind: "stay", name: "ナインツリー・バイ・パルナス ソウル仁寺洞", day: 1, time: "16:00", moveMin: 10, moveBy: "徒歩",
          place: "鍾路区・仁寺洞キル", lat: 37.5744, lon: 126.9831, amount: 320000,
          address: "49 Insadong-gil, Jongno-gu, Seoul", hours: "公式の客室案内ではチェックイン15:00、チェックアウト12:00。予約したプランの条件を優先。",
          note: "仮予算は1室2泊分。予約時に宿泊料と税の合計を確認して更新する。", url: "https://www.ninetreehotels.com/en/insadong/room/quad-suite" },
        { id: "s-palace", kind: "sight", name: "景福宮", day: 2, time: "09:30", end: "12:00",
          place: "鍾路区・光化門", lat: 37.5788, lon: 126.9769,
          address: "161 Sajik-ro, Jongno-gu, Seoul", hours: "09:00開門。11〜2月は17:00、3〜5月・9〜10月は18:00、6〜8月は18:30閉門。最終入場は各1時間前。",
          closed: "火曜。祝日と重なれば開宮し、その後最初の平日が休宮。",
          note: "正殿から池の慶会楼へ。原則火曜休宮。日付を決めたら観覧案内を確認する。", url: seoul + "PalaceArea/Gyeongbokgung/ENP000072" },
        { id: "s-hanok", kind: "sight", name: "北村韓屋村", day: 2, time: "14:00", end: "15:30", moveMin: 15, moveBy: "徒歩",
          place: "北村・嘉会洞", lat: 37.5826, lon: 126.9839, amount: 0,
          address: "北村一帯・嘉会洞。案内拠点は37 Gyedong-gil, Jongno-gu, Seoul", hours: "観光客がレッドゾーンに入れるのは10:00〜17:00。指定区域はリンク先の地図で確認。",
          closed: "指定区域は毎日時間制限あり。",
          note: "韓屋が連なる住宅街を静かに歩く。訪問可能な時間と区域を地図で確かめる。", url: bukchon },
        { id: "s-river", kind: "sight", name: "清渓川の遊歩道", day: 3, time: "09:30", end: "10:30",
          place: "清渓広場", lat: 37.5699, lon: 126.9776, amount: 0,
          address: "出発地点：清渓広場（1 Cheonggyecheon-ro, Jongno-gu, Seoul）", hours: "遊歩道は通常24時間。川沿いを歩く前に現地の案内を確認。",
          closed: "大雨・増水時は入場規制あり。",
          note: "広場から水辺に下り、東に向かって川沿いを散策する。", url: seoul + "tours/CheonggyecheonStream/ENP000034" },
        { id: "s-market", kind: "food", name: "スニネ・ピンデトッ", day: 3, time: "12:00", end: "13:00", moveMin: 25, moveBy: "徒歩",
          place: "鍾路区・広蔵市場", lat: 37.570582, lon: 127.000708, amount: 15000,
          address: "5 Jong-ro 32-gil, Jongno-gu, Seoul", hours: "10:00〜21:00（現地時間）。店内で食事も持ち帰りもできる。",
          closed: "祝日の営業は店舗に確認。",
          note: "緑豆を使うチヂミの店へ。15,000ウォンは1人分の昼食の仮予算。", url: seoul + "dongdaemunarea/Soonhees-Bindaetteok1/ENP014610" },
        { id: "s-jogyesa", kind: "sight", name: "曹渓寺",
          place: "仁寺洞の西", lat: 37.5739, lon: 126.9819,
          address: "55 Ujeongguk-ro, Jongno-gu, Seoul", hours: "境内は24時間。法堂・儀式の時間は当日の寺院行事によって変わる。",
          note: "仁寺洞の街歩きと組み合わせやすい寺院。本堂の近くでは参拝の人に道を譲る。", url: seoul + "attractions/Jogyesa-Temple/ENP002586" }
      ],
      guide: [
        { id: "s-culture", kind: "culture", title: "食卓に並ぶ小皿を楽しむ", note: "韓国の白飯定食「ペッパン」では、ごはんと汁物、キムチのほかに数種類のおかずが並ぶ。市場の屋台とはまた違う食事を味わえる。", url: "https://english.visitkorea.or.kr/svc/contents/contentsView.do?vcontsId=229195" },
        { id: "s-etiquette", kind: "manners", title: "北村の住宅街は静かに歩く", note: "今も人が暮らす路地では、話し声を落とす。開いた門や窓の中をのぞいたり、室内を撮影したりしない。", url: seoul + "editorspicks/Face-to-Face-with-Korean-Tradition-Bukchon-Hanok-Village/ENN011300" },
        { id: "s-law", kind: "law", title: "北村のレッドゾーンは10〜17時", note: "北村のうち指定されたレッドゾーンでは、観光客の訪問時間が10時から17時までに限られる。公式の区域図と現地表示に従う。", url: bukchon }
      ]
    }
  ];
  const base = cities.map(city => ({
    ...city,
    items: city.items.map(item => ({
      day: 0, time: "", mode: "", amount: null, hoursChecked: checked, hoursUrl: item.url, ...item
    })),
    guide: city.guide.map(entry => ({ ...entry, checked }))
  }));
  const originals = new Map(), shown = new Map();   // text on screen → Japanese; language → cities
  const local = value => {
    if (typeof value === "string") {
      const text = tr(value);
      if (text !== value) originals.set(text, value);
      return text;
    }
    if (Array.isArray(value)) return value.map(local);
    return value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, part]) => [key, local(part)])) : value;
  };
  function read(language) {
    if (!shown.has(language)) shown.set(language, Object.assign(base.map(local), { same }));
    return shown.get(language);
  }
  // A saved trip keeps the language it was made in: compare a sample's text with it in any language we have
  function same(sample, saved) {
    if (sample === saved || !sample || !saved) return sample === saved;
    const ja = originals.get(sample) || sample;
    return saved === ja || typeof UI_MESSAGES_EN !== "undefined" && UI_MESSAGES_EN[ja] === saved;
  }
  Object.defineProperty(window, "TravelDestinations", { configurable: true, get: () => read(typeof uiLanguage === "string" ? uiLanguage : "ja") });
})();
