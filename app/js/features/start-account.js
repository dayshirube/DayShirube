/* Link this PC to the DayShirube account without leaving Getting started.
 * Reuses the account settings flow (settings-account.js): the buttons and the pairing poll are the same. */
"use strict";

const startAccountLeft = (pend) => tr("あと {0} 分", { 0: Math.max(1, Math.ceil((pend.expires - Date.now() / 1000) / 60)) });

// hint: a short line shown above the buttons before linking starts.
// query: appended to the browser link (the subscribe step passes "&plan=…" to continue to checkout).
function startAccountLink(hint = "", query = "") {
  if (!ACCT.data && !ACCT.error) loadAccount();
  const a = ACCT.data;
  const pend = a?.pairing;
  if (pend) {
    accountPoll();
    const code = String(pend.code);
    return `<div class="start-account is-pairing" data-start-account aria-live="polite">
      <div class="start-account-code">
        <span class="start-account-label">${tr("PC の確認番号")}</span>
        <span class="start-account-num"><code dir="ltr">${esc(code.slice(0, 4))} ${esc(code.slice(4))}</code>${copyBtn(code, tr("番号をコピーしました"))}</span>
        <small>${tr("メールに届く6桁のコードとは別です")}</small>
      </div>
      <p class="start-account-wait"><span>${tr("ブラウザに同じ番号が出たら［この PC をつなぐ］を押してください")
        .replace(/^(.+?出たら)(.+)$/, '<span class="start-account-phrase">$1</span><span class="start-account-phrase">$2</span>')}</span></p>
      <div class="start-account-acts">
        <a class="btn sm" href="${esc(pend.verify_url + query)}" target="_blank" rel="noopener">${tr("ブラウザで開き直す")}${I.arrow || ""}</a>
        <button type="button" class="btn sm acct-quiet" data-acct-cancel ${ACCT.busy ? "disabled" : ""}>${tr("やめる")}</button>
        <span class="start-account-left">${startSpinner()}<span data-start-account-left>${startAccountLeft(pend)}</span></span>
      </div></div>`;
  }
  const dis = ACCT.busy || ACCT.retryAt > Date.now() ? "disabled" : "";
  if (a?.key_invalid) return `<div class="start-account" data-start-account>
    <small>${tr("この PC の鍵が使えなくなりました。つなぎ直してください。")}</small>
    <div class="start-account-acts"><button type="button" class="btn primary" data-acct-reconnect ${dis}>${tr("つなぎ直す")}</button></div></div>`;
  return `<div class="start-account" data-start-account>
    ${hint ? `<small>${hint}</small>` : ""}
    ${a ? acctStartNotice(a) : ""}
    <div class="start-account-acts">
      <button type="button" class="btn" data-acct-connect ${dis}>${tr("アカウントを持っている")}</button>
      <button type="button" class="btn primary" data-acct-connect data-new="1" ${dis}>${tr("はじめて使う")}${I.arrow}</button>
    </div></div>`;
}

const startAccountNeeded = () => !!ACCT.data && (!ACCT.data.linked || !!ACCT.data.pairing || !!ACCT.data.key_invalid);

// Called on each pending poll: update the time left without redrawing the wizard.
function startAccountTick() {
  const el = document.querySelector("[data-start-account-left]"), pend = ACCT.data?.pairing;
  if (el && pend) el.textContent = startAccountLeft(pend);
}

/* "I already have an account" on the first screen: sign in, then choose how this PC is used. "carry" fills in the usual setup
 * with the values the person keeps with their account (tools/account_settings.py) and offers the projects their other PCs share;
 * "separate" starts empty. Both then go through the same screens as anyone else. The receiving is the one of task-sync.js. */
