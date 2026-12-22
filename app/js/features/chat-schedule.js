/* Local scheduling. Only daily blocks can be edited, other calendars are constraints. */
"use strict";

const chatSchedule = (() => {
  const bounds = b => ({ s: hm(b.start), e: hm(b.end), title: b.title });
  const label = b => planTitle(splitKind(b.title)[1]);
  const fixed = b => /🗓|会議|面談|打ち合わせ|定例|休憩|昼休み|lunch|meeting|team sync/i.test(b.title);
  const skipped = b => /不参加/.test(b.title);
  const overlap = (a, b) => a.s < b.e && b.s < a.e;
  function anchors(day, blocks) {
    const date = pd(day), lunch = lunchFor(date);
    const ms = meetingsFor(date).filter(m => !blocks.some(b => hm(b.start) === m.s && b.title.includes(m.title.replace(/（.*$/, ""))));
    if (lunch && !blocks.some(b => b.start === lunch.start && /昼|lunch/i.test(b.title))) ms.push({ ...bounds(lunch), title: tr("昼休み") });
    return ms.concat(personalEntries(date).map(bounds));
  }

  // Place each block in the earliest free interval at or after its original start.
  // Later short tasks may fill gaps before a longer one. Splitting is opt-in.
  function simulate(blocks, target, extra, locks, external, end, split) {
    const current = blocks.map((b, i) => ({ ...bounds(b), i })).filter(b => !skipped(b)).sort((a, b) => a.s - b.s);
    const at = current.findIndex(b => b.i === target);
    if (at < 0 || current.some(b => !(0 <= b.s && b.s < b.e && b.e <= 1440))) return { error: tr("時間割を確認してください") };
    const item = current[at], next = { ...item, e: item.e + extra };
    const fixedAfter = current.slice(at + 1).filter(b => locks.has(b.i));
    const held = [...external, ...fixedAfter, ...current.slice(0, at)].sort((a,b) => a.s - b.s);
    const hit = held.find(b => overlap(b, next));
    if (hit) return { error: tr("固定予定と重なります · {0}", {0: planTitle(hit.title)}) };
    let finish = next.e;
    const work = [next];
    for (const b of current.slice(at + 1)) {
      if (locks.has(b.i)) continue;
      let remaining = b.e - b.s;
      let cursor = Math.max(next.e, b.s);
      const occupied = [...held, ...work].sort((a,b) => a.s - b.s);
      while (remaining > 0) {
        const obstacle = occupied.find(x => overlap(x, {s: cursor, e: cursor + remaining}));
        const gap = obstacle ? obstacle.s - cursor : remaining;
        if (!obstacle || (split && gap >= 15 && remaining - gap >= 15)) {
          work.push({ ...b, s: cursor, e: cursor + gap });
          remaining -= gap;
          cursor += gap;
          finish = Math.max(finish, cursor);
        }
        if (obstacle) cursor = obstacle.e;
      }
    }
    if (finish > end) return { error: tr("終了までにあと{count}分必要です", { count: finish - end }) };
    const proposed = [...current.slice(0, at), ...fixedAfter, ...work].sort((a,b) => a.s - b.s);
    const changed = work.filter(b => blocks[b.i].start !== fmtHM(b.s) || blocks[b.i].end !== fmtHM(b.e));
    const output = proposed.map(b => ({ ...blocks[b.i], start: fmtHM(b.s), end: fmtHM(b.e) })).concat(blocks.filter(skipped));
    return { current, proposed, changed, output };
  }
  function tracks(result, locks, target) {
    const all = [...result.current, ...result.proposed], start = Math.min(...all.map(x => x.s)), end = Math.max(...all.map(x => x.e));
    const pct = m => (m - start) * 100 / (end - start);
    const row = (name, items) => `<div class="ct-track"><small>${tr(name)}</small><div>${items.map(b =>
      `<span class="ct-slot tone${b.i !== target && locks.has(b.i) ? 4 : b.i % 4}" title="${esc(planTitle(b.title))} ${fmtHM(b.s)}–${fmtHM(b.e)}" style="left:${pct(b.s)}%;width:${pct(b.e) - pct(b.s)}%">${esc(label(b))}</span>`).join("")}</div></div>`;
    const ticks = [];
    for (let m = start + 60; m < end - 29; m += 60) {
      if (end - start <= 360 || (m - start) % 180 === 0) ticks.push(`<small style="left:${pct(m)}%">${fmtHM(m)}</small>`);
    }
    return `<div class="ct-chart"><div class="ct-axis"><span>${fmtHM(start)}</span>${ticks.join("")}<span>${fmtHM(end)}</span></div>${row("現在", result.current)}${row("変更案", result.proposed)}</div>`;
  }
  const range = b => fmtHM(b.s) + "–" + fmtHM(b.e);
  const sample = () => [["13:00","13:30","打ち合わせ"], ["13:30","14:30","提案書"], ["14:30","15:00","メール返信"], ["15:00","16:00","定例"]]
    .map(([start, end, title]) => ({ start, end, title: tr(title) }));
  const minutes = (values, value, onChange, el) => DSUI.seg(el, { items: values.map(n => ({ value: n, label: tr("{count}分", { count: n }) })), value, onChange });
  function plan({ p, body, box, data }) {
    let spec;
    try { spec = JSON.parse(data); } catch {}
    let day = /^\d{4}-\d\d-\d\d$/.test(spec?.date) && iso(pd(spec.date)) === spec.date ? spec.date : iso(TODAY);
    let extra = [15,30,60].includes(spec?.extra) ? spec.extra : 30;
    let demo = false, split = false, blocks, locks, target, external, end;
    function load() {
      blocks = demo ? sample() : (D.daily?.[day]?.blocks || []).map(b => ({...b}));
      external = demo ? [] : anchors(day, blocks);
      end = demo ? 1020 : hm(P.work_hours?.end || "17:30");
      target = blocks.findIndex(b => !skipped(b) && b.start === spec?.start);
      if (target < 0) target = blocks.findIndex(b => !skipped(b) && fixed(b) && (demo || day !== iso(TODAY) || hm(b.end) > nowMin()));
      if (target < 0) target = blocks.findIndex(b => !skipped(b));
      locks = new Set(blocks.flatMap((b, i) => fixed(b) || hm(b.end) > end ? [i] : []));
      paint();
    }
    function paint(refocus) {
      const result = target < 0 ? null : simulate(blocks, target, extra, locks, external, end, split);
      const changes = result?.changed?.map(b => `${label(b)}　${blocks[b.i].start}–${blocks[b.i].end} → ${range(b)}`) || [];
      const canSave = !demo && EDIT && SERVED && day >= iso(TODAY);
      const opened = $("details", body)?.open;
      body.innerHTML = `<div class="ct-row">
        <input type="date" class="ds-input" data-date value="${day}" aria-label="${tr("日付")}" ${demo ? "disabled" : ""}>
        ${demo ? `<span class="ct-tag">${tr("見本")}</span>` : ""}<span class="ds-spacer"></span>
        <button type="button" class="ds-btn sm ghost" data-example>${tr(demo ? "自分の予定に戻る" : "見本で試す")}</button></div>
        ${!result ? DSUI.empty({ icon: I.cal, title: tr("この日の時間割はありません") }) :
        `<div class="ct-row"><div data-target></div><div data-extra></div></div>
          ${result.error ? `<p class="ct-warn" role="alert">${esc(result.error)}</p>` : tracks(result, locks, target)}
          ${changes.length ? `<div class="ct-delta" role="status">${changes.map(c => `<div>${esc(c)}</div>`).join("")}</div>` : ""}
          <details ${opened ? "open" : ""}><summary>${tr("条件")}</summary><div class="ct-opts">
            <label class="ds-check"><input type="checkbox" data-split ${split ? "checked" : ""}>${tr("15分以上の枠に分けてもよい")}</label>
            <label class="ct-field">${tr("終了時刻")}<input type="time" class="ds-input" value="${fmtHM(end)}" data-end></label>
            <div class="ct-field">${tr("動かさない予定")}
              ${blocks.map((b,i) => i === target || skipped(b) || b.start < blocks[target].start ? "" : `<label class="ds-check"><input type="checkbox" data-lock="${i}" ${locks.has(i) ? "checked" : ""}>${esc(b.start + " " + label(b))}</label>`).join("")}
              ${external.map(b => `<small class="ds-muted">${esc(range(b) + " " + b.title)}</small>`).join("")}</div></div></details>
          ${changes.length && !demo ? `<div class="ct-foot"><button type="button" data-draft class="ds-btn sm">${tr("下書きに追加")}</button>
            ${canSave ? `<button type="button" data-save class="ds-btn sm primary">${I.check}${tr("時間割に反映")}</button>` : ""}</div>` : ""}`}`;
      $("[data-date]", body).onchange = e => { if (e.target.value) { day = e.target.value; load(); } };
      $("[data-example]", body).onclick = () => { demo = !demo; load(); };
      if (!result) return;
      DSUI.pick($("[data-target]", body), { cap: tr("延長する予定"), label: tr("延長する予定"), value: target,
        items: blocks.flatMap((b, i) => skipped(b) ? [] : [{ value: i, name: b.start + " " + label(b) }]), onChange: v => { target = v; paint(); } });
      minutes([15,30,60], extra, v => { extra = v; paint("[data-extra]"); }, $("[data-extra]", body));
      for (const el of $$("[data-lock]", body)) el.onchange = () => { if (el.checked) locks.add(+el.dataset.lock); else locks.delete(+el.dataset.lock); paint(); };
      $("[data-split]", body).onchange = e => { split = e.target.checked; paint(); };
      $("[data-end]", body).onchange = e => { if (e.target.value) end = hm(e.target.value); paint(); };
      if (refocus) $(`${refocus} [aria-pressed=true]`, body)?.focus({ preventScroll: true });
      const draft = $("[data-draft]", body), save = $("[data-save]", body);
      if (draft) draft.onclick = () => chatTools.append(p, tr("{0}の時間割を次のように変更してください。他の予定は維持してください。", {0:day}) + "\n" + changes.join("\n"));
      if (save) save.onclick = async () => {
        if (!EDIT || !box.isConnected || demo || !result.output) return;
        const date = day, expected = blocks, anchorsBefore = JSON.stringify(external);
        body.inert = true;
        try {
          const fresh = await api("/api/data");
          if (!box.isConnected) return;
          apply(fresh.data, false);
          if (!box.isConnected) return;
          if (JSON.stringify(D.daily?.[date]?.blocks) !== JSON.stringify(expected) || JSON.stringify(anchors(date, expected)) !== anchorsBefore) {
            load();
            return toast(tr("予定が変わりました。新しい案を確認してください"), "warn");
          }
          const j = await api("/api/daily", { date, blocks: result.output, expected_blocks: expected, change: tr("もしも時間割") });
          if (box.isConnected) chatTools.close(p);
          apply(j.data, false);
          toast(tr("時間割を更新しました"), "ok", { label: tr("元に戻す"), run: () => undoChange(j.result.undo) });
        } catch (err) { toast(err.message, "err"); }
        finally { body.inert = false; }
      };
    }
    load();
  }
  function time({ p, body }) {
    function paint(n, refocus) {
      const now = nowMin(), blocks = D.daily?.[iso(TODAY)]?.blocks || [];
      const next = anchors(iso(TODAY), blocks).concat(blocks.filter(b => !skipped(b) && fixed(b)).map(bounds)).filter(b => b.e > now).sort((a,b) => a.s - b.s)[0];
      const available = next ? Math.min(n, Math.max(0, next.s - now - 5)) : n;
      const picks = TASKS.filter(t => isActive(t) && t.status !== "waiting" && t.estimate_h > 0 && Math.ceil(60 * t.estimate_h) <= available).sort(sortTasks).slice(0,5);
      body.innerHTML = `<div class="ct-row"><div data-span></div><b class="ct-big">${tr("使える時間 {count}分", { count: available })}</b>
        ${next ? `<small class="ds-muted">${esc(fmtHM(next.s) + " " + planTitle(next.title))}</small>` : ""}</div>
        ${!available ? DSUI.empty({ icon: I.clock, title: tr("今は予定の時間です") })
          : picks.length ? `<div class="ct-list">${picks.map(t => `<button type="button" class="ct-item" data-task="${esc(t.id)}"><small class="ct-min">${uiMinutes(Math.ceil(t.estimate_h * 60))}</small><span>${esc(t.next_action || t.title)}</span></button>`).join("")}</div>`
          : DSUI.empty({ icon: I.clock, title: tr("見積が収まるタスクはありません") })}
        ${available ? `<div class="ct-foot"><button type="button" class="ds-btn sm${picks.length ? "" : " primary"}" data-ask>${I.spark}${tr("AIに相談する")}</button></div>` : ""}`;
      minutes([5,15,30], n, v => paint(v, true), $("[data-span]", body));
      if (refocus) $("[data-span] [aria-pressed=true]", body)?.focus({ preventScroll: true });
      const ask = $("[data-ask]", body);
      if (ask) ask.onclick = () => chatTools.append(p, tr("今から{count}分以内で終わる一手を、進行中のタスクから選んで。所要時間の目安と止めどころを教えて。予定は変更しないで。", {count: available}));
    }
    paint(15);
  }
  return { plan, time, simulate, anchors, fixed };
})();
