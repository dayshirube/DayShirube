// A plan belongs to one user message. Never infer completion from a successful turn.
const chatSteps = (() => {
  const expanded = new WeakMap();   // user message → open/closed chosen by the user
  const started = new WeakMap();    // user message → when its plan was first seen running
  const took = new WeakMap();       // user message → how long the plan took (fixed once complete)
  const HOLD = 1600;                // a finished plan stays open this long so every check is seen
  const MARK = "【ToDo】";
  const ROW = /^\s*[-*] \[([xX >])\]\s+(.+)$/;
  const ROW_START = /^\s*(?:[-*](?: (?:\[(?:[xX >]\]?\s*)?)?)?)?$/;   // a row cut off before its label
  // Separate checklists written as text from the words around them. While a message is still arriving,
  // a checklist at its end may be unfinished, so it is held back (rows stay null) until more text follows.
  const parsed = new Map();   // finished text → what parse found: every message is asked for on each paint
  function parse(text, live = false) {
    text ||= "";
    if (!text.includes(live ? MARK[0] : MARK)) return { rows: null, rest: text };
    if (live) return separate(text, true);
    let found = parsed.get(text);
    if (!found) {
      if (parsed.size >= 400) parsed.clear();
      parsed.set(text, found = separate(text, false));
    }
    return found;
  }
  function separate(text, live) {
    const lines = text.split(/\r?\n/), kept = [];
    let rows = null, fence = "";
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i], mark = line.match(/^\s*(`{3,}|~{3,})/)?.[1];
      if (mark) fence = !fence ? mark : mark[0] === fence[0] && mark.length >= fence.length ? "" : fence;
      const title = line.trim();
      if (!fence && live && i === lines.length - 1 && title && MARK.startsWith(title)) break;
      if (fence || title !== MARK) { kept.push(line); continue; }
      const found = [];
      let j = i + 1;
      for (; j < lines.length; j++) {
        const match = lines[j].match(ROW);
        if (!match && lines[j].trim()) break;
        if (match) found.push({ label: match[2], state: match[1] === " " ? "pending" : match[1] === ">" ? "in_progress" : "completed" });
      }
      if (live && (j >= lines.length || (j === lines.length - 1 && ROW_START.test(lines[j])))) break;
      if (!found.length || found.length > 100) { kept.push(line); continue; }
      rows = found;
      kept.push("");
      i = j - 1;
    }
    return { rows, rest: kept.join("\n").trim() };
  }
  const strip = (text, live) => parse(text, live).rest;
  const draft = m => m.role === "assistant" && !!m.live && !!m.text?.trim() && !strip(m.text, true) && !read(m);
  function read(m) {
    if (m.role === "steps") return m.steps;
    return m.role === "assistant" ? parse(m.text, !!m.live).rows : null;
  }
  function latest(msgs) {
    for (let i = msgs.length - 1; i >= 0 && msgs[i].role !== "user"; --i) {
      const rows = read(msgs[i]);
      if (rows) return rows;
    }
    return [];
  }
  // The AI listed its steps once, never reported on them, and went on to reply: where it stopped is unknown.
  function untracked(msgs) {
    const posts = msgs.filter(read);
    return posts.length === 1 && !read(posts[0]).some(s => s.state === "completed")
      && msgs.slice(msgs.indexOf(posts[0]) + 1).some(m => m.role === "assistant" && strip(m.text));
  }
  // Only the first "in_progress" row is current; any later one is shown as still to do.
  function normalize(rows) {
    let seen = false;
    return rows.map(s => {
      if (s.state !== "in_progress") return s;
      if (seen) return { ...s, state: "pending" };
      seen = true;
      return s;
    });
  }
  function card(rows, running, user, index, unknown = false) {
    if (!rows.length) return "";
    rows = normalize(rows);
    const done = rows.filter(s => s.state === "completed").length;
    const complete = done === rows.length;
    const active = running && !complete;
    unknown &&= !running && !complete;
    const stopped = !running && !complete && !unknown;   // the reply ended with steps left
    if (user && active && !started.has(user)) started.set(user, Date.now());
    if (user && complete && started.has(user) && !took.has(user)) took.set(user, Date.now() - started.get(user));
    const time = user && took.has(user) ? chatElapsed(took.get(user)) : "";
    const count = complete ? tr("{total}件 完了", { total: rows.length }) + (time ? ` · ${time}` : "")
      : unknown ? tr("進み具合の記録なし")
      : stopped ? tr("途中で終了 {done}/{total}", { done, total: rows.length })
      : tr("{done}/{total} 完了", { done, total: rows.length });
    const list = rows.map(s => {
      const finished = s.state === "completed";
      const current = active && s.state === "in_progress", halted = stopped && s.state === "in_progress";
      const label = finished ? tr("完了") : current ? tr("実行中") : halted ? tr("ここで停止") : unknown ? tr("進み具合の記録なし") : tr("未完了");
      return `<li class="${finished ? "finished" : current ? "current" : halted ? "halted" : ""}" data-state="${finished ? "done" : "todo"}">
        <span class="cs-dot" role="img" aria-label="${esc(label)}">${finished ? I.check : ""}</span>
        <span class="cs-label">${esc(s.label)}</span>${halted ? `<small>${esc(label)}</small>` : ""}</li>`;
    }).join("");
    const head = `<span class="cs-title">${complete ? I.check : I.list}ToDo</span>
      <span class="cs-track" aria-hidden="true">${rows.map(s => `<i class="${s.state === "completed" ? "filled" : active && s.state === "in_progress" ? "now" : ""}"></i>`).join("")}</span>
      <span class="cs-count">${esc(count)}</span>`;
    const body = `<ol>${list}</ol>`;
    const open = user && (expanded.get(user) ?? !(complete || unknown));
    const state = complete ? " complete" : stopped ? " stopped" : active ? " active" : "";
    return `<div class="chat-steps${state}"${user ? ` data-steps-key="${index}"` : ""}>${user ?
      `<details data-steps-user="${index}"${open ? " open" : ""}><summary>${head}${I.chevronUp}</summary>${body}</details>` :
      `<div class="cs-head">${head}</div>${body}`}</div>`;
  }

  // The log is repainted from HTML strings, so changes are found by comparing the cards before and after a paint.
  const snapshotOf = el => ({
    done: [...el.querySelectorAll("li")].map(li => li.dataset.state === "done"),
    complete: el.classList.contains("complete"),
    count: el.querySelector(".cs-count")?.textContent || "",
  });
  function capture(log) {
    const out = new Map();
    log?.querySelectorAll(".chat-steps[data-steps-key]").forEach(el => out.set(el.dataset.stepsKey, snapshotOf(el)));
    return out;
  }
  function animate(log, before) {
    if (!log || !before?.size) return;
    log.querySelectorAll(".chat-steps[data-steps-key]").forEach(el => {
      const was = before.get(el.dataset.stepsKey);
      if (!was) return;
      const now = snapshotOf(el);
      if (now.done.length !== was.done.length) return;   // the plan was rewritten: no per-step motion
      const items = el.querySelectorAll("li"), pips = el.querySelectorAll(".cs-track i");
      now.done.forEach((d, k) => { if (d && !was.done[k]) { items[k]?.classList.add("just-done"); pips[k]?.classList.add("just-filled"); } });
      const count = el.querySelector(".cs-count");
      if (count && was.count && was.count !== now.count && typeof motionRoll === "function" && count.firstChild) motionRoll(count.firstChild, was.count);
      if (now.complete && !was.complete) finish(el);
    });
  }
  // A plan that has just been completed shows all its checks, then folds away.
  function finish(el) {
    el.classList.add("just-complete");
    const d = el.querySelector("details[data-steps-user]");
    const user = d && userOf(d);
    if (!d || !user || expanded.has(user)) return;
    d.open = true;
    setTimeout(() => {
      if (!d.isConnected || !d.open || expanded.has(user)) return;
      const s = d.querySelector(":scope > summary");
      if (MOTION_REDUCE.matches || !d.animate || !s) { d.open = false; return; }
      d.style.overflow = "clip";
      const a = d.animate({ height: [`${d.getBoundingClientRect().height}px`, `${s.getBoundingClientRect().height}px`] },
        { duration: 340, easing: "cubic-bezier(.2, .8, .2, 1)" });
      a.onfinish = () => { d.open = false; d.style.overflow = ""; };
      a.oncancel = () => { d.style.overflow = ""; };
    }, HOLD);
  }
  const userOf = d => CH.panes[d.closest(".chat-log")?.dataset.pane]?.msgs?.[d.dataset.stepsUser];

  document.addEventListener("click", e => {
    const d = e.target.closest?.("details[data-steps-user] > summary")?.parentElement;
    if (!d) return;
    const user = userOf(d);
    if (user) expanded.set(user, !d.open);
  }, true);
  return { read, parse, strip, latest, untracked, card, draft, capture, animate };
})();
