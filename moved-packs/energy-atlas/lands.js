"use strict";
// "国を比べる" on the "エネルギーの流れ" page: the flows of two countries side by side. Data comes from lands.py.
const openLands=(()=>{
  const {nodes,order,floor,share}=sankey;
  const colors=["#d5342b","#2b6f9e"];
  const uses=["home","office","factory","material","move"], fossil=["coal","gas","oil"], green=["hydro","wind","solar","geo","bio"];
  const fuels=["nuclear","hydro","solar","wind","geo","bio","coal","gas","oil"];
  const titles={geo:"地熱・太陽熱",bio:"バイオマス・廃棄物",heat:"蒸気・温水"};
  // Where the UN method differs from the Japanese statistics.
  const notes={
    inland:"国内で得たエネルギー。原子力は燃料のウランを輸入していても、統計の決まりで国内に数えます。",
    import:"輸入から、輸出、外国へ行く船や飛行機の燃料、在庫の増減を引いた量です。",
    nuclear:"原子炉で出た熱の量です。電気になるのは約3分の1で、残りはロスに入ります。",
    hydro:"つくった電気の量です。揚水も一部含みます。",
    solar:"つくった電気の量です。",
    wind:"つくった電気の量です。陸上と洋上の合計です。",
    geo:"地熱と太陽熱の熱の量です。地熱発電は、電気の約10倍の熱を使うとみなします。",
    bio:"木材・バイオ燃料・ごみなど、燃やして使うものの合計です。",
    plant:"電力会社などの発電所と、工場の自家発電、街へ温水や蒸気を送る設備の合計です。",
    heat:"発電所などから送られる蒸気や温水。ドイツや北欧では街の暖房に使います。工場が自分でつくる蒸気は、燃料のまま数えます。",
    fcoal:"製鉄とセメントづくりが主な使い道です。",
    fgas:"都市ガスなど。工場・家庭・ビルに届く分です。",
    lost:"電気や熱に変えるときに逃げる熱です。",
    making:"製油所や発電所が自分で使う分、送電で失われる分、統計の誤差の合計です。",
    office:"店・事務所・病院・学校などと、行き先の分からない分です。",
    factory:"製造業・建設業・農林水産業など。製鉄の高炉で使う石炭も含みます。",
    export:"輸出が輸入を上回った分です。外国へ行く船や飛行機の燃料と、在庫に回した分も入ります。"
  };
  const refs=[["国連のエネルギー収支","https://data.un.org/"],["電気の内訳・Ember（CC BY 4.0）","https://ember-energy.org/data/yearly-electricity-data/"],["人口・世界銀行（CC BY 4.0）","https://data.worldbank.org/indicator/SP.POP.TOTL"]];
  const sets={};
  let index=null, pair=["JPN","DEU"], year="", unit="share", chosen="", timer=null, turn=0;

  const at=(iso,y=year)=>({links:sets[iso].links,v:sets[iso].years[y]});
  const has=(iso,y=year)=>!!sets[iso].years[y];
  const years=()=>Object.keys(sets[pair[0]].years).filter(y=>has(pair[1],y));
  const people=(iso,y=year)=>sets[iso].people[y];
  const sum=(f,list)=>list.reduce((s,n)=>s+sankey.through(f,n),0);
  const supplied=(f,n)=>sankey.through(f,n)-f.links.reduce((s,[a,b],i)=>s+(a===n&&b==="export"?f.v[i]:0),0);
  const name=n=>titles[n]||nodes[n][1];
  const giga=n=>(n<10?n.toFixed(1):mw(Math.round(n)))+" GJ";
  // An amount in the chosen unit, as a number and as text.
  const value=(iso,n,y=year)=>unit==="share"?100*n/sankey.total(at(iso,y)):n/people(iso,y);
  const text=(iso,n)=>unit==="share"?share(n,sankey.total(at(iso))):giga(n/people(iso));
  const own=f=>100*sankey.through(f,"inland")/sankey.total(f);
  const percent=n=>(n<10?n.toFixed(1):mw(Math.round(n)))+"%";

  async function load(iso) {
    sets[iso]??=await DayShirube.call("store.get",{group:"balance",key:"land-"+iso.toLowerCase()});
    if(!sets[iso]) throw Error("missing "+iso);
  }
  async function open() {
    if(index) return;
    const box=$("lands");
    box.innerHTML=`<div class="landPair" id="landWait"><div class="ds-card">${DSUI.loading("area")}</div><div class="ds-card">${DSUI.loading("area")}</div></div>`;
    try {
      const got=await DayShirube.call("store.get",{group:"balance",key:"lands"});
      if(!got) {box.innerHTML=noData("ほかの国のデータがまだありません","エネルギーマップの各国のエネルギーの流れを取り込んで");return;}
      await Promise.all(pair.map(load));
      index=got.lands.map(([iso])=>iso);
      year=years().at(-1);
      build();
    } catch {
      index=null;
      box.innerHTML=DSUI.empty({title:"各国のエネルギーの流れを読み込めませんでした",button:{label:"再試行",icon:"refresh"}});
      box.querySelector("button").onclick=open;
    }
  }
  function build() {
    $("lands").innerHTML=`<div class="ds-bar landBar"><div id="landUnit"></div><button class="ds-btn" id="landAll">全体に戻る</button><div class="landYears"><span id="landYear"></span><button class="ds-btn" id="landBack" aria-label="前の年">◀</button><button class="ds-btn" id="landNext" aria-label="次の年">▶</button><button class="ds-btn" id="landPlay"></button></div></div>
      <div class="note" id="landNote"></div>
      <div class="landPair">${pair.map((_,i)=>`<section class="ds-card land"><div class="landHead"><i style="background:${colors[i]}"></i><div id="landPick${i}"></div></div><div class="ds-kpis" id="landSum${i}"></div><svg id="landFlow${i}" class="flowChart" role="group" aria-label="エネルギーの流れの図"></svg><div class="note" id="landGap${i}"></div></section>`).join("")}</div>
      <div class="landPair landMore"><section class="ds-card" id="landRows"></section>
        <section class="ds-card"><div class="ds-h" id="landTitle"></div><svg id="landPast" class="townPlot" viewBox="0 0 960 200" preserveAspectRatio="none" role="slider" tabindex="0" aria-label="年"></svg><div id="landAxis" class="key" aria-hidden="true"></div><div class="key" id="landKey"></div></section></div>
      <details class="note"><summary>数字の見方</summary>
        <p>どの国も、国連（UNdata）のエネルギー収支を加工し、同じ方法で図にしたものです（暦年。日本は年度）。「日本の移り変わり」の図とは統計と数え方が違うので、同じ年でも割合が変わります。</p>
        <p>いちばん大きな違いは電気の数え方です。こちらは水力・風力・太陽光を、つくった電気の量で数えます。火力の燃料に換算しないので、再エネの供給とロスは小さく出ます。原子力は、出た熱の量（電気の約3倍）で数えます。</p>
        <p>自給率は、国内で得た量を国内への供給で割ったものです。政府が発表する自給率とほぼ同じ数え方です。水力・風力・太陽光の分け方には、Ember の発電量の割合を使っています。</p>
        <p>GJ（ギガジュール）は熱の量の単位で、1GJは約280kWhです。割合の図は国ごとに高さをそろえ、1人あたりの図は2つの国と全部の年で縮尺をそろえています。</p></details>
      <div class="landLinks">${refButtons(refs)}</div>`;
    DSUI.seg($("landUnit"),{value:unit,items:[{value:"share",label:"割合"},{value:"person",label:"1人あたり"}],onChange:v=>{unit=v;draw();}});
    menus();
    $("landBack").onclick=()=>{stop();go(-1);};
    $("landNext").onclick=()=>{stop();go(1);};
    $("landAll").onclick=()=>{chosen="";draw();};
    $("landPlay").onclick=()=>{
      if(timer) {stop();return;}
      if(year===years().at(-1)) year=years()[0];
      timer=setInterval(()=>{if(year===years().at(-1)) stop();else go(1);},500);
      draw();
    };
    const plot=$("landPast"), seek=e=>{const box=plot.getBoundingClientRect(), list=years();stop();year=list[Math.max(0,Math.min(list.length-1,Math.floor(list.length*(e.clientX-box.left)/box.width)))];draw();};
    plot.onpointerdown=e=>{plot.setPointerCapture(e.pointerId);seek(e);};
    plot.onpointermove=e=>{if(e.buttons) seek(e);};
    plot.onkeydown=e=>{const step={ArrowLeft:-1,ArrowRight:1}[e.key];if(step){e.preventDefault();stop();go(step);}};
    pair.forEach((_,i)=>{
      const svg=$("landFlow"+i), pick=e=>{const node=e.target.closest("[data-node]")?.dataset.node||"";chosen=node===chosen?"":node;draw();};
      svg.onclick=pick;
      svg.onkeydown=e=>{if((e.key==="Enter"||e.key===" ")&&e.target.dataset.node){e.preventDefault();pick(e);}};
    });
    $("landRows").onclick=e=>{const node=e.target.closest("[data-node]")?.dataset.node;if(node){chosen=node;draw();}};
    $("lands").querySelector(".landLinks").onclick=e=>{const ref=refs[e.target.dataset.ref];if(ref) openRef(ref[1]);};
    let wide=0;
    new ResizeObserver(()=>{const now=$("landFlow0").clientWidth;if(now&&now!==wide){wide=now;drawFlows();}}).observe($("landFlow0"));
    draw();
  }
  function menus() {
    pair.forEach((iso,i)=>DSUI.pick($("landPick"+i),{label:i?"比べる国":"もとの国",value:iso,items:index.map(value=>({value,name:land(value)})),onChange:v=>change(i,v)}));
  }
  async function change(i,iso) {
    const mine=++turn, before=[...pair];
    stop();
    try {
      await load(iso);
      if(mine!==turn) return;
      if(iso===pair[1-i]) pair[1-i]=pair[i];   // choosing the other country swaps the two
      pair[i]=iso;
      const list=years();
      if(!list.includes(year)) year=list.at(-1);
    } catch {
      if(mine!==turn) return;
      pair=before;
      DSUI.toast(`${land(iso)}のデータを読み込めませんでした`,{kind:"warn"});
    }
    menus();
    draw();
  }
  const stop=()=>{clearInterval(timer);timer=null;if($("landPlay")) $("landPlay").textContent="動かす";};
  function go(step) {
    const list=years();
    year=list[Math.max(0,Math.min(list.length-1,list.indexOf(year)+step))];
    draw();
  }
  function draw() {
    const list=years();
    if(chosen&&!pair.some(iso=>sankey.through(at(iso),chosen))) chosen="";
    $("landYear").textContent=year+"年";
    $("landBack").disabled=year===list[0];
    $("landNext").disabled=year===list.at(-1);
    $("landPlay").textContent=timer?"止める":"動かす";
    $("landAll").hidden=!chosen;
    $("landNote").innerHTML=chosen?`<b>${esc(name(chosen))}</b> ${esc(notes[chosen]||nodes[chosen][3])}`:`${unit==="share"?"数字は、その国への供給を100%とした割合。":"数字は、1人が1年に使う量（GJ＝ギガジュール）。帯の太さも1人あたりです。"}項目を押すと、両方の国で同じ流れをたどれます。`;
    pair.forEach((iso,i)=>{
      const f=at(iso), all=sankey.total(f), out=sum(f,uses), power=f.links.reduce((s,[a,b],k)=>s+(a==="power"&&uses.includes(b)?f.v[k]:0),0), sent=sankey.through(f,"export"), gap=sets[iso].off[year];
      $("landSum"+i).innerHTML=[["1人あたりの供給",giga(all/people(iso))],["自給率",percent(own(f))],["使い道に届いた割合",share(out,all)],["届いた分のうち電気",share(power,out)]].map(([t,v])=>`<div class="ds-kpi"><span>${t}</span><b>${esc(v)}</b></div>`).join("");
      $("landGap"+i).textContent=[sent>all*.1?"輸出する分も描いているため、合計が100%を超えます。":"",gap>=2?`もとの統計の誤差で、入る量と出る量が最大${gap}%ずれています。`:""].join("");
    });
    drawFlows();
    drawRows();
    drawPast();
  }
  function drawFlows() {
    const most=unit==="share"?0:Math.max(...pair.flatMap(iso=>years().map(y=>sankey.gross(at(iso,y))/people(iso,y))));
    pair.forEach((iso,i)=>{
      const f=at(iso);
      sankey.draw($("landFlow"+i),f,{picked:chosen&&sankey.through(f,chosen)?[chosen]:[],most:most?most*people(iso):sankey.gross(f),titles,high:600,
        text:n=>text(iso,n).replace(" GJ",""),tip:n=>`${mw(Math.round(n))} PJ（${share(n,sankey.total(f))}・1人あたり${giga(n/people(iso))}）`});
    });
  }

  // One row holds both countries: [name, amounts, texts, node].
  function rows(title,list) {
    const most=Math.max(...list.flatMap(([,v])=>v))||1;
    return list.length?`<div class="ds-h">${esc(title)}</div>${list.map(([label,v,t,node])=>`<${node?`button data-node="${node}"`:"div"} class="duel"><span>${esc(label)}</span><i>${v.map((n,i)=>`<u style="width:${Math.max(0,100*n/most)}%;background:${colors[i]}"></u>`).join("")}</i><b>${t.map(x=>`<em>${esc(x)}</em>`).join("")}</b></${node?"button":"div"}>`).join("")}`:"";
  }
  function pairs(lists) {   // lists: per country [[node, amount], …]
    const ids=[...new Set(lists.flat().map(([id])=>id))], amount=(i,id)=>lists[i].find(l=>l[0]===id)?.[1]||0;
    return ids.map(id=>[id,pair.map((_,i)=>amount(i,id))]);
  }
  function drawRows() {
    const flows=pair.map(iso=>at(iso)), key=`<div class="key landKey">${pair.map((iso,i)=>`<span><i style="background:${colors[i]}"></i> ${esc(land(iso))}</span>`).join("")}</div>`;
    const block=(title,lists,base)=>{
      const show=(i,n)=>!base?text(pair[i],n):base[i]?share(n,base[i]):"―", size=(i,n)=>base?100*n/(base[i]||1):value(pair[i],n);
      const list=pairs(lists).filter(([,n])=>n.some((x,i)=>x>=floor(base?base[i]:sankey.total(flows[i]))&&size(i,x)>=.05)).map(([id,n])=>[name(id),n.map((x,i)=>size(i,x)),n.map((x,i)=>show(i,x)),id]);
      return rows(title,list.sort((a,b)=>Math.max(...b[1])-Math.max(...a[1])));
    };
    if(!chosen) {
      const rates=(label,list)=>{const v=flows.map(f=>100*list.reduce((s,n)=>s+supplied(f,n),0)/sankey.total(f));return [label,v,v.map(percent)];};
      $("landRows").innerHTML=key+rows("供給の中身",[rates("石炭・ガス・石油",fossil),rates("再エネ・廃棄物",green),rates("原子力",["nuclear"])])
        +block("もとのエネルギー",flows.map(f=>fuels.map(n=>[n,supplied(f,n)])))+block("行き先",flows.map(f=>[...uses,"lost","making"].map(n=>[n,sankey.through(f,n)])));
      return;
    }
    const size=flows.map(f=>sankey.through(f,chosen)), parts=flows.map((f,i)=>size[i]?sankey.breakdown(f,[chosen]):[]);
    const heads=[...new Set(parts.flat().map(([t])=>t))];
    $("landRows").innerHTML=key+rows(unit==="share"?"供給に占める割合":"1人あたりの量",[[name(chosen),size.map((n,i)=>value(pair[i],n)),size.map((n,i)=>text(pair[i],n))]])
      +heads.map(t=>block(t,parts.map(p=>p.find(([x])=>x===t)?.[1]||[]),size)).join("");
  }

  function drawPast() {
    const list=years(), now=list.indexOf(year), wide=960/list.length, x=i=>wide*(i+.5);
    const get=(iso,y)=>chosen?value(iso,sankey.through(at(iso,y),chosen),y):unit==="share"?own(at(iso,y)):sankey.total(at(iso,y))/people(iso,y);
    const show=unit==="share"?percent:giga, lines=pair.map(iso=>list.map(y=>get(iso,y))), top=Math.max(...lines.flat())*1.05||1;
    $("landTitle").innerHTML=`${esc(chosen?name(chosen)+(unit==="share"?"が供給に占める割合":"の1人あたりの量"):unit==="share"?"自給率":"1人あたりの供給")}の移り変わり <span class="note">0〜最大${esc(show(top/1.05))}。グラフを押すと、その年に移ります</span>`;
    $("landPast").innerHTML=`<rect x="${now*wide}" width="${wide}" height="200" fill="var(--accent)" opacity=".2" stroke="none"/><path d="M0 199H960" stroke="var(--line)" stroke-width="1"/>`+lines.map((v,k)=>`<path d="${v.map((n,i)=>(i?"L":"M")+x(i).toFixed(1)+" "+(199-195*n/top).toFixed(1)).join("")}" stroke="${colors[k]}" stroke-width="3" vector-effect="non-scaling-stroke"/>`).join("");
    $("landAxis").innerHTML=list.map((y,i)=>y%5===0?`<span style="left:${100*(i+.5)/list.length}%">${y}</span>`:"").join("");
    for(const [k,v] of Object.entries({"aria-valuemin":list[0],"aria-valuemax":list.at(-1),"aria-valuenow":year,"aria-valuetext":`${year}年 ${pair.map((iso,i)=>land(iso)+" "+show(lines[i][now])).join("、")}`})) $("landPast").setAttribute(k,v);
    $("landKey").innerHTML=pair.map((iso,i)=>`<span><i style="background:${colors[i]}"></i> ${esc(land(iso))} <b>${esc(show(lines[i][0]))} → ${esc(show(lines[i][now]))}</b></span>`).join("");
  }
  open.stop=()=>{if(index) stop();};
  return open;
})();
