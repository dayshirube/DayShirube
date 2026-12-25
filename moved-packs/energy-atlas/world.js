"use strict";
// The "日本と世界" page: the electricity of the countries compared on a map. Data comes from world.py.
const shortNames={USA:"アメリカ",CHN:"中国",KOR:"韓国",PRK:"北朝鮮",TWN:"台湾",RUS:"ロシア",GBR:"イギリス",ARE:"UAE",ZAF:"南アフリカ",CZE:"チェコ",IRN:"イラン",VNM:"ベトナム",THA:"タイ",CAF:"中央アフリカ",CYN:"北キプロス",BIH:"ボスニア・ヘルツェゴビナ",COD:"コンゴ民主共和国",BRN:"ブルネイ",PNG:"パプアニューギニア"};
const land=iso=>shortNames[iso]||WORLD[iso]?.[0]||"その他";
// The order of POWER in world.py: name and colour.
const powerParts=[["石炭","#6f6862"],["天然ガス","#d96d43"],["石油","#ac4654"],["原子力","#9276ce"],["水力","#378cdc"],["風力","#28b9bc"],["太陽光","#e9af26"],["バイオマス","#3a9b68"],["地熱など","#a78738"]];
// Each measure: name, unit, limits between the five colours, colours, legend ends, note.
const measures={
  renew:["再エネの割合","%",[15,30,50,75],palette,"発電量に占める水力・風力・太陽光・バイオマス・地熱の割合。"],
  low:["再エネ＋原子力の割合","%",[20,40,60,80],palette,"発電するときにCO₂をほとんど出さない電源の割合。"],
  vre:["太陽光・風力の割合","%",[5,10,20,35],solar,"天気で変わる電源の割合。高いほど、余り・不足の調整が要ります。"],
  co2:["電気のCO₂","g/kWh",[100,250,400,600],["#1d9a78","#8fcbb0","#ead9a0","#d99254","#8a4b3a"],"1kWhをつくるときに出る温室効果ガス。燃料の採掘や設備の製造も含みます。"],
  trade:["電気の輸出入","%",[-10,-1,1,10],["#2a6fa8","#6fb0cf","#b9c1c4","#e79b5b","#b4561f"],"使った電気に対する、差し引きの輸入の割合。マイナスは輸出です。日本は送電線が外国とつながっていないため0です。"]
};
const peers=["DEU","GBR","FRA","USA","CHN","KOR","AUS"];
const worldRefs=[["Ember Yearly Electricity Data（CC BY 4.0）","https://ember-energy.org/data/yearly-electricity-data/"],["世界地図・Natural Earth","https://www.naturalearthdata.com/downloads/110m-cultural-vectors/"]];
let globe=null, measure="renew", worldYear=2024, rival="DEU", worldTimer=null;

const mixOf=(iso,year=worldYear)=>(globe.elec[iso]||{})[year];
const add=list=>list.reduce((s,v)=>s+(v||0),0);
function score(iso,key=measure,year=worldYear) {
  const m=mixOf(iso,year), made=m?add(m.slice(0,9)):0;
  if(!made) return null;
  if(key==="co2") return m[10];
  if(key==="trade") return m[9]===null?null:100*m[9]/(made+m[9]);
  return 100*add(key==="vre"?m.slice(5,7):key==="low"?m.slice(3,9):m.slice(4,9))/made;
}
const say=(n,key=measure)=>n===null||n===undefined?"—":key==="co2"?mw(Math.round(n))+" g":key==="trade"?(Math.abs(n)<.05?"0%":(n>0?"輸入 ":"輸出 ")+Math.abs(n).toFixed(1)+"%"):n.toFixed(n<10?1:0)+"%";
const shade=(n,[,,limits,colors])=>n===null?"var(--surface-2)":colors[limits.filter(l=>n>=l).length];
const years=()=>Array.from({length:globe.last-1999},(_,i)=>2000+i);

