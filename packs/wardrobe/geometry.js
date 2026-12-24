/* 写真から求めた体の断面と服の型から立体を組み立てる。単位は身長。 */
window.WardrobeGeometry = (() => {
  "use strict";
  const tau = Math.PI*2, clamp = (v,a,b) => Math.max(a, Math.min(b,v));
  const mix = (a,b,t) => a.map((n,i)=>n+(b[i]-n)*t);
  const darken = (c, f) => c.map(n=>n*f);
  function color(value, fallback) {
    if (!/^#[0-9a-f]{6}$/i.test(value || "")) return fallback;
    return [1,3,5].map(i=>parseInt(value.slice(i,i+2),16));
  }
  function shape(item) {
    if (item.shape) return item.shape;
    const n=item.name || "";
    switch(item.category) {
      case "top": return /タンク|ノースリ|キャミ|tank|sleeveless/i.test(n) ? "sleeveless" : /半袖|Tシャツ|Ｔシャツ|tee|short.sleeve/i.test(n) ? "short" : "long";
      case "outer": return /コート|トレンチ|coat/i.test(n) ? "coat" : "jacket";
      case "bottom": return /スカート|skirt/i.test(n) ? "skirt" : /ショーツ|ショート|短パン|shorts/i.test(n) ? "shorts" : "trousers";
      case "dress": return /ミニ|膝上|mini|short/i.test(n) ? "short" : "long";
      case "accessory": return /帽|ハット|ニットキャップ|キャップ|hat|cap/i.test(n) ? "hat" : /マフラー|ストール|スカーフ|scarf/i.test(n) ? "scarf" : "bag";
      default: return "";
    }
  }
  function geometry(profile, items, textiles) {
    const {shoulders,chest,waist,hips,depth,hipDepth,skinColor}=profile,faces=[];
    const neckWidth=profile.throatWidth ? clamp(profile.neckWidth*.37+profile.throatWidth*.63,.74,1.23) : profile.neckWidth;
    const shoulderShift=clamp(profile.shoulderY-.809,-.016,.016);
    const selected=Object.fromEntries(items.map(i=>[i.category,i]));
    const smooth=t=>{const u=clamp(t,0,1);return u*u*(3-2*u);};
    const bell=(x,center,width)=>Math.exp(-(((x-center)/width)**2));
    const row=(y,wx,wz,x=0,z=0)=>[y,wx,wz,x,z];
    let group=0;
    const specifications=new WeakMap();
    // Interpolate slopes with respect to height. A bent knee, wrist or shoulder needs a
    // smooth profile even where two fitted cross sections are close together.
    function at(rows,y) {
      let i=rows.findIndex(r=>r[0]>=y);
      if(i<0)return rows.at(-1).slice();
      if(i===0)return rows[0].slice();
      const a=rows[i-1],b=rows[i],lo=rows[Math.max(0,i-2)],hi=rows[Math.min(rows.length-1,i+1)];
      const h=b[0]-a[0],t=clamp((y-a[0])/(h||1),0,1),v=[y];
      for(let k=1;k<5;k++) {
        const m0=(b[k]-lo[k])*h/(b[0]-lo[0]||1),m1=(hi[k]-a[k])*h/(hi[0]-a[0]||1);
        v[k]=clamp(a[k]+(b[k]-a[k])*smooth(t)+t*(1-t)*((1-t)*m0-t*m1),Math.min(a[k],b[k]),Math.max(a[k],b[k]));
      }
      return v;
    }
    function materialFor(item,part,side=0) {
      const material=textiles[item?.id];
      return typeof material?.atlas==="function"?material.atlas(part,side):null;
    }
    function vertex(r,a,spec,offset=0) {
      const [y,rx,rz,cx,cz]=r, u=Math.sin(a),v=Math.cos(a);
      let swell=offset;
      if(spec.drape) swell+=spec.drape*Math.min(rx,rz)*(.52*Math.cos(7*a+.8)+.48*Math.sin(11*a+5*y));
      if(spec.fold)swell+=spec.fold(a,y);
      const p=[cx+(rx+swell)*u,y,cz+(rz+swell)*v];
      spec.deform?.(p,a);
      if(spec.head)p.uv=[((a/tau)%1+1)%1,clamp((1-p[1])/spec.head.length,0,1)];
      if(shoulderShift) p[1]+=shoulderShift*bell(y,.799,.044)*clamp(Math.abs(p[0])/.085,0,1);
      if(spec.atlas) {
        const [low,high]=spec.range;
        p.cloth=[((a/tau)%1+1)%1,clamp((high-y)/(high-low||1),0,1)];
        p.material=spec.atlas;
      }
      return p;
    }
    function shell(rows, material, opts={}) {
      const count=opts.sectors||42, rings=[],gid=++group;
      opts.range ||= [rows[0][0],rows.at(-1)[0]];
      specifications.set(rows,opts);
      function add(r) {
        const opening=opts.aperture?.(r[0])||0;
        rings.push(Array.from({length:count},(_,i)=>vertex(r,opts.aperture?opening+(tau-2*opening)*i/(count-1):tau*i/count,opts)));
      }
      for(let j=0;j<rows.length-1;j++) {
        const a=rows[j], b=rows[j+1], steps=Math.max(1,Math.ceil((b[0]-a[0])/(opts.spacing||.014)));
        add(a);for(let k=1;k<steps;k++)add(at(rows,a[0]+(b[0]-a[0])*k/steps));
      }
      add(rows.at(-1));
      if(opts.hem) {
        const bottom=rows[0],first=rings[0];
        const inner=Array.from({length:count},(_,i)=>{
          const op=opts.aperture?.(bottom[0])||0;
          const a=opts.aperture?op+(tau-2*op)*i/(count-1):tau*i/count;
          const p=vertex(bottom,a,opts,-.0026);p[1]+=.0014;return p;
        });
        for(let i=0;i<(opts.aperture?count-1:count);i++) {
          const j=(i+1)%count;
          faces.push({points:[first[i],inner[i],inner[j],first[j]],color:[75,72,65],group:gid,surfaceKind:"trim",atlas:opts.atlas});
        }
      }
      if(opts.lining) {
        // An open jacket exposes the inside of the back panel between the legs.
        // Both cut fronts finish at their own edge; no face spans the opening.
        const liningGroup=++group;
        const inner=rings.map(ring=>ring.map((p,i)=>{
          const opening=opts.aperture?.(p[1])||0;
          const a=opening+(tau-2*opening)*i/(count-1);
          return [p[0]-.0023*Math.sin(a),p[1]+.0008,p[2]-.0023*Math.cos(a)];
        }));
        for(let j=1;j<inner.length;j++){
          for(let i=0;i<count-1;i++)faces.push({points:[inner[j-1][i],inner[j][i],inner[j][i+1],inner[j-1][i+1]],
            color:opts.lining,group:liningGroup,surfaceKind:"fabric"});
          faces.push({points:[rings[j-1][0],rings[j][0],inner[j][0],inner[j-1][0]],
            color:opts.lining,group:liningGroup,surfaceKind:"trim"});
          const edge=count-1;
          faces.push({points:[inner[j-1][edge],inner[j][edge],rings[j][edge],rings[j-1][edge]],
            color:opts.lining,group:liningGroup,surfaceKind:"trim"});
        }
      }
      const tag=opts.skin?"skin":opts.head?"head":opts.kind||"fabric";
      for(let j=1;j<rings.length;j++) for(let i=0;i<(opts.aperture?count-1:count);i++) {
        const next=(i+1)%count,a=rings[j-1][i],b=rings[j-1][next],c=rings[j][next],d=rings[j][i];
        const y=(a[1]+d[1])/2,opening=opts.aperture?.(y)||0;
        const theta=opts.aperture?opening+(tau-2*opening)*(i+.5)/(count-1):(i+.5)*tau/count;
        const abs=Math.abs(Math.atan2(Math.sin(theta),Math.cos(theta)));
        let shade=typeof material==="function"?material(theta,y,abs):material;
        if(opts.skin&&profile.skinAt)shade=profile.skinAt(opts.skin,opts.side||0,theta,y)||shade;
        faces.push({points:[a,b,c,d],color:shade,atlas:opts.atlas,group:gid,surfaceKind:tag});
      }
    }
    function surfacePoint(rows,a,y,offset=0,drape=0) {
      return vertex(at(rows,y),a,specifications.get(rows)||{drape},offset);
    }
    // Tailoring panels use the same shaped surface as the garment underneath.
    // Subtle relief gives the pocket mouth, collar fold and hem a real thickness.
    function patch(rows,corners,ink,offset=.0025,drape=0,options={}) {
      const grid=[],steps=options.steps||6,gid=++group,spec=specifications.get(rows)||{};
      for(let j=0;j<=steps;j++) {
        const t=j/steps,lo=mix(corners[0],corners[3],t),hi=mix(corners[1],corners[2],t);
        grid.push(Array.from({length:steps+1},(_,i)=>{
          const u=i/steps,[a,y]=mix(lo,hi,u),lift=typeof offset==="function"?offset(u,t):offset;
          const p=surfacePoint(rows,a,y,lift,drape);
          if(options.remap && p.cloth)p.cloth=options.remap(p.cloth);
          return p;
        }));
      }
      for(let j=0;j<steps;j++)for(let i=0;i<steps;i++)faces.push({
        points:[grid[j][i],grid[j][i+1],grid[j+1][i+1],grid[j+1][i]],color:ink,
        group:gid,surfaceKind:"trim",atlas:options.textured?spec.atlas:null
      });
    }
    function rect(rows,a,b,low,high,ink,offset,drape,options) {
      patch(rows,[[a,low],[b,low],[b,high],[a,high]],ink,offset,drape,options);
    }
    function buttons(rows,a,ys,radius,base,drape) {
      for(const y of ys) {
        const [x,,z]=surfacePoint(rows,a,y,.0033,drape);
        shell([[y-radius,.0001,.0001,x,z],[y-radius*.65,radius*.82,radius*.29,x,z],
          [y,radius,radius*.38,x,z],[y+radius*.65,radius*.82,radius*.29,x,z],[y+radius,.0001,.0001,x,z]],
          base,{sectors:12,kind:"trim"});
      }
    }
    // Work in projected centimetres across the chest. A fixed angle becomes
    // narrower toward the top as the shoulder cross-section tapers to the neck.
    function vOpening(rows,apex,top,halfWidth) {
      return y=>{
        if(y<=apex)return 0;
        const gap=halfWidth*clamp((y-apex)/(top-apex),0,1);
        return Math.asin(clamp(gap/Math.max(.01,at(rows,y)[1]),0,.96));
      };
    }
    function collar(rows,ink,baseY,offset,drape) {
      const edge=specifications.get(rows)?.aperture || (()=>0);
      for (const side of [-1,1]) {
        let corners=[[edge(baseY-.013)+.025,baseY-.013],[.83,baseY-.040],[1.48,baseY-.012],[edge(baseY+.003)+.09,baseY+.003]];
        if(side===-1)corners=[corners[1],corners[0],corners[3],corners[2]].map(([a,y])=>[-a,y]);
        patch(rows,corners,ink,(u,t)=>offset+.0032*Math.sin(Math.PI*u)*Math.sin(Math.PI*t),drape,{textured:true});
      }
    }
    const widths=[.52,hips,.615,waist,.73,chest,.795,shoulders,.821,shoulders,.85,neckWidth];
    const depths=[.52,hipDepth,.615,profile.waistDepth,profile.chestY,depth,.795,profile.shoulderDepth,.85,profile.neckDepth];
    const rx=y=>interpKey(widths,y),dz=y=>interpKey(depths,y);
    const sideViews=[profile.views.right,profile.views.left];
    const baseDepth=[.46,-.009,.53,-.014,.59,-.001,.64,.006,.69,.008,.75,.001,.79,-.006,.825,-.009,.85,-.006];
    function interpKey(keys,y) {
      if(y<=keys[0])return keys[1];
      for(let i=2;i<keys.length;i+=2)if(y<=keys[i])return keys[i-1]+(keys[i+1]-keys[i-1])*smooth((y-keys[i-2])/(keys[i]-keys[i-2]));
      return keys.at(-1);
    }
    function spine(y) {
      const neutral=interpKey(baseDepth,y), samples=sideViews.map((v,i)=>{
        if(!v)return null;
        const ref=v.band(.062),r=v.band(clamp(1-y,.15,.53));
        if(!r.width)return null;
        return clamp((r.cx-ref.cx)/v.face.height*(i?-1:1),-.03,.027);
      }).filter(v=>v!==null);
      return samples.length?neutral*.35+.65*samples.reduce((a,b)=>a+b)/samples.length:neutral;
    }
    function torso(y,wx,wz,z=0) {
      const shift=.0045*bell(y,.523,.114)-.0028*bell(y,.784,.1);
      return row(y,wx*rx(y),wz*dz(y),shift,z+spine(y));
    }
    function shoulderLine(p,a) {
      const y=p[1],front=Math.max(0,Math.cos(a)),back=Math.max(0,-Math.cos(a));
      p[1]-=.013*front**2*smooth((y-.813)/.033);
      p[1]+=.0035*Math.sin(a)*bell(y,.805,.06);
      p[2]+=.0025*back*bell(y,.77,.043)-.0048*front**9*bell(y,.813,.025);
      p[2]-=.009*back*bell(y,.491,.046);
      const span=Math.abs(Math.sin(a));
      p[2]+=profile.frontContour*bell(y,profile.chestY,.058)*front**2*
        (.10+.35*bell(span,.38,.30)-.075*bell(span,0,.16));
    }
    const skin=skinColor, linen=[209,199,181], stone=[127,124,116];
    const head=profile.head, length=head?.length || .135;
    const neckTop=1-length+.032;
    // A single continuous surface under the opening avoids a second skin layer
    // clipping through the throat or leaving a horizontal edge across the chest.
    const neckRows=[torso(.773,.078,.047,-.004),torso(.799,.071,.044,-.003),
      torso(.817,.055,.038,-.003),torso(.832,.040,.032,-.002),row(.85,.029*neckWidth,.030*profile.neckDepth,0,spine(.85)),
      row((.85+neckTop)/2,.029*neckWidth,.032*profile.neckDepth,0,.003),row(neckTop,.031*neckWidth,.029*profile.neckDepth,0,.001)];
    shell(neckRows,skin,{skin:"neck",spacing:.0038,deform:(p,a)=>{
      const v=Math.cos(a),y=p[1];p[2]+=.0025*Math.max(0,v)**13*bell(y,.864,.014);
      p[1]+=.005*Math.max(0,-v)*smooth((y-.835)/.03);
    }});
    const neutralHead=[row(.865,.009,.015,0,.025),row(.873,.025,.035,0,.017),row(.887,.036,.045,0,.013),
      row(.906,.044,.053,0,.005),row(.925,.046,.057),row(.953,.047,.059,0,-.002),row(.973,.043,.055,0,-.005),
      row(.988,.032,.043,0,-.005),row(.996,.019,.026,0,-.004),row(1,.002,.003,0,-.004)];
    let headRows=neutralHead;
    if(head) {
      headRows=Array.from({length:73},(_,i)=>{
        const rel=1-i/72, y=1-.135*rel;
        const upper=Math.max(1,neutralHead.findIndex(r=>r[0]>=y-1e-7));
        const lo=neutralHead[upper-1],hi=neutralHead[upper],t=clamp((y-lo[0])/(hi[0]-lo[0]),0,1);
        const [,nx,nz,,cz]=mix(lo,hi,t);
        const [rx,rz,x,z]=head.section(rel,nx,nz);
        const jaw=clamp((rel-.91)/.09,0,1),cap=clamp(rel/.045,0,1);
        // The chin keeps the leading edge seen in profile and rounds under only at its
        // base; the nape side closes in towards the neck.
        const line=head.leading(rel),edge=z+rz,outline=line===null?edge:edge+(clamp(line-cz*.13,edge-.02,edge+.02)-edge)*smooth((rel-.18)/.14);
        const front=outline-.026*clamp((rel-.93)/.07,0,1)**3,back=z-rz+rz*.95*jaw;
        return row(1-length*rel,Math.max(.002,rx*(1-.56*clamp((rel-.80)/.20,0,1)**2.8)*cap),
          Math.max(.003,(front-back)*.5*cap),x,(front+back)*.5+cz*.13);
      });
    }
    // The jaw climbs from the chin to below the ear, where the neck comes into view. Behind
    // the ear the hair hangs down again.
    const jawLift=(relative,a)=>{
      const turn=Math.acos(Math.cos(a)),rise=clamp((.93-Math.cos(a))/.86,0,1);
      return .112*length*rise**2*(1-smooth((turn-1.72)/.50))*smooth((relative-.66)/.34);
    };
    shell(headRows,(a,y,abs)=>{
      if(y> .965-.057*(1-Math.cos(abs))/2)return [90,75,65];
      return skin;
    },{head,sectors:head?88:48,spacing:head ? .0023 : .004,deform:(p,a)=>{
      const front=Math.max(0,Math.cos(a)),relative=(1-p[1])/length;
      // The photographed side outline includes the nose. Keep its tip, then
      // recede across the cheeks to avoid adding that projection to the whole face.
      if(head) {p[2]+=head.depthOffset(relative,Math.cos(a));p[0]*=head.lateral(relative,a);p[1]+=jawLift(relative,a);}
      else p[2]+=.014*Math.exp(-((relative-.59)**2)/.006)*front**46+.002*Math.exp(-((relative-.80)**2)/.003)*front**15;
    }});
    // The weight is on the rear leg. The forward foot, free knee and opposing
    // swing of the arms remain distinct at a true ninety-degree camera angle.
    const stride=.061;
    function legCenter(y,side) {
      const trail=side===1, low=1-smooth((y-.015)/.50);
      const ankle=trail ? -stride*.50 : stride*.50;
      const knee=(trail ? .001:.008)*bell(y,.275,.105);
      const pelvisX=.0045*smooth((y-.24)/.26);
      return [side*(.054*hips+low*(trail ? .006:.014)) + pelvisX,
        -.006+ankle*low+knee-.0025*bell(y,.17,.068)+.002*bell(y,.325,.084)];
    }
    function legRow(y,w,d,s,z=0) {
      const [x,base]=legCenter(y,s);
      const upper=smooth((y-.21)/.21);
      return row(y,w*(1+(hips-1)*(.31+.69*upper)),d*(1+(hipDepth-1)*(.37+.63*upper)),x,base+z);
    }
    const spread=profile.armSpread;
    const armPlacement=[.395,spread.palm,.49,spread.wrist,.615,spread.elbow,.68,spread.bicep,.765,1-(1-spread.bicep)*.4,.812,1];
    const armWidth=[.464,profile.wristWidth,.55,profile.forearmWidth,.672,profile.upperArmWidth,.769,profile.upperArmWidth,.817,shoulders];
    const upperDepth=profile.armDepth??profile.upperArmWidth, lowerDepth=profile.forearmDepth??profile.forearmWidth;
    const armThickness=[.464,profile.wristWidth,.55,lowerDepth,.675,upperDepth,.77,upperDepth,.817,1];
    function armCenter(y,side) {
      const x=interpKey([.38,.159,.465,.160,.54,.153,.608,.139,.70,.127,.764,.110,.788,.104,.803,.097,.819,.087],y);
      const elbow=-.031*bell(y,.594,.081);
      const swing=side*(.003+.028*(1-smooth((y-.427)/.37)));
      const forward=.019*(1-smooth((y-.455)/.13));
      const scale=interpKey(armPlacement,y), shoulderZone=smooth((y-.67)/.105);
      let center=x*scale+.088*(shoulders-1)*shoulderZone;
      if(y<.68) {
        const longOuter=selected.outer&&shape(selected.outer)==="coat";
        const loose=longOuter ? .012 : selected.outer ? .003 : 0;
        center=Math.max(center,interpKey([.38,.105,.49,.117,.54,.122,.615,.104,.68,.105],y)*rx(y)+loose);
      }
      return [side*center-.002,elbow+swing+forward+spine(.79)*smooth((y-.63)/.18)];
    }
    function arm(y,s,w,d,z=0) {
      const [x,cz]=armCenter(y,s);return row(y,w*interpKey(armWidth,y),d*interpKey(armThickness,y),x,cz+z);
    }
    // The deltoid falls away from the acromion. Lower the outer half of the arm's
    // top so the shoulder slopes into the arm instead of ending in a round cap.
    function capSlope(p,a,s,drop) {
      p[1]-=drop*Math.max(0,Math.sin(a)*s)**1.5*smooth((p[1]-.745)/.07);
    }
    function hand(s) {
      // The palm faces the thigh. The thenar pad and four phalange chains wrap
      // inwards independently, rather than ending a sleeve in a solid oval.
      const [wristX,wristZ]=armCenter(.467,s), offset=s>0 ? .0015:-.0015;
      const hw=.79*(profile.handWidth??profile.wristWidth)+.21*profile.wristWidth;
      const hd=.83*(profile.handDepth??hw)+.17*hw;
      const length=clamp(.52+.48*Math.sqrt(hw*hd),.84,1.17);
      const palm=(y,r,d,x,z)=>row(.469+(y-.469)*length+offset,r*hw,d*hd,wristX+s*x*hw,wristZ+z*hd);
      const config={skin:"hand",side:s,sectors:24,spacing:.0027};
      shell([palm(.415,.0065,.0175,.001,-.001),palm(.420,.0102,.0215,.002,.000),
        palm(.431,.0127,.0234,.002,.001),palm(.443,.0122,.0237,.001,.0034),
        palm(.454,.0112,.0205,0,.002),palm(.465,.0108,.0174,0,0),palm(.478,.013,.0195,0,-.0005)],
        skin,config);
      const digits=[[.0145,.035,.0048], [.0031,.041,.0050],[-.0073,.038,.0047],[-.0169,.030,.0041]];
      for(let j=0;j<digits.length;j++){
        const [z,len,rad]=digits[j],root=.425-Math.abs(j-1)*.0015,end=root-len;
        // The fingertips flex toward the palm, and progressively toward each
        // other. Their nails lie on the opposite, slightly convex, dorsal face.
        const bend=.0088+j*.0009, spread=(1.5-j)*.0006;
        shell([palm(end,.0015,.0017,-bend-.0008,z+spread),palm(end+.0025,rad*.85,rad*.79,-bend,z+spread),
          palm(end+len*.28,rad*.85,rad*.90,-bend*.57,z+spread*.78),
          palm(end+len*.53,rad*.98,rad*.98,-bend*.21,z+spread*.6),
          palm(end+len*.79,rad,rad,.0015,z+spread*.3),palm(root,rad*.96,rad*1.03,.002,z)],
          skin,{...config,sectors:16});
      }
      // Thumb opposes the fingers; its distal joint is well clear of the index.
      shell([palm(.407,.0012,.0016,-.009,.027),palm(.410,.0044,.0047,-.008,.0285),
        palm(.417,.0055,.0062,-.006,.0296),palm(.426,.0066,.0075,-.003,.0275),
        palm(.438,.0081,.0093,-.001,.022),palm(.447,.0044,.0059,0,.019)],skin,config);
    }
    const top=selected.top,dress=selected.dress,outer=selected.outer,upper=dress||top,cut=upper?shape(upper):"sleeveless";
    const hem=dress?(cut==="short" ? .337:.180):.517;
    function upperSleeveEnd() {
      if(!upper)return null;
      if(!dress)return cut==="sleeveless"?null:cut==="short" ? .697:.461;
      const name=(dress.name||"").normalize("NFKC");
      if(/ノースリ|袖なし|袖無し|キャミ|sleeveless|tank dress/i.test(name))return null;
      if(/(?:七|7)[分部]袖|七分丈袖|3\s*\/\s*4[ -]?sleeve|three[ -]quarter sleeve/i.test(name))return .55;
      if(/(?:五|5)[分部]袖|肘丈|ひじ丈/i.test(name))return .616;
      if(/半袖|ショートスリーブ|short[ -]?sleeve/i.test(name))return .697;
      if(/長袖|ロングスリーブ|long[ -]?sleeve/i.test(name))return .461;
      if(cut==="sleeveless")return null;
      const fraction=textiles[dress.id]?.sleeveEndFraction;
      if(!Number.isFinite(fraction)||fraction<=0||fraction>1)return .697;
      if(fraction<.105)return null;
      // The uppermost part of a flat lay includes the neck. Its sleeves also
      // angle away from the vertical, shortening the projected shoulder-to-cuff span.
      const projected=(fraction-.035)*(.847-hem);
      const end=.815-1.12*projected;
      return end<.50 ? .461 : clamp(end,.461,.768);
    }
    const innerSleeve=upperSleeveEnd();
    const coveredTo=Math.min(innerSleeve??1,outer ? .472:1);
    const armLimit=Math.min(1,coveredTo+.011);
    const legLimit=selected.bottom&&shape(selected.bottom)==="trousers" ? .063:
      selected.bottom&&shape(selected.bottom)==="skirt" ? .307:.348;
    for(const s of [-1,1]) {
      const nakedArm=[arm(.464,s,.0118,.0178),arm(.48,s,.0153,.0203),arm(.511,s,.0174,.022),
        arm(.549,s,.022,.0278),arm(.576,s,.0229,.029),arm(.60,s,.0205,.0255,-.001),
        arm(.615,s,.0197,.0237,-.003),arm(.647,s,.0225,.0277),arm(.687,s,.027,.0314),
        arm(.736,s,.0285,.0335),arm(.766,s,.030,.036),arm(.785,s,.027,.0358),arm(.802,s,.0185,.027),
        arm(.812,s,.010,.016),arm(.818,s,.0018,.003)];
      const visibleArm=nakedArm.filter(r=>r[0]<armLimit);
      if(armLimit<nakedArm.at(-1)[0])visibleArm.push(at(nakedArm,armLimit));
      shell(visibleArm,skin,{skin:"arm",side:s,spacing:.007,deform:(p,a)=>capSlope(p,a,s,.006)});
      hand(s);
      const nakedLeg=[legRow(.018,.02,.028,s,.005),legRow(.05,.017,.020,s),legRow(.087,.0178,.022,s),
        legRow(.122,.021,.029,s,-.003),legRow(.164,.029,.039,s,-.006),legRow(.193,.032,.041,s,-.006),
        legRow(.225,.028,.034,s,-.004),legRow(.252,.0245,.030,s),legRow(.273,.0275,.032,s,.004),
        legRow(.291,.0285,.034,s,.004),legRow(.318,.033,.04,s,.002),legRow(.365,.044,.049,s),
        legRow(.421,.052,.060,s,-.002),legRow(.466,.054,.065,s,-.004),legRow(.502,.049,.059,s,-.004),
        legRow(.524,.037,.042,s)];
      const shod=selected.shoes, booted=/ブーツ|boot/i.test(shod?.name||"");
      const footTop=shod?(booted ? .105 : legLimit<.10 ? .063 : .044):.076;
      if(footTop<legLimit) {
        const bare=[at(nakedLeg,footTop),...nakedLeg.filter(r=>r[0]>footTop&&r[0]<legLimit),at(nakedLeg,legLimit)];
        shell(bare,skin,{skin:"leg",side:s,spacing:.008});
      }
    }
    const itemColor=(item,base)=>color(item?.color,base);
    function cloth(item,base,low,high,part,side=0) {
      const plain=itemColor(item,base),material=textiles[item?.id],atlas=materialFor(item,part,side);
      return (a,y)=>{
        const v=clamp((high-y)/(high-low),0,1);
        if(atlas) {
          const i=3*(Math.min(atlas.h-1,Math.floor(atlas.h*v))*atlas.w+Math.floor(((a/tau%1+1)%1)*atlas.w));
          return [atlas.data[i],atlas.data[i+1],atlas.data[i+2]];
        }
        const sample=typeof material==="function"?material(a,v):null;
        return sample?mix(plain,sample.slice(0,3),.68):plain;
      };
    }
    const bottoms=selected.bottom, bottomCut=bottoms ? shape(bottoms) : "shorts";
    const short=bottomCut==="shorts",skirt=bottomCut==="skirt";
    const bottomColor=itemColor(bottoms,stone);
    if(skirt) {
      const rows=[torso(.245,.150,.102),torso(.324,.144,.098),torso(.412,.132,.091),torso(.475,.116,.085),
        torso(.512,.105,.077),torso(.530,.099,.072),torso(.579,.084,.062)];
      shell(rows,cloth(bottoms,stone,.245,.579,"skirt"),{atlas:materialFor(bottoms,"skirt"),spacing:.008,hem:true,
        fold:(a,y)=>.0053*(1-smooth((y-.28)/.26))*(Math.cos(9*a+1.1*y)+.44*Math.sin(5*a-2.7*y)),
        deform:(p,a)=>{const t=1-smooth((p[1]-.25)/.20);p[1]+=.0045*t*Math.cos(5*a-.7);p[2]+=.01*t*Math.cos(a-.4);}});
    } else if(bottoms || !dress) {
      const wide=/ワイド|タック|wide|pleat/i.test(bottoms?.name||""),hem=short ? .322:.034;
      const rise=[torso(.450,.107,.066),torso(.471,.108,.069,-.003),torso(.491,.107,.075,-.005),
        torso(.514,.102,.077,-.005),torso(.535,.097,.072,-.002),torso(.561,.090,.066),torso(.581,.086,.063)];
      const seat=(p,a)=>{
        const back=Math.max(0,-Math.cos(a)),y=p[1];
        p[2]+=-.0063*(1-back**55)*back*bell(y,.512,.036)+.0027*back**45*bell(y,.515,.052);
      };
      // Above the crotch each leg opens out into its half of the hips. The leg cloth
      // reaches under the top's hem, so no panel edge crosses the front.
      const intoHips=(p,a,s)=>{
        const t=smooth((p[1]-.446)/.052);
        if(!t)return;
        const [y,w,d,cx,cz]=at(rise,p[1]),u=(Math.sin(a)*s+1)/2,front=Math.cos(a)<0 ? -1:1;
        const hip=[cx+w*u*s,y,cz+d*Math.sqrt(1-u*u)*front];
        seat(hip,Math.atan2(u*s,Math.sqrt(1-u*u)*front));
        p[0]+=t*(hip[0]-p[0]);p[2]+=t*(hip[2]-p[2]);
      };
      for(const s of [-1,1]) {
        const w=wide ? .004:.000, leg=(y,x,z,off=0)=>legRow(y,x,z,s,off);
        const all=[leg(.034,.032+w,.041,.008),leg(.040,.033+w,.043,.008),leg(.046,.034+w,.044,.006),leg(.055,.033+w,.043,.004),
          leg(.068,.0345+w,.042,.003),leg(.081,.033+w,.039),leg(.115,.032+w,.039),leg(.177,.035+w,.043,-.004),
          leg(.217,.034+w,.043,-.004),leg(.248,.033+w,.039,-.001),leg(.27,.034+w,.04,.003),
          leg(.287,.035+w,.041,.005),leg(.322,.039+w,.047,.003),leg(.363,.045+w,.055),
          leg(.409,.052+w,.062),leg(.450,.057,.066,-.001),leg(.524,.057,.066,-.003)];
        const rows=all.filter(r=>r[0]>=hem),hue=cloth(bottoms,stone,hem,.51,"leg",s);
        const knee=.259+(s>0 ? .004:-.006);
        const crease=(a,y)=>{
          const forward=Math.cos(a),lateral=Math.sin(a)*s;
          const breakY=.061+.010*forward+.006*lateral, kink=knee+.014*lateral;
          const hemBreak=.0028*bell(y,breakY,.011)-.0017*bell(y,breakY+.013,.009);
          const kneeFold=(.0022*bell(y,kink,.012)-.0014*bell(y,kink+.013,.008))*(.55-.4*forward);
          const pleat=(wide ? .0035:.0017)*Math.cos(5*a-.35+s*.14)*bell(y,.37,.15);
          return hemBreak+kneeFold+pleat+.0014*Math.cos(3*a+s+.5*Math.sin(y*20));
        };
        shell(rows,(a,y,abs)=>{const c=hue(a,y);return Math.abs(abs-Math.PI/2)<.055||y<hem+.003?darken(c,.89):c;},
          {atlas:materialFor(bottoms,"leg",s),side:s,spacing:.006,hem:true,fold:crease,deform:(p,a)=>{
            p[1]+=(short ? .0038:.0054)*Math.cos(a+s*.4)*(1-smooth((p[1]-hem)/.039));
            intoHips(p,a,s);
          }});
      }
      // The waist sits just inside the leg cloth until the top's hem covers both.
      const waistRows=[.512,.524,.535,.561,.581].map(y=>{const r=at(rise,y);if(y<.53){r[1]-=.002;r[2]-=.002;}return r;});
      if(!dress)shell(waistRows,cloth(bottoms,stone,.512,.581,"pelvis"),{atlas:materialFor(bottoms,"pelvis"),range:[.456,.581],spacing:.006,deform:seat});
    }
    const belt=[torso(.565,.094,.069,-.001),torso(.568,.0945,.0695,-.001),torso(.578,.091,.067),torso(.581,.089,.066)];
    if(!dress)shell(belt,darken(bottomColor,.86),{atlas:materialFor(bottoms,"belt"),spacing:.003,kind:"trim"});

    const mainRows=[torso(hem,dress ? .151:.109,dress ? .106:.081,-.001)];
    if(dress)mainRows.push(torso(.397,.135,.094),torso(.477,.114,.086));
    mainRows.push(torso(.535,.107,.080),torso(.572,.098,.072),torso(.62,.089,.067),torso(.669,.095,.068),
      torso(.714,.106,.075),torso(.75,.111,.077),torso(.777,.113,.071),torso(.794,.112,.062),
      torso(.81,.106,.054),torso(.823,.087,.046),torso(.836,.059,.041),torso(.847,.038,.035));
    const patterned=!!textiles[upper?.id]?.frontDetails;
    const collared=!!(top&&!dress&&/シャツ|オックスフォード|ブラウス|shirt|oxford|blouse/i.test(top.name)&&!/Tシャツ|Ｔシャツ|T-shirt/i.test(top.name));
    const throat=vOpening(mainRows,.819,.848,.0185*shoulders);
    const bodyFold=(a,y)=>.0023*Math.sin(7*a+3*y)*bell(y,.58,.10)+.0024*Math.cos(3*a+.6)*bell(y,.73,.058)
      +.0028*bell(y,.574+.018*Math.sin(a-.7),.009)-.0017*bell(y,.588+.017*Math.sin(a-.7),.007);
    const dressFall=(a,y)=>.0049*(1-smooth((y-.30)/.22))*Math.cos(9*a+2.7*y)+bodyFold(a,y);
    shell(mainRows,cloth(upper,linen,hem,.848,"torso"),{atlas:materialFor(upper,"torso"),aperture:collared?throat:null,spacing:.007,hem:true,fold:dress?dressFall:bodyFold,
      deform:(p,a)=>{shoulderLine(p,a);p[1]+=(dress ? .004:.0055)*Math.cos(2*a+.4)*(1-smooth((p[1]-hem)/.043));}});
    const neckBand=[torso(.835,.050,.040),torso(.843,.041,.036),torso(.849,.036,.034)];
    shell(neckBand,darken(itemColor(upper,linen),.88),{atlas:materialFor(upper,"torso"),range:[hem,.848],aperture:collared?throat:null,deform:shoulderLine,kind:"trim"});
    if(collared) {
      const c=itemColor(top,linen);
      if(!patterned){
        rect(mainRows,-.045,.055,hem+.005,.824,mix(c,[41,46,52],.12),.0015);
        buttons(mainRows,.015,[.558,.604,.65,.696,.742,.788,.818],.0026,[216,211,195],.014);
      }
      collar(mainRows,mix(c,[244,242,235],.13),.835,outer ? .0011 : .002);
    }
    function sleeves(item,end,bulk) {
      const long=end<.5;
      for (const s of [-1,1]) {
        const limb=(y,w,d)=>arm(y,s,w*bulk,d*bulk);
        const all=[limb(.461,.0187,.0216),limb(.467,.0208,.0235),limb(.482,.023,.026),limb(.495,.0261,.0303),
          limb(.52,.0258,.032),limb(.553,.0285,.034),limb(.584,.0267,.0325),limb(.611,.026,.03),
          limb(.65,.0284,.0334),limb(.682,.0313,.0366),limb(.697,.0328,.0394),limb(.728,.0345,.041),
          limb(.755,.0350,.0425),limb(.777,.0335,.041),limb(.792,.030,.0377),limb(.806,.0245,.031),
          limb(.817,.0155,.020),limb(.823,.004,.006)];
        const rows=[at(all,end),...all.filter(r=>r[0]>end)],low=end;
        const atlas=materialFor(item,"sleeve",s),hue=cloth(item,linen,low,.813,"sleeve",s);
        const wrinkles=(a,y)=>{
          const f=Math.cos(a),side=Math.sin(a)*s, at=.603+.012*side-.007*f;
          const elbow=(.0038*bell(y,at,.0064)-.0025*bell(y,at+.009,.0045))*(.6+.4*f);
          const fall=.0021*Math.cos(5*a+.9+s*.45)*bell(y,.679,.10);
          const cuff=.0034*bell(y,.502+.009*side,.0055)-.0022*bell(y,.515+.008*side,.005);
          return elbow+fall+cuff;
        };
        shell(rows,hue,{atlas,spacing:.005,hem:true,fold:wrinkles,deform:(p,a)=>{
          p[1]+=.0037*Math.sin(a)*s*(1-smooth((p[1]-low)/.03));p[1]+=.0023*s*bell(p[1],.78,.046);
          capSlope(p,a,s,.007);
        }});
        const cuffHeight=long ? .020:clamp(.008+.022*(.70-low),.007,.015);
        const cuff=[0,.002,cuffHeight-.002,cuffHeight].map((dy,i)=>{
          const r=at(all,low+dy), edge=i===0||i===3 ? .00045:.0010;
          r[1]+=edge;r[2]+=edge;return r;
        });
        shell(cuff,(a,y)=>darken(hue(a,y),.94),{atlas,range:[low,.813],spacing:.003,hem:true,kind:"trim",
          deform:(p,a)=>{p[1]+=.0037*Math.sin(a)*s*(1-smooth((p[1]-low)/.03));}});
      }
    }
    if(innerSleeve!==null)sleeves(upper,innerSleeve,1);
    if(outer) {
      const coat=shape(outer)==="coat",hemline=coat ? .318:.495;
      const hue=cloth(outer,[105,116,102],hemline,.846,"torso"),outerColor=itemColor(outer,[105,116,102]);
      const buttoned=/ワーク|カバーオール|デニムジャケット|chore|work jacket/i.test(outer.name);
      const rows=[torso(hemline,coat ? .141:.115,coat ? .099:.087,-.001)];
      if(coat)rows.push(torso(.423,.132,.103,-.003),torso(.486,.125,.097,-.003));
      rows.push(torso(.527,.117,.093,-.002),torso(.567,.111,.084),torso(.612,.102,.080),
        torso(.668,.105,.081),torso(.723,.116,.086),torso(.759,.12,.085),
        torso(.783,.120,.077),torso(.798,.114,.068),torso(.810,.112,.061),torso(.823,.095,.053),
        torso(.836,.066,.046),torso(.849,.042,.038));
      // A woven outer panel spans the space under the ribs. Its front and back
      // fall independently between the upper chest and the hem, with room for
      // the wearer's actual hip, belly and bust wherever they meet the cloth.
      const hemRing=rows[0], upperRing=at(rows,Math.max(.740,profile.chestY));
      const fall=buttoned ? .84 : .71, seatAtHem=.009*bell(hemline,.491,.046);
      for(const ring of rows) {
        if(ring[0]>=upperRing[0])break;
        const t=(ring[0]-hemRing[0])/(upperRing[0]-hemRing[0]);
        const width=hemRing[1]+t*(upperRing[1]-hemRing[1]);
        const depth=hemRing[2]+t*(upperRing[2]-hemRing[2]);
        const centre=hemRing[4]+t*(upperRing[4]-hemRing[4]);
        let front=ring[4]+ring[2],back=ring[4]-ring[2];
        ring[1]+=fall*Math.max(0,width-ring[1]);
        front+=fall*Math.max(0,centre+depth-front);
        // The jacket passes behind the trouser seat at the hem. Carry that
        // clearance gently up the back panel instead of forming a short flare.
        const seatHere=.009*bell(ring[0],.491,.046);
        back-=fall*Math.max(0,back-seatHere-(centre-depth-seatAtHem*(1-t)));
        ring[2]=(front-back)*.5;ring[4]=(front+back)*.5;
      }
      const open=buttoned?vOpening(rows,.773,.848,.036*shoulders):y=>.14+.59*smooth((y-.595)/.24);
      const jacketFold=(a,y)=>bodyFold(a,y)*.80+.0021*Math.cos(5*a+.35)*bell(y,.52,.10)+.0016*Math.sin(6*a-.4)*bell(y,.757,.041);
      shell(rows,hue,{atlas:materialFor(outer,"torso"),aperture:open,hem:true,lining:buttoned?null:darken(outerColor,.69),fold:jacketFold,spacing:.006,sectors:64,
        deform:(p,a)=>{shoulderLine(p,a);p[1]+=.0048*Math.cos(2*a-.6)*(1-smooth((p[1]-hemline)/.051));}});
      const detailed=!!textiles[outer.id]?.frontDetails;
      if(buttoned) {
        if(!detailed){
          rect(rows,-.056,.07,hemline+.007,.78,darken(outerColor,.90),.0018);
          buttons(rows,.014,[.528,.585,.644,.704,.763],.0037,mix(outerColor,[32,28,25],.66),.018);
        }
        collar(rows,mix(outerColor,[215,207,174],.12),.841,.0032);
      } else {
        for(const side of [-1,1]){
          let corners=[[.18,.64],[.36,.693],[1.13,.798],[.65,.835]];
          if(side<0)corners=[corners[1],corners[0],corners[3],corners[2]].map(([a,y])=>[-a,y]);
          patch(rows,corners,mix(outerColor,[223,217,198],.10),(u,t)=>.002+.0035*Math.sin(Math.PI*u)*t,0,{textured:true});
        }
      }
      function pocket(a,b,y,h) {
        const shape=[[a+.045,y],[b-.035,y+.001],[b,y+h],[a,y+h+.002]];
        patch(rows,shape,detailed?outerColor:darken(outerColor,.98),
          (u,t)=>.0014+.0027*Math.sin(Math.PI*u)*Math.sin(Math.PI*t*.85),0,{textured:true});
        rect(rows,a,b,y+h-.003,y+h+.0006,darken(outerColor,.82),.0026,0,{textured:detailed});
      }
      if(buttoned){pocket(.29,.92,hemline+.026,.063);pocket(-.92,-.29,hemline+.026,.063);pocket(.31,.80,.70,.055);}
      sleeves(outer,.472,1.05);
    }
    const shoes=selected.shoes;
    for(const s of [-1,1]) {
      const [ax,az]=legCenter(.032,s), turn=s*(s>0 ? .175:.115),cs=Math.cos(turn),sn=Math.sin(turn);
      const hue=itemColor(shoes,[196,188,171]),atlas=materialFor(shoes,"shoe",s);
      const boot=/ブーツ|boot/i.test(shoes?.name||""),sneaker=/スニーカー|ランニング|運動靴|トレーナー|sneaker|trainer|running/i.test(shoes?.name||"");
      // A shoemaker's last: heel counter, raised waist of the sole, ball, and
      // asymmetrical toe. Lengthwise stations avoid the shape of an oval disc.
      const last=[
        [-.045,.004,.031,.014],[-.042,.015,.047,.014],[-.034,.021,.055,.014],[-.019,.022,.057,.014],
        [-.002,.020,.057,.013],[.015,.021,.051,.012],[.033,.024,.043,.011],[.052,.028,.035,.0095],
        [.071,.028,.030,.009],[.086,.024,.026,.010],[.096,.016,.022,.011],[.103,.004,.016,.012]
      ];
      function station(z) {
        let i=last.findIndex(r=>r[0]>=z);
        if(i<=0)return (i<0?last.at(-1):last[0]).slice();
        return mix(last[i-1],last[i],(z-last[i-1][0])/(last[i][0]-last[i-1][0]));
      }
      function world(x,y,z,texture=false) {
        const p=[ax+x*cs+z*sn,y,az-x*sn+z*cs];
        if(texture&&atlas){
          p.material=atlas;
          p.cloth=[((Math.atan2(x/.029,(z-.02)/.076)/tau)%1+1)%1,clamp((.068-y)/.056,0,1)];
        }
        return p;
      }
      function foot(z,phi,lift=0) {
        const [,width,height,base]=station(z),toeShift=-s*.004*smooth((z-.028)/.072);
        const upper=shoes?height:height*.91, bottom=shoes?base:.005+.003*smooth((z-.08)/.025);
        const arch=1-.13*bell(z,.005,.029)*(1-s*Math.sin(phi))*.5;
        return world(toeShift+(width-.001)*Math.sin(phi)*arch, bottom+(upper-bottom)*Math.max(0,Math.cos(phi))**.72+lift,z,true);
      }
      function quad(points,col,gid,mat=null,kind="shoe") {faces.push({points,color:col,atlas:mat,group:gid,surfaceKind:kind});}
      if(!shoes) {
        const sock=[155,153,143],gid=++group;
        const sockLast=[[-.035,.001,.017,.002],[-.032,.011,.030,.0005],[-.024,.017,.049,.0002],
          [-.012,.019,.060,.0002],[0,.018,.060,.0013],[.015,.018,.046,.0024],[.032,.021,.032,.0014],
          [.048,.025,.024,.0002],[.063,.025,.019,.0001],[.076,.021,.017,.0005],[.085,.015,.014,.0011],
          [.090,.008,.011,.0016],[.092,.001,.005,.0022]];
        const cross=([z,w,high,ground])=>Array.from({length:32},(_,i)=>{
          const a=tau*i/32,top=Math.cos(a),x=w*Math.sin(a)-s*.004*smooth((z-.028)/.06);
          const y=top>=0?ground+.002+(high-ground-.002)*top**.81:ground+.002*(1-(-top)**.55);
          return world(x,y,z);
        });
        const rings=sockLast.flatMap((r,j)=>j+1<sockLast.length?[cross(r),cross(mix(r,sockLast[j+1],.5))]:[cross(r)]);
        for(let j=1;j<rings.length;j++)for(let k=0;k<32;k++){
          const next=(k+1)%32;
          quad([rings[j-1][k],rings[j][k],rings[j][next],rings[j-1][next]],sock,gid,null,"fabric");
        }
        const shaft=[row(.037,.019,.023,ax,az-.002),row(.052,.017,.021,ax,az-.002),
          row(.073,.018,.023,ax,az),row(.078,.0175,.022,ax,az)];
        shell(shaft,sock,{kind:"fabric",spacing:.004,sectors:32});
        continue;
      }
      const stations=last.flatMap((r,j)=>j===last.length-1?[r[0]]:[r[0],(r[0]+last[j+1][0])*.5]);
      const shellGroup=++group, upper=stations.map(z=>Array.from({length:25},(_,i)=>foot(z,(i/24-.5)*Math.PI)));
      for(let j=1;j<upper.length;j++)for(let k=0;k<24;k++){
        quad([upper[j-1][k],upper[j][k],upper[j][k+1],upper[j-1][k+1]],hue,shellGroup,atlas);
      }
      // Close heel counter and toe: both end stations have a finite width.
      for(const [j,reverse] of [[0,false],[upper.length-1,true]]){
        const z=stations[j],c=world(-s*.004*smooth((z-.028)/.072),station(z)[3],z,true);
        for(let k=0;k<24;k++) {
          const a=upper[j][k],b=upper[j][k+1];
          quad(reverse?[b,a,c,c]:[a,b,c,c],hue,shellGroup,atlas);
        }
      }
      const soleColor=sneaker?mix(hue,[221,218,210],.75):darken(hue,.52);
      const treadGroup=++group,weltGroup=++group;
      const boundary=[];
      for(const sign of [-1,1])for (const z of sign<0?stations:stations.slice().reverse()) {
        const [,wid,,base]=station(z),x=sign*wid-s*.004*smooth((z-.028)/.072);
        const recess=.0014*bell(z,.008,.023);
        const bottom=.0002+recess+.0023*smooth((z-.083)/.025);
        boundary.push([world(x*.98,bottom+.001,z),world(x,bottom+.003,z),world(x,base-.001,z),world(x*.97,base+.001,z)]);
      }
      for(let j=0;j<boundary.length;j++){
        const a=boundary[j],b=boundary[(j+1)%boundary.length];
        for(let k=0;k<3;k++)quad([a[k],b[k],b[k+1],a[k+1]],k===2?mix(hue,soleColor,.48):soleColor,k===2?weltGroup:treadGroup);
      }
      for(let j=0;j<stations.length-1;j++) {
        const mirror=boundary.length-j-1;
        quad([boundary[j][0],boundary[mirror][0],boundary[mirror-1][0],boundary[j+1][0]],soleColor,treadGroup);
      }
      function ribbon(path,width,ink) {
        const gid=++group;
        const strip=path.map(([z,phi])=>[foot(z-width/2,phi,.0012),foot(z+width/2,phi,.0012)]);
        for(let j=1;j<strip.length;j++)quad([strip[j-1][0],strip[j-1][1],strip[j][1],strip[j][0]],ink,gid);
      }
      if(sneaker||boot) {
        for(const z of [.006,.017,.028,.039]){
          for(const flip of [-1,1]){
            const line=Array.from({length:9},(_,i)=>[z+flip*(i/8-.5)*.008,(i/8-.5)*1.5]);
            ribbon(line,.0021,mix(hue,[231,221,200],.62));
          }
        }
      } else {
        const strap=Array.from({length:17},(_,i)=>[.029+.009*Math.cos((i/16-.5)*Math.PI),(i/16-.5)*2.85]);
        ribbon(strap,.0115,darken(hue,.75));
        ribbon(strap.slice(5,12),.0027,darken(hue,.42));
        const seam=Array.from({length:29},(_,i)=>{
          const t=i/28,phi=(t-.5)*2.02;
          return [.05+.037*Math.sin(Math.PI*t),phi];
        });
        ribbon(seam,.0014,mix(hue,[219,196,158],.30));
      }
      if(boot){
        const shaft=[row(.041,.021,.03,ax,az),row(.056,.024,.032,ax,az),row(.081,.024,.030,ax,az),
          row(.113,.025,.032,ax,az),row(.118,.026,.032,ax,az)];
        shell(shaft,hue,{atlas,spacing:.005,kind:"shoe"});
      }
    }
    const accessory=selected.accessory;
    if (accessory) {
      const accColor=itemColor(accessory,[107,75,53]),variant=shape(accessory),atlas=materialFor(accessory,"accessory");
      if(variant==="hat") {
        const [hw,hz]=head?.section(.40,.049,.060)||[.049,.060];
        const hat=[row(.942,hw*1.16,hz*1.15,0,.006),row(.947,hw*1.19,hz*1.18,0,.006),
          row(.953,hw*1.03,hz*1.03),row(.981,hw*1.02,hz),row(.997,hw*.91,hz*.92),
          row(1.004,hw*.64,hz*.68),row(1.006,.003,.003)];
        shell(hat,accColor,{atlas,spacing:.0035,hem:true,deform:(p,a)=>{
          p[1]+=.0035*Math.cos(2*a-.25)*(1-smooth((p[1]-.943)/.014));
          p[2]-=.003*Math.max(0,Math.cos(a))**6*bell(p[1],.988,.014);
        }});
      } else if(variant==="scarf") {
        const wrap=[torso(.793,.067,.055,.006),torso(.807,.065,.053,.006),torso(.823,.053,.05,.006),
          torso(.846,.043,.044,.002),torso(.854,.039,.040)];
        shell(wrap,accColor,{atlas,spacing:.004,drape:.035,fold:(a,y)=>.0028*Math.cos((y-.8)*250+1.6*Math.sin(a-.7))});
        for(const a of [-1,1]) {
          const end=a>0 ? .68:.71;
          const tail=[row(end,.010,.0035,a*.034,.079),row(end+.009,.016,.005,a*.034,.079),
            row(.754,.016,.006,a*.030,.088),row(.797,.014,.007,a*.037,.067),row(.823,.010,.007,a*.033,.049)];
          shell(tail,accColor,{atlas,spacing:.004,drape:.04});
        }
      } else {
        const bx=.114*hips,bz=.050;
        const bag=[row(.421,.026,.018,bx,bz),row(.430,.038,.023,bx,bz),
          row(.443,.042,.027,bx,bz),row(.495,.043,.028,bx+.002,bz),
          row(.514,.039,.024,bx+.002,bz),row(.522,.032,.018,bx+.002,bz)];
        shell(bag,accColor,{atlas,spacing:.005,deform:(p,a)=>{
          const y=p[1],cx=at(bag,y)[3],cy=at(bag,y)[4],x=Math.sin(a),z=Math.cos(a);
          p[0]=cx+(p[0]-cx)/Math.max(.56,Math.abs(x)**.37);
          p[2]=cy+(p[2]-cy)/Math.max(.56,Math.abs(z)**.37);
        }});
        patch(bag,[[-.99,.479],[1.03,.477],[1.09,.512],[-1.06,.513]],darken(accColor,.90),
          (u,t)=>.002+.0025*Math.sin(Math.PI*u)*(1-t),0,{textured:true});
        for(const side of [-1,1]){
          const path=[row(.502,.006,.004,bx+.007,bz),row(.557,.007,.004,.103*hips,side*.067),
            row(.634,.008,.004,.059,side*.086),row(.723,.008,.004,.001,side*.09),
            row(.786,.008,.004,-.050*shoulders,side*.078),row(.810,.008,.004,-.078*shoulders,side*.047),
            row(.818,.008,.004,-.081*shoulders,side*.012),row(.821,.007,.004,-.08*shoulders,0)];
          shell(path,darken(accColor,.83),{sectors:14,kind:"trim"});
        }
      }
    }
    return faces;
  }

  return {geometry,shape};
})();
