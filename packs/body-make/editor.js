/* 記録を日付単位で編集する。開いた版を保存時に照合し、競合時は入力を残す。 */
const BodyEditor = (() => {
  "use strict";
  const {t: tr} = DSUI;   // 訳・知らせ・確かめるは部品（DSUI）。この枠は日付を選ぶたびに記録を読み直すので、自前の <dialog> のまま
  const M = BodyMetrics;
  const paper = "https://pubmed.ncbi.nlm.nih.gov/30030479/";
  const tapeGuide = "https://wwwn.cdc.gov/nchs/data/nhanes/public/2003/manuals/BM.pdf#page=29";
  function field(name) {
    const unit = M.units(name);
    const maximum = name === "fat" ? 99.9 : name === "weight" ? 1000 : name === "height" ? 300 : 500;
    return `<label class="bm-field"><span>${tr(M.numeric[name])}</span><span class="bm-input-unit"><input name="${name}" type="number" inputmode="decimal" step="any" min="0.1" max="${maximum}" placeholder="—" aria-label="${tr(M.numeric[name])} (${unit})"><small>${unit}</small></span></label>`;
  }
  function open(date, actions) {
    if (document.querySelector(".bm-editor")) return;
    const dialog = document.createElement("dialog");
    dialog.className = "bm-editor";
    dialog.setAttribute("aria-labelledby","bm-editor-title");
    dialog.innerHTML = `<form>
      <header class="bm-editor-head"><h2 id="bm-editor-title">${tr("計測を記録")}</h2>
        <button class="icon-btn sm" type="button" data-close aria-label="${tr("閉じる")}" title="${tr("閉じる（Esc）")}">${I.x}</button></header>
      <div class="bm-form-scroll"><label class="bm-date-field">${tr("計測日")} <input type="date" name="date" max="${M.today()}" required></label>
        <fieldset disabled class="bm-entry-fields"><div class="bm-field-grid bm-main-fields">${field("weight")}${field("fat")}</div>
        <p class="bm-field-note">${tr("体重だけでも保存できます。体脂肪率には体組成計で測った値を入力します。")}</p>
        <details open><summary>${tr("部位の採寸")}<span>cm</span></summary><div class="bm-circ-fields">${Object.keys(M.parts).map(field).join("")}</div>
        <p class="bm-field-note">${tr("腹囲は腰骨の上端に沿って水平に、自然に息を吐いたところで測ります。")} <a href="${tapeGuide}" target="_blank" rel="noopener noreferrer">${tr("出典：NHANESの採寸手順")}</a></p></details>
        <details data-depths><summary>${tr("横から見た体の厚み")}<span>cm</span></summary>
          <p class="bm-field-note">${tr("周囲を測った位置で、体の前面から背面までの直線距離を測れた部位だけ入力します。")}</p>
          <div class="bm-circ-fields">${Object.keys(M.depths).map(field).join("")}</div></details>
        <details data-rfm><summary>${tr("身長と体脂肪率の推定")}</summary><div class="bm-field-grid">${field("height")}
          <label class="bm-field"><span>${tr("RFM推定式")}</span><select name="formula">
            <option value="">${tr("使わない")}</option><option value="male">${tr("20歳以上・男性式")}</option><option value="female">${tr("20歳以上・女性式")}</option>
          </select></label></div><p class="bm-preview" data-preview></p>
          <p class="bm-field-note">${tr("初めて選ぶと、次の計測に身長と式を引き継ぎます。推定には当日測った腹囲を使います。")} <a href="${paper}" target="_blank" rel="noopener noreferrer">${tr("出典：RFMの原著論文")}</a></p></details>
        <label class="bm-field bm-note"><span>${tr("ひとことメモ")}</span><textarea name="note" rows="2" maxlength="500" placeholder="${tr("トレーニングや計測時の様子など")}"></textarea></label></fieldset>
        <div class="bm-form-error" role="alert" hidden><span></span> <button class="btn sm" type="button" data-reload>${tr("最新の記録を開く")}</button></div>
      </div>
      <footer class="bm-editor-foot"><button type="button" class="bm-delete" hidden>${tr("この日の記録を削除")}</button><span></span>
        <button class="btn primary" type="submit" disabled>${tr("保存")}</button></footer></form>`;
    document.body.append(dialog);
    const form = dialog.querySelector("form"), fields = form.elements, fieldset = form.querySelector("fieldset");
    const submit = form.querySelector("[type=submit]"), remove = form.querySelector(".bm-delete");
    const error = form.querySelector("[role=alert]"), retry = form.querySelector("[data-reload]");
    let key = "", expected = null, dirty = false, writing = false, seq = 0;
    const report = (message = "", canReload = false) => {
      error.hidden = !message; error.querySelector("span").textContent = message; retry.hidden = !canReload;
    };
    function preview() {
      const row = {height:fields.height.valueAsNumber, waist:fields.waist.valueAsNumber, formula:fields.formula.value};
      const value = M.estimate(row);
      const hint = !row.formula ? "推定を使うときは、該当する式を選んでください。" :
        !M.measured(row,"height") || !M.measured(row,"waist") ? "身長とこの日の腹囲を入力すると概算が出ます。" : "身長と腹囲の値を確認してください。";
      form.querySelector("[data-preview]").textContent = value === null ? tr(hint) : tr("RFM推定　約 {value}%",{value:Math.round(value)});
    }
    function populate(raw, when) {
      const prior = actions.rows().filter(r => r.date <= when).at(-1);
      const value = raw?.index || {height:prior?.height, formula:prior?.formula};
      for (const name of Object.keys(M.numeric)) fields[name].value = value[name] ?? "";
      fields.note.value = value.note || ""; fields.formula.value = value.formula || "";
      if (value.formula) form.querySelector("[data-rfm]").open = true;
      if (Object.keys(M.depths).some(k => M.measured(value,k))) form.querySelector("[data-depths]").open = true;
      preview(); dirty = false;
    }
    async function selectDay(when, force = false) {
      const request = ++seq;
      fieldset.disabled = true; submit.disabled = true; remove.disabled = true; report();
      if (!when || !fields.date.validity.valid) {
        report(tr("今日までの計測日を選んでください。")); return;
      }
      try {
        const raw = await actions.read(when);
        if (request !== seq || !dialog.isConnected) return;
        const keep = dirty && !expected && !raw && !force;
        if (dirty && !keep && !force && !await DSUI.confirm(tr("編集中の入力を破棄して、選んだ日の記録を開きますか？"),{ok:tr("記録を開く"),danger:true})) {
          fields.date.value = key;
        } else {
          if (!keep) populate(raw, when);
          key = when; expected = raw;
          dialog.querySelector("h2").textContent = tr(raw ? "計測を編集" : "計測を記録");
          remove.hidden = !raw;
        }
        fieldset.disabled = false; submit.disabled = false; remove.disabled = false;
      } catch (err) {
        if (request === seq) report(err.message, true);
      }
    }
    function collect() {
      const entry = {...(expected?.index || {})};
      for (const name of Object.keys(M.numeric)) {
        const value = fields[name].valueAsNumber;
        if (M.positive(value)) entry[name] = value; else delete entry[name];
      }
      if (fields.formula.value) entry.formula = fields.formula.value; else delete entry.formula;
      if (fields.note.value.trim()) entry.note = fields.note.value.trim(); else delete entry.note;
      return entry;
    }
    async function write(value) {
      if (writing || !key || key !== fields.date.value) return;
      writing = true; fieldset.disabled = true; fields.date.disabled = true; submit.disabled = remove.disabled = true; report();
      try {
        await actions.write(key, value, expected);
        dialog.close();
        DSUI.toast(tr(value ? "計測を保存しました" : "計測を削除しました"));
      } catch (err) {
        report(err.message, true);
      } finally {
        writing = false; fieldset.disabled = fields.date.disabled = submit.disabled = remove.disabled = false;
      }
    }
    fields.date.value = date;
    fields.date.onchange = () => selectDay(fields.date.value);
    form.oninput = e => { if (e.target !== fields.date) {dirty = true; preview();} };
    form.onsubmit = e => {
      e.preventDefault();
      if (fieldset.disabled || !form.reportValidity()) return;
      const entry = collect();
      for (const key of Object.keys(M.depths)) {
        if (!M.measured(entry,key)) continue;
        const part = key.slice(0,-"Depth".length);
        if (!M.measured(entry,part) || entry[key]*2 >= entry[part]) {
          report(tr("{depth}には、同じ位置の{part}の半分より小さい値を入力してください。",{depth:tr(M.depths[key]),part:tr(M.parts[part])}));
          form.querySelector("[data-depths]").open = true; fields[key].focus(); return;
        }
      }
      if (!M.measured(entry,"weight") && !M.measured(entry,"fat") && !M.shaped(entry)) {
        report(tr("体重・体脂肪率・採寸のどれかひとつを入力してください。")); return;
      }
      write({...expected, index:entry});
    };
    retry.onclick = () => selectDay(fields.date.value, true);
    remove.onclick = async () => {
      if (!writing && expected && await DSUI.confirm(tr("{date}の計測を削除しますか？",{date:M.formatDay(key,true)}),{ok:tr("削除"),danger:true})) write(null);
    };
    form.querySelector("[data-close]").onclick = () => {if (!writing) dialog.close();};
    dialog.oncancel = e => {if (writing) e.preventDefault();};
    dialog.addEventListener("close",() => {seq++; dialog.remove();}, {once:true});
    showDismissibleDialog(dialog);
    selectDay(date).then(() => {if (dialog.isConnected && !fieldset.disabled) fields.weight.focus({preventScroll:true});});
  }
  return {open};
})();
