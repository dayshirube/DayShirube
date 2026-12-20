/* One opt-in dispatch from a new PC chat. Never send text to a classifier. */
"use strict";

UI_MESSAGES_EN["残り{0}%超"] = "Over {0}% left";
if (typeof UI_TRANSLATIONS !== "undefined") UI_TRANSLATIONS["残り{0}%超"] = ["剩余超过{0}%","剩餘超過{0}%","잔여 {0}% 초과","Còn hơn {0}%","Queda más del {0}%","Resta mais de {0}%","Über {0}% übrig","Plus de {0}% restants"];

const chatRouting = (() => {
  const names = { claude: "Claude Code", codex: "Codex", "bridge-ai": "DayShirube AI", antigravity: "Antigravity" };
  const work = {
    build: ["実装・テスト", "codex", /実装|修正|直して|不具合|テスト|バグ|debug|implement|fix|test|コードを書/i],
    review: ["調査・レビュー", "claude", /調査|調べ|レビュー|検証|比較|review|research|compare/i],
    plan: ["企画・設計", "claude", /設計|企画|壁打ち|提案|方針|design|plan|brainstorm/i],
    desk: ["要約・タスク整理", "bridge-ai", /要約|まとめ|タスク|日程|予定|議事録|summari[sz]|schedule|task/i],
    other: ["その他", "claude", /./s],
  };
  const policies = { save: ["温存", 40], normal: ["バランス", 20], use: ["積極活用", 5] };
  const key = () => "ds-chat-routing-v1:" + D.root;
  function preferences() {
    let saved;
    try { saved = JSON.parse(localStorage.getItem(key())); } catch {}
    const prefs = { policy: Object.hasOwn(policies, saved?.policy) ? saved.policy : "normal" };
    for (const [id, [, fallback]] of Object.entries(work)) {
      prefs[id] = Object.hasOwn(names, saved?.[id]) ? saved[id] : fallback;
    }
    return prefs;
  }
  function classify(text) {
    const intent = text.replace(/(?:実装|修正|変更|テスト|コードを書)(?:せず|しない|かず|かない)|(?:do not|don.t|without) (?:implement|fix|test|edit)\w*/gi,"");
    const end = intent.trim().replace(/[。！？!?]+$/, "");
    if (/(?:要約|まとめ|summarize)(?:して|て|してください|てください|をお願い)?$/i.test(end)) return "desk";
    if (/(?:レビュー|調査|比較|検証)(?:して|してください|をお願い)?$/.test(end)) return "review";
    return Object.keys(work).find(id => work[id][2].test(intent)) || "other";
  }
  // Compare only eligible, individually rated agents on the same job.
  function evidence(kind, text, choices, performance) {
    const job = {plan:"plan",desk:"summary",build:"test",review:/調査|調べ|research/i.test(text)?"research":"review"}[kind];
    if (!job || (kind==="build" && !/テスト|test/i.test(text)) ||
        (kind==="desk" && !/要約|まとめ|summari/i.test(text))) return;
    const scores = performance.filter(r=>r.job===job && choices.some(c=>c.id===r.route)
      && ["claude","codex"].includes(r.route) && r.used+r.skipped>=3 && r.good+r.revise>=3)
      .map(r=>({id:r.route, row:r, score:(r.used/(r.used+r.skipped)+r.good/(r.good+r.revise))/2}))
      .sort((a,b)=>b.score-a.score);
    if (scores.length!==2) return;
    const [a,b]=scores;
    if (a.score-b.score>=0.2-1e-9) return a;
    // Use reported savings only for comparable work with similar quality.
    if (a.score-b.score<=0.05 && scores.every(x=>x.row.timed>=3)) {
      const gap=a.row.minutes/a.row.timed-b.row.minutes/b.row.timed;
      if (Math.abs(gap)>=5) return {id:gap>0?a.id:b.id, savings:true};
    }
  }
  function choose(text, prefs, agents, rows, now, images, development, selectedKind, performance=[]) {
    const kind = selectedKind || classify(text);
    const reserve = policies[prefs.policy][1];
    const choices = [];
    for (const [id, name] of Object.entries(names)) {
      const a = agents.find(x => x.id === id && x.ok && !x.login_required);
      if (!a || (images && !a.images) || (development && !["claude","codex"].includes(id))) continue;
      // chat_agents exposes speeds for DayShirube AI only on the Cloud connection.
      if (a.chat_defaults?.speed === "fast" || (id === "bridge-ai" && !a.speeds?.length)) continue;
      const windows = rows.filter(r => r.name === name);
      if (!windows.length || windows.some(r => !(r.left > reserve && r.at <= now && now - r.at <= 3600 && r.reset > now))) continue;
      const spare = windows.filter(r => r.forecast?.left > reserve && r.reset - now <= 86400)
        .sort((a,b) => a.reset - b.reset)[0];
      const score = (id === prefs[kind] ? 2 : 0) + (spare ? {save:0, normal:1, use:3}[prefs.policy] : 0);
      choices.push({ id, name, kind, spare, score, windows });
    }
    const preferred=evidence(kind,text,choices,performance);
    for (const item of choices) if (item.id===preferred?.id && prefs.policy!=="save") {
      item.score+=2.5;
      item.proven=true;
      item.savings=!!preferred.savings;
    }
    return choices.sort((a,b) => b.score - a.score || (a.spare?.reset || Infinity) - (b.spare?.reset || Infinity))[0];
  }
  const options = (items, v) => Object.entries(items).map(([id, label]) =>
    `<option value="${id}" ${v === id ? "selected" : ""}>${esc(label)}</option>`).join("");
  const menu = () => ({ attrs: "data-routing-open", name: tr("AIにおまかせ"), note: tr("担当と残り枠で選ぶ") });
  async function open(preview) {
    chatPickClose();
    const pane = CH.panes[CH.ap], msgs = pane.msgs;
    if (pane.cur || curRun() || pane.submitChat || document.querySelector("#chat-routing")) return;
    const prefs = preview?.config || preferences();
    const dialog = document.createElement("dialog");
    dialog.id = "chat-routing";
    dialog.className = "ask";
    dialog.style.cssText = "max-height:90dvh;overflow:auto";
    dialog.setAttribute("aria-label", tr("AIにおまかせ"));
    const modes = Object.fromEntries(Object.entries(policies).map(([id,[label,n]]) => [id, tr(label) + " · " + tr("残り{0}%超", {0:n})]));
    dialog.innerHTML = `<form method="dialog" style="grid-template-columns:minmax(0,1fr)">
      <h3>${tr("AIにおまかせ")}</h3>
      <label>${tr("依頼文")}<textarea name="request" rows="3" style="resize:vertical;width:100%;box-sizing:border-box">${esc(chatTa()?.value || "")}</textarea></label>
      <label>${tr("利用方針")}<select name="policy">${options(modes, prefs.policy)}</select></label>
      <div class="sub" data-policy></div>
      <div data-route-result aria-live="polite"></div>
      <details><summary style="cursor:pointer">${tr("仕事別の第一候補")}</summary>
        <div style="display:grid;gap:8px;margin-top:10px">${Object.entries(work).map(([id,[title]]) =>
          `<label style="grid-template-columns:minmax(0,1fr) minmax(0,1fr);align-items:center">${tr(title)}
            <select style="min-width:0" name="${id}">${options(names, prefs[id])}</select></label>`).join("")}</div>
      </details>
      ${askActions(tr("送信"), {value:"send", left:`<button class="btn sm" value="save">${tr("設定を保存")}</button>`})}
      </form>`;
    document.body.append(dialog);
    const form = dialog.querySelector("form"), send = form.querySelector("[value=send]");
    const request = form.elements.request;
    let rows = null, displayed = "", performance = [];
    form.querySelector(".ask-actions").style.flexWrap = "wrap";
    const settings = () => Object.fromEntries(Object.keys(prefs).map(id => [id, form.elements[id].value]));
    const current = () => pane === CH.panes[CH.ap] && pane.msgs === msgs && !pane.cur && !curRun() && !pane.submitChat && route() === "chat";
    function paint() {
      const config = settings();
      const mode = chatAgent().modes?.length ? chatMode(chatAgent(), pane.mode) : null;
      const compatible = (CH.agents || []).filter(a => a.ok && a.modes && chatModeOptions(a).some(([v]) => v === mode));
      const item = rows && !CH.stale && choose(request.value.trim(), config, compatible, rows, Date.now()/1000,
        !!pane.imgs?.length, pane.development && pane.proj === CH.developmentProject, preview?.kind, performance);
      const target = item && chatAgent(item.id);
      const supported = target && chatModeOptions(target).find(([v]) => v === mode);
      form.querySelector("[data-policy]").textContent = (config.policy === "use" ? tr("余りが予測されるAIを優先") : tr("残り枠に余裕があれば第一候補を優先"));
      send.disabled = !supported || !request.value.trim() || !current();
      displayed = supported ? item.id + "/" + mode : "";
      send.textContent = supported ? tr("{0}で送信", {0:item.name}) : tr("送信");
      const result = form.querySelector("[data-route-result]");
      if (!rows) result.innerHTML = `<span>${tr("読み込み中…")}</span>`;
      else if (!item) {
        result.innerHTML = `${tr("候補なし。通知設定と残り枠を確認するか、手動で選んでください。")}
          <div><a href="#/settings?tab=notify">${tr("通知設定")}</a></div>`;
        result.querySelector("a").onclick = () => {
          if (current()) copyDraft();
          dialog.close();
        };
      }
      else if (!supported) result.textContent = tr("現在の許可に対応していません。手動で選んでください。");
      else {
        const reason = item.savings ? tr("同等評価で短縮時間を優先") : item.proven ? tr("14日間の採用率と品質評価を反映") : item.id === config[item.kind] ? tr("第一候補") : tr("代替候補");
        result.innerHTML = `<b>${esc(item.name)} · ${tr(work[item.kind][0])}</b> · ${reason}
          <div>${item.windows.map(w => esc(allowancePeriod(w.period)) + " " + esc(tr("残り {0}%", {0:w.left})) + " · " + tr("最終確認") + " " + esc(new Date(w.at * 1000).toLocaleTimeString(uiLocale(), {hour:"2-digit",minute:"2-digit"}))).join("<br>")}</div>
          ${item.spare ? tr("リセット時の残り予測") + " ≈" + esc(item.spare.forecast.left) + "%" : ""}
          <div class="sub">${esc(tr(supported[1]))} · ${tr("モデル: 既定")}</div>`;
      }
      return { item, mode };
    }
    function copyDraft() {
      const ta = chatTa();
      if (!ta) return false;
      ta.value = request.value;
      ta.dispatchEvent(new Event("input", {bubbles:true}));
      return true;
    }
    form.addEventListener("input", paint);
    let checking = false;
    form.addEventListener("submit", async e => {
      e.preventDefault();
      const action = e.submitter?.value;
      if (action === "cancel") return dialog.close();
      if (!current()) return dialog.close();
      if (checking) return;
      const seen = displayed;
      if (action === "send") {
        if (!seen || send.disabled) return;
        const draft = request.value, before = JSON.stringify(settings());
        checking = true;
        send.disabled = true;
        try { rows = (await apiGet("/api/claude?allowances=1")).rows || []; }
        catch { rows = []; }
        finally { checking = false; }
        if (!dialog.open || !current()) return;
        if (draft !== request.value || before !== JSON.stringify(settings())) { paint(); return; }
      }
      const { item, mode } = paint();
      if (action === "send" && (send.disabled || !seen || seen !== displayed)) return;
      if (!["save", "send"].includes(action)) return;
      try { localStorage.setItem(key(), JSON.stringify(settings())); }
      catch { toast(tr("保存できませんでした"), "err"); return; }
      if (!copyDraft()) return dialog.close();
      dialog.close();
      if (action === "save") { toast(tr("保存しました")); return; }
      if (chatLocked() || attachBusy(pane.files)) { toast(tr("処理中です。終わってから送信できます（入力した文は残ります）")); return; }
      delete pane.autoChoice;
      delete pane.autoPending;
      pane.agent = item.id;
      pane.mode = mode;
      pane.model = pane.effort = pane.speed = "";
      chatSend();
    });
    dialog.onclose = () => dialog.remove();
    dialog.showModal();
    paint();
    try {
      const [usage, stats] = await Promise.all([apiGet("/api/claude?allowances=1"), apiGet("/api/spare").catch(()=>null)]);
      rows=usage.rows || [];
      performance=stats?.performance || [];
    }
    catch { rows = []; }
    if (dialog.open && current()) paint();
  }
  document.addEventListener("click", e => {
    if (e.target.closest?.("[data-routing-open]")) open();
  });
  return { names, menu, classify, choose, work, policies, preferences, open };
})();