// state: "" not asked yet · "loading" · "ready" · "error". left: projects the person unticked. got: received here.
const START_SIGNIN = { owner: "", state: "", git: false, cloud: "", newer: 0, there: [], left: new Set(), got: [], failed: {}, busy: false, settings: null, pick: "" };
const startSigninLinked = (a = ACCT.data) => !!a?.linked && !a.pairing && !a.key_invalid;
const startSigninClash = (p) => PROJECTS.some((mine) => mine.id === p.id || mine.prefix === p.prefix);
const startSigninChosen = () => startSigninMode() === "carry" ? START_SIGNIN.there.filter((p) => !START_SIGNIN.left.has(p.id) && !startSigninClash(p)) : [];
// The choice survives a reload, and belongs to the account it was made with. look: the look has been saved since.
const startSigninKey = () => "focus-start-signin:" + D.root;
function startSigninStored() {
  try { return JSON.parse(localStorage.getItem(startSigninKey()) || "null"); } catch { return null; }
}
function startSigninMode() {
  const kept = startSigninStored();
  return kept && (!ACCT.data || (startSigninLinked() && kept.owner === accountIdentity(ACCT.data))) ? kept.mode : "";
}
const startSigninOn = () => !!startSigninMode();
const startSigninRemember = (patch) => localStorage.setItem(startSigninKey(), JSON.stringify({ ...startSigninStored(), ...patch }));
// What the account fills in, or null. Asking for it also loads it once.
function startSigninValues() {
  if (startSigninMode() !== "carry") return null;
  startSigninLoad();
  return START_SIGNIN.settings?.values || null;
}
const startSigninPaint = () => { if (route() === "start" && !START.draft && !START.saving) render(false); };
// The two choices are offered only where the account can hold something for this PC.
const startSigninOffers = () => !START_SIGNIN.git && !(START_SIGNIN.state === "ready" && START_SIGNIN.cloud === "off" && !START_SIGNIN.settings?.can);
const startSigninCarries = () => START_SIGNIN.state === "ready" && !!(START_SIGNIN.settings?.values || START_SIGNIN.there.length || START_SIGNIN.got.length);
const startSigninPick = () => !startSigninOffers() ? "separate" : START_SIGNIN.pick || startSigninMode()
  || (startSigninCarries() ? "carry" : START_SIGNIN.state === "ready" ? "separate" : "");

async function startSigninBegin() {
  const win = window.open("", "_blank");   // opened on the click, so the sign-in page is not blocked
  while (ACCT.loading) await new Promise((done) => setTimeout(done, 50));
  if (!ACCT.data) await loadAccount();
  startGo("account");
  if (startSigninLinked()) { win?.close(); return; }
  await accountConnect(win, undefined, false);
}

async function startSigninLoad() {
  if (!startSigninLinked()) return;
  const owner = accountIdentity(ACCT.data);
  if (START_SIGNIN.owner !== owner) Object.assign(START_SIGNIN, { owner, state: "", there: [], left: new Set(), got: [], failed: {}, settings: null, pick: "" });
  if (START_SIGNIN.state) return;
  START_SIGNIN.state = "loading";
  checkStartAgent("bridge-ai");   // a plan that includes DayShirube AI is ready by the time the AI step opens
  let here = null, found = null;
  try {
    here = await api("/api/task-sync");
    found = here.git ? { cloud: "git" } : await api("/api/task-sync?there=1");
  } catch { /* shown with a retry button */ }
  if (START_SIGNIN.owner !== owner) return;
  Object.assign(START_SIGNIN, { state: found && found.cloud !== "offline" ? "ready" : "error", git: !!here?.git, cloud: found?.cloud || "",
    newer: found?.newer || 0, there: found?.there || [], settings: found?.settings || null });
  startSigninPaint();
}

async function startSigninReceive() {
  if (START_SIGNIN.busy) return;
  START_SIGNIN.busy = true;
  START_SIGNIN.failed = {};
  render(false);
  for (const project of startSigninChosen()) {
    try {
      const done = await api("/api/task-sync", { action: "join", project: project.id });
      if (done.data) apply(done.data, false);
      START_SIGNIN.there = START_SIGNIN.there.filter((p) => p.id !== project.id);
      START_SIGNIN.got.push(project);
    } catch (e) { START_SIGNIN.failed[project.id] = e.code && e.code !== "offline" ? tsWhy(e.code) : tr("受け取れませんでした。もう一度試してください。"); }
    if (route() === "start") render(false);
  }
  while (START.loading) await new Promise((done) => setTimeout(done, 50));
  await loadStart(true);   // the project step may be answered now
  START_SIGNIN.busy = false;
  if (route() === "start") render(false);
}

