"use strict";
const TWDeep = (()=>{
  const esc = DSUI.esc;
  const angles = [
    ["基礎から知る", "初めて聞く人に、重要な言葉と身近な例から説明して。"],
    ["仕組みを知る", "何がどう動くのか、具体例を一つ選んで順を追って教えて。"],
    ["背景を知る", "なぜ今この動きが起きたのか、経緯と関係者の狙いを分けて教えて。"],
    ["未来を考える", "今後どんな展開があり得る？ 前提と、見通しを変える兆候も教えて。"],
    ["自分との接点を探す", "自分の仕事や学びにどう関係する？ 小さく試せることも一つ提案して。"]
  ];
  let active;
  const open = () => {
    if (!active?.root.isConnected) return;
    active.panel.open = true;
    active.root.scrollIntoView({block:"start"});
    active.root.querySelector("summary").focus({preventScroll:true});
  };
  function mount(root, date, story) {
    const article = `${date}/${story.id}`, group = `deep-${date}`;
    root.innerHTML = `<details class="td-panel">
      <summary><span>もっと深掘りする</span><span class="td-count"></span>${DSUI.icon.down}</summary>
      <div class="td-body">
        <div class="td-parent" hidden></div>
        <p class="td-hint">切り口を選んで質問を編集できます。チャットで送信すると、回答の要点と出典がここに残ります。</p>
        <div class="td-angles">${angles.map(([name, text], i) => `<button type="button" data-angle="${i}"><b>${esc(name)}</b><span>${esc(text)}</span></button>`).join("")}</div>
        <div class="td-bar"><b>深掘りの履歴</b><button type="button" class="ds-btn sm ghost" data-reload>更新</button></div>
        <div class="td-history"></div>
      </div></details>`;
    const panel = root.querySelector("details"), parentBox = root.querySelector(".td-parent");
    const history = root.querySelector(".td-history"), count = root.querySelector(".td-count");
    let parent = "", records = new Map(), version = 0, last = "";
    function select(id) {
      parent = records.has(id) ? id : "";
      parentBox.hidden = !parent;
      parentBox.innerHTML = parent ? `<div><b>この回答からさらに質問</b><p>${esc(records.get(parent).question)}</p></div>
        <button type="button" class="ds-btn sm" data-root>元の記事に戻す</button>` : "";
    }
    async function ask(i) {
      const [angle, suggestion] = angles[i], branch = parent;
      const topic = branch ? records.get(branch).question : story.title;
      const result = await DSUI.dialog({
        title: angle, ok:"下書きへ", select:true,
        fields:[{name:"question", type:"textarea", label:topic, required:true, rows:4, value:suggestion,
          hint:"自分の言葉に書き換えられます。送信前にチャットで確認してください。"}],
        validate: v => v.question.trim().length > 500 ? "質問は500文字以内にしてください。" : ""
      });
      if (!result || !root.isConnected) return;
      const text = `「毎日のトレンド」の記事を深掘りして、回答と出典を元の記事に保存してください。
記事「${story.title}」
記事ID ${article}
親回答ID ${branch || "-"}
切り口「${angle}」
質問
${result.question.trim()}

ワークスペースの /trend の「記事の深掘り」に従い、python3 tools/tasks.py trends deep で元記事${branch ? "と親回答" : ""}を確認してから回答・保存してください。新しい号は作りません。`;
      try {
        if (await DayShirube.call("chat.draft", {text: DSUI.t(text)})) DSUI.toast("下書きを作りました。チャットで送信してください。");
      } catch { DSUI.toast("下書きを作れませんでした。もう一度お試しください。"); }
    }
    function renderHistory() {
      const children = new Map(), seen = new Set();
      for (const [id, r] of records) {
        const key = records.has(r.parent) ? r.parent : "";
        if (!children.has(key)) children.set(key, []);
        children.get(key).push(id);
      }

      const stack = (children.get("") || []).map(id => [id, 0]).reverse(), rows = [];
      while (stack.length) {
        const [id, level] = stack.pop();
        if (seen.has(id)) continue;
        seen.add(id);
        const r = records.get(id);
        rows.push(`<details class="td-entry" data-entry="${esc(id)}" style="--depth:${Math.min(level,3)}">
          <summary><span><small>${level ? "↳ " : ""}${esc(r.angle)}　${esc(r.at.slice(0,10))}</small>${esc(r.question)}</span>${DSUI.icon.down}</summary>
          <div class="td-answer"></div></details>`);
        for (const child of [...(children.get(id) || [])].reverse()) stack.push([child, level + 1]);
      }
      count.textContent = records.size ? `回答 ${records.size}件` : "";
      const opened = new Set([...history.querySelectorAll("details[open]")].map(el => el.dataset.entry));
      history.innerHTML = rows.join("") || '<p class="td-hint">保存した回答から、さらに質問できます。</p>';
      for (const el of history.querySelectorAll("details")) if (opened.has(el.dataset.entry)) el.open = true;
    }
    async function reload(force = false) {
      const req = ++version;
      try {
        const list = await DayShirube.call("store.list", {group});
        if (!root.isConnected || req !== version) return;
        const entries = Object.entries(list).filter(([id, r]) => /^[a-f0-9]{32}$/.test(id) && r?.article === article && typeof r.at === "string")
          .sort((a,b) => b[1].at.localeCompare(a[1].at));
        const sig = JSON.stringify(entries);
        if (!force && sig === last) return;
        records = new Map(entries);
        last = sig;
        select(parent);
        renderHistory();
      } catch {
        if (req !== version) return;
        last = "";
        history.innerHTML = '<p class="td-hint">履歴を読み込めませんでした。「更新」で再試行できます。</p>';
      }
    }
    history.addEventListener("toggle", async e => {
      const el = e.target, id = el.dataset.entry;
      if (!id || !el.open) return;
      const body = el.querySelector(".td-answer");
      if (body.dataset.ready) return;
      body.innerHTML = DSUI.loading("lines");
      try {
        const r = await DayShirube.call("store.get", {group, key:id});
        if (!r || r.index?.article !== article || typeof r.answer !== "string") throw Error();
        const links = (r.sources || []).filter(s => /^https:\/\/[^\s]+$/i.test(s.url));
        body.innerHTML = `<p>${esc(r.answer)}</p>
          <ul class="tw-sources">${links.map(s => `<li><a href="#" data-ref="${esc(s.url)}">出典：${esc(s.title)}</a></li>`).join("")}</ul>
          <button type="button" class="ds-btn sm" data-follow="${esc(id)}">この回答をさらに深掘り</button>`;
        body.dataset.ready = "1";
      } catch { body.textContent = "回答を開けませんでした。閉じてもう一度開いてください。"; }
    }, true);
    root.addEventListener("click", e => {
      const btn = e.target.closest("button");
      if (!btn) return;
      const d = btn.dataset;
      if (d.angle !== undefined) return ask(Number(d.angle));
      if (d.reload !== undefined) return reload(true);
      if (d.follow || d.root !== undefined) {
        select(d.follow || "");
        open();
        root.querySelector("[data-angle]").focus({preventScroll:true});
      }
    });
    panel.addEventListener("toggle", () => { if (panel.open) reload(); });
    active = {root, panel, reload};
    reload();
  }
  const refresh = () => { if (!document.hidden && active?.root.isConnected) active.reload(); };
  window.addEventListener("focus", refresh);
  document.addEventListener("visibilitychange", refresh);
  return {mount, open};
})();