async function openWorld() {
  if(globe) return;
  $("world").innerHTML=`<div class="worldWait"><div class="ds-card">${DSUI.loading("area")}</div><div class="ds-card">${DSUI.loading("stats")}</div></div>`;
  try {
    const [early,late]=await Promise.all(["elec-2000","elec-2013"].map(key=>DayShirube.call("store.get",{group:"world",key})));
    if(!early||!late) {
      $("world").innerHTML=noData("世界のデータがまだありません","エネルギーマップの世界のデータを取り込んで");
      return;
    }
    const elec={};
    for(const part of [early,late]) for(const [iso,rows] of Object.entries(part.rows)) if(WORLD[iso]) elec[iso]={...elec[iso],...rows};
    globe={elec,last:Math.max(...Object.keys(elec.JPN).map(Number))};
    buildWorld();
  } catch {
    $("world").innerHTML=DSUI.empty({title:"世界のデータを読み込めませんでした",button:{label:"再試行",icon:"refresh"}});
    $("world").querySelector("button").onclick=openWorld;
  }
}
function buildWorld() {
  $("world").innerHTML=`<div class="ds-bar" id="worldBar"><div id="measure"></div><div id="yearSet"><span id="worldYear"></span><button class="ds-btn" id="yearBack" aria-label="前の年">◀</button><button class="ds-btn" id="yearNext" aria-label="次の年">▶</button><button class="ds-btn" id="yearPlay"></button></div></div>
    <div id="worldGrid">
      <section class="ds-card" id="globeCard"><div class="note" id="measureNote"></div>
        <svg id="globe" role="group" aria-label="世界地図"></svg><div class="key" id="globeKey"></div><div class="note" id="globeNote"></div></section>
      <section class="ds-card" id="versus"></section>
      <section class="ds-card" id="trend"><div class="ds-h" id="trendTitle"></div><svg id="trendPlot" viewBox="0 0 960 200" preserveAspectRatio="none" role="slider" tabindex="0" aria-label="年"></svg><div id="trendYears" class="key" aria-hidden="true"></div><div id="trendKey" class="key"></div></section>
      <section class="ds-card" id="ranks"></section>
    </div>
    <details class="note"><summary>数字の見方</summary>
      <p>Ember の年ごとの電気の統計（CC BY 4.0）を加工しています。最新の年は、まだ一部の国だけのことがあります。「石油」には、石炭・ガス以外の化石燃料をまとめています。</p>
      <p>地図の国境は Natural Earth の区分をそのまま使ったもので、領有についての立場を示すものではありません。</p>
      <div id="worldLinks">${refButtons(worldRefs)}</div>
    </details>`;
  $("worldLinks").onclick=e=>{const ref=worldRefs[e.target.dataset.ref];if(ref) openRef(ref[1]);};
  $("yearBack").onclick=()=>goYear(worldYear-1);
  $("yearNext").onclick=()=>goYear(worldYear+1);
  $("yearPlay").onclick=()=>{
    if(worldTimer) return stopWorld();
    if(worldYear===globe.last) worldYear=2000;
    worldTimer=setInterval(()=>{if(worldYear>=globe.last) stopWorld(); else {worldYear++;drawWorld();}},650);
    drawWorld();
  };
  const plot=$("trendPlot");
  const seek=e=>{const box=plot.getBoundingClientRect(), list=years();goYear(list[Math.max(0,Math.min(list.length-1,Math.floor(list.length*(e.clientX-box.left)/box.width)))]);};
  plot.onpointerdown=e=>{plot.setPointerCapture(e.pointerId);seek(e);};
  plot.onpointermove=e=>{if(plot.hasPointerCapture(e.pointerId)) seek(e);};
  plot.onkeydown=e=>{const to={ArrowLeft:worldYear-1,ArrowRight:worldYear+1,Home:2000,End:globe.last}[e.key];if(to){e.preventDefault();goYear(to);}};
  $("globe").onclick=e=>{const iso=e.target.dataset?.iso;if(iso) pickRival(iso);};
  $("ranks").onclick=e=>{const row=e.target.closest("[data-iso]");if(row) pickRival(row.dataset.iso);};
  measureMenu();
  drawWorld();
}
function stopWorld() {
  clearInterval(worldTimer);
  worldTimer=null;
  if($("yearPlay")) $("yearPlay").textContent="▶ 再生";
}
function goYear(year) {
  stopWorld();
  worldYear=Math.max(2000,Math.min(globe.last,year));
  drawWorld();
}
function pickRival(iso) {
  if(iso==="JPN"||!globe.elec[iso]) return;
  rival=iso;
  drawWorld();
}
function measureMenu() {
  DSUI.pick($("measure"),{label:"色分け",value:measure,items:Object.entries(measures).map(([value,[name]])=>({value,name})),onChange:value=>{measure=value;drawWorld();}});
}
function drawWorld() {
  $("worldYear").textContent=worldYear+"年";
  $("yearBack").disabled=worldYear===2000;
  $("yearNext").disabled=worldYear===globe.last;
  $("yearPlay").textContent=worldTimer?"停止":"▶ 再生";
  $("globe").setAttribute("viewBox","0 -6 1000 436");
  $("trendYears").innerHTML=years().map((y,i,all)=>y%5===0?`<span style="left:${100*(i+.5)/all.length}%">${y}</span>`:"").join("");
  drawCountries();
  drawVersus();
  drawTrend();
  drawRanks();
  const plot=$("trendPlot");
  plot.setAttribute("aria-valuemin",2000);
  plot.setAttribute("aria-valuemax",globe.last);
  plot.setAttribute("aria-valuenow",worldYear);
}
function shapes(fill,label) {
  return Object.entries(WORLD).map(([iso,[,x,y,d]])=>{
    const attrs=`data-iso="${iso}" fill="${fill(iso)}"`, title=`<title>${esc(land(iso)+" "+label(iso))}</title>`;
    return d?`<path ${attrs} d="${d}">${title}</path>`:`<circle ${attrs} cx="${x}" cy="${y}" r="3">${title}</circle>`;
  }).join("");
}