function startSigninRow(p) {
  const got = START_SIGNIN.got.includes(p), clash = !got && startSigninClash(p), failed = START_SIGNIN.failed[p.id];
  const count = PROJECTS.find((mine) => mine.id === p.id)?.tasks.length || 0;
  const note = got ? tr("受け取りました · タスク {count} 件", { count }) : clash ? tsWhy("already_here") : failed || "";
  return `<li><label><input type="checkbox" data-start-receive-pick="${esc(p.id)}" ${got || (!clash && !START_SIGNIN.left.has(p.id)) ? "checked" : ""}
    ${got || clash || START_SIGNIN.busy ? "disabled" : ""}><span><b>${esc(p.name || p.id)}</b>${note ? `<small class="sub" ${failed ? 'role="alert"' : ""}>${esc(note)}</small>` : ""}</span></label></li>`;
}

const startSigninAgain = () => `<button type="button" class="btn sm" data-start-receive-again>${tr("もう一度確かめる")}</button>`;

// Above the form of the project step. The ticked projects are received by the button that continues.
function startSigninProjects() {
  if (startSigninMode() !== "carry") return "";
  startSigninLoad();
  const s = START_SIGNIN;
  if (!s.state || s.state === "loading") return `<div class="start-signin" role="status" aria-label="${esc(tr("確認しています…"))}">${loadingShape("lines")}</div>`;
  const newer = s.newer ? notice("info", tr("ほかに {count} 件あります。この PC の DayShirube を更新すると受け取れます", { count: s.newer })) : "";
  const body = s.state === "error" ? notice("warn", tr("ほかの PC のタスクを確認できませんでした"), startSigninAgain())
    : s.cloud === "no_plan" ? notice("info", tr("ほかの PC のタスクは、Cloud のプランで受け取れます"))
    : s.there.length || s.got.length ? `<h2>${tr("ほかの PC のタスク")}</h2><ul class="start-receive">${[...s.got, ...s.there].map(startSigninRow).join("")}</ul>${newer}` : newer;
  return body && `<div class="start-signin">${body}</div>`;
}
// Tasks from another PC are enough for the project step: a new project may stay empty then.
const startSigninCovers = () => !!START_SIGNIN.got.length && startSigninMode() === "carry" || !!startSigninChosen().length;

function startSigninWho() {
  const email = ACCT.data?.email;
  return `<p class="start-signin-who" title="${esc(tr("ここでは変えられません"))}">${I.lock}${email ? `<bdi>${esc(email)}</bdi>` : tr("アカウントにつなぎました")}</p>`;
}

function startSigninBody() {
  if (!startSigninLinked()) return startAccountLink();
  startSigninLoad();
  const s = START_SIGNIN, pick = startSigninPick(), ready = s.state === "ready", carries = startSigninCarries();
  if (!startSigninOffers()) return `<div class="start-signin">${startSigninWho()}<p>${s.git ? esc(tsWhy("git_sync")) : tr("名前や働く時間は、この PC で新しく決めます。")}</p></div>`;
  const values = s.settings?.values;
  const card = (id, icon, title, note, off = false) => `<label class="start-use${off ? " off" : ""}"><input type="radio" name="start-use" value="${id}" ${pick === id && !off ? "checked" : ""} ${off ? "disabled" : ""}>
    <span class="start-use-ic" aria-hidden="true">${icon}</span><span class="start-use-t"><b>${tr(title)}</b><small>${note}</small></span></label>`;
  const carry = s.state === "error" ? tr("いまは確認できません") : !ready ? tr("確認しています…")
    : values ? tr("名前・見た目・働く時間を、入力済みにします") : carries ? tr("ほかの PC のタスクを選べます") : tr("引き継げる設定は、まだありません");
  const how = s.state === "error" ? startSigninAgain()
    : ready && !values && s.settings?.can ? `<p>${tr("いつもの PC の［設定 → アカウント］で「ほかの PC に引き継ぐ」をオンにすると、名前なども引き継げます。")}</p>${startSigninAgain()}` : "";
  return `<div class="start-signin">${startSigninWho()}
    <div class="start-uses" role="radiogroup" aria-label="${esc(tr("この PC をどう使いますか？"))}" aria-busy="${!ready && s.state !== "error"}">
      ${card("carry", I.down, "いつもの設定を引き継ぐ", carry, !carries)}
      ${card("separate", I.user, "この PC は分ける", tr("会社用など。アカウントとプランだけ同じにします"))}</div>${how}</div>`;
}

