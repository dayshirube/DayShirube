/* 一覧のいちばん上に、旅行中なら今日の次の予定を、出発が近ければ準備の進み具合を出す。 */
window.TravelToday = (() => {
  "use strict";
  const { esc } = DSUI, { parse: pd } = DSUI.date;   // エスケープ・日付は部品（DSUI）から
  const M = TravelModel;
  const SOON = 30;
  // 一覧の目次から、表に出す旅を1つ選ぶ。旅行中を優先し、なければ30日以内に出発する最も近い旅。
  function pick(list, now = new Date()) {
    const live = list.filter(t => t.collection !== "past" && t.start);
    const during = live.find(t => M.phase(t, now).state === "during");
    if (during) return during.id;
    const soon = live.map(t => [t, M.phase(t, now)]).filter(([, p]) => p.state === "before" && p.daysLeft <= SOON)
      .sort((a,b) => a[1].daysLeft - b[1].daysLeft)[0];
    return soon ? soon[0].id : "";
  }
  function stopLine(t, i, state) {
    return '<li data-state="'+state+'"><time>'+esc(i.time || "未定")+'</time><span>'+esc(i.name)+'</span></li>';
  }
  function during(t, p) {
    const next = M.nextItem(t, p.day), items = M.dayItems(t, p.day);
    const map = next ? TravelPlaces.mapLink(t, next) : "";
    const facts = next ? [next.address || next.place, next.bookingRef ? "予約番号 " + next.bookingRef : ""].filter(Boolean) : [];
    const index = next ? items.indexOf(next) : items.length;
    return '<section class="tr-today" aria-label="旅行中の今日の予定"><div class="tr-today-main"><small>'+M.icon("compass")+'旅行中 · '+esc(t.title)+'</small>'+
      '<h2 tabindex="-1">'+p.day+'日目 <span>'+esc(M.dayName(t,p.day))+'</span></h2>'+
      (next ? '<div class="tr-today-next"><span class="tr-chip">'+(next.time && next.time < M.clock() ? "いまの予定" : "次の予定")+'</span><time>'+esc(next.time ? next.time + (next.end ? "–" + next.end : "") : "時刻未定")+'</time><strong>'+esc(next.name)+'</strong>'+
        (facts.length ? '<p>'+esc(facts.join(" ・ "))+'</p>' : '')+'</div>'
        : '<div class="tr-today-next"><strong>'+(items.length ? "今日の予定はすべて終わりました" : "今日の予定はまだありません")+'</strong></div>')+
      '<div class="tr-actions">'+'<button type="button" class="tr-btn tr-primary" data-tr="today-open" data-value="'+esc(t.id)+'">'+M.icon("list")+'今日の旅程</button>'+
      '<button type="button" class="tr-btn" data-tr="today-spend" data-value="'+esc(t.id)+'">'+M.icon("wallet")+'支出を記録</button>'+
      (map ? '<a class="tr-btn" href="'+esc(map)+'" target="_blank" rel="noopener noreferrer">'+M.icon("map")+'地図アプリで開く</a>' : '')+
      (next ? '<button type="button" class="tr-btn" data-tr="today-place" data-value="'+esc(next.id)+'">'+M.icon("pin")+'スポット情報</button>' : '')+'</div></div>'+
      (items.length ? '<ol class="tr-today-steps">'+items.map((i,n) => stopLine(t, i, n < index ? "done" : n === index ? "next" : "later")).join("")+'</ol>' : '')+'</section>';
  }
  function before(t, p) {
    const s = TravelPrep.summary(t);
    const next = s.nextTodo;
    const notes = [s.missing ? "予約の確認 " + s.missing + "件" : "", s.todo.length ? "やること " + s.todoDone + "/" + s.todo.length : "",
      s.pack.length ? "持ち物 " + s.packDone + "/" + s.pack.length : ""].filter(Boolean);
    return '<section class="tr-today soon" aria-label="出発が近い旅"><div class="tr-today-main"><small>'+M.icon("flag")+esc(t.title)+'</small>'+
      '<h2 tabindex="-1">出発まで あと '+p.daysLeft+' 日</h2>'+
      '<div class="tr-today-next">'+(next ? '<span class="tr-chip">次の準備</span>'+(next.due ? '<time>'+esc(DSUI.date.md(next.due))+' まで</time>' : '')+'<strong>'+esc(next.title)+'</strong>'
        : '<strong>'+(s.todo.length ? "出発前のやることは済みました" : "出発前にやることを整えましょう")+'</strong>')+
      (notes.length ? '<p>'+esc(notes.join(" ・ "))+'</p>' : '')+'</div>'+
      '<div class="tr-actions"><button type="button" class="tr-btn tr-primary" data-tr="today-prep" data-value="'+esc(t.id)+'">'+M.icon("bag")+'準備を開く</button></div></div></section>';
  }
  function card(t) {
    if (!t) return "";
    const p = M.phase(t);
    return p.state === "during" ? during(t, p) : p.state === "before" ? before(t, p) : "";
  }
  return {pick, card};
})();
