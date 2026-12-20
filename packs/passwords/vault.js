/* State of the password ledger: the sealed box, the opened entries, locking, Touch ID and the link to the right-panel Web.
 * Opened entries stay inside this closure. Touch ID and the clipboard are handled by the Mac app (tools/mac_desktop). */
"use strict";
const PasswordVault = (() => {
  const { t: tr } = DSUI, B = PasswordBox, MINUTES = [1, 5, 15, 60];
  const V = { generated: null, loaded: false, error: "", box: null, key: null, items: [], timer: 0, until: 0, opening: null, app: false, touch: false, enrolled: false, quickKey: "", quickOn: false };
  const waits = new Map();   // answers expected from the Mac app: name -> resolve
  let changed = () => {};

  const pref = (name, value) => { try { if (value === undefined) return localStorage.getItem(`passwords.${name}`); localStorage.setItem(`passwords.${name}`, value); } catch { /* private mode */ } return null; };
  const minutes = () => { const n = Number(pref("minutes")); return MINUTES.includes(n) ? n : 5; };
  const cancelled = () => Object.assign(new Error("cancel"), { cancel: true });
  const post = (m) => { try { window.webkit.messageHandlers.dsWeb.postMessage(m); return true; } catch { return false; } };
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
    V.app = !!s; V.touch = !!s?.touch; V.enrolled = !!s?.enrolled; V.quickKey = s?.quickKey || ""; V.quickOn = !!s?.quickOn;
    post({ op: "vaultLedger", on: !!(s && V.box) });
  }

  // ---------- open and lock ----------
  let cancelChrome = null;
  function lock() {
    cancelChrome?.();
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
    if (!V.touch || pref("touch") === "off") return;
    const r = await ask({ op: "vaultEnroll", vault: V.box.id, key: B.b64(raw) }, "vaultEnrolled", 15000);
    V.enrolled = !!r?.ok;
  }
  async function rawByTouch(reason) {
    if (!V.enrolled) return null;
    const r = await ask({ op: "vaultOpen", vault: V.box.id, reason }, "vaultKey");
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
    const items = change(V.items);
    const next = await B.update(V.box, V.key, items);
    await store(next, V.box.rev);
    V.items = items; touchTimer(); changed();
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
    pref("touch", on ? "on" : "off");
    if (!on) { post({ op: "vaultForget", vault: V.box.id }); V.enrolled = false; }
    else { const raw = await rawByPassphrase(tr("Touch ID で開けるようにする")); try { await enroll(raw); } finally { raw.fill(0); } if (!V.enrolled) throw new Error(tr("Touch ID を登録できませんでした")); }
    changed();
  }

  // ---------- entries ----------
  const today = () => DSUI.date.iso(new Date());
  function entry(v, old) {
    const clean = (s, n) => String(s || "").trim().slice(0, n);
    let url = clean(v.url, 500);
    if (url && !/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = `https://${url}`;
    if (url) { let u; try { u = new URL(url); } catch { /* reported below */ } if (!u || !/^https?:$/.test(u.protocol)) throw new Error(tr("ログインページには http か https の URL を入れてください")); url = u.href; }
    const value = v.value || old?.value || "";
    if (!value) throw new Error(tr("パスワードを入力してください"));
    return { id: old?.id || B.b64(B.random(12)), title: clean(v.title, 80), user: clean(v.user, 200), value, url, category: clean(v.category, 20), note: clean(v.note, 200),
      created: old?.created || today(), changed: old && old.value === value ? old.changed : today() };
  }
  const put = (item) => save((items) => [...items.filter((x) => x.id !== item.id), item]);
  const copy = async (text, message) => {
    if (V.app) { post({ op: "copySecret", text }); DSUI.toast(`${message}${tr("（60秒後に消します）")}`); }
    else await copyText(text, message);
  };

  // ---------- right-panel Web ----------
  const bare = (host) => host.toLowerCase().replace(/^www\./, "");
  // Exact site only ("www." aside). A looser match would offer a password to another page under the same domain.
  const forHost = (host) => V.items.filter((x) => { try { return x.url && bare(new URL(x.url).hostname) === bare(host); } catch { return false; } });
  async function choose(list) {
    if (list.length < 2) return list[0];
    const r = await DSUI.dialog({ title: tr("どれを入力しますか？"), ok: tr("入力"), fields: [{ name: "id", label: tr("アカウント"), type: "select", options: list.map((x) => ({ value: x.id, label: [x.title, x.user].filter(Boolean).join(" · ") })) }] });
    if (!r) throw cancelled();
    return list.find((x) => x.id === r.id);
  }
  let createDialog;
  async function fillTab(id, offer) {
    try {
      const page = await ask({ op: "pageHost", id, token: offer?.token || null }, "webPwHost", 3000);
      if (page?.done) return;
      if (!page?.host) return DSUI.toast(tr("このページでは入力できません"));
      if (offer && (page.token !== offer.token || page.host !== offer.host || !Number.isInteger(offer.length) || offer.length < 12 || offer.length > 128)) {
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
        const r = await ask({ op: "fillNewPassword", id, token: offer.token, ...login }, "webPwCreated", 5000);
        if (!r?.ok) throw new Error(tr("入力欄が変わったため、入力できませんでした"));
        if (session !== V.key) return;
        V.generated = {...login, ticket: offer.token};   // Fallback for sites that never trigger the save prompt. Cleared on lock.
        touchTimer(); changed();
        DSUI.toast(tr("入力しました。サイトで手続きを終えたら、保存を確認してください。"));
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
    try { return new URL(x.url).origin === origin; } catch { return false; }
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
    return answer("open", { items: V.items.map((x) => ({ id: x.id, title: x.title, user: x.user, host: site(x.url) })).sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true })) });
  }
  /** One field of one entry, or null when the vault has closed meanwhile. */
  function quickGet(id, field) {
    lockIfDue();
    const x = V.key && V.items.find((y) => y.id === id);
    if (!x) return null;
    touchTimer();
    return field === "user" ? x.user : x.value;
  }
  async function setQuick(on) {
    const r = await ask({ op: "vaultQuick", on }, "vaultQuick", 3000);
    V.quickOn = !!r?.on; changed();
    if (on && !V.quickOn) throw new Error(tr("ほかのアプリが同じキーを使っているため、使えませんでした"));
  }

  // Dev-only Chrome requests. Never disclose the list or reuse the panel's "www." alias.
  let chromeBusy = false;
  async function chromePassword(request) {
    const cancel = {status: "cancel"};
    if (!V.box || !V.app) return {status: "locked"};
    if (chromeBusy || document.querySelector("dialog[open], .ds-modal")) return {status: "busy"};
    chromeBusy = true;
    const until = Date.now() + 85000;
    try {
      const {origin, mode, count, length} = request;
      const url = new URL(origin);
      if (url.origin !== origin || url.protocol !== "https:" || !["login", "create"].includes(mode)) return cancel;
      const generate = mode === "create";
      if (generate && (![1, 2].includes(count) || !Number.isInteger(length) || length < 12 || length > 128)) return cancel;
      await open();
      if (Date.now() >= until || !V.key) return cancel;
      const site = "Chrome · " + origin;
      const choices = generate ? [] : forOrigin(V.items, origin).map(x => ({
        value: x.id, label: [x.title, x.user].filter(Boolean).join(" · "),
      }));
      if (!generate && !choices.length) {
        DSUI.toast(tr("{0} の保存したパスワードはありません", {0: url.host}));
        return {status: "missing"};
      }
      const done = generate ? createDialog({host: site, count, length}, "") :
        DSUI.dialog({title: tr("パスワードを入力"), body: site, ok: tr("入力"),
          fields: [{name: "id", label: tr("アカウント"), type: "select", options: choices}]});
      const modal = document.querySelector(".ds-modal");
      const dismiss = () => modal?.querySelector('[data-r="0"]')?.click();
      const timer = setTimeout(dismiss, Math.max(0, until - Date.now()));
      cancelChrome = dismiss;
      let r;
      try { r = await done; } finally { clearTimeout(timer); cancelChrome = null; }
      lockIfDue();
      if (!r || !V.key || Date.now() >= until) return cancel;
      touchTimer();
      if (generate) {
        V.generated = {host: url.host, origin, user: r.user.trim(), pw: r.value, ticket: B.b64(B.random(12))};
        changed();
        return {status: "fill", pw: r.value};
      }
      const selected = forOrigin(V.items, origin).find(x => x.id === r.id);
      return selected ? {status: "fill", pw: selected.value, user: selected.user} : cancel;
    } catch { return cancel; }
    finally { chromeBusy = false; }
  }

  const host = window.DayShirubeHost ||= {};
  host.chromePassword = chromePassword;
  host.quickOpen = quickOpen; host.quickGet = quickGet;
  for (const name of ["vaultState", "vaultEnrolled", "vaultKey", "webPwHost", "webPwCreated", "webPwTake", "vaultQuick"]) host[name] = (v) => waits.get(name)?.(v || null);
  host.vaultLock = lock;   // the Mac was locked or went to sleep
  host.webPwKnown = known;
  host.webPwSave = async (m) => {
    try { await saveLogins([m]); DSUI.toast(tr("{0} のパスワードを保存しました", { 0: m.host })); }
    catch (e) { DSUI.toast(e.cancel ? tr("保存しませんでした") : e.message, { kind: "warn" }); }
  };

  return {
    load, lock, open, setup, save, put, entry, changePassphrase, confirmOwner, setTouch, setQuick, copy, fill, takeKeychain, minutes, MINUTES,
    saveGenerated,
    get generatedHost() { return V.generated?.host || ""; },
    setMinutes: (n) => { pref("minutes", String(n)); touchTimer(); },
    onCreate: (f) => { createDialog = f; },
    onChange: (f) => { changed = f; },
    get state() { return { loaded: V.loaded, error: V.error, exists: !!V.box, open: !!V.key, app: V.app, touch: V.touch, enrolled: V.enrolled, quickKey: V.quickKey, quickOn: V.quickOn }; },
    get items() { return V.items; },
  };
})();
if (SERVED) PasswordVault.load();
