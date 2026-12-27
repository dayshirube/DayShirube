/* 完了した1往復を、依頼と返事を一緒に読んで処理する。 */
(() => {
const { t: tr, esc } = DSUI;   // 訳・エスケープ・知らせは部品（DSUI）を通す。ほかのファイルが使うものだけ window に出す

// 同じ作業フォルダで動いている別の仕事。同時に書き換えると片方の変更が失われる。
const sessionSameFolder = (desk, cwd, sid) => cwd ? desk.runs.filter(r => r.cwd === cwd && (!sid || r.id !== sid)) : [];
const SESSION_KINDS = { question: "質問", failed: "失敗", report: "結果の報告" };
// アイコンだけのボタン。名前と説明はマウスを乗せるとすぐ出し（本体の data-tip）、読み上げにも付ける。
const SESSION_END_TIP = "今動いている分の返事も判断待ちに出しません。また話しかけると戻ります";
const sessionIconBtn = (attrs, label, desc, icon, size = "") => DSUI.iconButton(icon, tr(label), { attrs, tip: tr(label) + "|" + tr(desc), kind: attrs.includes("data-sq-main") ? "primary" : "ghost" });

function sessionReviewDesk(desk, patch, agentName) {
  let queue = { count: 0, head: null, next: null, reports: 0, old: 0 }, olderIds = null;
  let older = null, reviewingOlder = false, revision = 0, busy = false, error = "";
  let savedFormat = null;
  const brief = sessionBrief(desk, agentName, patch);
  const root = "[data-sq-card]";
  const head = () => older || queue.head;
  const olderRows = () => [...CH.unread].filter(id => olderIds === null || olderIds.has(id))
    .map(id => desk.sessions.get(id)).filter(s => s && !desk.runs.some(run => run.id === s.id))
    .sort((a, b) => (Date.parse(a.updated) || 0) - (Date.parse(b.updated) || 0));
  // 前日までに届いた、以前の未読の返事。「前日までをまとめて確認」で一緒に片付ける。
  const olderBeforeToday = () => olderRows().filter(s => (Date.parse(s.updated) || 0) < new Date().setHours(0, 0, 0, 0));

  function shell(actions) {
    return `<section class="sd-queue" aria-labelledby="sq-label"><header class="sq-bar">
      <div class="sq-heading"><h2 id="sq-label" tabindex="-1">${tr("判断待ち")}</h2><span data-sq-count role="status"></span></div>
      <div class="sq-controls"><div data-sq-bulk></div>${actions}</div>
    </header><div data-sq-blocked></div><div data-sb></div><div data-sq-card></div><div data-sq-next></div></section>`;
  }

  function receive(value) {
    const first = value.head;
    if (first?.job !== queue.head?.job) error = "";
    queue = { ...value, head: first?.job && first.job === queue.head?.job ? { ...queue.head, ...first } : first };
  }

  function query(params) {
    params.set("brief", "1");
    params.set("review", queue.head?.job || "first");
    for (const id of [...CH.unread].slice(0, 100)) params.append("unread", id);
    return revision;
  }

  function sync(data, at) {
    if (at !== revision || busy) return;
    brief.receive(data.brief);
    if (data.review) receive(data.review);
    olderIds = data.review ? new Set(data.older_unread || []) : null;
  }

  // 許可された本文の要素とリンクだけを使う。元のチャットの操作ボタンはここに持ち込まない。
  function markdown(text, cwd) {
    const tpl = document.createElement("template");
    tpl.innerHTML = DOMPurify.sanitize(marked.parse(text), { ALLOWED_TAGS: ["p", "strong", "em", "del", "br",
      "ul", "ol", "li", "blockquote", "h1", "h2", "h3", "h4", "code", "pre", "a", "img", "table", "thead", "tbody", "tr", "th", "td"],
      ALLOWED_ATTR: ["href", "src", "alt"], ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false });
    for (const img of tpl.content.querySelectorAll("img")) {
      const label = img.alt || tr("画像");
      const src = img.getAttribute("src");
      if (img.parentElement?.closest("a") || !src || (!/^https?:\/\//i.test(src) && !chatLocalFile(src, cwd))) { img.replaceWith(label); continue; }
      const a = document.createElement("a");
      a.setAttribute("href", src);
      a.textContent = label;
      img.replaceWith(a);
    }
    for (const a of tpl.content.querySelectorAll("a[href]")) {
      const href = a.getAttribute("href");
      const file = !href.startsWith("#") && chatLocalFile(href, cwd);
      const path = file && file.path.replace(/:\d+$/, "");
      if (path && CHAT_DOC_RE.test(path)) {
        const b = document.createElement("button");
        b.type = "button"; b.className = "chat-source"; b.dataset.doc = path; b.textContent = a.textContent;
        if (file.hash) b.dataset.hash = safeDecode(file.hash.slice(1));
        a.replaceWith(b);
        continue;
      }
      chatSourceLink(a, cwd);
      if (a.parentNode) { a.target = "_blank"; a.rel = "noopener noreferrer"; }
    }
    return tpl.innerHTML;
  }

  function format(item) {
    if (savedFormat?.job === item.job && savedFormat.result === item.result && savedFormat.outcome === item.outcome && savedFormat.cwd === item.cwd) return savedFormat;
    const text = (item.result || "").replace(/\r\n/g, "\n").trim();
    let body = text, ask = "", opts = [];
    const last = marked.lexer(text).filter(t => t.type !== "space").at(-1);
    if (last?.type === "code" && last.lang === "choices") {
      const choice = chatChoicesParse(last.text);
      if (choice.opts.length >= 2 && choice.opts.length <= 5) {
        ask = choice.ask || tr("どれにしますか？");
        opts = choice.opts;
        body = text.slice(0, text.lastIndexOf(last.raw)).trim();
      }
    } else if (last?.type === "paragraph" && last.text.length <= 220 && !last.text.includes("\n") && /[?？]$/.test(last.text.trim())) {
      ask = last.text.trim().split(/(?<=[。！？])\s*|(?<=\.)\s+/).filter(Boolean).at(-1);
      body = text.slice(0, text.lastIndexOf(ask)).trim();
    }
    let html = "";
    if (body.length > 630) {
      const breaks = [...body.slice(0, 530).matchAll(/\n\n|[。！？]\s*/g)];
      const end = breaks.filter(m => m.index >= 150).at(-1);
      const cut = end ? end.index + end[0].length : 440;
      html = `<div class="sq-long"><div class="sq-short">${markdown(body.slice(0, cut) + "…", item.cwd)}</div>
        <details data-sq-expand="result"><summary>${tr("返事の全文を見る")}</summary>${markdown(body, item.cwd)}</details></div>`;
    } else if (body) {
      html = markdown(body, item.cwd);
    } else if (!ask) {
      html = esc(tr(item.outcome === "interrupted" ? "作業は途中で停止しました。" : "文章の返事はありません。成果物は元の会話で確認できます。"));
    }
    savedFormat = {job:item.job, result:item.result, outcome:item.outcome, cwd:item.cwd, html, ask, opts};
    return savedFormat;
  }

  // この往復で変えたファイルと、最後に走らせたテストの結果。開ける資料は右側で開く。
  function workHtml(work, cwd) {
    if (!work) return "";
    const file = f => {
      const path = f.path.startsWith("/") ? f.path : (cwd || "").replace(/\/$/, "") + "/" + f.path;
      const name = CHAT_DOC_RE.test(path) ? `<button type="button" class="chat-source" data-doc="${esc(path)}">${esc(f.path)}</button>` : `<code>${esc(f.path)}</code>`;
      const lines = f.add || f.del ? `<span class="sq-diff"><ins>+${f.add}</ins> <del>−${f.del}</del></span>` : "";
      return `<li>${name}${lines}</li>`;
    };
    const more = work.file_count - work.files.length;
    const files = work.file_count ? `<details class="sq-files" data-sq-expand="files"${work.file_count <= 3 ? " open" : ""}><summary>${esc(tr("変更したファイル {count}件", { count: work.file_count }))}${work.add || work.del ? ` <span class="sq-diff"><ins>+${work.add}</ins> <del>−${work.del}</del></span>` : ""}</summary>
      <ul>${work.files.map(file).join("")}${more > 0 ? `<li class="sq-more">${esc(tr("ほか{count}件", { count: more }))}</li>` : ""}</ul></details>` : "";
    const tests = work.tests?.length ? `<ul class="sq-tests">${work.tests.map(t => `<li class="${t.ok ? "ok" : "ng"}"><b>${esc(tr(t.ok ? "テスト成功" : "テスト失敗"))}</b><code>${esc(t.cmd)}</code></li>`).join("")}</ul>` : "";
    const commit = work.commit ? `<div>${esc(tr("コミットしました（{0}）", { 0: work.commit }))}</div>` : "";
    const origin = work.origin ? `<details data-sq-expand="origin"><summary>${tr("追加の依頼の前の報告")}</summary>
      <div class="sq-request">${esc(work.origin.request)}</div>${markdown(work.origin.result, cwd)}</details>` : "";
    return `<div class="sq-work">${origin}${files}${tests}${commit}</div>`;
  }

  function requestHtml(request) {
    if (!request) return esc(tr("依頼の本文は元の会話で確認できます。"));
    if (request.length <= 220) return esc(request);
    return `<div class="sq-long"><span class="sq-short">${esc(request.slice(0, 180))}…</span><details data-sq-expand="request"><summary>${tr("依頼の全文を見る")}</summary>${esc(request)}</details></div>`;
  }

  function card(item) {
    const id = esc(item.job), sid = item.session;
    const title = desk.sessions.get(sid)?.title || item.title || tr("名前のない会話");
    const folder = item.cwd && chatGroupOf(item.cwd).label;
    const at = item.arrived && new Date(item.arrived);
    const when = at && Number.isFinite(+at) ? at.toLocaleString(DSUI.locale(), { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
    const info = [folder, item.agent && agentName(item.agent), when && tr("{time} 到着", { time: when })].filter(Boolean);
    const summary = brief.find(item.job);
    const state = summary?.state;
    const kind = SESSION_KINDS[item.kind] ? `<span class="sq-kind sq-${esc(item.kind)}">${tr(state === "failed" ? "失敗" : state === "optional" ? "任意の提案" : SESSION_KINDS[item.kind])}</span>` : "";
    // 下の操作はアイコンだけ。名前はマウスを乗せると出し、読み上げにも付ける。
    const open = sid ? sessionIconBtn(`data-sd-open="${esc(sid)}" data-sq-talk`, "この件で話す", "この会話を小窓で開きます", I.chat) : "";
    const close = sid ? sessionIconBtn(`data-sq-act="close" data-job="${id}"`, "この会話は終わり", SESSION_END_TIP, I.archive) : "";
    if (item.loading || item.failed) return `<h3>${esc(title)}</h3>${item.loading ? DSUI.loading("lines") : `<p>${tr("履歴を読めませんでした")}</p>`}
      ${item.failed ? `<div class="sq-actions"><button type="button" class="btn sm" data-sq-retry>${tr("再試行")}</button>${open}</div>` : ""}`;
    const result = format(item);
    const purpose = item.purpose && !item.request?.startsWith(item.purpose.replace(/…$/, ""));
    const canReply = item.can_reply && !desk.runs.some(r => r.id === sid) && !desk.sessions.get(sid)?.running;
    const failed = item.outcome === "failed" || item.kind === "failed" || state === "failed";
    const ask = result.ask && canReply;
    const question = result.ask ? `<div class="sq-question"><b>${tr("AIからの質問")}</b><div>${markdown(result.ask, item.cwd)}</div>
      ${result.opts.length ? `<div class="sq-options">${result.opts.map(o => canReply
        ? `<button type="button" class="btn" data-sq-act="reply" data-job="${id}" data-sq-option="${esc(o)}">${esc(o)}</button>`
        : `<span>${esc(o)}</span>`).join("")}</div>${canReply ? `<small>${tr("選ぶと元の会話に返信し、次に進みます。")}</small>` : ""}` : ""}</div>` : "";
    // 自由に答える質問は、入力欄を最初から開いておく。
    // 直し・返事はカードの中の1行で返す。Enter で送って次へ（Shift+Enter で改行）。
    const reply = canReply ? `<div class="sq-compose"><textarea rows="1" data-sq-message aria-label="${tr("元の会話への返事")}"
        placeholder="${esc(tr(failed || !result.ask ? "直してほしいことを書いて Enter" : "返事を書いて Enter"))}"></textarea>
      ${sessionIconBtn(`data-sq-act="reply" data-job="${id}"`, "返信して次へ", "元の会話に送り、次の返事を開きます", I.send)}</div>` : "";
    // AI が選択肢を付けなかった報告・失敗には、よく返す一手をボタンで出す（返事の中身からの推測なので控えめに）。
    let quick = [];
    if (canReply && !result.ask) {
      if (failed) quick = ["もう一度やって", "原因を調べて"];
      else if (item.work?.development || item.work?.file_count) quick = ["画面で確かめて", "もっと詳しく"];
      else quick = ["それで進めて", "もっと詳しく"];
    }
    const quickHtml = quick.length ? `<div class="sq-options sq-quick">${quick.map(o => `<button type="button" class="btn" data-sq-act="reply" data-job="${id}" data-sq-option="${esc(tr(o))}">${esc(tr(o))}</button>`).join("")}
</div>` : "";
    // このカードで本人がすること。いちばん上に1行で出し、その操作だけを文字付きのボタンにする。
    const todo = failed ? "失敗しました。会話を開いて、やり直すか相談してください。"
      : state === "optional" && ask ? "任意の提案"
      : ask ? (result.opts.length ? "AIが判断を待っています。選んで返してください。" : "AIが返事を待っています。返事を書いて返してください。")
      : result.ask ? "この会話でAIが作業中です。終わると新しい返事がここに出ます。"
      : quick.length ? "結果を読んで、次の一手を選んでください。" : "結果を読んで、問題なければ確認して次へ進んでください。";
    // 主な操作はアイコンのまま色で示す（報告は確認、失敗は話す）。
    const seen = sessionIconBtn(`data-sq-act="seen" data-job="${id}"${ask || failed || quick.length ? "" : " data-sq-main"}`, ask ? "確認のみで次へ" : "確認して次へ", ask ? "返信せずに次の返事を開きます" : "次の返事を開きます", I.check);
    const talk = failed && sid ? sessionIconBtn(`data-sd-open="${esc(sid)}" data-sq-talk data-sq-main`, "この件で話す", "この会話を小窓で開きます", I.chat) : open;
    const earlier = item.earlier ? `<span class="sq-earlier">${esc(tr("同じ会話の以前の返事 {count}件はまとめました", { count: item.earlier }))}</span>` : "";
    return `<div class="sq-meta">${kind}${info.map(esc).join(" · ")}${earlier}</div><h3 data-sq-title tabindex="-1">${esc(title)}</h3>
      <p class="sq-todo${failed ? " ng" : ask ? " ask" : ""}">${esc(tr(todo))}</p>
      ${brief.warningHtml(summary?.conflict)}${summary ? sessionFollow.controls(summary, null) : ""}
      <div class="sq-context"><section>${purpose ? `<h4>${tr("最初の依頼")}</h4><div class="sq-purpose">${esc(item.purpose)}</div>` : ""}
      ${item.work?.follow_reason ? `<h4>${tr("秘書が選んだ理由")}</h4><div class="sq-purpose">${esc(item.work.follow_reason)}</div>` : ""}
      <h4>${tr(item.work?.follow_reason ? "秘書からの依頼" : purpose ? "今回頼んだこと" : "頼んだこと")}</h4><div class="sq-request">${requestHtml(item.request)}</div></section>
      <section><h4>${tr(item.outcome === "failed" ? "実行時のエラー" : item.outcome === "interrupted" ? "停止した作業" : "届いた結果")}</h4>
      <div class="sq-body">${result.html}</div>${workHtml(item.work, item.cwd)}${question}${quickHtml}
      ${canReply ? sessionFollow.suggestion(item, summary, result) : ""}${reply}</section></div>
      <div class="sq-actions">${failed ? talk + seen : seen + open}
      <span data-sq-later></span>${close}</div>`;
  }

  function startOlder(row) {
    if (!row) return;
    const item = older = { job: "old-" + row.id, session: row.id, title: row.title, agent: row.agent, cwd: row.cwd, arrived: row.updated, loading: true };
    paint();
    apiGet("/api/chat?session=" + encodeURIComponent(row.id)).then(({ history }) => {
      if (older !== item) return;
      const turn = history.findLastIndex(m => m.role === "user");
      const last = history.slice(turn + 1).findLast(m => ["assistant", "error"].includes(m.role) && m.text?.trim());
      Object.assign(item, { purpose: history.find(m => m.role === "user")?.text?.slice(0, 360),
        request: history[turn]?.text || row.title, result: last?.text, outcome: last?.role === "error" ? "failed" : "done" });
    }).catch(() => { item.failed = true; }).finally(() => { item.loading = false; paint(); });
  }

  // 人の操作を待って止まっている仕事。返事の確認より先に片付ける。
  function blocked() {
    const rows = desk.runs.filter(r => r.id && (r.approvals || r.stalled));
    if (!rows.length) return "";
    return `<ul class="sq-blocked">${rows.map(r => {
      const title = desk.sessions.get(r.id)?.title || r.title || tr("名前のない会話");
      const label = r.approvals ? tr("承認待ち") : tr("{min}分動きなし", { min: Math.floor(r.stalled / 60) });
      return `<li class="${r.approvals ? "sq-approval" : "sq-stalled"}"><b>${esc(label)}</b><span>${esc(title)}</span>
        <button type="button" class="btn sm" data-sd-open="${esc(r.id)}" data-sd-key="blocked-${esc(r.id)}">${tr(r.approvals ? "承認を確認" : "様子を見る")}</button></li>`;
    }).join("")}</ul>`;
  }

  function paint() {
    const host = $(root);
    if (!host) return;
    patch("[data-sq-blocked]", blocked());
    brief.paint();
    const oldCount = (queue.old || 0) + olderBeforeToday().length;
    patch("[data-sq-bulk]", (queue.reports >= 2 && !older ? `<button type="button" class="btn sm" data-sq-reports>${I.check}${esc(tr("報告{count}件をまとめて確認", { count: queue.reports }))}</button>` : "")
      + (oldCount >= 2 ? ` <button type="button" class="btn sm" data-sq-old>${I.check}${esc(tr("前日までの{count}件をまとめて確認", { count: oldCount }))}</button>` : ""));
    if (older && !CH.unread.has(older.session)) older = null;
    const previous = olderRows();
    if (reviewingOlder && !older && !queue.head && previous.length) { startOlder(previous[0]); return; }
    const item = head(), count = queue.count + previous.length;
    patch("[data-sq-count]", desk.synced ? esc(tr("{count}件", { count })) : "—");
    if (item) {
      const same = host.dataset.job === item.job;
      const expanded = same ? [...host.querySelectorAll("details[open]")].map(el => el.dataset.sqExpand) : [];
      const draft = same && host.querySelector("[data-sq-message]")?.value;
      host.dataset.job = item.job;
      patch(root, card(item));
      for (const key of expanded) host.querySelector(`[data-sq-expand="${key}"]`)?.setAttribute("open", "");
      const input = host.querySelector("[data-sq-message]");
      if (draft && input && input.value !== draft) input.value = draft;
      patch("[data-sq-later]", !older && queue.count > 1 ? sessionIconBtn(`data-sq-act="later" data-job="${esc(item.job)}"`, "あとで見る", "この返事を最後に回します", I.clock) : "");
    } else {
      reviewingOlder = false;
      delete host.dataset.job;
      patch(root, previous.length ? `<button type="button" class="btn" data-sq-older>${tr("以前の未読の返事を確認")}</button>` :
        (!desk.synced ? DSUI.loading("lines") : DSUI.empty({ body: tr("判断待ちはありません。返事が届くとここに出ます。"), icon: "check" })));
    }
    const next = older ? (queue.head?.title || previous.find(s => s.id !== older.session)?.title) : queue.next || (item && previous[0]?.title);
    patch("[data-sq-next]", (error ? `<span role="alert">${esc(error)}</span>` : "") + (next ? `<span>${esc(tr("次に確認　{title}", { title: next }))}</span>` : ""));
    for (const button of host.querySelectorAll("[data-sq-act]")) button.disabled = busy;
  }

  async function submit(item, action, message, targeted = false, chat) {
    if (busy) throw Error(tr("処理中です。少し待ってからもう一度お試しください。"));
    busy = true;
    error = "";
    revision++;
    paint();
    try {
      let readSession, response;
      if (action === "reports" || action === "old" || action === "close") {
        const stale = action === "old" ? olderBeforeToday().map(s => s.id) : [];
        response = await api("/api/ai-sessions/review", { action, job: "", ...(action === "close" ? { session: item.session } : {}) });
        if (action === "close" && item === older) older = null;
        receive(response);
        for (const sid of [...(response.read_sessions || []), ...stale]) CH.unread.delete(sid);
        if (action === "old" && older && stale.includes(older.session)) older = null;
        chatSaveUnread();
      } else if (item === older) {
        readSession = item.session;
        older = null;
      } else {
        response = await api("/api/ai-sessions/review", { action, job: item.job, ...(targeted ? {session: item.session} : {}), ...(action === "reply" ? { message, chat } : {}) });
        receive(response);
        readSession = response.read_session;
      }
      if (response) brief.clearAfter(response);
      if (readSession) {
        CH.unread.delete(readSession);
        chatSaveUnread();
      }
      return response;
    } finally {
      busy = false;
      revision++;
      paint();
    }
  }

  async function act(button) {
    const item = head(), action = button.dataset.sqAct;
    if (busy || !item || button.dataset.job !== item.job) return;
    const message = (button.dataset.sqOption ?? $(root).querySelector("[data-sq-message]")?.value ?? "").trim();
    if (action === "reply" && !message) { $(root).querySelector("[data-sq-message]")?.focus(); return; }
    try {
      await submit(item, action, message);
      $(root)?.querySelector("[data-sq-title]")?.focus({ preventScroll: true });
    } catch (ex) { error = ex.message; paint(); }
  }
  // 1行の返事は Enter で送る。変換中の Enter と Shift+Enter（改行）は送らない。
  document.addEventListener("keydown", e => {
    if (e.key !== "Enter" || e.shiftKey || e.isComposing || e.keyCode === 229 || !e.target.matches?.("[data-sq-message]")) return;
    const send = e.target.closest(".sq-compose")?.querySelector('[data-sq-act="reply"]');
    if (!send) return;
    e.preventDefault();
    act(send);
  });
  function click(button) {
    if (button.hasAttribute("data-sf-insert")) { sessionFollow.insert(button); return true; }
    if (brief.click(button)) return true;
    if (button.hasAttribute("data-sq-act")) { act(button); return true; }
    if (button.hasAttribute("data-sq-reports")) {
      submit(null, "reports").catch(ex => { error = ex.message; paint(); });
      return true;
    }
    if (button.hasAttribute("data-sq-old")) {
      // 質問・失敗も含むので、押す前に確かめる。
      DSUI.confirm(tr("前日までに届いた返事をまとめて確認済みにしますか？"), { body: tr("質問と失敗も含みます。今日届いた返事は残ります。"), ok: tr("まとめて確認") })
        .then(ok => ok && submit(null, "old")).catch(ex => { error = ex.message; paint(); });
      return true;
    }
    if (button.hasAttribute("data-sq-older") || button.hasAttribute("data-sq-retry")) {
      reviewingOlder = true;
      startOlder(desk.sessions.get(older?.session) || olderRows()[0]);
      return true;
    }
    return false;
  }
  return { shell, query, sync, paint, click, submit, head,
    count: () => queue.count + olderRows().length };
}

Object.assign(window, { sessionReviewDesk, sessionSameFolder, sessionIconBtn, SESSION_END_TIP });
})();
