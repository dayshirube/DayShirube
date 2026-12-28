/* Explicit review on each PC. A changed preview cannot be applied. */
"use strict";
document.addEventListener("click", async event => {
  if (!event.target.closest("[data-portable]")) return;
  const dlg = document.createElement("dialog");
  dlg.className = "ask portable-sync";
  dlg.style.width = "min(44rem,94vw)";
  dlg.style.maxHeight = "90dvh";
  dlg.style.overflow = "auto";
  dlg.innerHTML = `<form method="dialog"><header class="ask-head"><h3>${tr("スキル・AIの約束・時間割をそろえる")}</h3>${closeBtn("", { cls: "", escKey: true, submit: true })}</header>
    <p class="sub">${tr("手動で1件ずつ反映します。Cloudに保存する内容と、受け取る指示やコードを確認してください。")}</p>
    <select class="ds-input" disabled aria-label="${tr("対象")}"></select>
    <div role="status" class="sub"></div><div data-review></div>
    <div class="row" data-portable-actions style="display:flex;gap:8px;flex-wrap:wrap"></div></form>`;
  document.body.append(dlg);
  dlg.onclose = () => dlg.remove();
  showDismissibleDialog(dlg);
  const pick=dlg.querySelector("select"), review=dlg.querySelector("[data-review]"), status=dlg.querySelector("[role=status]"), buttons=dlg.querySelector("[data-portable-actions]");
  pick.style.maxWidth="100%";
  let shown;
  async function ask(action, extra={}) {
    pick.disabled=true;
    buttons.innerHTML="";
    review.innerHTML="";
    status.textContent=tr("確認中…");
    try {
      const r = await api("/api/task-sync",{action:"portable-"+action,...extra});
      status.textContent="";
      return r;
    } catch(e) {
      status.textContent=e.code==="unknown_kind"?tr("この接続先では、まだ使えません"):e.code?tsWhy(e.code):e.message;
      return null;
    } finally {pick.disabled=!pick.options.length;}
  }
  function option(action,title) {
    const b=document.createElement("button");
    b.type="button"; b.className="btn sm"; b.textContent=tr(title);
    b.onclick=async()=>{
      const key=pick.value, code=shown.code;
      if(!await askOk(tr(title)+"\n"+key,{ok:tr(title),danger:action==="stop"}))return;
      if(!dlg.open || key!==pick.value || shown.code!==code)return;
      if(await ask(action,{key,code})){
        dlg.close(); tsLoad(true); toast(tr("反映しました"),"ok");
      }
    };
    buttons.append(b);
  }
  pick.onchange=async()=>{
    shown=await ask("preview",{key:pick.value});
    if(!shown)return;
    const show=(label,text)=>`<b>${tr(label)}</b><pre style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:26vh;overflow:auto" dir="auto">${esc(text)}</pre>`;
    review.innerHTML=(shown.diff?show("変更点（このPC → Cloud）",shown.diff):"")+
      (shown.mine?show("この PC",shown.mine):"")+(shown.theirs?show("Cloud",shown.theirs):"");
    if(shown.same) status.textContent=tr("変更なし");
    if(!shown.same && shown.mine)option("send","このPCの内容でCloudを更新");
    if(!shown.same && shown.theirs)option("receive","承認してこのPCに反映");
    if(shown.unit)option("stop","PCには残してCloudから削除");
  };
  const list=await ask("list");
  if(!list)return;
  for(const key of list.keys)pick.add(new Option(key,key));
  if(!list.keys.length){status.textContent=tr("対象なし");return;}
  pick.disabled=false;
  const blank=new Option(tr("選んでください"),"",true,true);
  blank.disabled=true;pick.add(blank,0);pick.value="";
});
