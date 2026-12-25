/* 首や腕にも本人の写真を使う。袖や背景が写った場所は顔から求めた肌色で補間する。 */
window.WardrobeSkin = (() => {
  "use strict";
  const names = ["front","right","back","left"];
  const directions = [0,-Math.PI/2,Math.PI,Math.PI/2];
  const parts = {neck:[.095,.195], arm:[.17,.545], hand:[.475,.645], leg:[.47,.985]};
  const cache = new WeakMap();
  const clamp = (x,min,max) => Math.min(max,Math.max(min,x));
  const luma = (r,g,b) => r*.299+g*.587+b*.114;

  function capture(view) {
    const src = view.frame.image;
    const scale = Math.min(1,720/Math.max(src.width,src.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1,Math.round(src.width*scale));
    canvas.height = Math.max(1,Math.round(src.height*scale));
    const paint = canvas.getContext("2d",{willReadFrequently:true});
    paint.drawImage(src,0,0,canvas.width,canvas.height);
    return paint.getImageData(0,0,canvas.width,canvas.height);
  }

  function skinTest(base) {
    const Y = luma(...base), red = (base[0]-Y)/(Y+22), blue = (base[2]-Y)/(Y+22);
    return (r,g,b) => {
      const brightness = luma(r,g,b);
      if (brightness<Y*.53 || brightness>Y*1.48+8) return false;
      const dr=(r-brightness)/(brightness+22)-red, db=(b-brightness)/(brightness+22)-blue;
      return (dr/.115)**2+(db/.115)**2 < 1;
    };
  }
  function sampleMap(view, index, base) {
    const photo = view.skinFrame;
    if (!photo) return null;
    const signature = base.join(",")+"-"+index;
    if (cache.get(view)?.signature===signature) return cache.get(view).result;
    const {width:w, height:h, data} = photo;
    const sx=w/view.frame.w, sy=h/view.frame.h;
    const height=view.face.height*sy, top=view.face.top*sy;
    const isSkin=skinTest(base), lateral=index%2===1, segments={};
    for (const [part,range] of Object.entries(parts)) {
      const sides=part==="neck" ? [0] : lateral ? [index===1 ? -1 : 1] : [-1,1];
      for (const side of sides) {
        const spans=[], maxRadius=({neck:.048,arm:.041,hand:.031,leg:.052})[part]*height;
        let fingertip=0, lastGood=-2, consecutive=0;
        for (let y=Math.ceil(top+height*range[0]);y<=Math.min(h-1,top+height*range[1]);y++) {
          const fraction=(y-top)/height, band=view.band(fraction);
          if (band.width<2) continue;
          const cx=band.cx*sx, radius=band.width*sx*.5;
          let a=cx-radius,b=cx+radius,target=cx;
          if (part==="neck") {
            const neck=view.band(.129).cx*sx;
            a=Math.max(a,neck-maxRadius); b=Math.min(b,neck+maxRadius); target=neck;
          } else if (!lateral) {
            const sign=(index===2 ? -1 : 1)*side;
            const inner=part==="leg" ? .04 : .49;
            a=cx+(sign===1 ? inner : -1)*radius; b=cx+(sign===1 ? 1 : -inner)*radius;
            target=cx+sign*radius*(part==="leg" ? .64 : .83);
          } else if (part==="arm" || part==="hand") {
            // In profile the visible arm is beside the middle of the hip.
            target=cx+(index===1 ? -.05 : .05)*radius;
          }
          let start=-1,best=null;
          const first=clamp(Math.ceil(a),0,w-1), end=clamp(Math.floor(b),0,w-1);
          for (let x=first;x<=end+1;x++) {
            const p=4*(y*w+x);
            const good=x<=end && data[p+3]>200 && isSkin(data[p],data[p+1],data[p+2]);
            if (good && start<0) start=x;
            if (good || start<0) continue;
            const length=x-start, mid=(x+start-1)/2;
            if (length>=Math.max(2,height*.0035) && length<=maxRadius*2.35) {
              const score=length-.66*Math.abs(target-mid);
              if (!best || score>best.score) best={lo:start,hi:x-1,score};
            }
            start=-1;
          }
          if (!best) continue;
          spans[y]=best;
          if (part==="hand" && fraction>=.535) {
            consecutive=y===lastGood+1 ? consecutive+1 : 1;
            lastGood=y;
            if (consecutive>=3) fingertip=fraction;
          }
        }
        segments[part+side]={spans,fingertip};
      }
    }
    function project(part,side,relative,yWorld) {
      const map=segments[part+(part==="neck" ? 0 : side)];
      if (!map) return null;
      let fraction=1-yWorld;
      if (part==="hand" && map.fingertip) fraction=map.fingertip-(yWorld-.379);
      let y=clamp(Math.round(top+height*fraction),0,h-1);
      if (!map.spans[y]) y+=map.spans[y+1] ? 1 : -1;
      const span=map.spans[y];
      if (!span) return null;
      const x=Math.round((span.hi+span.lo)/2 + Math.sin(relative)*.43*(span.hi-span.lo));
      const p=4*(y*w+x);
      return isSkin(data[p],data[p+1],data[p+2]) ? [data[p],data[p+1],data[p+2]] : null;
    }
    project.widthAt=(part,side,f)=>{
      const segment=segments[part+side];if(!segment)return null;
      if(f<0){if(!segment.fingertip)return null;f+=segment.fingertip;}
      const span=segment.spans[Math.round(top+height*f)];
      return span?(span.hi-span.lo+1)/height:null;
    };
    cache.set(view,{signature,result:project});
    return project;
  }
  function measurements(views,base) {
    const maps=names.map((name,i)=>views[name]?sampleMap(views[name],i,base):null);
    function size(part,lateral,reference,fractions) {
      const values=[];
      for(let index=lateral?1:0;index<4;index+=2){
        const map=maps[index];
        if(!map)continue;
        const sides=part==="neck"?[0]:lateral?[index===1?-1:1]:[-1,1];
        for(const s of sides)for(const f of fractions) {
          const width=map.widthAt(part,s,f);
          if(width && width>reference*.52 && width<reference*1.65)values.push(width);
        }
      }
      if(values.length<4)return null;
      values.sort((a,b)=>a-b);
      return clamp(values[Math.floor(values.length*.62)]/reference,.72,1.32);
    }
    const palm=[-.064,-.058,-.052,-.047,-.042,-.037];
    return {handWidth:size("hand",false,.030,palm),handDepth:size("hand",true,.044,palm),
      armDepth:size("arm",true,.056,[.315,.33,.345,.36,.378]),forearmDepth:size("arm",true,.053,[.398,.410,.424,.438]),
      throatWidth:size("neck",false,.064,[.143,.147,.152,.157,.162])};
  }
  function sampler(views,base) {
    const maps=names.map((name,i)=>views[name] ? sampleMap(views[name],i,base) : null);
    return (part,side,theta,y) => {
      let weight=0;
      const color=[0,0,0];
      for (let i=0;i<maps.length;i++) {
        if (!maps[i]) continue;
        const relative=theta-directions[i], facing=Math.cos(relative);
        if (facing<=.04) continue;
        const rgb=maps[i](part,side,relative,y);
        if (!rgb) continue;
        const w=facing*facing;
        weight+=w;
        for (let channel=0;channel<3;channel++) color[channel]+=rgb[channel]*w;
      }
      // Beneath the jaw and near the knuckles, reflected light is warmer than on the face.
      const shade=part==="neck" ? -.055+.015*Math.cos(theta) : part==="hand" ? -.035 : -.018;
      return base.map((value,k)=>{
        const neutral=value*(1+shade)+(part==="hand" && k===0 ? 2 : 0);
        return weight ? Math.round(neutral*.24+(color[k]/weight)*.76) : Math.round(neutral);
      });
    };
  }
  return {capture,sampler,skinTest,measurements};
})();
