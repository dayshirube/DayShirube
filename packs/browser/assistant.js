// Keep the submit label and Enter behavior in sync, even before the suggestions arrive.
function browserSearchTarget(q,enabled,local) {
  if (enabled && local) return "local";
  if (chpUrl(q)) return "url";
  return enabled && /\b[A-Z][A-Z0-9]*-\d+\b/i.test(q) ? "local" : "web";
}
function browserSearchLabel(target) {
  return target==="url" ? tr("開く") : target==="local" ? tr("手元を検索") : tr("Webで検索");
}
function browserSuggestions({root,button,enabled}) {
  let timer;
  return function suggest(input) {
    clearTimeout(timer);
    const box=root()?.querySelector(".wb-suggest");
    if (!box) return;
    const q=input.value.trim(), sites=webLibHits(q);
    const target=browserSearchTarget(q,enabled(),false);
    input.form.querySelector(".wb-destination").textContent=browserSearchLabel(target);
    box.innerHTML=sites;
    box.hidden=!sites;
    if (!enabled() || !q || target==="url") return;
    box.hidden=false;
    box.insertAdjacentHTML("beforeend",`<div class="wb-search-actions">
      ${target==="local" ? button("search-web",tr("Webで検索")) : button("search-local",tr("手元を検索"))}
      ${button("search-ai",tr("AIで調べる"))}
      </div><div class="wb-matches"></div>`);
    const results=box.lastElementChild;
    if (q.length<2 || q.length>400) return;
    timer=setTimeout(async()=>{
      const current=()=>enabled() && !box.hidden && results.isConnected && input.value.trim()===q;
      if (!current()) return;
      const rows=g=>g.hits.slice(0,2).map(h=>saRow(g.key,h,q)).join("");
      results.innerHTML=`<div class="wb-heading"><strong>${tr("手元の候補")}</strong>${button("search-all",tr("すべて見る"))}</div>`+
        rows({key:"task",hits:saTaskHits(q)});
      try {
        const data=await apiGet("/api/search?q="+encodeURIComponent(q));
        if (!current()) return;
        results.insertAdjacentHTML("beforeend",(data.groups||[]).filter(g=>g.hits.length)
          .map(rows).join(""));
        if (!results.querySelector(".sa-row")) results.replaceChildren();
      } catch {
        if (current()) results.insertAdjacentHTML("beforeend",`<small>${tr("資料・会話を検索できませんでした")}</small>`);
      }
    },240);
  };
}

