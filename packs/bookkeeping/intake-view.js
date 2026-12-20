// The frame sees counts and problems only. Collection always starts with a chat draft.
window.BKIntake=({month,draw})=>{
  const {esc,yen}=DSUI;
  let status={};
  const jobs={
    mail:{title:"請求メール",action:"メールを点検",hint:"専用ラベルと送信元の両方で絞ります。本文・添付を確認し、リンクだけの請求は保留します。",
      request:"請求メールの原本候補を点検して。対象のGmail、専用ラベル、送信元を確認し、未指定なら先に聞いてください。既読化・送信・削除はしないでください。",
      cells:r=>[["対象メール",r.messages+"通"],["証憑の登録候補",r.pending+"点"],["今回の新規保存",r.added+"点"],["要確認",r.held+"通"]]},
    bank:{title:"入出金明細",action:"明細を照合",hint:"CSVと口座の開始・終了残高を照合します。銀行からの自動取得は未接続です。",
      request:"明細CSVの取込前の照合をして。対象口座、期間、ファイル、開始・終了残高の不足分を先に聞いてください。",
      cells:r=>[["明細",r.count+"件"],["新規候補",r.added+"件"],["入金",yen(r.incoming)],["出金",yen(r.outgoing)],["終了残高",yen(r.closing)],["重複除外",r.skipped+"件"]]},
    scan:{title:"紙の領収書",action:"画像を点検",hint:"紙原本を保管してください。画像の解像度・色、入力期限、仕訳との関連、目視確認の記録を点検します。",
      request:"紙の領収書のスキャンを点検して。証憑IDと確認資料を確認し、不明点は未確認で残してください。紙の廃棄は案内しないでください。",
      cells:r=>[["確認が必要な項目",r.held+"件"],["原本","紙を保管"],["推定解像度",r.dpi?.length?r.dpi.join(" × ")+" dpi":"未確認"]]}
  };
  async function load(){
    try{
      const saved=await DayShirube.call("store.get",{group:"intake",key:"status"});
      status=saved==null?{}:saved.v===1?saved:null;
    }catch{status=null;}
  }
  const button=(key,title)=>`<button class="ds-btn sm" data-act="intake-${key}">${esc(title)}</button>`;
  function view(){
    return `<div class="bk-f"><div id="bk-inbox"></div><details><summary>取込点検・CSV・紙の領収書</summary><div class="ds-bar"><div class="ds-h">取込前の点検</div><span class="ds-spacer"></span>${button("refresh","再読込")}</div>
      <p class="bk-memo">各項目の最終保存結果です。点検ボタンで ${esc(month())} の依頼文を開きます。仕訳は自動で作りません。</p>
      ${!status?'<p class="bk-warn">点検結果を読み込めません。再読込してください。</p>':""}
      ${Object.entries(jobs).map(([key,j])=>{
        const r=status?.[key];
        return `<section class="ds-card"><div class="ds-bar"><div class="ds-h">${j.title}</div><span class="ds-spacer"></span>${button(key,j.action)}</div>
          <p>${j.hint}</p>${!r?(status?"<small>保存結果なし</small>":""):`<small>対象 ${esc(r.month)}　${esc(r.at.slice(0,16).replace("T"," "))} 保存</small>
          ${r.error?`<p class="bk-warn">${esc(r.error)}</p>`:`<div class="bk-f-grid">${j.cells(r).map(([l,v])=>`<div><small>${l}</small><strong>${esc(v)}</strong></div>`).join("")}</div>
          ${(r.issues||[]).map(x=>`<div class="bk-memo">・${esc(x)}</div>`).join("")}`}`}</section>`;
      }).join("")}</details></div>`;
  }
  async function click(el){
    const key=el.dataset.act.slice(7);
    if(key==="refresh"){await load();draw();return;}
    if(jobs[key])return DSUI.chat(`会計帳簿の${month()}分。${jobs[key].request} まず intake.py で保存せずに結果を示してください。仕訳・承認・証憑登録は行わないでください。`,{draft:true});
  }
  return {load,view,click};
};
