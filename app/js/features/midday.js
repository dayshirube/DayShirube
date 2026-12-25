/* Review the remaining day. Only a revalidated preview may be saved. */
"use strict";

(() => {
  const button = (key, label) =>
    `<button type="button" class="btn sm" data-md-${key}>${tr(label)}</button>`;
  const option = (v, text) => `<option value="${v}">${tr(text)}</option>`;
  const request = values => api("/api/daily", values);
  const kinds = {request:"急な依頼", trouble:"障害・不具合", question:"質問・相談", meeting:"急な会議",
    "meeting-change":"会議の変更", "hours-change":"勤務時間の変更", review:"確認・承認", other:"その他"};
  function row(t) {
    return `<div class="qr-row" data-md-id="${esc(t.id)}">
      <div><small>${esc(t.id)} · ${t.need ? uiMinutes(t.need) : tr("見積なし")}${t.due ? " · " + esc(t.due) : ""}</small><strong>${esc(t.title)}</strong></div>
      <select class="ds-input" aria-label="${esc(t.id)}">${option("keep","そのまま")}${option("done","できた")}${option("left","残り（分）")}${option("wait","待ち")}</select>
      <input hidden class="ds-input" type="number" min="5" max="480" aria-label="${tr("残り（分）")}" placeholder="${tr("残り（分）")}">
      <input hidden class="ds-input" maxlength="100" aria-label="${tr("待っているもの")}" placeholder="${tr("待っているもの")}">
    </div>`;
  }
  function editor(tasks) {
    const clock = (name, label) => `<label class="qr-note">${tr(label)}<input type="time" name="${name}"></label>`;
    return tasks.map(row).join("") + `
      <details><summary>${tr("割り込み・時間の変更")}</summary>
        <div class="md-fields">
          <label class="qr-note">${tr("割り込み")}<select class="ds-input" name="kind">${Object.entries(kinds).map(([v,k])=>option(v,k)).join("")}</select></label>
          <label class="qr-note">${tr("記録する分数")}<input type="number" min="1" max="480" name="minutes"></label>
        </div>
        <div class="md-fields">${clock("start","空ける時間の開始")}${clock("end","終了")}${clock("until","作業終了の上限")}</div>
        <p>${tr("分数は記録のみ。空ける時間は予定に追加し、終了の上限は今回だけ使います。")}</p>
      </details>`;
  }
  function values(form, base) {
    const data = new FormData(form);
    const items = [...form.querySelectorAll("[data-md-id]")].map(el => {
      const mode = el.querySelector("select").value, [mins, who] = el.querySelectorAll("input");
      return { id:el.dataset.mdId, mode, minutes: Number(mins.value), who:who.value };
    }).filter(x => x.mode !== "keep");
    const minutes = data.get("minutes");
    return {...base, items, interrupts:minutes ? [minutes + ":" + data.get("kind")] : [],
      start:data.get("start"), end:data.get("end"), until:data.get("until")};
  }
  function proposal(r, args) {
    const line = (tag, text) => `<div class="qr-row"><div><small>${esc(tag)}</small><strong>${esc(text)}</strong></div></div>`;
    const title = id => r.tasks.find(t => t.id === id)?.title || id;
    const changes = args.items.map(x => line(x.id + " " + title(x.id), x.mode === "done" ? tr("完了") :
      x.mode === "wait" ? tr("待ち") + " " + x.who : tr("残り（分）") + " " + x.minutes)).join("");
    return changes +
      (args.start ? line(args.start+"–"+args.end, tr("予定あり")) : "") +
      (args.until ? line(tr("作業終了の上限"),args.until) : "") +
      (args.interrupts.length ? line(tr(kinds[args.interrupts[0].split(":")[1]]),uiMinutes(+args.interrupts[0].split(":")[0])) : "") +
      Object.entries(r.blocked).map(([id, deps]) => line("⚠ " + tr("前提課題の完了待ち"),title(id)+" · "+deps.join(", "))).join("") +
      r.sent.filter(x => x.risk).map(x => line("⚠ " + x.due + " · " + tr("期限に注意"), x.title+" · "+uiMinutes(x.left))).join("") +
      `<strong>${tr("これからの予定")}</strong>` +
      (r.blocks.map(b => line(b.start+"–"+b.end+" · "+b.task,title(b.task))).join("") || `<p>${tr("置ける作業はありません")}</p>`) +
      `<p>${tr("空き時間")} · ${uiMinutes(r.margin)}</p>` +
      (r.sent.length ? `<strong>${tr("持ち越し")} · ${esc(r.next)}</strong>` +
        r.sent.map(x => line(x.id+" · "+uiMinutes(x.left),x.title)).join("") : "");
  }

  document.addEventListener("click", async e => {
    const opener = e.target.closest?.("[data-midday]");
    if (!opener || !EDIT || document.querySelector(".qr-dialog")) return;
    const base = { action:"midday_preview", date:iso(TODAY) };
    const dlg = document.createElement("dialog");
    dlg.className = "qr-dialog md-day";
    dlg.setAttribute("aria-labelledby", "md-heading");
    dlg.innerHTML = `<form>
      <header><h3 id="md-heading">${tr("午後を組み直す")}</h3><p></p></header>
      <div class="qr-body"><div data-md-form></div><div hidden data-md-plan></div></div>
      <p hidden role="alert" class="qr-error"></p>
      <footer>${button("close","キャンセル")}${button("back","戻る")}<button class="btn primary" type="submit"></button></footer>
    </form>`;
    const find = selector => dlg.querySelector(selector);
    const form = find("form"), edit = find("[data-md-form]"), plan = find("[data-md-plan]");
    const error = find("[role=alert]"), submit = find("[type=submit]"), back = find("[data-md-back]");
    let args, expected;
    function show(review) {
      plan.hidden = !review;
      edit.hidden = review;
      back.hidden = !review;
      find("header p").textContent = review ? tr("内容を確認してから反映してください。") : tr("変わった仕事だけ選んでください。");
      submit.textContent = review ? tr("時間割に反映") : tr("案を見る");
      submit.disabled = false;
      find(".qr-body").scrollTop = 0;
    }
    dlg.onclose = () => { dlg.remove(); opener.focus({preventScroll:true}); };
    dlg.oncancel = e => { if (form.inert) e.preventDefault(); };
    find("[data-md-close]").onclick = () => dlg.close();
    back.onclick = () => { error.hidden = true; show(false); };
    edit.onchange = e => {
      const field = e.target.closest("[data-md-id] select");
      if (!field) return;
      const [mins, who] = field.parentElement.querySelectorAll("input");
      mins.disabled = mins.hidden = field.value !== "left";
      mins.required = !mins.hidden;
      who.hidden = field.value !== "wait";
      if (!mins.hidden) mins.focus();
      if (!who.hidden) who.focus();
    };
    form.onsubmit = async event => {
      event.preventDefault();
      if (form.inert || submit.disabled) return;
      form.inert = true;
      error.hidden = true;
      try {
        if (plan.hidden) {
          args = values(form, base);
          const { result } = await request(args);
          expected = result.expected;
          plan.innerHTML = proposal(result, args);
          show(true);
        } else {
          const { result, data } = await request({...args, action:"midday_apply", expected});
          dlg.close();
          apply(data, false);
          toast(tr("時間割を更新しました"),"ok",{label:tr("元に戻す"),run:()=>undoChange(result.undo)});
        }
      } catch (err) {
        show(false);
        error.hidden = false;
        error.textContent = tr(err.message);
      } finally { form.inert = false; }
    };
    show(false);
    submit.disabled = true;
    document.body.append(dlg);
    dlg.showModal();
    try {
      const { result } = await request(base);
      edit.innerHTML = editor(result.tasks);
      submit.disabled = false;
    } catch (err) { error.hidden = false; error.textContent = tr(err.message); }
  });
})();