// One transient answer per task. Never persist source text or silently add it to the job.
function browserAssistant({root,button,body,appendNote,currentTask}) {
  const endpoint="/api/browser-research", states=new Map();
  let running=null, agent="codex";
  function state() {
    const key=currentTask();
    if (!states.has(key)) states.set(key,{question:"",answer:"",error:""});
    return states.get(key);
  }
  const prompts={
    brief:tr("要点を3つにまとめてください。"),
    explain:tr("この部分を具体例を交えて説明してください。"),
    contrast:tr("選んだページの共通点と違いを、同じ観点で比較してください。"),
    impact:tr("この仕事への影響と注意点を教えてください。"),
    steps:tr("次に取り組むタスクを、目的と完了条件付きで提案してください。登録はしません。")
  };
  function result(s) {
    if (s===running) return `<div role="status">${tr("回答を準備中…")}${s.id?button("stop-answer",tr("停止")):""}</div>`;
    return (s.error?`<p role="alert" class="err">${esc(s.error)}</p>`:"")+
      (s.answer?`<div class="wb-answer"><strong>${esc(s.asked)}</strong><p>${esc(s.answer)}</p>
        <small>${esc(s.sources.join("\n"))}</small>
        <div class="wb-links">${button("keep-answer",tr("メモに追記"))}${button("clear-answer",tr("消去"))}</div></div>`:"");
  }
  function controls(targets,extras) {
    const s=state();
    return `<div class="wb-ai-body">
      <details class="wb-more"><summary>${tr("その他の操作")}</summary>
        <div class="wb-assist wb-links">${button("impact",tr("仕事への影響"))}${button("steps",tr("タスク案"))}</div>
        ${extras}
      </details>
      ${targets}
      <div class="wb-assist wb-response" aria-live="polite">${result(s)}</div>
    </div>
    <section class="wb-assist wb-compose">
      <div class="wb-links">${button("brief",tr("要約"))}${button("contrast",tr("比較"))}${button("explain",tr("選択部分を解説"))}</div>
      <textarea class="wb-question" maxlength="1000" rows="2" aria-label="${tr("質問")}" placeholder="${tr("選んだページについて質問")}">${esc(s.question)}</textarea>
      <button type="button" class="btn primary" data-wb="preview">${tr("送信内容を確認")}</button>
    </section>`;
  }
  function update(s) {
    const box=root()?.querySelector(".wb-response");
    if (box && state()===s) {
      box.innerHTML=result(s);
      if (box.childElementCount) box.closest(".wb-ai-body").scrollTop=box.offsetTop;
    }
  }
  async function run(s,req,sources) {
    s.error=""; s.id=""; running=s; update(s);
    try {
      let job=await api(endpoint,req);
      s.id=job.id; update(s);
      const until=Date.now()+330000;
      let attempts=0;
      while (job.state==="running" && Date.now()<until) {
        await new Promise(resolve=>setTimeout(resolve,1400));
        try {
          job=await api(endpoint,{action:s.stop?"stop":"status",id:s.id});
          attempts=0;
        } catch(e) { if (++attempts>=3) throw e; }
      }
      if (job.state!=="done" || !job.answer) throw Error(job.message||tr("回答を取得できませんでした"));
      Object.assign(s,{answer:job.answer,asked:req.question,sources});
    } catch(e) { s.error=e.message; }
    finally {
      if (s.id) api(endpoint,{action:"forget",id:s.id}).catch(()=>{});
      running=null; s.stop=false; update(s);
    }
  }
  function preview(s,pages,titles) {
    const d=document.createElement("dialog");
    d.className="ask wide wb-preview";
    d.setAttribute("aria-label",tr("送信内容を確認"));
    d.innerHTML=`<form><h3>${tr("送信内容を確認")}</h3>
      <p>${tr("下の質問と抜粋だけを選んだAIに送ります。利用枠を使います。秘密の値や個人情報は取り除いてください。Web検索はしません。")}</p>
      <label>${tr("質問")}<textarea name="question" rows="2" maxlength="1000" required>${esc(s.question)}</textarea></label>
      ${pages.map((text,i)=>`<label>${tr("資料")} [${i+1}]<textarea name="page" rows="5" required maxlength="6000"
        placeholder="${tr("本文を取得できません。必要な部分を貼り付けてください")}">${esc(text)}</textarea></label>`).join("")}
      <div class="ask-actions"><select name="agent" aria-label="AI"><option value="codex">Codex</option>
      <option value="claude" ${agent==="claude"?"selected":""}>Claude Code</option></select>
      <button class="btn" type="button">${tr("キャンセル")}</button><button class="btn primary">${tr("送信")}</button></div></form>`;
    d.querySelector("button").onclick=()=>d.close();
    d.onsubmit=e=>{
      e.preventDefault();
      if (running || !root()?.querySelector(".wb-compose") || state()!==s) return d.close();
      const data=new FormData(e.target);
      agent=data.get("agent");
      const question=data.get("question").trim();
      const texts=data.getAll("page").map(x=>x.trim());
      if (!question || texts.some(x=>!x) || texts.join("").length>24000)
        return toast(tr("質問と各資料を入力してください。資料は合計24,000文字までです。"));
      d.close();
      root().querySelector(".wb-more").open=false;
      s.question=question;
      root().querySelector(".wb-question").value=question;
      const sources=texts.map((text,i)=>"["+(i+1)+"] "+(text===pages[i] && titles?.[i] || tr("抜粋")));
      run(s,{action:"ask",agent,question,pages:texts},sources);
    };
    d.onclose=()=>d.remove();
    document.body.append(d); showDismissibleDialog(d);
  }
  function selection() {
    const r=root()?.querySelector(".wb-page .chp-reader"), sel=window.getSelection();
    return r && sel?.rangeCount && r.contains(sel.getRangeAt(0).commonAncestorContainer) ? sel.toString().trim() : "";
  }
  document.addEventListener("pointerdown",e=>{
    if (e.target.closest?.(".wb-assist [data-wb=explain]") && selection()) e.preventDefault();
  });
  document.addEventListener("input",e=>{
    if (e.target.matches(".wb-assist .wb-question")) state().question=e.target.value;
  });
  async function handle(a,pages) {
    const s=state(), input=root().querySelector(".wb-question");
    if (a==="stop-answer") { s.stop=true; return; }
    if (a==="keep-answer") return appendNote([tr("AIへの質問")+"「"+s.asked.replace(/\s+/g," ")+"」",s.answer,s.sources.join(" · ")].join("\n"));
    if (a==="clear-answer") { s.answer=""; s.error=""; update(s); return; }
    if (running) return toast(tr("別の回答を準備中です"));
    if (a==="impact" && !currentTask()) return toast(tr("タスクを選択"));
    if (a==="contrast" && pages.length<2) return toast(tr("比較するページを2件以上選んでください"));
    if (Object.hasOwn(prompts,a)) {
      s.question=prompts[a];
      if (a==="impact") s.question+="\n"+(BY_ID[currentTask()]?.title||currentTask());
      input.value=s.question;
    }
    if (a==="explain") return preview(s,[selection().slice(0,6000)]);
    if (!s.question.trim()) return input.focus();
    if (!pages.length || pages.length>8) return toast(tr("ページを1〜8件選んでください"));
    const limit=Math.min(6000,Math.floor(24000/pages.length));
    const texts=await Promise.all(pages.map(async p=>{
      const text=await body(p);
      return text ? (p.title.slice(0,150)+"\n"+text).slice(0,limit) : "";
    }));
    if (input.isConnected && s===state() && !running) preview(s,texts,pages.map(p=>p.title));
  }
  return {controls,handle,prepare:q=>{state().question=q.slice(0,1000);},forget:id=>states.delete(id)};
}
