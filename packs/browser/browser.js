// Built-in browser. Web content stays in the shared, isolated Web viewer.
(() => {
  "use strict";
  const tabs = new Map(), key = "browser.tasks.v1:" + D.root;
  const drafts = new Map();
  let active, panel = "", task = "", note = "", enabled = localStorage.getItem(key + ":off") !== "1";
  const root = () => document.querySelector(".wb");
  const tab = () => tabs.get(active);
  const title = w => w.title || w.label || webLibHost(w.url) || tr("新しいタブ");
  const symbols = new Map([
    ["library",I.book], ["panel",I.folder], ["ask-page",I.spark],
    ["web",I.globe], ["local",I.folder], ["pins",I.edit],
    ["関連",I.link], ["メモ",I.note], ["AI",I.spark]
  ]);
  const symbol = svg => `<span class="wb-symbol" aria-hidden="true">${svg}</span>`;
  const button = (act, label, value = "", cls = "") =>
    `<button type="button" class="btn sm ${cls}" data-wb="${act}" data-value="${esc(value)}">${symbols.has(act) ? symbol(symbols.get(act)) : ""}${esc(label)}</button>`;
  function groups() {
    try { return JSON.parse(localStorage.getItem(key) || "{}"); }
    catch { return {}; }
  }
  function persist(data) {
    try { localStorage.setItem(key, JSON.stringify(data)); return true; }
    catch { toast(tr("保存できませんでした"), "err"); return false; }
  }
  const session=browserTabs({key,root,tabs,current:()=>active,activate:id=>{active=id;},add,refresh});
  const bookmarks=browserBookmarks({root,key,button,session,drawIcons,workEnabled:()=>enabled});
  const research=browserResearch({button,root,groups,currentTask:()=>task,
    openSource(u) {
      const old=[...tabs].find(([,w])=>w.url===u.href);
      if (old) { active=old[0]; refresh(); } else add(u);
    },
    appendNote(text) {
      if (!enabled) return;
      if (!note.includes(text)) note=[note,text].filter(Boolean).join("\n\n");
      panel="メモ"; refresh();
      root()?.querySelector(".wb-side textarea")?.focus();
      toast(tr("メモに追記しました。タスクを選んで仕事セットを保存できます。"));
    }
  });
  let pendingTask="", relatedQuery="", manualSelection=false;
  function add(url, saved) {
    const id = "wb" + ++webSeq;
    const w = { url:url?.href, hist: [], i: -1, browser: {
      render(html) {
        w.html = html;
        w.dirty = true;
        if (id !== active) {
          w.slot?.replaceChildren();
          if (w.mode==="native") webLibPost2({op:"browserLoad",id,url:w.url});
        }
        if (id === active) showPage();
        if (panel && root() && !root().querySelector(".wb-side :focus")) side();
        updateTitles();
      },
      title(url) {
        updateTitles();
        const label = root()?.querySelector(`.wb-side input[value="${id}"]`)?.closest("label");
        if (label) {
          label.childNodes[1].textContent = " " + title(w);
          if (url) label.querySelector("small").textContent = url;
        }
      }, open: add
    }};
    if (saved) Object.assign(w,{lazy:true,url:saved.url,title:String(saved.title || ""),
      scroll:Number(saved.scroll)||0,restoreRead:!!saved.read});
    tabs.set(id, w); WEBS.set(id, w); active = id;
    if (saved) return;
    refresh();
    if (url) webGo(url, { wid: id });
    else root()?.querySelector(".wb-query")?.focus();
  }
  // Keep the active tab clear of the sticky plus button when the window narrows.
  function revealTab(bar) {
    const current = bar.querySelector(".current");
    if (!current) return;
    const bounds=bar.getBoundingClientRect(), rect=current.getBoundingClientRect();
    const end=bounds.right-bar.querySelector("[data-wb=add]").offsetWidth-4;
    bar.scrollLeft += Math.min(0,rect.left-bounds.left) + Math.max(0,rect.right-end);
  }
  const fitBrowser = new ResizeObserver(entries=>{
    for (const {target,contentRect} of entries) {
      if (!target.isConnected || !contentRect.width) continue;
      if (target.matches(".wb-tabs")) revealTab(target);
      else target.placeholder = contentRect.width<340
        ? (tab().local && enabled ? tr("検索") : tr("検索またはURLを入力"))
        : target.getAttribute("aria-label");
    }
  });
  function updateTitles() {
    session.save();
    const bar = root()?.querySelector(".wb-tabs");
    if (!bar) return;
    bar.innerHTML = [...tabs].map(([id,w]) => `<div draggable="true" data-id="${id}" class="wb-tab ${id === active ? "current" : ""} ${w.lazy?"wb-lazy":""}">
      ${button("tab", title(w), id)}${button("close", "×", id)}</div>`).join("") + button("add", "＋");
    bar.querySelector("[data-wb=add]").setAttribute("aria-label",tr("新しいタブ"));
    bar.querySelectorAll(".wb-tab").forEach(x=>x.title=title(tabs.get(x.dataset.id)));
    drawIcons();
    revealTab(bar);
    bar.querySelectorAll('[data-wb="close"]').forEach(b=>b.setAttribute("aria-label",tr("タブを閉じる")));
  }
  // One request per visible host. Keep the fallback until the image decodes.
  const icons = new Map();
  function drawIcons() {
    const area = root();
    if (!area || !SERVED) return;
    for (const node of area.querySelectorAll(".wb-sites [data-wb=go],.wb-tab:not(.wb-lazy) [data-wb=tab],.wb-book-list [data-wb=visit]")) {
      const shortcut = node.dataset.wb === "go";
      const url = shortcut || node.dataset.wb==="visit" ? node.dataset.value : tabs.get(node.dataset.value)?.url;
      const site = chatWebUrl(url);
      if (!site || site.port || !site.hostname.includes(".") || site.origin === location.origin) continue;
      const host = site.hostname;
      const slot = shortcut ? node.querySelector(".wb-mark") : node;
      if (!slot || slot.dataset.loadingIcon) continue;
      let item = icons.get(host);
      if (!item || Date.now() >= item.until) {
        if (node.dataset.wb==="tab" && !WEBLIB.history.some(x => webLibHost(x.url) === host)) continue;
        if (icons.size >= 64) icons.delete(icons.keys().next().value);
        item = {until: Date.now()+300000};
        item.ready = apiGet("/api/browser-icon?host="+encodeURIComponent(host)).then(({icon})=>{
          if (!/^data:image\/(?:png|x-icon|jpeg|gif|webp|svg\+xml);base64,/.test(icon)) return "";
          item.until = Date.now()+86400000;
          return icon;
        }).catch(()=> "");
        icons.set(host,item);
      }
      slot.dataset.loadingIcon = host;
      item.ready.then(src=>{
        if (!src || !slot.isConnected) { delete slot.dataset.loadingIcon; return; }
        const image = new Image();
        image.alt = "";
        image.className = "wb-site-icon";
        image.onload = ()=>{
          if (!slot.isConnected) return;
          if (shortcut) slot.querySelector(".wb-letter")?.remove();
          slot.prepend(image);
        };
        image.onerror = ()=>{ delete slot.dataset.loadingIcon; };
        image.src = src;
      });
    }
  }
  document.addEventListener("web-library-visited", drawIcons);
  function shortcuts() {
    let pins;
    try { pins = JSON.parse(localStorage.getItem(key + ":pins")); } catch {}
    const order = new Set(Array.isArray(pins) ? pins : []);
    const sites = WEBLIB.bookmarks.filter(x => chatWebUrl(x.url));
    const ordered = [...sites.filter(x => order.has(x.url)), ...sites.filter(x => !order.has(x.url))];
    return `<div class="wb-heading"><strong>${symbol(I.star)}${tr("よく使うサイト")}</strong>
      ${sites.length ? button("pins",tr("固定するサイトを選ぶ")) : ""}</div>
      <div class="wb-sites">${ordered.slice(0,7).map(x=>{
        const host = webLibHost(x.url).replace(/^www\./,"");
        const name = x.title || host;
        const letter = [...name.trim()][0] || [...host][0] || "?";
        const color = [...name].reduce((n,c)=>(n*31 ^ c.codePointAt(0))>>>0,0)%6;
        return `<button type="button" data-wb="go" data-value="${esc(x.url)}" title="${esc(name+" · "+host)}">
          <span class="wb-mark wb-color-${color}"><span class="wb-letter" aria-hidden="true">${esc(letter.toUpperCase())}</span>${order.has(x.url)?I.star:""}</span>
          <span>${esc(name)}</span></button>`;
      }).join("")}
      <button type="button" data-wb="bookmark"><span class="wb-mark" aria-hidden="true">${I.plus}</span><span>${tr("追加")}</span></button>
      ${!sites.length ? `<p class="sub">${tr("［追加］からURLを登録できます。ページの☆で保存したサイトもここに並びます。")}</p>` : ""}
      </div>`;
  }
  function updateSites() {
    bookmarks.render();
    const area = root()?.querySelector(".wb-shortcuts");
    if (area) { area.innerHTML = shortcuts(); drawIcons(); }
  }
  document.addEventListener("web-library-changed", updateSites);
  async function editSites(action) {
    if (action==="bookmark") {
      const recent=WEBLIB.history.filter(x=>chatWebUrl(x.url) && !webLibMarked(x.url)).slice(0,15);
      const source=v=>v.url.trim() || v.recent || "";
      await DSUI.dialog({title:tr("ブックマークを追加"), ok:tr("追加"), fields:[
        ...(recent.length ? [{type:"select",name:"recent",label:tr("最近見たページ"),options:[
          {value:"",label:tr("履歴から選ぶ")}, ...recent.map(x=>({value:x.url,label:(x.title||webLibHost(x.url))+" · "+x.url}))
        ]}] : []),
        {name:"url",label:recent.length?tr("またはURLを入力"):"URL",placeholder:"https://example.com"},
        {name:"title",label:tr("表示名")}
      ],validate:v=>v.recent && v.url.trim() ? tr("履歴かURLのどちらか一つを指定してください") :
          !chpUrl(source(v)) ? tr("WebページのURLを入力してください") : "",
      onSave:async v=>{
        const url=chpUrl(source(v)).href;
        if (webLibMarked(url)) throw Error(tr("すでにブックマークにあります"));
        await webLibPost({action:"bookmark",url,title:v.title.trim() || recent.find(x=>x.url===v.recent)?.title || webLibHost(url)});
      }});
    } else {
      const items=WEBLIB.bookmarks.filter(x=>chatWebUrl(x.url));
      let pins;
      try { pins=JSON.parse(localStorage.getItem(key+":pins")); } catch {}
      await DSUI.dialog({title:tr("固定するサイトを選ぶ"),ok:tr("保存"),body:tr("先頭に表示するブックマークを7件まで選べます。"),
        fields:items.map((x,i)=>({type:"check",name:"site"+i,label:(x.title || webLibHost(x.url))+" · "+webLibHost(x.url), value:Array.isArray(pins)&&pins.includes(x.url)})),
        onSave:v=>{
          const urls=items.filter((x,i)=>v["site"+i]).map(x=>x.url);
          if(urls.length>7) throw Error(tr("7件まで選んでください"));
          localStorage.setItem(key+":pins",JSON.stringify(urls));
        }});
    }
    updateSites();
  }
  function workHome() {
    if (!enabled) return "";
    const data=groups(), times=new Map();
    for (const b of D.daily?.[iso(TODAY)]?.blocks || []) {
      if (/不参加/.test(b.title)) continue;
      for (const id of String(b.task || "").match(/[A-Z][A-Z0-9]*-\d+/g) || []) {
        if (!times.has(id)) times.set(id,String(b.start || "").slice(0,5));
      }
    }
    const ids=Object.keys(data).sort((a,b)=>data[b].at-data[a].at);
    const today=[...times.keys()].filter(id=>data[id] || BY_ID[id]);
    const jobs=[...new Set([...today,...ids])];
    if (!jobs.length) {
      jobs.push(...TASKS.filter(t=>t.status==="doing" && t.project?.status!=="done")
        .sort((a,b)=>String(b.last_touched||"").localeCompare(String(a.last_touched||""))).slice(0,3).map(t=>t.id));
    }
    if (!jobs.length) return "";
    const row=id=>{
      const g=data[id], t=BY_ID[id], {known,pending}=research.classify(g?.note || "");
      const text=pending.length ? tr("未確認 {0}件",{0:pending.length})+" · "+pending[0] : known[0] || t?.next_action || "";
      const count=(g?.pages ?? research.links(id).pages).length;
      const when=times.has(id)?tr("今日")+" "+times.get(id):g?new Date(g.at).toLocaleDateString(undefined,{month:"numeric",day:"numeric"}):tr("進行中");
      return `<div class="wb-job"><button type="button" data-wb="${g?"resume":"start"}" data-value="${esc(id)}">
        <small>${esc(when)}</small><span><b>${esc(t?.title || g?.title || id)}</b>
        <span class="sub">${esc(id)}${text?" · "+esc(text):""}</span></span>
        <span class="wb-open">${count?tr("{0} タブ",{0:count}):g?tr("再開"):tr("関連を探す")}${I.right}</span>
      </button>${g?button("remove",tr("削除"),id):""}</div>`;
    };
    return `<div class="wb-heading"><strong>${symbol(I.clock)}${tr("仕事の続き")}</strong></div>${jobs.slice(0,3).map(row).join("")}
      ${jobs.length>3?`<details><summary>${tr("ほか {0} 件",{0:jobs.length-3})}</summary>${jobs.slice(3).map(row).join("")}</details>`:""}`;
  }
  const suggest=browserSuggestions({root,button,enabled:()=>enabled});
  document.addEventListener("keydown",e=>{
    if (e.isComposing || !e.target.closest?.(".wb-home")) return;
    const box=root()?.querySelector(".wb-suggest");
    if (!box || box.hidden) return;
    const input=root().querySelector(".wb-query");
    const choices=[input,...box.querySelectorAll("button")];
    const i=choices.indexOf(e.target); if(i<0) return;
    if(e.key==="Escape") { e.preventDefault(); e.stopPropagation(); box.hidden=true; input.focus(); }
    if(e.key==="ArrowDown" || e.key==="ArrowUp") {
      e.preventDefault(); choices[(i+(e.key==="ArrowDown"?1:-1)+choices.length)%choices.length].focus();
    }
  },true);
  document.addEventListener("click",e=>{
    const box=root()?.querySelector(".wb-suggest");
    if (!box) return;
    const pick=e.target.closest?.(".wb-suggest [data-wl-open]");
    if (pick) {
      const u=chatWebUrl(pick.dataset.wlOpen);
      if (u) webGo(u,{wid:active});
    }
    if (e.target.matches?.(".wb-query")) suggest(e.target);
    else if (!e.target.closest?.(".wb-form")) box.hidden=true;
  });
  function home() {
    const local = enabled && tab().local;
    const target=browserSearchTarget(tab().query||"",enabled,local);
    const hint = local ? tr("タスク・資料・会話を検索") : enabled ? tr("Web・タスク・資料・会話を検索、またはURLを入力") : tr("検索またはURLを入力");
    return `<div class="wb-home">
      <div class="wb-horizon">${browserLandscape}
      ${enabled ? `<div class="wb-scope seg">
        ${button("web",tr("Web"),"",local?"":"on")}${button("local",tr("手元の資料"),"",local?"on":"")}<span class="wb-launch">${symbol(I.spark)}${research.launcher()}</span>
      </div>` : ""}
      <form class="wb-form">${I.search}<input class="wb-query" value="${esc(tab().query || "")}" aria-label="${hint}" placeholder="${hint}" autocomplete="off" required>
      <button class="btn primary" type="submit"><span class="wb-destination">${browserSearchLabel(target)}</span><span aria-hidden="true">↵</span></button></form>
      </div>
      ${local ? `<div class="wb-local-results"><p class="sub">${tr("入力した言葉はWebに送信しません")}</p></div>` :
        `<div class="wb-suggest" hidden></div><section class="wb-shortcuts">${shortcuts()}</section>
         <section class="wb-work">${workHome()}</section>`}
    </div>`;
  }
  function showPage() {
    const body = root()?.querySelector(".wb-body"); if (!body) return;
    fitBrowser.disconnect();
    fitBrowser.observe(root().querySelector(".wb-tabs"));
    const w = tab();
    for (const other of tabs.values()) {
      if (other===w || !other.slot) continue;
      if (!other.html || !other.slot.isConnected) { other.slot.remove(); other.slot=null; }
      else if (other.slot.className==="wb-page") {
        const article=other.slot.querySelector(".chp-reader");
        if (article) other.scroll=article.scrollTop;
        other.slot.className="wb-sleep";
      }
    }
    if (!w.slot?.isConnected) {
      w.slot=document.createElement("div");
      body.prepend(w.slot);
      w.dirty=true;
    }
    const page=w.slot;
    page.className="wb-page";
    if (w.lazy) { session.wake(); return; }
    if (w.html && !w.dirty) return;
    w.dirty=false;
    page.innerHTML = w.html || home();
    const reader=page.querySelector(".chp-reader");
    if (reader) {
      reader.scrollTop=w.scroll || 0;
      reader.addEventListener("scroll",()=>{ if (reader.isConnected && reader.clientHeight) w.scroll=reader.scrollTop; });
    }
    if (!w.html) {
      fitBrowser.observe(page.querySelector(".wb-query"));
      drawIcons();
      return;
    }
    const v = page.firstElementChild;
    v.dataset.url = w.url; v.dataset.title = title(w);
    v.querySelector("[data-web-addr] input").value = w.url;
    v.querySelectorAll(".mdoc-close,[data-web-ai],[data-web-clip], [data-chat-dock]").forEach(b => b.remove());
    if (w.nav) {
      v.querySelector("[data-web-back]").disabled = !w.nav.canBack;
      v.querySelector("[data-web-fwd]").disabled = !w.nav.canForward;
    }
    webLibStarSync();
  }
  function countTargets(box) {
    const count=box.querySelector(".wb-count");
    const inputs=box.querySelectorAll(".wb-targets input");
    if (count && inputs.length) count.textContent=box.querySelectorAll(".wb-targets input:checked").length+" / "+inputs.length;
  }
  function side() {
    const box = root()?.querySelector(".wb-side"); if (!box) return;
    for (const a of ["panel","ask-page"]) {
      const opener=root().querySelector(`[data-wb=${a}]`);
      const selected=a==="ask-page" ? panel==="AI" : !!panel && panel!=="AI";
      opener?.classList.toggle("primary",selected);
      opener?.setAttribute("aria-expanded",String(selected));
    }
    box.hidden = !panel;
    box.classList.toggle("wb-asking",panel==="AI");
    if (!panel) { box.replaceChildren(); return; }
    const w = tab();
    const header = ["関連","メモ","AI"].map(x => button(x,tr(x),"",panel===x?"primary":"")).join("");
    const options = TASKS.filter(t => !["done","dropped"].includes(t.status) || t.id === task)
      .map(t => `<option value="${esc(t.id)}" ${task===t.id?"selected":""}>${esc(t.id+" "+t.title)}</option>`).join("");
    const targets=[...tabs].filter(([,t]) => chatWebUrl(t.url));
    const list = targets.map(([id,t]) =>
      `<label><input type="checkbox" value="${id}" ${t.selected ?? (id===active) ? "checked":""}> ${esc(title(t))}<br><small>${esc(t.url)}</small></label>`).join("");
    const pages=`<div class="wb-targets"><strong>${tr("対象のページ")} <span class="wb-count"></span></strong>${list || tr("ページを開いてください")}</div>`;
    const query = relatedQuery || task || (w.url ? webIsSearch(new URL(w.url)) || webLibHost(w.url) : "");
    box.innerHTML = `<div class="wb-links">${header}<button type="button" class="btn sm wb-dismiss" data-wb="dismiss" aria-label="${tr("閉じる")}">×</button></div>
      <select aria-label="${tr("タスク")}"><option value="">${tr("タスクを選択")}</option>${options}</select>
      ${panel==="AI"?"":research.shelf(task)}
      ${panel==="関連" ? `<form class="wb-local"><input value="${esc(query || "")}" placeholder="${tr("資料・会話を検索")}"><button class="btn sm">${tr("検索")}</button></form><div class="wb-hits"></div>` :
      panel==="メモ" ? `${pages}<strong>${tr("調査メモ")}</strong>
       <textarea rows="4" aria-label="${tr("調査メモ")}" placeholder="${tr("1行ずつ入力。疑問は末尾に「？」、次の作業は「次は」で開始")}">${esc(note)}</textarea>
       <div class="wb-outline">${research.outline(note)}</div>
       <div class="wb-save">${button("save",tr("仕事セットを保存"),"","primary")}<small>${tr("この端末に保存します")}</small></div>` :
       research.controls(pages)}`;
    countTargets(box);
    if (panel==="関連" && query) related(query);
    const selected=box.querySelector(".wb-targets :checked");
    if (selected) {
      const row=selected.closest("label");
      if (panel==="AI") {
        const body=box.querySelector(".wb-ai-body");
        body.scrollTop=Math.max(0,row.getBoundingClientRect().bottom-body.getBoundingClientRect().bottom);
      } else selected.closest(".wb-targets").scrollTop=row.offsetTop-24;
    }
  }
  async function related(q, box = root().querySelector(".wb-hits")) {
    box.dataset.query = q;
    box.textContent = tr("検索中…");
    try {
      const data = await apiGet("/api/search?q="+encodeURIComponent(q));
      if (!box.isConnected || box.dataset.query !== q || box.parentElement.querySelector("form input").value.trim() !== q) return;
      box.innerHTML = [{key:"task", hits:saTaskHits(q)}, ...(data.groups || [])]
        .map(g => g.hits.slice(0,3).map(h=>{
          const row=saRow(g.key,h,q);
          if (!box.closest(".wb-side") || !task || g.key==="task") return row;
          return `<div class="wb-ref">${row}${research.refButton(task,research.reference(g.key,h))}</div>`;
        }).join("")).join("") || tr("該当なし");
    } catch { if (box.dataset.query === q) box.textContent = tr("検索できませんでした"); }
  }
  function refresh() {
    const r = root(); if (!r) return;
    r.querySelector(".wb-actions").innerHTML = button("library",tr("ブックマークと履歴")) +
      (enabled ? button("panel",tr("仕事")) + button("ask-page",tr("ページに質問")) : "");
    r.querySelector(".wb-actions").insertAdjacentHTML("beforeend",button("settings","•••"));
    r.querySelector("[data-wb=settings]").setAttribute("aria-label",tr("ブラウザの設定"));
    updateTitles(); showPage(); side(); bookmarks.render();
  }
  function choose(id,keepSelection=false) {
    const previous = task;
    drafts.set(task,note);
    task = id; relatedQuery="";
    note = drafts.get(id) ?? groups()[id]?.note ?? (!previous ? drafts.get("") : "") ?? "";
    if (keepSelection && manualSelection) return;
    manualSelection=false;
    const saved=groups()[id];
    for (const w of tabs.values()) w.selected = saved ? saved.pages.some(p=>p.url===w.url) : undefined;
  }
  document.addEventListener("compositionend",e=>{
    if (e.target.matches(".wb-query")) suggest(e.target);
  });
  document.addEventListener("input", e => {
    if (e.target.matches(".wb-query")) { tab().query = e.target.value; if (!e.isComposing) suggest(e.target); }
    if (e.target.matches(".wb-query,.wb-local input")) {
      const hits = e.target.closest(".wb-home,.wb-side")?.querySelector(".wb-local-results,.wb-hits");
      if (hits) { hits.dataset.query = ""; hits.replaceChildren(); }
    }
    if (e.target.matches(".wb-local input")) relatedQuery=e.target.value;
    if (e.target.matches(".wb-side > textarea")) {
      note=e.target.value;
      root().querySelector(".wb-outline").innerHTML=research.outline(note);
    }
  });
  document.addEventListener("change", e => {
    if (e.target.matches(".wb-side > select")) { choose(e.target.value,true); side(); }
    if (e.target.matches(".wb-targets input[type=checkbox]")) {
      manualSelection=true;
      for (const input of root().querySelectorAll(".wb-targets input")) tabs.get(input.value).selected=input.checked;
      countTargets(root());
    }
  });
  function localSearch(q) {
    if (!enabled) return;
    if (!tab().local) {
      tab().local=true;
      showPage();
      root().querySelector(".wb-query").focus({preventScroll:true});
    }
    return related(q,root().querySelector(".wb-local-results"));
  }
  document.addEventListener("submit", e => {
    if (!e.target.matches(".wb-form,.wb-local")) return;
    e.preventDefault();
    const q = e.target.querySelector("input").value.trim(); if (!q) return;
    if (e.target.matches(".wb-local")) return related(q);
    if (browserSearchTarget(q,enabled,tab().local)==="local") return localSearch(q);
    const url = chpUrl(q);
    if (url) webGo(url,{wid:active}); else webSearch(q,active);
  });
  document.addEventListener("click", async e => {
    const b = e.target.closest?.(".wb [data-wb]"); if (!b || b.closest(".chp-reader")) return;
    const {wb:a,value:id} = b.dataset;
    if (a==="resolved") {
      const lines=note.split("\n"), i=lines.findIndex(x=>x.trim()===id);
      if (i!==-1) {
        lines[i]=tr("確認済み")+"「"+id+"」";
        note=lines.join("\n"); side();
      }
      return;
    }
    if (a==="follow" || a==="ask-page") {
      if (!enabled) return;
      if (a==="follow") research.assistant.prepare(id);
      panel="AI"; side();
      const field=root().querySelector(".wb-question");
      field.focus({preventScroll:true});
      field.scrollIntoView({block:"nearest"});
      return;
    }
    if (a==="search-web") return webSearch(tab().query.trim(),active);
    if (a==="search-local") return localSearch(tab().query.trim());
    if (a==="search-all") return searchAll(tab().query);
    if (a==="search-ai") return research.investigate(tab().query);
    if (a==="add") return add();
    if (a==="bookmark" || a==="pins") return editSites(a);
    if (a==="ref") {
      const item=JSON.parse(id), refs=research.materials(task), k=research.refKey(item);
      if (refs.has(k)) refs.delete(k); else refs.set(k,item);
      side();
      if (panel==="関連") toast(tr("［メモ］で仕事セットを保存できます"));
      return;
    }
    if (a==="start" || a==="resume") return resume(id);
    if (a==="web" || a==="local") {
      tab().local = a==="local";
      showPage();
      const input=root().querySelector(".wb-query");
      input.focus({preventScroll:true});
      if (a==="web" && input.value.trim()) suggest(input);
      return;
    }
    if (["settings","bar","folder","edit-folder","delete-folder","keys"].includes(a)) return bookmarks.handle(a,id);
    if (a==="go" || a==="visit") { const u=chatWebUrl(id); if(u) webGo(u,{wid:active}); return; }
    if (a==="library") { WEBLIB.tab="bookmarks"; return webLibShow(b); }
    if (a==="tab") active=id;
    if (a==="close") return session.close(id);
    if (a==="reopen") return session.reopen();
    if (a==="remember") return session.toggle();
    if (a==="toggle") {
      if (enabled) for (const t of tabs.values()) {
        if (browserSearchTarget(t.query||"",true,t.local)==="local") { t.query = ""; t.local = false; }
      }
      bookmarks.collapse();
      enabled=!enabled; localStorage.setItem(key+":off",enabled?"0":"1"); panel=""; choose("");
      refresh(); root().querySelector("[data-wb=settings]").focus(); return;
    }
    if (a==="dismiss") {
      const opener=root().querySelector(panel==="AI"?"[data-wb=ask-page]":"[data-wb=panel]");
      panel=""; side(); opener.focus();
      return;
    }
    if (a==="panel" || ["関連","メモ","AI"].includes(a)) {
      root().querySelector(".wb-side").scrollTop=0;
      panel = a==="panel" ? (panel && panel!=="AI"?"":"関連") : a;
      side(); return;
    }
    const data = groups();
    if (a==="remove") {
      if (!await DSUI.confirm(tr("保存したページとメモを削除しますか？"),{danger:true,ok:tr("削除")})) return;
      delete data[id]; if (!persist(data)) return;
      drafts.delete(id); research.refs.delete(id); research.assistant.forget(id);
      if (task===id) { manualSelection=false; note=""; task=""; relatedQuery=""; for (const w of tabs.values()) w.selected=undefined; }
    }
    if (b.closest(".wb-assist") || ["save","summary","compare","analyze","report","organize","urls"].includes(a)) {
      const pages=[...root().querySelectorAll(".wb-targets input:checked")].map(x=>{
        const w=tabs.get(x.value);
        return w && {id:x.value,url:w.url,title:title(w)};
      }).filter(p=>chatWebUrl(p?.url));
      if (b.closest(".wb-assist")) return research.assistant.handle(a,pages);
      if (a!=="save") {
        if (!pages.length || (a==="compare" && pages.length<2)) return toast(tr("対象のページを選んでください（比較は2件以上）"));
        return research.draft(a,pages,task,note);
      }
      const t=TASKS.find(t=>t.id===task);
      if (!t) return toast(tr("タスクを選択"));
      const materials=[...research.materials(task).values()];
      if (!pages.length && !note.trim() && !materials.length) return toast(tr("ページ、資料、メモのいずれかを追加してください"));
      if (data[task] && !await DSUI.confirm(tr("この仕事の保存内容を置き換えますか？"))) return;
      const sources=pages.map(({id,url,title})=>{
        const w=tabs.get(id);
        const reader=w?.slot?.querySelector(".chp-reader");
        return {url,title,scroll:reader?.clientHeight ? reader.scrollTop : w?.scroll||0,read:w?.mode==="read" || !!w?.restoreRead};
      });
      data[task]={title:t.title,at:Date.now(),pages:sources,activePage:pages.findIndex(p=>p.id===active),note,materials};
      if (persist(data)) { manualSelection=false; toast(tr("仕事セットを保存しました")); refresh(); }
      return;
    }
    refresh();
  });
  function resume(id) {
    if (!enabled) return;
    const saved=groups()[id], pages=saved?.pages ?? research.links(id).pages;
    choose(id); panel=saved?"メモ":"関連";
    if (!tab().url && !tab().query && pages.some(p=>chatWebUrl(p.url))) {
      tab().slot?.remove(); WEBS.delete(active); tabs.delete(active);
    }
    for (const w of tabs.values()) w.selected=false;
    let focus;
    for (const [i,p] of pages.entries()) {
      const u=chatWebUrl(p.url); if (!u) continue;
      const old=[...tabs].find(([,w])=>w.url===u.href);
      if (old) active=old[0];
      else add(null,{...p,url:u.href});
      if (saved && p.read) {
        const w=tab();
        w.scroll=Number(p.scroll)||0;
        if (w.lazy) w.restoreRead=true;
        const reader=w.slot?.querySelector(".chp-reader");
        if (reader) reader.scrollTop=w.scroll;
      }
      session.wake();
      tab().selected=true;
      if (i===saved?.activePage) focus=active;
    }
    if (focus) active=focus;
    refresh();
    root().querySelector(".wb-side").scrollTop=0;
  }
  document.addEventListener("click",e=>{
    const id=e.target.closest?.("[data-browser-work]")?.dataset.browserWork;
    if (!id || !enabled || !BY_ID[id]) return;
    closeDrawer();
    if (root()) resume(id);
    else { pendingTask=id; location.hash="#/browser"; }
  });
  packView({route:"browser",title:"ブラウザ",group:"work",render() {
    if (!tabs.size) { session.restore(); add(); }
    requestAnimationFrame(() => {
      if (!root()?.querySelector(".wb-tab")) refresh();
      if (pendingTask && root()) { const id=pendingTask; pendingTask=""; resume(id); }
      if (!WEBLIB.loaded) webLibLoad().then(updateSites);
      if (document.activeElement===document.body && !panel)
        root()?.querySelector(".wb-query")?.focus({preventScroll:true});
    });
    return `<div class="wb"><div class="wb-top" data-screen-ai-anchor><div class="wb-tabs"></div><div class="wb-actions"></div></div><div class="wb-bookmarks"></div><div class="wb-body"><aside class="wb-side" hidden></aside></div></div>`;
  }});
  VIEWS.browser.workButton=(t,savedOnly=false)=>{
    if (!enabled) return "";
    const saved=groups()[t.id];
    if (savedOnly && !saved) return "";
    const pages=saved?.pages ?? research.links(t.id).pages;
    return `<button type="button" class="btn sm" data-browser-work="${esc(t.id)}">${I.folder}${pages.length ?
      tr("仕事セットを開く（{0}ページ）",{0:pages.length}):tr("仕事セットを開く")}</button>`;
  };
})();
