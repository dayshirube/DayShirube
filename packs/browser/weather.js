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
    // Keep the same sky during a refresh, but never reuse another airport's sky.
    const previous = latest?.code === code ? latest.data : null;
    const record = latest = {code, start:now, solar:previous?.solar, sky:previous?.weather};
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
  // Group in the device time zone, just like the observation clock. Use calendar
  // days across DST changes, and never fill gaps with the simulated sky.
  const conditions = {
    clear:["晴れ","M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0"],
    partlycloudy:["晴れ時々曇り","M8 2v1m-6 6h1m0-5 1 1m9-1-1 1M5 12a4 4 0 1 1 7-4M7 20a4 4 0 0 1 0-8 6 6 0 0 1 11 1 3.5 3.5 0 1 1 0 7Z"],
    cloudy:["曇り",""], fog:["霧","M4 6h16M2 10h14M7 14h15M3 18h15"],
    rain:["雨","M8 17l-1 3m6-3-1 4m6-4-1 3"],
    sleet:["みぞれ","M8 17l-1 3m6-3-1 4m4-3 3 3m0-3-3 3"],
    snow:["雪","M6 17l3 3m0-3-3 3m8-3 3 3m0-3-3 3"],
    thunder:["雷雨","M13 15l-3 4h4l-2 3"]
  };
  function week(samples) {
    const now = new Date();
    const days = Array.from({length:7}, (_,i) => ({
      date:new Date(now.getFullYear(), now.getMonth(), now.getDate()+i), temps:[], rank:-1
    }));
    const priority = Object.keys(conditions);
    for (const [at,temp,sky] of samples) {
      if (!Number.isInteger(at) || !Number.isFinite(temp) || at*1000 <= now-3600000) continue;
      const date = new Date(at*1000);
      const day = days.find(d => d.date.toDateString() === date.toDateString());
      if (!day) continue;
      day.temps.push(Math.round(temp));
      day.rank = Math.max(day.rank, priority.indexOf(sky));
    }
    const all = days.flatMap(d=>d.temps);
    if (!all.length) throw new Error("No forecast samples");
    const floor = Math.min(...all), span = Math.max(...all)-floor;
    const locale = document.documentElement.lang;
    const weekday = new Intl.DateTimeFormat(locale,{weekday:"short"});
    const format = new Intl.DateTimeFormat(locale,{month:"numeric",day:"numeric"});
    return days.map(({date,temps,rank},i) => {
      const sky = priority[rank];
      const [label, detail] = conditions[sky] || [];
      const cloud = ["cloudy","rain","snow","sleet","thunder"].includes(sky)
        ? "M6 14a4 4 0 1 1 0-8 6 6 0 0 1 11.5 1A3.5 3.5 0 1 1 18 14Z" : "";
      const icon = label ? `<svg class="wb-${sky}" viewBox="0 0 24 24" aria-hidden="true"><path d="${cloud}${detail}"/></svg>${tr(label)}` : "—";
      const lo = temps.length ? Math.min(...temps) : 0, hi = temps.length ? Math.max(...temps) : 0;
      const start = span ? (lo-floor)*100/span : 50;
      const end = span ? (floor+span-hi)*100/span : 50;
      return `<li><b>${i ? weekday.format(date) : tr("今日")}</b><span>${format.format(date)}</span>
        <span class="wb-sky">${icon}</span>${temps.length ? `
        <span class="wb-low">${lo}°</span><span class="wb-scale" aria-hidden="true"><i style="left:${start}%;right:${end}%"></i></span>
        <b>${hi}°</b>` : '<span class="wb-missing">—</span>'}</li>`;
    }).join("");
  }

  function openForecast(scene, code) {
    if (browserWeather.mode !== "live" || station() !== code || scene.forecast?.open) return;
    const dialog = scene.forecast = document.createElement("dialog");
    dialog.className = "ask wb-forecast";
    dialog.setAttribute("aria-labelledby","wb-forecast-title");
    dialog.innerHTML = `<header><h3 id="wb-forecast-title">${name(code)} · ${tr("週間予報")}</h3>
      <button class="btn sm" type="button" aria-label="${tr("閉じる")}">×</button></header>
      <div aria-live="polite"></div>`;
    const body = dialog.querySelector("div");
    dialog.querySelector("button").onclick = () => dialog.close();
    dialog.onclose = () => {
      dialog.remove();
      if (scene.forecast === dialog) scene.forecast = null;
    };
    async function load() {
      body.textContent = tr("取得中…");
      try {
        const data = await api("/api/browser-weather?station="+code+"&forecast=week");
        if (!dialog.open || !scene.isConnected) return;
        if (data.station !== code || !Array.isArray(data.samples)) throw new Error("Forecast unavailable");
        body.innerHTML = `<p>${tr("端末の時刻 · 最低 / 最高気温（°C）")}</p>
          <ol>${week(data.samples)}</ol>
          <footer>${tr("今日の予報はこれからの時間帯です。降水を優先して表示します。")}<br>
          ${tr("日別に集計")} · <a target="_blank" rel="noopener noreferrer" href="https://api.met.no/weatherapi/locationforecast/2.0/documentation">MET Norway</a>
          · <a target="_blank" rel="noopener noreferrer" href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a></footer>`;
      } catch {
        if (!dialog.open) return;
        body.innerHTML = `<p>${tr("週間予報を取得できませんでした。少し待ってから再度お試しください。")}</p>
          <button class="btn sm" type="button">${tr("再試行")}</button>`;
        body.querySelector("button").onclick = load;
      }
    }
    document.body.append(dialog);
    showDismissibleDialog(dialog);
    load();
  }

  // Keep the last reading only in this page. A new tab can reuse the same
  // observation without restarting the rainbow or carrying it to another airport.
  const rainbowDuration = 20*60000;
  let lastSky;
  function rainbowUntil(now, scene, weather, code, record) {
    const {period, season} = scene.dataset;
    const mode = browserWeather.mode;
    const time = now.getTime();
    if (mode === "auto") {
      lastSky = null;
      if (period === "night" || weather !== "clear") return 0;
      // Automatic skies are deterministic. Reconstruct the preceding slot even
      // when the tab first opens just after a change.
      const [hour, previous] = {morning:[5,"night"], day:[11,"morning"], evening:[16,"day"]}[period];
      const start = new Date(now).setHours(hour,0,0,0);
      if (time >= start + rainbowDuration) return 0;
      const before = new Date(start-1);
      return browserWeather.at(before,season,previous) === "rain" ? start + rainbowDuration : 0;
    }

    const live = mode === "live";
    const source = live ? code : "manual";
    if (lastSky?.source !== source || time < lastSky?.time) lastSky = null;
    if (live && record?.pending) {
      return period !== "night" && record.sky === "clear" ? lastSky?.until ?? 0 : 0;
    }
    // A fallback after a missing report must never count as a clearing sky.
    if (live && !record?.data?.weather) {
      lastSky = null;
      return 0;
    }
    const observed = live ? record.data.observed*1000 : time;
    let until = 0;
    if (period !== "night" && weather === "clear") {
      if (lastSky?.weather === "rain" && (!live ||
          (observed > lastSky.observed && observed-lastSky.observed <= 3600000))) {
        until = time + rainbowDuration;
      } else if (lastSky?.weather === "clear") until = lastSky.until;
    }
    lastSky = {source, time, observed, weather, until};
    return until;
  }

  function update(scene, now, period, next) {
    const badge = scene.parentElement.querySelector(".wb-observation");
    const live = browserWeather.mode === "live";
    const code = live && station();
    const record = code && read(code);
    const sun = browserWeather.sunlight(now, record?.pending ? record.solar : record?.data?.solar);
    scene.dataset.period = sun?.period ?? period;
    if (sun?.height) scene.style.setProperty("--y",sun.height);
    else scene.style.removeProperty("--y");
    if (sun) next = Math.min(next, sun.next);
    const fallback = browserWeather.at(now, scene.dataset.season, scene.dataset.period);
    let weather = fallback, text = "", values = "", observed = "";
    if (code) {
      if (record.pending) {
        weather = record.sky ?? fallback;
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
    const until = rainbowUntil(now, scene, weather, code, record);
    const bow = scene.querySelector(".wb-rainbow");
    bow.setAttribute("display", until > now ? "inline" : "none");
    if (until > now) {
      bow.setAttribute("transform", scene.dataset.period === "evening" ? "translate(1200 0) scale(-1 1)" : "");
      next = Math.min(next, until);
    }
    badge.hidden = !live;
    if (badge.dataset.station !== (code || "")) {
      scene.forecast?.close();
      badge.dataset.station = code || "";
      badge.disabled = !code;
      badge.onclick = code ? () => openForecast(scene, code) : null;
    }
    badge.title = code ? tr("週間予報を開く") : "";
    const parts = [text, values, sun?.label, observed, code && tr("週間予報")].filter(Boolean);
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
