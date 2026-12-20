/* 日付ごとの写真帳。画像は見えているサムネイルと、開いている一枚だけ取得する。 */
window.TravelAlbum = (() => {
  "use strict";
  const { esc } = DSUI;   // エスケープ・日付は部品（DSUI）から
  const lists = new Map(), thumbs = new Map();
  let active = null;
  const action = (key, text, cls="") => '<button type="button" class="tr-btn '+cls+'" data-al="'+key+'">'+esc(text)+'</button>';
  const dateText = v => v ? new Intl.DateTimeFormat(TravelModel.locale(), {year:"numeric",month:"long",day:"numeric",weekday:"short"})
    .format(new Date(v+"T12:00:00")) : tr("撮影日未入力");
  const query = (trip, id) => new URLSearchParams(id ? {trip,id} : {trip}).toString();
  const imageUrl = value => typeof value === "string" && value.startsWith("data:image/jpeg;base64,") ? value : "";
  const alive = view => active === view && view.section.isConnected;
  const photoSizes = [{maxEdge:1800,maxLength:122880},{maxEdge:720,maxLength:48000}];

  function render(trip) {
    if (!trip.id) return "";
    return '<section class="tr-album" data-album-trip="'+esc(trip.id)+'"><div class="tr-section-head"><div><h2 tabindex="-1">'+tr("旅のアルバム")+'</h2><p data-al-count></p></div><div class="tr-actions"></div></div>'+
      '<div data-al-body aria-live="polite">'+DSUI.loading("photos", tr("写真を読み込み中…"))+'</div></section>';
  }

  function loadList(owner, force=false) {
    const stored=lists.get(owner);
    if (!force && stored && (stored.pending || Date.now()-stored.at<12000)) return stored.promise;
    const entry={at:Date.now(),pending:true};
    entry.promise=apiGet("/api/travel-album?"+query(owner)).then(result=>result.photos).catch(error=>{
      if(lists.get(owner)===entry)lists.delete(owner);
      throw error;
    }).finally(()=>{entry.pending=false;});
    lists.set(owner,entry);
    if(lists.size>16)lists.delete(lists.keys().next().value);
    return entry.promise;
  }

  function thumbnails(view) {
    const targets=[...view.body.querySelectorAll("[data-al-thumb]")];
    const getThumb=async img=>{
      const key=view.owner+"/"+img.dataset.alThumb+"/"+img.dataset.version;
      try {
        let lookup=thumbs.get(key);
        if(!lookup){
          lookup=apiGet("/api/travel-album-thumb?"+query(view.owner,img.dataset.alThumb)).then(r=>imageUrl(r.image));
          thumbs.set(key,lookup);
          if (thumbs.size>160)thumbs.delete(thumbs.keys().next().value);
        }
        const image=await lookup;
        if(image && img.isConnected) img.src=image;
      } catch {thumbs.delete(key); if(img.isConnected)img.alt=tr("サムネイルを読み込めません。押すと写真を開きます。");}
    };
    view.observer?.disconnect();
    if(!targets.length)return;
    if(!window.IntersectionObserver){targets.forEach(getThumb);return;}
    view.observer=new IntersectionObserver(entries=>{
      for(const entry of entries)if(entry.isIntersecting){view.observer.unobserve(entry.target);getThumb(entry.target);}
    },{rootMargin:"180px"});
    targets.forEach(img=>view.observer.observe(img));
  }

  const itemOf = (trip,row) => row.item ? trip?.items?.find(i => i.id === row.item) : null;
  // 写真の見出し。予定に結びついていれば予定名、無ければ撮影場所。
  const where = (trip,row) => itemOf(trip,row)?.name || row.place || "";
  function card(row,n,trip) {
    const spot=where(trip,row);
    return '<button type="button" class="tr-al-card" data-al-open="'+esc(row.id)+'" aria-label="'+esc([dateText(row.date),row.time,spot,row.note||tr("写真 {0}", {0: n})].filter(Boolean).join(tr("、")))+'">'+
      '<span class="tr-al-picture"><img alt="" decoding="async" data-al-thumb="'+esc(row.id)+'" data-version="'+row.revision+'">'+(row.time?'<time>'+esc(row.time)+'</time>':'')+'</span>'+
      (spot||row.note?'<span class="tr-al-caption">'+(spot?'<strong>'+TravelModel.icon(itemOf(trip,row)?.kind||"pin")+esc(spot)+'</strong>':'')+
      (row.note?'<span>'+esc(row.note)+'</span>':'')+'</span>':'')+'</button>';
  }

  function paint(view,rows) {
    if(!alive(view))return;
    view.rows=rows;
    view.section.querySelector("[data-al-count]").textContent=rows.length ? tr("{0}枚の写真", {0: rows.length, count: rows.length}) : "";
    if(!rows.length){
      view.body.innerHTML=DSUI.empty({icon:TravelModel.icon("camera"),title:tr("旅の写真を残そう"),
        body:view.editable?tr("風景や食事の写真に、場所やひとことを添えられます。"):tr("この旅行にはまだ写真がありません。")});
      return;
    }
    const groups=new Map();
    for(const row of rows){if(!groups.has(row.date))groups.set(row.date,[]);groups.get(row.date).push(row);}
    let n=0;
    const nth=day=>{const k=TravelPhotoMeta.dayOf(view.trip,day);return k>=1&&k<=(view.trip?.days||0)?TravelModel.text.day(k)+" · ":"";};
    view.body.innerHTML='<div class="tr-al-days">'+[...groups].map(([day,group])=>'<section class="tr-al-day" data-size="'+Math.min(group.length,3)+'"><header><h3>'+esc(nth(day)+dateText(day))+
      '</h3><small>'+TravelModel.word("{0}枚", {0: group.length, count: group.length})+'</small></header><div class="tr-al-grid">'+group.map(row=>card(row,++n,view.trip)).join("")+'</div></section>').join("")+'</div>';
    thumbnails(view);
  }

  async function refresh(view,force=false) {
    const ticket=++view.ticket;
    try {
      const rows=await loadList(view.owner,force);
      if(ticket===view.ticket)paint(view,rows);
      return rows;
    } catch(error){
      if(alive(view)&&ticket===view.ticket)view.body.innerHTML='<p role="alert">'+esc(error.message)+' '+action("refresh",tr("もう一度読み込む"))+'</p>';
      return [];
    }
  }

  function changed(owner) {
    lists.delete(owner);
    window.dispatchEvent(new CustomEvent("travel-album-change",{detail:{trip:owner}}));
    return alive(active||{}) && active.owner===owner ? refresh(active,true) : loadList(owner,true).catch(()=>[]);
  }

  function fields(row,trip,adding=false) {
    const items=(trip?.items||[]).filter(i=>i.day>0).sort((a,b)=>a.day-b.day||(a.time||"99").localeCompare(b.time||"99"));
    const choice=(value,label,on)=>'<option value="'+esc(value)+'"'+(on?' selected':'')+'>'+esc(label)+'</option>';
    return '<label><span>'+tr("撮影日")+'</span><input name="date" type="date" value="'+esc(row.date||"")+'"></label>'+
      (adding?'':'<label><span>'+tr("撮影時刻")+'</span><input name="time" type="time" value="'+esc(row.time||"")+'"></label>')+
      '<label class="wide"><span>'+tr("旅程の予定")+'</span><select name="item">'+(adding?choice("auto",tr("撮影日時・位置から自動で選ぶ"),true):'')+choice("",tr("（結びつけない）"),!adding&&!row.item)+
      items.map(i=>choice(i.id,TravelModel.text.day(i.day)+" "+(i.time?i.time+" ":"")+i.name,!adding&&row.item===i.id)).join("")+'</select></label>'+
      '<label><span>'+tr("撮影場所")+'</span><input name="place" maxlength="240" placeholder="'+tr("例　港の遊歩道")+'" value="'+esc(row.place||"")+'"></label>'+
      '<label class="wide"><span>'+TravelModel.word("ひとこと")+'</span><textarea name="note" maxlength="2000" rows="3" placeholder="'+tr("旅の途中で覚えておきたいこと")+'">'+esc(row.note||"")+'</textarea></label>';
  }

  function add(view) {
    const owner=view.owner;
    let pending=[], completed=0;
    let input, status;
    const dialog=TravelForms.modal({
      title:tr("アルバムに写真を追加"),accept:tr("写真を保存"),
      fields:'<label class="wide tr-al-files"><span>'+tr("写真を選ぶ（複数選択可）")+'</span><input type="file" multiple accept="'+TravelPhotos.fileTypes+'" data-al-files required></label>'+
        '<p class="wide tr-al-progress" aria-live="polite" data-al-progress></p>'+fields({},view.trip,true),
      hint:tr("撮影日・場所・ひとことは選んだ写真に共通です。撮影日が空欄なら写真に記録された日時を使います。保存後は一枚ずつ編集できます。"),
      onSave:async values=>{
        if(!pending.length)throw Error(tr("追加する写真を選んでください。"));
        const failures=[];
        const controls=[...dialog.querySelectorAll("input,textarea")];
        controls.forEach(el=>el.disabled=true);
        try{
          for(const [n,entry] of pending.entries()){
            status.textContent=tr("{0} / {1} 枚を保存中　{2}", {0: n+1, 1: pending.length, 2: entry.file.name});
            try {
              const [image,thumbnail]=await TravelPhotos.resizeJPEG(entry.file,photoSizes);
              const meta=await entry.meta, date=values.date||meta.date||"", time=meta.time||"";
              const item=values.item==="auto"?TravelPhotoMeta.match(view.trip,{...meta,date,time}):values.item;
              await api("/api/travel-album-save",{trip:owner,id:entry.id,expected:0,photo:{...values,date,time,item,image,thumbnail}});
              completed++;
            }catch(error){failures.push({...entry,reason:error.message});}
          }
          pending=failures;
          await changed(owner);
          if(failures.length){
            status.textContent=tr("{0}枚を保存しました。", {0: completed});
            throw Error(tr("未保存 {0}枚。{1}。再度保存すると未保存分を試します。", {0: failures.length, 1: failures.slice(0,3).map(e=>e.file.name+tr("（{0}）", {0: e.reason})).join(tr("、"))}));
          }
          DSUI.toast(tr("{0}枚の写真を保存しました", {0: completed, count: completed}));
        }finally{controls.forEach(el=>el.disabled=false);}
      }
    });
    if(!dialog)return;
    input=dialog.querySelector("[data-al-files]"); status=dialog.querySelector("[data-al-progress]");
    input.onchange=async()=>{
      const chosen=pending=Array.from(input.files,file=>({file,id:crypto.randomUUID(),meta:TravelPhotoMeta.read(file).catch(()=>({}))}));
      status.textContent=chosen.length?tr("{0}枚を選択中", {0: chosen.length}):"";
      const metas=await Promise.all(chosen.map(e=>e.meta));
      if(pending!==chosen||!chosen.length)return;
      const dated=metas.filter(m=>m.date).length, linked=metas.filter(m=>TravelPhotoMeta.match(view.trip,m)).length;
      status.textContent=tr("{0}枚を選択中", {0: chosen.length})+(dated?tr(" ・ 撮影日時あり {0}枚", {0: dated})+(linked?tr("（予定に結びつく {0}枚）", {0: linked}):""):"");
    };
  }

  function viewer(view, firstId) {
    const owner=view.owner, opener=document.activeElement;
    let rows=view.rows, cursor=rows.findIndex(row=>row.id===firstId), generation=0, ready=false;
    if(cursor<0)return;
    const dlg=document.createElement("dialog");
    dlg.className="tr-al-viewer";
    dlg.setAttribute("aria-label",tr("アルバムの写真"));
    dlg.innerHTML='<div class="tr-al-view-head"><span data-al-number></span><button type="button" data-al="close" aria-label="'+tr("写真を閉じる")+'">×</button></div>'+
      '<div class="tr-al-stage"><button type="button" data-al="prev" aria-label="'+tr("前の写真")+'">‹</button><div class="tr-al-slide"></div><button type="button" data-al="next" aria-label="'+tr("次の写真")+'">›</button></div>'+
      '<div class="tr-al-details"><div><small data-al-date></small><h3 data-al-place></h3><p data-al-note></p></div>'+
      '<div class="tr-actions">'+action("plan",tr("旅程で見る"),"tr-text")+(view.editable?action("edit",tr("写真を編集")):"")+'</div></div>';
    document.body.append(dlg);
    const get=s=>dlg.querySelector(s);
    const stage=get(".tr-al-slide");
    function close(){if(dlg.open)dlg.close();}
    dlg.addEventListener("close",()=>{
      generation++;dlg.remove();window.removeEventListener("hashchange",close);
      if(opener?.isConnected)opener.focus({preventScroll:true});
    },{once:true});
    window.addEventListener("hashchange",close);
    async function display(){
      const row=rows[cursor], tick=++generation;
      ready=false;
      get("[data-al-number]").textContent=(cursor+1)+" / "+rows.length;
      const previous=get('[data-al="prev"]'), next=get('[data-al="next"]'), focus=document.activeElement;
      previous.disabled=cursor===0;
      next.disabled=cursor===rows.length-1;
      // 端で押した矢印が無効になるとフォーカスが本文へ戻る。使える矢印に渡して矢印キーを継続する。
      if ((focus===previous || focus===next) && focus.disabled) {
        (previous.disabled ? next.disabled ? get('[data-al="close"]') : next : previous).focus({preventScroll:true});
      }
      describe(row);
      if(view.editable)get('[data-al="edit"]').disabled=true;
      stage.innerHTML=DSUI.loading("area", tr("写真を読み込み中…"));
      try{
        const {photo,revision}=await apiGet("/api/travel-album-photo?"+query(owner,row.id));
        if(tick!==generation || !dlg.open)return;
        const img=document.createElement("img");
        img.alt=photo.note||photo.place||tr("{0}の写真", {0: dateText(photo.date)});img.src=imageUrl(photo.image);
        stage.replaceChildren(img);
        rows[cursor]={...row,revision,date:photo.date,time:photo.time||"",item:photo.item||"",place:photo.place,note:photo.note};
        describe(rows[cursor]);
        ready=true;if(view.editable)get('[data-al="edit"]').disabled=false;
      }catch(error){if(tick===generation&&dlg.open)stage.innerHTML='<div role="alert">'+esc(error.message)+' '+action("retry",tr("再読み込み"))+'</div>';}
    }
    function describe(row){
      const item=itemOf(view.trip,row), k=TravelPhotoMeta.dayOf(view.trip,row.date);
      get("[data-al-date]").textContent=[k>=1&&k<=(view.trip?.days||0)?TravelModel.text.day(k):"",dateText(row.date),row.time].filter(Boolean).join("　");
      get("[data-al-place]").textContent=[item?.name,row.place&&row.place!==item?.name?row.place:""].filter(Boolean).join("　/　");
      get("[data-al-note]").textContent=row.note;
      get('[data-al="plan"]').hidden=!item||!(item.day>0);
    }
    const step=n=>{const next=cursor+n;if(next>=0&&next<rows.length){cursor=next;display();}};
    function editPhoto(){
      const row=rows[cursor];
      TravelForms.modal({
        title:tr("写真の記録を編集"),fields:fields(row,view.trip),accept:tr("変更を保存"),
        onSave:async values=>{
          await api("/api/travel-album-save",{trip:owner,id:row.id,expected:row.revision,photo:values});
          rows=await changed(owner);cursor=rows.findIndex(r=>r.id===row.id);if(cursor<0)close();else display();
        },
        onRemove:async()=>{
          await api("/api/travel-album-delete",{trip:owner,id:row.id,expected:row.revision});
          rows=await changed(owner);if(!rows.length){close();return;}cursor=Math.min(cursor,rows.length-1);display();
        }
      });
    }
    dlg.onclick=e=>{
      const key=e.target.closest("button")?.dataset.al;
      if(key==="close")close();else if(key==="next")step(1);else if(key==="prev")step(-1);
      else if(key==="retry")display();else if(key==="edit"&&ready)editPhoto();
      else if(key==="plan"){const item=itemOf(view.trip,rows[cursor]);close();if(item)window.dispatchEvent(new CustomEvent("travel-show-item",{detail:{trip:owner,item:item.id,day:item.day}}));}
    };
    dlg.onkeydown=e=>{if(e.key==="ArrowLeft"||e.key==="ArrowRight"){e.preventDefault();step(e.key==="ArrowLeft"?-1:1);}};
    dlg.showModal();display();
  }

  function bind(root,trip,{editable=false}={}) {
    const section=root.querySelector("[data-album-trip]");
    if(!section||section.dataset.albumTrip!==trip.id)return;
    active?.observer?.disconnect();
    const view={section,owner:trip.id,trip,body:section.querySelector("[data-al-body]"),rows:[],ticket:0,editable};
    active=view;
    section.querySelector(".tr-actions").innerHTML=action("refresh",TravelModel.word("更新"),"tr-text")+(editable?action("add",tr("写真を追加"),"tr-primary"):"");
    section.onclick=e=>{
      const target=e.target.closest("button");if(!target)return;
      if(target.dataset.alOpen)viewer(view,target.dataset.alOpen);
      else if(target.dataset.al==="refresh")refresh(view,true);
      else if(target.dataset.al==="add"&&editable)add(view);
    };
    refresh(view);
  }
  // 旅程の各予定の下に、その予定で撮った写真を小さく並べる。押すとアルバムと同じ画面で開く。
  const STRIP=4;
  async function bindStrips(root,trip,{editable=false}={}) {
    const holders=[...root.querySelectorAll("[data-al-item]")];
    if(!trip?.id||!holders.length)return;
    let rows;
    try{rows=await loadList(trip.id);}catch{return;}
    if(!holders[0].isConnected)return;
    const view={owner:trip.id,trip,rows,editable,body:root,ticket:0};
    for(const holder of holders){
      const mine=rows.filter(r=>r.item===holder.dataset.alItem);
      if(!mine.length){holder.hidden=true;continue;}
      holder.hidden=false;
      holder.innerHTML=mine.slice(0,STRIP).map((r,n)=>'<button type="button" data-al-strip="'+esc(r.id)+'" aria-label="'+esc([r.time,r.note||tr("写真 {0}", {0: n+1})].filter(Boolean).join(tr("、")))+'"><img alt="" decoding="async" data-al-thumb="'+esc(r.id)+'" data-version="'+r.revision+'">'+
        (n===STRIP-1&&mine.length>STRIP?'<span>+'+(mine.length-STRIP)+'</span>':'')+'</button>').join("");
      holder.onclick=e=>{const b=e.target.closest("[data-al-strip]");if(b){view.rows=rows;viewer(view,b.dataset.alStrip);}};
    }
    thumbnails(view);
  }
  return {render,bind,bindStrips};
})();
