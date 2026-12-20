// Airport observations are opt-in. Never infer a location or forward search input.
const browserObservations = (() => {
  const airports = {
    RJCC:["新千歳","New Chitose"], RJCO:["札幌・丘珠","Sapporo"], RJCH:["函館","Hakodate"],
    RJEC:["旭川","Asahikawa"], RJCK:["釧路","Kushiro"], RJCM:["女満別","Memanbetsu"],
    RJCB:["帯広","Obihiro"], RJSA:["青森","Aomori"], RJSM:["三沢","Misawa"],
    RJSI:["花巻","Hanamaki"], RJSK:["秋田","Akita"], RJSS:["仙台","Sendai"],
    RJSC:["山形","Yamagata"], RJSF:["福島","Fukushima"], RJAA:["成田","Narita"],
    RJTT:["東京・羽田","Tokyo Haneda"], RJAH:["茨城","Ibaraki"], RJSN:["新潟","Niigata"],
    RJNT:["富山","Toyama"], RJNK:["小松","Komatsu"], RJNW:["能登","Noto"],
    RJAF:["松本","Matsumoto"], RJNS:["静岡","Shizuoka"], RJGG:["中部","Chubu"],
    RJOO:["大阪・伊丹","Osaka Itami"], RJBB:["関西","Kansai"], RJBE:["神戸","Kobe"],
    RJOB:["岡山","Okayama"], RJOA:["広島","Hiroshima"], RJOH:["米子","Yonago"],
    RJOR:["鳥取","Tottori"], RJOC:["出雲","Izumo"], RJOW:["石見","Iwami"],
    RJDC:["山口宇部","Yamaguchi Ube"], RJOK:["高知","Kochi"], RJOT:["高松","Takamatsu"],
    RJOM:["松山","Matsuyama"], RJOS:["徳島","Tokushima"], RJFR:["北九州","Kitakyushu"],
    RJFF:["福岡","Fukuoka"], RJFO:["大分","Oita"], RJFS:["佐賀","Saga"],
    RJFU:["長崎","Nagasaki"], RJFT:["熊本","Kumamoto"], RJFM:["宮崎","Miyazaki"],
    RJFK:["鹿児島","Kagoshima"], ROAH:["那覇","Naha"], ROMY:["宮古","Miyako"],
    ROIG:["石垣","Ishigaki"]
  };
  const name = code => airports[code]?.[document.documentElement.lang === "ja" ? 0 : 1] || code;
  const labels = {clear:"晴れ", cloudy:"曇り", rain:"雨", fog:"霧", snow:"雪"};
  const key = () => browserWeather.key + ":station";
  function station() {
    const code = localStorage.getItem(key());
    return /^[A-Z]{4}$/.test(code) ? code : "";
  }

  function settings(box) {
    const mode = box.querySelector(".wb-weather select");
    const form = box.querySelector(".wb-station");
    const select = form.querySelector("select"), input = form.querySelector("input");
    for (const code of Object.keys(airports)) select.add(new Option(name(code),code));
    select.add(new Option(tr("その他（ICAOコード）"),"other"));
    mode.value = browserWeather.mode;
    const show = () => {
      form.hidden = mode.value !== "live";
      form.querySelector(".wb-custom-station").hidden = select.value !== "other";
    };
    const saved = station();
    select.value = saved && !airports[saved] ? "other" : saved;
    if (select.value === "other") input.value = saved;
    show();
    mode.addEventListener("change", () => {
      show();
      browserWeather.mode = mode.value;
    });
    function setStation(code) {
      if (code) localStorage.setItem(key(),code);
      else localStorage.removeItem(key());
      document.querySelectorAll("ds-browser-lake").forEach(scene => scene.refresh());
    }
    select.addEventListener("change", () => {
      show();
      setStation(select.value === "other" ? "" : select.value);
      if (select.value === "other") input.focus();
    });
    form.addEventListener("submit", e => {
      e.preventDefault();
      if (select.value === "other" && /^[A-Za-z]{4}$/.test(input.value)) setStation(input.value.toUpperCase());
    });
  }

  // Share one in-flight lookup across rapid new-tab mounts. A late response
  // only populates its own record, never another station's sky.
  let latest;
  function read(code) {
    const now = Date.now();
    if (latest?.code === code && (latest.pending || (now >= latest.start && now < latest.until))) return latest;
    const record = latest = {code, start:now};
    record.pending = api("/api/browser-weather?station="+code).then(data => {
      const age = Date.now() - data.observed*1000;
      const hasWeather = Object.hasOwn(labels,data.weather);
      const readingsOnly = data.weather === null && Number.isFinite(data.tempC);
      if (data.station === code && (hasWeather || readingsOnly) && Number.isInteger(data.observed)
          && age >= -300000 && age < 7200000) {
        record.data = data;
        record.until = Date.now() + Math.min(900000,7200000-age);
      } else if (data.busy) record.until = Date.now()+2000;
    }).catch(() => {}).finally(() => {
      record.until ??= Date.now()+300000;
      record.pending = null;
    });
    return record;
  }
  function readings({tempC, humidity}) {
    if (!Number.isFinite(tempC)) return "";
    const values = [tempC+"°C"];
    if (Number.isInteger(humidity) && humidity >= 0 && humidity <= 100) {
      values.push(tr("湿度 {value}%", {value:humidity}));
    }
    return values.join(" · ");
  }
  function update(scene, fallback, next) {
    const badge = scene.parentElement.querySelector(".wb-observation");
    const live = browserWeather.mode === "live";
    const code = live && station();
    let weather = fallback, text = "", values = "", observed = "";
    if (code) {
      const record = read(code);
      if (record.pending) {
        text = name(code)+" · "+tr("取得中…");
        if (scene.waiting !== record.pending) {
          scene.waiting = record.pending;
          record.pending.then(() => {
            if (scene.isConnected && !document.hidden && browserWeather.mode === "live" && station() === code) scene.refresh();
          });
        }
      } else {
        next = Math.min(next, record.until);
        if (record.data) {
          weather = record.data.weather ?? fallback;
          const time = new Date(record.data.observed*1000).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit",hour12:false});
          text = name(code)+" · "+(record.data.weather ? tr(labels[weather]) : tr("天候不明・自動表示"));
          values = readings(record.data);
          observed = tr("{time} 観測",{time});
        } else text = name(code)+" · "+tr("観測なし・自動表示");
      }
    } else if (live) text = tr("設定で観測地点を選択");
    scene.dataset.weather = weather;
    badge.hidden = !live;
    const parts = [text, values, observed].filter(Boolean);
    if (badge.textContent !== parts.join(" ")) {
      const nodes = [];
      for (const part of parts) {
        const item = document.createElement(part === values ? "strong" : "span");
        item.textContent = part;
        if (nodes.length) nodes.push(" ");
        nodes.push(item);
      }
      badge.replaceChildren(...nodes);
    }
    return next;
  }
  return {settings,update};
})();
