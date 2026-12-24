/* 同じ紙面を画面・印刷・持ち歩き用の HTML に使う。 */
window.TravelBook = (() => {
  "use strict";
  const { esc } = DSUI;   // エスケープ・日付は部品（DSUI）から
  const M = TravelModel;
  function routeDiagram(items) {
    const points = items.filter(M.placed);
    if (!points.length) return "";
    // 日付変更線をまたぐ日程も近い側に展開する。
    const mid = points.reduce((sum,p) => sum + p.lat, 0) / points.length;
    let last = points[0].lon;
    const coords = points.map(p => {
      const lon = last + ((p.lon - last + 540) % 360 + 360) % 360 - 180;
      last = lon;
      return [lon * Math.max(.02, Math.cos(mid * Math.PI / 180)), -p.lat];
    });
    const xs = coords.map(p => p[0]), ys = coords.map(p => p[1]);
    const left = Math.min(...xs), top = Math.min(...ys), dx = Math.max(...xs) - left, dy = Math.max(...ys) - top;
    const scale = Math.min(385 / (dx || .000001), 124 / (dy || .000001));
    const positions = coords.map(([x,y]) => [+(220 + (x-left-dx/2)*scale).toFixed(1), +(86 + (y-top-dy/2)*scale).toFixed(1)]);
    const tags = [];
    positions.forEach(([x,y], i) => {
      const same = tags.find(pin => Math.hypot(pin.x-x,pin.y-y) < 17);
      if (same) same.labels.push(i+1); else tags.push({x,y,labels:[i+1]});
    });
    return '<svg class="tr-route-diagram" viewBox="0 0 440 172" role="img" aria-label="'+tr("座標で見る訪問順。番号は地点一覧に対応します")+'"><rect width="440" height="172" fill="#e9eee6"/><g stroke="#d5dfd3" stroke-width=".8">' +
      Array.from({length:12},(_,i)=>'<path d="M'+i*40+' 0v172"/>').join("") + Array.from({length:6},(_,i)=>'<path d="M0 '+i*35+'h440"/>').join("") +
      '</g><path d="m417 13-4 9 4-2 4 2z" fill="#476452"/><text x="417" y="34" fill="#476452" text-anchor="middle" font-size="9">N</text><polyline points="' +
      positions.map(p=>p.join(",")).join(" ") + '" fill="none" stroke="#39765e" stroke-width="2.3" stroke-dasharray="5 3"/>' +
      tags.map(({x,y,labels}) => { const label = labels.length > 3 ? labels[0]+"…" : labels.join("·"), w = Math.max(24,label.length*7.5+8);
        return '<g><title>'+esc(labels.map(n=>points[n-1].name).join(" / "))+'</title><rect x="'+(x-w/2)+'" y="'+(y-12)+'" width="'+w+'" height="24" rx="12" fill="#22543e" stroke="#fff" stroke-width="2"/><text x="'+x+'" y="'+(y+4)+'" fill="white" font-size="11" font-weight="700" text-anchor="middle">'+label+'</text></g>'; }).join("") + '</svg>';
  }
  const paper = `
*{box-sizing:border-box}html{color-scheme:light}body{margin:0;background:#f5f3ec;color:#25372e;font:15px/1.65 -apple-system,BlinkMacSystemFont,"Hiragino Sans",sans-serif}article{max-width:840px;background:#fffef8;margin:0 auto;padding:clamp(18px,5vw,52px)}h1,h2,h3,p,ol{margin:0}h1,h2{font-family:Georgia,"Hiragino Mincho ProN","Yu Mincho",serif}h1{font-size:clamp(30px,6vw,60px);line-height:1.18;margin:10px 0 16px;overflow-wrap:anywhere}h2{font-size:25px;margin:26px 0 10px}small,aside{font-size:12px;color:#53685c}header{border-bottom:2px solid #2b503f;padding:2px 0 15px}.cover{width:100%;max-height:240px;object-fit:cover;display:block;margin:19px 0 4px;border-radius:4px}.folio{display:flex;align-items:center;justify-content:space-between;color:#336145;gap:10px;border-bottom:1px solid #c8d3c7;padding-bottom:6px}.folio strong{font-family:Georgia,serif;letter-spacing:.04em;font-size:20px}section{overflow-wrap:anywhere}.place-info{margin:5px 0}.place-info>div{display:grid;grid-template-columns:8em 1fr;gap:4px;font-size:12px}.place-info dt{color:#4c6655}.place-info dd{margin:0;white-space:pre-line}.place-source{display:block}.day{margin-top:26px}.day h2{margin:0}.day-head{display:flex;align-items:baseline;gap:14px;border-bottom:1px solid #a7b6a9}.day-head small{letter-spacing:.08em}.stop{display:grid;grid-template-columns:59px minmax(0,1fr) auto;gap:10px;padding:10px 0;border-bottom:1px solid #dde2d8;break-inside:avoid}.stop time,.money{font:600 13px/1.8 ui-monospace,monospace;color:#37624a}.stop p,.guide p,.notes{white-space:pre-wrap}.guide{padding:10px 0;border-bottom:1px solid #dde2d8;break-inside:avoid}a{color:#235f4b;text-underline-offset:3px}p{font-size:14px}.map-key{padding-left:24px;font-size:12px}.tr-route-diagram{width:100%;max-height:165px;margin-top:12px}.ledger{width:100%;border-collapse:collapse}.ledger td,.ledger th{border-bottom:1px solid #dde2d8;padding:7px;text-align:left}.ledger td{text-align:right}.meta{color:#466050}.total{font:bold 23px Georgia,serif}.notes{padding:12px 16px;background:#f1f1e8}.leg{margin:0;padding:4px 0 0 59px;font-size:12px;color:#53685c}.packing{list-style:none;padding:0;columns:2;font-size:14px}.ledger th{font-weight:500}.foot{border-top:1px solid #a7b6a9;margin-top:28px;padding-top:8px}h2,.day-head{break-after:avoid}@media(max-width:480px){.stop{grid-template-columns:44px 1fr}.stop>.money{grid-column:2}.folio strong{font-size:17px}}@page{size:A4;margin:14mm}@media print{body,article{background:white}article{max-width:none;padding:0}.cover{max-height:170px}.tr-route-diagram{max-height:100px}header,.day-head,.guide,.stop,.ledger{break-inside:avoid}svg,img{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
`;
  function documentHtml(t, image) {
    const d = M.photo(t), b = M.expenses(t);
    const days = M.dayList(t).map(n=>{
      const items=M.dayItems(t,n), mapped=items.filter(M.placed);
      return '<section class="day"><div class="day-head"><h2>'+M.text.day(n)+'</h2><small>'+esc(M.dayName(t,n))+'</small></div>' +
        (TravelFlow.day(t,n).rows.map(({item:i,leg})=>(TravelFlow.legText(leg)&&leg.minutes!=null?'<p class="leg">↓ '+esc(TravelFlow.legText(leg))+'</p>':'')+'<div class="stop"><time>'+esc(i.time||tr("未定"))+(i.end?'<br><small>–'+esc(i.end)+'</small>':'')+'</time><div><small>'+esc([M.kinds[i.kind],i.mode,i.place].filter(Boolean).join(" · "))+'</small><h3>'+esc(i.name)+'</h3><p>'+esc(i.note)+'</p>'+TravelPlaces.paper(i,t)+'</div><span class="money">'+(i.amount==null?tr("費用未入力"):esc(M.money(i.amount,i.priceCurrency||t.currency)))+'</span></div>').join("") || '<p>'+tr("予定は未定です。")+'</p>') +
        (mapped.length ? routeDiagram(items)+'<ol class="map-key">'+mapped.map(i=>'<li>'+M.link(cmapGmap({lat:i.lat,lng:i.lon}),i.name)+'</li>').join("")+'</ol><small>'+tr("位置と訪問順の略図")+'</small>' : "")+'</section>';
    }).join("");
    const rate = b.converted ? tr("換算に使ったレート　1 {0} = {1} 円（{2}） ", {0: esc(t.currency), 1: esc(b.rate), 2: esc(t.fx.date)})+M.link(t.fx.source,tr("出典"))
      : b.payments.length && b.yen == null ? tr("円換算レート未設定") : '';
    const ledger = b.payments.length ? '<table class="ledger"><thead><tr><th>'+tr("内訳")+'</th>'+
      b.payments.map(group=>'<th>'+esc(group.label+tr("（{0}）", {0: group.currency}))+'</th>').join("")+'</tr></thead><tbody>'+
      Object.entries(M.kinds).filter(([kind])=>b.payments.some(group=>kind in group.byKind)).map(([kind,label])=>
        '<tr><th>'+esc(label)+'</th>'+b.payments.map(group=>'<td>'+(kind in group.byKind?esc(M.money(group.byKind[kind],group.currency)):'—')+'</td>').join("")+'</tr>').join("")+
      '<tr><th>'+tr("小計")+'</th>'+b.payments.map(group=>'<td>'+esc(M.money(group.total,group.currency))+'</td>').join("")+'</tr></tbody></table>' : '';
    const total = people => b.yen == null ? b.originalAmounts(people) : (b.converted ? M.text.about(M.money(b.yen / people)) : M.money(b.yen / people));
    const balance = t.budget != null && b.yen != null ? tr(" ・ ")+tr(t.budget>=b.yen ? "残り {0}" : "超過 {0}", {0: esc(M.money(Math.abs(t.budget-b.yen)))}) : '';
    return '<!doctype html><html lang="'+(typeof uiLanguage==="string"?uiLanguage:"ja")+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>'+esc(tr("{0}｜旅のしおり", {0: t.title}))+'</title><style>'+paper+'</style></head><body><article><header><div class="folio"><strong>'+tr("旅のしおり")+'</strong><small>'+esc(t.destination||tr("行き先未定"))+'</small></div><h1>'+esc(t.title)+'</h1><p class="meta">'+esc(t.start||tr("出発日未定"))+'　／　'+M.text.days(t.days)+'　／　'+M.text.people(t.travelers)+'</p>'+(image&&d?'<img class="cover" alt="'+esc(d.alt||d.name)+'" src="'+esc(image)+'">'+M.photoCredit(d,true):'')+'</header>'+days+
      (TravelPrep.paper(t)?'<section>'+TravelPrep.paper(t)+'</section>':'')+
      '<section><h2>'+tr("旅の費用")+'</h2>'+ledger+'<p class="total">'+esc(total(1))+'</p><aside>'+tr("入力済みの旅費合計 ・ 費用未入力 {0} 件", {0: b.unknown})+
      (b.payments.length?tr(" ・ 1人分 {0}", {0: esc(total(t.travelers))}):'')+(t.budget!=null?tr(" ・ 予算 {0}", {0: esc(M.money(t.budget))}):'')+balance+'</aside><small>'+rate+'</small></section>'+
      (t.guide.length?'<section><h2>'+tr("現地ガイド")+'</h2>'+t.guide.map(g=>'<div class="guide"><small>'+M.guides[g.kind]+'</small><h3>'+esc(g.title)+'</h3><p>'+esc(g.note)+'</p><small>'+M.link(g.url,tr("参照先"))+(g.checked?tr("　確認日 {0}", {0: esc(g.checked)}):'')+'</small></div>').join("")+'</section>':'')+(t.notes?'<section><h2>'+tr("旅のメモ")+'</h2><p class="notes">'+esc(t.notes)+'</p></section>':'')+'<p class="foot"><small>'+tr("DayShirube · 旅のしおり")+'</small></p></article></body></html>';
  }
  async function download(t) {
    const d = M.photo(t);
    let image = d?.custom ? d.url : "";
    if (d && !d.custom) {
      const res = await loadingWait(fetch(d.url));
      if (!res.ok) throw Error(tr("表紙画像を読み込めませんでした。もう一度お試しください。"));
      const blob = await res.blob();
      image = await new Promise((resolve,reject)=>{ const reader=new FileReader(); reader.onload=()=>resolve(reader.result); reader.onerror=reject; reader.readAsDataURL(blob); });
    }
    const url = URL.createObjectURL(new Blob([documentHtml(t,image)], {type:"text/html;charset=utf-8"}));
    const a = document.createElement("a"); a.href=url; a.download=(t.title.replace(/[\\/:*?"<>|]/g,"_")||tr("旅行"))+tr("-しおり.html"); a.click();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
  }
  return {routeDiagram,documentHtml,download};
})();
