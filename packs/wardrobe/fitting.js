/* 試着室。見本と自分のコーデを別々に保持し、保存時だけワークスペースを書き換える。 */
window.WardrobeFitting = (() => {
  "use strict";
  const categories={top:"トップス",bottom:"ボトムス",outer:"アウター",dress:"ワンピース",shoes:"シューズ",accessory:"小物"};
  const angles={front:"正面",right:"右側面",back:"背面",left:"左側面"};
  const glyphs={
    rotate:'<path d="M3 11a9 9 0 1 1 1 6M3 5v6h6"/>', body:'<circle cx="12" cy="5" r="2"/><path d="m7 13 2-5h6l2 5m-6 1-1 7m3-7 1 7m-4-13 1 6h2l1-6"/>',
    photo:'<path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="3.5"/>',
    hanger:'<path d="M10 6a2 2 0 1 1 3 1.7c-.8.4-1 1-1 2.1v1l8.5 5.2c1.4.9.7 2.7-.7 2.7H4.2c-1.4 0-2.1-1.8-.7-2.7l8.5-5.2"/>',
    bookmark:'<path d="M6 3h12v18l-6-4-6 4z"/>',plus:'<path d="M12 5v14M5 12h14"/>', close:'<path d="m6 6 12 12M18 6 6 18"/>',
    left:'<path d="m14.5 5-7 7 7 7"/>',right:'<path d="m9.5 5 7 7-7 7"/>',check:'<path d="m5 12 4 4L19 6"/>',sparkle:'<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16v5M16.5 18.5h5"/>',play:'<path d="m8 5 11 7-11 7z"/>',pause:'<path d="M9 5v14M15 5v14"/>',
  };
  const icon=name=>'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(glyphs[name]||"")+'</svg>';
  const esc=DSUI.esc;   // エスケープ・確かめるは部品（DSUI）
  const draft=()=>({ids:[],angle:12,pitch:2.6,seeded:false,lookId:"",name:""});
  const drafts={mine:draft(),demo:draft()}, photoCache=new Map(), fabricCache=new Map();
  const models=WardrobeSamples.models, preferenceKey="wardrobe-fitting-person";
  let preferredPerson="woman";
  try {
    const saved=localStorage.getItem(preferenceKey);
    if(Object.hasOwn(models,saved))preferredPerson=saved;
  } catch {}
  let pending=null, current=null, mounted=null, activeDialog=null;
  const selected=(d,items)=>d.ids.map(id=>items.find(i=>i.id===id)).filter(Boolean);
  function wear(d,item,items) {
    const excluded=new Set([item.category]);
    if (item.category==="dress") {excluded.add("top");excluded.add("bottom");}
    if (item.category==="top" || item.category==="bottom") excluded.add("dress");
    d.ids=selected(d,items).filter(i=>!excluded.has(i.category)).map(i=>i.id).concat(item.id);
  }
  function picture(ctx,item) {
    const src=ctx.image(item);
    return src ? '<img src="'+esc(src)+'" alt="" loading="lazy">' :
      '<span class="wf-fabric" style="--wf-chip:'+(/^#[0-9a-f]{6}$/i.test(item.color)?item.color:"#9b9b83")+'">'+icon("hanger")+'</span>';
  }
  function disposeView() {
    mounted?.destroy();mounted=null;current=null;
    if(activeDialog?.open) activeDialog.close();
    activeDialog=null;
  }
  function dialog(title, content) {
    if(activeDialog?.open) activeDialog.close();
    const before=document.activeElement, dlg=document.createElement("dialog");
    dlg.className="wf-dialog";dlg.setAttribute("aria-labelledby","wf-dialog-title");
    dlg.innerHTML='<header><h2 id="wf-dialog-title">'+esc(title)+'</h2><button type="button" data-wf-close aria-label="閉じる">'+icon("close")+'</button></header><div class="wf-dialog-body">'+content+'</div>';
    document.body.appendChild(dlg);activeDialog=dlg;
    dlg.querySelector("[data-wf-close]").onclick=()=>dlg.close();
    dlg.addEventListener("close",()=>{if(activeDialog===dlg)activeDialog=null; dlg.remove();if(before?.isConnected)before.focus({preventScroll:true});},{once:true});
    dlg.showModal();
    return dlg;
  }
  function memo(cache,key,produce) {
    if (!cache.has(key)) {
      if (cache.size>=16) cache.delete(cache.keys().next().value);
      const pending=produce().catch(()=>{
        if (cache.get(key)===pending) cache.delete(key);
        return null;
      });
      cache.set(key,pending);
    }
    return cache.get(key);
  }
  function photoSource(key) { return key ? WardrobeData.src(key) : ""; }
  function modelSources(ctx) {
    const own=ctx.demo ? {} : ctx.state.photos || {};
    const sample=!Object.keys(angles).some(angle=>own[angle]);
    const person=sample ? models[preferredPerson] : null;
    const photos=Object.entries(angles).map(([angle,label],i)=>{
      const url=sample ? ctx.asset(person.imagePrefix+angle+".webp") : photoSource(own[angle]);
      return {angle,label,rotation:i*90,url,key:sample ? url : own[angle]};
    }).filter(photo=>photo.url);
    return {person,photos,photoSet:JSON.stringify([sample ? preferredPerson : "own",...photos.map(p=>p.key)])};
  }
  function personSwitch(ctx) {
    return '<div class="wf-person-switch"><span>見本モデル</span><div class="wf-people" role="group" aria-label="見本モデル">'+
      Object.entries(models).map(([id,{label,portrait}])=>'<button type="button" data-wf-person="'+id+'" aria-pressed="'+(id===preferredPerson)+'"><span class="wf-person-face"><img src="'+esc(ctx.asset(portrait))+'" alt=""></span>'+label+'</button>').join("")+'</div></div>';
  }
  function unavailable(surface,title,detail) {
    if(current!==surface)return;
    const {r,person}=surface;
    r.querySelector(".wf-stage").setAttribute("aria-busy","false");
    r.querySelector("[data-wf-model]").textContent=person ? person.label+"の見本" : "自分の全身写真";
    const note=r.querySelector(".wf-stage-message");
    note.hidden=false;
    note.querySelector("strong").textContent=title;
    note.querySelector("p").textContent=detail;
    note.querySelector("[data-wf-retry]").textContent=person ? "再試行" : "全身写真を確認";
    r.querySelector("[data-wf-tip]").textContent="";
  }
  function stageReadout(r,angle,pitch=2.6) {
    r.querySelector("[data-wf-degree]").textContent=angle+"°";
    r.querySelector("[data-wf-range]").value=angle;
    const canv=r.querySelector("canvas");
    canv.setAttribute("aria-valuenow",angle);
    const tilt=Math.round(pitch);canv.setAttribute("aria-valuetext","向き "+angle+"度、視点の傾き "+tilt+"度");
    r.querySelector("[data-wf-pitch]").textContent=Math.abs(tilt)>3 ? (tilt>0?"上から ":"下から ")+Math.abs(tilt)+"°" : "";
    const cardinal=["正面","右側面","背面","左側面"];
    for(const b of r.querySelectorAll("[data-wf-view]")) b.setAttribute("aria-pressed",String(Math.abs(((angle-Number(b.dataset.wfView)+540)%360)-180)<15));
    r.querySelector("[data-wf-side]").textContent=cardinal[Math.round(angle/90)%4];
    r.querySelector("[data-wf-play]").setAttribute("aria-pressed",String(!!mounted?.isPlaying()));
    const playLabel=mounted?.isPlaying() ? "回転を止める" : "自動で回す";
    const play=r.querySelector("[data-wf-play]");
    if (play.getAttribute("aria-label")!==playLabel) {
      play.setAttribute("aria-label",playLabel);play.title=playLabel;play.innerHTML=icon(mounted?.isPlaying()?"pause":"play");
    }
  }
  async function model(surface) {
    const {r,ctx,d}=surface, chosen=selected(d,ctx.items), canvas=r.querySelector("canvas");
    const {photos,person}=surface;
    const reliefUrl=ctx.asset("assets/drape-relief.webp");
    const [viewPairs,textilePairs]=await Promise.all([
      Promise.all(photos.map(async ({angle,key,url})=>[
        angle, await memo(photoCache,key,()=>WardrobeProfile.bodyPhoto(url))
      ])),
      Promise.all(chosen.map(async item=>{
        const src=ctx.image(item) || "";
        const key=JSON.stringify([item.id,src,item.color,item.category,item.shape,item.name]);
        const garment=item.shape ? item : {...item,shape:WardrobeMesh.shape(item)};
        return [item.id,await memo(fabricCache,key,()=>WardrobeProfile.fabric(src,garment,reliefUrl))];
      })),
    ]);
    if(current!==surface) return;
    const views=Object.fromEntries(viewPairs), count=viewPairs.filter(([,v])=>v).length;
    if(!count){
      unavailable(surface,person ? person.label+"の見本を読み込めませんでした" : "輪郭を読み取れませんでした",
        person ? "写真を読み直すか、別の見本モデルを選んでください。" : "無地の壁の前で、頭から靴まで写した全身写真を選んでください。");
      return;
    }
    // Show the person and the selected fabrics together; changing one garment
    // must not briefly replace the person's face and proportions with the stock body.
    mounted=WardrobeMesh.mount(canvas,WardrobeProfile.body(views),chosen,Object.fromEntries(textilePairs),d.angle,(a,p)=>{
      d.angle=a;d.pitch=p;stageReadout(r,a,p);
    },d.pitch);
    stageReadout(r,d.angle,d.pitch);
    r.querySelector(".wf-stage").setAttribute("aria-busy","false");
    if (!mounted) {
      unavailable(surface,"立体プレビューを表示できませんでした","画面を開き直して、もう一度お試しください。");
      return;
    }
    r.querySelector("[data-wf-model]").textContent=person ? person.label+'の見本 · '+count+'方向' : '写真 '+count+'方向から推定';
    r.querySelector("[data-wf-tip]").textContent=!person && count<viewPairs.length ? "一部の写真から輪郭を読み取れませんでした。無地の背景で全身が写った写真を選んでください。" : "写真から推定した着用イメージ。左右にドラッグで回転、上下で傾けられます。";
  }
  function outfitPicker(s) {
    const {ctx,d}=s;
    if (!ctx.items.length) {ctx.go("closet");return;}
    let category="", status="";
    const dlg=dialog("試着する服を選ぶ",'<div class="wf-filters"><label>種類<select data-wf-category><option value="">すべての種類</option>'+Object.entries(categories).map(([id,n])=>'<option value="'+id+'">'+n+'</option>').join("")+'</select></label><label>登録先<select data-wf-status><option value="">すべての服</option><option value="owned">持っている服</option><option value="wishlist">気になる服</option></select></label></div><div class="wf-pick-list"></div>');
    const result=dlg.querySelector(".wf-pick-list");
    function update() {
      const items=ctx.items.filter(i=>(!category || i.category===category)&&(!status || i.status===status));
      result.innerHTML=items.length ? items.map(i=>'<button type="button" class="wf-pick-piece" data-wf-item="'+esc(i.id)+'" aria-pressed="'+d.ids.includes(i.id)+'"><span class="wf-pick-thumb">'+picture(ctx,i)+(d.ids.includes(i.id)?'<b>'+icon("check")+'</b>':'')+'</span><strong>'+esc(i.name)+'</strong><small>'+categories[i.category]+(i.status==="wishlist"?' · 気になる服':'')+'</small></button>').join("") : '<p class="wf-muted">この条件の服はまだありません。</p>';
    }
    dlg.querySelector("[data-wf-category]").onchange=e=>{category=e.target.value;update();};
    dlg.querySelector("[data-wf-status]").onchange=e=>{status=e.target.value;update();};
    result.onclick=e=>{
      const b=e.target.closest("[data-wf-item]"), i=ctx.items.find(i=>i.id===b?.dataset.wfItem);
      if(!i)return;
      wear(d,i,ctx.items);dlg.close();mount(s.r,ctx);
      s.r.querySelector("[data-wf-add]")?.focus({preventScroll:true});
    };
    update();
  }
  function editPhotos(s) {
    const {ctx}=s;
    if(ctx.demo) {ctx.mine("studio");document.querySelector("[data-wf-photos]")?.click();return;}
    if(ctx.editable===false){ctx.notify("右上のペンで編集をオンにすると全身写真を登録できます。");return;}
    const dlg=dialog("全身写真を登録",'<p class="wf-guide">無地の壁の前で腕を少し開き、頭から靴まで写します。正面で体の幅、側面で厚みを推定します。</p><div class="wf-photo-grid"></div><p data-wf-error role="status"></p><footer><button type="button" class="wf-primary" data-wf-done>試着室に戻る</button></footer>');
    const grid=dlg.querySelector(".wf-photo-grid"), error=dlg.querySelector("[data-wf-error]");
    let busy=false;
    function slots() {
      grid.innerHTML=Object.entries(angles).map(([a,name])=>{
        const file=ctx.state.photos?.[a], src=photoSource(file);
        return '<div class="wf-slot"><div class="wf-slot-preview">'+(src?'<img src="'+esc(src)+'" alt="'+name+'の全身写真">':icon("body"))+'</div><strong>'+name+'</strong><label class="wf-upload">'+icon("photo")+(src?"変更":"写真を選ぶ")+'<input type="file" accept="image/*" aria-label="'+name+'の全身写真を選ぶ" data-wf-photo="'+a+'"></label>'+(src?DSUI.iconButton("trash", name+"の全身写真を外す", {data:{wfClear:a}}):'')+'</div>';
      }).join("");
    }
    function enable(on) {for (const el of dlg.querySelectorAll("input,button"))el.disabled=!on;}
    async function save(a,file) {
      if(busy)return;
      busy=true;enable(false);error.textContent=file?"写真を読み取っています…":"写真を外しています…";
      try {
        const photoData=file ? await WardrobeData.prepareImage(file) : "";
        let extracted=null;
        if(photoData) extracted=await WardrobeProfile.bodyPhoto(photoData);
        const previous=ctx.state.photos?.[a];
        const next=await ctx.save({action:"photo.set",angle:a,photoData});
        ctx.state=next;
        if(previous && previous!==next.photos[a]) photoCache.delete(previous);
        if(next.photos[a]) {
          if(photoCache.size>=16) photoCache.delete(photoCache.keys().next().value);
          photoCache.set(next.photos[a],Promise.resolve(extracted));
        }
        slots();
        error.textContent=photoData && !extracted ? "写真を保存しました。輪郭が見つからないため、背景のすっきりした全身写真に変更してください。" : angles[a]+(file?"の写真を保存しました。":"の写真を外しました。");
      } catch(e) {error.textContent=e.message || "写真を保存できませんでした。";}
      finally{busy=false;enable(true);}
    }
    grid.onchange=e=>{if(e.target.files?.[0])save(e.target.dataset.wfPhoto,e.target.files[0]);};
    grid.onclick=e=>{
      const b=e.target.closest("[data-wf-clear]");if(!b)return;
      DSUI.confirm(angles[b.dataset.wfClear]+"の写真を外しますか？",{ok:"外す",danger:true}).then(ok=>{if(ok)save(b.dataset.wfClear,null);});
    };
    dlg.addEventListener("cancel",e=>{if(busy)e.preventDefault();});
    dlg.querySelector("[data-wf-done]").onclick=()=>dlg.close();
    dlg.addEventListener("close",()=>{if(current===s)mount(s.r,ctx);},{once:true});
    slots();
  }
  function saveLook(s) {
    const {ctx,d}=s, items=selected(d,ctx.items);
    if(ctx.demo){ctx.mine("closet");return;}
    if(ctx.editable===false){ctx.notify("右上のペンで編集をオンにするとコーデを保存できます。");return;}
    if (!items.length) return;
    const existing=ctx.looks?.find(l=>l.id===d.lookId);
    const dlg=dialog(existing?"コーデを更新":"コーデを保存",'<div class="wf-contact">'+items.map(i=>'<span>'+picture(ctx,i)+'</span>').join("")+'</div><label class="wf-name">コーデの名前<input type="text" maxlength="80" placeholder="例　休日の散歩" value="'+esc(d.name)+'"></label><p data-wf-error role="alert"></p><footer>'+(existing?'<button type="button" data-wf-copy class="wf-secondary">別のコーデとして保存</button>':'')+'<button type="button" data-wf-submit class="wf-primary">'+(existing?"更新する":"保存する")+'</button></footer>');
    const input=dlg.querySelector("input"),submit=dlg.querySelector("[data-wf-submit]"),error=dlg.querySelector("[data-wf-error]");
    input.focus();
    let busy=false;
    const save=async(asCopy=false)=>{
      if(busy)return;
      if(!input.value.trim()){input.focus();error.textContent="コーデの名前を入力してください。";return;}
      busy=true;submit.disabled=true;
      const close=dlg.querySelector("[data-wf-close]");close.disabled=true;
      try {
        const command={action:"look.save",name:input.value.trim(),itemIds:items.map(i=>i.id)};
        if(existing && !asCopy)command.id=existing.id;
        const next=await ctx.save(command);
        ctx.state=next;
        d.lookId=((!asCopy && existing) || next.looks.find(l=>!ctx.looks.some(prev=>prev.id===l.id)))?.id || "";
        d.name=command.name;dlg.close();ctx.notify?.("コーデを保存しました");ctx.go("looks");
      } catch(e){error.textContent=e.message || "コーデを保存できませんでした。";}
      finally{busy=false;submit.disabled=false;close.disabled=false;}
    };
    submit.onclick=()=>save();
    const copy=dlg.querySelector("[data-wf-copy]");if(copy)copy.onclick=()=>save(true);
    input.onkeydown=e=>{if(e.key==="Enter" && !e.isComposing){e.preventDefault();save();}};
    dlg.addEventListener("cancel",e=>{if(busy)e.preventDefault();});
  }
  function finish(s) {
    const {ctx,d,person,photos}=s;
    WardrobeFinish.open({dialog,items:selected(d,ctx.items),demo:ctx.demo,person:person?preferredPerson:"own",
      thumb:item=>picture(ctx,item),bodies:Object.fromEntries(photos.map(p=>[p.angle,p.url]))});
  }
  function mount(r,ctx) {
    const {person,photos,photoSet}=modelSources(ctx);
    // Keep the preceding outfit visible while the new fabric is being prepared.
    const previousCanvas=current?.ctx===ctx && current.photoSet===photoSet && mounted ? r.querySelector("canvas") : null;
    disposeView();
    const d=drafts[ctx.demo?"demo":"mine"];
    if (!d.seeded) {
      d.seeded=true;
      if(ctx.demo && ctx.looks?.length)d.ids=ctx.looks[0].itemIds.slice();
    }
    if(pending?.kind==="wear") {
      const i=ctx.items.find(i=>i.id===pending.value.id);
      if(i) wear(d,i,ctx.items);
    } else if(pending?.kind==="look") {
      const look=ctx.looks.find(l=>l.id===pending.value.id);
      if(look){d.ids=look.itemIds.slice();d.name=look.name;d.lookId=look.id;}
    }
    pending=null;
    const items=selected(d,ctx.items);
    d.ids=items.map(i=>i.id);
    const photoCount=person ? 0 : photos.length;
    const count=items.length, surface={r,ctx,d,person,photos,photoSet};current=surface;
    const refs=photos.map(({label,rotation,url})=>'<button type="button" data-wf-view="'+rotation+'" aria-label="'+label+'から見る" title="'+label+'から見る"><img src="'+esc(url)+'" alt=""><span>'+label+'</span></button>').join("");
    const row=i=>'<li><span class="wf-piece-thumb">'+picture(ctx,i)+'</span><div><small>'+categories[i.category]+(i.status==="wishlist"?' · 気になる服':'')+'</small><strong>'+esc(i.name)+'</strong></div><button type="button" class="wf-remove" data-wf-remove="'+esc(i.id)+'" aria-label="'+esc(i.name)+'を脱ぐ" title="脱ぐ">'+icon("close")+'</button></li>';
    r.innerHTML='<section class="wf-studio"><header class="wf-heading"><h2>試着室</h2>'+(person?personSwitch(ctx):'')+'<button type="button" class="wf-outline" data-wf-photos>'+icon("body")+(ctx.demo?"自分の写真で試す":"全身写真"+(photoCount?" · "+photoCount:"を登録"))+'</button></header>'+
      '<div class="wf-layout"><section class="wf-stage-panel" aria-label="着用プレビュー"><div class="wf-stage" aria-busy="true"><div class="wf-stage-head"><span class="wf-indicator"></span><span role="status" data-wf-model>'+(person?person.label+'の見本を読み込み中…':'全身写真を読み込み中…')+'</span></div><span class="wf-stage-id">360°</span>'+
      (previousCanvas?'':'<div class="wf-wait">'+DSUI.loading("area","")+'</div>')+
      '<canvas tabindex="0" role="slider" aria-label="立体モデルの向き。左右キーで回転、上下キーで視点を傾ける" aria-valuemin="0" aria-valuemax="359" aria-valuenow="'+d.angle+'">立体モデルのプレビュー</canvas>'+(refs?'<div class="wf-refs" role="group" aria-label="'+(person?person.label+'の見本写真':'自分の全身写真')+'の向きで見る">'+refs+'</div>':'')+'<div class="wf-stage-message" hidden><strong></strong><p></p><button type="button" data-wf-retry></button></div><div class="wf-stage-label"><span data-wf-side></span><b data-wf-degree></b><span data-wf-pitch></span></div></div>'+
      '<div class="wf-turn"><button type="button" data-wf-play aria-label="自動で回す" title="自動で回す" aria-pressed="false">'+icon("play")+'</button><button type="button" data-wf-step="-15" aria-label="左へ15度回す">'+icon("left")+'</button><input type="range" min="0" max="359" step="1" data-wf-range aria-label="モデルの回転角度"><button type="button" data-wf-step="15" aria-label="右へ15度回す">'+icon("right")+'</button></div>'+
      '<p class="wf-tip" data-wf-tip>左右にドラッグで回転、上下にドラッグで見下ろし・見上げ。</p></section>'+
      '<aside class="wf-outfit"><header><div><h3>着せている服</h3></div><b>'+count+'<small>点</small></b></header>'+
      (count?'<ul class="wf-pieces">'+items.map(row).join("")+'</ul>':'<div class="wf-rack-empty">'+icon("hanger")+'<strong>最初の一着を選ぶ</strong><small>手持ちの服と気になる服を一緒に試せます。</small></div>')+
      '<button type="button" class="wf-add" data-wf-add>'+icon("plus")+(ctx.items.length?"服を選ぶ":"クローゼットに服を登録")+'</button><div class="wf-save-area">'+
      (count?'<div class="wf-palette" aria-label="組み合わせの配色">'+items.map(i=>'<i title="'+esc(i.name)+'" style="background:'+(/^#[0-9a-f]{6}$/i.test(i.color)?i.color:"#b7b3a8")+'"></i>').join("")+'</div>':'')+
      '<button type="button" data-wf-save class="wf-primary" '+(!count&&!ctx.demo?'disabled':'')+'>'+icon("bookmark")+(ctx.demo?"自分の服で作る":ctx.looks.some(l=>l.id===d.lookId)?"コーデを更新":"コーデを保存")+'</button><button type="button" data-wf-finish class="wf-outline" '+(count?'':'disabled')+'>'+icon("sparkle")+'<span>写真で仕上げる</span></button></div></aside></div></section>';
    const studio=r.querySelector(".wf-studio");
    if(previousCanvas) studio.querySelector("canvas").replaceWith(previousCanvas);
    stageReadout(r,d.angle,d.pitch);
    function turn(degrees) {
      if(mounted){mounted.turn(degrees);return;}
      d.angle=((degrees%360)+360)%360;stageReadout(r,d.angle,d.pitch);
    }
    studio.onclick=e=>{
      const b=e.target.closest("button");if(!b)return;
      if(b.hasAttribute("data-wf-person")){
        const id=b.dataset.wfPerson;
        if(!person || id===preferredPerson || !Object.hasOwn(models,id))return;
        preferredPerson=id;
        try{localStorage.setItem(preferenceKey,id);}catch{}
        mount(r,ctx);
        r.querySelector('[data-wf-person="'+id+'"]')?.focus({preventScroll:true});
        return;
      }
      if(b.hasAttribute("data-wf-retry")){
        if(person){photos.forEach(p=>photoCache.delete(p.key));mount(r,ctx);}
        else editPhotos(surface);
        return;
      }
      if(b.hasAttribute("data-wf-add"))outfitPicker(surface);
      if(b.hasAttribute("data-wf-photos"))editPhotos(surface);
      if(b.hasAttribute("data-wf-save"))saveLook(surface);
      if(b.hasAttribute("data-wf-finish"))finish(surface);
      if(b.hasAttribute("data-wf-view"))turn(Number(b.dataset.wfView));
      if(b.hasAttribute("data-wf-step"))turn(d.angle+Number(b.dataset.wfStep));
      if(b.hasAttribute("data-wf-play")){mounted?.play(!mounted.isPlaying());stageReadout(r,d.angle,d.pitch);}
      if(b.hasAttribute("data-wf-remove")){
        d.ids=d.ids.filter(id=>id!==b.dataset.wfRemove);mount(r,ctx);
        r.querySelector("[data-wf-add]")?.focus({preventScroll:true});
      }
    };
    studio.querySelector("[data-wf-range]").oninput=e=>turn(+e.target.value);
    WardrobeFinish.resume();
    model(surface).catch(()=>unavailable(surface,"試着を準備できませんでした","写真と服を読み直して、もう一度お試しください。"));
  }
  return {mount, destroy:disposeView, wear(item){pending={kind:"wear",value:item};},openLook(look){pending={kind:"look",value:look};}};
})();
