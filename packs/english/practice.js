/* 英会話の振り返りの「こう言うと自然」を練習する: 聞く・声に出して言ってみる（聞き取りと比べる）・表現帳に入れる。
 * 練習の結果は画面の中だけ（記録しない）。表現帳に入れたものは翌日から「今日の復習」に出る。 */
(() => {
  "use strict";
  const {t: tr, esc} = DSUI;
  const UI = EnglishUI;
  const {icon} = UI;
  // key: 練習中の言い直し（会話の id と番号）・heard: 聞き取れた文・result: 比べた結果
  const P = {key: "", listening: false, heard: "", result: {}};
  let rec = null, silence = 0;

  // 比べるための単語（大文字小文字・句読点を無視。I'm と I am のような縮約はそのまま）
  const words = text => String(text || "").toLowerCase().replace(/[’‘]/g, "'").match(/[a-z0-9']+/g) || [];
  const key = text => words(text).join(" ");

  // お手本の単語ごとに、言えたかを付ける（最長共通部分列で並びを合わせる）
  function compare(target, heard) {
    const shown = String(target).split(/\s+/).filter(Boolean);
    const a = shown.map(w => words(w).join("")), b = words(heard);
    const L = Array.from({length: a.length + 1}, () => new Array(b.length + 1).fill(0));
    for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--)
      L[i][j] = a[i] && a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const ok = new Array(a.length).fill(false);
    for (let i = 0, j = 0; i < a.length && j < b.length;) {
      if (a[i] && a[i] === b[j]) { ok[i] = true; i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++;
    }
    const counted = a.filter(Boolean).length || 1;
    return {score: ok.filter(Boolean).length / counted, words: shown.map((w, i) => ({w, ok: ok[i] || !a[i]}))};
  }

  // 声で言ってみるボタン（振り返りの言い直しと、表現帳の復習で使う）
  function tryButton(k, text, label = tr("言ってみる")) {
    const on = P.key === k && P.listening;
    return `<button type="button" class="btn sm ${on ? "en-try-on" : ""}" data-en-try="${esc(k)}" data-text="${esc(text)}" aria-pressed="${on}"
      ${UI.canListen ? "" : `disabled title="${esc(tr("Chrome か Edge で開くと声で練習できます"))}"`}>${icon(on ? "stop" : "mic", 13)}${on ? tr("止める") : label}</button>`;
  }
  const listening = k => P.key === k && P.listening;
  const done = k => P.result[k];
  const clear = k => { delete P.result[k]; };

  function result(k) {
    if (P.key === k && P.listening) return `<p class="en-try-live" data-en-heard="${esc(k)}" role="status"><i>${esc(P.heard || "…")}</i></p>`;
    const r = P.result[k];
    if (!r) return "";
    if (!r.heard) return `<p class="en-try-res">${tr("聞き取れませんでした。もう一度どうぞ")}</p>`;
    const great = r.score >= 0.9;
    return `<div class="en-try-res ${great ? "great" : ""}" role="status">
      <p><b>${great ? tr("ぴったり！") : tr("あと少し（{0}%）", {0: Math.round(r.score * 100)})}</b>
        ${great ? "" : `<span>${tr("色の付いた語が聞き取れませんでした")}</span>`}</p>
      ${great ? "" : `<p lang="en">${r.words.map(x => x.ok ? esc(x.w) : `<mark>${esc(x.w)}</mark>`).join(" ")}</p>`}
      <p class="en-try-heard" lang="en">${tr("聞き取り")}: ${esc(r.heard)}</p></div>`;
  }

  // 振り返りの「こう言うと自然」の1件
  function item(b, k, {state, date}) {
    const inBook = state?.phrases.some(p => key(p.en) === key(b.natural));
    const keep = b.natural.length > 160 ? "" : inBook
      ? `<span class="en-kept">${icon("check", 13)}${tr("表現帳にあります")}</span>`
      : `<button type="button" class="btn sm" data-en-keep="${esc(b.natural)}" data-ja="${esc(b.ja || "")}" data-date="${esc(date)}">${icon("plus", 13)}${tr("表現帳に入れる")}</button>`;
    return `<li data-en-try-item="${esc(k)}">
      ${b.kind && b.kind !== "other" && UI.KINDS[b.kind] ? `<span class="en-kind">${esc(tr(UI.KINDS[b.kind]))}</span>` : ""}
      ${b.said ? `<p class="said" lang="en">${esc(b.said)}</p>` : ""}
      <p class="natural" lang="en">${esc(b.natural)} <button type="button" class="en-mini" data-en-speak="${esc(b.natural)}" aria-label="${esc(tr("聞く"))}">${icon("speaker", 14)}</button></p>
      ${b.ja ? `<p class="ja">${esc(b.ja)}</p>` : ""}
      ${b.note ? `<p class="note">${esc(b.note)}</p>` : ""}
      <div class="en-try-tools">
        ${tryButton(k, b.natural)}
        ${keep}
      </div>
      ${result(k)}
    </li>`;
  }

  function stop() { clearTimeout(silence); rec?.stop(); rec = null; P.listening = false; }
  function judge(k, text, ctx) {
    stop();
    P.result[k] = {heard: P.heard, ...compare(text, P.heard)};
    ctx.refresh();
  }
  function listen(k, text, ctx) {
    stop(); UI.hush();
    Object.assign(P, {key: k, heard: "", listening: true});
    delete P.result[k];
    rec = UI.listen({
      lang: "en-US",
      onText(final, interim) {
        P.heard = `${final} ${interim}`.trim();
        const el = document.querySelector(`[data-en-heard="${CSS.escape(k)}"] i`);
        if (!el) { stop(); return; }   // 画面を移った
        el.textContent = P.heard || "…";
        clearTimeout(silence);
        if (final && !interim) silence = setTimeout(() => judge(k, text, ctx), (Number(UI.prefs().pause) || 2.5) * 1000);
      },
      onError(message) { stop(); DSUI.toast(message, {kind: "err"}); ctx.refresh(); },
      onEnd() { if (P.listening && P.key === k) judge(k, text, ctx); },
    });
    if (!rec) P.listening = false;
    ctx.refresh();
  }

  async function click(button, ctx) {
    if (button.dataset.enTry) {
      const k = button.dataset.enTry;
      if (P.listening && P.key === k) judge(k, button.dataset.text, ctx);
      else listen(k, button.dataset.text, ctx);
      return true;
    }
    if (button.dataset.enKeep) {
      button.disabled = true;
      try {
        await ctx.save("phrase-add", {en: button.dataset.enKeep, ja: button.dataset.ja || "",
          source: tr("{0} の言い直し", {0: button.dataset.date || ""})});
        ctx.refresh(); DSUI.toast(tr("表現帳に入れました。明日から復習に出ます"));
      } catch (e) { button.disabled = false; DSUI.toast(e.message, {kind: "err"}); }
      return true;
    }
    return false;
  }
  window.addEventListener("hashchange", () => { if (route() !== "english") stop(); });

  window.EnglishPractice = {item, click, compare, stop, key, tryButton, result, listening, done, clear};
})();
