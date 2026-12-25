"use strict";
// The "町のエネルギー" page: renewables per municipality, and where the plants are. Data comes from town.py.
const openTown=(()=>{
  const PREFS="北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 新潟県 富山県 石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 鳥取県 島根県 岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県".split(" ");
  const WIDE=[1150,1780,6200,7000];
  // Columns of a municipality in "towns" (see town.py).
  const HOMES=0,COUNT=1,HOME=2,SOLAR=3,WIND_KW=4,OFFSHORE=5,HYDRO=6,GEO=7,BIO=8,WIND_ROOM=10,USE=13;
  // Name, colour, column, share of the year at full power (the figures the Ministry of the Environment uses).
  const sources=[["住宅の太陽光","#f0c04a",HOME,.137],["事業用の太陽光","#e08a2e",SOLAR,.151],["風力","#28b9bc",WIND_KW,.248],["水力","#378cdc",HYDRO,.6],["地熱","#c2504f",GEO,.8],["バイオマス","#3a9b68",BIO,.8]];
  const kinds=[["陸上風力","#1fa9ac"],["洋上風力","#7a62d8"],["バイオマス","#3a9b68"],["水力","#378cdc"],["地熱","#c2504f"],["太陽光（1万kW以上）","#e0a21c"]];
  const made=(row,only)=>sources.reduce((s,[,,c,rate],i)=>s+(only===undefined||only===i?row[c]*rate*8.76/1000:0),0);   // GWh a year
  const room=row=>row[9]+row[10]+row[11]+row[12];
  const measures={
    home:["住宅の太陽光","100世帯あたりの件数",[3,6,9,13],solar,row=>row[HOMES]?100*row[COUNT]/row[HOMES]:null,n=>n.toFixed(1)+"件","10kW未満の太陽光（主に住宅の屋根）の件数を、世帯数で割ったもの。"],
    self:["再エネの自給率","%",[10,25,50,100],palette,row=>row[USE]?100*made(row)/row[USE]:null,n=>mw(Math.round(n))+"%","町の再エネが1年につくる電気÷町で使う電気の目安。100%を超える町は、差し引きでほかへ送る側です。"],
    room:["再エネの余地","使う電気の何倍か",[1,3,10,30],blues,row=>row[USE]?room(row)/row[USE]:null,n=>n<10?n.toFixed(1)+"倍":mw(Math.round(n))+"倍","環境省が見積もる、置ける太陽光・風力・中小水力・地熱でつくれる電気の量。採算や地元の合意は含みません。"]
  };
  const refs=[["市町村別の導入量・資源エネルギー庁","https://www.fit-portal.go.jp/PublicInfoSummary"],["発電所の一覧・資源エネルギー庁","https://www.fit-portal.go.jp/PublicInfo"],["電気使用量と余地・環境省","https://policies.env.go.jp/policy/roadmap/local_keikaku/kuiki/karte.html"],["風況マップ・環境省 REPOS（PDL1.0）","https://repos.env.go.jp/web/data/wind_map"],["屋根の太陽光・環境省 REPOS（PDL1.0）","https://repos.env.go.jp/web/data/mounted_data"],["世帯数・総務省","https://www.soumu.go.jp/main_sosiki/jichi_gyousei/daityo/jinkou_jinkoudoutai-setaisuu.html"],["市区町村の境界・国土数値情報","https://nlftp.mlit.go.jp/ksj/"],["住所の位置・Geolonia","https://github.com/geolonia/japanese-addresses"]];
  let data=null, spot="", mode="towns", measure="home", state="run", picked=new Set([0,1,2]), chosen=null, sites=[];

  const energy=gwh=>gwh>=100?(gwh/100).toFixed(gwh<1000?1:0).replace(/\B(?=(\d{3})+$)/g,",")+"億kWh":mw(Math.round(gwh*100))+"万kWh";
  const power=kw=>kw>=1e7?mw(Math.round(kw/10000))+"万kW":kw>=10000?mw(Math.round(kw/1000)/10)+"万kW":mw(Math.round(kw))+"kW";
  const named=code=>!code?"全国":code.length===2?PREFS[code-1]:TOWNS[code][0];
  const inside=code=>Object.keys(data.rows).filter(c=>c.startsWith(code));
  // A municipality, or the sum of a prefecture or the nation.
  const rowOf=code=>data.rows[code]||(code?null:data.whole)||inside(code).reduce((sum,c)=>sum.map((v,i)=>v+(data.rows[c][i]||0)),Array(14).fill(0));
  const pastOf=(code,letter)=>!code?data.past.nation[letter]:inside(code).reduce((sum,c)=>{const v=data.past.rows[c][letter];return v?sum.map((x,i)=>x+v[i]):sum;},data.past.dates.map(()=>0));
  const value=code=>measures[measure][4](data.rows[code]);
  const tone=n=>n===null?"var(--surface-2)":measures[measure][3][measures[measure][2].filter(l=>n>=l).length];
  const get=key=>DayShirube.call("store.get",{group:"town",key});
  const script=file=>new Promise((yes,no)=>{
    const tag=document.createElement("script");
    tag.src=file;
    tag.onload=yes;
    tag.onerror=no;
    document.head.append(tag);
  });

  async function open() {
    if(data) return;
    const box=$("town");
    box.innerHTML=`<div class="worldWait"><div class="ds-card">${DSUI.loading("area")}</div><div class="ds-card">${DSUI.loading("stats")}</div></div>`;
    try {
      const [towns,past,...plants]=await Promise.all([...["towns","history","plants-wind","plants-other","plants-solar"].map(get),typeof TOWNS==="undefined"?script("townmap.js"):null]);
      plants.pop();
      if(!towns||!past||plants.some(p=>!p)) {
        box.innerHTML=noData("町のデータがまだありません","エネルギーマップの町のデータを取り込んで");
        return;
      }
      data={...towns,past,listed:plants[0].date,plants:plants.flatMap(p=>p.rows).sort((a,b)=>b[2]-a[2])};
      // The national figures also hold plants whose municipality is unknown.
      const whole=rowOf("");
      data.whole=whole.map((v,i)=>towns.nation[i]??v);
      build();
    } catch {
      data=null;
      box.innerHTML=DSUI.empty({title:"町のデータを読み込めませんでした",button:{label:"再試行",icon:"refresh"}});
      box.querySelector("button").onclick=open;
    }
  }
  function build() {
    const month=d=>d.replace(/-0?/,"年")+"月";
    $("town").innerHTML=`<div class="ds-bar" id="townBar"><div id="townMode"></div><div id="townPref"></div><div id="townPick"></div><button class="ds-btn" id="townBack">全国に戻る</button></div>
      <div id="townGrid">
        <section class="ds-card" id="townCard"><div class="ds-bar" id="townTools"></div><div class="note" id="townNote"></div>
          <svg id="townMap" role="group" aria-label="市区町村の地図"><g id="townRaster"></g><g id="townShapes">${Object.entries(TOWNS).map(([code,[name,,,d]])=>`<path data-code="${code}" d="${d}"><title></title></path>`).join("")}</g><g id="townMarks"></g><g id="townSites"></g></svg>
          <div class="key" id="townKey"></div></section>
        <section class="ds-card" id="townPanel"></section>
        <section class="ds-card" id="townTrend"></section>
        <section class="ds-card" id="townRanks"></section>
      </div>
      <details class="note"><summary>数字の見方</summary>
        <p>資源エネルギー庁・環境省・総務省の公開データを加工しています。設備の量は、固定価格買取（FIT・FIP）の認定を受けて動いている設備を市区町村ごとに数えたものです（${month(data.date)}末）。認定を受けていない設備や、電力会社の大きな水力は入っていません。市区町村が分からない設備は、全国の合計だけに含めています。</p>
        <p>風力には洋上を含みます（環境省の自治体排出量カルテは洋上を除いているため、秋田県などで差が出ます）。</p>
        <p>つくる電気の量は、設備の量に電源ごとの標準的な利用率（太陽光 13.7%・15.1%、風力 24.8%、水力 60%、地熱・バイオマス 80%）を掛けた目安です。使う電気の量は、環境省が県の統計を人口や産業の規模で割り振った推計で、町ごとの実測ではありません。</p>
        <p>10kW未満の太陽光には、空き地に小さく分けて置いたものも含まれます。世帯の少ない村では、件数の割合が高く出ることがあります。</p>
        <p>発電所は ${month(data.listed)}末の認定の一覧です。同じ会社が同じ地区に持つ設備は1つにまとめ、大字の位置に置いています（分からないものは町の中央）。石炭と一緒に燃やす発電所のバイオマスは、石炭の分も含めた出力です。風力は20kW以上、太陽光は1万kW以上を載せています。</p>
        <p>風の地図は、環境省が1991〜2010年の気象を計算で再現した、地上80mの年平均の風速です（約500m四方の値を、約2km四方にならしています）。実際に測った値ではなく、誤差を含みます。町の名前と境界は、いまのものに合わせています。</p>
        <p>屋根の地図は、環境省が2021年度に見積もった、建物に置ける太陽光の量です（約500m四方の値を、約1km四方にならしています）。建物の形や用途から計算したもので、屋根の強さ・日陰・費用は1軒ずつ確かめたものではありません。町ごとの合計は、環境省の公表値と少し違うことがあります。設置ずみの割合は、10kW未満の太陽光を戸建ての分とみなした目安です。</p>
        <p>沖縄・奄美・トカラは左上に寄せ、小笠原は地図から外しています。市区町村の境界は「国土数値情報（行政区域データ）」（国土交通省）を加工、住所の位置は Geolonia 住所データ（CC BY 4.0）を加工して使っています。</p>
        <div id="townLinks">${refButtons(refs)}</div>
      </details>`;
    $("townLinks").onclick=e=>{const ref=refs[e.target.dataset.ref];if(ref) openRef(ref[1]);};
    modes();
    $("townBack").onclick=()=>go("");
    $("townShapes").onclick=e=>{
      const code=e.target.dataset.code;
      if(code) go(mode==="sites"&&!spot?code.slice(0,2):code);
    };
    $("townSites").onclick=e=>{const i=e.target.dataset.site;if(i!==undefined) {chosen=data.plants[i];draw();}};
    $("townPanel").onclick=e=>{
      const row=e.target.closest("[data-plant]");
      if(!row) return;
      chosen=data.plants[row.dataset.plant];
      if(mode==="towns") {mode="sites";picked.add(chosen[1]);state="all";modes();tools();}
      if(!chosen[5].startsWith(spot.slice(0,2))||!spot) go(chosen[5].slice(0,2)); else draw();
    };
    $("townRanks").onclick=e=>{const row=e.target.closest("[data-code]");if(row) go(row.dataset.code);};
    tools();
    draw();
  }
  function modes() {
    DSUI.seg($("townMode"),{value:mode,items:[{value:"towns",label:"町を比べる"},{value:"sites",label:"発電所"},{value:"wind",label:"風の地図"},{value:"roof",label:"屋根の地図"}],onChange:async v=>{
      try {await rasters[v]?.load();}
      catch {DSUI.toast("地図を読み込めませんでした",{kind:"warn"});modes();return;}
      mode=v;
      chosen=null;
      tools();
      draw();
    }});
  }
  function go(code) {
    if(chosen&&!chosen[5].startsWith(code)) chosen=null;
    spot=code;
    draw();
  }
  function tools() {
    const box=$("townTools");
    box.hidden=!!rasters[mode];
    box.innerHTML='<div id="toolA"></div><div id="toolB"></div>';
    if(mode==="towns") DSUI.pick($("toolA"),{label:"色分け",value:measure,items:Object.entries(measures).map(([v,[name]])=>({value:v,name})),onChange:v=>{measure=v;draw();}});
    else if(mode==="sites") {
      DSUI.chips($("toolA"),{multi:true,values:[...picked],items:kinds.map(([label],value)=>({value,label})),onChange:v=>{picked=new Set(v);draw();}});
      DSUI.seg($("toolB"),{value:state,items:[{value:"run",label:"稼働中"},{value:"plan",label:"計画中"},{value:"all",label:"両方"}],onChange:v=>{state=v;draw();}});
    }
  }
  function frame() {
    if(!spot) return WIDE;
    const boxes=[...document.querySelectorAll("#townShapes path")].filter(p=>p.dataset.code.startsWith(spot.slice(0,2))&&p.dataset.code!=="13421"&&!/^13(3[6-9]|40)/.test(p.dataset.code)).map(p=>p.getBBox()).filter(b=>b.width);
    const x=Math.min(...boxes.map(b=>b.x)), y=Math.min(...boxes.map(b=>b.y)), w=Math.max(...boxes.map(b=>b.x+b.width))-x, h=Math.max(...boxes.map(b=>b.y+b.height))-y, gap=.05*Math.max(w,h);
    return [x-gap,y-gap,w+2*gap,h+2*gap];
  }
  function draw() {
    const pref=spot.slice(0,2), sum=rowOf(spot), view=frame();
    DSUI.pick($("townPref"),{label:"都道府県",value:pref,items:[{value:"",name:"全国"},...PREFS.map((name,i)=>({value:String(i+1).padStart(2,"0"),name}))],onChange:go});
    $("townPick").hidden=!pref;
    $("townBack").hidden=!pref;
    if(pref) DSUI.pick($("townPick"),{label:"市区町村",value:spot,items:[{value:pref,name:"県全体".replace("県",{"01":"道","13":"都","26":"府","27":"府"}[pref]||"県")},...inside(pref).map(code=>({value:code,name:named(code)}))],onChange:go});
    $("townMap").setAttribute("viewBox",view.join(" "));
    for(const path of $("townShapes").children) {
      const code=path.dataset.code, n=value(code);
      path.setAttribute("fill",mode==="towns"?tone(n):rasters[mode]?"transparent":"var(--surface-2)");
      path.setAttribute("class",pref&&!code.startsWith(pref)?"far":"");
      path.firstChild.textContent=PREFS[code.slice(0,2)-1]+named(code)+(mode==="towns"&&n!==null?" "+measures[measure][5](n):rasters[mode]?.hint(code)||"");
    }
    $("townMarks").innerHTML=spot.length===5&&TOWNS[spot][3]?`<path d="${TOWNS[spot][3]}"/>`:"";
    if(mode==="towns") {
      const [,unit,limits,colors,,,note]=measures[measure];
      $("townSites").innerHTML="";
      $("townNote").textContent=note;
      $("townKey").innerHTML=colors.map((color,i)=>`<span><i style="background:${color}"></i> ${i?mw(limits[i-1])+"〜":mw(limits[0])+"未満"}</span>`).join("")+` <span>${unit}</span>`;
      townPanel(sum);
      townTrend(sum);
      townRanks(pref);
    } else if(mode==="roof") {
      drawRoof();
      roofPanel(sum);
      roofTrend();
      roofRanks(pref);
    } else if(mode==="wind") {
      drawWind(view);
      windPanel();
      windTrend();
      windRanks(pref);
    } else {
      drawSites(view);
      sitesPanel();
      sitesTrend();
    }
    $("townRanks").hidden=mode==="sites";
    $("townRaster").innerHTML=rasters[mode]?.picture()||"";
    $("townMap").classList.toggle("raster",!!rasters[mode]);
    $("townMap").classList.toggle("near",!!pref);
  }

  const line=(name,width,color,text,attrs="",tag="div")=>`<${tag} class="line" ${attrs}><span>${esc(name)}</span><i><u style="width:${width}%;background:${color}"></u></i><b>${esc(text)}</b></${tag}>`;
  const card=(title,text)=>`<div class="ds-kpi"><span>${esc(title)}</span><b>${esc(text)}</b></div>`;
  const plantLine=(p,top)=>line((p[6]?"":"［計画］")+(p[0]||"名前の公表なし")+(p[7]?"・"+p[7]:""),100*p[2]/top,kinds[p[1]][1],power(p[2]),`data-plant="${data.plants.indexOf(p)}" title="${esc(plantText(p))}" aria-pressed="${p===chosen}"`,"button");
  const plantText=p=>`${kinds[p[1]][0].replace(/（.*/,"")} ${power(p[2])} ${p[0]||"名前の公表なし"} ${PREFS[p[5].slice(0,2)-1]}${named(p[5])}${p[7]||""} ${p[6]?(p[6]>2013?p[6]+"年から":"2013年以前から"):"計画中"}`;

  function townPanel(row) {
    const all=made(row), use=row[USE], per=100*row[COUNT]/row[HOMES], top=Math.max(all,use), here=spot?data.plants.filter(p=>p[5].startsWith(spot)):[];
    const place=spot.length===5?(()=>{const order=Object.keys(data.rows).filter(c=>value(c)!==null).sort((a,b)=>value(b)-value(a));return `${measures[measure][0]}は全国${mw(order.length)}市区町村のうち${mw(order.indexOf(spot)+1)}番目`;})():"";
    $("townPanel").innerHTML=`<div class="townName">${spot.length===5?`<small>${esc(PREFS[spot.slice(0,2)-1])}</small> `:""}${esc(named(spot))}</div>${place?`<div class="note">${esc(place)}</div>`:""}
      <div class="ds-kpis">${card("住宅の太陽光",mw(row[COUNT])+"件")}${card("100世帯あたり",per.toFixed(1)+"件")}${card("再エネの自給率",use?mw(Math.round(100*all/use))+"%":"—")}${card("再エネの余地÷使う電気",use?measures.room[5](room(row)/use):"—")}</div>
      <div class="ds-h">1年の電気 <span class="note">目安</span></div>
      <div class="supply"><small>使う</small><div class="mixBar"><i style="width:${100*use/top}%;background:var(--ink-3,#8b949b)"></i></div><b>${energy(use)}</b>
        <small>つくる</small><div class="mixBar">${sources.map(([name,color],i)=>`<i style="width:${100*made(row,i)/top}%;background:${color}" title="${esc(name+" "+energy(made(row,i)))}"></i>`).join("")}</div><b>${energy(all)}</b></div>
      <div>${sources.map(([name,color],i)=>[name,color,made(row,i),row[sources[i][2]]]).filter(s=>s[3]).sort((a,b)=>b[2]-a[2]).map(([name,color,gwh,kw])=>line(name,100*gwh/Math.max(...sources.map((_,i)=>made(row,i))),color,energy(gwh),`title="${esc(name+" "+power(kw))}"`)).join("")||'<p class="note">認定を受けて動いている設備はありません。</p>'}</div>
      ${here.length?`<div class="ds-h">大きな発電所 <span class="note">押すと地図に出ます</span></div><div>${here.slice(0,6).map(p=>plantLine(p,here[0][2])).join("")}</div>`:""}`;
  }
  const dates=()=>data.past.dates.map(d=>+d.slice(0,4)+(+d.slice(5)-3)/12);
  const axis=()=>`<div class="key townYears" aria-hidden="true">${data.past.dates.map(d=>`<span>${d.endsWith("-03")?d.slice(0,4):d.replace(/-0?/,"/")}</span>`).join("")}</div>`;
  // Stacked bars per year: series = [name, colour, values].
  function bars(title,note,series,text) {
    const n=data.past.dates.length, sums=data.past.dates.map((_,i)=>series.reduce((s,[,,v])=>s+v[i],0)), top=Math.max(...sums)*1.03||1, wide=960/n;
    return `<div class="ds-h">${esc(title)} <span class="note">${esc(note)}</span></div><svg class="townPlot" viewBox="0 0 960 200" preserveAspectRatio="none" role="img" aria-label="${esc(title+" "+data.past.dates[0]+" "+text(sums[0])+" から "+data.past.dates[n-1]+" "+text(sums[n-1]))}">${data.past.dates.map((d,i)=>{
      let base=200;
      return series.map(([name,color,v])=>{const h=200*v[i]/top;base-=h;return h>0?`<rect x="${i*wide+8}" y="${base}" width="${wide-16}" height="${h}" fill="${color}" stroke="none"><title>${esc(d+" "+name+" "+text(v[i]))}</title></rect>`:"";}).join("");
    }).join("")}</svg>${axis()}<div class="key">${series.map(([name,color,v])=>`<span><i style="background:${color}"></i> ${esc(name)} <b>${esc(text(v[n-1]))}</b></span>`).join("")}</div>`;
  }
  function townTrend(row) {
    if(measure==="home") {
      const lines=[["","全国","#8b949b",2,"6 4"]];
      if(spot) lines.push([spot.slice(0,2),named(spot.slice(0,2)),"#2b6f9e",spot.length===2?3.4:2.2,""]);
      if(spot.length===5) lines.push([spot,named(spot),"#d5342b",3.4,""]);
      const values=lines.map(([code])=>{const homes=code?rowOf(code)[HOMES]:data.nation[0];return pastOf(code,"h").map(n=>100*n/homes);}), top=Math.max(...values.flat(),1)*1.05, n=data.past.dates.length;
      const x=i=>960*(i+.5)/n;
      $("townTrend").innerHTML=`<div class="ds-h">住宅の太陽光の移り変わり <span class="note">100世帯あたり（いまの世帯数で計算）。0〜最大${(top/1.05).toFixed(1)}件</span></div><svg class="townPlot" viewBox="0 0 960 200" preserveAspectRatio="none" role="img" aria-label="住宅の太陽光の移り変わり"><path d="M0 199H960" stroke="var(--line)" stroke-width="1"/>${lines.map(([,,color,width,dash],k)=>`<path d="${values[k].map((v,i)=>(i?"L":"M")+x(i)+" "+(199-195*v/top)).join("")}" stroke="${color}" stroke-width="${width}" stroke-dasharray="${dash}" vector-effect="non-scaling-stroke"/>`).join("")}</svg>${axis()}<div class="key">${lines.map(([,name,color,width,dash],k)=>`<span><svg width="24" height="8" aria-hidden="true"><path d="M0 4H24" stroke="${color}" stroke-width="${width}" stroke-dasharray="${dash}"/></svg> ${esc(name)} <b>${values[k][0].toFixed(1)}→${values[k][n-1].toFixed(1)}件</b></span>`).join("")}</div>`;
      return;
    }
    const each=row[COUNT]?row[HOME]/row[COUNT]:0, scale=(letter,kw,rate)=>pastOf(spot,letter).map(v=>v*kw*rate*8.76/1000);
    $("townTrend").innerHTML=bars(`${named(spot)}の再エネの移り変わり`,"1年につくる電気の目安。水力・地熱を除く",[["事業用の太陽光",sources[1][1],scale("s",1,.151)],["住宅の太陽光",sources[0][1],scale("h",each,.137)],["風力",sources[2][1],scale("w",1,.248)],["バイオマス",sources[5][1],scale("b",1,.8)]],energy);
  }
  function townRanks(pref) {
    const [name,,,,,text]=measures[measure];
    const order=inside(pref).filter(c=>value(c)!==null).sort((a,b)=>value(b)-value(a)), top=Math.max(value(order[0]),.1), shown=order.slice(0,20);
    if(spot.length===5&&!shown.includes(spot)) shown.push(spot);
    $("townRanks").innerHTML=`<div class="ds-h">${esc(named(pref))}の${esc(name)}の順 <span class="note">${mw(order.length)}市区町村のうち上位20</span></div>${rankRows(pref,order,shown,code=>100*value(code)/top,code=>tone(value(code)),code=>text(value(code)))}`;
  }
  const rankRows=(pref,order,shown,width,color,text)=>`<div class="townRows">${shown.map(code=>`<button class="line ${code===spot?"japan":""}" data-code="${code}"><small>${order.indexOf(code)+1}</small><span title="${esc(PREFS[code.slice(0,2)-1]+named(code))}">${esc(named(code))}${pref?"":` <em>${esc(PREFS[code.slice(0,2)-1].replace(/[都府県]$/,""))}</em>`}</span><i><u style="width:${width(code)}%;background:${color(code)}"></u></i><b>${esc(text(code))}</b></button>`).join("")}</div>`;

  // ---- wind: the speed over land from windmap.js, with the turbines on top ----
  const windLimits=[5,6,7,8], turbine="#f07f1d", windy=5.5;   // m/s, the mean a town needs to be listed as windy
  const breeze=n=>blues[windLimits.filter(l=>n>=l).length];
  const speed=n=>n.toFixed(1)+"m/s";
  const turbines=code=>data.plants.filter(p=>p[1]<2&&p[5].startsWith(code));
  // [mean speed, share of strong wind in %] of a municipality, or over the land of a prefecture or the nation.
  function windOf(code) {
    const list=inside(code).map(c=>TOWN_WIND[c]).filter(Boolean), all=list.reduce((s,t)=>s+t[2],0);
    return all?[0,1].map(i=>list.reduce((s,t)=>s+t[i]*t[2],0)/all):null;
  }
  // A map of cells (see encode() in wind.py) as one image under the borders; paint = level to colour.
  function picture({cell,rows},paint) {
    const lines=Object.entries(rows).map(([y,line])=>{
      const cells=[];
      let x=0;
      for(const [part] of line.matchAll(/-?\d+|[a-z]/g)) if(/\d/.test(part)) x+=+part; else cells.push([x++,part.charCodeAt(0)-97]);
      return [+y,cells];
    });
    const left=lines.reduce((m,[,c])=>Math.min(m,c[0][0]),1e9), right=lines.reduce((m,[,c])=>Math.max(m,c.at(-1)[0]),0), top=Math.min(...lines.map(l=>l[0])), bottom=Math.max(...lines.map(l=>l[0]));
    const canvas=document.createElement("canvas");
    canvas.width=right-left+1;
    canvas.height=bottom-top+1;
    const pen=canvas.getContext("2d");
    for(const [y,cells] of lines) for(const [x,level] of cells) {pen.fillStyle=paint(level);pen.fillRect(x-left,y-top,1,1);}
    return `<image href="${canvas.toDataURL()}" x="${left*cell}" y="${top*cell}" width="${canvas.width*cell}" height="${canvas.height*cell}" preserveAspectRatio="none"/>`;
  }
  const once=work=>{let kept;return ()=>kept??=work();};
  const rasters={
    wind:{load:()=>typeof WIND==="undefined"?script("windmap.js"):null,picture:once(()=>picture(WIND,level=>breeze(WIND.low+WIND.step*level))),hint:code=>TOWN_WIND[code]?` 平均 ${speed(TOWN_WIND[code][0])}`:""},
    roof:{load:()=>typeof ROOF==="undefined"?script("roofmap.js"):null,picture:once(()=>picture(ROOF,level=>solar[level])),hint:code=>TOWN_ROOF[code]?` 屋根に ${power(roofOf(code).total)}`:""}
  };
  function drawWind(view) {
    const pref=spot.slice(0,2), scale=Math.max(view[2]/760,view[3]/760), radius=p=>scale*Math.max(2.4,Math.sqrt(p[2])*(pref?.036:.02));
    $("townSites").innerHTML=turbines(pref).map(p=>`<circle data-site="${data.plants.indexOf(p)}" cx="${p[3]}" cy="${p[4]}" r="${radius(p).toFixed(1)}" fill="${turbine}" stroke="${p[6]?"#fff":turbine}" class="${p[6]?"":"plan"} ${p===chosen?"on":""}"><title>${esc(plantText(p))}</title></circle>`).join("")+(chosen?`<circle class="ring" cx="${chosen[3]}" cy="${chosen[4]}" r="${(radius(chosen)+6*scale).toFixed(1)}"/>`:"");
    $("townNote").textContent=chosen?plantText(chosen):"地上80mの年平均の風速に、風力発電所を重ねています。円が大きいほど出力が大きい発電所です。";
    $("townKey").innerHTML=blues.map((color,i)=>`<span><i style="background:${color}"></i> ${i?windLimits[i-1]+"〜":windLimits[0]+"未満"}</span>`).join("")+` <span>m/s</span> <span><i class="dotKey" style="background:${turbine}"></i> 風力発電所</span> <span><i class="ringKey"></i> 計画中</span>`;
  }
  function windPanel() {
    const wind=windOf(spot), here=turbines(spot), total=list=>power(list.reduce((s,p)=>s+p[2],0)), run=here.filter(p=>p[6]), plan=here.filter(p=>!p[6]);
    $("townPanel").innerHTML=`<div class="townName">${spot.length===5?`<small>${esc(PREFS[spot.slice(0,2)-1])}</small> `:""}${esc(named(spot))}</div>
      <div class="ds-kpis">${card("平均の風速",wind?speed(wind[0]):"—")}${card(`${WIND.strong}m/s以上の土地`,wind?Math.round(wind[1])+"%":"—")}${card(`稼働中（${mw(run.length)}か所）`,total(run))}${card(`計画中（${mw(plan.length)}か所）`,total(plan))}</div>
      ${here.length?`<div class="ds-h">風力発電所 <span class="note">${mw(here.length)}か所${here.length>12?"のうち上位12":""}</span></div><div>${here.slice(0,12).map(p=>line((p[6]?"":"［計画］")+(p[0]||"名前の公表なし")+(p[7]?"・"+p[7]:""),100*p[2]/here[0][2],turbine,power(p[2]),`data-plant="${data.plants.indexOf(p)}" title="${esc(plantText(p))}" aria-pressed="${p===chosen}"`,"button")).join("")}</div>`:'<p class="note">認定を受けた風力発電所（20kW以上）はありません。</p>'}`;
  }
  function windTrend() {
    $("townTrend").innerHTML=bars(`${named(spot)}の風力の移り変わり`,"動いている設備の出力。洋上を含む",[["風力",turbine,pastOf(spot,"w")]],power);
  }
  function windRanks(pref) {
    const taken=new Set(turbines("").map(p=>p[5]));
    const order=inside(pref).filter(c=>TOWN_WIND[c]?.[0]>=windy&&!taken.has(c)&&!data.rows[c][WIND_KW]&&data.rows[c][WIND_ROOM]>=100).sort((a,b)=>TOWN_WIND[b][0]-TOWN_WIND[a][0]), shown=order.slice(0,20);
    $("townRanks").innerHTML=`<div class="ds-h">風が強いのに、風力発電所がない${pref?"":"全国の"}町 <span class="note">平均の風速の順。${mw(order.length)}市区町村${order.length>20?"のうち上位20":""}</span></div>${shown.length?rankRows(pref,order,shown,c=>100*TOWN_WIND[c][0]/TOWN_WIND[shown[0]][0],c=>breeze(TOWN_WIND[c][0]),c=>speed(TOWN_WIND[c][0])):'<p class="note">当てはまる町はありません。</p>'}
      <p class="note">平均${windy}m/s以上で、環境省の見積もりで陸上の風力を置ける余地が年1億kWh以上ある町を並べています。採算や地元の合意、送電線の空きは含みません。</p>`;
  }

  function drawSites(view) {
    const [,,w,h]=view, scale=Math.max(w/760,h/760), pref=spot.slice(0,2);
    sites=data.plants.filter(p=>picked.has(p[1])&&(state==="all"||(state==="run")===!!p[6])&&p[5].startsWith(spot));
    const radius=p=>scale*Math.max(2.2,Math.sqrt(p[2])*(pref ? .042 : .027));
    const seen=data.plants.filter(p=>picked.has(p[1])&&(state==="all"||(state==="run")===!!p[6])&&(!pref||p[5].startsWith(pref)));
    const dot=p=>`<circle data-site="${data.plants.indexOf(p)}" cx="${p[3]}" cy="${p[4]}" r="${radius(p).toFixed(1)}" fill="${kinds[p[1]][1]}" stroke="${kinds[p[1]][1]}" class="${p[6]?"":"plan"} ${p===chosen?"on":""}"><title>${esc(plantText(p))}</title></circle>`;
    $("townSites").innerHTML=seen.map(dot).join("")+(chosen&&!seen.includes(chosen)?dot(chosen):"")+(chosen?`<circle class="ring" cx="${chosen[3]}" cy="${chosen[4]}" r="${(radius(chosen)+6*scale).toFixed(1)}"/>`:"");
    $("townNote").textContent=chosen?plantText(chosen):"円が大きいほど出力が大きい発電所です。押すと、会社名と場所が出ます。";
    $("townKey").innerHTML=kinds.map(([name,color],i)=>picked.has(i)?`<span><i style="background:${color}"></i> ${name}</span>`:"").join("")+(state==="run"?"":'<span><i class="ringKey"></i> 計画中</span>');
  }
  function sitesPanel() {
    const total=list=>power(list.reduce((s,p)=>s+p[2],0));
    const mine=data.plants.filter(p=>picked.has(p[1])&&p[5].startsWith(spot)), run=mine.filter(p=>p[6]), plan=mine.filter(p=>!p[6]);
    $("townPanel").innerHTML=`<div class="townName">${spot.length===5?`<small>${esc(PREFS[spot.slice(0,2)-1])}</small> `:""}${esc(named(spot))}</div>
      <div class="ds-kpis">${card("稼働中",mw(run.length)+"か所")}${card("稼働中の出力",total(run))}${card("計画中",mw(plan.length)+"か所")}${card("計画中の出力",total(plan))}</div>
      ${sites.length?`<div class="ds-h">出力の大きい順 <span class="note">${mw(sites.length)}か所のうち上位${Math.min(14,sites.length)}</span></div><div>${sites.slice(0,14).map(p=>plantLine(p,sites[0][2])).join("")}</div>`:DSUI.empty({title:"当てはまる発電所はありません",body:"電源の種類か、稼働中・計画中を変えてください。"})}`;
  }
  function sitesTrend() {
    const past=[["風力",sources[2][1],"w",[0,1]],["バイオマス",sources[5][1],"b",[2]],["太陽光（住宅を除く）",sources[1][1],"s",[5]]].filter(([,,,ids])=>ids.some(i=>picked.has(i)));
    $("townTrend").innerHTML=past.length?bars(`${named(spot)}の設備の移り変わり`,"動いている設備の出力。バイオマスは燃料の割合で按分",past.map(([name,color,letter])=>[name,color,pastOf(spot,letter)]),power):'<p class="note">風力・バイオマス・太陽光を選ぶと、2019年からの移り変わりが出ます。</p>';
  }

  // ---- roofs: the solar power that fits on buildings, from roofmap.js ----
  const buildings=[["戸建て住宅など","#e57920"],["集合住宅","#f4ae32"],["工場・倉庫","#5b8fc9"],["役所・病院・学校","#3a9b68"],["その他の建物","#a39a8c"]];
  // kW per kind of building, their sum and GWh a year, of a municipality, a prefecture or the nation.
  function roofOf(code) {
    const all=inside(code).reduce((sum,c)=>sum.map((v,i)=>v+(TOWN_ROOF[c]?.[i]||0)),Array(6).fill(0)), kinds=all.slice(0,5).map(v=>v*1000);
    return {kinds,total:kinds.reduce((a,b)=>a+b,0),gwh:all[5]};
  }
  // Room left on houses: the estimate less what is there (systems under 10 kW).
  const houseRoom=code=>Math.max(0,(TOWN_ROOF[code]?.[0]||0)*1000-data.rows[code][HOME]);
  function drawRoof() {
    $("townSites").innerHTML="";
    $("townNote").textContent="建物の屋根などに置ける太陽光の量（1km²あたり）。環境省の見積もりで、すでに置かれた分も含みます。";
    $("townKey").innerHTML=solar.map((color,i)=>`<span><i style="background:${color}"></i> ${i?mw(ROOF.limits[i-1])+"〜":mw(ROOF.limits[0])+"未満"}</span>`).join("")+" <span>kW/km²</span>";
  }
  function roofPanel(row) {
    const {kinds,total,gwh}=roofOf(spot), top=Math.max(...kinds,1), house=kinds[0], share=house?Math.min(100,100*row[HOME]/house):0;
    $("townPanel").innerHTML=`<div class="townName">${spot.length===5?`<small>${esc(PREFS[spot.slice(0,2)-1])}</small> `:""}${esc(named(spot))}</div>
      <div class="ds-kpis">${card("建物に置ける量",power(total))}${card("1年につくれる電気",energy(gwh))}${card("町で使う電気に対して".replace("町",spot.length===5?"町":spot?"県":"全国"),row[USE]?mw(Math.round(100*gwh/row[USE]))+"%":"—")}${card("戸建ての屋根の設置ずみ",house?share.toFixed(share<10?1:0)+"%":"—")}</div>
      <div class="ds-h">建物の種類ごとに置ける量</div><div>${buildings.map(([name,color],i)=>line(name,100*kinds[i]/top,color,power(kinds[i]))).join("")}</div>
      <div class="ds-h">戸建ての屋根 <span class="note">設置ずみは10kW未満の太陽光</span></div>
      <div class="supply"><small>置ける</small><div class="mixBar"><i style="width:100%;background:${buildings[0][1]};opacity:.35"></i></div><b>${power(house)}</b><small>設置ずみ</small><div class="mixBar"><i style="width:${share}%;background:${buildings[0][1]}"></i></div><b>${power(row[HOME])}</b></div>`;
  }
  function roofTrend() {
    $("townTrend").innerHTML=bars(`${named(spot)}の住宅の太陽光の移り変わり`,"10kW未満の件数",[["住宅の太陽光",buildings[0][1],pastOf(spot,"h")]],n=>mw(Math.round(n))+"件");
  }
  function roofRanks(pref) {
    const order=inside(pref).filter(c=>houseRoom(c)>0).sort((a,b)=>houseRoom(b)-houseRoom(a)), shown=order.slice(0,20);
    if(spot.length===5&&order.includes(spot)&&!shown.includes(spot)) shown.push(spot);
    $("townRanks").innerHTML=`<div class="ds-h">戸建ての屋根に、まだ置ける量が多い${pref?"":"全国の"}町 <span class="note">置ける量から設置ずみを引いたもの。${mw(order.length)}市区町村のうち上位20</span></div>${rankRows(pref,order,shown,c=>100*houseRoom(c)/houseRoom(order[0]),()=>buildings[0][1],c=>power(houseRoom(c)))}`;
  }
  return open;
})();
