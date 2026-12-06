/* 英会話の「動画」: 週ごとのおすすめ（/english が探して登録する）と、見た動画の要約・表現。 */
(() => {
  "use strict";
  const {t: tr, esc} = DSUI;
  const UI = EnglishUI;
  const {icon} = UI;
  let removing = "";

  const host = url => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; } };
  const meta = v => [v.channel || host(v.url), v.minutes ? tr("{0}分", {0: Math.round(v.minutes)}) : "", v.level].filter(Boolean).map(esc).join(" · ");
  const link = v => `<a class="en-video-title" href="${esc(v.url)}" target="_blank" rel="noopener noreferrer">${esc(v.title)} ${icon("link", 14)}</a>`;

  function pick(v) {
    return `<article class="en-video">
      <div class="en-video-thumb" aria-hidden="true">${icon("video", 26)}</div>
      <div class="en-video-body">${link(v)}<p class="en-video-meta">${meta(v)}</p>
        ${v.why ? `<p class="en-video-why">${esc(v.why)}</p>` : ""}
        <div class="en-video-foot">
          <button type="button" class="btn sm primary" data-en-video-act="watched" data-id="${esc(v.id)}">${icon("check", 14)}${tr("見た")}</button>
          <button type="button" class="btn sm ghost" data-en-video-act="skipped" data-id="${esc(v.id)}">${tr("今回は見ない")}</button>
        </div></div></article>`;
  }
  function watched(v) {
    return `<article class="en-video done">
      <div class="en-video-body">${link(v)}<p class="en-video-meta">${meta(v)}${v.watchedOn ? ` · ${tr("{0}に視聴", {0: UI.shortDate(v.watchedOn)})}` : ""}</p>
        ${v.summary ? `<details class="en-video-sum"><summary>${tr("要約")}</summary><p>${esc(v.summary)}</p></details>`
          : `<p class="en-note">${tr("要約はまだありません。「AI とまとめる」で字幕から要約と表現を残せます。")}</p>`}
        <div class="en-video-foot">
          <button type="button" class="btn sm" data-en-video-act="talk" data-id="${esc(v.id)}">${icon("mic", 14)}${tr("この動画について話す")}</button>
          ${v.summary ? "" : `<button type="button" class="btn sm ghost" data-en-video-act="sum" data-id="${esc(v.id)}">${icon("spark", 14)}${tr("AI とまとめる")}</button>`}
          <button type="button" class="en-mini ${removing === v.id ? "danger" : ""}" data-en-video-act="remove" data-id="${esc(v.id)}" aria-label="${esc(tr("消す"))}">${removing === v.id ? tr("消す？") : icon("x", 14)}</button>
        </div></div></article>`;
  }

  function html(state) {
    const monday = UI.mondayOf(UI.today());
    const week = state.videos.filter(v => v.week === monday && v.status === "new");
    const done = state.videos.filter(v => v.status === "watched").sort((a, b) => (b.watchedOn || "").localeCompare(a.watchedOn || ""));
    const thisWeek = state.videos.some(v => v.week === monday);
    return `<section class="en-card" aria-labelledby="en-week-h">
        <header class="en-card-head"><h2 id="en-week-h">${icon("video", 18)}${tr("今週のおすすめ")}</h2>
          <button type="button" class="btn sm" data-en-action="find-videos">${icon("spark", 14)}${tr(thisWeek ? "ほかにも探す" : "今週の動画を探してもらう")}</button></header>
        ${week.length ? `<div class="en-videos">${week.map(pick).join("")}</div>`
          : DSUI.empty(thisWeek ? {title: tr("今週のおすすめは見終わりました。"), icon: "check"} : {title: tr("まだありません"), body: tr("AI が仕事と興味に合わせて、字幕つきの動画を3本選びます。"), icon: false})}
      </section>
      <section class="en-card" aria-labelledby="en-add-h">
        <header class="en-card-head"><h2 id="en-add-h">${tr("自分で見つけた動画")}</h2></header>
        <div class="en-add"><input class="input" type="url" data-en-url placeholder="https://www.youtube.com/watch?v=…" aria-label="${esc(tr("動画の URL"))}">
          <button type="button" class="btn" data-en-action="add-video">${icon("spark", 14)}${tr("AI とまとめる")}</button></div>
        <p class="en-note">${tr("見た動画の URL を貼ると、AI が字幕から要約と覚えたい表現を作って残します。")}</p>
      </section>
      <section class="en-card" aria-labelledby="en-watched-h">
        <header class="en-card-head"><h2 id="en-watched-h">${tr("見た動画")} <span class="en-count">${done.length}</span></h2></header>
        ${done.length ? `<div class="en-videos">${done.map(watched).join("")}</div>` : DSUI.empty({title: tr("見た動画はまだありません。"), icon: false})}
      </section>`;
  }

  // 探す・まとめるはチャットの /english に任せる（ウェブを調べて登録するため）
  function chat(text, title) { DSUI.chat(text, { title }); }
  function find(state) {
    const s = state.settings;
    chat(`/english 今週のおすすめ動画を3本探して登録して。レベル ${s.level}、興味: ${s.interests || "（未設定。仕事の IT・クラウドと雑談向けの話題から）"}。仕事に効くものを1本、雑談の話題になるものを1本、気楽に見られるものを1本。字幕かトランスクリプトがあるものを選んで。`,
      tr("英会話: 今週の動画"));
  }

  async function click(button, ctx) {
    const act = button.dataset.enVideoAct;
    if (!act) return false;
    const id = button.dataset.id, v = ctx.state.videos.find(x => x.id === id);
    if (!v) return true;
    if (act === "talk") { EnglishTalk.aboutVideo(id); ctx.go("talk"); return true; }
    if (act === "sum") { chat(`/english この動画を見た。字幕から要約と覚えたい表現を作って、動画（id: ${id}）に残して: ${v.url}`, tr("英会話: 動画のまとめ")); return true; }
    if (act === "remove") {
      if (removing !== id) { removing = id; ctx.refresh(); setTimeout(() => { if (removing === id) { removing = ""; ctx.refresh(); } }, 4000); return true; }
      removing = "";
      try { await ctx.save("video-remove", {id}); ctx.refresh(); } catch (e) { DSUI.toast(e.message, {kind: "err"}); }
      return true;
    }
    button.disabled = true;
    try {
      await ctx.save("video-status", {id, status: act});
      ctx.refresh();
      if (act === "watched") toast(tr("見た動画にしました"), "ok", {label: tr("この動画について話す"), run: () => { EnglishTalk.aboutVideo(id); ctx.go("talk"); }});
    } catch (e) { button.disabled = false; DSUI.toast(e.message, {kind: "err"}); }
    return true;
  }

  function act(action, button, ctx) {
    if (action === "find-videos") return find(ctx.state);
    if (action === "add-video") {
      const el = document.querySelector("[data-en-url]"), url = el?.value.trim() || "";
      if (!/^https:\/\//.test(url)) { el?.focus(); DSUI.toast(tr("https:// から始まる URL を貼ってください"), {kind: "warn"}); return; }
      chat(`/english この動画を見た。英会話の動画に登録して、字幕から要約と覚えたい表現を残して: ${url}`, tr("英会話: 動画のまとめ"));
    }
  }
  window.EnglishVideos = {html, click, act};
})();
