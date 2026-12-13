// Only the optional desktop extension can answer. No local copies of provider data.
const CloudCosts = (() => {
  const yen = n => Number.isFinite(n) ? n.toLocaleString('ja-JP',{
    minimumFractionDigits:2, maximumFractionDigits:2
  })+'円' : '未集計';
  const date = s => DSUI.esc(String(s || ''));
  let current, pending;

  function show(view, data) {
    const {panel,month,profit}=view;
    const messages = {
      empty:'この月の記録はありません。',
      invalid:'費用データの形式を確認してください。',
      error:'読み込めませんでした。Cloudパックの状態を確認してください。',
      disabled:'連携を利用できません。両方のパックと連携拡張の版・有効化を確認してください。',
      timeout:'連携拡張から応答がありません。再読み込みしてください。'
    };
    const ok = data.state==='ok' && data.month===month;
    const {azure,ai,azureDate,aiDate,fx,fixed,unverified} = data;
    const values = [azure,ai].filter(Number.isFinite);
    const total = values.length ? values.reduce((a,b)=>a+b,0) : null;
    const label = values.length===2 ? '利用料合計' : '集計済みの利用料';
    const cost = (title,n,caption) => `<div><span>${title}</span><strong>${yen(n)}</strong>
      <small>${Number.isFinite(n)?caption:'記録なし・集計条件を確認'}</small></div>`;
    const expanded = panel.querySelector('details')?.open;
    const html = `<div class="mg-row"><h2>Cloud の費用</h2>
        <button class="ds-btn sm" data-refresh>再読込</button></div>` +
      (ok ? `<div class="biz-costs">
        ${cost(label,total,values.length===2?'Azure ＋ AI API':'一部のみ・未集計分を除く')}
        ${cost('Azure',azure,date(azureDate)+' まで')}
        ${cost('AI API（円換算）',ai,date(aiDate)+' まで')}
        ${cost('現在の月額固定費',fixed,'合計外・年額は月割り'+(unverified?'・要確認':''))}
      </div>
      <p class="mg-note">Cloudパックの記録を自動表示。手入力との重複を避けるため、簡易損益には加算しません。${Number.isFinite(fx)?'換算は1ドル＝'+fx+'円。':''}</p>
      ${Number.isFinite(profit) && total!=null ? `<details><summary>入力済みの費用に利用料が含まれていない場合</summary>
        <p>簡易損益から集計済みの利用料を引くと <b>${yen(profit-total)}</b> です。固定費の月額換算は引いていません。</p></details>`:''}`
        : `<p>${Object.hasOwn(messages,data.state)?messages[data.state]:messages.invalid}</p>`);
    if (view.rendered !== html) {
      view.rendered=html;
      panel.innerHTML=html;
      if (expanded && panel.querySelector('details')) panel.querySelector('details').open=true;
    }
    panel.hidden=false;
  }

  function refresh() {
    if (!current || document.hidden || current.panel.closest('[hidden]:not(#bizCloud)') || pending) return;
    const view=current;
    const {port1,port2}=new MessageChannel();
    const finish=data=>{
      clearTimeout(timer);
      port1.close();
      if (pending!==port1) return;
      pending=null;
      if (current===view && view.panel.isConnected) show(view,data);
    };
    const timer=setTimeout(()=>finish({state:'timeout'}),8000);
    pending=port1;
    port1.onmessage=e=>finish(e.data || {});
    parent.postMessage({type:'management.cloud.month.v1',month:view.month},'*',[port2]);
  }
  function connect(panel,month,profit) {
    pending?.close();
    pending=null;
    current={panel,month,profit};
    panel.onclick=e=>{if (e.target.closest('[data-refresh]')) refresh();};
    refresh();
  }
  document.addEventListener('visibilitychange',refresh);
  setInterval(refresh,60000);
  return {connect};
})();
