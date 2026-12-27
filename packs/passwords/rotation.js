/* A worklist of entry IDs, scoped to one unlocked session. */
"use strict";
const PasswordRotation = (() => {
  const PV = PasswordVault, {t: tr, esc} = DSUI;
  let batch = null, dismiss = null;
  // This temporary handoff is bound to the selected entry, not just its username.
  let handoff = null;
  function target(origin, generate = false) {
    if (!handoff || !batch?.active || batch.todo[0] !== handoff.item.id ||
        !PV.items.includes(handoff.item) || route() !== "passwords") return null;
    // A direct link may accept a new candidate. Existing credentials remain
    // restricted to the original login origin, including its port.
    if (handoff.origin !== origin && !(generate && handoff.destination === origin)) return null;
    return handoff;
  }
  PV.onChromeRotation({
    target,
    get ready() { return !!handoff?.value; },
    accept(request, value, outcome, origin) {
      if (request !== target(origin, true) || handoff.value || !value || value === request.item.value) return false;
      Object.assign(handoff, {value, outcome, filledOrigin:origin, expires: Date.now() + 120000});
      return true;
    },
    abort(request) { if (handoff === request) handoff = null; },
    detect(origin, receipt) {
      const request = target(origin, true);
      if (!request?.value || request.filledOrigin !== origin || !receipt || receipt !== request.outcome || Date.now() >= request.expires) return false;
      delete request.outcome;
      request.detected = true;
      return true;
    },
  });
  async function launchChrome(direct) {
    const item = PV.items.find(x => x.id === batch.todo[0]);
    if (!item || !item.url || item.pending || handoff?.value) return;
    const destination = direct ? passwordChangePage(item.url) : null;
    if (direct && !destination) return;
    const request = {item, origin:new URL(item.url).origin, destination:destination?.origin};
    handoff = request;
    try { await PV.openChrome(item, direct); }
    catch (e) {
      if (handoff === request) handoff = null;
      throw e;
    }
  }

  function start(ids) {
    PV.lockIfDue();
    if (!batch && PV.state.open && ids.length) batch = {active:true, todo:[...new Set(ids)], later:[], updated:0};
  }

  // Membership is fixed at launch: resolving a reuse group or clearing a range
  // lookup must not drop other accounts that were in the original selection.
  function sync(replaced) {
    if (!PV.state.open) {
      batch = handoff = null;
      dismiss?.();
    }
    if (!batch || !replaced) return;
    if (handoff && !PV.items.includes(handoff.item)) {
      const staged = PV.logins.find(x => x.id === handoff.item.id && x.pending && x.pending === handoff.value);
      if (staged) handoff.item = staged;
      else handoff = null;
    }
    const live = new Set(PV.items.map(x => x.id));
    const keep = id => {
      if (replaced.has(id)) batch.updated++;
      return live.has(id) && !replaced.has(id);
    };
    const current = batch.todo[0];
    batch.todo = batch.todo.filter(keep);
    batch.later = batch.later.filter(keep);
    if (current !== batch.todo[0]) dismiss?.();
  }

  const button = (action, label, icon = "", style = "") =>
    `<button type="button" class="btn ${style}" data-pw-rotate="${action}">${icon}${esc(label)}</button>`;
  function launchButton(count) {
    return batch ? button("resume", tr("変更を再開"), I.left, "primary sm") :
      button("start", tr("順番に変更（{0}件）", {0:count}), I.key, "primary sm");
  }
  function openActions(site, change, chrome) {
    if (!site) return "";
    const link = (url, label, style = "") => `<a class="btn ${style}" href="${esc(url.href)}" target="_blank" rel="noopener noreferrer">${I.link}${esc(label)}</a>`;
    const login = tr("ログインページを開く");
    if (!change) return chrome ? button("chrome", tr("Chrome で開く"), I.link, handoff ? "" : "primary") : link(site, login);
    return chrome
      ? button("chromeChange", tr("Chrome で変更ページを開く"), I.link, "primary") + button("chrome", login, I.link)
      : link(change, tr("変更ページを開く"), "primary") + link(site, login);
  }
  function account(item, check) {
    const row = PasswordSafety.inspect(PV.logins, check).rows.find(x => x.id === item.id);
    let site;
    try {
      const url = new URL(item.url);
      if (/^https?:$/.test(url.protocol) && !url.username && !url.password) site = url;
    } catch { /* Entries without a login URL can still be changed manually. */ }
    const canOpen = PV.state.chrome && site?.protocol === "https:";
    const ready = !!handoff?.value;
    const change = !ready && site && passwordChangePage(site.href);
    return `<div class="pr-account">
      <div><h3>${esc(item.title)}</h3><p>${esc([item.user, site?.host].filter(Boolean).join(" · "))}</p></div>
      <div class="ps-tags">${row ? PasswordSafety.tagsFor(row) : ""}</div>
    </div>
    <div class="pr-step"><strong>${esc(tr("サイトのパスワード変更画面を開く"))}</strong>
      ${change ? `<p class="pr-hint pr-destination">${esc(tr("変更先 {0}", {0:change.host}))}</p>` : ""}
      <div class="pr-actions">${openActions(site, change, canOpen && !ready)}
      <button class="btn" type="button" data-pw-copy="${esc(item.id)}">${I.copy}${esc(tr("今のパスワードをコピー"))}</button></div>
    </div>
    <div class="pr-step"><strong>${esc(tr("サイトで変更してから保管庫に保存する"))}</strong>
      ${ready ? `${handoff.detected
        ? `<p class="pr-hint pr-detected" role="status">${I.check}${esc(tr("サイトに変更完了と表示されました。内容を確認してから保存してください。"))}</p>`
        : `<p class="pr-hint">${esc(tr("Chrome に入力しました。サイトで変更が完了したら保存してください。"))}</p>`}
        <div class="pr-actions">${button(handoff.detected ? "saveDetected" : "saveChrome", tr("保存して次へ"), I.check, "primary")}${button("discard", tr("候補を破棄"))}</div>` :
        `${canOpen ? `<p class="pr-hint">${esc(change ? tr("変更画面でアカウントを確認し、拡張機能の鍵から［Dev で選ぶ・追加する］を選びます。") : tr("［Chrome で開く］を押し、変更画面で拡張機能の鍵から［Dev で選ぶ・追加する］を選びます。"))}</p>` : ""}
        <div class="pr-actions">${button("change", tr("新しいパスワードを準備"), I.key, canOpen ? "" : "primary")}${button("skip", tr("後回し"))}</div>`}
    </div>`;
  }

  function view(check) {
    const {todo, later, updated} = batch, total = updated + todo.length + later.length;
    const current = PV.items.find(x => x.id === todo[0]);
    const progress = tr("保管庫を更新 {0} / {1}件", {0:updated, 1:total});
    return `<section class="pw-safety pw-rotation">
      <div class="ds-bar">${current || later.length ? button("pause", tr("一時停止"), I.left) : ""}
        <span class="ds-spacer"></span>
        <button class="btn" type="button" data-pw-close>${I.shield}${esc(tr("鍵をかける"))}</button>
      </div>
      <div class="pr-body">
        <header class="ps-head"><span class="ps-icon">${I.shield}</span><h2>${esc(tr("パスワードを順番に変更"))}</h2></header>
        <div class="ds-card pr-panel" aria-live="polite">
          <div class="pr-count"><b>${esc(progress)}</b><span>${esc(tr("後回し {0}件", {0:later.length}))}</span></div>
          <progress aria-label="${esc(progress)}" max="${total || 1}" value="${updated}"></progress>
          ${current ? account(current, check) : `<div class="ps-empty">${later.length ?
            button("retry", tr("後回しにした登録に進む"), I.left, "primary") : I.check + esc(tr("残りの登録はありません"))}</div>`}
        </div>
        <footer>${current || later.length ? `<p>${esc(tr("鍵をかけると進捗と保存前の入力は消えます。"))}</p>` : ""}
          ${button("end", tr("安全性チェックに戻って終了"))}</footer>
      </div>
    </section>`;
  }

  async function change(session, generate, request = null, detected = false) {
    if (dismiss) return;
    const current = session.todo[0];
    await PV.open();
    if (batch !== session || current !== session.todo[0] || dismiss) return;
    const item = PV.items.find(x => x.id === session.todo[0]);
    if (!item || (request && request !== target(request.origin))) return;
    // Only a click on the detected state's save button may skip the manual check.
    if (detected && request?.detected) {
      if (request.saving) return;
      request.saving = true;
      try { await PV.put(PV.entry({...item, value:request.value}, item), item); }
      finally { request.saving = false; }
      return;
    }
    const done = DSUI.dialog({
      title: [item.title, item.user].filter(Boolean).join(" · "),
      body: request ? request.filledOrigin + "\n" + tr("Chrome に入力しました。サイトで変更が完了したら保存してください。") :
        tr("サイトで変更してから保管庫に保存する"),
      fields: [
        ...(request ? [] : [{name:"value", label:tr("新しいパスワード"), type:"password", mono:true, required:true, maxlength:5000, autocomplete:"new-password"}]),
        {name:"confirmed", label:tr("サイトで変更しました"), type:"check"},
      ],
      ok: tr("保存して次へ"),
      validate: v => v.value === item.value ? tr("今と違うパスワードを入力してください") :
        !v.confirmed ? tr("サイトでの変更を確認してください") : "",
      onSave: async v => {
        PV.lockIfDue();
        if (batch !== session || session.todo[0] !== item.id) return {};
        if (request && request !== target(request.origin)) throw new Error(tr("もう一度お試しください"));
        try { await PV.put(PV.entry({...item, value:request ? request.value : v.value}, item), item); }
        catch (error) {
          if (batch === session && session.todo[0] === item.id) throw error;
        }
        return {};
      },
    });
    const confirmed = document.querySelector('.ds-modal [name="confirmed"]');
    const modal = confirmed.closest(".ds-modal"), input = modal.querySelector('[name="value"]');
    dismiss = () => {
      if (input) input.value = "";
      if (modal.classList.contains("busy")) modal.style.display = "none";
      else modal.querySelector('[data-r="0"]').click();
    };
    if (input) addTools(session, generate, input, confirmed);
    try { await done; }
    finally { if (input) input.value = ""; dismiss = null; }
  }
  function addTools(session, generate, input, confirmed) {
    const tools = document.createElement("div");
    tools.className = "pw-tools pr-tools";
    tools.innerHTML = `<button type="button" class="ds-btn" data-k="make">${esc(tr("自動で作る"))}</button>
      <button type="button" class="ds-btn" data-k="copy">${esc(tr("パスワードをコピー"))}</button>`;
    input.closest(".ds-field").after(tools);
    const copy = tools.querySelector('[data-k="copy"]');
    copy.disabled = true;
    input.oninput = () => {
      confirmed.checked = false;
      copy.disabled = !input.value;
    };
    tools.querySelector('[data-k="make"]').onclick = () => {
      PV.lockIfDue();
      if (batch !== session) return;
      input.value = generate();
      input.oninput();
    };
    copy.onclick = async () => {
      PV.lockIfDue();
      if (batch !== session || !input.value) return;
      try { await PV.copy(input.value, tr("パスワードをコピーしました")); }
      catch (e) { DSUI.toast(tr(e.message), {kind:"err"}); }
    };
  }
  async function action(name, generate) {
    PV.lockIfDue();
    if (!batch || handoff?.saving) return;
    if (name === "chrome" || name === "chromeChange") return launchChrome(name === "chromeChange");
    if (name === "saveDetected" && handoff?.detected) return change(batch, generate, handoff, true);
    if (name === "saveChrome" && handoff?.value) return change(batch, generate, handoff);
    if (handoff?.value && ["skip", "change"].includes(name)) return;
    if (handoff?.value && ["end", "discard"].includes(name)) {
      const request = handoff;
      if (!await DSUI.confirm(tr("Chrome に入力した候補を保存せずに破棄しますか？"), {danger:true, ok:tr("候補を破棄")}) || request !== handoff) return;
      await PV.resolvePending(request.item, false);
      handoff = null;
    }
    if (["skip", "change", "end"].includes(name)) handoff = null;
    if (name === "pause" && handoff) {
      delete handoff.outcome;
      if (!handoff.value) handoff = null;
    }
    if (name === "end") batch = null;
    else if (name === "pause") batch.active = false;
    else if (name === "resume") batch.active = true;
    else if (name === "skip" && batch.todo.length) batch.later.push(batch.todo.shift());
    else if (name === "retry" && !batch.todo.length) batch.todo = batch.later.splice(0);
    else if (name === "change") await change(batch, generate);
  }
  return {start, sync, launchButton, view, action, get active() { return !!batch?.active; }, get pending() { return !!batch; }};
})();
