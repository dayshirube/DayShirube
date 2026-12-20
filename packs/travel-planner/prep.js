/* 出発前の準備：出発までの日数、予約の状況、やること（タスクに送れる）、持ち物。 */
window.TravelPrep = (() => {
  "use strict";
  const { esc } = DSUI, { iso, parse: pd, addDays } = DSUI.date;   // エスケープ・日付は部品（DSUI）から
  const M = TravelModel;
  const today = () => iso(new Date());
  const shortDate = value => value ? DSUI.date.md(value) : "";
  function countdown(t) {
    const p = M.phase(t);
    if (p.state === "before") return '<strong>'+tr("出発まで あと {0} 日", {0: '<b>'+p.daysLeft+'</b>', count: p.daysLeft})+'</strong><small>'+esc(tr("{0} 出発", {0: DSUI.date.mdw(t.start)}))+'</small>';
    if (p.state === "during") return '<strong>'+tr("旅行中 · {0}日目", {0: p.day})+'</strong><small>'+esc(M.dayName(t,p.day))+'</small>';
    if (p.state === "after") return '<strong>'+tr("おかえりなさい")+'</strong><small>'+tr("旅の写真と振り返りはアルバムへ")+'</small>';
    return '<strong>'+tr("出発日は未定")+'</strong><small>'+tr("基本情報で出発日を決めると、準備の期限を逆算できます")+'</small>';
  }
  function meter(label, done, total) {
    const share = total ? Math.round(100 * done / total) : 0;
    return '<div class="tr-meter"><span>'+esc(label)+'</span><strong>'+done+'<small> / '+total+'</small></strong><i><b style="width:'+share+'%"></b></i></div>';
  }
  function summary(t) {
    const rows = M.bookingRows(t), prep = t.prep || [];
    const count = kind => prep.filter(r => r.kind === kind);
    const todo = count("todo"), pack = count("pack");
    return {bookings: rows, booked: rows.filter(i => i.booking === "booked").length,
      missing: rows.filter(i => i.booking !== "booked").length,
      todo, todoDone: todo.filter(r => r.done).length, pack, packDone: pack.filter(r => r.done).length,
      nextTodo: todo.filter(r => !r.done).sort((a,b) => (a.due || "9999").localeCompare(b.due || "9999"))[0] || null};
  }
  function bookingRow(t, i, editable) {
    const state = i.booking || "";
    const soon = state === "booked" && i.cancelBy && i.cancelBy >= today() && i.cancelBy <= iso(addDays(new Date(), 7));
    const facts = [i.bookingRef ? M.text.bookingRef(i.bookingRef) : "", i.cancelBy ? M.text.freeCancel(shortDate(i.cancelBy)) : ""].filter(Boolean);
    return '<li class="tr-booking" data-state="'+(state || "unknown")+'"><span class="tr-type-icon" data-kind="'+i.kind+'">'+M.icon(i.kind)+'</span>'+
      '<div><small>'+esc([M.text.day(i.day), i.time, M.kinds[i.kind]].filter(Boolean).join(" · "))+'</small><strong>'+esc(i.name)+'</strong>'+
      (facts.length ? '<span class="tr-booking-facts'+(soon ? ' warn' : '')+'">'+esc(facts.join(tr(" ・ ")))+'</span>' : '')+'</div>'+
      '<span class="tr-chip" data-state="'+(state || "unknown")+'">'+esc(M.bookings[state])+'</span>'+
      '<button type="button" class="tr-icon-btn" data-tr="'+(editable ? "item" : "place")+'" data-value="'+esc(i.id)+'" aria-label="'+esc(tr(editable ? "{0}の予約を編集" : "{0}の詳細", {0: i.name}))+'">'+M.icon(editable ? "edit" : "pin")+'</button></li>';
  }
  function prepRow(r, editable) {
    const late = !r.done && r.due && r.due < today();
    const box = editable
      ? '<button type="button" class="tr-check" data-tr="prep-toggle" data-value="'+esc(r.id)+'" aria-pressed="'+r.done+'" aria-label="'+esc(tr(r.done ? "{0}を未済に戻す" : "{0}を済みにする", {0: r.title}))+'">'+M.icon("check")+'</button>'
      : '<span class="tr-check" aria-hidden="true" data-done="'+r.done+'">'+M.icon("check")+'</span>';
    const task = r.task ? '<button type="button" class="tr-btn tr-text" data-tr="prep-open-task" data-value="'+esc(r.task)+'">'+M.icon("task")+esc(r.task)+'</button>'
      : editable && r.kind === "todo" && !r.done ? '<button type="button" class="tr-btn tr-text" data-tr="prep-task" data-value="'+esc(r.id)+'">'+M.icon("task")+tr("タスクに送る")+'</button>' : "";
    return '<li class="tr-prep-row'+(r.done ? ' done' : '')+'">'+box+'<div><strong>'+esc(r.title)+'</strong>'+
      (r.note ? '<p>'+esc(r.note)+'</p>' : '')+
      '<span class="tr-prep-meta">'+(r.due ? '<small class="'+(late ? 'late' : '')+'">'+M.icon("clock")+esc(late ? tr("{0} 期限切れ", {0: shortDate(r.due)}) : M.text.until(shortDate(r.due)))+'</small>' : '')+task+'</span></div>'+
      (editable ? '<button type="button" class="tr-icon-btn" data-tr="prep-edit" data-value="'+esc(r.id)+'" aria-label="'+esc(tr("{0}を編集", {0: r.title}))+'">'+M.icon("edit")+'</button>' : '')+'</li>';
  }
  function list(t, kind, editable) {
    const rows = (t.prep || []).filter(r => r.kind === kind)
      .sort((a,b) => a.done - b.done || (a.due || "9999").localeCompare(b.due || "9999"));
    return rows.length ? '<ul class="tr-prep-list">'+rows.map(r => prepRow(r, editable)).join("")+'</ul>'
      : '<p class="tr-muted">'+(kind === "todo" ? tr("保険・通信・入国の手続きなど、出発前に済ませることを置けます。") : tr("忘れたくない持ち物を置けます。旅先で開くしおりにも載ります。"))+'</p>';
  }
  function render(t, editable) {
    const s = summary(t), starter = editable ? M.prepStarter(t) : [];
    const add = kind => editable ? '<button type="button" class="tr-btn tr-text" data-tr="prep-add" data-value="'+kind+'">'+M.icon("plus")+tr("追加")+'</button>' : "";
    return '<div class="tr-section-head"><h2 tabindex="-1">'+tr("出発の準備")+'</h2><div class="tr-actions">'+
      (starter.length ? '<button type="button" class="tr-btn tr-text" data-tr="prep-starter">'+M.icon("list")+tr("よくある準備を入れる")+'</button>' : '')+
      '<button type="button" class="tr-btn" data-tr="consult" data-value="prep">'+M.icon("spark")+tr("AIと準備を確認")+'</button></div></div>'+
      '<section class="tr-countdown">'+'<div>'+countdown(t)+'</div><div class="tr-meters">'+
      meter(tr("予約済み"), s.booked, s.bookings.length)+meter(tr("やること"), s.todoDone, s.todo.length)+meter(tr("持ち物"), s.packDone, s.pack.length)+'</div></section>'+
      '<div class="tr-prep-grid"><section class="tr-panel tr-prep-bookings"><div class="tr-mini-head"><h3>'+M.icon("ticket")+M.word("予約")+'</h3><small>'+tr("宿と移動、要予約の予定")+'</small></div>'+
      (s.bookings.length ? '<ul class="tr-booking-list">'+s.bookings.map(i => bookingRow(t, i, editable)).join("")+'</ul>'
        : '<p class="tr-muted">'+tr("旅程に宿や移動を入れると、ここで予約の状況を確かめられます。")+'</p>')+'</section>'+
      '<section class="tr-panel"><div class="tr-mini-head"><h3>'+M.icon("flag")+tr("出発前にやること")+'</h3>'+add("todo")+'</div>'+list(t,"todo",editable)+'</section>'+
      '<section class="tr-panel"><div class="tr-mini-head"><h3>'+M.icon("bag")+tr("持ち物")+'</h3>'+add("pack")+'</div>'+list(t,"pack",editable)+'</section></div>';
  }
  // しおり（持ち歩く紙面）には、予約の控えと持ち物を載せる。
  function paper(t) {
    const booked = M.bookingRows(t).filter(i => i.bookingRef || i.booking === "booked");
    const pack = (t.prep || []).filter(r => r.kind === "pack");
    return (booked.length ? '<h2>'+tr("予約の控え")+'</h2><table class="ledger">'+booked.map(i => '<tr><th>'+M.text.day(i.day)+' '+esc(i.name)+'</th><td>'+esc([i.bookingRef || tr("予約済み"), i.cancelBy ? M.text.freeCancel(i.cancelBy) : ""].filter(Boolean).join(tr(" ・ ")))+'</td></tr>').join("")+'</table>' : '')+
      (pack.length ? '<h2>'+tr("持ち物")+'</h2><ul class="packing">'+pack.map(r => '<li>'+(r.done ? "☑" : "☐")+' '+esc(r.title)+'</li>').join("")+'</ul>' : '');
  }
  return {render, summary, paper};
})();
