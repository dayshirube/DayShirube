/* Only declarative settings can travel with a message. Render previews locally. */
"use strict";
const packIdeas = (() => {
  const name = (field, id) => tr(new Map(field.items).get(id));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  function read(values, {key, part}) {
    const value = values[key];
    return part === "choice" ? value : part === "order" ? value.order : value.hidden.includes(part.slice(5));
  }
  function set(values, {key, part, value}) {
    if (part === "choice") values[key] = value;
    else if (part === "order") values[key].order = [...value];
    else {
      const hidden = new Set(values[key].hidden);
      if (value) hidden.add(part.slice(5)); else hidden.delete(part.slice(5));
      values[key].hidden = [...hidden];
    }
  }
  function label(sheet, row) {
    const {part, key, value} = row, field = sheet.fields[key];
    const title = part.startsWith("hide:") ? name(field, part.slice(5)) : tr(field.label);
    const format = v => part === "choice" ? name(field, v) : part === "order"
      ? v.map(id => name(field, id)).join(" → ") : tr(v ? "非表示" : "表示");
    const before = read(sheet.values, row);
    return {title, before:format(before), after:format(value), equal:same(before, value)};
  }
  function all(sheet) {
    return Object.entries(sheet.fields).flatMap(([key, spec]) => {
      const parts = spec.type === "choice" ? ["choice"] : [...spec.items.map(([id]) => "hide:" + id), "order"];
      return parts.map(part => ({key, part, value:read(sheet.values, {key,part})}));
    });
  }
  function editor(sheet, changes) {
    const rows = all(sheet);
    return `<div class="pc-fields">${rows.map((row, i) => {
      const {part,key} = row, spec = sheet.fields[key];
      const picked = changes.find(x => x.key === key && x.part === part);
      const opts = part === "choice" ? spec.items.map(([id]) => id) : part === "order" ?
        row.value.map((_,j) => [...row.value.slice(j),...row.value.slice(0,j)]) : [false, true];
      const options = opts.map((value,j) => `<option value="${j}" ${same(value,picked?.value ?? row.value) ? "selected" : ""}>${esc(label(sheet,{...row,value}).after)}</option>`).join("");
      return `<div class="pc-field"><label><input type="checkbox" data-pc-check="${i}" ${picked?"checked":""}>${esc(label(sheet,row).title)}</label>
        <select class="ds-input" data-pc-value="${i}" aria-label="${esc(label(sheet,row).title)}">${options}</select></div>`;
    }).join("")}</div>`;
  }
  function collect(sheet, parent) {
    const rows = all(sheet);
    return [...parent.querySelectorAll("[data-pc-check]:checked")].map(el => {
      const i = el.dataset.pcCheck, row = rows[i], spec = sheet.fields[row.key];
      const j = +parent.querySelector(`[data-pc-value="${i}"]`).value;
      const value = row.part === "choice" ? spec.items[j][0] : row.part === "order" ?
        [...row.value.slice(j), ...row.value.slice(0,j)] : !!j;
      return {...row,value};
    });
  }
  function example(p, sheet) {
    if (p.id !== "reading-log" || !sheet?.fields["desk-main"] || !sheet.fields["desk-side"]) return null;
    return {title: tr("夜の読書"), body: tr("寝る前に、今読んでいる本だけに集中できるようにしました。"),
      changes: [{key:"desk-main", part:"hide:queue", value:true}, {key:"desk-side", part:"hide:recall", value:true}]};
  }
  function sample(p, sheet, values) {
    const reading = p.id === "reading-log";
    const labels = {reading:"book", queue:"list", week:"cal", recall:"chat"};
    const line = (title, icon, info = "") => `<div class="pc-sample-line">${I[icon] || I.list}<b>${esc(title)}</b><small>${esc(info)}</small></div>`;
    const fields = Object.entries(sheet.fields);
    const layout = fields.map(([key, f]) => f.type !== "layout" ? "" :
      values[key].order.filter(id => !values[key].hidden.includes(id)).map(id => line(name(f,id),labels[id])).join("")).join("");
    const choices = fields.map(([key,f]) => f.type !== "choice" ? "" : line(tr(f.label),"folder",name(f,values[key]))).join("");
    return `<div class="pc-sample" aria-live="polite">${choices}
      ${reading ? `<div class="pc-book"><small>${I.book}${tr("続きから読む")}</small><strong>${tr("暮らしのなかの観察")}</strong>
        <span>${tr("今日読んだ")}</span></div>` : ""}${layout}</div>`;
  }
  function rows(sheet, changes, select) {
    return changes.map((change,i) => {
      const t = label(sheet, change);
      return `<label class="pc-option">${select ? `<input type="checkbox" data-pc-option="${i}" ${t.equal?"disabled":""}>` : I.check}
        <span><b>${esc(t.title)}</b><small>${esc(t.equal ? tr("今と同じ設定") : t.before + "  →  " + t.after)}</small></span></label>`;
    }).join("");
  }
  function preview(panel, item) {
    const {sheet} = panel.data;
    const root = panel.el;
    const values = () => [...root.querySelectorAll("[data-pc-option]:checked")].map(el => item.changes[+el.dataset.pcOption]);
    let before = false, trial = false;
    root.innerHTML = panel.header("みんなの工夫",true) + `<div class="pc-scroll pc-preview">
      <div class="pc-heading"><div class="pc-medal">${item.example ? I.moon : I.spark}</div>
      <div><h2>${esc(item.title)}</h2><small>${esc(item.by)} · ${esc(packDisplayName(panel.p))} ${esc(item.version || "")}</small></div></div>
      <p>${esc(item.body)}</p><div class="pc-compare">
      <section><h3>${tr("取り入れる変更")}</h3>${rows(sheet, item.changes,true)}
      <p class="pc-safe">${I.shield}${tr("変更するのは表示設定だけです")}</p></section>
      <section class="pc-proof"><div class="ds-seg"><button data-pc-before="1">${tr("今の表示")}</button><button data-pc-before="0">${tr("取り入れた後")}</button></div>
      <div data-pc-sample></div><small>${tr("見本のデータで表示しています")}</small></section></div></div>
      <footer class="pc-footer"><span></span><button class="ds-btn" data-pc-cancel></button><button class="ds-btn primary" data-pc-use></button></footer>`;
    const use = root.querySelector("[data-pc-use]"), cancel = root.querySelector("[data-pc-cancel]");
    const paint = () => {
      root.querySelector(".pc-preview").classList.toggle("is-trying",trial);
      const selected = values(), v = structuredClone(sheet.values);
      if (!before) selected.forEach(change => set(v,change));
      root.querySelectorAll("[data-pc-before]").forEach(b => b.setAttribute("aria-pressed", String(!!+b.dataset.pcBefore === before)));
      root.querySelector("[data-pc-sample]").innerHTML = sample(panel.p,sheet,v);
      root.querySelector("footer span").textContent = !sheet.enabled ? tr("マイパックで有効にしてから保存できます") :
        tr(trial ? "まだ保存していません。自分用の設定として保存できます。" : "保存後も元に戻せます");
      cancel.textContent = tr(trial ? "選び直す" : "キャンセル");
      use.textContent = trial ? tr("このまま使う") : tr("選んだ{count}件を試す",{count:selected.length});
      use.disabled = !selected.length || trial && (!sheet.enabled || before);
    };
    const first = root.querySelector("[data-pc-option]:not(:disabled)");
    if (first) first.checked = true;
    root.querySelectorAll("[data-pc-before]").forEach(b => b.onclick = () => {before = !!+b.dataset.pcBefore;paint();});
    for (const input of root.querySelectorAll("input")) input.onchange = () => { trial = before = false; paint(); };
    cancel.onclick = () => {if (!trial) return panel.back(); trial = false;paint();};
    use.onclick = () => {
      if (!trial) { trial = true; before = false; paint();return; }
      panel.send("apply",{changes:values(),name:item.title.slice(0,70),token:sheet.token});
    };
    paint();
  }
  return {preview, editor, collect, example, rows, label};
})();
