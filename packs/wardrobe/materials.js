/* 商品写真から切り出した身頃・袖・脚の色柄に、四方向の着用写真から得た無彩色の
 * 陰影を重ねる。UV は一周が横幅、部位の付け根から裾へ向かう長さが高さ。 */
window.WardrobeMaterials = (() => {
  "use strict";
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const median = a => a.sort((x,y) => x-y)[a.length >> 1] || 0;
  const smooth = t => {t=clamp(t,0,1); return t*t*(3-2*t);};
  const reliefCache = new Map();
  const neutral = [143,140,130];
  const rgbOf = hex => /^#[0-9a-f]{6}$/i.test(hex || "") ? [1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)) : neutral;
  async function readImage(url, maxSize = 680) {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, maxSize/Math.max(image.naturalWidth,image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1,Math.round(image.naturalWidth*scale));
    canvas.height = Math.max(1,Math.round(image.naturalHeight*scale));
    const context = canvas.getContext("2d", {willReadFrequently:true});
    context.drawImage(image,0,0,canvas.width,canvas.height);
    return context.getImageData(0,0,canvas.width,canvas.height);
  }
  function relief(url) {
    if (!url) return Promise.resolve(null);
    if (!reliefCache.has(url)) {
      const pending = readImage(url,2400).then(image => image.height%8 || image.width<64 ? null : image).catch(() => {
        reliefCache.delete(url); return null;
      });
      reliefCache.set(url,pending);
    }
    return reliefCache.get(url);
  }

  function garment(photo, item) {
    const {width:w,height:h,data}=photo;
    if (Math.min(w,h)<16) return null;
    const n=w*h, mask=new Uint8Array(n), queue=new Int32Array(n), edges=new Uint8Array(6*h);
    // The background can be graded across a studio shot. Sample both edges for every
    // scan line, then flood only pixels connected to the frame (white logos survive).
    const edge=(y,right,channel)=>{
      const samples=[];
      for(const dy of [-3,0,3]) for(const x of [0,.013,.027]){
        const p=4*(clamp(y+dy,0,h-1)*w+Math.round((right ? 1-x : x)*(w-1)));
        if(data[p+3]>64)samples.push(data[p+channel]);
      }
      return median(samples);
    };
    for(let y=0;y<h;y++){
      const left=[0,1,2].map(k=>edge(y,false,k)), right=[0,1,2].map(k=>edge(y,true,k));
      edges.set(left,y*6);edges.set(right,y*6+3);
      for(let x=0;x<w;x++){
        const i=y*w+x,p=i*4, frac=x/(w-1);
        let d=0;
        for(let k=0;k<3;k++)d+=(data[p+k]-left[k]-(right[k]-left[k])*frac)**2;
        if (data[p+3]>128 && d>16*16*3) mask[i]=1;
      }
    }
    // On a striped or pale garment a band can match the background. Its neighbours
    // above and below still establish that the small gap belongs to the garment.
    const gap = Math.round(h*.033);
    for(let x=0;x<w;x++){
      let last=-gap-1;
      for(let y=0;y<h;y++)if(mask[y*w+x]){
        if(y-last<=gap)for(let k=last+1;k<y;k++)mask[k*w+x]=1;
        last=y;
      }
    }
    let end=0;
    const outside=i=>{if(mask[i]===0){mask[i]=2;queue[end++]=i;}};
    for(let x=0;x<w;x++){outside(x);outside((h-1)*w+x);}
    for(let y=0;y<h;y++){outside(y*w);outside(y*w+w-1);}
    function neighbours(i,visit) {
      if(i%w)visit(i-1);
      if(i%w<w-1)visit(i+1);
      if(i>=w)visit(i-w);
      if(i<n-w)visit(i+w);
    }
    for(let p=0;p<end;p++)neighbours(queue[p],outside);
    // Remove isolated hangers, captions and dust. Keep a second connected shoe/lower leg.
    const labels=new Int32Array(n), sizes=[];
    for(let i=0;i<n;i++){
      if(mask[i]===2 || labels[i])continue;
      const label=sizes.length+1;end=1;queue[0]=i;labels[i]=label;
      const visit=next=>{if(mask[next]!==2 && !labels[next]){labels[next]=label;queue[end++]=next;}};
      for(let p=0;p<end;p++)neighbours(queue[p],visit);
      sizes.push(end);
    }
    const largest=sizes.reduce((v,size)=>Math.max(v,size),0);
    if(largest<n*.022)return null;
    const keep=sizes.map(size=>size>=largest*(item.category==="shoes" ? .13 : .19));
    const rows=Array.from({length:h},()=>({left:w,right:-1}));
    const xcounts=new Uint32Array(w), ycounts=new Uint32Array(h);
    const nearest=new Int32Array(n).fill(-1);
    let count=0;
    for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
      const i=x+y*w;
      if(!keep[labels[i]-1] || data[i*4+3]<128 || !keep[labels[i-1]-1] || !keep[labels[i+w]-1] || !keep[labels[i-w]-1] || !keep[labels[i+1]-1])continue;
      nearest[i]=i;queue[count++]=i;xcounts[x]++;ycounts[y]++;
      rows[y].left=Math.min(rows[y].left,x);rows[y].right=Math.max(rows[y].right,x);
    }
    if(count<n*.025 || count>n*.94)return null;
    function trim(counts,reverse) {
      let sum=0;
      for(let j=0;j<counts.length;j++){
        const i=reverse?counts.length-1-j:j;
        sum+=counts[i]; if(sum>count*.003)return i;
      }
      return 0;
    }
    const l=trim(xcounts,false), r=trim(xcounts,true), top=trim(ycounts,false), bot=trim(ycounts,true);
    const width=r-l, height=bot-top;
    if(width<8 || height<12)return null;
    // If a photo also shows a person, keep the projected area on the selected garment.
    const worn = height/width>2.58 && ["top","outer","dress","shoes"].includes(item.category);
    const lower = worn && item.category==="shoes" ? .89 : worn ? .16 : 0;
    const upper = worn && ["top","outer"].includes(item.category) ? .55 : 1;
    const bounds={l,r,top:top+height*lower,bottom:top+height*upper};
    // Pull any UV that would fall into a gap between sleeves or trouser legs back
    // onto a real fabric pixel. In transparent images the RGB of empty pixels is ignored.
    end=count;
    for(let i=0;i<end;i++){
      const seed=queue[i];
      neighbours(seed,j=>{if(nearest[j]<0){nearest[j]=nearest[seed];queue[end++]=j;}});
    }
    function nearestIndex(x,y) {
      return nearest[clamp(Math.round(y),0,h-1)*w+clamp(Math.round(x),0,w-1)]*4;
    }
    const samples=[[],[],[]];
    for(let y=.23;y<.88;y+=.033)for(let x=.15;x<.86;x+=.037) {
      const i=nearestIndex(l+x*width,bounds.top+y*(bounds.bottom-bounds.top));
      for(let k=0;k<3;k++)samples[k].push(data[i+k]);
    }
    const mean=samples.map(median);
    // A strong colour range often belongs to an actual print. Keep that print
    // when mapping the two sides of a coat that is open on the mannequin.
    const contrast=Math.max(...samples.map(channel=>channel[Math.floor(channel.length*.85)]-channel[Math.floor(channel.length*.15)]));
    // A cast shadow on a pale flat-lay background can be darker than the first
    // segmentation threshold. Remove this fringe while keeping enclosed logos.
    const depth=new Uint8Array(n), marks=new Uint8Array(n);
    for(let i=0;i<n;i++)depth[i]=nearest[i]===i ? 254 : 0;
    for(let i=w+1;i<n-w;i++)depth[i]=Math.min(depth[i],depth[i-1]+1,depth[i-w]+1);
    for(let i=n-w-1;i>=w;i--)depth[i]=Math.min(depth[i],depth[i+1]+1,depth[i+w]+1);
    const pad=Math.max(6,Math.min(w,h)*.052);
    const meanLum=.213*mean[0]+.715*mean[1]+.072*mean[2];
    nearest.fill(-1);end=0;
    for(let y=1;y<h-1;y++){
      const row=rows[y];row.left=w;row.right=-1;
      for(let x=1;x<w-1;x++){
        const i=y*w+x, px=i*4;
        if(!depth[i])continue;
        let bgDiff=0, clothDiff=0;
        for(let k=0;k<3;k++){
          const bg=edges[y*6+k]+(edges[y*6+3+k]-edges[y*6+k])*x/(w-1);
          bgDiff+=(bg-data[px+k])**2;clothDiff+=(bg-mean[k])**2;
        }
        if(depth[i]<pad && clothDiff>60**2*3 && bgDiff<clothDiff*.32 && bgDiff<105**2*3)continue;
        nearest[i]=i;queue[end++]=i;row.left=Math.min(row.left,x);row.right=Math.max(row.right,x);
        const lum=.213*data[px]+.715*data[px+1]+.072*data[px+2];
        const scale=(lum+18)/(meanLum+18);
        const chroma=Math.max(...mean.map((m,k)=>Math.abs(data[px+k]+18-(m+18)*scale)));
        // Chromatic and achromatic embroidery, printing and contrast panels take
        // priority over generic construction in the exact pixels where they occur.
        marks[i]=Math.round(255*Math.max(smooth((chroma-11)/24),smooth((Math.abs(lum-meanLum)-32)/43)));
      }
    }
    if(end<n*.02)return null;
    for(let i=0;i<end;i++){
      const seed=queue[i];
      neighbours(seed,j=>{if(nearest[j]<0){nearest[j]=nearest[seed];queue[end++]=j;}});
    }
    // Detect a row of fastenings on the front panel using small local luminance dips.
    let buttons=0, consecutive=0;
    for(let j=0;j<90;j++){
      const y=bounds.top+(.14+j*.0084)*(bounds.bottom-bounds.top);
      const lumAt=u=>{const p=nearestIndex(l+width*u,y);return .213*data[p]+.715*data[p+1]+.072*data[p+2];};
      const dip=Math.min(lumAt(.49),lumAt(.50),lumAt(.51))<(lumAt(.45)+lumAt(.55))*.5-13;
      if(dip)consecutive++;
      else {if(consecutive>=1 && consecutive<=6)buttons++;consecutive=0;}
    }
    return {w,h,data,bounds,rows,nearest,mean,worn,contrast,marks,buttons};
  }
  function templatePart(part,side) {
    if(part==="sleeve")return side<0 ? 1 : 2;
    if(part==="pelvis" || part==="belt")return 3;
    if(part==="leg")return side<0 ? 4 : 5;
    if(part==="shoe")return side<0 ? 6 : 7;
    return 0;
  }
  function makeMaterial(photo, light, item) {
    const target=rgbOf(item.color), cache=new Map();
    const {category,shape}=item;
    const name=item.name || "";
    const jacket=category==="outer" && shape!=="coat" && /カバーオール|チョア|ワーク|work.?jacket|chore/i.test(name);
    const openCoat=category==="outer" && !jacket && (shape==="coat" || /コート|coat/i.test(name));
    const trousers=category==="bottom" && !["skirt","shorts"].includes(shape) && !/スカート|ショーツ|短パン|skirt|shorts/i.test(name);
    const leather=category==="shoes" && /ローファー|革靴|レザー|loafer|leather/i.test(name);
    const fasteningJacket=category==="outer" && !openCoat && photo?.buttons>=3;
    const construction=jacket || fasteningJacket ? .95 : trousers ? .88 : leather ? .89 : 0;
    const ref=photo?.mean || target;
    function widthAt(t) {
      const b=photo.bounds, y=Math.round(b.top+t*(b.bottom-b.top));
      const row=photo.rows[clamp(y,0,photo.h-1)];
      return row.right>=row.left ? (row.right-row.left)/(b.r-b.l) : 0;
    }
    let sleeveEndFraction=null;
    if(photo && ["outer","top","dress"].includes(category) && shape!=="sleeveless"){
      // The flat lay narrows abruptly just below both cuffs. The normalized
      // y-coordinate doubles as a sleeve-length observation for dress geometry.
      let best=.105;
      const last=category==="dress" || openCoat ? .80 : .94;
      for(let t=.20;t<last;t+=.010){
        const above=median([-.012,-.006,0].map(offset=>widthAt(t+offset)));
        const below=median([.022,.031,.040].map(offset=>widthAt(t+offset)));
        const drop=above-below;
        if(below>.14 && drop>best){best=drop;sleeveEndFraction=t+.012;}
      }
    }
    // Preserve print contrast when a different dye is picked by adjusting colour in
    // proportion to the material's midtone, leaving specular highlights intact.
    const difference=Math.sqrt(ref.reduce((sum,v,k)=>sum+(v-target[k])**2,0)/3);
    const tint=clamp((difference-15)/55,0,.95);
    const dye=target.map((v,k)=>Array.from({length:256},(_,raw)=>{
      const correction=(v-ref[k])*clamp((raw+12)/(ref[k]+12),.18,1.28);
      return clamp(raw+correction*tint,2,250);
    }));
    const mapColor=(index,k)=>dye[k][photo.data[index+k]];
    const nearest=(x,y)=>{
      const ix=clamp(Math.round(x),0,photo.w-1),iy=clamp(Math.round(y),0,photo.h-1);
      return photo.nearest[iy*photo.w+ix]*4;
    };

    function atlas(part,side=0) {
      const label=part+":"+side;
      if(cache.has(label))return cache.get(label);
      const compact=part==="sleeve" || part==="leg" || part==="shoe" || part==="belt";
      const w=compact?256:416, h=part==="belt"?30:part==="shoe"?104:part==="pelvis"?144:268;
      const data=new Uint8ClampedArray(w*h*3);
      const tile=templatePart(part,side),rh=light?light.height/8:0;
      const dirs=Array.from({length:w},(_,i)=>{
        const a=i/w*Math.PI*2, s=Math.sin(a), c=Math.cos(a);
        return {s,c,weight:smooth((c-.05)/.7),u:light?Math.round(i/w*light.width)%light.width:0};
      });
      const bg=photo?.bounds, bw=bg?bg.r-bg.l:0,bh=bg?bg.bottom-bg.top:0;
      const smallGarment=category==="shoes" || category==="accessory";
      const sleeveEnd=sleeveEndFraction ?? (openCoat ? .55 : shape==="short" || category==="dress" ? .45 : .92);
      const sampleHeight=v=>{
        if(part==="belt")return .012+.045*v;
        if(part==="pelvis")return .012+.23*v;
        if(part==="leg")return shape==="shorts" ? .24+.72*v : .145+.835*v;
        if(part==="sleeve")return .09+(sleeveEnd-.09)*v;
        return .018+(category==="dress" ? .941 : .957)*v;
      };
      const isUpper=category==="outer" || category==="top" || category==="dress";
      // The torso width excludes the two loose sleeves of a flat-laid item.
      const torsoWidth=photo && isUpper ? clamp(median([.72,.80,.86,.92,.95].map(widthAt))*.64,.40,.78):1;
      const print=photo ? smooth((photo.contrast-60)/63) : 0;
      for(let j=0;j<h;j++){
        const v=j/(h-1), t=sampleHeight(v), y=bg?bg.top+t*bh:0;
        const sy=clamp(Math.round(y),0,(photo?.h || 1)-1), row=photo?.rows[sy];
        const left=bg && row?.right>row.left ? Math.max(bg.l,row.left):bg?.l || 0;
        const right=bg && row?.right>row.left ? Math.min(bg.r,row.right):bg?.r || 1;
        const mid=(left+right)*.5;
        const span=Math.max(1,right-left);
        let panel=mid, half=span*.475, patch=mid-span*.22, patchHalf=span*.077;
        if(part==="torso" && isUpper){
          half=Math.min(half,bw*torsoWidth*.5);
          if(category==="dress"){
            // The loose arms stop halfway down the outline. The skirt panel
            // continues to widen smoothly past that line, independently of them.
            panel=bg ? (bg.l+bg.r)*.5 : mid;
            half=bw*(.18+.255*v**1.16);
          }
          patch=panel-half*.61;patchHalf=half*.16;
        } else if(part==="sleeve"){
          // Follow the diagonal sleeve from seam to cuff, beyond the side of the body.
          panel=mid+(side||1)*span*(.33+.115*v);
          half=Math.max(2,span*(.065-.032*v));patch=panel;patchHalf=half*.84;
          if(photo?.worn){panel=mid+(side||1)*span*.40;half=span*.07;patch=panel;}
        } else if(part==="leg" || part==="shoe"){
          panel=mid+(side||1)*span*(part==="shoe" ? .205 : .248);
          half=span*(part==="shoe" ? .155 : .226);patch=panel+(side||1)*half*.23;patchHalf=half*.63;
        } else if(part==="skirt" || part==="pelvis" || part==="belt"){
          patch=mid+span*.27;patchHalf=span*.10;
        }
        const refY=light ? Math.min(rh-1,Math.round(v*(rh-1)))+tile*rh:0;
        for(let i=0;i<w;i++){
          const {s,c,weight,u}=dirs[i];
          let structure=0,wrinkle=0,weave=0;
          if(light){
            const at=4*(refY*light.width+u);
            wrinkle=(light.data[at]-128)/222;
            structure=(light.data[at+1]-128)/173;
            weave=(light.data[at+2]-128)/350;
          }
          // Use explicit structural detail only for the matching photographed cut. For
          // a different shirt the actual shirt supplies its collar, print and buttons.
          // A similar cut benefits from the measured folds at the side and rear.
          // If its photograph differs, its own placket, print and pockets take
          // precedence on the front. Matching visible construction shares the same fit.
          let axial=0, outer=0,mark=0,front=weight;
          if(photo){
            axial=nearest(panel+s*half,y);
            // The unphotographed reverse gets continuous fabric from a plain side
            // panel. Do not wrap a front closure, pocket or logo onto the back.
            outer=nearest(patch+patchHalf*(s*.68+c*.32),y);
            if(openCoat && part==="torso"){
              // An open coat exposes the side panels at the centre opening. A
              // flat-lay belt, buckle and closed placket cannot cross this gap.
              const sign=s>=0 ? 1:-1;
              axial=nearest(mid+sign*half*(.37+.54*Math.abs(s)),y);
              const plainX=bg.l+bw*(.26+.12*s);
              outer=nearest(plainX,bg.top+bh*(.63+.295*v));
              front*=Math.max(.12+.71*print,smooth((v-.72)/.24));
            } else if(openCoat && part==="sleeve"){
              // Leave belt hardware on the body. Use the outer sleeve fabric on
              // the arm, reserving the last few rows of the true cuff for its trim.
              const cuff=smooth((v-.84)/.13);
              const sleeveY=bg.top+bh*(.17+v*(sleeveEnd*.48));
              const line=photo.rows[clamp(Math.round(sleeveY),0,photo.h-1)];
              const sx=(line.left+line.right)*.5+(line.right-line.left)*((side||1)*.375+s*.019);
              outer=nearest(sx,sleeveY);
              front*=.1+.78*cuff;
            }
          }
          if(photo){
            mark=photo.marks[axial>>2]/255;
            const pattern=Math.max(mark,print*.84);
            front*=1-construction*.88*(1-pattern);
          }
          const reliefMix=construction*(1-weight*Math.max(mark,print));
          const plainShade=wrinkle*(smallGarment ? .72 : .84)+weave*(photo ? .18 : .43);
          let logLight=plainShade+(structure-plainShade)*reliefMix;
          if(part==="accessory")logLight*=.37;
          if(part==="skirt" || category==="dress")logLight*=.64;
          const shade=Math.exp(clamp(logLight,-.78,.47));
          const dst=(j*w+i)*3;
          for(let k=0;k<3;k++){
            let color=target[k];
            if(photo){
              const outside=mapColor(outer,k), main=front ? mapColor(axial,k) : outside;
              color=outside+(main-outside)*front;
              if(openCoat && part==="sleeve"){
                const midtone=dye[k][Math.round(ref[k])];
                color=midtone+(color-midtone)*(.31+.64*print);
              }
              // The matched drape already contains local luminance and construction.
              // Keep microstructure from the swatch without printing shadows twice.
              const printed=Math.max(mark*weight,print*.84);
              color+=(target[k]-color)*construction*.76*(1-printed);
            }
            data[dst+k]=clamp(color*shade,2,253);
          }
        }
      }
      const value={w,h,data};cache.set(label,value);return value;
    }
    return {atlas,hasPhoto:Boolean(photo),frontDetails:Boolean(photo) || construction>.76,mean:target,sleeveEndFraction};
  }
  async function prepare(url, item={}, reliefURL="/pack-doc/wardrobe/assets/drape-relief.webp") {
    const [photo, light]=await Promise.all([
      url ? readImage(url).then(frame=>garment(frame,item)).catch(()=>null) : null,
      relief(reliefURL)
    ]);
    return makeMaterial(photo,light,item);
  }
  return {prepare};
})();
