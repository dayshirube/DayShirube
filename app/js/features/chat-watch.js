/* The "AI's screen" tab beside the chat: the app window or browser page the AI is working in.
 * It shows the pictures the AI's tools returned (with the app and the step, tools/chat_watch.py) and, while a browser
 * test runs, the latest frame of its hidden browser. It follows the newest one until an earlier one is picked. */
"use strict";

const chatWatch = (() => {
  const KEEP = 24;            // pictures in the strip
  const frames = new Map();   // job → hidden browsers of the tests it runs, newest first
  let picked = null;          // { msgs, key } while an earlier picture is shown
  let busy = false, wait = 0;

  const shots = (msgs) => msgs.flatMap((m, i) => m.role !== "image" ? [] : (m.paths || []).map((path) =>
    ({ key: path, src: chatRawImage(path), app: m.app || (m.file ? tr("画像ファイル") : ""), doing: m.doing || m.file || "", at: m.at || 0, index: i }))).slice(-KEEP);
  const tests = (run) => (run && frames.get(run.job) || []).map((f) => ({
    key: "test:" + f.id, src: `/api/chat-watch?job=${encodeURIComponent(run.job)}&frame=${encodeURIComponent(f.id)}&v=${f.at}`,
    app: tr("テスト中のブラウザー"), doing: [f.name, f.page].filter(Boolean).join(" · "), at: f.at, open: f.open }));
  // Oldest first, as in the chat. A running test comes last: it is what the AI is on now.
  function items(msgs) {
    const live = tests(chatRunOfMsgs(msgs));
    const past = [...shots(msgs), ...live.filter((x) => !x.open)].sort((a, b) => a.at && b.at ? a.at - b.at : 0);
    return [...past, ...live.filter((x) => x.open).reverse()];
  }
  const any = (msgs) => msgs.some((m) => m.role === "image" && m.paths?.length) || tests(chatRunOfMsgs(msgs)).length > 0;

  // In the status bar while the AI works, once this reply has something to show
  function button(run) {
    if (!SERVED || !chatDockFits()) return "";
    const live = tests(run).some((x) => x.open);
    if (!live && !tests(run).length && !any(run.msgs.slice(run.msgs.findLastIndex((m) => m.role === "user") + 1))) return "";
    return `<button type="button" class="btn sm cwatch-open" data-chat-watch>${live ? `<span class="cwatch-dot"></span>` : I.eye}${tr("AI の画面")}</button>`;
  }

  const panel = () => drawer.classList.contains("open") && drawer.querySelector('.chp-view[data-chp="watch"] .cwatch');
  function show(from) {
    chpShow(chpShell("watch", tr("AI の画面"), `<div class="cwatch">
      <div class="cwatch-now" role="status" hidden></div>
      <figure class="cwatch-main" hidden><button type="button" class="chat-img-zoom" data-img-zoom aria-label="${tr("画像を拡大")}"></button>
        <figcaption><b></b><span dir="auto"></span><small></small></figcaption></figure>
      <button type="button" class="btn sm cwatch-latest" data-cwatch-latest hidden>${tr("最新に戻る")}</button>
      <div class="cwatch-strip" role="group" aria-label="${tr("これまでの画面")}"></div>
      <div class="cwatch-none">${DSUI.empty({ icon: I.eye, title: tr("まだ画面はありません"), body: tr("AI がアプリやブラウザーを見ると、ここに出ます") })}</div></div>`), from);
    paint();
    void poll();
  }

  const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };
  // The next picture replaces the shown one only after it has loaded, so a followed browser does not flicker.
  function put(box, item) {
    if (box.dataset.src === item.src) return;
    const other = box.dataset.key !== item.key;
    Object.assign(box.dataset, { src: item.src, key: item.key });
    const img = new Image();
    img.alt = [item.app, item.doing].filter(Boolean).join(" · ") || tr("AI の画面");
    img.src = item.src;
    img.decode().then(() => {
      if (box.dataset.src !== item.src) return;
      if (other) img.className = "cwatch-in";
      box.replaceChildren(img);
    }).catch(() => { if (box.dataset.src === item.src) delete box.dataset.src; });   // a test that just ended, or a missing file: tried again
  }
  function paint() {
    const root = panel();
    if (!root) return;
    const msgs = CH.msgs, run = chatRunOfMsgs(msgs), list = items(msgs);
    if (picked && (picked.msgs !== msgs || !list.some((x) => x.key === picked.key))) picked = null;
    const item = picked ? list.find((x) => x.key === picked.key) : list.at(-1);

    const now = $(".cwatch-now", root);
    now.hidden = !run;
    if (run) {
      const phase = chatWaitingApproval(run) ? tr("許可待ち") : (CHAT_PHASE[run.phase] || CHAT_PHASE.think)(run);
      if (!now.firstChild) now.innerHTML = `<span class="chat-spin"></span><b></b><span dir="auto"></span>`;
      setText($("b", now), phase);
      setText(now.lastElementChild, run.phase === "tool" ? run.ptext || "" : "");
    } else if (now.firstChild) now.replaceChildren();

    const main = $(".cwatch-main", root);
    main.hidden = !item;
    $(".cwatch-none", root).hidden = !!item;
    $(".cwatch-latest", root).hidden = !picked || item === list.at(-1);
    if (item) {
      put($("button", main), item);
      main.classList.toggle("live", !!item.open);
      setText($("b", main), item.app || tr("AI の画面"));
      setText($("figcaption span", main), item.doing);
      setText($("small", main), item.open ? tr("表示中") : item.at ? tr("{0}前の画面", { 0: ago(item.at) }) : "");
    }
    const strip = $(".cwatch-strip", root), keys = list.map((x) => x.src).join("\n");
    strip.hidden = list.length < 2;
    if (strip._keys !== keys) {
      const end = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 8;
      const old = new Map(Array.from(strip.children, (b) => [b.dataset.cwatchKey, b]));
      strip.replaceChildren(...list.map((x) => {   // keep the loaded thumbnails
        const b = old.get(x.key) || document.createElement("button");
        const label = [x.app, x.doing].filter(Boolean).join(" · ") || tr("AI の画面");
        if (!b.firstChild) { b.type = "button"; b.dataset.cwatchKey = x.key; b.append(new Image()); b.firstChild.alt = ""; b.firstChild.loading = "lazy"; }
        if (b.firstChild.getAttribute("src") !== x.src) b.firstChild.src = x.src;
        b.title = label; b.setAttribute("aria-label", label);
        return b;
      }));
      strip._keys = keys;
      if (end && !picked) strip.scrollLeft = strip.scrollWidth;
    }
    for (const b of strip.children) b.setAttribute("aria-pressed", String(b.dataset.cwatchKey === item?.key));
  }
  const ago = (at) => { const ms = Math.max(0, Date.now() - at), h = Math.floor(ms / 3600000); return h >= 24 ? tr("{0}日", { 0: Math.floor(h / 24) }) : h ? tr("{0}時間", { 0: h }) : ms >= 60000 ? tr("{0}分", { 0: Math.floor(ms / 60000) }) : chatElapsed(ms); };

  // Hidden browsers are asked for only while a tool runs in a chat on screen: every second with the tab open, else every third.
  async function poll() {
    if (busy || document.hidden || !SERVED || typeof route !== "function" || !chatVisible()) return;
    const runs = CH.panes.map((p) => chatRunOfMsgs(p.msgs)).filter((r) => r?.job && (["tool", "bg"].includes(r.phase) || frames.get(r.job)?.length));
    if (!runs.length) return;
    busy = true;
    try {
      for (const run of runs) {
        const res = await fetch("/api/chat-watch?job=" + encodeURIComponent(run.job), { cache: "no-store", headers: { "X-Focus": "1" } });
        if (res.ok) frames.set(run.job, (await res.json()).frames || []);
      }
    } catch { /* The server is restarting: the next round asks again. */ } finally { busy = false; }
    paint();
  }
  setInterval(() => {
    for (const job of frames.keys()) if (!CH.runs[job]) frames.delete(job);
    const open = !!panel();
    if (open) paint();
    if (open || ++wait % 3 === 0) void poll();
  }, 1000);

  document.addEventListener("click", (e) => {
    const el = e.target instanceof Element && e.target;
    if (!el) return;
    let b;
    if ((b = el.closest("[data-chat-watch]"))) {
      e.preventDefault();
      picked = null;
      chpOpen({ kind: "watch" }, b);
    } else if ((b = el.closest("[data-cwatch-key]"))) {
      const latest = items(CH.msgs).at(-1)?.key === b.dataset.cwatchKey;
      picked = latest ? null : { msgs: CH.msgs, key: b.dataset.cwatchKey };
      paint();
    } else if (el.closest("[data-cwatch-latest]")) { picked = null; paint(); }
  });
  return { any, button, show, paint };
})();
