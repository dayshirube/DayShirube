/* Records that disagree: choosing what to compare and deciding on one finding. Opened from work-ahead.js. */
"use strict";
(() => {
  const LEDGER = "@decisions";
  const CLOUD = "bridge-ai";
  const verdicts = {new:"直し漏れの可能性",ask:"どう扱うか確認が必要"};
  const votes = {handled:"対応中・対応済み",unneeded:"今回は不要",wrong:"内容が違う",
    existing:"既存の仕事で対応中",none:"AIが直し漏れではないと判断"};
  const SHOWN = 100;   // rows of a long folder. The filter reaches the rest
  const labels = new Map();   // documents of work folders: absolute path -> "folder name/relative path"
  const outside = path => /^(\/|\\\\|[A-Za-z]:[\\/])/.test(path);
  const recordName = path => path===LEDGER?tr("この大枠の有効な決定"):labels.get(path)||(outside(path)?path.split(/[\\/]/).pop():path);
  const row = (text,action="") => `<div class="qr-row"><div>${text}</div>${action}</div>`;

  /* ui: the open dialog of work-ahead.js ({form, body, show, request, button, submit, label, agentName, list, edit, close}). */
  function choose(ui,rule) {
    ui.request({action:"compare_sources",project:rule.project},listing=>pick(ui,rule,listing));
  }

  // Runs inside a finished request, where the dialog refuses to start another one.
  function pick(ui,rule,listing,unreadable=[]) {
    const {files,decisions,sourceLimit,agents,folders}=listing;
    const names=[...(decisions?[LEDGER]:[]),...files];
    // Documents of work folders kept from the saved rule: the nearest folder names them.
    for(const path of (rule.sources||[]).filter(outside)){
      const home=folders.filter(f=>path.startsWith(f.path) && /[\\/]/.test(path[f.path.length]||"")).sort((a,b)=>b.path.length-a.path.length)[0];
      if(home)labels.set(path,home.name+path.slice(home.path.length).replace(/\\/g,"/"));
    }
    const chosen=new Set((rule.sources||(decisions?[LEDGER]:[])).filter(n=>(names.includes(n) || labels.has(n)) && !unreadable.includes(n)));
    let place="", current=names, more=0;   // "" is the documents of the workspace
    // Further projects run on DayShirube AI. The first one may use it too when the plan includes it.
    const chosenAgent=()=>agents.length>1?ui.form.elements.agent.value:agents[0];
    const askAgent=agents.length===1?`<p class="discovery-note">${tr("2つ目からの大枠は、DayShirube AI が見回ります。")}</p>`:
      agents.includes(CLOUD)?`<label class="qr-note">AI<select class="ds-input" name="agent">
        ${agents.map(a=>`<option value="${a}" ${a===rule.agent?"selected":""}>${ui.agentName(a)}</option>`).join("")}</select></label>`:
      `<input type="hidden" name="agent" value="${esc(rule.agent)}">`;
    const confirm=()=>{
      const args={...rule,agent:chosenAgent(),sources:[...chosen].sort((a,b)=>(b===LEDGER)-(a===LEDGER))};
      ui.request({action:"preview",...args},p=>p.unreadable?pick(ui,args,listing,p.unreadable):review(ui,args,p));
    };
    ui.show(tr("比べる記録を選びます。"),`<strong>${esc(rule.brief)}</strong>${askAgent}
      ${unreadable.length?`<p role="alert" class="qr-error">${tr("秘密の値を含まない16,000文字以内の資料を選んでください。")} ${unreadable.map(n=>esc(recordName(n))).join(", ")}</p>`:""}
      <section class="ahead-sources">
        <div class="ahead-source-title"><strong>${tr("比べる記録")}</strong><span aria-live="polite"></span></div>
        <small>${tr("決まったことが書かれた記録と、今使っている資料を合わせて2件から5件選びます。")}</small>
        ${folders.length?`<label class="qr-note">${tr("資料の置き場所")}<select class="ds-input" name="place"><option value="">${tr("DayShirube の資料")}</option>
          ${folders.map(f=>`<option value="${esc(f.path)}">${esc(f.name)}</option>`).join("")}</select></label>`:""}
        <input class="ds-input" type="search" name="filter" aria-label="${tr("ファイル名で絞り込む")}" placeholder="${tr("ファイル名で絞り込む")}">
        <div class="ahead-source-options"></div><small class="ahead-source-more" aria-live="polite"></small>
      </section>`,
      ui.button("back","戻る")+ui.submit("対象を確認"),{back:()=>ui.edit({...rule,agent:rule.agent===CLOUD?"codex":rule.agent,sources:[...chosen]}),submit:()=>chosen.size>1&&confirm()});
    const picker=ui.body.querySelector(".ahead-source-options"), {filter,place:where}=ui.form.elements;
    const update=()=>{
      ui.body.querySelector(".ahead-source-title span").textContent=chosen.size+" / "+sourceLimit;
      for(const box of picker.querySelectorAll("input"))box.disabled=!box.checked && chosen.size>=sourceLimit;
      ui.form.querySelector("footer [type=submit]").disabled=chosen.size<2;
    };
    // What is chosen stays on top, whichever folder or filter is open.
    const draw=()=>{
      const term=filter.value.trim().toLowerCase();
      const found=current.filter(n=>!chosen.has(n) && recordName(n).toLowerCase().includes(term));
      picker.innerHTML=[...chosen,...found.slice(0,SHOWN)].map(n=>`<label>
        <input type="checkbox" name="source" value="${esc(n)}" ${chosen.has(n)?"checked":""}><span>${esc(recordName(n))}</span></label>`).join("");
      const rest=Math.max(0,found.length-SHOWN)+more;
      ui.body.querySelector(".ahead-source-more").textContent=rest?tr("ほかに{count}件あります。ファイル名で絞り込んでください。",{count:rest}):"";
      update();
    };
    picker.onchange=({target})=>{chosen[target.checked?"add":"delete"](target.value);update();};
    filter.oninput=draw;
    if(where)where.onchange=()=>{
      const next=where.value;
      const open=(list,rest)=>{place=where.value=next;current=list;more=rest;filter.value="";draw();picker.scrollTop=0;};
      if(!next)return open(names,0);
      where.value=place;   // stays when the folder cannot be read
      ui.request({action:"compare_files",folder:next},({files,total})=>{
        const name=folders.find(f=>f.path===next).name;
        for(const f of files)labels.set(f.path,name+"/"+f.label);
        open(files.map(f=>f.path),total-files.length);
      });
    };
    draw();
  }

  function review(ui,rule,p) {
    ui.show(ui.label(rule),`<strong>${esc(rule.brief)}</strong>
      <div>${tr(rule.workdays?"営業日のみ":"毎日")} · ${esc(rule.at)}</div>
      <p>${tr("指定時刻以降に1日1回まで。目標、選んだ記録の本文、この大枠のタスク{count}件の題名と状態をAIに渡します。記録が変わったあとは、変わった本文を渡します。",{count:p.tasks})}</p>
      <p>${tr(rule.agent===CLOUD?"DayShirube Cloud を通してAIに送り、Cloudには保存しません。プランのAIの枠を1日に最大2回分使います。資料の書き換え・タスクの登録はしません。":"定額プランの利用枠を1日に最大2回分使います。資料の書き換え・タスクの登録・送信はしません。")}</p>
      ${p.comparisons>1?`<p class="discovery-note">${tr("これで{count}件の大枠を順に見回ります。選んだAIの利用枠を大枠ごとに使います。",{count:p.comparisons})}</p>`:""}
      <section class="ahead-sources"><strong>${tr("AIに渡す記録")}</strong>
        ${p.documents.map(d=>`<details><summary>${esc(recordName(d.path))}</summary><div class="ahead-draft">${esc(d.text)}</div></details>`).join("")}</section>`,
      ui.button("back","条件を変える")+ui.button("allow","先回りを許可",true),
      {back:()=>choose(ui,rule),allow:()=>ui.request({action:"allow",...rule,preview:p.preview})});
  }

  function evidence(ui,actions,title,side,key,folder) {
    const file=folder && side.path!==LEDGER;
    if(file)actions[key]=()=>{ui.close();openDoc(outside(side.path)?side.path:folder+"/"+side.path);};
    return `<section class="ahead-sources"><small>${tr(title)} · ${esc(recordName(side.path))}</small>
      <div class="ahead-draft">${esc(side.quote)}</div>${file?`<div>${ui.button(key,"資料を開く")}</div>`:""}</section>`;
  }

  function open(ui,d) {
    for(const [path,name] of Object.entries(d.labels||{}))labels.set(path,name);
    const c=d.compare, actions={dismiss:()=>ui.request({action:"dismiss",id:d.id})};
    for(const vote of ["handled","unneeded","wrong"])actions[vote]=()=>ui.request({action:"compare_vote",id:d.id,vote});
    const basis=[c.settled,c.stale].map(s=>recordName(s.path)+"「"+s.quote+"」").join(" ／ ");
    const note="[画面] "+tr("記録の食い違いから追加")+": "+basis;
    actions.register=()=>ui.request({action:"read"},async data=>{
      const fresh=data.results.find(x=>x.id===d.id);
      if(!fresh)return ui.list();
      if(!fresh.valid)return open(ui,fresh);
      ui.close();
      const id=await addTask({project:d.rule.project.id,title:c.title,note});
      if(id)ui.settle(d.id);
    });
    // Correcting is offered only when what was settled is clear and the record is text in the documents folder,
    // which is as far as the assistant can write its copies (tools/work_job.py).
    const canCorrect=d.valid && !c.task && c.verdict==="new" && c.stale.path!==LEDGER && !outside(c.stale.path) && /\.(md|markdown|txt)$/i.test(c.stale.path);
    const quoted=s=>(s.path===LEDGER?"data/decisions.yaml":outside(s.path)?recordName(s.path):"data/docs/"+s.path)+"「"+s.quote.slice(0,500)+"」";
    actions.delegate=()=>{
      ui.close();
      workJob.handOver({task:"",project:d.rule.project.id,title:c.title,
        note,
        goal:tr("{0}\n決まっていること: {1}\n直す記録: {2}\n同じ内容がほかの場所にもあれば、そこも直してください。",{0:c.title,1:quoted(c.settled),2:quoted(c.stale)}),
        done:()=>ui.settle(d.id)});
    };
    const task=c.task && BY_ID[c.task.id];
    if(task)actions.openTask=()=>{ui.close();openTask(c.task.id);};
    ui.show(ui.label(d.rule),`${d.added?`<p class="ahead-warning">${tr("同じ題名のタスクがあります。")}</p>`:
        d.valid?"":`<p class="ahead-warning">${tr("記録が変わりました。この案は使えません。")}</p>`}
      <section class="discovery-reason"><small>${tr(verdicts[c.verdict]||votes[d.vote])}</small><strong>${esc(c.title)}</strong>
        <div><p>${esc(c.why)}</p></div></section>
      ${evidence(ui,actions,"決まっていること",c.settled,"openSettled",d.folder)}
      ${evidence(ui,actions,"違うことが書かれている記録",c.stale,"openStale",d.folder)}
      <div><b>${tr("AIが確かめたこと")}</b><p>${esc(c.reason)}</p></div>
      ${c.task?row(`<small>${esc(c.task.id)}</small>${esc(c.task.title)}`,task?ui.button("openTask","開く"):""):""}
      ${d.valid?`<div class="ahead-votes">${["handled","unneeded","wrong"].map(v=>ui.button(v,votes[v])).join(" ")}</div>
        <small>${tr("選ぶと、記録の内容が変わるまで同じ食い違いを出しません。資料とタスクは変わりません。")}</small>`:""}`,
      ui.button("list","一覧")+(d.valid?ui.button("register","タスクを追加",true):ui.button("dismiss","案を破棄")),actions);
    if(!canCorrect)return;
    const register=ui.form.querySelector('[data-ahead="register"]');
    workJob.available().then(ready=>{
      if(!ready || !register.isConnected)return;
      register.classList.remove("primary");
      register.insertAdjacentHTML("afterend",ui.button("delegate","秘書に直してもらう",true));
    }).catch(()=>{});
  }

  /* What was already settled, by the person or by the assistant. Every row can be taken back. */
  function settled(ui,entries,actions) {
    if(!entries.length)return "";
    return `<details class="ahead-settled"><summary>${tr("確認済みの食い違い")} · ${entries.length}</summary>
      ${entries.slice(0,20).map((d,i)=>{
        actions["settled"+i]=()=>ui.request({action:"compare_undo",id:d.id});
        return row(`<small>${esc(d.decided)} · ${tr(votes[d.vote])}${d.compare.task?" · "+esc(d.compare.task.title):""}</small>${esc(d.compare.title)}`,
          ui.button("settled"+i,"戻す"));
      }).join("")}</details>`;
  }

  window.WorkCompare={kind:"compare",choose,open,settled,caption:d=>tr(verdicts[d.compare.verdict]||votes.none)};
})();
