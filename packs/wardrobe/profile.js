/* 身体写真は端末内で縮小し、背景と連続した輪郭を除いて各方向の断面と頭部の色を読み取る。 */
window.WardrobeProfile = (() => {
  "use strict";
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  const median = a => a.length ? a.sort((x, y) => x - y)[Math.floor(a.length / 2)] : 0;
  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("写真を読み込めませんでした。"));
      img.src = url;
    });
  }
  async function pixels(url) {
    const image = await loadImage(url), scale = Math.min(1, 320 / Math.max(image.width, image.height));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(image.width * scale));
    c.height = Math.max(1, Math.round(image.height * scale));
    const ctx = c.getContext("2d", {willReadFrequently:true});
    ctx.drawImage(image, 0, 0, c.width, c.height);
    const {data} = ctx.getImageData(0, 0, c.width, c.height);
    const sample = (x, y) => {
      const i = 4 * (clamp(Math.round(y), 0, c.height-1) * c.width + clamp(Math.round(x), 0, c.width-1));
      return [data[i], data[i+1], data[i+2], data[i+3]];
    };
    return {w:c.width, h:c.height, data, sample, image};
  }
  function silhouette(frame) {
    const {w, h, data, sample} = frame;
    if (w < 18 || h < 40) return null;
    const mask = new Uint8Array(w*h), queue = new Int32Array(w*h);
    const border = (y, side) => {
      const colors = [[],[],[]];
      for (const dy of [-5,0,5]) for (const frac of [.005,.024,.046]) {
        const value = sample(w * (side ? 1-frac : frac), y+dy);
        for (let k=0;k<3;k++) colors[k].push(value[k]);
      }
      return colors.map(median);
    };
    for (let y=0;y<h;y++) {
      const left = border(y,0), right = border(y,1);
      for (let x=1;x<w-1;x++) {
        const i=y*w+x, p=i*4, t=x/(w-1);
        let error=0;
        for(let k=0;k<3;k++) error += (data[p+k] - (left[k]*(1-t)+right[k]*t))**2;
        if (data[p+3]>135 && error>32**2*3) mask[i]=1;
      }
    }
    // Only consider connected foregrounds that cross the centre of the picture.
    let candidate = null, best = 0;
    for (let p=0;p<mask.length;p++) {
      if (mask[p]!==1) continue;
      let read=0, end=1, low=h, high=0, central=0;
      queue[0]=p; mask[p]=2;
      while (read<end) {
        const i=queue[read++], x=i%w, y=Math.floor(i/w);
        low=Math.min(low,y); high=Math.max(high,y);
        if (x>w*.27 && x<w*.73) central++;
        for (const j of [i-1, i+1, i-w, i+w]) if (mask[j]===1) {mask[j]=2; queue[end++]=j;}
      }
      const score = central * (high-low) / h;
      if (high-low < h*.43 || end < w*h*.014 || score <= best) continue;
      candidate = queue.slice(0,end); best=score;
    }
    if (!candidate) return null;
    const rows = Array.from({length:h}, () => ({left:w, right:-1, count:0}));
    mask.fill(0);
    for (const i of candidate) {
      mask[i]=1;
      const x=i%w, r=rows[Math.floor(i/w)]; r.left=Math.min(r.left,x); r.right=Math.max(r.right,x); r.count++;
    }
    const valid = rows.map((r,y) => r.count>=Math.max(2,w*.014)?y:-1).filter(y=>y>=0);
    if (valid.length<30) return null;
    const top=valid[0], height=valid.at(-1)-top;
    function band(fraction) {
      const y=Math.round(top+height*fraction), neighbours=rows.slice(Math.max(top,y-2),y+3).filter(r=>r.count>1);
      if (!neighbours.length) return {cx:w*.5, width:0, y};
      const l=median(neighbours.map(r=>r.left)), r=median(neighbours.map(row=>row.right));
      return {cx:(l+r)/2, width:r-l+1, y};
    }
    function trunk(fraction) {
      const at=band(fraction), center=Math.round(at.cx),spans=[];
      for(let yy=Math.max(top,at.y-2);yy<=Math.min(top+height,at.y+2);yy++) {
        const r=rows[yy],offset=yy*w;
        if(!mask[offset+center]) continue;
        let lo=center,hi=center;
        while(lo>r.left&&mask[offset+lo-1])lo--;
        while(hi<r.right&&mask[offset+hi+1])hi++;
        const width=hi-lo+1,whole=r.right-r.left+1;
        if(width<whole*.36)continue;
        let leftN=0,rightN=0,leftX=0,rightX=0;
        for(let xx=r.left;xx<lo;xx++)if(mask[offset+xx]){leftN++;leftX+=xx;}
        for(let xx=hi+1;xx<=r.right;xx++)if(mask[offset+xx]){rightN++;rightX+=xx;}
        const both=Math.min(leftN,rightN)>=2;
        const armX=both?(rightX/rightN-leftX/leftN)/(2*height):0;
        spans.push({width:width/height,arms:(r.count-width)/height,armX,separate:width<whole*.92});
      }
      const separated=spans.filter(s=>s.separate),use=separated.length>=2?separated:spans;
      return {width:use.length?median(use.map(s=>s.width)):at.width/height,arms:use.length?median(use.map(s=>s.arms)):0,armX:use.length?median(use.map(s=>s.armX)):0,separate:separated.length>=2};
    }
    const head=band(.062), shoulders=band(.22), hips=band(.47);
    if (head.width/height < .027 || head.width/height > .228 || shoulders.width/height > .62 ||
        shoulders.width/height < .09 || hips.width/height > .66 || height < shoulders.width*1.75) return null;
    const face = {cx:head.cx, top, height};
    return {frame, band, face, trunk};
  }
  // The low-resolution body mask has only a few dozen rows from crown to chin.
  // Trace the portrait crop itself so a one-pixel step in that mask cannot shift
  // the entire cheek, lips and jaw sideways as the head turns.
  function portraitOutline(view,data,w,h,left,top,width,height) {
    const rows=[];
    for(let y=0;y<h;y++) {
      const srcY=top+(y+.5)*height/h, f=(srcY-top)/view.face.height;
      const guide=view.band(f), margin=Math.max(2.8,guide.width*.08);
      const xInCrop=x=>(x-left)*w/width;
      const a=clamp(Math.floor(xInCrop(guide.cx-guide.width/2-margin)),0,w-1);
      const b=clamp(Math.ceil(xInCrop(guide.cx+guide.width/2+margin)),0,w-1);
      const bgLeft=view.frame.sample(1,srcY),bgRight=view.frame.sample(view.frame.w-2,srcY);
      let start=-1,end=-1;
      for(let x=a;x<=b;x++) {
        const p=(y*w+x)*4,t=(left+(x+.5)*width/w)/view.frame.w;
        let difference=0;
        for(let k=0;k<3;k++) difference+=(data[p+k]-bgLeft[k]-(bgRight[k]-bgLeft[k])*t)**2;
        if(data[p+3]<=128 || difference<29**2*3)continue;
        if(start<0)start=x;
        end=x;
      }
      if(end-start<2 || (end-start)*width/w<guide.width*.48) {
        rows.push([guide.cx-guide.width/2,guide.cx+guide.width/2]);
      } else {
        rows.push([left+start*width/w,left+(end+1)*width/w]);
      }
    }
    const filtered=rows.map((r,y)=>r.map((x,k)=>
      (2*x+rows[Math.max(0,y-1)][k]+rows[Math.min(h-1,y+1)][k])*.25));
    return fraction=>{
      const y=clamp(fraction*view.face.height*h/height-.5,0,h-1),i=Math.floor(y),t=y-i;
      const cur=filtered[i],next=filtered[Math.min(i+1,h-1)];
      const l=cur[0]+(next[0]-cur[0])*t,r=cur[1]+(next[1]-cur[1])*t;
      return {cx:(l+r)/2,width:r-l};
    };
  }
  async function bodyPhoto(url) {
    const frame=await pixels(url), view=silhouette(frame);
    if (!view) return null;
    // Preserve the original detail in the small face area while segmenting a much
    // smaller full-body frame. The original full-resolution image can then be released.
    const {height,top,cx}=view.face;
    const radius=Math.max(height*.097,Math.min(height*.14,.59*Math.max(...[.045,.075,.11].map(f=>view.band(f).width))));
    const left=Math.max(0,cx-radius), right=Math.min(frame.w,cx+radius);
    const src=frame.image, sx=src.width/frame.w,sy=src.height/frame.h;
    const w=right-left,h=Math.min(frame.h-top,height*.185), density=Math.min(4,sx,sy);
    const crop=document.createElement("canvas");
    crop.width=Math.max(1,Math.round(w*density));crop.height=Math.max(1,Math.round(h*density));
    const paint=crop.getContext("2d",{willReadFrequently:true});
    paint.drawImage(src,left*sx,top*sy,w*sx,h*sy,0,0,crop.width,crop.height);
    const {data}=paint.getImageData(0,0,crop.width,crop.height);
    view.headBand=portraitOutline(view,data,crop.width,crop.height,left,top,w,h);
    view.headSample=(x,y)=>{
      const xx=clamp((x-left)*crop.width/w-.5,0,crop.width-1), yy=clamp((y-top)*crop.height/h-.5,0,crop.height-1);
      const ix=Math.floor(xx),iy=Math.floor(yy),u=xx-ix,v=yy-iy;
      const a=4*(iy*crop.width+ix),b=4*(iy*crop.width+Math.min(ix+1,crop.width-1));
      const rowOffset=iy+1<crop.height ? 4*crop.width : 0;
      return [0,1,2,3].map(k=>{
        const upper=data[a+k]+(data[b+k]-data[a+k])*u;
        const lower=data[a+rowOffset+k]+(data[b+rowOffset+k]-data[a+rowOffset+k])*u;
        return upper+(lower-upper)*v;
      });
    };
    view.skinFrame=window.WardrobeSkin?.capture(view);
    delete frame.image;
    return view;
  }

  const viewNames=["front","right","back","left"], photoAngles=[0,-Math.PI/2,Math.PI,Math.PI/2];
  const headCache=new WeakMap();
  function photoHead(views,skinColor) {
    const available=viewNames.map(k=>views[k] || null), anchor=available.find(Boolean);
    if(!anchor)return null;
    const cached=headCache.get(anchor);
    if(cached && available.every((v,i)=>v===cached.inputs[i])) return cached.result;
    // The hair at the back of a head can reach the shoulders. Locate a visible
    // jaw using the anterior edge in profile and exposed cheeks in a front view.
    const matches=window.WardrobeSkin?.skinTest(skinColor);
    function cheekSpan(v,f) {
      if(!matches)return null;
      const band=v.headBand(f),n=47,center=band.cx,width=band.width;
      const y=v.face.top+f*v.face.height;
      let best=null,l=-1,last=-1;
      for(let i=0;i<=n+2;i++) {
        const x=center+width*(i/n-.5);
        if(i<=n&&matches(...v.headSample(x,y))) {if(l<0)l=i;last=i;}
        if(l<0||i-last<3)continue;
        const span=last-l+1,offset=Math.abs((l+last)/2-n/2);
        const score=span-offset*.8;
        if(!best||score>best.score)best={score,width:span*width/n,offset:offset/n};
        l=-1;
      }
      return best?.offset<.25?best.width/v.face.height:null;
    }
    function jawLength(v,index) {
      if(!v||index===2)return null;
      const lateral=index%2===1,sign=index===3?-1:1;
      if(lateral) {
        const lead=f=>{const r=v.headBand(f);return (sign*r.cx+r.width/2)/v.face.height;};
        let strongest=.008,best=null;
        for(let f=.105;f<=.153;f+=.001) {
          const before=(lead(f-.007)+lead(f-.004))*.5,after=(lead(f+.004)+lead(f+.007))*.5;
          if(before-after>strongest){strongest=before-after;best=f;}
        }
        if(best)return best;
      } else {
        const cheeks=[.065,.073,.081,.089,.095].map(f=>cheekSpan(v,f)).filter(n=>n>.027);
        if(cheeks.length>=3){
          const peak=median(cheeks);
          for(let f=.112;f<=.147;f+=.002){
            const widths=[0,.003,.006].map(d=>cheekSpan(v,f+d));
            if(widths.every(n=>n!==null&&n<peak*.69))return f+.003;
          }
        }
      }
      const peak=Math.max(...[.045,.055,.065,.075,.085].map(f=>v.headBand(f).width));
      for(let f=.111;f<=.142;f+=.002) {
        if([0,.003,.006].every(d=>v.headBand(f+d).width<peak*(lateral ? .62 : .58)))return f+.004;
      }
      return null;
    }
    const lengths=available.map(jawLength),sides=[lengths[1],lengths[3]].filter(Boolean);
    const sideLength=sides.length?sides.reduce((a,b)=>a+b)/sides.length:null;
    // A profile shows the chin itself. From the front only the narrowing jaw is visible,
    // which reads short and would drag the eyes and mouth down the face.
    const length=clamp(sideLength||lengths[0]||.133,.108,.153);
    const sourceLength=lengths.map((n,i)=>n&&(i||!sideLength)?clamp(n,length*.96,length*1.04):length);
    const sourceFraction=(index,f)=>f*sourceLength[index]/length;
    // In profile, a nasal contour expands the leading edge of an entire row.
    // Keep that extra depth local to the bridge and tip, rather than swelling the
    // whole ellipse. Use the same displacement to find the corresponding skin pixel.
    const reliefRows=96, relief=new Float32Array(reliefRows);
    const sideContours=[1,3].filter(k=>available[k]).map(k=>{
      const v=available[k], sign=k===1?1:-1;
      return relative=>{
        const r=v.headBand(sourceFraction(k,relative*length));
        return (r.cx*sign+r.width*.5)/v.face.height;
      };
    });
    for(let i=0;i<reliefRows;i++){
      const relative=i/(reliefRows-1);
      if(relative<.49||relative>.86)continue;
      const values=sideContours.map(edge=>{
        const bridge=(edge(.49)+edge(.51)+edge(.53))/3;
        const philtrum=(edge(.775)+edge(.797)+edge(.817))/3;
        const base=bridge+(philtrum-bridge)*clamp((relative-.51)/.287,0,1);
        return clamp(edge(relative)-base,0,.020);
      });
      if(values.length)relief[i]=values.reduce((a,b)=>a+b)/values.length;
    }
    function depthOffset(relative,cos){
      if(!sideContours.length)return .010*Math.exp(-((relative-.66)**2)/.007)*Math.max(0,cos)**38;
      const pos=clamp(relative,0,1)*(reliefRows-1),i=Math.floor(pos);
      const amount=relief[i]+(relief[Math.min(i+1,reliefRows-1)]-relief[i])*(pos-i);
      return amount*(Math.max(0,cos)**42-(1+cos)*.5);
    }
    // The line from forehead to chin as the profiles show it, in front of the head's axis.
    function leading(relative){
      const values=[1,3].filter(k=>available[k]).map(k=>{
        const v=available[k],sign=k===1?1:-1,axis=v.headBand(sourceFraction(k,.062)).cx;
        return [-.007,0,.007].reduce((sum,d)=>{
          const r=v.headBand(sourceFraction(k,length*clamp(relative+d,0,.965)));
          return sum+(sign*(r.cx-axis)+r.width*.5)/v.face.height/3;
        },0);
      });
      return values.length?values.reduce((a,b)=>a+b)/values.length:null;
    }
    function scan(f,indices,axis,neutral) {
      const values=[];
      for(const i of indices) {
        const view=available[i];if(!view)continue;
        const row=view.headBand(sourceFraction(i,f)), baseline=view.headBand(sourceFraction(i,.062));
        const radius=row.width/(2*view.face.height);
        if(radius<=0 || radius>(axis==="x" ? .098 : .116))continue;
        const center=(row.cx-baseline.cx)/view.face.height*(i===2||i===3?-1:1);
        values.push({radius,center});
      }
      if(!values.length)return [neutral,0];
      const preferred=values[0], second=values[1];
      // Hair can cover the chin in a rear/side photo. Ignore widening near the neck.
      const radius=second ? .74*preferred.radius+.26*clamp(second.radius,preferred.radius*.76,preferred.radius*1.22) : preferred.radius;
      const center=second ? (preferred.center+second.center)*.5 : preferred.center;
      return [clamp(radius,neutral*.57,neutral*1.55),clamp(center,-.016,.016)];
    }
    const ref=[1,.98,.94,.86,.82,.82,.82,.84,.89,.97,1.04];
    function section(rel,neutralX,neutralZ) {
      const f=length*rel, mid=clamp(Math.round(rel*10),0,10), maxWidth=.063*ref[mid];
      const [rx,cx]=scan(f,[0,2],"x",neutralX), [rz,cz]=scan(f,[1,3],"z",neutralZ);
      return [Math.min(rx,maxWidth*1.14),Math.min(rz,.093),cx,cz];
    }
    // Beside the cheeks a row of the photograph also holds the hair behind them. Bring the
    // front of the head in to the width of the skin, leaving the hair at its own width.
    const cheekRows=32, cheekLine=available[0]?cheekWidths(available[0]):null;
    function cheekWidths(front){
      const rows=Array.from({length:cheekRows+1},(_,i)=>sourceFraction(0,length*i/cheekRows));
      const bandWidth=rows.map(f=>front.headBand(f).width/front.face.height), from=Math.round(cheekRows*.62);
      const spans=rows.map((f,i)=>i<from?null:cheekSpan(front,f)), around=(list,i,r)=>list.slice(Math.max(0,i-r),i+r+1).filter(Boolean);
      const seen=around(spans,from+1,2);
      if(seen.length<2)return null;
      // Eyes and brows interrupt the skin, so the rows above keep the width of the cheekbone.
      const widths=spans.map((_,i)=>i<=from+1?median(seen):median(around(spans,i,2).length?around(spans,i,2):seen));
      for(let i=from+2;i<=cheekRows;i++)widths[i]=Math.min(widths[i],widths[i-1]);
      const mean=(list,i)=>{const near=around(list,i,3);return near.reduce((x,y)=>x+y)/near.length;};
      return widths.map((_,i)=>{
        const ratio=clamp(mean(widths,i)/mean(bandWidth,i),.58,1),t=clamp((i/cheekRows-.40)/.22,0,1);
        return 1-(1-ratio)*t*t*(3-2*t);
      });
    }
    function lateral(relative,theta){
      if(!cheekLine)return 1;
      const pos=clamp(relative,0,1)*cheekRows,i=Math.floor(pos),next=Math.min(i+1,cheekRows);
      const inner=cheekLine[i]+(cheekLine[next]-cheekLine[i])*(pos-i),turn=Math.acos(Math.cos(theta));
      const t=clamp((turn-1.68)/.42,0,1),u=t*t*(3-2*t);
      // Behind the ears the hair keeps the full outline seen from the front.
      const full=1+(Math.min(1/Math.max(.1,Math.sin(turn)),1.14)-1)*clamp((1-inner)*3.5,0,1);
      return inner+(full-inner)*u;
    }
    // One colour atlas for the whole head, so turning never overlays two faces.
    // The front photograph covers the face, the profiles and the back photograph the rest.
    const w=512,h=168,texture=new Uint8ClampedArray(w*h*3);
    const priority=[(Math.cos(.436)/Math.cos(1.134))**12,1,1,1];
    const directions=Array.from({length:w},(_,i)=>photoAngles.map((a,k)=>{
      const theta=i*Math.PI*2/w-a,cos=Math.cos(theta);
      return {x:Math.sin(theta)*.486,weight:priority[k]*Math.max(0,cos)**12};
    }));
    const crown=anchor.headBand(.029);
    const strands=[-.2,-.1,0,.1,.2].flatMap(x=>[.029,.038].map(f=>anchor.headSample(crown.cx+x*crown.width,anchor.face.top+f*anchor.face.height)));
    const luma=c=>c[0]*.3+c[1]*.59+c[2]*.11;
    const hairColor=strands.sort((a,b)=>luma(a)-luma(b))[2].slice(0,3);   // between the highlights
    // The rim of the crown is mixed with the backdrop: take its hair from just inside.
    const inside=f=>f+.013*Math.max(0,1-f/.032)**2;
    const bands=Array.from({length:h},(_,j)=>available.map((v,i)=>v?.headBand(sourceFraction(i,inside(length*j/(h-1))))));
    function sample(k,i,j){
      const v=available[k],theta=i*Math.PI*2/w,row=bands[j][k],relative=j/(h-1);
      const x=clamp(directions[i][k].x*(k%2?1:lateral(relative,theta)),-.486,.486);
      const shift=k%2?depthOffset(relative,Math.cos(theta))*v.face.height*(k===1?1:-1):0;
      return v.headSample(row.cx+x*row.width+shift,v.face.top+sourceFraction(k,inside(length*relative))*v.face.height);
    }
    // Join the front photograph to each profile along the path where the two agree best.
    // A fixed angle would show a lock of hair or the edge of an eye twice.
    function seam(k){
      if(!available[0]||!available[k])return null;
      const sign=k===1?-1:1,first=Math.round(w*36/360),count=Math.round(w*40/360);
      const total=[],from=[];
      for(let j=0;j<h;j++){
        const relative=j/(h-1);total[j]=new Float32Array(count);from[j]=new Int8Array(count);
        for(let n=0;n<count;n++){
          const degrees=(first+n)*360/w,i=(sign*(first+n)+w)%w,a=sample(0,i,j),b=sample(k,i,j);
          let cost=Math.min(150,Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]))+Math.abs(degrees-48)*1.2;
          if(relative>.36&&relative<.64&&degrees<46)cost+=200;   // the profile repeats the eye here
          let best=0;
          if(j){
            best=Infinity;
            for(let d=-2;d<=2;d++){
              const c=total[j-1][n+d];
              if(c!==undefined&&c+Math.abs(d)*4<best){best=c+Math.abs(d)*4;from[j][n]=d;}
            }
          }
          total[j][n]=cost+best;
        }
      }
      const path=new Float32Array(h);
      let n=total[h-1].indexOf(Math.min(...total[h-1]));
      for(let j=h-1;j>=0;j--){path[j]=first+n;n+=from[j][n];}
      return path;
    }
    const seams=[null,seam(1),null,seam(3)], feather=w*6/360;
    for(let j=0;j<h;j++){
      for(let i=0;i<w;i++){
        const dirs=directions[i], color=[0,0,0];let total=0;
        const away=i>w/2?w-i:i, join=seams[i>w/2?1:3];
        const face=join?clamp((join[j]+feather-away)/(2*feather),0,1):null;
        for(let k=0;k<4;k++){
          const cover=face===null?1:k===0?face*face*(3-2*face):1-face*face*(3-2*face);
          const weight=face!==null&&k===0?cover:dirs[k].weight*cover;
          if(!available[k] || weight<.000001)continue;
          const c=sample(k,i,j);
          if(c[3]<100)continue;
          total+=weight;
          for(let t=0;t<3;t++)color[t]+=c[t]*weight;
        }
        // Directions nobody photographed fade into plain hair or skin, not a hard edge.
        const relative=j/(h-1),behind=clamp((away*360/w-84)/14,0,1),above=clamp((.50-relative)/.12,0,1);
        const hair=Math.max(behind,above),idx=3*(j*w+i),plain=face===null?.012:total?0:1;
        for(let t=0;t<3;t++)texture[idx+t]=(color[t]+(skinColor[t]+(hairColor[t]-skinColor[t])*hair)*plain)/(total+plain);
      }
    }
    // Seen from the side, the front photograph is stretched thin over the nose and lips.
    // A second atlas per profile carries that photograph all the way to the facial outline.
    function profileLayer(k){
      if(!available[0]||!available[k])return texture;
      const layer=texture.slice(),join=seams[k],sign=k===1?-1:1;
      const view=available[k],apart=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
      for(let j=0;j<h;j++){
        const y=view.face.top+sourceFraction(k,length*j/(h-1))*view.face.height;
        const backdrop=view.frame.sample(k===1?view.frame.w-2:1,y);
        let strand=null,solid=0;
        for(let n=Math.floor(join[j]+feather);n>=0;n--){
          const i=(sign*n+w)%w;let c=sample(k,i,j);
          if(c[3]<100)continue;
          // Loose hair lets the backdrop through at the outline: carry the last full strand.
          const contrast=apart(c,backdrop);
          if(j<h*.45&&strand&&contrast<solid*.80&&luma(strand)<95&&!matches?.(...c))c=strand;
          else {strand=c;solid=Math.max(solid,contrast);}
          for(let t=0;t<3;t++)layer[3*(j*w+i)+t]=c[t];
          // The far side of the nose and brow shows a little before the full profile.
          if(n<w*25/360)for(let t=0;t<3;t++)layer[3*(j*w+(w-i)%w)+t]=c[t];
        }
      }
      return layer;
    }
    const layers=[texture,profileLayer(1),texture,profileLayer(3)];
    const result={length,section,depthOffset,leading,lateral,w,h,layers};headCache.set(anchor,{inputs:available,result});return result;
  }
  function bodySections(views) {
    const fronts=[views.front,views.back].filter(Boolean), sides=[views.right,views.left].filter(Boolean);
    const samples=(view,fractions)=>fractions.map(f=>view.trunk(f));
    function across(values,fallback) {
      const finite=values.filter(Number.isFinite).sort((a,b)=>a-b);
      if(!finite.length)return fallback;
      const mid=Math.floor(finite.length/2);
      return finite.length%2?finite[mid]:(finite[mid-1]+finite[mid])/2;
    }
    const ratio=(v,reference,lo=.72,hi=1.48)=>clamp(v/reference,lo,hi);
    function outside(view,fs) {return across(fs.map(f=>view.band(f).width/view.face.height),0);}
    const shoulder=across(fronts.map(v=>outside(v,[.207,.215,.223])),.264);
    function torsoWidth(fs,isolatedReference,wholeReference) {
      const widths=fronts.map(v=>{
        const target=samples(v,fs),separate=target.filter(r=>r.separate);
        if(separate.length>=2)return median(separate.map(r=>r.width));
        // If the upper arms touch the ribcage, subtract their measured cross-sections
        // from the shared front outline. Air between the arms and waist is excluded.
        const arms=samples(v,[.31,.322,.335,.35,.36,.373,.386]).filter(r=>r.separate&&r.arms>.038&&r.arms<.157);
        const whole=outside(v,fs);
        if(arms.length>=2) {
          const armWidth=median(arms.map(r=>r.arms));
          return clamp(whole-armWidth,whole*.55,whole*.89);
        }
        return whole*isolatedReference/wholeReference;
      });
      return ratio(across(widths,isolatedReference),isolatedReference);
    }
    function sagittal(fractions,reference) {
      return ratio(across(sides.map(v=>outside(v,fractions)),reference),reference);
    }
    let chest=torsoWidth([.26,.273,.286,.299,.312],.202,.286);
    let waist=torsoWidth([.36,.373,.387,.4],.168,.238);
    let hips=torsoWidth([.485,.5,.515,.53],.208,.245);
    let shoulderDepth=sagittal([.21,.218,.225],.115),depth=sagittal([.27,.278,.286,.294],.141);
    let waistDepth=sagittal([.364,.378,.392,.405],.129),hipDepth=sagittal([.47,.485,.50,.515],.145);
    // The missing plane is weakly regularized from the visible one when a
    // single view is supplied. Directly observed dimensions retain their weight.
    if(!fronts.length){chest=1+.24*(depth-1);waist=1+.30*(waistDepth-1);hips=1+.23*(hipDepth-1);}
    if(!sides.length){shoulderDepth=1+.22*(shoulder/.264-1);depth=1+.28*(chest-1);waistDepth=1+.32*(waist-1);hipDepth=1+.28*(hips-1);}
    function neck(plane,fs,neutral) {
      const widths=plane.map(v=>outside(v,fs)).filter(w=>w>neutral*.58&&w<neutral*1.44);
      // A non-tapering band can be hanging hair or a raised garment collar.
      return ratio(across(widths,neutral),neutral,.73,1.25);
    }
    let neckWidth=neck(fronts,[.143,.151,.158],.066),neckDepth=neck(sides,[.148,.155,.161],.069);
    if(!fronts.length)neckWidth=1+.34*(neckDepth-1);
    if(!sides.length)neckDepth=1+.37*(neckWidth-1);
    // Measure how much the anterior outline projects from the chest-to-waist line.
    // This captures the shape visible under a fitted garment independently of its width.
    const contours=[];
    for(const [key,v] of [["right",views.right],["left",views.left]]) {
      if(!v)continue;
      const sign=key==="right"?1:-1;
      const lead=f=>{const r=v.band(f);return (sign*r.cx+r.width/2)/v.face.height;};
      const upper=lead(.217),lower=lead(.38);
      let peak=0,fraction=.275;
      for(let f=.239;f<=.325;f+=.004) {
        const residual=lead(f)-(upper+(lower-upper)*(f-.217)/.163);
        if(residual>peak){peak=residual;fraction=f;}
      }
      contours.push([peak,1-fraction]);
    }
    function limbs(fs,which,neutral) {
      const values=fronts.flatMap(v=>samples(v,fs)).filter(r=>r.separate&&r.armX>.07);
      return ratio(across(values.map(r=>r[which]),neutral),neutral,.74,1.29);
    }
    const upperArmWidth=limbs([.307,.319,.33,.341,.35],"arms",.098);
    const forearmWidth=limbs([.4,.412,.425,.438,.447],"arms",.086);
    const wristWidth=limbs([.475,.485,.497,.505],"arms",.053);
    const armSpread={bicep:limbs([.31,.325,.34],"armX",.134),elbow:limbs([.368,.38,.394],"armX",.147),
      wrist:limbs([.486,.504,.52],"armX",.159),palm:limbs([.525,.54,.555,.565],"armX",.161)};
    const shoulderHeights=fronts.map(v=>{
      const full=outside(v,[.209,.216,.223]);
      for(let f=.16;f<.23;f+=.002)if(v.band(f).width/v.face.height>=full*.81)return 1-f;
      return .809;
    });
    const shoulderY=clamp(across(shoulderHeights,.809),.787,.827);
    return {upperArmWidth,forearmWidth,wristWidth,armSpread,shoulderY,shoulders:ratio(shoulder,.264),chest,waist,hips,shoulderDepth,depth,waistDepth,hipDepth,
      neckWidth,neckDepth,
      frontContour:clamp(across(contours.map(c=>c[0]),.010)-.010,0,.033),
      chestY:clamp(across(contours.map(c=>c[1]),.725),.675,.76)};
  }
  function body(views) {
    const skin=[];
    for (const [key,view] of Object.entries(views)) {
      if(!view||key==="back")continue;
      const points=key==="front"?[-.20,-.12,.12,.20]:key==="right"?[.16,.24,.31]:[-.16,-.24,-.31];
      for(const f of [.073,.082,.09,.097]){
        const band=view.headBand(f),y=view.face.top+f*view.face.height;
        for(const u of points){
          const c=view.headSample(band.cx+u*band.width,y);
          if(c[3]>128)skin.push(c);
          if(c[3]>128&&key==="front")skin.push(c);
        }
      }
    }
    const skinColor=skin.length?[0,1,2].map(k=>Math.round(median(skin.map(c=>c[k])))):[202,166,137];
    return {...bodySections(views),...window.WardrobeSkin?.measurements(views,skinColor),skinColor,views,head:photoHead(views,skinColor),
      skinAt:window.WardrobeSkin?.sampler(views,skinColor)};
  }

  function fabric(url, item, reliefURL) {
    return WardrobeMaterials.prepare(url,item,reliefURL);
  }
  return {bodyPhoto,body,fabric};
})();
