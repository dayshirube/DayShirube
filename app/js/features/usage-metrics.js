"use strict";
(() => {
  const send = (action, audience) => api("/api/usage-metrics", {action, audience});
  let active = false, touched = 0, last = "";
  function count(stage) {
    if (!active || document.hidden || Date.now() - touched > 60000) return;
    const key = new Date().toDateString();
    if (stage === "view" && last === key) return;
    send(stage, current.audience).then(r => { if (active && r.audience === current.audience) last = key; }).catch(() => {});
  }
  async function promptUsage(state) {
    if (document.querySelector("#usageConsent")) return;
    const dlg = document.createElement("dialog");
    dlg.id = "usageConsent";
    dlg.className = "ask";
    const t = s => esc(tr(s));
    dlg.setAttribute("aria-labelledby", "usageTitle");
    dlg.innerHTML = `<form>
      <div class="usage-label"><span aria-hidden="true">${I.shield}</span>${t("利用統計への参加")}</div>
      <h3 id="usageTitle" tabindex="-1" autofocus>${t(active ? "利用統計に参加しています" : "DayShirube の改善にご協力いただけますか？")}</h3>
      <p>${t("参加は任意です。設定の「アプリ情報」からいつでも停止できます。")}</p>
      <ul>
        <li><strong>${t("送信するもの")}</strong>${t("閲覧・業務利用の日付と、週・月の初回利用や継続を示す情報")}</li>
        <li><strong>${t("送信しないもの")}</strong>${t("タスクや会話の内容、固定の端末ID")}</li>
      </ul>
      <details><summary>${t("送信内容と保存期間")}</summary>
      <p>${t("送信先は運営者が管理する Azure 東日本です。通信時にIPアドレスを処理しますが、利用統計には保存しません。")}</p>
      <p>${t("データ形式の版と送信ごとの乱数も送ります。重複を防ぐ乱数は受信日の7日後（UTC）、日別集計は当月を含む13か月を過ぎた後、日次処理で削除します。")}</p>
      <p>${t("このPCに参加の選択、初回利用週、最終利用日を保存します。送信待ちのデータは72時間後の次の処理で消去します。")}</p>
      <p>${t("停止すると、このPCの利用記録と送信待ちのデータを消去します。送信済みの集計から個別に削除することはできません。")}</p>
      ${state.pending.length ? `<p>${t("送信待ちのデータ")}</p><pre>${esc(JSON.stringify(state.pending,null,2))}</pre>`
        : `<p>${t("送信待ちのデータはありません。")}</p>`}</details>
      <p role="status">${state.test ? t("試験用・このPC内のみ") : ""}</p>
      <div class="ask-actions"><button type="button" class="btn" data-choice="decline">${t(active ? "参加を停止" : "参加しない")}</button>
      <button type="button" class="btn" data-choice="accept">${t(active ? "参加を継続" : "協力する")}</button></div></form>`;
    document.body.append(dlg);
    let busy = false;
    async function save(choice) {
      if (busy) return;
      busy = true;
      try {
        const result = await send(choice === "accept" ? "accept-v2" : choice, "general");
        applyState(result);
        dlg.close();
      } catch {
        busy = false;
        dlg.querySelector('[role=status]').textContent = tr("保存できませんでした。もう一度お試しください。");
      }
    }
    dlg.onclick = e => { if (e.target.dataset.choice) save(e.target.dataset.choice); };
    dlg.oncancel = e => { if (busy || !state.choice) { e.preventDefault(); save("decline"); } };
    dlg.onclose = () => dlg.remove();
    dlg.showModal();
  }
  const names = {general:"一般ユーザー", self:"自分", test:"開発テスト"};
  let current;
  function applyState(state) {
    current = state;
    active = state.choice === "on";
    last = "";
    settings();
  }
  function chooseAudience(state) {
    const dlg = document.createElement("dialog");
    dlg.id = "usageAudience";
    dlg.className = "ask";
    const t = s => esc(tr(s));
    const notes = {
      general:"同意した場合だけ一般の統計に参加します。戻すと再度同意が必要です。",
      self:"閲覧・業務の日付をこのPCだけに最大13か月記録します。外部には送信しません。",
      test:"記録も送信もしません。"
    };
    dlg.setAttribute("aria-labelledby","audienceTitle");
    dlg.innerHTML = `<form>
      <h3 id="audienceTitle">${t("このPCの利用統計")}</h3>
      ${Object.keys(names).map(key => `<label><input type="radio" name="audience" value="${key}" ${key===state.audience?"checked":""}>
        <span><strong>${t(names[key])}</strong>${t(notes[key])}</span></label>`).join("")}
      <p>${t("区分を変えると送信待ちと自分の記録が消えます。送信済みの集計は変わりません。")}</p>
      <p role="status"></p>
      <div class="ask-actions"><button type="button" class="btn">${t("キャンセル")}</button>
        <button class="btn primary" disabled>${t("変更する")}</button></div></form>`;
    const form = dlg.querySelector("form");
    const submit = form.querySelector(".primary");
    form.onchange = () => { submit.disabled = form.elements.audience.value === state.audience; };
    form.querySelector("[type=button]").onclick = () => dlg.close();
    form.onsubmit = async e => {
      e.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      try {
        const result = await send(form.elements.audience.value, state.audience);
        applyState(result);
        dlg.close();
        if (result.enabled && !result.choice) promptUsage(result);
      } catch {
        form.querySelector("[role=status]").textContent = tr("保存できませんでした。もう一度お試しください。");
        submit.disabled = false;
      }
    };
    dlg.onclose = () => dlg.remove();
    document.body.append(dlg);
    dlg.showModal();
  }
  function settings() {
    const about = document.querySelector("[data-set-about]");
    const dev = document.querySelector(".set-developer .dev-paths");
    if (about && current.enabled && !about.querySelector("[data-usage]")) {
      const b = document.createElement("button");
      b.className = "set-agent set-about-link";
      b.dataset.usage = "1";
      b.textContent = tr("利用統計への参加");
      b.onclick = () => refresh(s => { if (s.enabled) promptUsage(s); });
      about.append(b);
    } else if (about && !current.enabled) about.querySelector("[data-usage]")?.remove();
    if (!dev) return;
    let button = dev.parentNode.querySelector("[data-audience]");
    if (!button) {
      button = document.createElement("button");
      button.className = "btn sm";
      button.dataset.audience = "1";
      button.onclick = () => refresh(s => { if (!s.locked) chooseAudience(s); });
      dev.after(button);
    }
    const label = tr("このPCの利用統計")+" · "+tr(names[current.audience])+
      (current.audience === "general" && !current.enabled ? " · "+tr("未接続") : "");
    if (button.textContent !== label) button.textContent = label;
    button.disabled = !!current.locked;
  }
  function refresh(open) {
    send("state").then(s => { applyState(s); open(s); }).catch(() => toast(tr("読み込めませんでした"),"err"));
  }
  addEventListener("load", async () => {
    if (!SERVED) return;
    const state = await send("state").catch(() => null);
    if (!state?.audience) return;
    applyState(state);
    window.usageWork = () => count("work");
    for (const type of ["click","keydown"]) document.addEventListener(type,e => {
      if (!e.isTrusted || document.hidden || e.target.closest("dialog")) return;
      touched = Date.now();
      const target = e.target.closest("[data-route]")?.dataset.route;
      if (["today","board","calendar"].includes(target) ||
          (e.target.closest("#view") && ["today","board","calendar"].includes(route()))) count("view");
    },true);
    new MutationObserver(settings).observe(document.getElementById("view"), {childList:true,subtree:true});
    settings();
    if (state.enabled && !state.choice) promptUsage(state);
  });
})();
