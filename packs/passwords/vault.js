/* State of the password ledger and its link to the right-panel Web.
 * Opened entries stay inside this closure. Desktop apps handle local verification and timed clipboard clearing. */
"use strict";
const PasswordVault = (() => {
  const { t: tr } = DSUI, B = PasswordBox, MINUTES = [1, 5, 15, 60];
  const V = { generated: null, loaded: false, error: "", box: null, key: null, items: [], timer: 0, until: 0, opening: null, app: false, touch: false, enrolled: false, quickKey: "", quickOn: false };
  const waits = new Map();   // answers expected from the desktop app: name -> resolve
  let changed = () => {};

  const pref = (name, value) => { try { if (value === undefined) return localStorage.getItem(`passwords.${name}`); localStorage.setItem(`passwords.${name}`, value); } catch { /* private mode */ } return null; };
  const minutes = () => { const n = Number(pref("minutes")); return MINUTES.includes(n) ? n : 5; };
  const cancelled = () => Object.assign(new Error("cancel"), { cancel: true });
  const windows = !!window.dayShirubeWeb;
  const post = (m) => { try { (window.dayShirubeWeb || window.webkit.messageHandlers.dsWeb).postMessage(m); return true; } catch { return false; } };
  const ask = (message, reply, ms = 120000) => new Promise((resolve) => {
    waits.get(reply)?.(null);
    const timer = setTimeout(() => done(null), ms), done = (v) => { clearTimeout(timer); if (waits.get(reply) === done) waits.delete(reply); resolve(v); };
    waits.set(reply, done);
    if (!post(message)) done(null);
  });

  async function load() {
    V.error = "";
    try {
      if (!B.ready()) throw new Error(tr("このブラウザでは使えません"));
      V.box = (await apiGet("/api/passwords")).box; V.loaded = true;
      await appState();
    } catch (e) { V.error = tr(e.message); }
    changed();
  }
  async function appState() {
    const s = await ask({ op: "vaultState", vault: V.box?.id || "" }, "vaultState", 1500);   // older apps do not answer
    V.app = !!s; V.chrome = !!s?.chrome; V.touch = !!s?.touch; V.enrolled = !!s?.enrolled; V.quickKey = s?.quickKey || ""; V.quickOn = !!s?.quickOn;
    post({ op: "vaultLedger", on: !!(s && V.box) });
  }

  // ---------- open and lock ----------
  let cancelChrome = null;
  function lock() {
    window.DayShirubeHost?.endChromeBrowse?.();
    cancelChrome?.(); clearChromeDraft();
    clearTimeout(V.timer);
    const was = !!V.key; V.key = null; V.items = []; V.generated = null;
    if (was) changed();
  }
  function touchTimer() { clearTimeout(V.timer); if (V.key) { V.until = Date.now() + minutes() * 60000; V.timer = setTimeout(lock, minutes() * 60000); } }
  // Timers run late while the window is hidden, so the time is checked again before the vault is used
  const lockIfDue = () => { if (V.key && Date.now() >= V.until) lock(); };
  async function openWith(raw) {
    try {
      const key = await B.session(raw), items = await B.read(V.box, key);
      V.key = key; V.items = items; touchTimer();
    } finally { raw.fill(0); }
    changed();
  }
  async function enroll(raw) {
    if (!V.touch || pref("touch") === "off" || (windows && pref("touch") !== "on")) return;
    const r = await ask({ op: "vaultEnroll", vault: V.box.id, key: B.b64(raw) }, "vaultEnrolled", 15000);
    V.enrolled = !!r?.ok;
  }
  async function rawByTouch(reason) {
    if (!V.enrolled) return null;
    const ticket = windows ? crypto.randomUUID() : undefined;
    const r = await ask({ op: "vaultOpen", vault: V.box.id, reason, ticket }, "vaultKey");
    if (r?.cancelled) throw cancelled();
    if (windows && r?.ticket !== ticket) return null;
    if (r?.gone) V.enrolled = false;   // fingerprints changed, or two weeks without the passphrase
    return r?.key ? B.bytes(r.key) : null;
  }
  async function rawByPassphrase(title, hint = "") {
    let raw = null;
    const ok = await DSUI.dialog({ title, body: hint, ok: tr("開く"),
      fields: [{ name: "pass", label: tr("合言葉"), type: "password", required: true, autocomplete: "off" }],
      onSave: async (v) => { try { raw = await B.unlock(V.box, v.pass); } catch (e) { throw new Error(tr(e.message)); } return true; } });
    if (!ok) throw cancelled();
    return raw;
  }
  /** Open the vault if it is closed: Touch ID first, then the passphrase. Throws { cancel } when the person gives up. */
  function open() {
    lockIfDue();
    if (V.key) { touchTimer(); return Promise.resolve(); }
    V.opening ||= (async () => {
      if (!V.box) throw new Error(tr("先に「パスワード」の画面で合言葉を決めてください"));
      const expired = V.enrolled;
      let raw = await rawByTouch(tr("パスワードの保管庫を開く"));
      if (!raw) {
        raw = await rawByPassphrase(tr("保管庫を開く"), expired && !V.enrolled ? tr("忘れないように、ときどき合言葉で開きます。") : "");
        await enroll(raw);
      }
      await openWith(raw);
    })().finally(() => { V.opening = null; });
    return V.opening;
  }

  // ---------- write ----------
  async function store(box, expected) {
    await api("/api/passwords", { box, expected });
    V.box = box;
  }
  /** Apply a change to the entries. The change is a function of the current list: the vault may have closed (and emptied
   * V.items) while a dialog was open, so a list built earlier must never be written back. */
  async function save(change) {
    await open();
    const box = V.box, key = V.key, items = change(V.items);
    const next = await B.update(box, key, items);
    if (V.key !== key) throw cancelled();
    await store(next, box.rev);
    if (V.key !== key) return;   // Do not restore decrypted entries after a lock.
    // Report only IDs after a successful write, including updates accepted from Chrome.
    const previous = new Map(V.items.map(x => [x.id, x.value]));
    const replaced = new Set(items.filter(x => previous.has(x.id) && previous.get(x.id) !== x.value).map(x => x.id));
    V.items = items; touchTimer(); changed(replaced);
  }
  async function adopt(box, raw, expected, then) {
    try { await store(box, expected); await then(); await enroll(raw); await openWith(raw); } finally { raw.fill(0); }
  }
  async function setup(passphrase) {
    const { box, raw } = await B.create(passphrase, []);
    await adopt(box, raw, 0, appState);
  }
  /** Change the passphrase. The entries move to a new data key, so an old copy of the file does not open the new one. */
  async function changePassphrase(passphrase) {
    await open();
    const { box, raw } = await B.create(passphrase, V.items, { id: V.box.id, rev: V.box.rev + 1 });
    await adopt(box, raw, V.box.rev, () => { post({ op: "vaultForget", vault: box.id }); V.enrolled = false; });
  }
  /** Ask again who is there before something sensitive, even when the vault is open. */
  async function confirmOwner(title) {
    const raw = await rawByTouch(title) || await rawByPassphrase(title);
    raw.fill(0);
  }
  async function setTouch(on) {
    if (!on) pref("touch", "off");
    if (!on) { post({ op: "vaultForget", vault: V.box.id }); V.enrolled = false; }
    else {
      const raw = await rawByPassphrase(tr(windows ? "Windows Hello で開けるようにする" : "Touch ID で開けるようにする"),
        windows ? tr("この Windows ユーザー用に鍵を保存します。14日後にもう一度合言葉が必要です。") : "");
      pref("touch", "on");
      try { await enroll(raw); } finally { raw.fill(0); }
      if (!V.enrolled) { pref("touch", "off"); throw new Error(tr(windows ? "Windows Hello を登録できませんでした" : "Touch ID を登録できませんでした")); }
    }
    changed();
  }

  // ---------- entries ----------
  const today = () => DSUI.date.iso(new Date());
  // Only the encrypted entries carry previous values. The timestamp marks
  // replacement, including when a restore displaces the current password.
  const HISTORY_LIMIT = 10;
  function historyFor(old, current, imported = []) {
    const past = [], seen = new Set([current]);
    const add = h => {
      if (!h || typeof h.value !== "string" || !h.value || seen.has(h.value) ||
          !Number.isSafeInteger(h.at) || h.at <= 0 || h.at > 8640000000000000) return;
      seen.add(h.value);
      past.push({at: h.at, value: h.value});
    };
    if (old) add({value: old.value, at: Date.now()});
    const earlier = [old?.history, imported].filter(Array.isArray).flat()
      .filter(h => Number.isSafeInteger(h?.at)).sort((a, b) => b.at - a.at);
    for (const h of earlier) {
      if (past.length >= HISTORY_LIMIT) break;
      add(h);
    }
    return past;
  }
  function fromBackup(item, old) {
    const clean = entry(item, {id:item.id, value:item.value, created:item.created, changed:item.changed});
    if (item.kind === "pin") clean.kind = "pin";
    if (item.pending && typeof item.pending === "string" && item.kind !== "pin") {
      clean.pending = item.pending;
      if (item.draftOnly === true) clean.draftOnly = true;
    }
    return {...clean, history: historyFor(old, clean.value, item.history)};
  }

  async function manageHistory(id, action, index) {
    lockIfDue();
    const item = V.items.find(x => x.id === id);
    if (!V.key || !item?.history?.length || item.pending) return;
    if (item.kind === "pin") {
      await confirmOwner(tr("接続用PINを確認"));
      if (!V.items.includes(item)) return;
    }
    const past = item.history[index];
    if (action !== "clear" && !past) return;
    touchTimer();
    if (action === "copy") return copy(past.value, tr("パスワードをコピーしました"));
    const restore = action === "restore", all = action === "clear";
    if (!restore && !all && action !== "delete") return;
    const title = restore ? tr("このパスワードに戻しますか？") :
      all ? tr("この項目の履歴をすべて削除しますか？") : tr("この履歴を削除しますか？");
    const body = restore ? tr("今のパスワードは履歴に残ります。サイト側のパスワードは変わりません。") :
      tr("現在のパスワードは残ります。削除した履歴は元に戻せません。");
    if (!await DSUI.confirm(title, {body, ok: restore ? tr("復元") : tr("削除"), danger: !restore})) return;
    lockIfDue();
    // Never act on a different revision or session after a confirmation.
    if (!V.key || !V.items.includes(item)) throw new Error(tr("もう一度お試しください"));
    await save(items => {
      if (!items.includes(item)) throw cancelled();
      const next = restore ? entry({...item, value:past.value}, item) :
        {...item, history: all ? [] : item.history.filter(h => h !== past)};
      return items.map(x => x === item ? next : x);
    });
    DSUI.toast(restore ? tr("復元しました") : tr("削除しました"));
  }

  function entry(v, old) {
    const clean = (s, n) => String(s || "").trim().slice(0, n);
    let url = clean(v.url, 500);
    if (url && !/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = `https://${url}`;
    if (url) { let u; try { u = new URL(url); } catch { /* reported below */ } if (!u || !/^https?:$/.test(u.protocol)) throw new Error(tr("ログインページには http か https の URL を入れてください")); url = u.href; }
    const value = v.value || old?.value || "";
    if (!value) throw new Error(tr("パスワードを入力してください"));
    return { ...(v.kind === "pin" || old?.kind === "pin" ? {kind:"pin"} : {}), id: old?.id || B.b64(B.random(12)), title: clean(v.title, 80), user: clean(v.user, 200), value, url, category: clean(v.category, 20), note: clean(v.note, 200),
      history: historyFor(old, value), created: old?.created || today(), changed: old && old.value === value ? old.changed : today() };
  }
  const put = (item, expected) => save(items => {
    // Unlocking rebuilds the objects, even if the persisted entry did not change.
    const current = items.find(x => x.id === item.id);
    if (expected && current !== expected && JSON.stringify(current) !== JSON.stringify(expected)) {
      throw new Error(tr("もう一度お試しください"));
    }
    return [...items.filter(x => x.id !== item.id), item];
  });
  const copy = async (text, message) => {
    if (V.app) { post({ op: "copySecret", text }); DSUI.toast(`${message}${tr("（60秒後に消します）")}`); }
    else await copyText(text, message);
  };

  const loginItem = x => x.kind !== "pin" && !x.draftOnly;
  // Only encrypted records carry candidates. Login and breach checks see the current value.
  async function stage(old, login, value) {
    if (!V.key || !value || old?.pending || old?.kind === "pin") throw cancelled();
    const next = old ? {...old, pending:value} : {...entry({...login,value}), draftOnly:true, pending:value};
    await save(items => {
      if (old && !items.includes(old)) throw cancelled();
      return old ? items.map(x => x === old ? next : x) : [...items,next];
    });
    if (!V.items.includes(next)) throw cancelled();
    return next;
  }
  async function resolvePending(item, accept) {
    if (!V.key || !item?.pending || !V.items.includes(item)) throw cancelled();
    await save(items => {
      if (!items.includes(item)) throw cancelled();
      if (!accept && item.draftOnly) return items.filter(x => x !== item);
      const {pending, draftOnly, ...current} = item;
      const next = accept ? entry({...current, value:pending}, current) : current;
      return items.map(x => x === item ? next : x);
    });
  }
  const backupTag = () => V.box && V.key ? V.box.id + "." + V.box.rev : "";
  function backupState() {
    if (!V.key) return null;
    try {
      const info = JSON.parse(pref("backup." + V.box.id));
      if (info && Number.isSafeInteger(info.at)) return {at:info.at, stale: info.tag !== backupTag()};
    } catch { /* Storage may be unavailable. */ }
    return null;
  }
  function noteExport(tag) {
    if (!tag || !V.key || !tag.startsWith(V.box.id + ".")) return;
    pref("backup." + V.box.id, JSON.stringify({tag, at:Date.now()}));
    changed();
  }

  // ---------- right-panel Web ----------
  const bare = (host) => host.toLowerCase().replace(/^www\./, "");
  // Exact site only ("www." aside). A looser match would offer a password to another page under the same domain.
  const forHost = (host) => V.items.filter((x) => { try { return loginItem(x) && x.url && bare(new URL(x.url).hostname) === bare(host); } catch { return false; } });
  async function choose(list) {
    if (list.length < 2) return list[0];
    const r = await DSUI.dialog({ title: tr("どれを入力しますか？"), ok: tr("入力"), fields: [{ name: "id", label: tr("アカウント"), type: "select", options: list.map((x) => ({ value: x.id, label: [x.title, x.user].filter(Boolean).join(" · ") })) }] });
    if (!r) throw cancelled();
    return list.find((x) => x.id === r.id);
  }
  let createDialog, rotation;
  async function openChrome(item, direct = false) {
    lockIfDue();
    if (!V.chrome || !V.key || !loginItem(item) || !V.items.includes(item)) throw cancelled();
    const url = direct ? passwordChangePage(item.url) : new URL(item.url);
    if (!url || url.protocol !== "https:" || url.username || url.password) throw cancelled();
    touchTimer();
    const reply = await ask({op:"vaultOpenChrome", url:url.href}, "vaultChromeOpened", 5000);
    if (!reply?.ok) throw new Error(tr("Chrome を開けませんでした"));
  }
  async function fillTab(id, offer) {
    try {
      const {token} = offer || {};
      const page = await ask({ op: "pageHost", id, token: token || null }, "webPwHost", 3000);
      if (page?.done) return;
      if (!page?.host) return DSUI.toast(tr("このページでは入力できません"));
      if (offer && (page.token !== token || page.host !== offer.host || !Number.isInteger(offer.length) || offer.length < 12 || offer.length > 128)) {
        throw new Error(tr("入力欄が変わったため、入力できませんでした"));
      }
      await open();
      if (offer) {
        const result = await createDialog(offer, page.user);
        if (!result) return;
        lockIfDue();
        if (!V.key) throw new Error(tr("保管庫を開いてください"));
        const login = {host: page.host, user: result.user.trim(), pw: result.value};
        const session = V.key;
        const r = await ask({ op: "fillNewPassword", id, token, ...login }, "webPwCreated", 5000);
        if (!r?.ok) throw new Error(tr("入力欄が変わったため、入力できませんでした"));
        if (session !== V.key) return;
        V.generated = {...login, ticket: token};   // Fallback for sites that never trigger the save prompt. Cleared on lock.
        touchTimer(); changed();
        DSUI.toast(tr("入力しました。サイトで手続きを終えたら、保存を確認してください。"));
        return;
      }
      if (windows) {
        const origin = "https://" + page.host;
        const choices = forOrigin(V.items, origin);
        const current = V.key;
        if (!choices.length) {
          const result = await DSUI.dialog({title: tr("パスワードを追加"), body: origin, ok: tr("保存"), fields: [
            {name: "user", label: tr("ID・メールアドレス"), maxlength: 200, autocomplete: "off"},
            {name: "value", label: tr("パスワード"), type: "password", required: true, maxlength: 5000, autocomplete: "off"}]});
          lockIfDue();
          if (result && V.key && V.key === current) await saveLogins([{host:page.host, origin, user:result.user.trim(), pw:result.value}]);
          return;
        }
        const result = await DSUI.dialog({title: tr("パスワードを入力"), body: origin, ok: tr("入力"),
          fields:[{name:"id", label:tr("アカウント"), type:"select", options:choices.map(x=>({value:x.id,label:[x.title,x.user].filter(Boolean).join(" · ")}))}]});
        lockIfDue();
        if (!result || !V.key || V.key !== current) return;
        const selected = forOrigin(V.items, origin).find(x=>x.id===result.id);
        if (!selected) return;
        const reply = await ask({op:"fillWith", id, ticket:page.ticket, host:page.host, user:selected.user || "", pw:selected.value}, "webPwFilled", 5000);
        if (!reply?.ok) throw new Error(tr("このページでは入力できません"));
        touchTimer();
        return;
      }
      const list = forHost(page.host), typed = page.user ? list.filter((x) => x.user.toLowerCase() === page.user.toLowerCase()) : [];
      if (!list.length) return void post({ op: "fillPassword", id });   // saved in the keychain before the ledger was used
      const x = await choose(typed.length ? typed : list);
      post({ op: "fillWith", id, host: page.host, user: x.user, pw: x.value });
      touchTimer();
    } catch (e) { if (!e.cancel) DSUI.toast(e.message, { kind: "err" }); }
  }
  /** The key button in the Web bar. False when the ledger is not in use, so the caller keeps the old way. */
  const fill = (id, offer) => { if (!V.app || !V.box) return false; fillTab(id, offer); return true; };
  const forOrigin = (items, origin) => items.filter(x => {
    try { return loginItem(x) && new URL(x.url).origin === origin; } catch { return false; }
  });
  const same = (items, host, user, origin) => (origin ? forOrigin(items, origin) : forHost(host))
    .find(x => x.user.toLowerCase() === (user || "").toLowerCase());
  /** "same" | "update" | "new": asked by the Mac app before it offers to save a login. A closed vault cannot tell, so it says "new". */
  const known = (m) => { const x = V.key && same(V.items, m.host, m.user); return !x ? "new" : x.value === m.pw ? "same" : "update"; };
  async function saveLogins(list) {
    await open();
    let added = 0;
    const merge = (now) => { const items = [...now]; added = 0; for (const m of list) {
      const old = same(items, m.host, m.user, m.origin), item = entry({ title: old?.title || m.host, user: m.user, value: m.pw, url: old?.url || `https://${m.host}/`, category: old?.category, note: old?.note }, old);
      if (old && old.value === m.pw) continue;
      if (old?.pending) throw new Error(tr("先に確認待ちの候補を確認してください"));
      const at = items.findIndex((x) => x.id === item.id); if (at < 0) items.push(item); else items[at] = item;
      added++;
    } return items; };
    merge(V.items);   // nothing new: no write
    if (added) await save(merge);
    if (V.generated && list.some(m => m.host === V.generated.host && m.pw === V.generated.pw)) {
      V.generated = null; changed();
    }
    return added;
  }
  async function saveGenerated() {
    lockIfDue();
    if (!V.generated) return;
    const {host, user, ticket, origin} = V.generated;
    const r = await DSUI.dialog({ title: tr("保存する"), body: host, ok: tr("保存"),
      fields: [{name: "user", label: tr("ID・メールアドレス"), value: user, maxlength: 200, autocomplete: "off"}] });
    if (!r) return;
    const account = r.user.trim();
    if (origin) {
      // A deferred Chrome save must use the same exact account rules as an immediate one.
      lockIfDue();
      if (!V.key || V.generated?.ticket !== ticket || chromeBusy) throw cancelled();
      chromeBusy = true;
      try {
        await saveChromeLogin({origin, host, user: account, pw: V.generated.pw}, Date.now() + 85000, ticket);
      } finally { chromeBusy = false; }
      return;
    }
    const old = same(V.items, host, account, origin);
    if (old && !await DSUI.confirm(tr("「{0}」のパスワードを更新しますか？", {0: old.title}), {body: old.user, ok: tr("保存")})) return;
    lockIfDue();
    if (V.generated?.ticket !== ticket) throw new Error(tr("保管庫を開いてください"));
    await saveLogins([{host, origin, user: account, pw: V.generated.pw}]);
    DSUI.toast(tr("保存しました"));
  }
  /** Move the logins the app kept in the keychain into the ledger. They leave the keychain only after the ledger is saved. */
  async function takeKeychain() {
    await open();
    const r = await ask({ op: "takePasswords" }, "webPwTake");
    if (!r?.items) throw cancelled();
    const fresh = r.items.filter((m) => !same(V.items, m.host, m.user) || same(V.items, m.host, m.user).value === m.pw);
    await saveLogins(fresh);
    for (const m of fresh) post({ op: "forgetPassword", host: m.host, account: m.user });
    return { moved: fresh.length, kept: r.items.length - fresh.length };
  }

  // ---------- quick window of the Mac app (a shortcut that works in every app) ----------
  // The app gets names and IDs for the list, and one secret at a time for the chosen entry.
  const quickText = () => ({ search: tr("サービス名・ID で探す"), pass: tr("合言葉"), locked: tr("合言葉で保管庫を開く"), none: tr("見つかりませんでした"),
    fill: tr("↩ パスワードを入力　⇧↩ ID を入力　⌘C コピー"), copy: tr("↩ パスワードをコピー　⇧↩ ID をコピー"), allow: tr("そのまま入力できるようにする…"),
    copiedPw: tr("パスワードをコピーしました（60秒後に消します）"), copiedId: tr("ID をコピーしました"), noId: tr("ID が入っていません") });
  async function quickOpen(pass) {
    const answer = (state, more) => ({ state, text: quickText(), ...more });
    lockIfDue();
    if (!V.box) return answer("none");
    if (!V.key) {
      try {
        const raw = pass ? await B.unlock(V.box, pass) : await rawByTouch(tr("パスワードの保管庫を開く"));
        if (!raw) return answer("pass");
        if (pass) await enroll(raw);
        await openWith(raw);
      } catch (e) { return answer("pass", { error: tr(e.message) }); }
    }
    touchTimer();
    const site = (url) => { try { return new URL(url).host; } catch { return ""; } };
    return answer("open", { items: V.items.filter(loginItem).map((x) => ({ id: x.id, title: x.title, user: x.user, host: site(x.url) })).sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true })) });
  }
  /** One field of one entry, or null when the vault has closed meanwhile. */
  function quickGet(id, field) {
    lockIfDue();
    const x = V.key && V.items.find((y) => y.id === id && loginItem(y));
    if (!x) return null;
    touchTimer();
    return field === "user" ? x.user : x.value;
  }
  async function setQuick(on) {
    const r = await ask({ op: "vaultQuick", on }, "vaultQuick", 3000);
    V.quickOn = !!r?.on; changed();
    if (on && !V.quickOn) throw new Error(tr("ほかのアプリが同じキーを使っているため、使えませんでした"));
  }

  // Bind each one-use receipt to an origin and a direction. For a direct
  // save Dev holds only the account label until the user approves the field.
  let chromeDraft = null, chromeTimer = 0;
  function clearChromeDraft() {
    clearTimeout(chromeTimer);
    chromeDraft = null;
  }
  function beginChromeDraft(login, expected) {
    clearChromeDraft();
    const receipt = B.b64(B.random(18));
    chromeDraft = {...login, receipt, expected, expires: Date.now() + 90000};
    chromeTimer = setTimeout(clearChromeDraft, 90000);
    return receipt;
  }
  // Only Dev compares values. Never put either password in the confirmation UI.
  async function saveChromeLogin({origin, host, user, pw}, until, ticket) {
    const matches = forOrigin(V.items, origin).filter(x => x.user === user);
    const duplicate = matches.some(x => x.value === pw);
    const old = user && matches.length === 1 ? matches[0] : null;
    const separate = !old && matches.length > 0 && !duplicate;
    if (!duplicate) {
      if (old?.pending) throw new Error(tr("先に確認待ちの候補を確認してください"));
      const session = V.key, box = V.box;
      if (old) {
        const prompt = DSUI.dialog({
          title: tr("「{0}」のパスワードを更新しますか？", {0: old.title || host}),
          body: [`Chrome · ${origin}`, tr("ID・メールアドレス") + " · " + user, "",
            tr("入力したパスワードが保管庫のものと異なります。"),
            tr("今のパスワードは履歴に残ります。サイト側のパスワードは変わりません。")].join("\n"),
          ok: tr("パスワードを更新"),
        });
        // An extra Return from the preceding save must not approve replacement.
        const decision = await waitForChromeChoice(prompt, until, {focusCancel: true});
        lockIfDue();
        if (!decision || Date.now() >= until || !V.key || V.key !== session) return {status: "kept"};
        if (V.box !== box || !V.items.includes(old) || (ticket && V.generated?.ticket !== ticket)) {
          throw new Error(tr("もう一度お試しください"));
        }
      }
      const title = separate ? `Chrome · ${new Date().toLocaleString()} · ${host}` : host;
      const login = old || {title, user, url: origin + "/"};
      await put(entry({...login, value: pw}, old), old);
    }
    if (V.generated?.origin === origin && V.generated.pw === pw &&
        (ticket ? V.generated.ticket === ticket : V.generated.user === user)) {
      V.generated = null; changed();
    }
    DSUI.toast(tr("{0} のパスワードを保存しました", {0: host}));
    return {status: separate ? "separate" : "saved"};
  }

  async function finishChrome({origin, receipt, mode, pw: incoming}, until) {
    lockIfDue();
    const draft = chromeDraft;
    if (!draft || draft.origin !== origin || draft.receipt !== receipt || !V.key) return {status: "unsaved"};
    clearChromeDraft();
    if (mode !== draft.expected || Date.now() >= draft.expires) return {status: "unsaved"};
    if (draft.rotation) {
      const outcome = B.b64(B.random(18));
      if (!rotation.accept(draft.rotation, draft.pw, outcome, origin)) return {status:"unsaved"};
      try { await stage(draft.rotation.item, null, draft.pw); }
      catch { rotation.abort(draft.rotation); changed(); return {status:"unsaved"}; }
      touchTimer();
      changed();
      // The extension already understands "kept": no vault write until the user confirms.
      return {status:"kept", outcome};
    }
    const pw = mode === "store" ? incoming : draft.pw;
    if (typeof pw !== "string" || !pw || (mode === "store" && new TextEncoder().encode(pw).length > 4096)) return {status: "unsaved"};
    try {
      if (draft.generated && mode === "filled") {
        const rows = forOrigin(V.items, origin).filter(x => x.user === draft.user);
        if (rows.some(x => x.value === pw)) return {status:"saved"};
        const old = draft.user && rows.length === 1 ? rows[0] : null;
        await stage(old, {title:draft.host, user:draft.user, url:origin + "/"}, pw);
        DSUI.toast(tr("確認待ちに保存しました。サイトでの成功後に確定してください。"));
        return {status:"pending"};
      }
      return await saveChromeLogin({...draft, pw}, Math.min(until, draft.expires));
    } catch (e) {
      if (V.key && mode === "filled") {
        V.generated = {host: draft.host, origin, user: draft.user, pw: draft.pw, ticket: receipt};
        changed();
      }
      if (!e.cancel) DSUI.toast(e.message, {kind: "err"});
      return {status: "unsaved"};
    }
  }

  // Dev-only Chrome requests. Never disclose the list or reuse the panel's "www." alias.
  let chromeBusy = false;
  async function waitForChromeChoice(done, until, {focusCancel = false} = {}) {
    const modal = document.querySelector(".ds-modal");
    const cancelButton = modal?.querySelector('[data-r="0"]');
    if (focusCancel) cancelButton?.focus();
    const dismiss = () => cancelButton?.click();
    const timer = setTimeout(dismiss, Math.max(0, until - Date.now()));
    cancelChrome = dismiss;
    try { return await done; } finally { clearTimeout(timer); cancelChrome = null; }
  }
  async function chromePassword(request) {
    window.DayShirubeHost?.endChromeBrowse?.();
    const cancel = {status: "cancel"};
    if (!V.box || !V.app) return {status: "locked"};
    const finishing = ["filled", "aborted", "store"].includes(request.mode);
    if (chromeBusy || document.querySelector("dialog[open], .ds-modal")) {
      if (finishing && chromeDraft && request.receipt === chromeDraft.receipt && request.origin === chromeDraft.origin) clearChromeDraft();
      return {status: "busy"};
    }
    chromeBusy = true;
    const until = Date.now() + 85000;
    const askChrome = done => waitForChromeChoice(done, until);
    try {
      if (request.mode === "changed") {
        lockIfDue();
        if (!V.key || !rotation?.detect(request.origin, request.receipt)) return {status:"unsaved"};
        changed();
        return {status:"detected"};
      }
      if (finishing) return await finishChrome(request, until);
      const {origin, mode, count, length} = request;
      const url = new URL(origin);
      if (url.hostname === "remotedesktop.google.com" || url.origin !== origin || url.protocol !== "https:" || !["login", "create", "requestSave"].includes(mode)) return cancel;
      const generate = mode === "create";
      if (generate && (![1, 2].includes(count) || !Number.isInteger(length) || length < 12 || length > 128)) return cancel;
      await open();
      if (Date.now() >= until || !V.key) return cancel;
      const site = "Chrome · " + origin;
      const target = rotation?.target(origin, generate);
      if (generate && target) {
        if (rotation.ready) return {status:"busy"};
        const result = await askChrome(createDialog({host:site, count, length, rotation:target.item}, ""));
        lockIfDue();
        if (!result || !V.key || Date.now() >= until || target !== rotation.target(origin, true)) return cancel;
        touchTimer();
        const receipt = beginChromeDraft({origin, rotation:target, pw:result.value}, "filled");
        return {status:"fill", pw:result.value, receipt, rotation:true};
      }
      if (mode === "requestSave") {
        const accounts = [...new Set(forOrigin(V.items, origin).map(item => item.user).filter(Boolean))];
        const answer = await askChrome(DSUI.dialog({
          title: tr("パスワードを保存"), body: site + "\n" + tr("Chrome で選んだ欄のパスワードを保管庫に保存します。"),
          ok: tr("保存"), fields: [{name: "user", label: tr("保存用の ID・メールアドレス（任意）"),
            hint: tr("同じサイト・ID の登録が1件なら、パスワードが違うときに更新するか確認します。"),
            suggest: accounts, maxlength: 200, autocomplete: "off"}],
        }));
        lockIfDue();
        if (!answer || !V.key || Date.now() >= until) return cancel;
        touchTimer();
        const receipt = beginChromeDraft({host: url.host, origin, user: answer.user.trim()}, "store");
        return {status: "approved", receipt};
      }
      const choices = generate ? [] : (target ? [target.item] : forOrigin(V.items, origin)).map(x => ({
        value: x.id, label: [x.title, x.user].filter(Boolean).join(" · "),
      }));
      if (choices.length) {
        const choice = await askChrome(DSUI.dialog({title: tr("パスワードを入力"), body: site, ok: tr("入力"),
          more: target ? null : {label: tr("追加")},
          fields: [{name: "id", label: tr("アカウント"), type: "select", options: choices}]}));
        lockIfDue();
        if (!choice || !V.key || Date.now() >= until) return cancel;
        if (target && (target !== rotation.target(origin) || choice.id !== target.item.id)) return cancel;
        if (!choice.$more) {
          const selected = forOrigin(V.items, origin).find(x => x.id === choice.id);
          touchTimer();
          return selected ? {status: "fill", pw: selected.value, user: selected.user} : cancel;
        }
      }
      const autosave = {name: "autosave", type: "check", value: true, label: generate ? tr("入力後に確認待ちで保存する") : tr("Chrome に入力したら保管庫に自動保存する"),
        hint: generate ? tr("サイトでの変更・登録が成功したら確定してください。") : tr("同じサイト・ID の登録が1件なら、パスワードが違うときに更新するか確認します。")};
      const result = await askChrome(generate ? createDialog({host: site, count, length, autosave}, "") :
        DSUI.dialog({title: tr("パスワードを追加"), body: site, ok: tr("入力"), fields: [
          {name: "user", label: tr("ID・メールアドレス"), maxlength: 200, autocomplete: "off"},
          {name: "value", label: tr("パスワード"), type: "password", required: true, maxlength: 5000, autocomplete: "off"},
          autosave,
        ]}));
      lockIfDue();
      if (!result || !V.key || Date.now() >= until) return cancel;
      touchTimer();
      clearChromeDraft();
      const login = {host: url.host, origin, user: result.user.trim(), pw: result.value};
      const reply = {status: "fill", pw: login.pw};
      if (!generate) reply.user = login.user;
      if (result.autosave) {
        reply.receipt = beginChromeDraft({...login, generated:generate}, "filled");
      } else if (generate) {
        V.generated = {...login, ticket: B.b64(B.random(12))};
        changed();
      }
      return reply;
    } catch { return cancel; }
    finally { chromeBusy = false; }
  }

  const host = window.DayShirubeHost ||= {};
  Object.assign(host, {chromePassword, quickOpen, quickGet, passwordBusy: () => chromeBusy || !!chromeDraft});
  for (const name of ["vaultState", "vaultChromeOpened", "vaultEnrolled", "vaultKey", "webPwHost", "webPwFilled", "webPwCreated", "webPwTake", "vaultQuick"]) host[name] = (v) => waits.get(name)?.(v || null);
  host.vaultLock = () => { waits.get("vaultKey")?.({cancelled:true}); lock(); };
  host.webPwKnown = known;
  host.webPwSave = async (m) => {
    try { await saveLogins([m]); DSUI.toast(tr("{0} のパスワードを保存しました", { 0: m.host })); }
    catch (e) { DSUI.toast(e.cancel ? tr("保存しませんでした") : e.message, { kind: "warn" }); }
  };

  return {
    load, lock, lockIfDue, open, setup, save, put, entry, changePassphrase, confirmOwner, setTouch, setQuick, copy, fill, takeKeychain, minutes, MINUTES,
    saveGenerated, manageHistory, fromBackup, HISTORY_LIMIT, resolvePending, backupTag, backupState, noteExport,
    get logins() { return V.items.filter(loginItem); },
    get generatedHost() { return V.generated?.host || ""; },
    setMinutes: (n) => { pref("minutes", String(n)); touchTimer(); },
    openChrome, onChromeRotation: handler => { rotation = handler; },
    onCreate: (f) => { createDialog = f; },
    onChange: (f) => { changed = f; },
    get state() { return { loaded: V.loaded, error: V.error, exists: !!V.box, open: !!V.key, app: V.app, windows, chrome: V.chrome, touch: V.touch, enrolled: V.enrolled, quickKey: V.quickKey, quickOn: V.quickOn }; },
    get items() { return V.items; },
  };
})();
if (SERVED) PasswordVault.load();
