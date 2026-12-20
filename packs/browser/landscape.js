// Use the local calendar for automatic scenery and as a fallback between observations.
const browserWeather = {
  get key() { return "browser.weather.v1:" + D.root; },
  get mode() {
    const value = localStorage.getItem(this.key);
    return ["clear","cloudy","rain","fog","snow","live"].includes(value) ? value : "auto";
  },
  set mode(value) {
    if (value === "auto") localStorage.removeItem(this.key);
    else localStorage.setItem(this.key, value);
    document.querySelectorAll("ds-browser-lake").forEach(scene => scene.refresh());
  },
  // UTC events can straddle the device's midnight, especially for overseas stations.
  sunlight(now, solar) {
    if (typeof solar?.initialDaylight !== "boolean" || !Array.isArray(solar.events)) return null;
    const minute = 60000;
    let daylight = solar.initialDaylight, rise = -Infinity, set = Infinity;
    const times = [];
    for (const [seconds, kind] of solar.events) {
      const at = seconds * 1000;
      const date = new Date(at);
      if (date.toDateString() === now.toDateString()) {
        const time = date.toLocaleTimeString([], {hour:"2-digit", minute:"2-digit", hourCycle:"h23"});
        times.push(kind === "rise" ? tr("日の出 {time}", {time}) : tr("日の入り {time}", {time}));
      }
      if (at <= now) {
        daylight = kind === "rise";
        if (daylight) rise = at;
      } else if (kind === "set" && set === Infinity) set = at;
    }
    const label = times.join(" · ") || (daylight ? tr("終日昼間") : tr("終日夜間"));
    const next = solar.events.find(([seconds]) => seconds * 1000 > now);
    if (!daylight) return {period:"night", label, next:next ? next[0]*1000 : Infinity};

    // Leave a daytime band even on short winter days.
    const third = (set-rise)/3;
    const morning = Math.min(180*minute, third), evening = Math.min(90*minute, third);
    const dawnEnd = rise + morning, duskStart = set - evening;
    if (now >= dawnEnd && now < duskStart) return {period:"day", label, next:duskStart};
    const dawn = now < dawnEnd;
    const progress = dawn ? (now-rise)/morning : (set-now)/evening;
    return {period:dawn ? "morning" : "evening", label,
      height:(20 + 22*(1-progress)**2)+"%", next:Math.min(dawn ? dawnEnd : set, now.getTime()+5*minute)};
  },
  at(now, season, period) {
    const mode = this.mode;
    if (mode !== "auto" && mode !== "live") return mode;
    if (season === "winter") return "snow";
    // Keep the same sky across reloads and the two halves of a night.
    const day = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000
      - (now.getHours() < 5 ? 1 : 0);
    const slot = (day * 7 + {morning:0, day:5, evening:8, night:3}[period]) % 13;
    if (slot < (now.getMonth() === 5 ? 5 : 3)) return "rain";
    if (slot >= 10 && (period === "morning" || (season === "autumn" && period === "evening"))) return "fog";
    return "clear";
  }
};

