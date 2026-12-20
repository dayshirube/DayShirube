(() => {
  "use strict";
  const { esc } = DSUI;   // エスケープ・日付は部品（DSUI）から
  const page="travel-planner", M=TravelModel, F=TravelForms;
  const sections={plan:["list","旅程"],prep:["bag","準備"],map:["map","地図"],budget:["wallet","費用・為替"],guide:["compass","現地ガイド"],book:["book","しおり"],album:["camera","アルバム"]};
  let list=[], focus=null, trip=null, revision=0, tab="plan", tabItems=[], day=1,  loaded=false, busy=false, error="", sequence=0;
  let previewSource = null;
  const tabMemory = new Map();
  const storageKey="travel-planner-location";
  const repaint=()=>{if(route()===page) render(false);};
  const icon=M.icon;
  const act=(key,label,ic,cls="",value="")=>'<button type="button" class="tr-btn '+cls+'" data-tr="'+key+'" data-value="'+esc(value)+'">'+(ic?icon(ic):"")+esc(label)+'</button>';
  const remember=()=>sessionStorage.setItem(storageKey,JSON.stringify({id:trip?.id||"",preview:trip?.cover||"",tab,day}));
  const actionEdit=()=>EDIT?"":tr("右上のペンで編集モードをオンにすると保存できます。");
  const title=(s)=>'<h2 tabindex="-1">'+esc(s)+'</h2>';
  const intro=(heading,right="")=>'<div class="tr-section-head">'+title(heading)+right+'</div>';
  const knownCovers = new Map();
  const savedEdit=()=>!!trip?.id&&EDIT;
  const cityImage=(d,cl="")=>d?'<img class="tr-photo '+cl+'" src="'+esc(d.url||M.asset(d))+'" alt="'+esc(d.alt||d.name)+'">':"";
  const alertBox=()=>error?'<div role="alert" class="tr-alert">'+esc(error)+act("reload",tr("読み直す"))+'</div>':"";
  function credits() {
    return '<details class="tr-credits"><summary>'+tr("写真の出典")+'</summary>'+TravelDestinations.map(d=>'<p><strong>'+esc(d.name)+'</strong> '+M.photoCredit(d,true)+'</p>').join("")+'</details>';
  }
  function home() {
    return '<div class="tr-home"><header class="tr-mast"><div class="tr-actions">'+TravelSplit.groupLink()+act("consult",tr("AIと相談"),"spark")+act("new",tr("新しい旅"),"plus","tr-primary")+'</div></header>'+
      TravelToday.card(focus)+TravelLibrary.gallery(TravelIdeas.shown())+TravelLibrary.shelf(list,loaded,knownCovers)+credits()+'</div>';
  }
  async function load(restore=false) {
    const seq=++sequence;
    try {
      const latest=await api("/api/travel-list");
      if(seq!==sequence)return;
      list=latest.trips; loaded=true; error="";
      if(!trip)TravelIdeas.load(repaint);
      const focusId=TravelToday.pick(list);
      focus=focusId?(focus?.id===focusId&&focus.revision===list.find(x=>x.id===focusId).revision?focus:await loadFocus(focusId)):null;
      if(seq!==sequence)return;
      if (!trip) TravelLibrary.invalidate();
      let target=trip?.id;
      if(restore&&!trip) {
        let previous={}; try{previous=JSON.parse(sessionStorage.getItem(storageKey)||"{}");}catch{}
        target=previous.id;
        const city = previous.preview && !target && M.dest(previous.preview);
        if (city) showSample(city);
        if(trip||target){tab=sections[previous.tab]&&(previous.tab!=="album"||target)?previous.tab:"plan";day=Math.max(1,Number(previous.day)||1);}
      }
      if(target){
        const result=await api("/api/travel-load?"+new URLSearchParams({id:target}));
        if(seq!==sequence)return;
        trip=M.withPlaceDetails(result.trip);if(trip.photo)knownCovers.set(trip.id,{...M.photo(trip),revision:result.revision});revision=result.revision;day=Math.min(day,trip.days);
      }
    }catch(e){if(seq===sequence){error=e.message;loaded=true;}}
    if(seq===sequence)repaint();
  }
  async function loadFocus(id) {
    try { const r=await api("/api/travel-load?"+new URLSearchParams({id})); return {...M.withPlaceDetails(r.trip),revision:r.revision}; }
    catch { return null; }
  }
  // 旅行中に開いたら、今日の日を最初に出す。
  const startDay=t=>{const p=M.phase(t);return p.state==="during"?p.day:1;};
  async function save(next,expected=revision) {
    if(busy)throw Error(tr("別の変更を保存しています。"));
    if(!EDIT)throw Error(actionEdit());
    const initial=expected===0;
    if(!initial&&next.id!==trip?.id)throw Error(tr("編集中の旅が切り替わりました。"));
    const record=next;
    busy=true;
    try{
      const result=await api("/api/travel-save",{trip:record,expected});
      ++sequence;
      trip=result.trip;revision=result.revision;error="";day=Math.min(day,trip.days);
      if(trip.photo)knownCovers.set(trip.id,{...M.photo(trip),revision:result.revision});else knownCovers.delete(trip.id);
      list=[{id:trip.id,title:trip.title,destination:trip.destination,days:trip.days,start:trip.start,cover:trip.cover,hasPhoto:!!trip.photo,collection:trip.collection,revision},...list.filter(x=>x.id!==trip.id)];loaded=true;
      if(focus?.id===trip.id)focus={...trip,revision};
      if(initial){tab="plan";day=startDay(trip);}
      remember();repaint();
      return trip;
    }catch(e){error=e.message;repaint();throw e;}
    finally{busy=false;}
  }
  function tripDialog(t,creating) {
    const expected=creating?0:revision, id=creating?crypto.randomUUID():t.id;
    F.trip(t,next=>save({...next,id},expected),creating);
  }
  function showSample(city) {
    previewSource = city;
    trip = M.template(city);
  }
  function openTemplate(id){
    ++sequence;showSample(M.dest(id));revision=0;tab="plan";day=1;error="";remember();repaint();window.scrollTo(0,0);
  }
  async function openTrip(id, openTab="plan"){
    const seq=++sequence;
    const data=await api("/api/travel-load?"+new URLSearchParams({id}));
    if(seq!==sequence)return;
    trip=M.withPlaceDetails(data.trip);if(trip.photo)knownCovers.set(trip.id,{...M.photo(trip),revision:data.revision});revision=data.revision;tab=openTab;day=startDay(trip);error="";TravelCosts.reset();remember();repaint();window.scrollTo(0,0);
  }
  function editTrip(action) {
    if (!SERVED) { DSUI.toast(tr("編集サーバーで旅のしおりを開いてください。")); return; }
    if (!EDIT) {
      toast(actionEdit(),"warn",{label:tr("編集モードにする"),run:()=>{
        if (route()!==page) return;
        sessionStorage.setItem(storageKey+"-edit",JSON.stringify({action,id:trip?.id||"",cover:trip?.cover||""}));
        document.querySelector("#editBtn")?.click();
      }});
      return;
    }
    tripDialog(action==="new" ? M.template(null) : trip,action!=="settings");
  }
  function resumeEdit() {
    const saved=sessionStorage.getItem(storageKey+"-edit");
    if (!saved || !EDIT || route()!==page || error) return;
    sessionStorage.removeItem(storageKey+"-edit");
    let pending;
    try { pending=JSON.parse(saved); } catch { return; }
    if (pending.action==="new" || (pending.id===(trip?.id||"")&&pending.cover===trip?.cover&&["settings","create"].includes(pending.action))) editTrip(pending.action);
  }
  function header(t) {
    const d=M.dest(t.cover), photo=M.photo(t);
    tabItems=Object.entries(sections).filter(([key])=>!["album","prep"].includes(key) || t.id).map(([value,[ic,label]])=>({value,label:tr(label),icon:icon(ic)}));
    return '<header class="tr-trip-top"><button type="button" class="tr-back" data-tr="home">'+icon("back")+tr("旅の一覧")+'</button><div class="tr-actions">'+act("consult",tr("AIと相談"),"spark")+(t.id?act("settings",tr("基本情報"),"edit"):act("create",tr("この見本で旅をつくる"),"plus","tr-primary"))+'</div></header>'+
      '<div class="tr-trip-banner '+(photo?"":"generic")+'">'+cityImage(photo)+'<span class="tr-shade"></span><div class="tr-banner-content"><span class="tr-country">'+icon("pin")+esc([d&&TravelDestinations.same(d.name,t.destination)?d.country:"",t.destination||tr("行き先未定")].filter(Boolean).join(" / "))+(t.id?"":"　"+tr("・　旅の見本"))+'</span><h1>'+esc(t.title)+'</h1><div class="tr-trip-meta"><span>'+icon("calendar")+esc(t.start||tr("出発日未定"))+'</span><span>'+M.text.days(t.days)+'</span><span>'+icon("people")+M.text.people(t.travelers)+'</span><span>'+esc(t.currency)+'</span></div></div>'+
      (savedEdit()?'<button type="button" class="tr-cover-edit" data-tr="photo">'+icon('edit')+tr("表紙の写真")+'</button>':'')+(photo?'<div class="tr-banner-credit">'+M.photoCredit(photo)+'</div>':'')+'</div>'+
      '<nav data-tr-tabs aria-label="'+tr("旅行のページ")+'"></nav>';   // 部品のタブ（アイコンつき）。描いたあと VIEW_AFTER でつける
  }
  function dayPicker(t) {
    const now=M.phase(t), isToday=n=>now.state==="during"&&now.day===n;
    if(t.days>14) return '<label class="tr-day-select">'+tr("表示する日")+' <select data-tr-day>'+M.dayList(t).map(n=>'<option value="'+n+'"'+(n===day?' selected':'')+'>'+M.text.day(n)+' '+esc(M.dayName(t,n))+(isToday(n)?' '+tr("今日"):'')+'</option>').join("")+'</select></label>';
    return '<div class="tr-days" aria-label="'+tr("表示する日")+'">'+M.dayList(t).map(n=>'<button data-tr="day" data-value="'+n+'" aria-pressed="'+(day===n)+'"'+(isToday(n)?' data-today="true"':'')+'>'+M.text.day(n)+(t.start?' <small>'+esc(isToday(n)?tr("今日"):M.dayName(t,n))+'</small>':'')+'</button>').join("")+'</div>';
  }
  function bookingChip(i){
    if(i.booking==="booked")return '<span class="tr-chip" data-state="booked">'+icon("ticket")+esc(i.bookingRef?tr("予約済み {0}", {0: i.bookingRef}):tr("予約済み"))+'</span>';
    return i.booking==="needed"?'<span class="tr-chip" data-state="needed">'+icon("ticket")+tr("未予約")+'</span>':'';
  }
  // 前の予定からの移動と空き時間。予定と予定の間に1行で出す。
  function leg(row){
    const text=TravelFlow.legText(row.leg), spare=row.leg?.spare;
    if(!text&&!spare)return "";
    return '<div class="tr-leg"><span></span><span class="tr-leg-dot">'+icon(row.leg?.minutes!=null?"move":"pin")+'</span><p>'+(text?'<span'+(row.leg?.minutes==null?' class="tr-muted"':'')+'>'+esc(text)+'</span>':'')+(spare?'<span class="tr-chip">'+esc(tr("空き {0}", {0: TravelFlow.duration(spare)}))+'</span>':'')+'</p></div>';
  }
  function entry(i,t,candidate=false,state="",warn=[]){
    return '<div class="tr-entry '+(candidate?'candidate':'')+'"'+(state?' data-now="'+state+'"':'')+'><div class="tr-time">'+(candidate?'':esc(i.time||tr("未定"))+(i.end?'<span>–'+esc(i.end)+'</span>':''))+(state==="next"?'<b>'+tr("次")+'</b>':'')+'</div><span class="tr-type-icon" data-kind="'+i.kind+'">'+icon(i.kind)+'</span><div class="tr-stop"><small>'+esc([M.kinds[i.kind],i.mode,i.place].filter(Boolean).join(" · "))+'</small><h4>'+esc(i.name)+'</h4>'+(i.note?'<p>'+esc(i.note)+'</p>':'')+(warn.length?'<ul class="tr-warn" aria-label="'+tr("確認したいこと")+'">'+warn.map(w=>'<li>'+esc(w)+'</li>').join("")+'</ul>':'')+'<div class="tr-stop-links">'+bookingChip(i)+(i.amount!=null?'<span>'+esc(M.money(i.amount,i.priceCurrency||t.currency))+'</span>':'')+'<button class="tr-place-link" data-tr="place" data-value="'+esc(i.id)+'" aria-label="'+esc(tr("{0}のスポット情報", {0: i.name}))+'">'+icon("pin")+tr("スポット情報")+'</button>'+M.link(i.url,tr("参照先"))+'</div>'+(savedEdit()&&candidate?act("schedule",tr("{0}日目に入れる", {0: day}),"plus","tr-text",i.id):'')+(t.id&&!candidate?'<div class="tr-entry-photos" data-al-item="'+esc(i.id)+'" hidden></div>':'')+'</div>'+
      (savedEdit()?'<button type="button" class="tr-icon-btn" aria-label="'+esc(tr("{0}を編集", {0: i.name}))+'" data-tr="item" data-value="'+esc(i.id)+'">'+icon("edit")+'</button>':"")+'</div>';
  }
  function plan(t) {
    const items=M.dayItems(t,day), candidates=M.dayItems(t,0), now=M.phase(t);
    const next=now.state==="during"&&now.day===day?M.nextItem(t,day):undefined, at=next===undefined?-1:next?items.indexOf(next):items.length;
    const state=n=>at<0?"":n<at?"done":n===at?"next":"";
    const flow=TravelFlow.day(t,day), sum=TravelFlow.summary(flow);
    return '<div class="tr-plan"><section class="tr-itinerary">'+intro(tr("日ごとの旅程"),savedEdit()?act("add",M.word("予定を追加"),"plus","tr-text"):"")+dayPicker(t)+
      '<div class="tr-day-title"><span lang="en">Day '+String(day).padStart(2,"0")+'</span><div><h3>'+esc(M.dayName(t,day)||M.text.day(day))+'</h3><small>'+M.text.plans(items.length)+(sum?' · '+esc(sum):'')+'</small></div></div>'+
      (items.length?'<div class="tr-timeline">'+flow.rows.map((row,n)=>leg(row)+entry(row.item,t,false,state(n),row.warn)).join("")+'</div>':DSUI.empty({body:tr("この日の予定はまだありません。"),icon:false,button:savedEdit()?{label:tr("最初の予定を追加"),icon:icon("plus"),primary:false,data:{tr:"add",value:""}}:null}))+'</section>'+
      '<aside class="tr-rail">'+(items.length?'<section class="tr-panel"><div class="tr-mini-head"><h3>'+icon("map")+tr("訪問順")+'</h3>'+act("tab",tr("地図を広げる"),null,"tr-text","map")+'</div>'+TravelMaps.render(t,day,true)+'</section>':'')+
      '<section class="tr-panel"><div class="tr-mini-head"><h3>'+icon("pin")+tr("行きたい候補")+' <small>'+candidates.length+'</small></h3>'+(savedEdit()?act("candidate",tr("追加"),"plus","tr-text"):"")+'</div>'+
      (candidates.map(i=>entry(i,t,true)).join("")||'<p class="tr-muted">'+tr("訪問日が決まっていない場所を置けます。")+'</p>')+'</section></aside></div>';
  }
  function mapPage(t) {
    return intro(tr("旅の地図"))+dayPicker(t)+TravelMaps.render(t,day,false);
  }
  const budget=t=>TravelCosts.render(t,savedEdit());
  function guide(t){
    return intro(tr("現地ガイド"),savedEdit()?act("guide-add",tr("ガイドを追加"),"plus","tr-text"):"")+
      '<div class="tr-guide-grid">'+Object.entries(M.guides).map(([key,label])=>{
        const rows=t.guide.filter(g=>g.kind===key);
        return '<section class="tr-guide-card" data-kind="'+key+'"><div class="tr-guide-head"><span>'+icon(key)+'</span><h3>'+label+'</h3></div>'+
          (rows.map(g=>'<article><h4>'+esc(g.title)+'</h4><p>'+esc(g.note)+'</p><div>'+M.link(g.url,tr("出典を開く"))+(g.checked?'<small>'+tr("確認 {0}", {0: esc(g.checked)})+'</small>':'')+(savedEdit()?act("guide-edit",tr("編集"),"edit","tr-text",g.id):"")+'</div></article>').join("")||'<p class="tr-muted">'+tr("この分類のメモはまだありません。")+'</p>')+'</section>';
      }).join("")+'</div>'+act("consult",tr("現地の情報をAIに相談"),"spark","", "guide");
  }
  function book(t){
    const html=TravelBook.documentHtml(t,M.photo(t)?.url||"");
    return intro(tr("しおりのプレビュー"),'<div class="tr-actions">'+act("download",tr("HTMLで保存"),"save")+act("print",tr("印刷・PDF"),"print","tr-primary")+'</div>')+
      '<iframe class="tr-paper-frame" sandbox="allow-same-origin allow-modals allow-popups allow-popups-to-escape-sandbox" title="'+tr("旅のしおりの紙面")+'" srcdoc="'+esc(html)+'"></iframe>';
  }
  function album(t) {
    if (!t.id) return plan(t);
    const edit = savedEdit() ? act("memory",t.memory ? tr("記録を編集") : tr("記録を書く"),"edit","tr-text") : "";
    const note = t.memory ? '<p>'+esc(t.memory)+'</p>' : '';
    return TravelAlbum.render(t) + (note || edit ? '<section class="tr-memory"><header><h3>'+icon("book")+tr("旅の振り返り")+'</h3>'+edit+'</header>'+note+'</section>' : "");
  }
  const prep=t=>TravelPrep.render(t,savedEdit());
  const content={plan,prep,map:mapPage,budget,guide,book,album};
  function view(){
    if (trip && !trip.id) {
      const city = M.dest(trip.cover);
      if (city && city !== previewSource) showSample(city);
    }
    return '<div class="tr-app">'+alertBox()+(trip?'<div class="tr-work">'+header(trip)+'<div class="tr-work-body">'+content[tab](trip)+'</div></div>':home())+'</div>';
  }
  function itemDialog(id,candidate=false) {
    const t=trip,expected=revision,original=t.items.find(i=>i.id===id);
    const i=original||{id:"",kind:"sight",name:"",day:candidate?0:day,time:"",place:"",lat:null,lon:null,amount:null,mode:"",note:"",url:""};
    F.item(t,i,entry=>save({...t,items:original?t.items.map(x=>x.id===id?entry:x):[...t.items,entry]},expected),original?()=>save({...t,items:t.items.filter(x=>x.id!==id)},expected):null);
  }
  function guideDialog(id){
    const t=trip,expected=revision,g=t.guide.find(x=>x.id===id);
    F.guide(g||{},next=>save({...t,guide:g?t.guide.map(x=>x.id===id?next:x):[...t.guide,next]},expected),g?()=>save({...t,guide:t.guide.filter(x=>x.id!==id)},expected):null);
  }
  function prepDialog(value,adding){
    const t=trip,expected=revision,rows=t.prep||[],r=adding?{kind:value}:rows.find(x=>x.id===value);
    if(!r)return;
    F.prep(t,r,next=>save({...t,prep:adding?[...rows,next]:rows.map(x=>x.id===value?next:x)},expected),adding?null:()=>save({...t,prep:rows.filter(x=>x.id!==value)},expected));
  }
  // 出発前のやることを本体のタスクにする。作ったタスクの ID を準備の行に残す。
  function prepTask(value){
    const t=trip,expected=revision,r=(t.prep||[]).find(x=>x.id===value);
    const projects=(typeof PROJECTS!=="undefined"?PROJECTS:[]).filter(x=>x.status!=="done");
    if(!r)return;
    if(!projects.length){DSUI.toast(tr("タスクを入れる大枠がありません。"),{kind:"warn"});return;}
    const chosen=localStorage.getItem("focus-add-proj"), def=projects.some(x=>x.id===chosen)?chosen:projects.some(x=>x.id==="misc")?"misc":projects[0].id;
    const fields='<label class="wide"><span>'+tr("タスク名")+'</span><input name="title" required maxlength="180" value="'+esc(tr("{0}：{1}", {0: t.title, 1: r.title}))+'"></label>'+
      '<label><span>'+tr("大枠")+'</span><select name="project">'+projects.map(x=>'<option value="'+esc(x.id)+'"'+(x.id===def?' selected':'')+'>'+esc(x.name)+'</option>').join("")+'</select></label>'+
      '<label><span>'+tr("期限")+'</span><input name="due" type="date" value="'+esc(r.due)+'"></label>';
    F.modal({title:tr("タスクに送る"),accept:tr("タスクを作る"),hint:tr("期限つきでタスクに入れると、今日の計画や通知にも出ます。"),fields,onSave:async d=>{
      if(!d.title.trim())throw Error(tr("タスク名を入力してください。"));
      const j=await api("/api/task",{action:"add",project:d.project,title:d.title.trim(),due:d.due||null,next_action:r.title});
      if(typeof apply==="function")apply(j.data,false);
      localStorage.setItem("focus-add-proj",d.project);
      await save({...t,prep:(t.prep||[]).map(x=>x.id===value?{...x,task:j.result.id,due:d.due||x.due}:x)},expected);
      DSUI.toast(tr("{0} を作りました", {0: j.result.id}));
    }});
  }
  const app=()=>document.querySelector(".tr-app");
  // 旅行中は今日の日を、それ以外は1日目を最初に選んでおく。
  function spendDialog(id){
    if(!EDIT){DSUI.toast(actionEdit(),{kind:"warn"});return;}
    const t=trip,expected=revision,rows=t.spend||[],row=rows.find(x=>x.id===id),p=M.phase(t);
    const fresh={kind:"food",title:"",amount:null,priceCurrency:null,day:p.state==="during"?p.day:Math.min(day,t.days),item:""};
    F.spend(t,row||fresh,next=>save({...t,spend:row?rows.map(x=>x.id===id?next:x):[...rows,next]},expected),row?()=>save({...t,spend:rows.filter(x=>x.id!==id)},expected):null);
  }
  function chooseDay(n){day=Math.min(Math.max(1,Number(n)),trip.days);remember();repaint();}
  // アルバムの写真から「旅程で見る」を押したら、その日の旅程で予定を見せる。
  window.addEventListener("travel-show-item",e=>{
    if(route()!==page||trip?.id!==e.detail.trip)return;
    tab="plan";day=e.detail.day;remember();repaint();
    requestAnimationFrame(()=>document.querySelector('.tr-timeline [data-al-item="'+CSS.escape(e.detail.item)+'"]')?.closest(".tr-entry")?.scrollIntoView({block:"center"}));
  });
  window.addEventListener("travel-album-change",e=>{if(route()===page&&trip?.id===e.detail.trip&&tab==="plan")repaint();});
  document.addEventListener("change",e=>{if(e.target.matches(".tr-app [data-tr-day]"))chooseDay(e.target.value);});
  document.addEventListener("click",async e=>{
    const btn=e.target.closest(".tr-app [data-tr]"); if(!btn||busy)return;
    const {tr:action,value}=btn.dataset;
    try{
      switch(action){
        case "preview":openTemplate(value);break;
        case "compare":TravelLibrary.compare();repaint();document.querySelector('[data-tr="compare"]')?.focus({preventScroll:true});break;
        case "collection":TravelLibrary.select(value);repaint();document.querySelector('.tr-library-filter [aria-pressed=true]')?.focus({preventScroll:true});break;
        case "reload":await load();break;
        case "new":case "create":case "settings":editTrip(action);break;
        case "home":
          if (trip?.id) TravelLibrary.select(TravelLibrary.isPast(trip) ? "past" : "planned");
          ++sequence;trip=null;revision=0;error="";remember();repaint();await load();break;
        case "open":await openTrip(value);break;
        case "past-trip":await openTrip(value,"album");break;
        case "place":{
          const item=trip.items.find(row=>row.id===value);
          if(item) TravelPlaces.open(trip,item,btn,savedEdit()?()=>itemDialog(value):undefined);
          break;
        }
        case "memory":{
          const t=trip, expected=revision;
          F.memory(t,note=>save({...t,memory:note},expected));break;
        }
        case "consult":F.consult(trip,value||(tab==="guide"?"guide":tab==="budget"?"budget":trip?"plan":"compare"));break;
        case "tab":tab=value;remember();repaint();break;
        case "day":chooseDay(value);break;
        case "add":case "candidate":case "item":itemDialog(value,action==="candidate");break;
        case "schedule":await save({...trip,items:trip.items.map(x=>x.id===value?{...x,day}:x)});break;
        case "guide-add":case "guide-edit":guideDialog(value);break;
        case "spend-add":case "spend-edit":spendDialog(action==="spend-edit"?value:"");break;
        case "members":{
          const t=trip,expected=revision;
          F.members(t,names=>save({...t,members:names,travelers:Math.max(t.travelers,names.length)},expected));break;
        }
        case "settle":{
          const row=TravelSplit.record(trip,Number(value));
          if(row)await save({...trip,settlements:[...(trip.settlements||[]),row]});
          break;
        }
        case "settle-undo":await save({...trip,settlements:(trip.settlements||[]).filter(x=>x.id!==value)});break;
        case "cost-missing":TravelCosts.toggleMissing();repaint();app()?.querySelector(".tr-ledger")?.scrollIntoView({block:"nearest"});break;
        case "today-spend":await openTrip(value,"budget");spendDialog("");break;
        case "prep-add":case "prep-edit":prepDialog(value,action==="prep-add");break;
        case "prep-toggle":await save({...trip,prep:(trip.prep||[]).map(r=>r.id===value?{...r,done:!r.done}:r)});break;
        case "prep-starter":{
          const rows=M.prepStarter(trip);
          if(rows.length){await save({...trip,prep:[...(trip.prep||[]),...rows]});DSUI.toast(tr("{0}件の準備を入れました。要らないものは編集から削除できます。", {0: rows.length}));}
          break;
        }
        case "prep-task":prepTask(value);break;
        case "prep-open-task":DSUI.openTask(value).then(ok=>{if(!ok)DSUI.toast(tr("{0} はタスクの一覧に見つかりません。", {0: value}),{kind:"warn"})});break;
        case "today-open":await openTrip(value);break;
        case "idea":TravelIdeas.open(value,{editable:!!EDIT,
          create:async(i,p)=>{
            if(!EDIT)throw Error(actionEdit());
            const made=await save(TravelIdeas.trip(i,p),0);
            await TravelIdeas.link(i,made.id);TravelIdeas.load(repaint);
            DSUI.toast(tr("「{0}」をつくりました", {0: made.title}));
          },
          openTrip:id=>openTrip(id),
          remove:async i=>{if(!EDIT)throw Error(actionEdit());await TravelIdeas.drop(i);repaint();},
          consult:i=>F.consult(null,"ideas",tr("候補「{0}」（{1}）について、時期・日数・旅費・回り方を詳しく調べたい。", {0: i.name, 1: [i.country,i.theme].filter(Boolean).join(tr("・"))}))});
          break;
        case "today-prep":await openTrip(value,"prep");break;
        case "today-place":{
          const item=focus?.items.find(row=>row.id===value);
          if(item)TravelPlaces.open(focus,item,btn);
          break;
        }
        case "download":await TravelBook.download(trip);break;
        case "photo":{
          const t=trip, expected=revision;
          TravelPhotos.choose(t,photo=>save({...t,photo},expected));break;
        }
        case "manual-rate":{
          const t=trip, expected=revision;
          F.rate(t,fx=>save({...t,fx},expected));break;
        }
        case "print":document.querySelector(".tr-paper-frame")?.contentWindow.print();break;
      }
    }catch(ex){error=ex.message;repaint();}
  });
  packView({route:page,title:"旅のしおり",group:"plan",icon:'<circle cx="12" cy="12" r="9"/><path d="m16 8-2.5 5.5L8 16l2.5-5.5z"/>',render:view});
  VIEW_AFTER[page]=({quiet,el})=>{
    if(!quiet&&SERVED)load(!loaded).then(resumeEdit);
    TravelLibrary.bind(el,knownCovers);
    const tabsEl=el.querySelector("[data-tr-tabs]");
    if(tabsEl) DSUI.tabs(tabsEl, {value:tab,items:tabItems,memory:tabMemory,
      groups:[
        {label:tr("旅の計画"),values:["plan","prep","budget"]},
        {label:tr("現地・記録"),values:["map","guide","book","album"]}
      ],
      onChange(v){
        const parent = document.activeElement.hasAttribute("data-group");
        tab=v;remember();repaint();
        el.querySelector(parent ? "[data-tr-tabs] [aria-pressed=true]" : "[data-tr-tabs] [aria-selected=true]")?.focus({preventScroll:true});
      }
    });
    if(trip?.id && tab==="album") TravelAlbum.bind(el,trip,{editable:!!EDIT});
    TravelMaps.bind(el,trip,day);
    if(trip?.id&&tab==="plan")TravelAlbum.bindStrips(el,trip,{editable:!!EDIT});
    const iframe=el.querySelector(".tr-paper-frame");
    if(iframe)iframe.onload=()=>{
      const body=iframe.contentDocument?.body;
      if (!body) return;
      const observer=new ResizeObserver(()=>{
        if (!iframe.isConnected) { observer.disconnect(); return; }
        iframe.style.height=Math.ceil(body.getBoundingClientRect().height+8)+"px";
      });
      observer.observe(body);
    };
    if(trip&&tab==="budget")TravelCosts.bind(el);
    if(trip&&tab==="budget"&&trip.currency!=="JPY")TravelRates.bind(el,trip,async fx=>{
      if(!trip.id)throw Error(tr("見本から旅を作成すると、見積に反映できます。"));
      if(!EDIT)throw Error(actionEdit());
      await save({...trip,fx});
    });
  };
})();
