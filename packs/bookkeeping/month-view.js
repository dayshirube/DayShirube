// Monthly review is read-only. Only a user-sent draft can start task registration.
window.BKMonthView = ({current,read,go,reload}) => {
  const {esc}=DSUI;
  const stateName={done:"完了",doing:"進行中",todo:"未着手",waiting:"待ち",cancelled:"中止",canceled:"中止"};
  const view=()=>'<section class="ds-card bk-month" id="bk-month-check" aria-live="polite">月末の記録を確認中…</section>';
  async function linked() {
    const group="followup", refs=new Map();
    for(const key of Object.keys(await DayShirube.call("store.list",{group})||{})) {
      const rec=await DayShirube.call("store.get",{group,key});
      if(rec?.v!==1 || !rec.links) throw Error();
      for(const [id,task] of Object.entries(rec.links)) refs.set(id,{task,key});
    }
    const projects=await DayShirube.call("projects.list");
    if(!Array.isArray(projects))throw Error();
    const tasks=new Map();
    if(refs.size) for(const t of await DayShirube.call("tasks.list")) {
      if(t.id) tasks.set(t.id,t.status);
    }
    return {refs,projects,tasks};
  }
  const refresh='<button class="ds-btn sm" data-mc="refresh">再点検</button>';
  async function mount() {
    const root=document.getElementById("bk-month-check"), month=current();
    document.querySelector('#tabs [data-v="monthly"]')?.scrollIntoView({block:"nearest",inline:"nearest"});
    try {
      const [{issues,notes},data]=await Promise.all([read(),linked().catch(()=>null)]);
      if(!root.isConnected)return;
      const {refs,projects,tasks}=data||{refs:new Map(),projects:[],tasks:new Map()};
      const groups=new Map(), open=new Set(issues.map(x=>x.id));
      for(const item of issues) {
        if(!groups.has(item.group))groups.set(item.group,[]);
        groups.get(item.group).push(item);
      }
      const taskLink=({task})=>'<button class="ds-btn sm ghost" data-mc="task" data-task="'+esc(task)+'">'+
        esc(task)+"　"+esc(stateName[tasks.get(task)]||tasks.get(task)||"状態未取得")+'</button>';
      const issueRow=x=>{
        const ref=refs.get(x.id);
        return `<div class="bk-mc-line">
          <label>${ref||!data?"":`<input type="checkbox" value="${x.id}" aria-label="${esc(x.action+" "+x.id.slice(0,8))}">`}
          <span><b>${esc(x.category)}</b>　${esc(x.why)}<small>${esc(x.action)}　·　${x.id.slice(0,8)}</small></span></label>
          <div class="bk-mc-ops">${ref?taskLink(ref)+(tasks.get(ref.task)==="done"?'<span class="bk-low">帳簿は要確認</span>':""):
            data?`<label hidden>期限（任意）<input type="date" aria-label="${esc(x.category)}の期限"></label>`:""}
          <button class="ds-btn sm ghost" data-mc="go" data-tab="${x.tab}">${esc(x.tabName)}へ</button></div></div>`;
      };
      const cards=[...groups.values()].map(list=>`<article class="bk-mc-item">
        <strong>${esc(list[0].label)}</strong>${list.map(issueRow).join("")}</article>`).join("");
      const previous=[...refs].filter(([id,v])=>v.key===month&&!open.has(id));
      root.innerHTML=`<div class="ds-bar"><div class="ds-h">${month}　月末点検</div><span class="ds-spacer"></span>${refresh}</div>
        <div class="bk-mc-summary"><span>確認項目 <b>${issues.length}</b></span>${data?`<span>タスク登録済み <b>${issues.filter(x=>refs.has(x.id)).length}</b></span>`:""}</div>
        <p class="bk-memo">契約・異常値・残高・証憑は当月、承認待ち・消込は月末まで、申告は年単位で確認します。未払は期限超過を意味しません。タスク完了後も帳簿を再点検します。</p>
        ${notes.map(n=>'<p class="bk-warn">'+esc(n)+'</p>').join("")}
        ${!data?'<p class="bk-warn">タスクを取得できません。パックの「タスクと大枠を読む」権限を確認し、再点検してください。</p>':""}
        ${cards||'<p>一覧に表示する項目はありません。</p>'}
        ${previous.length?`<details><summary>今回の点検対象から外れたタスク（${previous.length}）</summary><p class="bk-memo">元のタスクは自動で完了しません。</p>${previous.map(([,ref])=>taskLink(ref)).join(" ")}</details>`:""}
        ${data&&issues.some(x=>!refs.has(x.id))?`<div class="bk-mc-foot">
          <p class="bk-memo">登録する項目だけを選んでください。期限は空欄にできます。依頼文を送信した後に「再点検」で反映します。</p>
          <div class="ds-bar"><select class="ds-input" aria-label="タスクの登録先"><option value="">登録先の大枠を選択</option>
          ${projects.filter(p=>/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(p.id)).map(p=>`<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("")}</select>
          <button class="ds-btn" data-mc="draft" disabled>0件の登録を依頼</button></div></div>`:""}`;
      const button=root.querySelector('[data-mc="draft"]'),project=root.querySelector("select");
      const checked=()=>[...root.querySelectorAll('input[type="checkbox"]:checked')];
      const sync=()=>{
        if(!button)return;
        const n=checked().length;
        button.textContent=n+"件の登録を依頼";
        button.disabled=!n||!project.value||n>30;
        if(n>30)DSUI.toast("一度に30件まで選べます");
      };
      root.onchange=e=>{
        if(e.target.type==="checkbox")e.target.closest(".bk-mc-line").querySelector(".bk-mc-ops label").hidden=!e.target.checked;
        sync();
      };
      root.onclick=async e=>{
        const el=e.target.closest("[data-mc]");
        if(!e.isTrusted||!el)return;
        try{
          if(el.dataset.mc==="refresh")return await reload();
          if(el.dataset.mc==="go")return go(el.dataset.tab);
          if(el.dataset.mc==="task"){
            if(!await DSUI.openTask(el.dataset.task)) DSUI.toast("タスクを開けません。ボードで確認してください");
            return;
          }
          if(el!==button||button.disabled)return;
          const args=[],titles=[];
          for(const box of checked()){
            const x=issues.find(i=>i.id===box.value),date=box.closest(".bk-mc-line").querySelector("input[type=date]");
            if(!date.reportValidity())return;
            args.push(x.id+":"+x.token+(date.value?":"+date.value:""));
            titles.push(x.category+" "+x.id.slice(0,8)+(date.value?" "+date.value:""));
          }
          const text=`会計帳簿の月末点検で選んだ${args.length}件を大枠 ${project.value} に登録して。優先度は中、日付なしは期限なしです。\n${titles.join("、")}\nbookkeeping の review_tasks.py ${month} --project ${project.value} --add ${args.join(" ")}\nこの指定だけを再点検して登録し、結果のタスク番号を教えて。変更時は中断し、別の方法で追加しないで。仕訳・支払・申告は変更しないで。`;
          button.disabled=true;
          await DSUI.chat(text,{draft:true});
        }catch(err){DSUI.toast(err.message||String(err),{kind:"err"});}
        finally{sync();}
      };
    }catch(err){root.innerHTML=refresh+'<p class="bk-low">'+esc(err.message||"月末の記録を読み直してください")+'</p>';root.querySelector("button").onclick=reload;}
  }
  return {view,mount};
};
