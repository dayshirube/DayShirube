/* 試着室のカメラを動かし、布・肌・髪を同じ光と奥行きで描く。 */
window.WardrobeMesh = (() => {
  "use strict";
  const {geometry,shape}=window.WardrobeGeometry;
  const tau=Math.PI*2, clamp=(v,a,b)=>Math.max(a,Math.min(b,v));

  // Filter narrow cloth patterns before minification so they do not flicker as a
  // sleeve or side seam rotates away. Reuse the pyramid for matching material UVs.
  const fabricPyramids=new WeakMap();
  function mipmaps(atlas) {
    if(fabricPyramids.has(atlas))return fabricPyramids.get(atlas);
    const levels=[atlas];
    let src=atlas;
    while(src.w>=32 && src.h>=32) {
      const w=Math.ceil(src.w/2),h=Math.ceil(src.h/2),data=new Uint8ClampedArray(w*h*3);
      for(let y=0;y<h;y++)for(let x=0;x<w;x++) {
        const prevY=Math.min(2*y+1,src.h-1),nextX=(2*x+1)%src.w;
        const a=(2*y*src.w+2*x)*3,b=(2*y*src.w+nextX)*3;
        const c=(prevY*src.w+2*x)*3,d=(prevY*src.w+nextX)*3;
        for(let k=0;k<3;k++)data[(y*w+x)*3+k]=(src.data[a+k]+src.data[b+k]+src.data[c+k]+src.data[d+k])*.25;
      }
      src={w,h,data};levels.push(src);
    }
    fabricPyramids.set(atlas,levels);
    return levels;
  }

  // Precompute shared normals and surface ownership once when the outfit changes.
  function prepareSurface(faces) {
    const vertices=[], pointIds=new Map(), triangles=[], groups=[], textures=[];
    const atlases=[null,null], atlasIds=new Map();
    function index(p,surface) {
      if (!pointIds.has(p)) {
        pointIds.set(p,vertices.length);
        vertices.push({p,surface,normal:[0,0,0],tint:[0,0,0],count:0});
      }
      return pointIds.get(p);
    }
    for (const face of faces) {
      const {points,color:ink}=face, [a,b,,d]=points;
      const dx=b[0]-a[0],dy=b[1]-a[1],dz=b[2]-a[2], ex=d[0]-a[0],ey=d[1]-a[1],ez=d[2]-a[2];
      const n=[dy*ez-dz*ey,dz*ex-dx*ez,dx*ey-dy*ex], len=Math.hypot(...n)||1;
      const indices=points.map(p=>index(p,face.surfaceKind));
      for(const i of indices) {
        const vertex=vertices[i];vertex.count++;
        for(let k=0;k<3;k++){vertex.normal[k]+=n[k]/len;vertex.tint[k]+=ink[k];}
      }
      let material=0;
      if (a.uv) material=1;
      const atlas=face.atlas === undefined ? a.material : face.atlas;
      if (a.cloth && atlas?.data) {
        if (!atlasIds.has(atlas)){atlasIds.set(atlas,atlases.length);atlases.push(atlas);}
        material=atlasIds.get(atlas);
      }
      triangles.push(indices[0],indices[1],indices[2],indices[0],indices[2],indices[3]);
      textures.push(material,material);
      groups.push(face.group || 1,face.group || 1);
    }
    const uv=new Float32Array(vertices.length*2);
    const feet=[{x0:Infinity,x1:-Infinity,z0:Infinity,z1:-Infinity},{x0:Infinity,x1:-Infinity,z0:Infinity,z1:-Infinity}];
    for (let i=0;i<vertices.length;i++) {
      const v=vertices[i], p=v.p, len=Math.hypot(...v.normal)||1;
      const coords=p.cloth || p.uv;
      if (coords) {uv[i*2]=coords[0];uv[i*2+1]=coords[1];}
      for(let k=0;k<3;k++){v.normal[k]/=len;v.tint[k]/=v.count;}
      if(p[1]<.015){
        const foot=feet[p[0]<0?0:1];
        foot.x0=Math.min(foot.x0,p[0]);foot.x1=Math.max(foot.x1,p[0]);
        foot.z0=Math.min(foot.z0,p[2]);foot.z1=Math.max(foot.z1,p[2]);
      }
    }
    return {vertices,uv,triangles:new Uint32Array(triangles),textures:new Uint16Array(textures),
      groups:new Uint16Array(groups),mips:atlases.map(a=>a && mipmaps(a)),feet:feet.filter(f=>f.x0<f.x1)};
  }

  // The z-buffer distinguishes clothes actually covering one another. Soft contact
  // shadows only reach neighbouring surfaces within a short distance in model space.
  function contactShadows(pixels,depth,group,w,h,unit) {
    const r=Math.max(2,Math.round(unit*.0045)), far=Math.max(3,Math.round(unit*.010));
    const probes=[-w*r-1,-w- r,r-w,w*r+1,-w*far-far,-far-w*2,far-w*2];
    const weights=[.21,.15,.12,.09,.18,.14,.11], min=.0007;
    for(let y=far+2;y<h-far-2;y++){
      for(let at=y*w+far+2,end=(y+1)*w-far-2;at<end;at++){
        const here=group[at];
        if(!here)continue;
        let amount=0;
        for(let i=0;i<probes.length;i++) {
          const neighbour=at+probes[i];
          if(!group[neighbour] || group[neighbour]===here)continue;
          const dist=depth[neighbour]-depth[at];
          if(dist<=min || dist>=.095)continue;
          amount+=weights[i]*Math.min(1,(dist-min)/.009)*Math.min(1,(.095-dist)/.055);
        }
        if(amount) {
          const p=4*at, shade=1-amount*.28;
          pixels[p]*=shade;pixels[p+1]*=shade;pixels[p+2]*=shade;
        }
      }
    }
  }
  function bilinear(bytes,a,b,c,d,u,v,k) {
    const top=bytes[a+k]+(bytes[b+k]-bytes[a+k])*u;
    const bottom=bytes[c+k]+(bytes[d+k]-bytes[c+k])*u;
    return top+(bottom-top)*v;
  }
  function rasterizer() {
    const layer=document.createElement("canvas"), output=layer.getContext("2d");
    let buffer,depth,owner,screen=new Float32Array(0),headWeights=new Float32Array(0);
    return function drawBody(ctx,mesh,c,s,scale,cx,floor,density,angle,pitch,head,moving) {
      // Keep the silhouette supersampled while turning; settle to full display detail.
      const upscale=moving ? Math.min(1.35,570/scale) : Math.min(Math.max(1.5,density),940/scale);
      const unit=scale*upscale;
      const half=Math.ceil(unit*.32), top=Math.ceil(unit*1.032), w=2*half, h=top+Math.ceil(unit*.067);
      if(layer.width!==w || layer.height!==h) {
        layer.width=w;layer.height=h;
        buffer=output.createImageData(w,h);depth=new Float32Array(w*h);owner=new Uint16Array(w*h);
      }
      const pixels=buffer.data;pixels.fill(0);depth.fill(-Infinity);owner.fill(0);
      const viewAngle=((angle%360)+360)%360/90, cardinal=Math.floor(viewAngle);
      const firstView=head?.layers[cardinal], nextView=head?.layers[(cardinal+1)%4];
      let blend=nextView===firstView ? 0 : viewAngle-cardinal;blend=blend*blend*(3-2*blend);
      // A cheek photographed edge-on should not place a second eye over the
      // frontal photograph. Weight adjacent views by the local surface angle too.
      if(firstView && blend>0) {
        if(headWeights.length!==head.w)headWeights=new Float32Array(head.w);
        for(let i=0;i<head.w;i++) {
          const dir=i*tau/head.w+cardinal*Math.PI*.5;
          const frontCos=Math.max(0,Math.cos(dir)),nextCos=Math.max(0,-Math.sin(dir));
          const wa=(1-blend)*(.018+frontCos**3),wb=blend*(.018+nextCos**3);
          headWeights[i]=wb/(wa+wb);
        }
      }
      const elevation=pitch*Math.PI/180,ct=Math.cos(elevation),st=Math.sin(elevation);
      const stride=7, count=mesh.vertices.length;
      if(screen.length<count*stride)screen=new Float32Array(count*stride);
      for(let i=0;i<count;i++) {
        const {p,surface,normal:n,tint}=mesh.vertices[i], j=i*stride;
        const z=p[2]*c-p[0]*s,nx=n[0]*c+n[2]*s,nz=n[2]*c-n[0]*s;
        const key=-.54*nx+.65*n[1]+.53*nz;
        const sky=.5+.5*n[1], rim=Math.max(0,nx*.76+n[1]*.28-nz*.53);
        let light=.68+.13*sky+.19*(key*.5+.5)+.12*Math.max(0,key)+.055*rim;
        // Skin samples include the light in the portrait. Give them the same
        // softer studio response as the face so the jaw and neck stay continuous.
        if(surface==="skin") light=1+(light-1)*.56;
        if(surface==="shoe") light+=.095*Math.max(0,-.31*nx+.37*n[1]+.875*nz)**14;
        screen[j]=half+(p[0]*c+p[2]*s)*unit;
        screen[j+1]=top-(p[1]*ct-st*z)*unit;
        screen[j+2]=z*ct+st*p[1];
        screen[j+3]=light;
        for(let k=0;k<3;k++)screen[j+4+k]=tint[k]*light;
      }
      const {triangles,uv}=mesh;
      // Clothes are emitted after the body. Drawing the outside pieces first lets
      // the depth test discard most covered fabric before sampling its photograph.
      for(let j=triangles.length-3,ti=j/3;j>=0;j-=3,ti--) {
        const idA=triangles[j],idB=triangles[j+1],idC=triangles[j+2];
        const a=idA*stride,b=idB*stride,d=idC*stride, ox=screen[a],oy=screen[a+1];
        const ax=screen[b]-ox,ay=screen[b+1]-oy,bx=screen[d]-ox,by=screen[d+1]-oy;
        const area=ax*by-bx*ay;
        if(area>=-.0001)continue;
        const inv=1/area;
        const left=Math.max(0,Math.ceil(Math.min(ox,screen[b],screen[d])-.5)),right=Math.min(w-1,Math.floor(Math.max(ox,screen[b],screen[d])-.5));
        const first=Math.max(0,Math.ceil(Math.min(oy,screen[b+1],screen[d+1])-.5)),last=Math.min(h-1,Math.floor(Math.max(oy,screen[b+1],screen[d+1])-.5));
        if(right<left || last<first)continue;
        const mat=mesh.textures[ti],portrait=mat===1 && firstView;
        const levels=mesh.mips[mat];
        let atlas=portrait ? head : levels?.[0];
        let au=uv[2*idA],bu=uv[2*idB],du=uv[2*idC];
        if(atlas && Math.max(au,bu,du)-Math.min(au,bu,du)>.5){if(au<.5)au++;if(bu<.5)bu++;if(du<.5)du++;}
        const av=uv[2*idA+1],bv=uv[2*idB+1],dv=uv[2*idC+1];
        if(levels?.length>1) {
          const u1=(bu-au)*atlas.w,u2=(du-au)*atlas.w,v1=(bv-av)*atlas.h,v2=(dv-av)*atlas.h;
          const dx=((u1*by-u2*ay)**2+(v1*by-v2*ay)**2)*inv*inv;
          const dy=((u2*ax-u1*bx)**2+(v2*ax-v1*bx)**2)*inv*inv;
          const footprint=Math.min(Math.max(dx,dy),Math.max(1,Math.min(dx,dy))*9);
          if(footprint>4)atlas=levels[Math.min(levels.length-1,Math.floor(.5*Math.log2(footprint)))];
        }
        const bytes=portrait ? firstView : atlas?.data;
        const stepU=by*inv,stepV=-ay*inv;
        const za=screen[a+2],zb=screen[b+2]-za,zd=screen[d+2]-za;
        for(let y=first;y<=last;y++) {
          const py=y+.5-oy,px=left+.5-ox;
          let u=(px*by-py*bx)*inv,v=(py*ax-px*ay)*inv;
          for(let x=left;x<=right;x++,u+=stepU,v+=stepV) {
            if(u<0 || v<0 || u+v>1)continue;
            const at=y*w+x,z=za+zb*u+zd*v;
            if(z<=depth[at])continue;
            depth[at]=z;owner[at]=mesh.groups[ti];
            const t=1-u-v,out=4*at;
            if(bytes) {
              const tx=(t*au+u*bu+v*du)*atlas.w,ty=clamp((t*av+u*bv+v*dv)*(atlas.h-1),0,atlas.h-1);
              const col=Math.floor(tx),row=Math.floor(ty),kx=tx-col,ky=ty-row;
              const x0=col%atlas.w,x1=(x0+1)%atlas.w,row1=Math.min(row+1,atlas.h-1);
              const p00=(row*atlas.w+x0)*3,p10=(row*atlas.w+x1)*3,p01=(row1*atlas.w+x0)*3,p11=(row1*atlas.w+x1)*3;
              const diffuse=t*screen[a+3]+u*screen[b+3]+v*screen[d+3];
              // Face and fabric photographs retain their native fine-scale contrast.
              const light=1+(diffuse-.95)*(portrait ? .36 : .74);
              const viewWeight=portrait && blend>0 ? headWeights[x0] : 0;
              for(let k=0;k<3;k++) {
                let rgb=bilinear(bytes,p00,p10,p01,p11,kx,ky,k);
                if(viewWeight)rgb+=(bilinear(nextView,p00,p10,p01,p11,kx,ky,k)-rgb)*viewWeight;
                pixels[out+k]=rgb*light;
              }
            } else {
              for(let k=0;k<3;k++)pixels[out+k]=t*screen[a+4+k]+u*screen[b+4+k]+v*screen[d+4+k];
            }
            pixels[out+3]=255;
          }
        }
      }
      contactShadows(pixels,depth,owner,w,h,unit);
      output.putImageData(buffer,0,0);
      ctx.drawImage(layer,cx-half/upscale,floor-top/upscale,w/upscale,h/upscale);
    };
  }

  function floorShadows(ctx,feet,c,s,scale,cx,floor,pitch) {
    const slope=Math.sin(pitch*Math.PI/180), fall=Math.max(.085,Math.abs(slope));
    function soft(x,y,rx,ry,tilt,opacity) {
      ctx.save();
      ctx.translate(x,y);ctx.rotate(tilt);ctx.scale(rx,ry);
      const penumbra=ctx.createRadialGradient(0,0,0,0,0,1);
      penumbra.addColorStop(0,'rgba(62,50,37,'+opacity+')');
      penumbra.addColorStop(.38,'rgba(62,50,37,'+(opacity*.64)+')');
      penumbra.addColorStop(.72,'rgba(62,50,37,'+(opacity*.17)+')');
      penumbra.addColorStop(1,'rgba(62,50,37,0)');
      ctx.fillStyle=penumbra;ctx.beginPath();ctx.arc(0,0,1,0,tau);ctx.fill();ctx.restore();
    }
    soft(cx+scale*.025,floor+scale*.003,scale*.245,scale*(.014+fall*.026),-.017,.16);
    for(const {x0,x1,z0,z1} of feet) {
      const x=(x0+x1)*.5,z=(z0+z1)*.5;
      const midX=cx+(x*c+z*s)*scale,midY=floor+(z*c-x*s)*scale*slope;
      const rx=(x1-x0)*.58,rz=(z1-z0)*.55;
      // Project the oriented footprint onto the studio floor, including its direction.
      const xx=(rx*c)**2+(rz*s)**2, yy=((rx*s)**2+(rz*c)**2)*fall**2;
      const xy=c*s*fall*(rz*rz-rx*rx),gap=Math.hypot(xx-yy,2*xy);
      const long=scale*Math.sqrt((xx+yy+gap)/2),short=scale*Math.sqrt(Math.max(.000025,(xx+yy-gap)/2));
      const tilt=.5*Math.atan2(2*xy,xx-yy);
      soft(midX+scale*.010,midY+1,long*1.72,short*1.77,tilt,.27);
      soft(midX,midY+.5,long*1.17,short*1.19,tilt,.46);
    }
  }
  function mount(canvas, profile, items, fabrics, initial, onTurn, initialPitch=2.6) {
    const ctx=canvas.getContext("2d");
    if (!ctx) return null;
    const drawBody=rasterizer();
    let head=profile.head, pitch=initialPitch;
    let mesh=prepareSurface(geometry(profile,items,fabrics)), angle=initial, frame=0, pointer=null, running=false, previous=0;
    const request=()=>{ if (!frame) frame=requestAnimationFrame(draw); };
    const setAngle=value=>{angle=((value%360)+360)%360; onTurn?.(Math.round(angle)%360,pitch); request();};
    function draw(now) {
      frame=0;
      if (!canvas.isConnected) return;
      const w=canvas.clientWidth,h=canvas.clientHeight;
      if (!w || !h) return;
      if (running) {
        if(previous) angle=(angle+Math.min(now-previous,100)*.025)%360;
        previous=now; onTurn?.(Math.round(angle)%360,pitch);
      }
      const density=Math.min(devicePixelRatio || 1,2);
      if(canvas.width!==Math.round(w*density) || canvas.height!==Math.round(h*density)) {
        canvas.width=Math.round(w*density); canvas.height=Math.round(h*density);
      }
      ctx.setTransform(density,0,0,density,0,0);
      ctx.clearRect(0,0,w,h);
      const c=Math.cos(angle*Math.PI/180), s=Math.sin(angle*Math.PI/180);
      const scale=Math.min(h*.88,w*1.12), cx=w/2, floor=h*.935;
      floorShadows(ctx,mesh.feet,c,s,scale,cx,floor,pitch);
      drawBody(ctx,mesh,c,s,scale,cx,floor,density,angle,pitch,head,running || pointer!==null);
      if(running) request();
    }
    function stop() {running=false; previous=0;}
    canvas.onpointerdown=e=>{
      if (e.button!==0) return;
      stop();pointer={x:e.clientX,y:e.clientY,angle,pitch,id:e.pointerId};canvas.setPointerCapture(e.pointerId);
    };
    canvas.onlostpointercapture=()=>{pointer=null;request();};
    canvas.onpointermove=e=>{
      if(pointer?.id!==e.pointerId)return;
      pitch=clamp(pointer.pitch+(e.clientY-pointer.y)*.21,-20,20);
      setAngle(pointer.angle+(e.clientX-pointer.x)*.85);
    };
    canvas.onkeydown=e=>{
      const changes={ArrowLeft:-5,ArrowRight:5,ArrowUp:0,ArrowDown:0};
      if(!(e.key in changes) && !["Home","End"].includes(e.key)) return;
      e.preventDefault();e.stopPropagation();stop();
      if(e.key==="ArrowUp")pitch=clamp(pitch+3,-20,20);
      if(e.key==="ArrowDown")pitch=clamp(pitch-3,-20,20);
      if(e.key==="Home")pitch=2.6;
      setAngle(e.key==="Home"?0:e.key==="End"?359:angle+changes[e.key]);
    };
    const observer=new ResizeObserver(request);observer.observe(canvas);request();
    return {
      turn(value){stop();setAngle(value);}, play(on) {running=on;previous=0;request();}, isPlaying:()=>running,
      update(nextProfile,nextItems,nextTextiles){head=nextProfile.head;mesh=prepareSurface(geometry(nextProfile,nextItems,nextTextiles));request();},
      destroy(){stop();observer.disconnect();cancelAnimationFrame(frame);canvas.onpointerdown=canvas.onpointermove=canvas.onlostpointercapture=canvas.onkeydown=null;},
    };
  }
  return {mount,shape};
})();