function drawCountries() {
  const spec=measures[measure], [,unit,limits,colors,note]=spec;
  const mark=(iso,color)=>WORLD[iso][3]?`<path class="chosen" d="${WORLD[iso][3]}" stroke="${color}"/>`:`<circle class="chosen" cx="${WORLD[iso][1]}" cy="${WORLD[iso][2]}" r="5" stroke="${color}"/>`;
  $("globe").innerHTML=shapes(iso=>shade(score(iso),spec),iso=>say(score(iso)))+mark(rival,"var(--ink)")+mark("JPN","#d5342b");
  $("measureNote").textContent=note;
  $("globeKey").innerHTML=colors.map((color,i)=>`<span><i style="background:${color}"></i> ${i?mw(limits[i-1])+"〜":mw(limits[0])+"未満"}</span>`).join("")+` ${unit} <span><i class="none"></i> データなし</span>`;
  const count=Object.keys(WORLD).filter(iso=>score(iso)!==null).length;
  $("globeNote").textContent=count?`${worldYear}年は${count}の国・地域。国を押すと日本と並べます。`:`${worldYear}年の統計は、まだ公表されていません。`;
}
function drawVersus() {
  const pair=["JPN",rival];
  const known=Object.keys(globe.elec).filter(iso=>iso!=="JPN").sort((a,b)=>land(a).localeCompare(land(b),"ja"));
  const bar=iso=>{
    const m=mixOf(iso), made=m?add(m.slice(0,9)):0;
    return `<div class="mixRow"><b>${esc(land(iso))}</b><small>${made?mw(Math.round(made*10))+"億kWh":"データなし"}</small><div class="mixBar">${made?powerParts.map(([name,color],i)=>m[i]?`<i style="width:${100*m[i]/made}%;background:${color}" title="${esc(name+" "+pct(100*m[i]/made))}">${m[i]/made>.09?Math.round(100*m[i]/made)+"%":""}</i>`:"").join(""):""}</div></div>`;
  };
  $("versus").innerHTML=`<div class="ds-bar"><b>日本と</b><div id="rival"></div></div>
    <table class="ds-table"><thead><tr><th></th>${pair.map(iso=>`<th>${esc(land(iso))}</th>`).join("")}</tr></thead><tbody>${Object.entries(measures).map(([key,[name]])=>`<tr class="${key===measure?"on":""}"><td>${esc(name)}</td>${pair.map(iso=>`<td><b>${esc(say(score(iso,key),key))}</b></td>`).join("")}</tr>`).join("")}</tbody></table>
    <div class="ds-h">発電の内訳</div>${pair.map(bar).join("")}
    <div class="key" id="mixKey">${powerParts.map(([name,color])=>`<span><i style="background:${color}"></i> ${name}</span>`).join("")}</div>
`;
  DSUI.pick($("rival"),{label:"比べる国",value:rival,groups:[{h:"主な国",items:peers.map(iso=>({value:iso,name:land(iso)}))},{h:"すべて",items:known.filter(iso=>!peers.includes(iso)).map(iso=>({value:iso,name:land(iso)}))}],onChange:pickRival});
}
function drawTrend() {
  const list=years(), others=peers.filter(iso=>iso!==rival).slice(0,4);
  const lines=[...others.map((iso,i)=>[iso,"var(--ink-3,#8b949b)",1.4,["","6 4","2 3","9 3 2 3"][i]]),[rival,"#2b6f9e",3,""],["JPN","#d5342b",3.4,""]];
  const all=lines.flatMap(([iso])=>list.map(y=>score(iso,measure,y))).filter(n=>n!==null);
  const top=Math.max(...all,1), low=Math.min(...all,0), y=n=>192-184*(n-low)/((top-low)||1), x=i=>960*(i+.5)/list.length;
  const now=list.indexOf(worldYear);
  $("trendTitle").innerHTML=`${esc(measures[measure][0])}の移り変わり <span class="note">0〜最大 ${esc(say(top))}。グラフを押すと、その年に移ります</span>`;
  $("trendPlot").innerHTML=`<rect x="${x(now)-960/list.length/2}" width="${960/list.length}" height="200" fill="var(--accent)" opacity=".16" stroke="none"/><path d="M0 ${y(0)}H960" stroke="var(--line)" stroke-width="1" vector-effect="non-scaling-stroke"/>`+
    lines.map(([iso,color,width,dash])=>{
      let pen="M";
      const d=list.map((year,i)=>{const n=score(iso,measure,year);if(n===null){pen="M";return "";}const s=pen+x(i)+" "+y(n);pen="L";return s;}).join("");
      return `<path d="${d}" stroke="${color}" stroke-width="${width}" stroke-dasharray="${dash}" vector-effect="non-scaling-stroke"/>`;
    }).join("");
  $("trendKey").innerHTML=[...lines].reverse().map(([iso,color,width,dash])=>`<span><svg width="24" height="8" aria-hidden="true"><path d="M0 4H24" stroke="${color}" stroke-width="${width}" stroke-dasharray="${dash}"/></svg> ${esc(land(iso))} <b>${esc(say(score(iso)))}</b></span>`).join("");
  $("trendPlot").setAttribute("aria-valuetext",`${worldYear}年 日本 ${say(score("JPN"))}、${land(rival)} ${say(score(rival))}`);
}
function drawRanks() {
  const size=iso=>add((mixOf(iso)||[]).slice(0,9));
  const big=Object.keys(globe.elec).filter(iso=>score(iso)!==null).sort((a,b)=>size(b)-size(a)).slice(0,24);
  for(const iso of ["JPN",rival]) if(score(iso)!==null&&!big.includes(iso)) big.push(iso);
  if(!big.length) {$("ranks").innerHTML=DSUI.empty({title:worldYear+"年の順位はまだ出せません",body:"ほかの年か、ほかの色分けを選んでください。"});return;}
  const rows=big.map(iso=>[iso,score(iso)]).sort((a,b)=>b[1]-a[1]), top=Math.max(...rows.map(([,n])=>Math.abs(n)),1);
  $("ranks").innerHTML=`<div class="ds-h">${esc(measures[measure][0])}の順 <span class="note">発電量の多い24か国と、比べている国</span></div><div id="rankRows">`+rows.map(([iso,n],i)=>
    `<button class="line ${iso==="JPN"?"japan":iso===rival?"rival":""}" data-iso="${iso}"><small>${i+1}</small><span>${esc(land(iso))}</span><i><u style="width:${100*Math.abs(n)/top}%;background:${shade(n,measures[measure])}"></u></i><b>${esc(say(n))}</b></button>`).join("")+"</div>";
}