const startSigninTitle = () => !startSigninLinked() ? "アカウントにログイン" : startSigninOffers() ? "この PC をどう使いますか？" : "アカウントにつなぎました";
const startSigninActions = () => startButton("intro", "戻る")
  + (startSigninLinked() ? `<button type="button" class="btn primary" data-start-use-go ${startSigninPick() ? "" : "disabled"}>${tr("続ける")}</button>`
    : startButton("welcome", "ログインせずに進む"));

async function startSigninGo() {
  const mode = startSigninPick();
  if (!mode || START.saving) return;
  startSigninRemember({ owner: accountIdentity(ACCT.data), mode, look: false });
  START.look = null;
  const language = startSigninValues()?.language;
  if (language && language !== uiLanguage && UI_LANGUAGES[language]) await startSetLanguage(language);
  if (route() === "start") startGo("welcome");
}

// The mark on a value that came with the account. It goes away as soon as the value is changed here.
const startCarried = (key, same) => startSigninValues()?.[key] === undefined ? ""
  : `<span class="badge start-carried" data-start-carried="${key}" ${same ? "" : "hidden"}>${tr("引き継ぎ")}</span>`;
const START_CARRIED_WITH = { work_start: ["work_start", "work_end"], lunch_start: ["lunch_start", "lunch_end"] };
const startCarriedSame = (key, v) => (START_CARRIED_WITH[key] || [key]).every((k) => (v[k] || "") === (startSigninValues()?.[k] || ""));
const startCarriedPaint = (form, v) => form.querySelectorAll("[data-start-carried]").forEach((el) => { el.hidden = !startCarriedSame(el.dataset.startCarried, v); });
// The hours form until it is saved here: what the account holds, over the defaults of a new workspace.
function startCarriedHours(values) {
  const kept = (!startIsDone("hours") || startHandoff().hours_deferred) && startSigninValues();
  if (!kept) return values;
  const filled = { ...values, ...Object.fromEntries(["name", "work_start", "work_end", "focus_time"].filter((k) => kept[k]).map((k) => [k, kept[k]])) };
  if (kept.lunch_start && kept.lunch_end) return { ...filled, no_lunch: false, lunch_start: kept.lunch_start, lunch_end: kept.lunch_end };
  return "lunch_start" in kept ? { ...filled, no_lunch: true, lunch_start: "", lunch_end: "" } : filled;
}
function startCarriedLook(skins) {
  const kept = startSigninStored()?.look ? null : startSigninValues();
  if (!kept) return null;
  const has = { skin: (id) => !id || skins.some((p) => p.id === id), accent: (id) => !id || LOOK_ACCENTS.some(([k]) => k === id),
    accent_scope: (id) => LOOK_SCOPES.some(([k]) => k === id), theme: (id) => LOOK_THEMES.some(([k]) => k === id) };
  return Object.fromEntries(Object.keys(has).filter((k) => k in kept && has[k](kept[k])).map((k) => [k, kept[k]]));
}

document.addEventListener("click", (event) => {
  const el = event.target;
  if (!(el instanceof Element)) return;
  if (el.closest("[data-start-signin]")) startSigninBegin();
  else if (el.closest("[data-start-use-go]")) startSigninGo();
  else if (el.closest("[data-start-receive-again]")) { START_SIGNIN.state = ""; render(false); }
});
document.addEventListener("change", (event) => {
  if (event.target.name === "start-use") { START_SIGNIN.pick = event.target.value; render(false); return; }
  const id = event.target.dataset?.startReceivePick;
  if (!id) return;
  START_SIGNIN.left[event.target.checked ? "delete" : "add"](id);
  render(false);
});
