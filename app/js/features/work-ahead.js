/* Task rules stay on this PC. Only plain text can come back from the model. */
"use strict";
(() => {
  const send = args => api("/api/work-ahead",args);
  const scopes = {due:"明日までの約束・期限超過",waiting:"催促の候補",open:"未着手・進行中",done:"直近7日間に更新した完了タスク",discover:"AIに仕事を探してもらう",idea:"新しい仕事の提案",compare:"記録の食い違いから探す"};
  const automatic = kind=>kind==="discover" || kind==="idea";
  const examples = {compare:"決まったことと今の資料を見比べ、まだ登録していない直し漏れを1件まで提案します。",idea:"採用した案と今の好みをもとに、関連する新しい仕事を1件提案します。採用だけでは登録されません。",due:"期限に間に合わせる段取り",waiting:"返答をお願いする文面",open:"優先順と最初の一手",done:"成果報告の下書き",discover:"AIが候補を比べ、今役立つ1件を準備します。適切な仕事がなければ見送ります。"};
  const statuses = {needsPlan:"AI付きプランを確認できないため一時停止中",skipped:"今回は見送り",reviewed:"確認済み",unchanged:"変更なし",scheduled:"準備を予約済み",prepared:"AIの下書き",pending:"判断待ち",changed:"要再確認",
    running:"AIが準備中",failed:"準備できませんでした",unavailable:"AIを利用できません",cancelled:"停止済み",empty:"対象なし"};
  const inScope = p => !state.proj.size || state.proj.has(p.id);
  const agentName = name => ({codex:"Codex","bridge-ai":"DayShirube AI"})[name]||"Claude Code";
  const label = rule => [rule.project.name,tr(scopes[rule.kind]),agentName(rule.agent)].join(" · ");
  const cues = {overdue:"期限超過",today:"今日が期限",tomorrow:"明日が期限",week:"7日以内に期限",
    followup:"催促の候補",next:"次にやる仕事",high:"優先度 高",doing:"進行中",todo:"未着手"};
  const formats = {message:"連絡文の下書き",plan:"作業の段取り",questions:"確認したいこと",checklist:"チェックリスト"};
  const votes = {accept:"案を採用",reject_task:"仕事の選び方が合わない",reject_format:"下書きの形式が合わない",reject:"どちらも合わない"};
  const sameGroup = (a,b) => a.id===b.id && a.file===b.file && a.name===b.name;
  const notice = "判断はこのPCに保存し、同じ大枠の次の提案に反映します。AIには好みの傾向だけを伝えます。";
  const runLabels={changed:"要再確認",queued:"実行待ち",running:"実行中",delivered:"成果物ができました",handoff:"本人の作業が残っています",
    needs_input:"補足が必要です",expired:"実行時間を超えました",failed:"実行できませんでした",unavailable:"AIを利用できません",cancelled:"停止済み"};
  const active=state=>state==="queued" || state==="running";
  const states = {todo:"未着手",doing:"進行中",waiting:"待ち",done:"完了"};
  const facts = t => [...new Set([tr(states[t.status]),t.cue && tr(cues[t.cue]),t.due].filter(Boolean))].join(" · ");
  const rows = items => items.map(t=>`<div class="qr-row"><div><small>${esc(t.id+" · "+facts(t))}</small>${esc(t.title)}</div></div>`).join("");
  const button = (id,title,main=false) => `<button type="button" class="btn sm${main?" primary":""}" data-ahead="${id}">${tr(title)}</button>`;
  const submit = title => `<button type="submit" class="btn primary">${tr(title)}</button>`;

  async function sourceRequest(node,request) {
    const {token}=await send(request);
    const live=()=>node.isConnected && node.closest("dialog")?.open;
    const until=Date.now()+150000;
    do {
      await new Promise(resolve=>setTimeout(resolve,800));
      if(!live())return;
      const result=await send({action:"source_results",token,id:request.id,revision:request.revision});
      if(!live())return;
      if(!result.pending)return {...result,token};
    } while(Date.now()<until);
    throw new Error();
  }

  function bindGapCheck(form,request,actions,reselect,preview,exclude,renderSources) {
    const panel=form.querySelector("[data-source-gaps]");
    const check=panel.querySelector('[data-ahead="checkGaps"]');
    const output=panel.querySelector('[role="status"]');
    const {note,autoGaps,autoAdd}=form.elements;
    const run=form.querySelector('[data-ahead="execute"]');
    const execute=actions.execute;
    let version=0, state="unchecked", available;
    const canAdd=()=>autoGaps.checked && autoAdd.checked && request.sources.length<preview.sourceLimit;
    const useMatches=()=>canAdd() && available;
    const addedPaths=new Set();
    function update(){
      const pending=check.disabled;
      autoGaps.disabled=pending;
      autoAdd.disabled=pending || !autoGaps.checked || request.sources.length>=preview.sourceLimit;
      if(!autoGaps.checked || request.sources.length>=preview.sourceLimit)autoAdd.checked=false;
      run.disabled=pending || state==="changed";
      run.textContent=tr(pending?"不足している資料を確認中…":
        useMatches()?"候補を確認して作成":
        state==="gaps"?"不足のまま作成":
        autoGaps.checked && state!=="clear"?"確認して作成":"この内容で実行");
    }
    autoGaps.onchange=autoAdd.onchange=update;
    note.addEventListener("input",()=>{
      version++;
      available=null;
      if(state==="changed")return;
      state="unchecked";
      output.replaceChildren();
      delete actions.gapMatches;
      update();
    });
    async function review(thenCreate){
      if(check.disabled)return;
      const at=version;
      const instructions=note.value;
      const current=()=>at===version && instructions===note.value && panel.isConnected && panel.closest("dialog")?.open;
      const args={...request,action:"check_sources",note:instructions};
      const reuse=useMatches();
      available=null;
      state="unchecked";
      delete actions.gapMatches;
      check.disabled=true;
      update();
      output.textContent=tr("不足している資料を確認中…");
      try {
        let result=reuse || await sourceRequest(panel,args);
        if(!result || !current())return;
        if(result.gaps?.some(g=>g.matches.some(m=>!exclude.has(m.path)))){
          if(canAdd()){
            output.textContent=tr("候補の本文を確認中…");
            result=await sourceRequest(panel,{...args,addFrom:result.token,exclude:[...exclude]});
            if(!result || !current())return;
            if(result.added?.length){
              const checkedSources=[...request.sources,...result.added];
              const fresh=await send({action:"file_preview",id:request.id,revision:request.revision,
                mode:"new",path:request.file.path,checkedSources});
              if(!current())return;
              for(const item of result.added)addedPaths.add(item.path);
              request.sources.push(...result.added);
              preview.sources=fresh.sources;
              renderSources(addedPaths);
            }
          }else available=result;
        }
        if(result.changed){
          state="changed";
          output.textContent=tr("資料が変わりました。選び直してください。");
          output.scrollIntoView({block:"nearest"});
          return;
        }
        if(!Array.isArray(result.gaps))throw new Error();
        if(!result.gaps.length){
          state="clear";
          output.textContent=tr("今回の確認では、重要な不足は見つかりませんでした。");
          if(thenCreate)execute();
          return;
        }
        const suggestions=new Map();
        const rows=result.gaps.map(({need,why,matches})=>{
          for(const {path} of matches)if(!suggestions.has(path))suggestions.set(path,need);
          return `<div class="qr-row"><div><strong>${esc(need)}</strong><p>${esc(why)}</p>
            ${matches.length?matches.map(m=>`<small>${esc(m.path)} · ${esc(m.terms.join(" / "))}</small>`).join(""):
              `<small>${tr("候補なし。補足に情報を入力することもできます。")}</small>`}</div></div>`;
        });
        actions.gapMatches=()=>reselect(suggestions);
        output.innerHTML=`<p>${tr("不足の可能性がある資料と、その候補です。")}</p>${rows.join("")}
          ${result.partial?`<small>${tr("一部の資料は検索できませんでした。")}</small>`:""}
          ${suggestions.size?button("gapMatches","候補から選び直す"):""}`;
        state="gaps";
        if(result.added?.length){
          const info=document.createElement("strong");
          info.textContent=tr("AIが追加")+" · "+result.added.map(s=>s.path).join(", ");
          output.prepend(info);
        }
        output.scrollIntoView({block:"nearest"});
      } catch(ex) {
        if(at===version && panel.isConnected){
          output.textContent=tr("不足を確認できませんでした。選択内容は変わっていません。");
          output.scrollIntoView({block:"nearest"});
        }
      } finally {
        check.disabled=false;
        update();
      }
    }
    actions.checkGaps=()=>review(false);
    actions.execute=()=>{
      if(run.disabled)return;
      if(useMatches() || (autoGaps.checked && state==="unchecked"))return review(true);
      return execute();
    };
    update();
  }

  // Search has its own lifetime. Leaving the picker must never replace the next screen.
  function bindSourceSearch(picker,boxes,selected,limit,filter,update,request) {
    const panel=picker.parentElement,find=panel.querySelector('[data-ahead="findSources"]');
    const status=panel.querySelector('[role="status"]');
    const touched=new Set();
    picker.addEventListener("change",e=>touched.add(e.target.value));
    return async ()=>{
      if(find.disabled)return;
      find.dataset.running="1";
      find.disabled=true;
      touched.clear();
      status.textContent=tr("参照資料を検索中…");
      try {
        const result=await sourceRequest(picker,{...request,action:"find_sources"});
        if(!result)return;
        if(!Array.isArray(result.matches))throw new Error();
        const byName=new Map(boxes.map(box=>[box.value,box]));
        const rows=[];
        for(const {path,terms} of result.matches){
          const box=byName.get(path);
          if(!box)continue;
          const row=box.parentElement,reason=document.createElement("small");
          reason.textContent=tr("一致した言葉")+" · "+terms.join(" / ");
          row.querySelector("span").append(document.createElement("br"),reason);
          rows.push(row);
          if(selected.size<limit && !touched.has(path)){
            selected.add(path);
            box.checked=true;
          }
        }
        if(filter)filter.value="";
        const checked=[...selected].map(name=>byName.get(name).parentElement);
        picker.prepend(...new Set([...checked,...rows]));
        picker.scrollTop=0;
        status.textContent=tr(rows.length?"候補を上に表示しました。選択内容を確認してください。":"一致する資料がありません。");
        if(result.partial)status.textContent+=" "+tr("一部の資料は検索できませんでした。");
        find.remove();
        update();
      } catch(ex) {
        status.textContent=tr("検索できませんでした。手動で選べます。");
        delete find.dataset.running;
        update();
      }
    };
  }

  class WorkAhead extends HTMLElement {
    connectedCallback() {
      this.onclick=e=>{
        const target=e.target.closest("[data-ahead]");
        if(target && !document.querySelector(".prep-dialog")) open(this,target.dataset.result);
      };
      this.refresh();
    }
    disconnectedCallback() { clearTimeout(this.timer); }
    async refresh() {
      const generation=this.generation;
      try {
        const data=await send({action:"read",summary:true});
        if(this.isConnected && this.generation===generation) this.update(data);
      } catch {
        if(this.isConnected && this.generation===generation) this.innerHTML=button("list","業務の先回り");
      }
    }
    update(data) {
      this.generation=(this.generation||0)+1;
      clearTimeout(this.timer);
      const visible=data.results.filter(d=>inScope(d.rule.project));
      const count=visible.length, found=visible.find(d=>d.valid && (d.compare || automatic(d.rule.kind)));
      this.innerHTML=button("list",count?"AIの下書き":"業務の先回り",!!count);
      if(count) this.firstElementChild.append(" · "+count);
      if(found) {
        this.insertAdjacentHTML("beforeend",`<button type="button" data-ahead="found" data-result="${esc(found.id)}" class="ahead-found">
          <small>${esc(found.compare?WorkCompare.caption(found):tr(found.idea?scopes.idea:cues[found.rows[0].cue])+" · "+tr(formats[found.format]))}</small>
          <strong>${esc(found.compare?.title||found.idea||found.rows[0].title)}</strong></button>`);
      }
      const runs=(data.executions||[]).filter(x=>inScope(x.project));
      if(runs.length) {
        const x=runs[0];
        this.insertAdjacentHTML("beforeend",`<button type="button" class="ahead-found primary" data-ahead="execution" data-result="${esc(x.id)}">
          <small>${tr(runLabels[x.state])}</small><strong>${esc(x.idea)}</strong></button>`);
      }
      const working=runs.some(x=>active(x.state));
      if((data.jobs.length || working) && this.isConnected) this.timer=setTimeout(()=>this.refresh(),working?6000:60000);
    }
  }

  function open(host,resultId) {
    const dlg=document.createElement("dialog");
    dlg.className="qr-dialog prep-dialog ahead-dialog";
    dlg.setAttribute("aria-labelledby","ahead-title");
    dlg.innerHTML=`<form><header><h3 id="ahead-title" tabindex="-1">${tr("業務の先回り")}</h3><p></p></header>
      <div class="qr-body"></div><p role="alert" class="qr-error" hidden></p><footer></footer></form>`;
    const form=dlg.querySelector("form"), body=dlg.querySelector(".qr-body"), error=dlg.querySelector(".qr-error");
    let data, handlers={}, busy=false, poll;
    function show(hint,html,footer,actions) {
      clearTimeout(poll);
      error.hidden=true;
      dlg.querySelector("header p").textContent=hint;
      body.innerHTML=html;
      body.scrollTop=0;
      dlg.querySelector("footer").innerHTML=button("close","閉じる")+footer;
      handlers={...actions,list,close:()=>dlg.close()};
      dlg.querySelector("h3").focus({preventScroll:true});
    }
    async function request(args,next=list) {
      if(busy)return;
      busy=true;
      form.inert=true;
      try {
        const result=await send({...args,revision:data?.revision});
        if(!["preview","compare_sources","compare_files","file_list","file_preview","review_file"].includes(args.action)){
          data=result;
          host.update(data);
        }
        if(dlg.open) next(result);
      } catch(ex) {
        error.hidden=false;
        error.textContent=tr(ex.message)+" ";
        error.insertAdjacentHTML("beforeend",button("reload","読み直す"));
      } finally { busy=false;form.inert=false; }
    }
    const ui={form,body,show,request,button,submit,label,agentName,list,edit,close:()=>dlg.close(),
      // The dialog is closed by now. A failure only leaves the finding in the list.
      settle:id=>send({action:"read"}).then(({revision})=>send({action:"compare_vote",id,vote:"handled",revision}))
        .catch(()=>{}).then(()=>host.refresh())};
    function list() {
      const actions={add:()=>edit(),discover:()=>edit(null,true)};
      const results=data.results.filter(d=>inScope(d.rule.project)).map((d,i)=>{
        actions["view"+i]=()=>review(d);
        return `<div class="qr-row"><div><small>${esc(d.day+" · "+label(d.rule))}</small>
          ${esc(d.valid?d.compare?.title||(d.format?d.idea||d.rows[0].title:d.text.slice(0,90)):tr("要再確認"))}</div>${button("view"+i,"開く",true)}</div>`;
      }).join("");
      const runs=data.executions.filter(x=>inScope(x.project)).map((x,i)=>{
        actions["run"+i]=()=>execution(x.id);
        return `<div class="qr-row"><div><small>${esc(x.project.name)} · ${tr(runLabels[x.state])}</small>
          ${esc(x.idea)}</div>${button("run"+i,"開く",true)}</div>`;
      }).join("");
      const jobs=data.jobs.filter(j=>inScope(j.project)).map((j,i)=>{
        actions["stop"+i]=()=>request({action:"stop",id:j.grant});
        return `<div class="qr-row"><div><small>${esc(label(j))}</small>${esc(j.brief||tr(examples[j.kind]))}
          <small>${tr(j.workdays?"営業日のみ":"毎日")} · ${esc(j.at)} · ${tr(statuses[j.state])}</small></div>${button("stop"+i,"停止する")}</div>`;
      }).join("");
      const profiles=data.profiles.filter(p=>inScope(p.project)).map(({project},i)=>{
        actions["learning"+i]=()=>learning(project);
        return `<div class="qr-row"><div>${esc(project.name)}</div>${button("learning"+i,"好みと履歴")}</div>`;
      }).join("");
      const canAdd=data.groups.some(inScope);
      show(tr("条件に合う仕事があれば、AIが下書きを用意します。"),
        (data.paused?`<strong>${tr("一時停止中")}</strong>`:"")+
        (data.full?`<p>${tr("未確認の案が4件あります。確認するまで新しい準備を待ちます。")}</p>`:"")+
        (runs?`<section><strong>${tr("AIの実行状況")}</strong>${runs}</section>`:"")+
        (results?`<section><strong>${tr("AIの下書き")}</strong>${results}</section>`:"")+
        (jobs?`<section><strong>${tr("設定")}</strong>${jobs}</section>`:"")+
        profiles+
        WorkCompare.settled(ui,data.compared.filter(d=>inScope(d.rule.project)),actions)+
        (!jobs && !results && !profiles?`<section>${Object.keys(scopes).filter(k=>!automatic(k) && k!==WorkCompare.kind).map(k=>`<div class="qr-row"><div><small>${tr(scopes[k])}</small>${tr(examples[k])}</div></div>`).join("")}</section>`:"")+
        (!canAdd?`<p>${tr("対象なし")}</p>`:""),canAdd?button("add","追加")+button("discover","AIに仕事を探してもらう",true):"",actions);
    }
    function edit(previous,discover=false) {
      const groups=data.groups.filter(inScope);
      show(tr("対象と時刻を選び、作ってほしい内容を指定します。"),`
        <label class="qr-note">${tr("大枠")}<select class="ds-input" name="project" required>
          ${groups.map((g,i)=>`<option value="${i}">${esc(g.name)}</option>`).join("")}</select></label>
        <label class="qr-note">${tr("対象の仕事")}<select class="ds-input" name="kind">
          ${Object.keys(scopes).map(k=>`<option value="${k}">${tr(scopes[k])}</option>`).join("")}</select></label>
        <label class="qr-note"><span data-brief></span><textarea class="ds-input" maxlength="400" name="brief"></textarea></label>
        <p class="discovery-note">${tr(examples.discover)}</p>
        <div class="prep-min">
          <label class="qr-note">AI<select class="ds-input" name="agent"><option value="codex">Codex</option><option value="claude">Claude Code</option></select></label>
          <label class="qr-note">${tr("準備を始める時刻")}<input class="ds-input" type="time" name="at" required value="09:00"></label>
        </div>
        <label><input type="checkbox" name="workdays" checked> ${tr("営業日のみ")}</label>`,
        button("list","一覧")+submit("対象を確認"),{submit:()=>{
          const f=form.elements;
          const args={project:groups[+f.project.value],kind:f.kind.value,agent:f.agent.value,
            brief:automatic(f.kind.value)?"":f.brief.value,at:f.at.value,workdays:f.workdays.checked};
          if(args.kind===WorkCompare.kind){
            const kept=previous?.sources && sameGroup(previous.project,args.project)?{sources:previous.sources}:{};
            return WorkCompare.choose(ui,{...args,brief:args.brief.trim(),...kept});
          }
          request({action:"preview",...args},p=>confirmRule(args,p));
        }});
      const f=form.elements;
      if(discover) f.kind.value="discover";
      if(previous) {
        for(const k of ["brief","at","kind","agent"]) f[k].value=previous[k];
        f.project.value=groups.findIndex(g=>g.id===previous.project.id);
        f.workdays.checked=previous.workdays;
      }
      f.kind.onchange=()=>{
        const auto=automatic(f.kind.value), comparing=f.kind.value===WorkCompare.kind;
        body.querySelector(".discovery-note").textContent=tr(examples[f.kind.value]);
        f.brief.closest("label").style.display=auto?"none":"";
        body.querySelector(".discovery-note").hidden=!auto && !comparing;
        body.querySelector("[data-brief]").textContent=tr(comparing?"どうなっていてほしいか":"作ってほしい下書き（任意）");
        f.brief.required=comparing;
        f.brief.placeholder=tr(comparing?"例: 開始日に、お客さんが迷わず参加できるようにしたい":examples[f.kind.value]);
      };
      f.kind.onchange();
    }
    function confirmRule(rule,p) {
      show(label(rule),`<strong>${esc(rule.brief||tr(examples[rule.kind]))}</strong>
        <div>${tr(rule.workdays?"営業日のみ":"毎日")} · ${esc(rule.at)}</div>
        <p>${tr(rule.kind==="idea"?"指定時刻以降に1日1回まで。採用した案の元の仕事が今も有効なら、その題名・状態・約束の期限・区分と好みの傾向をAIに渡します。":rule.kind==="discover"?"指定時刻以降に1日1回まで。今後もこの大枠から最大6件の題名・状態・約束の期限と候補になった理由をAIに渡します。":"指定時刻以降に1日1回まで。条件に合う最大6件の題名・状態・約束の期限と依頼文をAIに渡します。")}</p>
        <p>${tr("定額プランの利用枠を使います。自動送信やタスク変更はしません。")}</p>
        ${automatic(rule.kind)?`<p>${tr(notice)}</p>`:""}
        <strong>${tr("今の対象")}</strong>${rows(p.rows)||tr("対象なし")}`,
        button("edit","条件を変える")+button("allow","先回りを許可",true),
        {edit:()=>edit(rule),allow:()=>request({action:"allow",...rule,preview:p.preview})});
    }
    function learning(project) {
      const profile=data.profiles.find(p=>sameGroup(p.project,project));
      if(!profile)return list();
      const actions={reset:()=>show(project.name,`<p>${tr("この大枠の好みをリセットします。判断の履歴と下書きは残ります。")}</p>`,
        button("back","戻る")+button("resetConfirm","好みをリセット",true),
        {back:()=>learning(project),resetConfirm:()=>request({action:"reset_feedback",project},()=>learning(project))})};
      const offer=data.groups.some(g=>sameGroup(g,project)) &&
        !data.jobs.some(j=>j.kind==="idea" && sameGroup(j.project,project));
      actions.ideas=()=>edit({kind:"idea",project,agent:"codex",workdays:true,at:"09:00",brief:""});
      const trends=(counts,labels)=>Object.entries(counts).map(([key,[yes,no]])=>
        `<div class="qr-row"><div>${tr(labels[key])}<small>${tr("案を採用")} · ${yes}　${tr("案を却下")} · ${no}</small></div>
          <b>${tr(yes===no?"中立":yes>no?"優先する":"控えめにする")}</b></div>`).join("");
      const recent=data.history.filter(d=>sameGroup(d.rule.project,project)).map((d,i)=>{
        actions["past"+i]=()=>review(d);
        return `<div class="qr-row"><div><small>${esc(d.decided.slice(0,10))} · ${tr(votes[d.vote])}
          ${profile.ids.includes(d.id)?"":" · "+tr("学習対象外")}</small>${esc(d.idea||d.rows[0].title)}</div>${button("past"+i,"開く")}</div>`;
      }).join("");
      show(project.name+" · "+tr("好みと履歴"),`<section class="ahead-trends">
        <strong>${tr("学習中の判断")} · ${profile.ids.length} / 20</strong>
        <p>${tr("直近20件を反映します。明日までの期限は常に優先します。")}</p>
        ${trends(profile.cues,cues)}${trends(profile.formats,formats)}</section>
        ${offer?`<div class="qr-row"><div><small>${tr(examples.idea)}</small></div>${button("ideas",scopes.idea)}</div>`:""}
        <section><strong>${tr("判断の履歴")}</strong>${recent}</section>`,
        button("list","一覧")+(profile.ids.length?button("reset","好みをリセット"):""),actions);
    }
    function execution(id,editNote=false,options={}) {
      const d=data.history.find(x=>x.id===id && x.idea && x.vote==="accept" && inScope(x.rule.project));
      if(!d)return list();
      const record=d.execution, waiting=active(record?.state);
      const header=agentName(d.rule.agent)+" · "+d.rule.project.name;
      const refresh=()=>request({action:"read"},()=>execution(id));
      const draft=text=>`<div class="ahead-draft">${esc(text)}</div>`;
      const location=file=>`<small>data/docs/${esc(file.path)}</small>`;
      const formats={md:"Markdown",docx:"Word",xlsx:"Excel",pptx:"PowerPoint",txt:"TXT"};
      const extension=path=>path?.split(".").pop().toLowerCase();
      const officeEdit=file=>file?.mode==="edit" && ["docx","xlsx","pptx"].includes(extension(file.path));
      function documentText(file,text) {
        if(!text)return "";
        if(officeEdit(file)){
          return text.trimEnd().split("\n").map(row=>{
            const [ref,value]=row.split("\t");
            return `<div class="qr-row"><div><small>${esc(ref.replace(/:n$/,""))}</small>${draft(value||"")}</div></div>`;
          }).join("");
        }
        if(extension(file?.path)==="xlsx"){
          const rows=text.trimEnd().split("\n").map((line,i)=>{
            const tag=i?"td":"th";
            return `<tr>${line.split("\t").map(v=>`<${tag}>${esc(v)}</${tag}>`).join("")}</tr>`;
          }).join("");
          return `<div class="md-body"><table>${rows}</table></div>`;
        }
        return draft(text);
      }
      const openSaved=path=>extension(path)==="xlsx"?
        `<button type="button" class="btn sm" data-open-app="${esc(path)}">${tr("アプリで開く")}</button>`:button("openFile","資料を開く");
      const note=()=>form.elements.note.value;
      function sourceList(refs,changed=[]) {
        if(!refs?.length)return "";
        return `<section class="ahead-sources"><strong>${tr("参照資料")}</strong>
          ${refs.map((file,i)=>`<div>[${i+1}] ${esc(file.path)}</div>`).join("")}
          ${changed.length?`<p role="alert" class="qr-error">${tr("作成後に元資料が変わったか、読み取れません。成果物は更新されていません。")}
            ${changed.map(n=>"["+n+"]").join(" ")}</p>`:""}</section>`;
      }
      function sourcePreview(items,added=new Set()) {
        if(!items?.length)return "";
        return `<section class="ahead-sources"><strong>${tr("AIに渡す参照資料")}</strong>
          ${items.some(s=>s.file.textVersion)?`<p>${tr("PDF・画像は文字だけを渡します。読み間違いがないか確認してください。")}</p>`:""}
          ${items.map(({file,original},i)=>`<details${file.textVersion?" open":""}>
            <summary>[${i+1}] ${esc(file.path)}${added.has(file.path)?" · "+tr("AIが追加"):""}</summary>${documentText(file,original)}
          </details>`).join("")}</section>`;
      }
      function reviewFile(destination={}) {
        request({action:"review_file",id,...destination},result=>{
          const editing=result.file.mode==="edit";
          const changes=result.changes.map(c=>`<div class="qr-row"><div>
            <small>${tr("変更前")} · ${esc(c.ref||"L"+c.line)}</small>${draft(c.before||"—")}
            <small>${tr("変更後")}</small>${draft(c.after||"—")}</div></div>`).join("");
          const save=()=>request({action:"save_file",id,...destination,preview:result.preview},()=>execution(id));
          show(header,`<section class="discovery-reason">${location(result.file)}
              <strong>${tr(editing?"変更内容を確認":"資料を新規作成")}</strong></section>
              ${sourceList(record.sources,result.changedSources)}
              ${editing?changes||tr("変更なし"):""}
              ${editing?`<details><summary>${tr("保存する全文")}</summary>${documentText(result.file,result.output)}</details>`:documentText(result.file,result.output)}`,
            button("back","戻る")+(editing && !changes?"":button("saveFile",editing?"変更を保存":"保存する",true)),
            {back:()=>execution(id),saveFile:save});
        });
      }
      const excluded=options.excluded || new Set();
      function choose(mode,saveAs=false,restore=null) {
        const current=saveAs?"":note();
        const render=({files,sourceLimit})=>{
          const editing=mode==="edit", creating=!editing && !saveAs;
          const selected=new Set(restore?.sources?.map(f=>f.path));
          const suggestions=restore?.suggestions || new Map();
          const suggested=files?.filter(name=>suggestions.has(name)) || [];
          const preferred=saveAs?extension(record.file?.path):extension(restore?.file.path)||"md";
          const options=Object.entries(formats).filter(([ext])=>!saveAs || !officeEdit(record.file) || [preferred,"md","txt"].includes(ext))
            .map(([ext,title])=>`<option value="${ext}"${ext===preferred?" selected":""}>${title} (.${ext})</option>`).join("");
          const field=editing?`<select name="path" class="ds-input">${files.map(f=>`<option>${esc(f)}</option>`).join("")}</select>`:
            `<input class="ds-input" name="path" placeholder="example.md" maxlength="180" autocomplete="off">`;
          const empty=editing && !files.length;
          const confirm=()=>{
            let path=form.elements.path.value.trim();
            if(!editing && path && !/\.[^/]+$/.test(path))path+="."+form.elements.format.value;
            const destination={mode,path};
            if(saveAs)return reviewFile(destination);
            if(selected.size)destination.sources=[...selected];
            const check=form.querySelector('[data-ahead="checkFile"]');
            const label=check.textContent;
            if(selected.size)check.textContent=tr("資料を読み取り中…");
            request({action:"file_preview",id,...destination},preview=>execution(id,true,{note:current,preview,excluded}))
              .finally(()=>{check.textContent=label;});
          };
          show(header,`<strong>${esc(d.idea)}</strong>
            ${editing?"":`<label class="qr-note">${tr("保存形式")}<select class="ds-input" name="format">${options}</select></label>`}
            <label class="qr-note">${tr(editing?"ファイルを編集":"資料を新規作成")} · data/docs/
              ${empty?tr("編集できる資料がありません。"):field}</label>
            ${creating && (files.length||selected.size)?`<section class="ahead-sources">
              <div class="ahead-source-title"><strong>${tr("参照資料（任意）")}</strong><span aria-live="polite"></span></div>
              <small>${tr("複数選ぶと、内容をまとめて新しい資料を作ります。")} ${tr("PDF・PNG・JPEGは文字のみ参照できます。")}</small>
              ${suggested.length?`<small>${tr("候補を先頭に表示しています。上限のときは先に選択を外してください。")}</small>`:""}
              <div class="qr-row"><div><small role="status">${tr("題名・下書き・補足だけをAIに渡し、定額枠で1回検索します。候補は空き枠に追加します。")}</small></div>
                ${button("findSources","AIに資料を探してもらう")}
              </div>
              ${files.length>6?`<input class="ds-input" type="search" name="filter" aria-label="${tr("ファイル名で絞り込む")}" placeholder="${tr("ファイル名で絞り込む")}">`:""}
              <div class="ahead-source-options">${[...new Set([...suggested,...selected,...files])].map(name=>`<label>
                <input type="checkbox" name="source" value="${esc(name)}" ${selected.has(name)?"checked":""}>
                <span>${esc(name)}${suggestions.has(name)?`<br><small>${esc(suggestions.get(name))}</small>`:""}</span></label>`).join("")}</div>
            </section>`:""}
            <small>${tr("Word・Excel・PowerPoint・Markdown・テキスト（8,000文字まで）")}</small>`,
            button("back","戻る")+(empty?"":button("checkFile","内容を確認",true)),
            {back:()=>execution(id,!saveAs,{note:current,preview,excluded}),checkFile:confirm,submit:empty?null:confirm});
          const picker=body.querySelector(".ahead-source-options");
          if(picker){
            const boxes=[...picker.querySelectorAll("input")],filter=form.elements.filter;
            const find=body.querySelector('[data-ahead="findSources"]');
            const update=()=>{
              find.disabled=find.dataset.running==="1" || selected.size>=sourceLimit;
              const term=filter?.value.trim().toLowerCase()||"";
              body.querySelector(".ahead-source-title span").textContent=selected.size+" / "+sourceLimit;
              for(const box of boxes){
                box.disabled=!box.checked && selected.size>=sourceLimit;
                box.parentElement.hidden=!box.checked && !box.value.toLowerCase().includes(term);
              }
            };
            picker.onchange=({target})=>{
              if(target.checked)excluded.delete(target.value);
              else excluded.add(target.value);
              if(target.checked)selected.add(target.value);
              else selected.delete(target.value);
              update();
            };
            handlers.findSources=bindSourceSearch(picker,boxes,selected,sourceLimit,filter,update,
              {id,revision:data.revision,note:current});
            if(filter)filter.oninput=update;
            update();
          }
          if(!editing){
            const {format,path}=form.elements;
            const suffix=/\.(md|markdown|txt|docx|xlsx|pptx)$/i;
            format.onchange=()=>{
              path.placeholder="example."+format.value;
              if(suffix.test(path.value))path.value=path.value.replace(suffix,"."+format.value);
            };
            path.oninput=()=>{
              const ext=extension(path.value);
              if(suffix.test(path.value) && formats[ext])format.value=ext;
            };
            format.onchange();
            if(restore)path.value=restore.file.path;
          }
        };
        if(!saveAs)request({action:"file_list",id,purpose:mode==="new"?"source":"edit"},render);
        else render({});
      }
      const preview=options.preview;
      const refs=preview?.sources?.map(s=>s.file) || [];
      const reselect=suggestions=>choose("new",false,{file:preview.file,sources:refs,suggestions});
      const actions={
        back:()=>review(d),reloadRun:refresh,
        newFile:()=>choose("new"),editFile:()=>choose("edit"),
        clearFile:()=>execution(id,true,{note:note()}),
        changeSources:()=>reselect(),
        execute:()=>request({action:"execute",id,note:note(),...(preview?{file:preview.file}:{}),
          ...(refs.length?{sources:refs}:{})},()=>execution(id)),
        cancelRun:()=>request({action:"cancel_execution",id},()=>execution(id)),
        copyRun:()=>copyText(record.output,tr("コピーしました")),
        reviewFile:()=>reviewFile(),saveAs:()=>choose("new",true),
        openFile:()=>{dlg.close();openDoc(record.saved);},
        reviewed:()=>request({action:"read_execution",id}),
        retry:()=>{
          execution(id,true);
          if(record.sources?.length)return choose("new",false,record);
          if(record.file && record.state==="needs_input"){
            request({action:"file_preview",id,mode:record.file.mode,path:record.file.path},
              preview=>execution(id,true,{preview}));
          }
        }
      };
      if(!record || editNote) {
        show(header,`<strong>${esc(d.idea)}</strong>
          ${draft(d.text)}
          ${record?.remaining?`<strong>${esc(record.remaining)}</strong>`:""}
          ${preview?`<section class="discovery-reason">${location(preview.file)}
            <strong>${tr(preview.file.mode==="edit"?"ファイルを編集":"資料を新規作成")}</strong>
            <div>${button("clearFile","戻る")} ${preview.file.mode==="new"?button("changeSources","選び直す"):""}</div>
            </section>${documentText(preview.file,preview.original)}<div data-preview-sources${preview.sources?.length?"":" hidden"}>${sourcePreview(preview.sources)}</div>`:
            `<div>${button("newFile","資料を新規作成")} ${button("editFile","ファイルを編集")}</div>`}
          <label class="qr-note">${tr("補足（任意）")}<textarea class="ds-input" name="note" maxlength="600">${esc(options.note??record?.note??"")}</textarea></label>
          ${preview?.file.mode==="new"?`<section class="ahead-sources" data-source-gaps>
            <label><input type="checkbox" name="autoGaps" checked> ${tr("作成前に不足を自動確認")}</label>
            <small>${tr("不足やエラーがあれば作成前に止まります。")}</small>
            <div><label><input type="checkbox" name="autoAdd"> ${tr("不足資料をAIが自動追加")}</label></div>
            <small>${tr("data/docs の候補の本文を最大3件AIに渡し、定額枠で追加1回まで再確認します。")}</small>
            <div class="qr-row"><div><small>${tr("題名・下書き・補足と選択した本文をAIに渡し、定額枠で1回確認します。")}</small></div>
              ${button("checkGaps","AIに不足を確認してもらう")}</div>
            <div role="status"></div></section>`:""}
          <p>${tr(preview?"題名・下書き・補足と表示した本文をAIに渡し、定額プランで1回実行します。保存前に確認できます。":"この題名・下書き・補足をAIに渡し、定額プランで1回だけ実行します。文章の作成までで、送信やタスク変更はしません。")}</p>`,
          button("back","戻る")+button("execute","この内容で実行",true),actions);
        if(preview?.file.mode==="new"){
          bindGapCheck(form,{id,revision:data.revision,file:preview.file,sources:refs},handlers,reselect,
            preview,excluded,added=>{
              const box=body.querySelector("[data-preview-sources]");
              box.innerHTML=sourcePreview(preview.sources,added);
              box.hidden=false;
            });
        }
        return;
      }
      show(header,`<section class="discovery-reason"><small>${tr(runLabels[record.state])}</small>
          <strong>${esc(d.idea)}</strong>
          ${record.saved?`<small>${esc(record.saved)}</small>${openSaved(record.saved)}`:record.file?location(record.file):""}</section>
        ${sourceList(record.sources)}
        ${record.output?documentText(record.file,record.output):""}
        ${record.output && !record.saved?`<div>${record.file?button("reviewFile","変更内容を確認",true):""}
          ${button("saveAs",record.file?"別名で保存":"資料として保存")}</div>`:""}
        ${record.remaining?`<div class="qr-row"><div><small>${tr("確認が必要")}</small>${esc(record.remaining)}</div></div>`:""}
        ${waiting?`<p>${tr("閉じても処理は続きます。実行開始後の取り消しは結果の保存だけを止めます。")}</p>`:""}
        <details><summary>${tr("元の記録")}</summary>${draft(d.text)}<p>${esc(record.note)}</p></details>`,
        button("back","戻る")+(waiting?button("cancelRun","依頼を取り消す")+button("reloadRun","再読み込み"):
          (record.output?button("copyRun","成果物をコピー",!record.file):d.canExecute?button("retry","再試行",true):"")+
          (record.read?"":button("reviewed","確認済み"))),actions);
      if(waiting)poll=setTimeout(()=>{if(dlg.open && !busy)refresh();},5000);
    }
    function review(d) {
      if(d.compare)return WorkCompare.open(ui,d);
      const actions={dismiss:()=>request({action:"dismiss",id:d.id}),copy:()=>copyText(d.text,tr("コピーしました"))};
      const project=d.rule.project, canVote=d.valid && automatic(d.rule.kind);
      const source=d.rows[0];
      const learned=d.idea?[cues[source.preferredCue],formats[source.preferredFormat]].filter(Boolean).map(x=>tr(x)).join(" · "):"";
      const decide=vote=>request({action:"feedback",id:d.id,vote},()=>{
        if(d.idea && vote==="accept")review(data.history.find(item=>item.id===d.id));
        else learning(project);
      });
      actions.register=()=>request({action:"read"},()=>{
        const saved=data.history.find(item=>item.id===d.id);
        if(!saved)return list();
        if(!saved.canAdd)return review(saved);
        dlg.close();
        addTask({project:project.id,title:saved.idea});
      });
      actions.accept=()=>decide("accept");
      actions.reject=()=>{
        const choices={back:()=>review(d)};
        const reasons=["reject_task","reject_format","reject"].map(vote=>{
          choices[vote]=()=>decide(vote);
          return button(vote,votes[vote]);
        }).join("");
        show(tr("案を却下"),`<strong>${esc(d.idea||d.rows[0].title)}</strong><p>${tr(notice)}</p>
          <section>${reasons}</section>`,button("back","戻る"),choices);
      };
      actions.delegateWork=()=>execution(d.id);
      actions.back=()=>learning(project);
      actions.undo=()=>request({action:"undo_feedback",id:d.id},()=>review(data.results.find(item=>item.id===d.id)));
      show(label(d.rule),`${d.vote?`<strong>${esc(d.decided.slice(0,10))} · ${tr(votes[d.vote])}</strong>`:!d.valid?`<p class="ahead-warning">${tr("元の仕事が変わりました。内容を見直してください。")}</p>`:""}
        ${d.format?`<section class="discovery-reason">
          <small>${d.idea?tr(scopes.idea):esc(facts(source))}</small><strong>${esc(d.idea||d.rows[0].title)}</strong>
          ${d.idea?`<div><small>${tr("元の記録")} · ${esc(source.title)}</small><br>
            <small>${tr("反映した好み")} · ${esc(learned)}</small></div>`:""}
          <div><b>${tr("AIが選んだ理由")}</b><p>${esc(d.why)}</p></div>
        </section><strong>${tr(formats[d.format])}</strong>`:`<strong>${esc(d.rule.brief||tr(examples[d.rule.kind]))}</strong>`}

        <div class="ahead-draft">${esc(d.text)}</div>
        <details><summary>${tr("元の記録")} · ${d.rows.length}</summary>${rows(d.rows)}</details>
        ${d.idea && d.vote==="accept"?`<div class="qr-row"><div>${tr(d.execution?runLabels[d.execution.state]:"AIに実行を任せる")}</div>
          ${d.execution || d.canExecute?button("delegateWork",d.execution?"開く":"依頼内容を確認",true):tr(data.paused?"一時停止中":"対象なし")}</div>`:""}
        ${d.idea && (canVote || d.vote==="accept")?`<div class="qr-row"><div><small>${tr(d.canAdd===false?"同じ題名があるか、大枠を利用できません。":"採用後に内容を確認してタスクに追加できます。")}</small></div>
          ${d.canAdd?button("register","タスクを追加",true):""}</div>`:""}
        ${canVote?`<div class="qr-row"><div><small>${tr(notice)}</small></div>
          ${button("reject","案を却下")}${button("accept","案を採用",true)}</div>`:""}`,
        d.vote?button("back","好みと履歴")+button("undo","判断を取り消す")+(d.vote==="accept"?button("copy","コピー"):""):
          button("list","一覧")+button("dismiss","案を破棄")+(d.valid?button("copy","コピー",!canVote):""),actions);
    }
    form.onsubmit=e=>{e.preventDefault();if(!busy)handlers.submit?.();};
    form.onclick=e=>{
      const key=e.target.closest("[data-ahead]")?.dataset.ahead;
      if(!key || busy)return;
      if(key==="reload")request({action:"read"});
      else handlers[key]?.();
    };
    dlg.onclose=()=>{clearTimeout(poll);dlg.remove();host.querySelector("button")?.focus();};
    dlg.oncancel=e=>{if(busy)e.preventDefault();};
    document.body.append(dlg);
    dlg.showModal();
    show("","","",{});
    request({action:"read"},()=>{
      const result=data.results.find(d=>d.id===resultId && inScope(d.rule.project));
      if(resultId && data.executions.some(x=>x.id===resultId))execution(resultId);
      else if(result)review(result);
      else list();
    });
  }
  customElements.define("work-ahead",WorkAhead);
})();
