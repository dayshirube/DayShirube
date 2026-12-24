"use strict";
// The Sankey diagram shared by "エネルギーの流れ" (energy.js) and "国を比べる" (lands.js).
// A flow is {links: [[from, to], …], v: [amount, …]} in PJ, both in the same order.
const sankey=(()=>{
  // Column, name, colour, what to know about it.
  const nodes={
    inland:[0,"国内","#2e7d6b","国内で得たエネルギー。原子力は燃料のウランを輸入していますが、統計の決まりで国内に数えます。"],
    import:[0,"輸入","#5f7f95","輸入から、輸出した分と在庫に回した分を引いた量です。石油製品にして輸出した分も引いています。"],
    nuclear:[1,"原子力","#9276ce","すべて発電に使います。量は水力と同じように、同じ電気を火力でつくる場合の燃料に換算したものです。"],
    hydro:[1,"水力","#378cdc","揚水を除く水力発電。量は、同じ電気を火力でつくる場合の燃料に換算したものです。"],
    renew:[1,"再エネ","#93bfa0","太陽光・太陽熱・風力・地熱・バイオマスの合計（水力を除く）。発電の分は火力でつくる場合の燃料に換算した量なので、太陽光・風力・地熱のロスは計算上のものです。"],
    solar:[1,"太陽光","#e9af26","屋根の上から大規模な発電所まで。量は、同じ電気を火力でつくる場合の燃料に換算したものなので、行き先の「ロス」は計算上のものです。"],
    sunheat:[1,"太陽熱","#f08a4b","屋根の太陽熱温水器などで、お湯をつくる分です。発電はしません。1990年代は太陽光発電よりずっと多く使われていました。"],
    wind:[1,"風力","#28b9bc","陸上と洋上の風力発電。量は、同じ電気を火力でつくる場合の燃料に換算したものなので、行き先の「ロス」は計算上のものです。"],
    geo:[1,"地熱","#c2504f","地熱発電と、統計に載るわずかな自然の熱。量は、同じ電気を火力でつくる場合の燃料に換算したものなので、行き先の「ロス」は計算上のものです。"],
    bio:[1,"バイオマス","#3a9b68","木材や製紙工場の黒液、バイオ燃料など。燃やして使うので、発電のほか工場の蒸気にもなり、輸入もあります。"],
    waste:[1,"廃棄物・排熱","#a78738","ごみの熱や、工場で回収した熱と圧力など。統計では「未活用エネルギー」と呼びます。"],
    coal:[1,"石炭","#6f6862","発電のほか、鉄をつくるコークスの原料になります。"],
    gas:[1,"天然ガス","#d96d43","発電用と、都市ガスの原料が中心です。ほとんどをLNG（液化天然ガス）で輸入しています。"],
    oil:[1,"石油","#ac4654","原油と石油製品の合計。大半は精製して、燃料や化学製品の原料になります。"],
    plant:[2,"発電所","#4b5fc0","電力会社などの発電所のほか、工場の自家発電や屋根の太陽光も入ります。"],
    boiler:[2,"ボイラー","#c56fa0","工場などで、燃料を燃やして蒸気をつくる設備です。"],
    power:[3,"電気","#4b5fc0","どの使い道でも使われます。運輸ではまだわずかです。"],
    heat:[3,"蒸気","#c56fa0","ほとんどが工場で、加熱や乾燥に使われます。"],
    fcoal:[3,"石炭・コークス","#6f6862","製鉄とセメントづくりが主な使い道です。製鉄所で出るガスも含みます。"],
    fgas:[3,"ガス","#d96d43","都市ガスなど。LPガス（プロパン）は石油製品に入ります。"],
    foil:[3,"石油製品","#ac4654","ガソリン・軽油・灯油・LPガス・ナフサなど。"],
    lost:[4,"発電などのロス","#929ca3","電気や蒸気に変えるときに逃げる熱。原子力・水力・再エネの分は、燃料に換算したために出る計算上のロスです。"],
    making:[4,"精製・送電など","#b3bbc0","製油所や発電所が自分で使う分、送電で失われる分、在庫の増減、統計の誤差の合計です。"],
    home:[4,"家庭","#4e8fc7","家の電気・ガス・灯油。自家用車の燃料は運輸に入ります。"],
    office:[4,"お店・オフィス","#4e8fc7","店・事務所・病院・学校など。統計では「業務他」と呼びます。"],
    factory:[4,"工場など","#4e8fc7","製造業と、農林水産業・鉱業・建設業。原料として使う分は分けています。"],
    material:[4,"製品の原料","#4e8fc7","燃やさずに、プラスチックなどの原料や道路のアスファルトになる分です。"],
    move:[4,"運輸","#4e8fc7","乗用車・トラック・鉄道・国内の船と飛行機。外国へ行く船と飛行機は入りません。"],
    export:[4,"輸出など","#7d9aa8","輸出が輸入を上回った分です。"]
  };
  const brief={bio:"バイオ",waste:"廃棄物",fcoal:"石炭",foil:"石油製品",heat:"蒸気",geo:"地熱",lost:"ロス",making:"精製など",office:"お店",factory:"工場",material:"原料"};   // for narrow screens
  const names=Object.keys(nodes), order=Object.fromEntries(names.map((n,i)=>[n,i]));
  const parts=["solar","sunheat","wind","geo","bio"];   // what "renew" is made of; the newest year may come without this split

  const through=(f,n)=>{let into=0,out=0;f.links.forEach(([a,b],i)=>{if(b===n)into+=f.v[i];if(a===n)out+=f.v[i];});return Math.max(into,out);};
  const gross=f=>f.links.reduce((s,[a],i)=>s+(nodes[a][0]===0?f.v[i]:0),0);
  const total=f=>gross(f)-through(f,"export");   // what the country itself uses
  const floor=whole=>Math.min(.5,whole/200);   // smaller amounts are left out, unless the whole is tiny itself
  const share=(n,whole)=>{const p=100*n/whole;return (p>=10?Math.round(p):p<.05?(n?"<0.1":0):p.toFixed(1))+"%";};
  const color=(a,b)=>b==="lost"||b==="making"?nodes[b][2]:nodes[a][0]===0?nodes[b][2]:nodes[a][2];

  // Follow a node's energy upstream and downstream, splitting by the mix at every step.
  function trace(f,...picked) {
    const v=f.v, links=v.map(()=>0), sides=[["up",1,0],["down",0,1]];
    for(const [way,here,there] of sides) {
      const weight=Object.fromEntries(picked.map(n=>[n,through(f,n)])), list=[...names].sort((a,b)=>(nodes[a][0]-nodes[b][0])*(way==="up"?-1:1));
      for(const n of list) {
        if(!weight[n]) continue;
        const sum=through(f,n);
        f.links.forEach((l,i)=>{if(l[here]===n&&sum){const part=v[i]*weight[n]/sum;links[i]+=part;weight[l[there]]=(weight[l[there]]||0)+part;}});
      }
    }
    return links;
  }

  function layout(f,wide,high,small,most) {
    const v=f.v, gap=small?13:15, left=small?0:78, right=small?0:142, bar=small?8:12;
    const xs=(small?[0,.2,.43,.61,1]:[0,.18,.44,.6,1]).map(p=>left+p*(wide-left-right-bar));
    const cols=[[],[],[],[],[]], slot=(col,id,rank,size)=>{const s={id,rank,size,col,in:0,out:0};cols[col].push(s);return s;};
    const place={};
    for(const n of names) {const size=through(f,n);if(size>=.05) place[n]=slot(nodes[n][0],n,order[n],size);}
    // A link that skips columns gets an invisible slot in each, so that it does not run over other nodes.
    const paths=[];
    f.links.forEach(([a,b],i)=>{
      if(v[i]<.05) return;
      const stops=[place[a]];
      for(let c=nodes[a][0]+1;c<nodes[b][0];c++) {
        const rank=b==="export"?99+order[a]/100:b==="power"?(c===1?order.coal:order.boiler)-.5:b==="lost"?order.power-3+order[a]/100:b==="making"&&c===3?order.power-2+order[a]/100:c===2?order.boiler+1+order[a]/30+order[b]/3000:order.heat+.5+order[a]/100;
        stops.push(slot(c,"",rank,v[i]));
      }
      stops.push(place[b]);
      paths.push({i,a,b,stops});
    });
    const scale=(high-gap*9)/most;
    for(const col of cols) {
      col.sort((a,b)=>a.rank-b.rank);
      const sum=col.reduce((s,n)=>s+n.size*scale,0), real=col.filter(n=>n.id).length, thin=col.length-real, gaps=real-(col.at(-1)?.id?1:0), space=Math.min(small?34:44,(high-sum-thin*3)/Math.max(1,gaps));
      let y=Math.max(0,(high-sum-thin*3-space*gaps)/2);
      for(const n of col) {n.x=xs[n.col];n.y=y;n.h=n.size*scale;y+=n.h+(n.id?space:3);}
    }
    // Order the ends at each node by where the other end lies.
    const mid=n=>n.y+n.h/2;
    for(const p of paths) p.ends=p.stops.map(()=>[0,0]);
    for(const n of Object.values(place)) {
      const out=paths.filter(p=>p.stops[0]===n).sort((a,b)=>mid(a.stops[1])-mid(b.stops[1])), into=paths.filter(p=>p.stops.at(-1)===n).sort((a,b)=>mid(a.stops.at(-2))-mid(b.stops.at(-2)));
      let y=n.y;
      for(const p of out) {p.start=y+v[p.i]*scale/2;y+=v[p.i]*scale;}
      y=n.y;
      for(const p of into) {p.end=y+v[p.i]*scale/2;y+=v[p.i]*scale;}
    }
    for(const p of paths) {
      p.width=v[p.i]*scale;
      let x=p.stops[0].x+bar, y=p.start;
      p.turns=[];
      p.stops.slice(1).forEach((n,k,rest)=>{
        const last=k===rest.length-1, ny=last?p.end:mid(n), half=(x+n.x)/2;
        p.turns.push([x,y,half,n.x,ny]);
        x=n.x+bar;y=ny;
      });
    }
    return {cols,paths,bar};
  }
  // A thick stroke folds over itself on short steep curves, so narrow screens get a filled band instead.
  function band(p,width,filled) {
    const at=n=>n.toFixed(1), edge=shift=>p.turns.map(([x,y,half,nx,ny],k)=>`${k?"L":"M"}${at(x)} ${at(y+shift)}C${at(half)} ${at(y+shift)} ${at(half)} ${at(ny+shift)} ${at(nx)} ${at(ny+shift)}`).join("");
    if(!filled) return edge(0);
    const back=[...p.turns].reverse().map(([x,y,half,nx,ny])=>`L${at(nx)} ${at(ny+width/2)}C${at(half)} ${at(ny+width/2)} ${at(half)} ${at(y+width/2)} ${at(x)} ${at(y+width/2)}`).join("");
    return edge(-width/2)+back+"Z";
  }
  // options: picked nodes, or the part of every link to show in full colour (lit), most (the amount that fills the height), text (label of an amount), tip (its full wording), names to use instead, high.
  function draw(svg,f,{picked=[],most,text,tip,titles={},high,lit:given}) {
    const wide=Math.max(300,svg.clientWidth||900), small=wide<640, v=f.v, name=n=>titles[n]||nodes[n][1];
    high=high||(small?690:620);
    const {cols,paths,bar}=layout(f,wide,high,small,most), lit=given||(picked.length?trace(f,...picked):null), least=given?.5:floor(picked.reduce((s,n)=>s+through(f,n),0));
    svg.setAttribute("viewBox",`0 -8 ${wide} ${high+16}`);
    svg.style.height=high+16+"px";
    const line=(p,width,opacity)=>`<path d="${band(p,Math.max(.6,width),small)}" ${small?`fill="${color(p.a,p.b)}" stroke="none"`:`fill="none" stroke="${color(p.a,p.b)}" stroke-width="${Math.max(.6,width).toFixed(1)}"`} opacity="${opacity}"><title>${esc(`${name(p.a)} → ${name(p.b)} ${tip(v[p.i])}`)}</title></path>`;
    const ribbons=paths.map(p=>line(p,p.width,lit?.1:.4)).join("")+(lit?paths.filter(p=>lit[p.i]>=least).map(p=>line(p,p.width*Math.min(1,lit[p.i]/v[p.i]),.68)).join(""):"");
    const touched=new Set(picked);
    if(lit) f.links.forEach(([a,b],i)=>{if(lit[i]>=least){touched.add(a);touched.add(b);}});
    const marks=cols.flatMap((col,c)=>{
      const real=col.filter(n=>n.id), step=small?14:16;
      let last=-99;
      const ys=real.map(n=>{last=Math.max(last+step,n.y+n.h/2);return last;});
      let limit=high+4;
      for(let i=ys.length-1;i>=0;i--) {ys[i]=Math.min(ys[i],limit);limit=ys[i]-step;}
      const before=small?c===4:c===0;
      return real.map((n,i)=>`<g data-node="${n.id}" role="button" tabindex="0" aria-pressed="${picked.includes(n.id)}" class="${lit&&!touched.has(n.id)?"dim":""}" aria-label="${esc(name(n.id)+" "+tip(n.size))}"><title>${esc(name(n.id)+" "+tip(n.size))}</title><rect x="${n.x}" y="${n.y}" width="${bar}" height="${Math.max(1.5,n.h)}" rx="2" fill="${nodes[n.id][2]}" stroke="none"/><rect class="hit" x="${before?n.x-84:n.x-4}" y="${ys[i]-step/2}" width="${bar+88}" height="${step}" fill="transparent" stroke="none"/><text x="${before?n.x-6:n.x+bar+6}" y="${ys[i]}" text-anchor="${before?"end":"start"}">${esc(small&&brief[n.id]||name(n.id))}${wide<480&&(c===2||c===3&&n.h<4)?"":` <tspan>${esc(text(n.size,small))}</tspan>`}</text></g>`);
    }).join("");
    const focused=svg.contains(document.activeElement)&&document.activeElement.dataset.node;
    svg.innerHTML=`<g class="ribbons">${ribbons}</g>${marks}`;
    if(focused) svg.querySelector(`g[data-node="${focused}"]`)?.focus({preventScroll:true});
  }
  // What a choice is made of and where it goes: [[title, [[node, amount], …]], …]
  function breakdown(f,picked) {
    const lit=trace(f,...picked), col=nodes[picked[0]][0];
    const at=(c,side)=>{const sums={};f.links.forEach((l,i)=>{if(nodes[l[side]][0]===c) sums[l[side]]=(sums[l[side]]||0)+lit[i];});return Object.entries(sums);};
    const blocks=[];
    if(picked.length>1) blocks.push(["内訳",picked.map(n=>[n,through(f,n)])]);
    if(col===4&&!["lost","export"].includes(picked[0])) blocks.push(["届く形",f.links.flatMap(([a,b],i)=>b===picked[0]?[[a,f.v[i]]]:[])]);
    if(col>=2) blocks.push(["もとをたどると",at(1,1)]);
    if(col>=1) blocks.push(["輸入か国内か",at(0,0)]);
    if(col===0) blocks.push(["中身",at(1,1)]);
    if(col<4) blocks.push(["行き先",at(4,1)]);
    return blocks;
  }
  return {nodes,names,order,parts,through,gross,total,floor,share,trace,draw,breakdown};
})();
