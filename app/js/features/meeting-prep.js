/* Choose a demo once and keep the report, agenda and checklist consistent. */
"use strict";

(() => {
  const act = (id, text, primary=false) =>
    `<button type="button" data-prep="${id}" class="btn sm${primary?" primary":""}">${tr(text)}</button>`;
  const eventName = m => m.day+" · "+m.time+" · "+m.title;
  const inScope = project => !state.proj.size || state.proj.has(project);
  const visible = data => data.entries.filter(x=>inScope(x.rows[0].project));
  const first = data => visible(data).find(x=>x.status==="pending" && x.valid);
  const available = data => data.events.filter(e=>
    (!e.projects.length || e.projects.some(inScope)) && !data.entries.some(x=>x.event.key===e.key))
    .map(e=>e.transfer?.project && !inScope(e.transfer.project)?{...e,transfer:null}:e);
  const send = body => api("/api/meeting-prep",body);
  const status = x => tr(x.status==="adopted"?"採用済み・未送信":!x.valid?"要再確認":x.status==="held"?"保留中":"判断待ち");
  const row = (head, body, controls="") =>
    `<div class="qr-row"><div><small>${esc(head)}</small><div class="prep-doc">${esc(body)}</div></div>${controls}</div>`;
  function summary(x, i) {
    const v=x.variants[i], names = ids=>ids.map(id=>x.rows.find(r=>r.id===id).title).join(" / ");
    const q=tr("質疑")+" "+uiMinutes(v.questions);
    const report=eventName(x.event)+"\n"+tr("完了")+" · "+names(v.report)+"\n"+tr("実演")+" · "+names(v.demo)+"\n"+q;
    const [h,min]=x.event.time.split("-")[0].split(":").map(Number);
    let cursor=60*h+min;
    const clock=()=>[Math.floor(cursor/60),cursor%60].map(n=>String(n).padStart(2,"0")).join(":");
    const agenda=v.agenda.map(([id,n])=>{
      const start=clock();
      cursor+=n;
      return start+"  "+names([id])+" · "+uiMinutes(n);
    }).concat(clock()+"  "+q).join("\n");
    const checklist=v.demo.map(id=>tr("「{title}」の実演例を用意",{title:names([id])}));
    for(const id of v.demo) {
      const question=x.suggestion?.questions[id];
      if(question) checklist.push(tr("AIの想定質問")+" · "+names([id])+" — "+question);
    }
    if(v.reserve.length) checklist.push(tr("予備")+" · "+names(v.reserve));
    return [report,agenda,checklist.join("\n")];
  }

  class MeetingPrep extends HTMLElement {
    connectedCallback() {
      this.onclick = e=>{
        const action=e.target.closest("[data-prep]")?.dataset.prep;
        if(action && !document.querySelector(".prep-dialog")) openDialog(this,action);
      };
      const token=this.token={};
      send({action:"read"}).then(data=>{
        if(this.isConnected && token===this.token) this.update(data);
      }).catch(()=>{if(this.isConnected && token===this.token)this.innerHTML=act("list","会議の準備");});
    }
    disconnectedCallback() { clearTimeout(this.refreshTimer); }
    update(data) {
      this.token=null;
      clearTimeout(this.refreshTimer);
      if(data.jobs.length && this.isConnected) this.refreshTimer=setTimeout(()=>this.connectedCallback(),30000);
      const active=first(data);
      const next=available(data).find(m=>m.transfer && !m.transfer.blocked);
      const current=active?.event || next;
      this.innerHTML=current ? `<section class="prep-bar"><div><small>${esc(eventName(current))}</small><strong>${tr(!active?"週報の転記候補":active.suggestion?"AIの準備案":active.variants.length===1?"下書きを確認":"質疑に何分残しますか？")}</strong></div>
        ${act("list","一覧")}${act("first",active?"下書きを確認":"転記を試す",true)}</section>` :
        `<div style="margin-bottom:12px">${act("list","会議の準備")}</div>`;
    }
  }

  async function openDialog(host, initial) {
    let data, busy=false;
    const dlg=document.createElement("dialog");
    dlg.className="qr-dialog prep-dialog";
    dlg.setAttribute("aria-labelledby","prep-title");
    dlg.innerHTML=`<form><header><h3 id="prep-title" tabindex="-1">${tr("会議の準備")}</h3><p></p></header>
      <div class="qr-body"></div><p class="qr-error" role="alert" hidden></p><footer></footer></form>`;
    const $p=q=>dlg.querySelector(q), form=$p("form"), body=$p(".qr-body"), error=$p("[role=alert]");
    let actions={};
    function paint(hint, html, footer, handlers) {
      error.hidden=true;
      $p("header p").textContent=hint;
      body.innerHTML=html;
      body.scrollTop=0;
      $p("footer").innerHTML=act("close","閉じる")+footer;
      actions={...handlers,close:()=>dlg.close(),list};
      $p("h3").focus({preventScroll:true});
    }
    async function request(args, show) {
      if(busy) return;
      busy=true;
      form.inert=true;
      error.hidden=true;
      try {
        data=await send({...args,revision:data?.revision});
        document.querySelector("meeting-prep")?.update(data);
        if(dlg.open) show();
      } catch(ex) {
        error.hidden=false;
        error.textContent=tr(ex.message)+" ";
        error.insertAdjacentHTML("beforeend",act("reload","読み直す"));
      } finally {
        busy=false;
        form.inert=false;
      }
    }
    function list() {
      const handlers={}, items=visible(data);
      const next=available(data);
      const records=items.slice().sort((a,b)=>Number(b.valid)-Number(a.valid) || (a.valid?1:-1)*eventName(a.event).localeCompare(eventName(b.event)));
      const html=records.map((x,i)=>{
        handlers["view"+i]=()=>review(x);
        return row(status(x),eventName(x.event),act("view"+i,"開く"));
      }).join("");
      const jobs=data.jobs.filter(j=>inScope(j.project.id)).map((j,i)=>{
        handlers["stopAuto"+i]=()=>request({action:"cancel_schedule",series:j.series,localRevision:data.localRevision},list);
        const label={scheduled:"準備を予約済み",running:"AIが準備中",prepared:"AIの準備案",failed:"準備できませんでした",
          unavailable:"AIを利用できません",changed:"要再確認",cancelled:"停止済み",empty:"対象の完了記録を確認してください。"};
        const timing=[j.agent==="codex"?"Codex":"Claude Code",j.project.name,tr("{n}分前",{n:j.lead}),
          tr(j.weekly?"毎週":"今回だけ")].join(" · ");
        const title=(data.paused?tr("一時停止中")+" · ":"")+timing;
        return row(title,eventName({...j,day:j.last||j.next||j.day})+" · "+tr(label[j.status]||"要再確認"),
          act("stopAuto"+i,"停止する"));
      }).join("");
      const choices=next.map((e,i)=>{
        handlers["new"+i]=()=>edit(e);
        const groups=data.groups.filter(g=>inScope(g.id) && (!e.projects.length || e.projects.includes(g.id)));
        const allow=groups.length && e.minutes>=2 && !e.transfer && !data.attempted.includes(e.key) &&
          !data.jobs.some(j=>j.series===e.series);
        if(allow) handlers["ahead"+i]=()=>schedule(e,groups);
        return row(e.transfer?tr(e.transfer.blocked?"転記を保留中":"週報の転記候補"):tr("予定"),eventName(e),
          act("new"+i,"準備する")+(allow?act("ahead"+i,"AIに先回りを頼む"):""));
      }).join("");
      paint(tr("今日から7日先までの会議と保存した下書き"),jobs+choices+html||tr("対象の会議がありません。"),"",handlers);
    }
    function schedule(m,groups) {
      const field=(name,title,n)=>`<label class="qr-note">${tr(title)}<input type="number" name="${name}" min="1" max="${m.minutes-1}" value="${n}" required></label>`;
      paint(eventName(m),`
        <strong>${tr("AIに先回りを頼む")}</strong>
        <label class="qr-note">${tr("対象の大枠")}<select class="ds-input" name="project" required>
          ${groups.length>1?'<option value="">—</option>':""}
          ${groups.map(g=>`<option value="${esc(g.id)}">${esc(g.name)}</option>`).join("")}</select></label>
        <div class="prep-min">
          <label class="qr-note">AI<select name="agent" class="ds-input"><option value="codex">Codex</option><option value="claude">Claude Code</option></select></label>
          <label class="qr-note">${tr("準備を始める時刻")}<select name="lead" class="ds-input">
            ${[30,120,1440].map(n=>`<option value="${n}" ${n===120?"selected":""}>${tr("{n}分前",{n})}</option>`).join("")}</select></label>
        </div>
        <div class="prep-min">${field("minutes","実演1件（分）",Math.min(5,Math.floor(m.minutes/3)||1))}${field("minimum","質疑の下限（分）",Math.min(5,Math.floor(m.minutes/2)))}</div>
        ${m.weekly?`<label><input type="checkbox" name="weekly"> ${tr("毎週続ける")}</label>`:""}
        <p>${tr("会議名と、会議日までの7日間に更新した完了タスクの題名を最大8件、選んだAIに渡します。")}</p>
        <p>${tr("このPCで会議ごとに1回、定額プランの利用枠を使います。下書きは自動送信しません。")}</p>
        ${data.paused?`<strong>${tr("一時停止中")}</strong>`:""}`,
        act("list","一覧")+`<button class="btn primary" type="submit">${tr("先回りを許可")}</button>`,{
          submit:()=>{
            const fields=form.elements;
            request({action:"schedule",localRevision:data.localRevision,key:m.key,version:m.version,
              project:fields.project.value,weekly:!!fields.weekly?.checked,agent:fields.agent.value,
              lead:+fields.lead.value,minutes:+fields.minutes.value,minimum:+fields.minimum.value},list);
          }
        });
    }
    function edit(m, previous) {
      const rows=data.rows.filter(r=>inScope(r.project) && r.touched>=m.since && r.touched<=m.day &&
        (!m.projects.length || m.projects.includes(r.project)));
      const old=previous?.rows || [], cfg=previous?.settings;
      const trial=m.transfer?.ids;
      const label=r=>esc(r.title+" · "+r.group+" · "+r.touched+" · "+r.id);
      const field=(id,title,n)=>`<label class="qr-note">${tr(title)}<input type="number" name="${id}" min="1" max="1440" value="${n??""}" required></label>`;
      const select=(name,title)=>`<label class="qr-note">${tr(title)}<select name="${name}" class="ds-input"><option value="">—</option></select></label>`;
      const candidate=rows.filter(r=>trial?.includes(r.id));
      if(!rows.length) return paint(eventName(m),tr("この期間の完了記録がありません。"),act("list","一覧"),{});
      paint(eventName(m),`
        <p>${esc(m.since)} – ${esc(m.day)} · ${tr("最終更新日が期間内の完了記録を選びます。")}</p>
        ${m.transfer?row(tr(m.transfer.blocked?"転記を保留中":"週報の転記候補"),m.transfer.blocked?tr("対象を確認してください。"):tr("完了")+" · "+candidate.map(r=>r.title).join(" / ")):""}
        ${select("main","実演")}${select("extra","追加の実演")}
        <div class="prep-min">${field("base","実演（分）",cfg?.base)}${field("plus","追加（分）",cfg?.extra)}${field("minimum","質疑の下限（分）",cfg?.minimum??1)}</div>
        <label><input type="checkbox" name="fixed" ${cfg?.fixed?"checked":""}> ${tr("両方の実演が確定済み")}</label>
        <div id="prep-more"></div><p>${tr("実演する仕事も週報に含めます。送信はしません。")}</p>`,
        act("list","一覧")+`<button class="btn primary" type="submit">${tr("案を準備")}</button>`,{});
      const fields=form.elements, main=fields.main, extra=fields.extra;
      main.required=true;
      const chosen=new Set(previous?old.slice(cfg.count).map(r=>r.id):trial||[]);
      function options(input,items,value) {
        input.innerHTML='<option value="">—</option>'+items.map(r=>`<option value="${esc(r.id)}">${label(r)}</option>`).join("");
        input.value=items.some(r=>r.id===value)?value:"";
      }
      options(main,rows,old[0]?.id);
      function sync() {
        const src=rows.find(r=>r.id===main.value);
        const others=rows.filter(r=>src && r.project===src.project && r.id!==src.id);
        options(extra,others,extra.value);
        fields.plus.disabled=fields.fixed.disabled=!extra.value;
        if(!extra.value)fields.fixed.checked=false;
        const report=others.filter(r=>r.id!==extra.value);
        $p("#prep-more").innerHTML=report.length?`<b>${tr("週報に追加")}</b>`+
          report.map(r=>`<label class="qr-row"><input type="checkbox" name="report" value="${esc(r.id)}" ${chosen.has(r.id)?"checked":""}>${label(r)}</label>`).join(""):"";
      }
      sync();
      if(cfg?.count===2) { extra.value=old[1].id; sync(); fields.fixed.checked=!!extra.value && cfg.fixed; }
      main.onchange=extra.onchange=sync;
      $p("#prep-more").onchange=e=>e.target.checked?chosen.add(e.target.value):chosen.delete(e.target.value);
      actions.submit=()=>{
        const ids=[main.value,extra.value].filter(Boolean), count=ids.length;
        ids.push(...new FormData(form).getAll("report"));
        const refs=ids.map(id=>({id,version:rows.find(r=>r.id===id).version}));
        request({action:"prepare",key:m.key,version:m.version,refs,count,base:+fields.base.value,
          extra:extra.value?+fields.plus.value:1,minimum:+fields.minimum.value,fixed:!!extra.value && fields.fixed.checked,
          transfer:!!trial && ids.every(id=>trial.includes(id))},()=>review(data.entries.find(x=>x.event.key===m.key)));
      };
    }
    function review(x) {
      const m=x.event, key=m.key, saved=x.status==="adopted";
      const current=data.events.find(e=>e.key===key);
      let pick=x.pick??0;
      const run=(action,stay=false)=>request({action,key,pick},()=>{
        if(stay) review(data.entries.find(r=>r.event.key===key));
        else list();
      });
      const handlers={edit:()=>edit(current,x),adopt:()=>run("adopt",true),hold:()=>run("hold"),
        undo:()=>run("undo"),remove:()=>run("remove"),stop:()=>run("stop",true),
        once:()=>run("once",true),repeat:()=>run("repeat",true)};
      const sources=x.rows.map(r=>row(r.group+" · "+r.touched,r.title+" · "+r.id)).join("");
      let html=`<details><summary>${tr("元の記録")} · ${x.rows.length}</summary>${sources}</details>`;
      if(!x.valid) html+=`<p>${tr("会議が始まったか、予定・記録が変わりました。")}</p>`;
      let footer=act("list","一覧");
      if(saved || x.valid) {
        if(!saved && x.variants.length===1 && x.variants[0].reserve.length) {
          html+="<p>"+tr("質疑を確保すると、追加の実演は入りません。")+"</p>";
        }
        if(!saved && x.variants.length===2) {
          html+=`<strong>${tr("質疑に何分残しますか？")}</strong><div class="prep-options">`+
            x.variants.map((v,i)=>{
              handlers["plan"+i]=()=>{pick=i;preview();};
              return `<button class="prep-option" type="button" data-prep="plan${i}">${tr(i?"両方を実演":"最初の仕事だけ実演")}
                <small>${tr("実演")} ${uiMinutes(m.minutes-v.questions)} · ${tr("質疑")} ${uiMinutes(v.questions)}</small>
                <span style="--demo:${100*(m.minutes-v.questions)/m.minutes}%"></span></button>`;
            }).join("")+"</div>";
        }
        html+='<div id="prep-results" class="stack" style="gap:8px" aria-live="polite"></div>';
      }
      function preview() {
        if(!$p("#prep-results"))return;
        body.querySelectorAll(".prep-option").forEach((el,i)=>el.setAttribute("aria-pressed",String(pick===i)));
        $p("#prep-results").innerHTML=summary(x,pick).map((s,i)=>{
          actions["copy"+i]=()=>copyText(s,tr("コピーしました"));
          return row(tr(["週報の末尾","進行表","準備メモ"][i]),s,saved?act("copy"+i,"コピー"):"");
        }).join("");
      }
      if(saved) {
        footer+=act("undo","採用を取り消す");
        if(x.rule) html+=row(tr(x.rule.mode==="once"?"次回のみ":"毎週"),x.rule.next,act("stop","停止する"));
        else if(x.offer) html+=row(tr("週報の転記候補"),
          tr("直近3回と同じ大枠・担当の完了記録を次の週報案に入れます。実演は毎回選びます。"),
          x.transfer?act("repeat","毎週続ける"):act("once","次回だけ試す"));
      } else {
        if(current) footer+=act("edit","条件を変える");
        if(!x.valid || x.status==="held") footer+=act("remove","案を破棄");
        else footer+=act("hold","保留する");
        if(x.valid) footer+=act("adopt","下書きに採用",true);
      }
      paint(eventName(m)+" · "+(x.suggestion?tr("AIの準備案")+" · ":"")+status(x),html,footer,handlers);
      preview();
    }
    form.onsubmit=e=>{e.preventDefault();actions.submit?.();};
    form.onclick=e=>{
      const id=e.target.closest("[data-prep]")?.dataset.prep;
      if(!id || busy)return;
      if(id==="reload") request({action:"read"},list);
      else actions[id]?.();
    };
    dlg.oncancel=e=>{if(busy)e.preventDefault();};
    dlg.onclose=()=>{dlg.remove();host.querySelector("button")?.focus({preventScroll:true});};
    document.body.appendChild(dlg);
    dlg.showModal();
    paint("",loadingNote(tr("読み込み中…")),"",{});
    await request({action:"read"},()=>{
      if(initial==="first" && first(data))return review(first(data));
      const next=available(data).find(e=>e.transfer?.ids);
      if(initial==="first" && next)return edit(next);
      list();
    });
  }
  customElements.define("meeting-prep",MeetingPrep);
})();
