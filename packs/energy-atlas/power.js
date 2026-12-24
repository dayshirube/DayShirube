"use strict";
// The "電気の地図" page: day-ahead prices, large plants and the lines between the areas. Prices come from price.py.
const openPower=(()=>{
  const FRAME=[60,172,740,722];   // the part of the plane in view
  const anchors=[[598,290],[574,508],[545,628],[437,650],[428,596],[384,679],[274,686],[318,714],[204,744],[344,347]];
  const spots=[[694,372],[676,506],[696,646],[482,744],[366,556],[392,764],[226,612],[312,786],[112,806],[270,322]];   // name and number of each area
  const nameSpots=[[660,262],[606,470],[604,612],[474,628],[398,570],[372,716],[262,662],[330,742],[176,792],[270,336]];
  const inset='<path class="inset" d="M112 442H424L470 396V186"/>';
  const limits=[5,10,20,30], warm=["#4f8ad6","#5cb9c6","#7cc48a","#f0b048","#e0603f"];
  const fuels={Solar:["太陽光","#f8b92f"],Hydro:["水力","#3178d3"],Wind:["風力","#0aaba7"],Nuclear:["原子力","#a269e0"],Coal:["石炭","#625b57"],
    Gas:["ガス","#d96d43"],Oil:["石油","#ac4654"],Geothermal:["地熱","#a48336"],Waste:["廃棄物","#6e9953"]};
  // The lines of today, and how far each one is bent and to which side.
  const corridors=[[0,1],[1,2],[2,3],[5,6],[5,7],[6,7],[6,8],[3,4],[4,5],[3,5]], bends=[-.16,-.14,.16,.12,.1,-.2,.16,.12,.12,-.2];
  // Planned: [decided 1 or under study 2, name, due, more power there and back (MW), line above or a path, side, label position, label name].
  const plans=[
    [1,"北海道〜東北（北斗〜今別）","2028年3月",300,300,0,-1,[706,424]],
    [1,"東北〜東京","2027年11月",2770,3940,1,-1,[706,566]],
    [1,"東京〜中部（周波数変換）","2031年11月",900,900,2,1,[628,738]],
    [1,"中部〜関西","2030年6月",3000,3000,9,-1,[452,806]],
    [1,"中国〜九州","2039年3月",1000,1000,6,1,[148,630]],
    [2,"北海道〜東北〜東京（日本海ルート）","未定",2000,2000,"M547 306Q498 376 545 446Q500 486 510 530",0,[372,492],"日本海ルート"]
  ];
  const planColors=["","#ffab5c","#c9a2ff"];
  // JEPX asks for links to its top page only.
  const refs=[["卸価格・日本卸電力取引所（JEPX）","https://www.jepx.jp/"],["発電所・WRI Global Power Plant Database","https://github.com/wri/global-power-plant-database"],["CC BY 4.0","https://creativecommons.org/licenses/by/4.0/"],
    ["送電線の計画・OCCTO","https://www.occto.or.jp/assets/iinkai/kouikikeitouseibi/103/seibi_103_04_01.pdf"],["2035年度の運用容量・OCCTO","https://www.occto.or.jp/assets/iinkai/unyouyouryou/26002/2026_2_1.pdf"],["日本海ルート・OCCTO","https://www.occto.or.jp/assets/iinkai/kouikikeitouseibi_hyouka/9/hyouka09_02_01.pdf"],["市区町村の境界・国土数値情報","https://nlftp.mlit.go.jp/ksj/"]];
  let built=false, index=null, months={}, layer="price", region=9, day="", slot=36, span="day", turn=0, fuel="all", site=-1, near=false;

  // Lambert conformal conic, the same as project() of town.py divided by ten.
  const project=(()=>{
    const rad=Math.PI/180, t=p=>Math.tan(Math.PI/4+p/2), a=33*rad, b=44*rad;
    const n=Math.log(Math.cos(a)/Math.cos(b))/Math.log(t(b)/t(a)), f=Math.cos(a)*t(a)**n/n;
    return (lon,lat)=>{
      const r=f/t(lat*rad)**n, w=n*(lon-137)*rad, south=lat<28.6;
      const x=2600*r*Math.sin(w)+440, y=530-2600*(f/t(38*rad)**n-r*Math.cos(w));
      return south?[x+290,y-700]:[x,y];
    };
  })();
  const shore=()=>{const all=outlines.join("");return `<path class="shelf" d="${all}"/><path class="shelf near" d="${all}"/>`;};
  const trail=c=>`M${c[0].map(Math.round)}Q${c[1].map(Math.round)} ${c[2].map(Math.round)}`;
  const middle=([[x,y],[c,d],[u,v]])=>[(x+2*c+u)/4,(y+2*d+v)/4];
  function curve(i,shift=0) {
    const [a,b]=corridors[i], [x,y]=anchors[a], [u,v]=anchors[b], long=Math.hypot(u-x,v-y);
    const nx=(y-v)/long, ny=(u-x)/long, off=bends[i]*long;
    return [[x+nx*shift,y+ny*shift],[(x+u)/2+nx*(off+shift),(y+v)/2+ny*(off+shift)],[u+nx*shift,v+ny*shift]];
  }

  // ---- prices. Column 9 is the system price; Okinawa has no market. ----
  const title=i=>i===9?"全国（システム価格）":names[i];
  const yen=(n,digits=2)=>n.toFixed(digits)+"円";
  const mean=list=>list.reduce((s,n)=>s+n,0)/list.length;
  const days=()=>Object.keys(months[day.slice(0,7)]);
  // 48 rows of prices: the chosen day, or the mean of its month.
  function table() {
    const all=months[day.slice(0,7)];
    return span==="day"?all[day]:Array.from({length:48},(_,t)=>Array.from({length:10},(_,i)=>mean(Object.values(all).map(rows=>rows[t][i]))));
  }
  const tone=n=>warm[limits.filter(l=>n>=l).length];

  async function month(key) {
    if(!months[key]) {
      const got=await DayShirube.call("store.get",{group:"price",key});
      if(!got?.days||!Object.keys(got.days).length) throw Error("missing "+key);
      months[key]=got.days;
    }
  }
  async function pickMonth(key,last) {
    const mine=++turn;
    $("powerSide").innerHTML=DSUI.loading("stats");
    try {
      await month(key);
      if(mine!==turn) return;
      const list=Object.keys(months[key]), same=key+day.slice(7);
      day=last?list.at(-1):list.includes(same)?same:list.at(-1);
    } catch {
      if(mine!==turn) return;
      DSUI.toast("この月の価格を読み込めませんでした",{kind:"warn"});
    }
    draw();
  }

  async function open() {
    if(built) return;
    built=true;
    const box=$("power");
    box.innerHTML=`<div class="worldWait"><div class="ds-card">${DSUI.loading("area")}</div><div class="ds-card">${DSUI.loading("stats")}</div></div>`;
    try {
      index=await DayShirube.call("store.get",{group:"price",key:"months"});
      if(index) {
        await month(index.months.at(-1));
        day=index.last;
      }
      build();
    } catch {
      built=false;
      box.innerHTML=DSUI.empty({title:"電気の地図を読み込めませんでした",button:{label:"再試行",icon:"refresh"}});
      box.querySelector("button").onclick=open;
    }
  }
  function build() {
    $("power").innerHTML=`<div class="ds-bar" id="powerBar"><div id="powerLayer"></div><div id="powerMonth"></div><div id="powerDay"></div><div id="powerSpan"></div><div id="powerFuel"></div><div id="powerSite"></div><button class="ds-btn" id="powerNear"></button></div>
      <div id="powerNone"></div>
      <div id="powerGrid"><section class="ds-card" id="powerCard"><div class="note" id="powerNote"></div>
          <div id="scene"><svg id="map" role="group" aria-label="日本を10の供給区域に分けた概略図"></svg></div><div class="key" id="powerKey"></div></section>
        <section class="ds-card" id="powerSide"></section>
        <section class="ds-card" id="powerPast"><div class="ds-h" id="powerTitle"></div><svg id="pricePlot" class="townPlot" viewBox="0 0 960 200" preserveAspectRatio="none" role="slider" tabindex="0" aria-label="時刻" aria-valuemin="0" aria-valuemax="47"></svg><div class="key powerHours" aria-hidden="true"><span>0時</span><span>6時</span><span>12時</span><span>18時</span><span>24時</span></div><div class="key" id="priceKey"></div></section></div>
      <details class="note"><summary>数字の見方</summary>
        <p>卸価格は、日本卸電力取引所（JEPX）の前日スポット市場で決まった30分ごとの約定価格です。家庭の電気料金とは別で、送電の費用や税は入っていません。沖縄は市場の対象外です。月の平均は、取引量を考えない単純な平均です。</p>
        <p>発電所は World Resources Institute の Global Power Plant Database（CC BY 4.0）から日本の分を抜き出して加工したものです。掲載時の設備で、そのあとの閉鎖や増設は入っていません。地域は最寄りの都道府県で分けています。</p>
        <p>送電線は、電力広域的運営推進機関（OCCTO）の公表資料から、増える量と完成予定をまとめたものです。線は地域のつながりを示す概略で、実際の通り道とは異なります。</p>
        <p>地図は「国土数値情報（行政区域データ）」（国土交通省）を加工してつくった概略で、実際の供給区域とは一部異なります。沖縄と奄美は左上に移し、小さな島は省いています。</p>
        <div id="powerLinks">${refButtons(refs)}</div></details>`;
    DSUI.seg($("powerLayer"),{value:layer,items:[{value:"price",label:"卸価格"},{value:"plants",label:"発電所"},{value:"lines",label:"送電線"}],onChange:v=>{layer=v;draw();}});
    DSUI.seg($("powerSpan"),{value:span,items:[{value:"day",label:"1日"},{value:"month",label:"月の平均"}],onChange:v=>{span=v;draw();}});
    DSUI.pick($("powerFuel"),{label:"電源",value:fuel,items:[{value:"all",name:"すべての電源"},...Object.entries(fuels).map(([value,[name]])=>({value,name}))],onChange:v=>{fuel=v;site=-1;near=false;draw();}});
    $("powerNear").onclick=()=>{near=!near;draw();};
    $("powerLinks").onclick=e=>{const ref=refs[e.target.dataset.ref];if(ref) openRef(ref[1]);};
    const choose=e=>{
      const dot=e.target.dataset?.site, area=e.target.closest("[data-area]")?.dataset.area;
      if(dot!==undefined) {site=+dot;near=true;}
      else if(area!==undefined) region=region===+area?9:+area;
      else return false;
      draw();
      return true;
    };
    $("map").onclick=choose;
    $("map").onkeydown=e=>{if((e.key==="Enter"||e.key===" ")&&choose(e)) e.preventDefault();};
    $("powerSide").onclick=choose;
    const plot=$("pricePlot"), seek=e=>{const box=plot.getBoundingClientRect();go(Math.floor(48*(e.clientX-box.left)/box.width));};
    plot.onpointerdown=e=>{plot.setPointerCapture(e.pointerId);seek(e);};
    plot.onpointermove=e=>{if(plot.hasPointerCapture(e.pointerId)) seek(e);};
    plot.onkeydown=e=>{const to={ArrowLeft:slot-1,ArrowRight:slot+1,Home:0,End:47}[e.key];if(to!==undefined){e.preventDefault();go(to);}};
    draw();
  }
  const go=t=>{slot=Math.max(0,Math.min(47,t));draw();};

  function draw() {
    const price=layer==="price", plants=layer==="plants", empty=price&&!index;
    $("powerNone").innerHTML=empty?noData("卸価格がまだありません","エネルギーマップの卸価格を取り込んで"):"";
    $("powerGrid").hidden=empty;
    for(const id of ["powerMonth","powerDay","powerSpan"]) $(id).hidden=!price||empty;
    if(span==="month") $("powerDay").hidden=true;
    for(const id of ["powerFuel","powerSite","powerNear"]) $(id).hidden=!plants;
    $("powerPast").hidden=!price;
    if(empty) return;
    $("map").setAttribute("viewBox",FRAME.join(" "));
    ({price:drawPrice,plants:drawPlants,lines:drawLines})[layer]();
  }
  function areas(fill,label,texts) {
    const focused=document.activeElement?.closest?.("#map [data-area]")?.dataset.area;
    $("map").innerHTML=shore()+inset+outlines.map((d,i)=>`<g ${i<9&&layer!=="lines"?`tabindex="0" role="button" data-area="${i}" aria-pressed="${region===i}"`:""} class="${region===i&&layer!=="lines"?"active":""}" aria-label="${esc(label(i))}"><path class="land" d="${d}" fill="${fill(i)}"/>${texts?`<rect class="hit" x="${spots[i][0]-46}" y="${spots[i][1]-22}" width="92" height="48"/><text x="${spots[i][0]}" y="${spots[i][1]-4}">${esc(names[i])}</text><text class="num" x="${spots[i][0]}" y="${spots[i][1]+20}">${esc(texts(i))}</text>`:""}</g>`).join("");
    if(focused!==undefined) $("map").querySelector(`[data-area="${focused}"]`)?.focus({preventScroll:true});
  }

  function drawPrice() {
    const rows=table(), now=rows[slot], key=day.slice(0,7), when=span==="day"?DSUI.date.mdw(day):`${+key.slice(5)}月の平均`;
    DSUI.pick($("powerMonth"),{label:"月",value:key,items:[...index.months].reverse().map(m=>({value:m,name:m.replace("-0","-").replace("-","年")+"月"})),onChange:m=>pickMonth(m)});
    if(span==="day") DSUI.pick($("powerDay"),{label:"日",value:day,items:days().map(d=>({value:d,name:DSUI.date.mdw(d)})),onChange:d=>{day=d;draw();}});
    areas(i=>i<9?tone(now[i]):"#6b7785",i=>i<9?`${names[i]} ${yen(now[i])}`:"沖縄 対象外",i=>i<9?now[i].toFixed(1):"—");
    $("powerNote").textContent=`${when} ${clock(slot)}〜${clock(slot+1)}の卸価格（円/kWh）。地域を押すと、下のグラフで比べられます。出所：日本卸電力取引所（JEPX）`;
    $("powerKey").innerHTML=warm.map((color,i)=>`<span><i style="background:${color}"></i> ${i?limits[i-1]+"〜":limits[0]+"未満"}</span>`).join("")+" <span>円/kWh</span>";

    const line=rows.map(r=>r[region]), low=Math.min(...line), high=Math.max(...line), at=n=>clock(line.indexOf(n));
    const order=[...Array(9).keys()].map(i=>[i,mean(rows.map(r=>r[i]))]).sort((a,b)=>b[1]-a[1]), top=Math.max(...order.map(o=>o[1]),.01);
    $("powerSide").innerHTML=`<div class="townName">${esc(title(region))}</div><div class="ds-kpis">${[["平均",yen(mean(line))],[clock(slot)+"の価格",yen(line[slot])],[`最安（${at(low)}〜）`,yen(low)],[`最高（${at(high)}〜）`,yen(high)]].map(([t,v])=>`<div class="ds-kpi"><span>${esc(t)}</span><b>${esc(v)}</b></div>`).join("")}</div>
      <div class="ds-h">平均の高い順 <span class="note">${esc(when)}・1kWhあたり</span></div>${order.map(([i,n])=>`<button class="line ${i===region?"japan":""}" data-area="${i}"><span>${esc(names[i])}</span><i><u style="width:${100*n/top}%;background:${tone(n)}"></u></i><b>${esc(yen(n))}</b></button>`).join("")}`;

    const both=region===9?[[9,"#d5342b",3.4,""]]:[[9,"#8b949b",2,"6 4"],[region,"#d5342b",3.4,""]];
    const most=Math.max(...rows.flatMap(r=>both.map(([i])=>r[i])),1)*1.05, y=n=>199-195*n/most;
    $("powerTitle").innerHTML=`時刻ごとの卸価格 <span class="note">${esc(when)}。0〜最大${esc(yen(most/1.05,1))}。グラフを押すと、その時刻に移ります</span>`;
    $("pricePlot").innerHTML=`<rect x="${slot*20}" width="20" height="200" fill="var(--accent)" opacity=".2" stroke="none"/><path d="M0 199H960" stroke="var(--line)" stroke-width="1"/>`+both.map(([i,color,width,dash])=>`<path d="${rows.map((r,t)=>`${t?"L":"M"}${t*20} ${y(r[i]).toFixed(1)}h20`).join("")}" stroke="${color}" stroke-width="${width}" stroke-dasharray="${dash}" vector-effect="non-scaling-stroke"/>`).join("");
    $("pricePlot").setAttribute("aria-valuenow",slot);
    $("pricePlot").setAttribute("aria-valuetext",`${clock(slot)} ${title(region)} ${yen(line[slot])}`);
    $("priceKey").innerHTML=both.map(([i,color,width,dash])=>`<span><svg width="24" height="8" aria-hidden="true"><path d="M0 4H24" stroke="${color}" stroke-width="${width}" stroke-dasharray="${dash}"/></svg> ${esc(title(i))} <b>${esc(yen(now[i]))}</b></span>`).join("");
  }

  const siteText=i=>{const [name,kind,cap,area]=sites[i];return `${name}・${names[area]}・${fuels[kind][0]} ${kw(cap)}`;};
  function drawPlants() {
    const list=sites.map((_,i)=>i).filter(i=>(fuel==="all"||sites[i][1]===fuel)&&(region===9||sites[i][3]===region)).sort((a,b)=>sites[b][2]-sites[a][2]);
    if(!list.includes(site)) {site=-1;near=false;}
    $("powerSite").hidden=!list.length;
    if(list.length) DSUI.pick($("powerSite"),{label:"発電所",value:site,items:[{value:-1,name:"発電所を選ぶ"},...list.map(i=>({value:i,name:siteText(i)}))],onChange:v=>{site=v;near=v>=0;draw();}});
    $("powerNear").hidden=site<0;
    $("powerNear").textContent=near?"全体を見る":"周りを拡大";
    const at=site<0?null:project(sites[site][7],sites[site][6]), scale=near?4:1;
    areas(i=>region===i?"#4f7f86":"#3a5a6c",i=>names[i]);
    if(near) $("map").setAttribute("viewBox",[at[0]-74,at[1]-72,148,144].join(" "));
    $("map").insertAdjacentHTML("beforeend",list.map(i=>{const [x,y]=project(sites[i][7],sites[i][6]);return `<circle data-site="${i}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(2.7+Math.min(6,Math.sqrt(sites[i][2])/11))/scale}" fill="${fuels[sites[i][1]][1]}" stroke="#0b1b2b" stroke-width="${.7/scale}"><title>${esc(siteText(i))}</title></circle>`;}).join("")+(at?`<circle cx="${at[0]}" cy="${at[1]}" r="${13/scale}" stroke="#fff" stroke-width="${2/scale}" fill="none" pointer-events="none"/>`:""));
    $("powerNote").textContent=site<0?"円が大きいほど設備が大きい発電所です。押すと拡大し、地域を押すと絞り込みます。":siteText(site);
    $("powerKey").innerHTML=Object.values(fuels).map(([name,color])=>`<span><i style="background:${color}"></i> ${name}</span>`).join("");
    const sums=Object.entries(fuels).map(([kind,[name,color]])=>[name,color,list.filter(i=>sites[i][1]===kind).reduce((s,i)=>s+sites[i][2],0)]).filter(s=>s[2]).sort((a,b)=>b[2]-a[2]);
    $("powerSide").innerHTML=`<div class="townName">${region===9?"全国":esc(names[region])}</div><div class="ds-kpis">${[["発電所",mw(list.length)+"か所"],["設備の合計",kw(sums.reduce((s,x)=>s+x[2],0))]].map(([t,v])=>`<div class="ds-kpi"><span>${t}</span><b>${v}</b></div>`).join("")}</div>
      ${sums.length?`<div class="ds-h">電源ごとの設備</div>${sums.map(([name,color,n])=>`<div class="line"><span>${name}</span><i><u style="width:${100*n/sums[0][2]}%;background:${color}"></u></i><b>${kw(n)}</b></div>`).join("")}<div class="ds-h">大きい順</div>${list.slice(0,8).map(i=>`<button class="line ${i===site?"japan":""}" data-site="${i}" title="${esc(siteText(i))}">${esc(sites[i][0])}<b>${kw(sites[i][2])}</b></button>`).join("")}`:DSUI.empty({title:"当てはまる発電所はありません",body:"電源か地域を変えてください。"})}
      <p class="note">掲載時の設備です。いま動いているかは確かめていません。</p>`;
  }

  function drawLines() {
    areas(()=>"#3a5a6c",i=>names[i]);
    const amount=(go,back)=>(go===back?"+":"南へ +")+mw(go/10)+"万kW";
    const drawn=plans.map(([level,,due,go,back,ends,side,[x,y],short])=>{
      const color=planColors[level], size=2.8+go/800, half=short?98:go===back?56:70;
      let d=ends, [mx,my]=[521,380];
      if(typeof ends==="number") {const bow=curve(ends,side*(size/2+4));d=trail(bow);[mx,my]=middle(bow);}
      return [`<path d="${d}" stroke="${color}" stroke-width="${size}" stroke-dasharray="9 6"/>`,
        `<path class="leader" d="M${mx} ${my}L${x} ${y}"/><rect class="tag" x="${x-half}" y="${y-24}" width="${2*half}" height="48" rx="11" style="stroke:${color}"/><text class="num" x="${x}" y="${y-2}">${esc(amount(go,back))}</text><text x="${x}" y="${y+16}">${esc(short?short+"・検討中":due)}</text>`];
    });
    $("map").insertAdjacentHTML("beforeend",`<g id="plans" pointer-events="none">${corridors.map((_,i)=>`<path d="${trail(curve(i))}" stroke="#fff" stroke-opacity=".85" stroke-width="3"/>`).join("")}${drawn.map(p=>p[0]).join("")}${anchors.map(([x,y])=>`<circle class="hub" cx="${x}" cy="${y}" r="4.4"/>`).join("")}${nameSpots.map(([x,y],i)=>`<text class="place" x="${x}" y="${y}">${names[i]}</text>`).join("")}${drawn.map(p=>p[1]).join("")}</g>`);
    $("powerNote").textContent="地域どうしを結ぶ送電線と、これから増える分。太い点線ほど大きく増えます。";
    const key=(style,color,text)=>`<span><i class="stroke" style="border-top:3px ${style} ${color}"></i> ${text}</span>`;
    $("powerKey").innerHTML=key("solid","var(--ink-2)","今ある線")+key("dashed","#e8781c","決まった計画")+key("dashed","#9a63e0","検討中");
    $("powerSide").innerHTML=`<div class="ds-h">これから増える送電線</div><table class="ds-table"><thead><tr><th>区間</th><th>増える量</th><th>完成予定</th></tr></thead><tbody>${plans.map(([level,name,due,go,back])=>`<tr><td>${esc(name)}</td><td>${esc(amount(go,back))}${go===back?"":`<br>北へ +${mw(back/10)}万kW`}</td><td class="due">${level===2?"検討中":esc(due)}</td></tr>`).join("")}</tbody></table>`;
  }
  return open;
})();
