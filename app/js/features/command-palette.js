/* Ctrl/⌘+K: find a screen, an action, a task, a conversation or a button on this screen by name, and open it.
 * Each row shows its own key, so the keys are learned while using it. */
"use strict";

const commandPalette = (() => {
  const RECENT = "focus-cmdk-recent";
  const recent = () => { try { return JSON.parse(localStorage.getItem(RECENT) || "[]").filter((x) => typeof x === "string"); } catch { return []; } };
  // Full-width letters, case and katakana do not matter
  const fold = (s) => String(s ?? "").normalize("NFKC").toLowerCase().replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
  const mac = /^mac/i.test(navigator.userAgentData?.platform || navigator.platform);
  const alt = mac ? "⌥" : "Alt+";

  function screens() {
    const keyOf = Object.fromEntries(NAV_KEY_LIST.map(([k, r]) => [r, k]));
    const off = packOffRoutes();
    const out = [];
    for (const a of $$("#nav a[data-route]")) {
      if (a.hidden) continue;
      const r = a.dataset.route, name = a.querySelector("span")?.textContent.trim() || r;
      out.push({ id: "go:" + r, icon: a.querySelector("svg")?.outerHTML, label: name, words: r, key: keyOf[r], run: () => { location.hash = "#/" + navTarget(r); } });
      for (const [sub, label] of NAV_SUBS[r] || []) {
        if (sub === r || off.has(sub) || !subShown(sub)) continue;
        out.push({ id: "go:" + sub, icon: a.querySelector("svg")?.outerHTML, label: `${name} › ${tr(label)}`, words: sub, key: keyOf[sub], run: () => { location.hash = "#/" + sub; } });
      }
    }
    out.push({ id: "go:settings", icon: I.gear || $("#settingsBtn svg")?.outerHTML, label: tr("設定"), words: "settings", run: () => { location.hash = "#/settings"; } });
    return out;
  }

  function actions() {
    const click = (sel) => () => $(sel)?.click();
    return [
      { id: "do:chat", icon: I.chat, label: tr("新しい会話"), words: "new chat ai", key: alt + "N", run: () => keyActions.newChat() },
      { id: "do:task", icon: I.plus, label: tr("タスクを追加"), words: "new task add", key: "n", run: () => (EDIT ? addTask() : editOffToast()) },
      { id: "do:voice", icon: I.mic, label: tr("音声入力"), words: "voice mic", key: "m", run: () => voiceKey() },
      { id: "do:search", icon: I.search, label: tr("検索"), words: "search find", key: "/", run: () => $("#search").focus() },
      { id: "do:notify", icon: $("#notifyBtn svg")?.outerHTML, label: tr("通知"), words: "notifications", run: click("#notifyBtn") },
      { id: "do:edit", icon: $("#editBtn svg")?.outerHTML, label: tr("画面での編集"), words: "edit mode", key: "Shift+E", run: () => { if (SERVED) toggleEdit(); } },
      { id: "do:theme", icon: $("#themeBtn .moon")?.outerHTML, label: tr("テーマ切替"), words: "dark light theme", run: click("#themeBtn") },
      { id: "do:columns", icon: $("[data-screen-columns-open] svg")?.outerHTML, label: tr("画面を並べる"), words: "columns split", run: click("[data-screen-columns-open]") },
      { id: "do:tour", icon: I.spark, label: tr("この画面の説明"), words: "tour help", run: () => tourReplay() },
      { id: "do:keys", icon: I.info, label: tr("ショートカットキーの一覧"), words: "shortcuts keyboard help", key: "?", run: () => showKeys() },
    ];
  }

  // Buttons of the screen behind, by the name they show. Answers that let the AI act stay out: those are pressed on their card.
  function buttons(targets) {
    const seen = new Set();
    return targets.flatMap(({ el }) => {
      if (!el.closest("#view, #drawer") || !el.matches('button, a[href], [role="button"], [role="tab"], summary') || el.matches("[data-chat-approve], [data-chat-open]")) return [];
      const label = (el.innerText || el.getAttribute("aria-label") || el.title || "").replace(/\s+/g, " ").trim().slice(0, 80);
      if (!label || seen.has(label)) return [];
      seen.add(label);
      return [{ id: "", icon: I.target, label, words: "", run: () => keyHints.press(el) }];
    });
  }

  function groups(q, base) {
    const words = fold(q).split(/\s+/).filter(Boolean);
    if (!words.length) {
      const all = [...base.actions, ...base.screens];
      const last = recent().map((id) => all.find((x) => x.id === id)).filter(Boolean).slice(0, 5);
      const rest = (xs) => xs.filter((x) => !last.includes(x));
      return [[tr("最近使ったもの"), last], [tr("操作"), rest(base.actions)], [tr("画面"), rest(base.screens)]];
    }
    const has = (text) => { const t = fold(text); return words.every((w) => t.includes(w)); };
    const hit = (xs) => xs.filter((x) => has(`${x.label} ${x.words}`))
      .sort((a, b) => fold(b.label).startsWith(words[0]) - fold(a.label).startsWith(words[0]));
    const closed = (t) => t.status === "done" || t.status === "dropped";
    const tasks = TASKS.filter((t) => has(`${t.id} ${t.title} ${t.project.name}`)).sort((a, b) => closed(a) - closed(b)).slice(0, 8)
      .map((t) => ({ icon: I.check, label: `${t.id} ${t.title}`, sub: tr(STATUS[t.status]), run: () => openTask(t.id) }));
    const chats = (CH.list || []).filter((x) => has(x.title)).slice(0, 6)
      .map((x) => ({ icon: I.chat, label: x.title, run: () => keyActions.openChat(x.id) }));
    return [[tr("画面"), hit(base.screens).slice(0, 8)], [tr("操作"), hit(base.actions)], [tr("この画面のボタン"), hit(base.buttons).slice(0, 6)],
      [tr("タスク"), tasks], [tr("会話"), chats],
      ["", q.trim().length > 1 ? [{ icon: I.search, label: tr("「{0}」をメモや資料からも探す", { 0: q.trim() }), run: () => searchAll(q) }] : []]];
  }

  function open() {
    if ($("#cmdk")) return;
    const back = document.activeElement;
    const base = { screens: screens(), actions: actions(), buttons: buttons(keyHints.collect()) };
    const dlg = document.createElement("dialog");
    dlg.id = "cmdk"; dlg.className = "ask cmdk";
    dlg.setAttribute("aria-label", tr("操作を探す"));
    dlg.innerHTML = `<div class="cmdk-in">${I.search || ""}<input type="text" role="combobox" aria-expanded="true" aria-controls="cmdkList" aria-autocomplete="list" autocomplete="off" spellcheck="false" placeholder="${esc(tr("画面・操作・タスク・会話の名前"))}" aria-label="${esc(tr("操作を探す"))}"><kbd>Esc</kbd></div><div class="cmdk-list" id="cmdkList" role="listbox"></div>`;
    document.body.append(dlg);
    const input = $("input", dlg), list = $(".cmdk-list", dlg);
    let rows = [], at = 0;
    const mark = (i) => {
      at = Math.max(0, Math.min(rows.length - 1, i));
      $$(".cmdk-row", list).forEach((el, n) => { el.classList.toggle("on", n === at); el.setAttribute("aria-selected", String(n === at)); });
      const el = $(".cmdk-row.on", list);
      if (el) { input.setAttribute("aria-activedescendant", el.id); el.scrollIntoView({ block: "nearest" }); } else input.removeAttribute("aria-activedescendant");
      if (at === 0) list.scrollTop = 0;
    };
    const draw = () => {
      rows = [];
      list.innerHTML = groups(input.value, base).filter(([, xs]) => xs.length).map(([title, xs]) =>
        `<div role="group"${title ? ` aria-label="${esc(title)}"` : ""}>${title ? `<h4>${esc(title)}</h4>` : ""}${xs.map((x) => {
          const n = rows.push(x) - 1;
          return `<div class="cmdk-row" role="option" id="cmdk-${n}" data-cmdk="${n}">${x.icon || ""}<span>${esc(x.label)}</span>${x.sub ? `<small>${esc(x.sub)}</small>` : ""}${x.key ? `<kbd>${esc(x.key)}</kbd>` : ""}</div>`;
        }).join("")}</div>`).join("") || `<div class="ds-empty-line">${esc(tr("見つかりませんでした"))}</div>`;
      mark(0);
    };
    const pick = (i) => {
      const x = rows[i]; if (!x) return;
      if (x.id) try { localStorage.setItem(RECENT, JSON.stringify([x.id, ...recent().filter((id) => id !== x.id)].slice(0, 5))); } catch {}
      dlg.close();
      x.run();
    };
    input.addEventListener("input", draw);
    dlg.addEventListener("keydown", (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[e.key] || (e.ctrlKey && { n: 1, p: -1 }[e.key]);
      if (step) { e.preventDefault(); mark(Math.abs(step) === 1 ? (at + step + rows.length) % (rows.length || 1) : at + step); }
      else if (e.key === "Enter") { e.preventDefault(); pick(at); }
      else if (e.key === "Tab" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k")) { e.preventDefault(); if (e.key !== "Tab") dlg.close(); }
    });
    list.addEventListener("pointermove", (e) => { const el = e.target.closest("[data-cmdk]"); if (el && +el.dataset.cmdk !== at) mark(+el.dataset.cmdk); });
    list.addEventListener("click", (e) => { const el = e.target.closest("[data-cmdk]"); if (el) pick(+el.dataset.cmdk); });
    dlg.addEventListener("close", () => { dlg.remove(); if (document.activeElement === document.body && back?.isConnected && back !== document.body) back.focus({ preventScroll: true }); });
    draw();
    showDismissibleDialog(dlg);
    input.focus();
  }
  return { open };
})();