// Original, offline lake panorama. Keep all decorative geometry outside the focus order.
// The ridges stretch with the viewport, while the sun and boat keep their proportions.
const browserLandscape = (() => {
  // Scope the clock to the mounted landscape. Never rebuild the search form.
  const periods = [[5, "night"], [11, "morning"], [16, "day"], [19, "evening"], [24, "night"]];
  // Approximate geocentric elongation since J2000, with the main lunar and solar corrections.
  function moonPhase(scene, now) {
    const moon = scene.querySelector(".wb-moon");
    if (scene.dataset.period !== "night") {
      moon.style.display = "none";
      delete scene.dataset.moon;
      return;
    }
    const days = (now - Date.UTC(2000,0,1,12)) / 86400000;
    const rad = Math.PI / 180;
    const d = (297.8501921 + 12.19074912 * days) * rad;
    const m = (134.9633964 + 13.06499295 * days) * rad;
    const sun = (357.5291092 + .98560028 * days) * rad;
    const angle = d + rad * (6.289 * Math.sin(m) + 1.274 * Math.sin(2*d-m)
      + .658 * Math.sin(2*d) + .214 * Math.sin(2*m) - 1.915 * Math.sin(sun));
    const cos = Math.cos(angle), sweep = Math.sin(angle) > 0 ? 1 : 0;
    scene.dataset.moon = cos > .994 ? "new" : cos < -.994 ? "full" : sweep ? "waxing" : "waning";
    moon.style.display = cos > .994 ? "none" : "";
    // The lit limb is a semicircle. The terminator projects to a half ellipse.
    moon.querySelector("path").setAttribute("d",
      `M0 -1 A1 1 0 0 ${sweep} 0 1 A${Math.abs(cos)} 1 0 0 ${cos > 0 ? 1-sweep : sweep} 0 -1 Z`);
  }

  class BrowserLake extends HTMLElement {
    refresh = () => {
      clearTimeout(this.timer);
      this.toggleAttribute("data-paused", document.hidden);
      if (!this.isConnected || document.hidden) return;
      const now = new Date();
      const [end, period] = periods.find(([hour]) => now.getHours() < hour);
      this.dataset.season = ["winter", "spring", "summer", "autumn"][Math.floor(((now.getMonth() + 1) % 12) / 3)];
      // Local midnight also covers month changes, including leap years.
      const next = new Date(now);
      next.setHours(end, 0, 0, 0);
      const deadline = browserObservations.update(this, now, period, next.getTime());
      moonPhase(this, now);
      this.timer = setTimeout(this.refresh, Math.min(deadline - now, 3600000));
    };
    connectedCallback() {
      document.addEventListener("visibilitychange", this.refresh);
      window.addEventListener("pageshow", this.refresh);
      window.addEventListener("focus", this.refresh);
      this.refresh();
    }
    disconnectedCallback() {
      this.forecast?.close();
      clearTimeout(this.timer);
      document.removeEventListener("visibilitychange", this.refresh);
      window.removeEventListener("pageshow", this.refresh);
      window.removeEventListener("focus", this.refresh);
    }
  }
  if (!customElements.get("ds-browser-lake")) customElements.define("ds-browser-lake", BrowserLake);

  // A single silhouette per grove, with a repeatable skyline across renders.
  function grove(left, right, ground, height) {
    let path=`M${left} 220`;
    for (let x=left; x<right; x+=6) {
      const y=Math.round(ground(x));
      const h=Math.round(height*(.25+.75*Math.sin(x*3.8)**2));
      path+=`L${x} ${y}l3 -${h} 3 ${h}`;
    }
    return path+`L${right} 220Z`;
  }
  const pines = grove(0,222,x=>136+x*.37+5*Math.sin(x/23),32)
    + grove(960,1200,x=>217-(x-960)*.33+5*Math.cos(x/23),34);
  // Reuse the branching silhouette with different foliage on each bank.
  function tree(x, y, scale) {
    return `<g transform="translate(${x} ${y}) scale(${scale})">
      <path fill="var(--pine)" d="M-4 0l2-36-22-21 22 16 1-37 3 27 21-16-21 21 2 46Z"/>
      <path fill="var(--leaves)" d="M-28-42q-15-4-8-16-2-10 10-11-4-13 11-13 10-20 25-6 15-3 15 13 13-1 11 12 13 15-9 20-7 11-19 4-8 8-19 0-11 6-17-3Z"/>
      <path fill="var(--tips)" d="M-36-58q-2-10 10-11-4-13 11-13 10-20 25-6 15-3 15 13-9-3-15 4-6-8-17-1-6 10-17 6zM2-58q2-9 13-7 9-12 21 2-10-2-13 4-6-4-12 3z"/>
      <path fill="var(--pine)" opacity=".25" d="M-11-39q-11 6-17-3-15-4-8-16 3 7 11 6 3 7 14 3 7 8 16 5l3 5q-8 8-19 0Z"/>
    </g>`;
  }
  const trees = [[117,193,.52],[75,180,.84],[17,181,1.16],[1158,172,1.04],[1111,181,.67],[1065,197,.46],[1197,163,1.27]]
    .map(args=>tree(...args)).join("");
  // Round line caps draw a whole depth layer in one path. Repeat the field
  // one viewBox height above the lake so the loop has no gap or jump.
  const flakes = [2, 3, 4].map((size, layer) => {
    let dots = "";
    for (let i = layer; i < 78; i += 3) {
      const x = i*137 % 1200, y = 2 + (i*67+i*i) % 217;
      dots += `M${x} ${y}h.01M${x} ${y-220}h.01`;
    }
    return `<path class="wb-snow" stroke-width="${size}" d="${dots}"/>`;
  }).join("");
  // Each streak ends along the wind vector. Repeat the field above the viewBox,
  // with a small overlap below it for streaks that cross the seam.
  const rain = [6, 10].map((length, layer) => {
    let lines = "";
    for (let i = layer; i < 196; i += 2) {
      const x = (i*137 + i*i*3) % 1250, y = (i*83 + i*i*7) % 220;
      const dash = `l-${length/5} ${length}`;
      lines += `M${x} ${y}${dash}M${x+44} ${y-220}${dash}`;
      if (y + length > 220) lines += `M${x+88} ${y-440}${dash}`;
    }
    return `<path d="${lines}"/>`;
  }).join("");
  const rings = [[264,190],[501,210],[887,180],[383,174],[692,193],[949,202],[348,204],[794,212]]
    .map(([x,y],i) => `<ellipse cx="${x}" cy="${y}" rx="16" ry="3" style="animation-delay:-${i*.73}s"/>`).join("");
  return `<ds-browser-lake class="wb-scene" aria-hidden="true">
    <svg class="wb-moon" viewBox="-1 -1 2 2" focusable="false"><path fill="#fff6d7"/></svg>
    <svg class="wb-ridges" viewBox="0 0 1200 220" preserveAspectRatio="none" focusable="false">
      <g class="wb-stars" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".9">
        <path opacity=".65" d="M39 19h.1M240 23h.1M358 41h.1M551 15h.1M809 27h.1M991 16h.1M1156 16h.1"/>
        <path opacity=".65" d="M73 45h.1M276 54h.1M410 12h.1M636 21h.1M863 17h.1M1070 12h.1M1190 45h.1"/>
        <path opacity=".65" d="M149 14h.1M318 18h.1M464 21h.1M748 10h.1M941 39h.1M1103 52h.1"/>
        <path class="wb-meteor" opacity="0" fill="#fff" stroke="none" d="M1110 5l74-17-73 20a1.6 1.6 0 1 1-1-3Z"/>
      </g>
      <g class="wb-rainbow" display="none">
        <defs>
          <radialGradient id="wb-rainbow-light" gradientUnits="userSpaceOnUse"
              cx="0" cy="0" r="1" gradientTransform="translate(951 168) scale(196 161)">
            <stop offset="0" stop-color="#fff" stop-opacity="0"/>
            <stop offset=".80" stop-color="#fffcf1" stop-opacity=".15"/>
            <stop offset=".84" stop-color="#e9ddff" stop-opacity=".28"/>
            <stop offset=".86" stop-color="#b18bf6" stop-opacity=".63"/>
            <stop offset=".88" stop-color="#8088f7" stop-opacity=".67"/>
            <stop offset=".90" stop-color="#66ceff" stop-opacity=".74"/>
            <stop offset=".92" stop-color="#68e1ab" stop-opacity=".78"/>
            <stop offset=".94" stop-color="#fff790" stop-opacity=".88"/>
            <stop offset=".96" stop-color="#ffb567" stop-opacity=".84"/>
            <stop offset=".98" stop-color="#ff797b" stop-opacity=".74"/>
            <stop offset="1" stop-color="#ffb5ac" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <rect x="750" width="402" height="132" fill="url(#wb-rainbow-light)"/>
      </g>
      <g class="wb-wisps" fill="var(--mist)">
        <path d="M0 53q54-9 92-2t85 1l76 3H-40v-2zm147-25 91 1 69 4H194zm583 20 57-6 49 2 67-3 98 7zm319-17q37-7 62-3t89-3h40v6z"/>
        <path d="M23 84l117-5 206 7H23zm748-7 119-8 139 8z"/>
      </g>
      <g class="wb-clouds" fill="var(--snow)">
        <path d="M-30 66V35H-10Q4 13 28 30C35 4 79 5 83 38Q104 29 112 49Q129 43 149 66ZM1032 68q6-13 24-11 6-21 23-14 7-36 43-25 17 4 21 24 22-14 37 10 17-6 25 3h24v13Z"/>
      </g>
      <path fill="var(--summit)" d="M0 107 53 83 65 85 99 69 132 88 151 82 215 115 259 93 274 95 323 74 393 108 433 99 500 124 640 99 705 117 788 89 847 116 884 96 898 99 976 57 993 62 1007 56 1034 70 1078 41 1148 83 1171 74 1200 83V158H0Z"/>
      <path fill="var(--snow)" d="M61 87l38-18 33 19-30-11-6 6-5-3zm220 6 42-19 20 10-21-5-13 13 2-8zm645-9 50-27 17 5 14-6 19 10-22-4-6 8-15-4-17 12 5-13zm88-1 64-42 50 30-32-13-5 3-12-11-10 17-2-10-27 17 9-12z"/>
      <path fill="var(--ridge)" d="M0 74 23 80 37 76 71 97 97 100 148 117 223 129 279 121 352 136 520 129 655 139 826 124 874 131 941 107 968 110 987 98 1045 90 1083 95 1165 60 1200 48V157H0Z"/>
      <path fill="var(--hill)" d="M0 85Q47 94 78 111T177 130L247 142 382 157H0ZM1200 74Q1149 81 1115 105T1018 125L946 141 816 157H1200Z"/>
      <path fill="var(--mist)" d="M0 153h1200v3H0zm17-33 141 9H48zm825 17 219-11-86 11z"/>
      <path fill="var(--ridge)" opacity=".38" d="M0 156h372l-123 15-80 1-56 20H0zm1200 0H804l104 10 90 3 108 23h94z"/>
      <g class="wb-fog" fill="var(--veil)">
        <path opacity=".45" d="M-160 54Q-34 90 70 74T320 90T700 86T980 69T1350 61V154H-160Z"/>
        <path opacity=".55" d="M-160 123Q0 94 154 112T460 111T795 94T1110 92T1350 88V160Q1120 170 910 161T452 167T-160 155Z"/>
        <path opacity=".72" d="M-160 144Q-4 119 142 139T450 137T761 142T1033 127T1350 133V166Q1174 162 975 172T620 166T266 172T-160 161Z"/>
      </g>
      <g class="wb-rings" stroke="var(--glint)" fill="none">${rings}</g>
      <g class="wb-ripples" stroke="var(--glint)" stroke-linecap="round" fill="none">
        <path d="M140 160h225M316 165h76M561 177h174M803 163h94"/>
        <path d="M118 171h190M350 184h113m9 0h22M835 177h174M931 183h56"/>
        <path d="M223 189h146M303 193h34M363 202h84M900 201h157M726 194h100M565 210h158"/>
      </g>
      <path fill="var(--shore)" d="M0 104Q67 113 116 142T306 175H0zm1200-21q-70 15-114 44t-157 39h271z"/>
      <path class="wb-flurries" fill="var(--snow)" transform="translate(0 -5)" d="${pines}"/>
      <path fill="var(--pine)" d="${pines}"/>
      <path fill="var(--pine)" d="M0 135l117 46 101 25 100 14H0ZM1200 131l-133 51-69 22-130 16h332Z"/>
      <g class="wb-trees">${trees}</g>
      <g class="wb-petals" fill="var(--tips)">
        <path d="M72 33q9-3 11 5-8 2-11-5z"/>
        <path d="M91 59q3-7 10-6-1 8-10 6z"/>
        <path d="M141 104q4-9 12-8-2 9-12 8z"/>
        <path d="M186 164q7-3 11 2-6 4-11-2z"/>
        <path d="M1071 146q6-9 11-7-2 9-11 7z"/>
        <path d="M1126 37q8 0 11 7-8 3-11-7z"/>
        <path d="M1064 94q-3-7-11-5 4 7 11 5z"/>
      </g>
      <g class="wb-flurries" fill="var(--snow)">
        <path d="M0 151q51 7 99 38l-36-5 63 20-71-10 47 19L0 196ZM1200 148q-53 11-105 41l40-9-81 31 78-15-26 15 94-19Z"/>
      </g>
      <g class="wb-snowfall" fill="none" stroke-linecap="round">${flakes}</g>
      <g class="wb-rain" fill="none" stroke="#e8f8ff" stroke-linecap="round">${rain}</g>
    </svg>
    <svg class="wb-boat" viewBox="0 0 32 44" focusable="false">
      <g class="wb-hull">
        <path fill="#fffaf0" d="M17 1 2 27h15zm2 6v20h11z"/>
        <path fill="var(--pine)" d="M1 29h30l-5 4H6z"/>
      </g>
      <path class="wb-reflection" fill="#fffaf0" opacity=".55" d="M4 35h23v1H4zm4 3h15v1H8zm6 3h8v1h-8z"/>
    </svg>
    <svg class="wb-birds" viewBox="0 0 85 35" focusable="false">
      <g fill="none" stroke="var(--birds)" stroke-width="2" stroke-linecap="round">
        <g class="wb-bird" transform="translate(15 20)">
          <path d="M0 0Q-4-6-13-6"/><path d="M0 0Q3-8 13-10"/>
        </g>
        <g class="wb-bird" transform="translate(51 9)">
          <path d="M0 0Q-3-4-9-3"/><path d="M0 0Q3-6 10-7"/>
        </g>
        <g class="wb-bird" transform="translate(71 30)">
          <path d="M0 0Q-3-5-9-5"/><path d="M0 0Q4-6 10-6"/>
        </g>
      </g>
    </svg>
  </ds-browser-lake><button type="button" class="wb-observation" aria-live="polite" aria-haspopup="dialog" hidden></button>`;
})();
