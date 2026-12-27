/* "Finish as a photo": one AI-made still of the chosen clothes. The work runs outside the screen (tools/wardrobe_finish.py). */
window.WardrobeFinish = (() => {
  "use strict";
  const esc = DSUI.esc, url = "/api/wardrobe/finish";
  const sides = {front:"正面", back:"後ろ"};
  let state = null, view = null, timer = 0, watching = "";
  const picture = id => "/api/pack-image/wardrobe-finish?id=" + id;
  const busy = () => !!(state?.setup?.running || state?.job?.running);

  // One dress, or one top with one bottom. A jacket takes the place of the top when it is worn alone.
  function plan(items) {
    const find = category => items.find(i => i.category === category);
    const worn = find("dress") ? [find("dress")] : [find("top") || find("outer"), find("bottom")].filter(Boolean);
    return {worn, left:items.filter(i => !worn.includes(i))};
  }
  function backReason(v) {
    if (v.demo) return "後ろは「自分の服」で選べます。";
    if (!v.bodies.back) return "後ろは、全身の背面写真を登録すると選べます。";
    const missing = v.worn.filter(i => !i.backPhoto);
    return missing.length ? "後ろは、服の背面写真を登録すると選べます（" + missing.map(i => i.name).join("、") + "）。" : "";
  }
  function frontReason(v) {
    if (!v.worn.length) return "トップス・ボトムス・ワンピースのどれかを着せてください。";
    if (v.person === "own" && !v.bodies.front) return "正面の全身写真を登録してください。";
    const missing = v.demo ? [] : v.worn.filter(i => !i.photo);
    return missing.length ? missing.map(i => "「" + i.name + "」").join("") + "の写真を登録してください。" : "";
  }
  const same = (row, v) => row && row.person === v.person && row.angle === v.angle && row.itemIds.length === v.worn.length &&
    v.worn.every(i => row.itemIds.includes(i.id));
  const percent = p => p.total ? Math.min(100, Math.round(p.done / p.total * 100)) : 0;
  function meter(label, value) {
    return '<div class="wf-meter"><div><span>' + esc(label) + '</span><b>' + value + '%</b></div><progress max="100" value="' + value + '" aria-label="' + esc(label) + '"></progress></div>';
  }
  function setupPart() {
    const s = state.setup, step = {packages:"計算の部品を入れています", check:"この Mac で動くか確かめています"}[s.step] || "AI の一式を取り寄せています";
    if (s.running) return meter(step, percent(s)) + '<p class="wf-muted">この窓を閉じても続きます。</p><footer><button type="button" class="wf-secondary" data-act="prepare.stop">やめる</button></footer>';
    return '<p class="wf-muted">はじめに AI の一式（約' + (state.size / 1e9).toFixed(1) + 'GB）を取り寄せます。仕上げはこの Mac の中で行い、写真は外に送りません。</p>' +
      (s.error ? '<p class="wf-finish-error" role="alert">' + esc(s.error) + '</p>' : '') +
      '<footer><button type="button" class="wf-primary" data-act="prepare">準備する</button></footer>';
  }
  function jobPart(v, result) {
    const job = state.job, reason = v.angle === "back" ? backReason(v) : frontReason(v);
    if (job?.running) {
      const mine = same(job, v), garments = job.itemIds.length, now = Math.min(garments, Math.floor(job.done / (job.total / garments || 1)) + 1);
      const label = job.step === "load" ? "AI を読み込んでいます" : (mine ? "" : "別の組み合わせを") + "仕上げています" + (garments > 1 ? "（" + now + "／" + garments + "着目）" : "");
      return meter(label, percent(job)) + '<p class="wf-muted">この窓を閉じても続きます。</p><footer><button type="button" class="wf-secondary" data-act="stop">やめる</button></footer>';
    }
    const failed = job && same(job, v) ? '<p class="wf-finish-error" role="alert">' + esc(job.error) + '</p>' : "";
    if (reason) return '<p class="wf-muted">' + esc(reason) + '</p>';
    if (result) return failed + '<p class="wf-muted">AI が作ったイメージです。柄・丈・前の開き方は実物と違うことがあります。</p><footer>' +
      DSUI.iconButton("trash", "この写真を消す", {data:{act:"remove"}}) + '<span class="wf-finish-gap"></span><a class="wf-secondary" href="' + picture(result.id) + '" download="wardrobe-' + result.angle + '.jpg">保存</a>' +
      '<button type="button" class="wf-secondary" data-act="start">作り直す</button></footer>';
    return failed + '<p class="wf-muted">1着あたり約1分かかります。</p><footer><button type="button" class="wf-primary" data-act="start">仕上げる</button></footer>';
  }
  function paint() {
    const v = view;
    if (!v?.dlg.isConnected || !state) return;
    const result = state.results.find(row => same(row, v)), back = state.supported ? backReason(v) : "";
    const body = result ? picture(result.id) : v.bodies[v.angle] || v.bodies.front;
    // Repainted once a second while the work runs: keep the picture and the focus.
    const box = v.dlg.querySelector(".wf-finish-photo"), mark = (result ? "done " : "wait ") + body;
    if (box.dataset.mark !== mark) {
      box.dataset.mark = mark; box.classList.toggle("done", !!result);
      box.innerHTML = body ? '<img src="' + esc(body) + '" alt="' + (result ? sides[v.angle] + "の仕上がり" : "") + '">' : "";
    }
    const act = v.dlg.contains(document.activeElement) ? document.activeElement.dataset.act : "";
    v.dlg.querySelector("[data-part]").innerHTML = !state.supported ? '<p class="wf-muted">' + esc(state.reason) + '。</p>' : state.ready ? jobPart(v, result) : setupPart();
    v.dlg.querySelector("[data-back]").textContent = v.angle === "front" ? back : "";
    const off = v.dlg.querySelector("[data-act=uninstall]");
    off.hidden = !state.ready || busy();
    for (const b of v.dlg.querySelectorAll("[data-side]")) {
      b.setAttribute("aria-pressed", String(b.dataset.side === v.angle));
      b.disabled = b.dataset.side === "back" && !!back;
    }
    if (act) v.dlg.querySelector('[data-act="' + act + '"]')?.focus({preventScroll:true});
  }
  function badge() {
    const b = document.querySelector("[data-wf-finish] span");
    if (!b) return;
    const p = state?.job?.running ? state.job : state?.setup?.running ? state.setup : null;
    b.textContent = p ? (p === state.job ? "仕上げ中 " : "準備中 ") + percent(p) + "%" : "写真で仕上げる";
  }
  function take(next) {
    const before = watching;
    state = next;
    watching = state.job?.running ? "job" : state.setup?.running ? "setup" : "";
    if (before && !watching && !view?.dlg.isConnected) {
      const error = before === "job" ? state.job?.error : state.setup?.error;
      DSUI.toast(error || (before === "job" ? "写真が仕上がりました" : "写真で仕上げる準備ができました"), error ? {kind:"err"} : undefined);
    }
    paint(); badge();
    clearTimeout(timer);
    if (busy()) timer = setTimeout(refresh, 1200);
  }
  async function refresh() {
    clearTimeout(timer);
    try { take(await api(url)); }
    catch (error) {
      if (view?.dlg.isConnected && !state) view.dlg.querySelector("[data-part]").innerHTML = '<p class="wf-finish-error" role="alert">' + esc(error.message) + '</p>';
      else if (busy() && document.querySelector("[data-wf-finish]")) timer = setTimeout(refresh, 5000);
    }
  }
  async function send(command) {
    const v = view, buttons = v.dlg.querySelectorAll("[data-part] button");
    buttons.forEach(b => { b.disabled = true; });
    try {
      const next = await api(url, command);
      if (/stop$/.test(command.action)) watching = "";   // the person ended it: nothing to announce
      take(next);
    } catch (error) {
      buttons.forEach(b => { b.disabled = false; });
      DSUI.toast(error.message, {kind:"err"});
    }
  }
  // v: {dialog, thumb, items, demo, person, bodies:{front,back}}
  function open(v) {
    const {worn, left} = plan(v.items);
    v.worn = worn; v.angle = "front";
    v.dlg = v.dialog("写真で仕上げる", '<div class="wf-finish"><div class="wf-finish-photo"></div><div class="wf-finish-side">' +
      '<div class="wf-people" role="group" aria-label="向き">' + Object.entries(sides).map(([id, label]) => '<button type="button" data-side="' + id + '">' + label + '</button>').join("") + '</div>' +
      '<p class="wf-muted" data-back></p><div class="wf-contact">' + worn.map(i => '<span title="' + esc(i.name) + '">' + v.thumb(i) + '</span>').join("") + '</div>' +
      (left.length ? '<p class="wf-muted">入らないもの：' + esc(left.map(i => i.name).join("、")) + '</p>' : '') +
      '<div data-part>' + DSUI.loading("lines") + '</div><button type="button" class="wf-finish-off" data-act="uninstall" hidden>AI の一式を消す（約3GB）</button></div></div>');
    v.dlg.classList.add("wf-finish-dialog");
    view = v;
    v.dlg.onclick = async event => {
      const b = event.target.closest("[data-side],[data-act]");
      if (!b) return;
      if (b.dataset.side) { v.angle = b.dataset.side; paint(); return; }
      const action = b.dataset.act, command = {action};
      if (action === "start") Object.assign(command, {itemIds:worn.map(i => i.id), person:v.person, angle:v.angle});
      if (action === "remove") {
        if (!await DSUI.confirm("この写真を消しますか？", {ok:"消す", danger:true})) return;
        command.id = state.results.find(row => same(row, v))?.id;
      }
      if (action === "uninstall" && !await DSUI.confirm("AI の一式を消しますか？", {body:"仕上げた写真は残ります。もう一度使うときは取り寄せ直します。", ok:"消す", danger:true})) return;
      send(command);
    };
    if (state) paint();
    refresh();
  }
  // Back in the studio while something still runs: show how far it is.
  function resume() { badge(); if (busy() || !state) refresh(); }
  return {open, resume};
})();
