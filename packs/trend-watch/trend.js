"use strict";
(() => {
  const esc = DSUI.esc, { render, mount, md, inline } = PackBlocks;
  const SLOT = { work: "仕事", interest: "興味", world: "世の中", detour: "寄り道" };
  const KIND = { image: "写真", svg: "図", slides: "スライド", steps: "動く図解", scene3d: "立体", mermaid: "関係図", video: "動画", widget: "さわる", calc: "試算" };
  const STUDY = { term: "ことば", quiz: "クイズ", story: "記事" };
  const WEEK = "日月火水木金土", PERIOD = [["7", "7日"], ["30", "30日"], ["all", "すべて"]];
  const blank = () => ({ themes: [], read: {}, voice: {}, liked: {}, quiz: {}, curious: [], study: [], studied: [] });
  const S = { list: [], ed: {}, date: null, story: null, mode: "issue", period: "30", sel: null, enter: false, store: blank() };
  const app = document.getElementById("app");
  const call = (m, a) => DayShirube.call(m, a);
  const dateLabel = (d) => { const [y, m, dd] = d.split("-").map(Number); return `${y}年${m}月${dd}日（${WEEK[new Date(y, m - 1, dd).getDay()]}）`; };
  const shortDate = (d) => `${Number(d.slice(5, 7))}月${Number(d.slice(8))}日`;
  const keyOf = (id) => `${S.date}/${id}`;



  let base = null, saving = Promise.resolve();
  const snap = (v) => (v == null ? null : JSON.parse(JSON.stringify(v)));
  const adopt = (v) => { base = snap(v); S.store = { ...blank(), ...(v || {}) }; };
  function merge(fresh) {
    const f = { ...blank(), ...(fresh || {}) }, sent = new Set(f.studied.map((x) => x.id));
    return { ...f, ...S.store, read: { ...f.read, ...S.store.read }, voice: { ...f.voice, ...S.store.voice }, quiz: { ...f.quiz, ...S.store.quiz }, study: S.store.study.filter((x) => !sent.has(x.id)), studied: f.studied };
  }
  const save = () => { saving = saving.then(async () => {
    try { base = snap(await call("store.set", { value: S.store, expected: base })); }
    catch { const fresh = (await call("store.get")) ?? null; S.store = merge(fresh); base = snap(await call("store.set", { value: S.store, expected: fresh })); keep(() => paint(true)); }
  }).catch(() => DSUI.toast("保存できませんでした")); };

  const refresh = () => { saving = saving.then(async () => { const v = (await call("store.get")) ?? null; if (JSON.stringify(v) !== JSON.stringify(base)) { adopt(v); keep(() => paint(true)); } }).catch(() => {}); };
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });

  const curiousHas = (label) => S.store.curious.some((c) => c.label === label);
  function toggleCurious(label, from) {
    if (curiousHas(label)) S.store.curious = S.store.curious.filter((c) => c.label !== label);
    else S.store.curious.push({ label, from, at: DSUI.today() });
    save();
  }

  const inStudy = (id) => S.store.study.some((x) => x.id === id), isStudied = (id) => S.store.studied.some((x) => x.id === id);
  function toggleStudy(item) {
    if (inStudy(item.id)) S.store.study = S.store.study.filter((x) => x.id !== item.id);
    else if (!isStudied(item.id)) S.store.study.push({ ...item, at: DSUI.today() });
    save();
  }
  const studyOf = (st, kind, label, q, gist) => ({ id: `${keyOf(st.id)}#${kind}:${label}`, kind, q, gist, src: `毎日のトレンド ${shortDate(S.date)} ${st.short || st.title}`, theme: st.theme || "", from: keyOf(st.id) });
  const termItem = (st, t) => studyOf(st, "term", t.term, `${t.term} とは？`, t.text);
  const quizItem = (st) => studyOf(st, "quiz", "q", st.quiz.q, `答え: ${st.quiz.choices[st.quiz.answer]}。${st.quiz.explain}`);
  const storyItem = (st) => studyOf(st, "story", "s", st.title, st.lead || "");
  const learnBtn = (id, attr) => (isStudied(id) ? '<span class="tw-learn done">ノートに残した</span>'
    : `<button type="button" class="tw-learn${inStudy(id) ? " on" : ""}" ${attr} aria-pressed="${inStudy(id)}">学ぶ</button>`);
  const draft = async (text) => (await call("chat.draft", { text: DSUI.t(text), beside: true }).catch(() => false)) && DSUI.toast("チャットの下書きに入れました");


  const kinds = (st) => [...new Set((st.blocks || []).map((b) => KIND[b.type]).filter(Boolean))];
  const slotTag = (st) => `<span class="tw-slot" data-slot="${esc(st.slot)}">${esc(SLOT[st.slot] || st.slot)}</span>`;
  const pic = (c, base) => (!c ? "" : c.svg ? `<span class="pb-art">${c.svg}</span>`
    : `<img src="${base}${esc(c.image)}" alt=""${c.pos ? ` style="object-position:${esc(c.pos)}"` : ""}>`);
  const chip = (label, from = "") => `<button type="button" class="tw-chip${curiousHas(label) ? " on" : ""}" data-curious="${esc(label)}" data-from="${esc(from)}" aria-pressed="${curiousHas(label)}">${esc(label)}</button>`;
  const head = (mid) => `<header class="tw-top">
      <div class="ds-seg" role="group" aria-label="表示">${[["issue", "号"], ["changes", "変化一覧"], ["map", "興味の地図"]].map(([v, l]) => `<button type="button" data-mode="${v}" aria-pressed="${S.mode === v}">${l}</button>`).join("")}</div>
      ${mid}<span class="ds-spacer"></span>
      <div class="tw-themes"><small>テーマ</small>${registered().map((t) => `<span class="ds-tag">${esc(t)}</span>`).join("")}</div></header>`;
  const curiousCard = () => `<div class="ds-card"><div class="ds-h">気になるリスト<small>次の号を作るときに AI が読みます</small></div>
      ${S.store.curious.length ? `<div class="tw-chips">${S.store.curious.map((c) => `<span class="tw-chip on keep">${esc(c.label)}${DSUI.removeButton(`${c.label} を外す`, { data: { uncurious: c.label } })}</span>`).join("")}</div>
        <div class="tw-more-act"><button type="button" class="ds-btn sm primary" data-curious-ask>次の号で扱ってもらう</button></div>`
        : '<p class="ds-muted tw-none">記事の「ここから広げる」や、地図のうすい話題を押すと、ここに集まります。</p>'}</div>`;
  const studyCard = () => `<div class="ds-card" data-study-card><div class="ds-h">学ぶリスト<small>自動保存がオンなら朝の計画で学習ノートへ移ります</small></div>
      ${S.store.study.length ? `<ul class="tw-study">${S.store.study.map((x) => `<li><span class="ds-tag">${esc(STUDY[x.kind] || "学び")}</span><span>${esc(x.q)}</span>${DSUI.removeButton(`${x.q} を外す`, { data: { unstudy: x.id } })}</li>`).join("")}</ul>
        <div class="tw-more-act"><button type="button" class="ds-btn sm primary" data-study-send>いま学習ノートに残す</button></div>`
        : '<p class="ds-muted tw-none">「ことば」の「学ぶ」を押したものと、まちがえたクイズがここに集まります。</p>'}
      ${S.store.studied.length ? `<p class="ds-muted tw-none tw-studied">学習ノートに残した ${S.store.studied.length}件</p>` : ""}</div>`;


  const coversHtml = (ed, st, base) => ed.stories.map((s) => `<button type="button" class="tw-cover${s.id === st.id ? " on" : ""}" data-story="${esc(s.id)}" aria-pressed="${s.id === st.id}">
        <span class="tw-cover-pic">${pic(s.cover, base)}</span>
        <span class="tw-cover-meta">${slotTag(s)}<small>${esc([s.theme, s.status].filter(Boolean).join(" · "))}</small>${S.store.read[keyOf(s.id)] ? '<i class="tw-read">既読</i>' : ""}</span>
        <b>${esc(s.title)}</b><span class="tw-cover-kinds">${kinds(s).map(esc).join(" · ")}</span></button>`).join("");
  // What to watch next and the caveats sit beside the article, so the text can close on its own ending.
  const bodyOf = (st) => (st.blocks || []).filter((b) => !b.watch);
  function railHtml(st, base) {
    const key = keyOf(st.id), rail = [];
    if (st.why) rail.push(`<div class="ds-card"><div class="ds-h">なぜ今日これ</div><p class="tw-why">${inline(st.why)}</p></div>`);
    for (const b of (st.blocks || []).filter((x) => x.watch)) rail.push(`<div class="ds-card"><div class="ds-h">次に追う指標</div><p class="tw-why">${inline(b.text || "")}</p></div>`);
    if (st.note) rail.push(`<div class="ds-card"><div class="ds-h">前提と注意</div><p class="tw-why">${inline(st.note)}</p></div>`);
    if (st.quiz) rail.push(`<div class="ds-card" data-rail-quiz>${render([{ type: "quiz", ...st.quiz }], { base })}</div>`);
    if (st.terms?.length) rail.push(`<div class="ds-card"><div class="ds-h">ことば<small>「学ぶ」で学習ノートへ</small></div><dl class="tw-terms">${st.terms.map((t, i) =>
      `<dt><span>${esc(t.term)}</span>${learnBtn(termItem(st, t).id, `data-study-term="${i}"`)}</dt><dd>${inline(t.text)}</dd>`).join("")}</dl></div>`);
    if (st.next?.length) rail.push(`<div class="ds-card"><div class="ds-h">ここから広げる<small>押すと「気になる」に入ります</small></div><div class="tw-chips">${st.next.map((n) => chip(n, key)).join("")}</div></div>`);
    if (st.ask?.length) rail.push(`<div class="ds-card"><div class="ds-h">AI に聞く<small>チャットの下書きに入れます</small></div><div class="tw-asks">${st.ask.map((a, i) =>
      `<button type="button" class="tw-ask" data-ask="${i}">${esc(a)}</button>`).join("")}</div></div>`);
    if (st.sources?.length) rail.push(`<div class="ds-card"><div class="ds-h">出典<small>確認したページ</small></div><ul class="tw-sources">${st.sources.map((s) =>
      `<li><a href="#" data-ref="${esc(s.url)}">${esc(s.title)}</a><small>${esc([s.by, s.kind].filter(Boolean).join("・"))}</small></li>`).join("")}</ul></div>`);
    return rail.join("");
  }
  function footHtml(ed, st) {
    const key = keyOf(st.id), nextSt = ed.stories[(ed.stories.indexOf(st) + 1) % ed.stories.length], sid = storyItem(st).id;
    return `${TWVoice.html(key, S.store.voice[key])}
      <button type="button" class="ds-btn" data-deep-jump>もっと深掘りする</button>
      ${isStudied(sid) ? '<span class="tw-learn done">学習ノートに残した</span>' : `<button type="button" class="ds-btn${inStudy(sid) ? " tw-liked" : ""}" data-study-story aria-pressed="${inStudy(sid)}">${inStudy(sid) ? "学習ノートで深める ✓" : "学習ノートで深める"}</button>`}
      <span class="ds-spacer"></span>${nextSt !== st ? `<button type="button" class="ds-btn ghost" data-story="${esc(nextSt.id)}">次: ${esc(SLOT[nextSt.slot] || "")}「${esc(nextSt.short || nextSt.title)}」${DSUI.icon.right}</button>` : ""}`;
  }
  const moreHtml = (ed, key) => `${ed.briefs?.length ? `<div class="ds-card"><div class="ds-h">ほかにも<small>見出しだけ確認。本文は未読です</small></div><ul class="tw-briefs">${ed.briefs.map((b) => `<li>
          <span class="ds-tag">${esc(b.theme)}</span><a href="#" data-ref="${esc(b.url)}">${esc(b.title)}</a><small>${esc(b.by || "")}</small>
          <button type="button" class="tw-chip sm${curiousHas(b.title) ? " on" : ""}" data-curious="${esc(b.title)}" data-from="${esc(key)}" aria-pressed="${curiousHas(b.title)}">気になる</button></li>`).join("")}</ul></div>` : ""}
        <div class="tw-side">${TWVoice.card(unanswered(key))}${curiousCard()}${studyCard()}</div>`;
  const unanswered = (now) => S.list.flatMap(summaries).filter((s) => S.store.read[s.key] && !S.store.voice[s.key] && s.key !== now);
  const quizCtx = (st, base, ed) => { const key = keyOf(st.id); return { base, widgets: ed.widgets || {}, quiz: { get: () => S.store.quiz[key]?.picked, set: (picked, ok) => {
    S.store.quiz[key] = { picked, ok };
    const it = st.quiz && quizItem(st);
    if (!ok && it && !inStudy(it.id) && !isStudied(it.id)) { S.store.study.push({ ...it, at: DSUI.today() }); DSUI.toast("まちがえた問題を、学ぶリストに入れました"); }
    save(); if (!ok) keep(() => paint(true));
  } } }; };


  function view(soft = false) {
    const ed = S.ed[S.date]; if (!ed) return;
    const st = ed.stories.find((s) => s.id === S.story) || ed.stories[0]; S.story = st.id;
    const base = `editions/${ed.date}/`, at = S.list.findIndex((e) => e.date === S.date), key = keyOf(st.id), ctx = quizCtx(st, base, ed);
    if (soft && app.querySelector(`.tw-story[data-key="${CSS.escape(key)}"]`)) {
      app.querySelector(".tw-themes").innerHTML = `<small>テーマ</small>${registered().map((t) => `<span class="ds-tag">${esc(t)}</span>`).join("")}`;
      app.querySelector(".tw-covers").innerHTML = coversHtml(ed, st, base);
      app.querySelector(".tw-rail").innerHTML = railHtml(st, base);
      app.querySelector(".tw-foot").innerHTML = footHtml(ed, st);
      app.querySelector(".tw-more").innerHTML = moreHtml(ed, key);
    } else {
      app.innerHTML = `${head(`<div class="tw-date">${DSUI.iconButton("left", "前の号", { data: { day: "1" }, disabled: at >= S.list.length - 1 })}
          <b>${dateLabel(ed.date)}</b>${DSUI.iconButton("right", "次の号", { data: { day: "-1" }, disabled: at <= 0 })}</div>`)}
      ${S.list[0].date < DSUI.today() ? `<div class="tw-stale"><span>今日（${dateLabel(DSUI.today())}）の号はまだありません。</span><button type="button" class="ds-btn sm primary" data-make>AI に作ってもらう</button></div>` : ""}
      <nav class="tw-covers" aria-label="今日の記事">${coversHtml(ed, st, base)}</nav>
      <div class="tw-body">
        <article class="tw-story" data-slot="${esc(st.slot)}" data-key="${esc(key)}">
          <div class="tw-kicker">${slotTag(st)}${[st.theme, st.status, st.read ? `読む目安 ${st.read}` : ""].filter(Boolean).map((t) => `<span>${esc(t)}</span>`).join("")}</div>
          <h2>${esc(st.title)}</h2>
          <p class="tw-lead">${inline(st.lead || "")}</p>
          <section class="td-deep" aria-label="記事の深掘り"></section>
          ${render(bodyOf(st), { base })}
          <footer class="tw-foot">${footHtml(ed, st)}</footer>
        </article>
        <aside class="tw-rail">${railHtml(st, base)}</aside>
      </div>
      <section class="tw-more">${moreHtml(ed, key)}</section>`;
      mount(app.querySelector(".tw-story"), bodyOf(st), ctx);
      TWDeep.mount(app.querySelector(".td-deep"), ed.date, st);
    }
    const rq = app.querySelector("[data-rail-quiz]"); if (rq) mount(rq, [{ type: "quiz", ...st.quiz }], ctx);
    if (!S.store.read[key]) { S.store.read[key] = DSUI.today(); save(); }
  }



  const registered = () => (S.store.themes?.length ? S.store.themes : S.ed[S.list[0]?.date]?.themes || []);

  const summaries = (e) => (S.ed[e.date]?.stories || e.stories || []).map((s) => ({ id: s.id, slot: s.slot, theme: s.theme || "そのほか", title: s.title, short: s.short || s.title, next: s.next || [], date: e.date, key: `${e.date}/${s.id}` }));
  function stories() {
    if (S.period === "all") return S.list.flatMap(summaries);
    const d = new Date(); d.setDate(d.getDate() - Number(S.period) + 1);
    const since = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    return S.list.filter((e) => e.date >= since).flatMap(summaries);
  }

  function mapView() {
    const all = stories(), reg = registered(), showAll = all.length <= 8;
    const themes = new Map(reg.map((name) => [name, { name, registered: true, stories: [] }]));
    for (const s of all) {
      if (!themes.has(s.theme)) themes.set(s.theme, { name: s.theme, registered: false, stories: [] });
      const extra = S.store.curious.filter((c) => c.from === s.key && !s.next.includes(c.label)).map((c) => c.label);
      const shown = showAll || (S.sel && (S.sel.id === s.key || S.sel.from === s.key));
      themes.get(s.theme).stories.push({ key: s.key, slot: s.slot, label: s.short, title: s.title, read: !!S.store.read[s.key], liked: !!S.store.liked[s.key],
        topics: [...s.next, ...extra].map((label) => ({ label, on: curiousHas(label) })).filter((t) => shown || t.on) });
    }
    const list = [...themes.values()], read = all.filter((s) => S.store.read[s.key]);
    const touched = new Set(read.map((s) => s.theme)), fresh = [...touched].filter((t) => !reg.includes(t));
    const quiz = all.map((s) => S.store.quiz[s.key]).filter(Boolean);

    const hints = [...read].sort((a, b) => (!!S.store.liked[b.key] - !!S.store.liked[a.key]) || (a.date < b.date ? 1 : -1))
      .flatMap((s) => s.next.filter((n) => !curiousHas(n)).slice(0, 2).map((n) => ({ label: n, from: s.key, title: s.short }))).slice(0, 6);

    const sel = S.sel, st = sel?.type === "story" ? all.find((s) => s.key === sel.id) : sel?.type === "topic" ? all.find((s) => s.key === sel.from) : null;
    const th = sel?.type === "theme" ? list.find((t) => t.name === sel.id) : null;
    const detail = sel?.type === "story" && st ? `<div class="ds-h">${slotTag(st)}<small>${esc(shortDate(st.date))}・${esc(st.theme)}</small></div><p class="tm-title">${esc(st.title)}</p>
          <div class="tw-more-act"><button type="button" class="ds-btn sm primary" data-open="${esc(st.key)}">記事を開く</button></div>
          ${st.next.length ? `<div class="ds-sec">ここから広げる</div><div class="tw-chips">${st.next.map((n) => chip(n, st.key)).join("")}</div>` : ""}`
      : sel?.type === "topic" ? `<div class="ds-h">話題${st ? `<small>「${esc(st.short)}」から</small>` : ""}</div><p class="tm-title">${esc(sel.id)}</p>
          <div class="tw-chips">${chip(sel.id, sel.from)}</div>
          <div class="tw-more-act"><button type="button" class="ds-btn sm" data-topic-ask="${esc(sel.id)}">AI に聞く</button>${st ? `<button type="button" class="ds-btn sm ghost" data-open="${esc(st.key)}">もとの記事を開く</button>` : ""}</div>`
      : th ? `<div class="ds-h">テーマ<small>${th.registered ? "登録しています" : "登録していないテーマ"}</small></div><p class="tm-title">${esc(th.name)}</p>
          <p class="ds-muted tw-none">${th.stories.length ? `記事 ${th.stories.length}件（読んだ ${th.stories.filter((x) => x.read).length}件）` : "この期間の記事はまだありません。"}</p>
          <div class="tw-more-act"><button type="button" class="ds-btn sm${th.registered ? "" : " primary"}" data-theme-toggle="${esc(th.name)}">${th.registered ? "登録から外す" : "テーマに登録する"}</button></div>`
      : `<div class="ds-h">地図の見方</div><ul class="tm-legend"><li><i class="dot read"></i>読んだ記事<i class="dot"></i>まだの記事</li><li><i class="pill"></i>登録テーマ<i class="pill new"></i>新しくふれたテーマ</li>
          <li><i class="spot on"></i>気になる話題<i class="spot"></i>うすい話題は、押すと「気になる」に入ります</li></ul>`;

    app.innerHTML = `${head(`<div class="ds-seg" role="group" aria-label="期間">${PERIOD.map(([v, l]) => `<button type="button" data-period="${v}" aria-pressed="${S.period === v}">${l}</button>`).join("")}</div>`)}
      <div class="ds-kpis tm-kpis">
        <div class="ds-kpi"><span>読んだ記事</span><b>${read.length} / ${all.length}</b></div>
        <div class="ds-kpi"><span>ふれたテーマ</span><b>${touched.size}</b><small>登録 ${[...touched].filter((t) => reg.includes(t)).length} ＋ 新しく ${fresh.length}</small></div>
        <div class="ds-kpi"><span>気になる話題</span><b>${S.store.curious.length}</b></div>
        <div class="ds-kpi"><span>クイズ</span><b>${quiz.filter((q) => q.ok).length} / ${quiz.length}</b><small>正解 / 答えた数</small></div>
        <div class="ds-kpi"><span>学習ノートへ</span><b>${S.store.studied.length}</b><small>学ぶリスト ${S.store.study.length}件</small></div>
      </div>
      <div class="ds-card tm-card"><div class="tm-wrap">${all.length || reg.length ? TWMap.svg(list, { sides: innerWidth >= 1000 ? 2 : 1, sel, enter: S.enter }) : '<div class="ds-empty">この期間の号はまだありません。</div>'}</div></div>
      <section class="tm-under">
        <div class="ds-card tm-detail">${detail}</div>
        <div class="ds-card"><div class="ds-h">次に広げるなら<small>読んだ記事から</small></div>
          ${hints.length ? `<div class="tw-chips">${hints.map((h) => chip(h.label, h.from)).join("")}</div>` : '<p class="ds-muted tw-none">記事を読むと、ここに広げる先が出ます。</p>'}</div>
        ${curiousCard()}${studyCard()}
      </section>`;
    S.enter = false;
  }

  const changes = { filter: "すべて", expanded: new Set(), y: 0 };

  function tracks() {
    const articles = new Map(), groups = new Map();
    for (const {date, stories} of S.list) for (const s of stories || []) {
      const key = date + "/" + s.id;
      articles.set(key, {date, title: s.title});
      if (!s.track || !s.watch) continue;
      if (!groups.has(s.track)) groups.set(s.track, { ...s, key, history: new Map() });
      const {history} = groups.get(s.track);
      for (const point of s.points || [{ref: key, label: s.short || s.title}]) {
        if (!history.has(point.ref)) history.set(point.ref, point);
      }
    }
    return [...groups.values()].map(g => {
      const history = [...g.history.values()].filter(p => articles.has(p.ref))
        .sort((a, b) => articles.get(b.ref).date.localeCompare(articles.get(a.ref).date));
      const current = history.find(p => p.ref === g.key);
      return { ...g, current, past: history.filter(p => p !== current), articles };
    });
  }

  function changeRow(g, i) {
    const { current, past, articles } = g;
    const link = point => {
      if (!point) return '<span class="ds-muted">記録なし</span>';
      const {date, title} = articles.get(point.ref);
      const day = date.slice(0,4) === S.list[0].date.slice(0,4) ? shortDate(date) : date;
      return `<button type="button" class="tc-link" data-open="${esc(point.ref)}" title="${esc(title)}" aria-label="${esc(date + "号「" + title + "」を開く")}">
        <span><time datetime="${esc(date)}">${esc(day)}号</time>${DSUI.icon.right}</span>
        <b>${esc(point.label)}</b></button>${point.text ? `<p>${esc(point.text)}</p>` : ""}`;
    };
    const expanded = changes.expanded.has(g.track);
    return `<article class="tc-row" aria-labelledby="tc-name-${i}">
      <div class="tc-grid">
        <div class="tc-title">
          <div><span class="tc-status${g.status === "続報" ? " tc-update" : ""}">${esc(g.status || "追跡中")}</span>${esc(g.theme)}</div>
          <h2 id="tc-name-${i}">${esc(g.track)}</h2>
          <button type="button" class="tc-toggle" aria-expanded="${expanded}" aria-controls="tc-more-${i}" data-track="${esc(g.track)}">読み解きと履歴${DSUI.icon.down}</button>
        </div>
        <div class="tc-past"><small>前回</small>${link(past[0])}</div>
        <div class="tc-now"><small>今回</small>${link(current)}</div>
        <div class="tc-watch"><small>次に追う指標</small>${esc(g.watch)}</div>
      </div>
      <div class="tc-more" id="tc-more-${i}"${expanded ? "" : " hidden"}>
        ${g.analysis ? `<div><h3>AIの読み解き</h3><p>${esc(g.analysis)}</p></div>` : ""}
        <div><h3>掲載履歴</h3><ol>${[current, ...past].filter(Boolean).map(p => {
          const a = articles.get(p.ref);
          return `<li><button type="button" data-open="${esc(p.ref)}"><time>${esc(a.date)}</time>${esc(a.title)}</button></li>`;
        }).join("")}</ol></div>
      </div>
    </article>`;
  }

  function changeView() {
    const all = tracks();
    app.innerHTML = head("") + (all.length ? `
      <div class="tc-tools"><div data-filter></div><span aria-live="polite"></span></div>
      <section class="ds-card tc-list" aria-label="追跡中の問い"></section>`
      : '<div class="ds-card ds-empty"><b>追跡中の問いはまだありません</b><p>続報や関連分析が載ると、前回と今回の内容がここに並びます。</p></div>');
    if (!all.length) return;
    const draw = () => {
      const shown = all.filter(s => changes.filter === "すべて" || s.status === changes.filter);
      app.querySelector(".tc-tools span[aria-live]").textContent = shown.length + "件　掲載日の新しい順";
      app.querySelector(".tc-list").innerHTML = shown.length ? `
        <div class="tc-grid tc-head" aria-hidden="true"><span>追っている問い</span><span>前回</span><span>今回</span><span>次に追う指標</span></div>
        ${shown.map(changeRow).join("")}` : '<div class="ds-empty">この種類の記事はまだありません。</div>';
    };
    DSUI.pick(app.querySelector("[data-filter]"), {
      label: "記事の種類", value: changes.filter,
      items: [{value: "すべて", name: "すべての問い"}, {value: "続報", name: "続報", note: "同じ案件の進展"},
        {value: "関連分析", name: "関連分析", note: "別の事例や資料との比較"}],
      onChange(value) { changes.filter = value; changes.y = 0; draw(); }
    });
    draw();
  }

  const paint = (soft = false) => (S.mode === "map" ? mapView() : S.mode === "changes" ? changeView() : view(soft));

  app.addEventListener("click", async (e) => {
    if (e.target.closest("[data-deep-jump]")) return TWDeep.open();
    const toggle = e.target.closest("[data-track]");
    if (toggle) {
      const name = toggle.dataset.track, expanded = !changes.expanded.has(name);
      if (expanded) changes.expanded.add(name); else changes.expanded.delete(name);
      toggle.setAttribute("aria-expanded", String(expanded));
      document.getElementById(toggle.getAttribute("aria-controls")).hidden = !expanded;
      return;
    }
    const ed = S.ed[S.date], st = ed?.stories.find((s) => s.id === S.story);
    const t = e.target.closest("[data-ref], [data-story], [data-day], [data-voice], [data-why], [data-curious], [data-uncurious], [data-ask], [data-curious-ask], [data-make], [data-mode], [data-period], [data-open], [data-theme-toggle], [data-topic-ask], [data-node-theme], [data-node-story], [data-node-topic], [data-study-term], [data-study-story], [data-unstudy], [data-study-send]");
    if (!t) { if (S.mode === "map" && S.sel && e.target.closest(".tm-wrap")) { S.sel = null; keep(paint); } return; }
    const d = t.dataset, again = () => keep(() => paint(true));
    if (d.ref) { e.preventDefault(); return call("ui.openReference", { target: d.ref }).catch(() => DSUI.toast("開けませんでした")); }
    if (S.mode === "changes" && (d.open || d.mode)) changes.y = scrollY;
    if (d.mode) { if (d.mode === S.mode) return; S.mode = d.mode; S.sel = null; S.enter = d.mode === "map"; paint(); return scrollTo({ top: d.mode === "changes" ? changes.y : 0 }); }
    if (d.period) { S.period = d.period; S.sel = null; return paint(); }
    if (d.story) { S.story = d.story; view(); return scrollTo({ top: 0 }); }
    if (d.day) { const n = S.list[S.list.findIndex((x) => x.date === S.date) + Number(d.day)]; return n && open(n.date); }
    if (d.open) { const [date, id] = d.open.split("/"); S.mode = "issue"; S.sel = null; open(date, id); return scrollTo({ top: 0 }); }
    if (d.voice) {
      const was = snap({ v: S.store.voice[d.key], l: S.store.liked[d.key] }); TWVoice.set(S.store, d.key, d.voice); save(); again();
      if (d.where === "story") app.querySelector(`.tw-voice [data-voice="${d.voice}"]`)?.focus({ preventScroll: true });   // the card is redrawn, so keep the keyboard where it was
      else DSUI.toast(`「${TWVoice.PICK[d.voice]}」で残しました`, { undo: () => { for (const [k, x] of [["voice", was.v], ["liked", was.l]]) if (x) S.store[k][d.key] = x; else delete S.store[k][d.key]; save(); keep(() => paint(true)); } });
      return;
    }
    if (d.why) { TWVoice.why(S.store, d.key, d.why); save(); again(); return app.querySelector(`.tw-voice [data-why="${d.why}"]`)?.focus({ preventScroll: true }); }
    if (d.studyTerm) { toggleStudy(termItem(st, st.terms[d.studyTerm])); return again(); }
    if (d.studyStory !== undefined) { toggleStudy(storyItem(st)); return again(); }
    if (d.unstudy) { S.store.study = S.store.study.filter((x) => x.id !== d.unstudy); save(); return again(); }
    if (d.studySend !== undefined) return draft("「毎日のトレンド」の学ぶリストを、学習ノートに残してください。");
    if (d.nodeTheme) { S.sel = { type: "theme", id: d.nodeTheme }; return again(); }
    if (d.nodeStory) { S.sel = { type: "story", id: d.nodeStory }; return again(); }
    if (d.nodeTopic) { toggleCurious(d.nodeTopic, d.from); S.sel = { type: "topic", id: d.nodeTopic, from: d.from }; return again(); }
    if (d.curious) { toggleCurious(d.curious, d.from || (st && keyOf(st.id))); return again(); }
    if (d.uncurious) { toggleCurious(d.uncurious); return again(); }
    if (d.themeToggle) {
      const name = d.themeToggle, before = [...registered()];
      S.store.themes = before.includes(name) ? before.filter((x) => x !== name) : [...before, name]; save(); again();
      return DSUI.toast(before.includes(name) ? `「${name}」を登録から外しました` : `「${name}」をテーマに登録しました`, { undo: () => { S.store.themes = before; save(); again(); } });
    }
    if (d.topicAsk) return draft(`「毎日のトレンド」の話題「${d.topicAsk}」について、要点を図つきで教えてください。`);
    if (d.ask) return draft(`「毎日のトレンド」${S.date} の記事「${st.title}」について。\n${st.ask[d.ask]}`);
    if (d.make !== undefined) return draft("今日の「毎日のトレンド」を作ってください。");
    if (d.curiousAsk !== undefined) return draft(`「毎日のトレンド」の次の号で、気になるリストの話題を扱ってください。\n${S.store.curious.map((c) => `- ${c.label}`).join("\n")}`);
  });
  app.addEventListener("change", (e) => { const k = e.target.dataset?.voiceNote; if (k) { TWVoice.note(S.store, k, e.target.value); save(); } });
  app.addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && e.target.matches?.(".tm [role=button]")) { e.preventDefault(); e.target.dispatchEvent(new MouseEvent("click", { bubbles: true })); }
  });

  const keep = (fn) => { const y = scrollY, x = app.querySelector(".tm-wrap")?.scrollLeft; fn(); scrollTo({ top: y }); if (x) app.querySelector(".tm-wrap").scrollLeft = x; };
  let wide = innerWidth >= 1000;
  addEventListener("resize", () => { if (S.mode === "map" && wide !== (innerWidth >= 1000)) { wide = innerWidth >= 1000; keep(paint); } });

  function open(date, story = null) {
    S.date = date; S.story = story;
    if (S.ed[date]) return paint();
    app.innerHTML = DSUI.loading("doc");
    const s = document.createElement("script"); s.src = `editions/${date}/edition.js`;
    s.onerror = () => { if (S.date !== date) return; app.innerHTML = '<div class="ds-empty">この日の号を読めませんでした</div>'; };
    document.head.append(s);
  }

  // The picture of the first screen: an issue is one long read and three more, four in all
  const WELCOME_ART = `<svg viewBox="0 0 480 320" preserveAspectRatio="xMidYMid meet">
    <g class="wa-1"><g transform="translate(48 40)"><rect class="wa-paper" width="222" height="240" rx="16"/><path class="wa-soft" d="M16 0h190a16 16 0 0 1 16 16v96H0V16A16 16 0 0 1 16 0z"/><path class="wa-stroke" stroke-width="4" d="M22 88l36-20 32 8 38-38 30 14 42-34"/><circle class="wa-warm" cx="200" cy="18" r="7"/><rect class="wa-ink" x="20" y="132" width="164" height="11" rx="5.5"/><rect class="wa-ink" x="20" y="152" width="112" height="11" rx="5.5"/><rect class="wa-line" x="20" y="180" width="180" height="7" rx="3.5"/><rect class="wa-line" x="20" y="196" width="168" height="7" rx="3.5"/><rect class="wa-line" x="20" y="212" width="124" height="7" rx="3.5"/></g></g>
    <g class="wa-2"><g transform="translate(290 40)"><rect class="wa-paper" width="146" height="66" rx="12"/><rect class="wa-violet" x="12" y="12" width="42" height="42" rx="9"/><rect class="wa-ink" x="66" y="18" width="58" height="7" rx="3.5"/><rect class="wa-line" x="66" y="33" width="62" height="6" rx="3"/><rect class="wa-line" x="66" y="45" width="46" height="6" rx="3"/></g></g><g class="wa-3"><g transform="translate(290 127)"><rect class="wa-paper" width="146" height="66" rx="12"/><rect class="wa-good" x="12" y="12" width="42" height="42" rx="9"/><rect class="wa-ink" x="66" y="18" width="46" height="7" rx="3.5"/><rect class="wa-line" x="66" y="33" width="62" height="6" rx="3"/><rect class="wa-line" x="66" y="45" width="46" height="6" rx="3"/></g></g><g class="wa-4"><g transform="translate(290 214)"><rect class="wa-paper" width="146" height="66" rx="12"/><rect class="wa-warm" x="12" y="12" width="42" height="42" rx="9"/><rect class="wa-ink" x="66" y="18" width="54" height="7" rx="3.5"/><rect class="wa-line" x="66" y="33" width="62" height="6" rx="3"/><rect class="wa-line" x="66" y="45" width="46" height="6" rx="3"/></g></g></svg>`;

  window.TREND = {

    async index(list) {
      S.list = [...list].sort((a, b) => (a.date < b.date ? 1 : -1));
      DSUI.theme().catch(() => {});
      try { adopt((await call("store.get")) ?? null); }
      catch {
        app.innerHTML = '<div class="ds-empty">既読と感想を読み込めません。画面を開き直してください。</div>';
        return;
      }
      if (!S.list.length) { app.innerHTML = DSUI.welcome({ art: WELCOME_ART, title: "毎日のトレンド", body: "仕事、興味、世の中、寄り道。毎号4つの記事を出典や図と一緒に読めます。",
        buttons: [{ label: "最初の号を AI に頼む", icon: "plus", data: { make: "" } }] }); return; }
      open(S.list[0].date);
    },

    edition(ed) { S.ed[ed.date] = ed; if (ed.date === S.date) paint(); },
  };
})();
