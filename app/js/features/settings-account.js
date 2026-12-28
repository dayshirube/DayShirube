/* Bridge — 設定の「アカウント」（#/settings?tab=account）。この PC を DayShirube のアカウントに結びつけ、今のプランと値段を出す。
 * 申し込み・支払いと解約は、ブラウザで入口の /billing（Stripe）を開く。有料かどうかの判定は入口だけで、ここは表示するだけ。
 * サーバーは tools/account.py（/api/account）。結びつけは tools/remote.py の cloud_* をそのまま使う。 */
"use strict";

const ACCT = { data: null, loading: false, error: "", busy: false, pollTimer: null, seen: 0, pending: null,
  expired: false, lastNew: false, retryAt: 0, retryTimer: null, justLinked: false };

// The browser opening or closing is never evidence of a payment.
function rememberAccount(a) {
  const previous = ACCT.data;
  if ((previous && accountIdentity(previous) !== accountIdentity(a)) ||
      (ACCT.pending && ACCT.pending.owner !== accountIdentity(a)) || (a.key_invalid && !previous?.key_invalid)) {
    ACCT.pending = null;
    trialUsageRequest = null;
    document.querySelector("dialog.acct-dialog")?.close();
    document.querySelectorAll(".usage-budget details, .usage-plan details, .acct-exit, .acct-catalog details").forEach(el => { el.open = false; });
    if (previous?.linked) {
      START_BUY.opened = false;
      ACCT.justLinked = false;
      REMOTE.data = null;
    }
  }
  ACCT.data = a;
  const pending = ACCT.pending;
  if (!pending || a.warning || a.key_invalid || !a.plan) return;
  const plan = a.plan;
  const updated = pending.topup ? a.allowance?.purchased_remaining_microusd > pending.balance
    : pending.target ? plan.active && plan.plan === pending.target
    : plan.plan !== pending.plan || plan.cancel_at !== pending.cancel || plan.status !== pending.status;
  if (updated) ACCT.pending = null;
}

function accountPending() {
  if (!ACCT.pending) return "";
  const disabled = ACCT.busy || ACCT.loading ? "disabled" : "";
  return `<div class="notice" data-acct-pending role="status">
    <p>${ACCT.error || ACCT.data?.warning || ACCT.data?.key_invalid ? tr("プランを確認できません") : tr("手続きの反映を確認中です。反映まで時間がかかる場合があります。")}</p>
    <div class="acct-actions"><button class="btn sm" data-acct-refresh ${disabled}>${tr("再確認")}</button>
    <button class="btn sm" data-acct-stop ${disabled}>${tr("確認を終了")}</button></div></div>`;
}

async function loadAccount(force = false) {
  if (ACCT.loading || ACCT.busy || ((ACCT.data || ACCT.error) && !force)) return;
  ACCT.loading = true;
  try { rememberAccount(await api("/api/account")); ACCT.error = ""; ACCT.seen = Date.now(); }
  catch (e) { ACCT.error = e.message; }
  ACCT.loading = false; if (acctShown()) render(false);
}

// Getting started shows the same linking inline (start-account.js).
const acctShown = () => route() === "settings" ? ["account", "usage", "developer", "remote", "ai"].includes(setTab())
  : route() === "start" ? !!document.querySelector("#view [data-start-account]")
  : !!document.querySelector("#view [data-plan-shelf]");   // the plan shelf on My packs (pack-plan.js)

async function accountPost(body, done) {
  if (ACCT.busy || ACCT.loading) return null;
  ACCT.busy = true; render(false);
  let j = null;
  try {
    j = await api("/api/account", body);
    rememberAccount(j.account);
    ACCT.error = "";
    if (body.action === "disconnect") { REMOTE.data = null; REMOTE.error = ""; }
    ACCT.seen = Date.now();
    if (done) toast(done, "ok");
  } catch (e) {
    if (body.action === "refresh") ACCT.error = e.message;
    toast(tr("できませんでした: {0}", { 0: tr(e.message) }), "err");
  }
  ACCT.busy = false; render(false);
  return j;
}

// 外のページ（入口・Stripe）をブラウザの新しいタブで開く。押した瞬間に窓を開けておき、URL はあとで入れる（ポップアップの遮断を避ける）
function accountOpen(url, win) {
  if (!url) { win?.close(); return; }
  if (win && !win.closed) { win.opener = null; win.location.href = url; return; }
  window.open(url, "_blank", "noopener");
}

const acctYen = (n) => n === 0 ? "¥0" : n ? `¥${Number(n).toLocaleString(uiLocale())}` : "—";
const acctDate = (s, timeZone) => s ? new Date(s * 1000).toLocaleDateString(uiLocale(), { dateStyle: "medium", timeZone }) : "";

function loadSettingsAccount() {
  loadAccount(!ACCT.error && Date.now() - ACCT.seen > 60000);
}

function settingsAccount() {
  if (!SERVED) return "";
  loadSettingsAccount();
  const a = ACCT.data;
  const origin = new URLSearchParams(location.hash.split("?")[1]).get("start");
  const phone = origin === "phone";
  const returnToStart = phone || origin === "1";
  const back = returnToStart ? `<a class="btn" href="#/start?step=${phone ? "phone" : "ai"}&from=account">${tr("はじめにに戻る")}</a>` : "";
  if (!a) return back + `<section class="panel" role="status">${ACCT.error
    ? `<p>${esc(ACCT.error)}</p><button class="btn sm" data-settings-reload>${tr("再試行")}</button>`
    : loadingShape("form")}</section>`;
  if (a.pairing) accountPoll();
  const support = (a.warning || ACCT.error || a.key_invalid) ? `<p><a class="btn sm" href="#/settings?tab=support" data-set-tab="support">${tr("お問い合わせ・返信を確認")}</a></p>` : "";
  if (returnToStart) {
    const hint = phone ? (a.linked ? tr("プランを確認したら、はじめに戻ってスマホをつないでください。") : tr("この PC をつないでから、はじめに戻ってください。"))
      : !a.linked ? tr("PC の接続は無料です。接続後、プランと利用状況から申し込めます。")
      : a.plan?.ai ? tr("利用中のプランを確認し、はじめに戻って［接続を確認する］を押してください。")
      : tr("PC は接続済みです。招待で試す方は、はじめに戻って［接続を確認する］を押してください。");
    const guide = a.pairing || a.key_invalid || a.warning || (a.linked && !a.plan) ? "" : `<p class="sub" role="status">${hint}</p>`;
    return back + guide + accountCard(a, true) + accountUsageLink() + support;
  }
  return accountCard(a) + accountCarryPanel(a) + taskSyncPanel(a) + (!a.linked && !a.pairing ? accountUsageLink() : "") + support;
}

// What fills in the setup of the person's next PC (tools/account_settings.py). TS.there is loaded by the panel below it.
function accountCarryPanel(a) {
  const s = a.linked && !a.key_invalid && !a.pairing && TS.there?.settings;
  if (!s || (!s.can && !s.on)) return "";
  const elsewhere = s.values && !s.on;
  return `<section class="panel reveal acct-carry" style="--i:1">
    <header class="panel-head"><h2 id="acct-carry-title">${tr("ほかの PC に引き継ぐ")}</h2>
      <label class="ds-switch"><input type="checkbox" role="switch" data-acct-carry ${s.on ? "checked" : ""} ${TS.busy ? "disabled" : ""} aria-labelledby="acct-carry-title"><span class="ds-switch-track" aria-hidden="true"></span></label></header>
    <p>${tr("次の PC の最初の設定で、名前・働く時間・見た目が入力済みになります。")}</p>
    <p class="sub">${tr("預けるのは、名前・勤務時間・昼休み・集中したい時間帯・表示言語・着せ替えだけです。運営者が技術的には読める形で預かり、オフにすると消します。")}</p>
    ${elsewhere ? notice("info", tr("ほかの PC の設定を預かっています。オンにすると、この PC の内容に置き換わります。"), `<button type="button" class="btn sm" data-acct-carry-forget ${TS.busy ? "disabled" : ""}>${tr("預けた設定を消す")}</button>`) : ""}</section>`;
}

async function accountCarrySet(on) {
  if (TS.busy) return;
  Object.assign(TS, { busy: tr("反映しています…"), loading: 0, turn: TS.turn + 1 });   // an answer from before the press must not undo it
  render(false);
  try {
    await api("/api/task-sync", { action: on ? "settings-keep" : "settings-forget" });
    TS.there.settings = { ...TS.there.settings, on, values: on ? TS.there.settings.values || {} : null };
    toast(tr(on ? "次の PC に引き継げるようにしました" : "預けた設定を消しました"), "ok");
  } catch (e) { toast(e.code ? tsWhy(e.code) : e.message, "err"); }
  TS.busy = "";
  tsLoad(true);
  render(false);
}
document.addEventListener("change", (event) => { if (event.target.matches?.("[data-acct-carry]")) accountCarrySet(event.target.checked); });
document.addEventListener("click", (event) => { if (event.target.closest?.("[data-acct-carry-forget]")) accountCarrySet(false); });

function accountUsageLink() {
  return `<a class="btn sm" href="#/settings?tab=usage" data-set-tab="usage">${I.chart}${tr("プランと利用状況")}${I.arrow}</a>`;
}

// 選ぶ欄のアイコンは押すと画像を選ぶ（拡大のボタンにしない）
const developerPickAvatar = (name, icon) => developerAvatar(name, icon).replace(/^<button[^>]*>/, '<span class="developer-avatar">').replace(/<\/button>$/, "</span>");

function developerSettings(profile) {
  return `<section class="panel acct-developer"><h2>${tr("開発者プロフィール")}</h2>
    <p class="sub">${tr("自動保存されます。名前とアイコンは新しく作るパックに載り、ID・ひとこと・リンクは開発者ページに出ます。")}</p>
    <form data-developer-form>
      <div class="acct-dev-icon">
        <label class="acct-dev-pick" data-tip="${esc(tr("アイコン画像を選ぶ|PNG・JPEG・WebP。正方形に切り取ります"))}">
          <span data-developer-preview>${developerPickAvatar(profile.author, profile.author_icon)}</span>
          <span class="acct-dev-pick-ic">${I.image}</span>
          <input type="file" name="image" accept="image/png,image/jpeg,image/webp" aria-label="${esc(tr("アイコン画像"))}">
        </label>
        ${iconBtn(I.trash, tr("画像を外す"), `data-developer-remove ${profile.author_icon ? "" : "hidden"}`)}
      </div>
      <div class="ds-fields acct-dev-fields">
        <label class="ds-field">${tr("開発者名")}<input class="ds-input" name="author" maxlength="60" value="${esc(profile.author || "")}"></label>
        <label class="ds-field">${tr("開発者 ID")}<input class="ds-input mono" name="id" maxlength="32" pattern="[a-z0-9][a-z0-9\\-]{1,31}" placeholder="tanaka-dev" dir="ltr" value="${esc(profile.id || "")}"></label>
        <label class="ds-field acct-dev-wide">${tr("ひとこと")}<textarea class="ds-input" name="bio" maxlength="160" rows="2">${esc(profile.bio || "")}</textarea></label>
        <label class="ds-field acct-dev-wide"><span>${tr("リンク")} <small>${tr("https・1行に1つ・3つまで")}</small></span><textarea class="ds-input mono" name="links" rows="2" dir="ltr" placeholder="https://example.com">${esc((profile.links || []).join("\n"))}</textarea></label>
      </div>
    </form>
    <div class="acct-dev-actions">
      <button type="button" class="btn sm" data-developer-page>${tr("開発者ページを見る")}</button>
      <button type="button" class="btn sm" data-developer-export ${profile.id ? "" : "disabled"} title="${esc(tr("置き場の catalog.json の developers に入れる形でコピーします"))}">${tr("置き場用にコピー")}</button>
    </div></section>`;
}

// 正方形に切り取り、size px の PNG にする（256: 自分の画面 / 128: 置き場 / 64: パック。tools/developer_profile.py）
function developerIcon(image, size) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const side = Math.min(image.width, image.height);
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, size, size);
  return canvas.toDataURL("image/png");
}

async function developerImage(file) {
  const image = await createImageBitmap(file);
  try {
    return { author_icon: developerIcon(image, 256), public_icon: developerIcon(image, 128), pack_icon: developerIcon(image, 64) };
  } finally { image.close(); }
}

const DEVELOPER_ICONS = { author_icon: "", public_icon: "", pack_icon: "" };

// 名前の確定と画像選択が続いても、変更した項目だけを順に反映する。
let developerWrites = Promise.resolve();

function paintDeveloper(profile) {
  D.developer_profile = { ...profile };
  const preview = document.querySelector("[data-developer-preview]");
  if (!preview) return;
  preview.innerHTML = developerPickAvatar(profile.author, profile.author_icon);
  document.querySelector("[data-developer-remove]").hidden = !profile.author_icon;
  document.querySelector("[data-developer-export]").disabled = !profile.id;
}

function saveDeveloper(change) {
  const account = ACCT.data;
  const sameAccount = () => ACCT.data?.linked === account.linked && ACCT.data?.key_id === account.key_id && ACCT.data?.cloud_url === account.cloud_url;
  developerWrites = developerWrites.then(async () => {
    if (!sameAccount()) return;
    const previous = ACCT.data.developer || {};
    const profile = { author: "", id: "", bio: "", links: [], ...DEVELOPER_ICONS, ...previous, ...change };
    if (change.file) {
      try { Object.assign(profile, await developerImage(change.file)); }
      catch { toast(tr("アイコンの画像を読み込めません"), "err"); return; }
      delete profile.file;
    }
    if (!sameAccount()) return;
    paintDeveloper(profile);
    try {
      const result = await api("/api/account", { action: "developer", ...profile });
      if (sameAccount()) {
        ACCT.data.developer = result.account.developer;
        paintDeveloper(ACCT.data.developer);
        toast(tr("保存しました"), "ok");
      }
    } catch (error) {
      if (sameAccount()) paintDeveloper(previous);
      toast(tr("できませんでした: {0}", { 0: tr(error.message) }), "err");
    }
  });
}

document.addEventListener("change", (event) => {
  const input = event.target;
  if (!input.closest("[data-developer-form]")) return;
  if (input.name === "author") saveDeveloper({ author: input.value.trim() });
  if (input.name === "id") {
    if (input.value && !input.checkValidity()) { toast(tr("開発者 ID は英小文字・数字・ハイフンの2〜32文字にしてください（例: tanaka-dev）"), "err"); return; }
    saveDeveloper({ id: input.value.trim() });
  }
  if (input.name === "bio") saveDeveloper({ bio: input.value.trim() });
  if (input.name === "links") saveDeveloper({ links: input.value.split("\n").map((x) => x.trim()).filter(Boolean) });
  if (input.name === "image" && input.files.length) {
    saveDeveloper({ file: input.files[0] });
    input.value = "";
  }
});

document.addEventListener("submit", (event) => {
  if (!event.target.matches("[data-developer-form]")) return;
  event.preventDefault();
  event.target.elements.author.blur();
});

document.addEventListener("click", (event) => {
  if (event.target.closest("[data-developer-remove]")) saveDeveloper({ ...DEVELOPER_ICONS });
  const profile = ACCT.data?.developer || {};
  const page = event.target.closest("[data-developer-page]");
  if (page) openDeveloperPage(profile.id, profile.author, page, profile);
  if (event.target.closest("[data-developer-export]") && profile.id) {
    const entry = { id: profile.id, name: profile.author || profile.id, icon: profile.public_icon || "", bio: profile.bio || "", links: profile.links || [] };
    copyText(JSON.stringify(entry, null, 2), tr("コピーしました"));
  }
});

const acctHost = (url) => { try { return new URL(url).host; } catch { return url || ""; } };
// 今どの入口につなごうとしているか（本番と試験の入口を取り違えないよう、いつも出す）
function acctEndpoint(url, isDefault) {
  return `<span class="acct-endpoint-chip" title="${esc(url)}">
    <span class="acct-endpoint-icon" aria-hidden="true">${I.globe}</span>
    <span class="acct-endpoint-info">
      <span class="acct-endpoint-caption">${tr("接続先")}${isDefault ? "" : ` <span class="badge">${tr("指定")}</span>`}</span>
      <code dir="ltr">${esc(acctHost(url))}</code>
    </span>
  </span>`;
}

// The server puts the reason inside its sentence: translate the sentence, keep the reason.
function acctWarning(text) {
  const reason = /^入口に届きません（([\s\S]*)）$/.exec(text || "");
  return reason ? tr("入口に届きません（{0}）", { 0: reason[1] }) : tr(text || "");
}
// つなぐ前の知らせ: 番号の期限切れ・入口の混雑（自動でやり直す）・入口に届かない
function acctStartNotice(a) {
  if (ACCT.retryAt > Date.now()) {
    return notice("info", tr("混み合っています。{0} 秒後にやり直します", { 0: `<b data-acct-retry-left>${Math.ceil((ACCT.retryAt - Date.now()) / 1000)}</b>` }),
      `<button class="btn sm acct-quiet" data-acct-retry-cancel>${tr("やめる")}</button>`);
  }
  if (ACCT.expired) {
    return notice("warn", tr("番号の期限が切れました"), `<button class="btn sm primary" data-acct-connect ${ACCT.lastNew ? 'data-new="1"' : ""}>${tr("新しい番号を出す")}</button>`);
  }
  return a.warning ? notice("warn", `<span title="${esc(acctWarning(a.warning))}">${tr("{0} に届きません", { 0: esc(acctHost(a.cloud_url)) })}</span>`) : "";
}

// 上のカード: つないでいない／つないでいる途中／つないだ、の3つの形
function accountCard(a, fromStart = false) {
  const dis = ACCT.busy || ACCT.retryAt > Date.now() ? "disabled" : "";
  const pend = a.pairing;
  if (pend) {
    const left = Math.max(0, Math.round(pend.expires - Date.now() / 1000));
    return `<section class="panel reveal acct-card acct-pairing" style="--i:0" aria-live="polite">
      <div class="acct-pulse" aria-hidden="true">${I.globe}</div>
      <div class="acct-main">
        <h2>${tr("ブラウザで続けてください")}</h2>
        <p class="sub">${tr("ブラウザに同じ番号が出たら［この PC をつなぐ］を押します。")}</p>
        ${pairCode(pend.code, tr("PC の確認番号（メールの6桁とは別）"))}
        <div class="acct-actions">
          <a class="btn sm" href="${esc(pend.verify_url)}" target="_blank" rel="noopener">${tr("ブラウザで開き直す")}</a>
          <span class="memo-spacer"></span>
          ${acctEndpoint(pend.url || a.cloud_url, a.cloud_default)}
          <span class="badge">${I.clock}${tr("あと {0} 分", { 0: Math.max(1, Math.ceil(left / 60)) })}</span>
          <button class="btn sm acct-quiet" data-acct-cancel ${ACCT.busy ? "disabled" : ""}>${tr("やめる")}</button>
        </div>
      </div></section>`;
  }
  if (!a.linked) {
    return `<section class="panel reveal acct-card" style="--i:0">
      <img class="acct-mark" src="brand/bridge-64.png" alt="" width="56" height="56">
      <div class="acct-main">
        <h2>${tr("このPCだけで利用中")}</h2>
        <p class="sub">${tr("DayShirube AI やスマホから使うときにつなぎます。")} ${tr("ブラウザでログインします。")}</p>
        ${acctStartNotice(a)}
        <div class="acct-actions">
          <button class="btn primary" data-acct-connect data-new="1" ${dis}>${tr("はじめて使う")} ↗</button>
          <button class="btn" data-acct-connect ${dis}>${tr("アカウントを持っている")}</button>
        </div>
        <details class="acct-endpoint" data-detail-key="account-endpoint">
          <summary>
            ${acctEndpoint(a.cloud_url, a.cloud_default)}
            <span class="btn sm acct-quiet acct-endpoint-toggle">${tr("接続先を変える")}<span aria-hidden="true">${I.right}</span></span>
          </summary>
          <form data-acct-endpoint>
            <label class="ds-field">${tr("入口の URL")}
              <input class="ds-input mono" type="url" name="url" dir="ltr" spellcheck="false" required placeholder="https://…" value="${esc(a.cloud_url)}" ${dis}>
            </label>
            <button type="submit" class="btn" ${dis}>${tr("この接続先につなぐ")}</button>
          </form>
        </details>
      </div></section>`;
  }
  const p = a.plan || {};
  const who = a.email || tr("アカウント");
  const badge = a.key_invalid || ACCT.error ? "" : p.active ? `<span class="badge st-done">${I.check}${esc(p.plan_name || "")}</span>` : a.plan?.plan ? `<span class="badge">${tr("無料")}</span>` : "";
  const keyLine = a.key_id ? `<small class="sub">${tr("この PC {0} · 鍵の期限 {1}", { 0: `<code dir="ltr">${esc(a.key_id)}</code>`, 1: esc(acctDate(a.key_expires)) })}</small>` : "";
  const warn = a.key_invalid ? notice("warn", tr("この PC の鍵が期限切れか、取り消されています。いったん外して、つなぎ直してください。"))
    : a.warning ? notice("warn", esc(acctWarning(a.warning))) : "";
  return `<section class="panel reveal acct-card" style="--i:0">
    <div class="acct-avatar" aria-hidden="true">${I.user}</div>
    <div class="acct-main">
      <div class="acct-title"><h2 class="acct-email">${esc(who)}</h2>${badge}</div>
      ${keyLine}${warn}
      ${ACCT.error || a.warning ? `<button class="btn sm" data-acct-refresh ${dis}>${tr("再確認")}</button>` : ""}
      ${!fromStart && ACCT.justLinked && !a.key_invalid ? notice("ok", tr("つながりました"), `<a class="btn sm primary" href="#/chat" data-acct-try>${tr("チャットで試す")}${I.arrow}</a>`) : ""}
      <div class="acct-actions">
        ${!fromStart ? accountUsageLink() : ""}
        ${a.key_invalid ? `<button class="btn sm primary" data-acct-reconnect ${dis}>${tr("つなぎ直す")} ↗</button>` : ""}
        ${a.desktop && !a.key_invalid ? `<button class="btn sm" data-acct-devices>${I.shield}${tr("接続中のPC")}</button>`
          : `<button class="btn sm" data-acct-open="keys">${tr("接続中のPCをブラウザで管理")} ↗</button>`}
      </div>
      <details class="acct-exit" data-detail-key="account-exit">
        <summary>${tr("接続解除と退会")}</summary>
        <p class="sub">${tr("このPCを外しても契約は続きます。退会すると契約はすぐに終了し、クラウドの登録データが消えます。端末のタスクやメモは残ります。")}</p>
        <div class="acct-actions">
          <button class="btn sm" data-acct-disconnect ${dis}>${tr("このPCの接続を解除")}</button>
          <button class="btn sm acct-quiet" data-acct-open="close">${tr("ブラウザで退会の確認へ")} ↗</button>
        </div>
      </details>
    </div></section>`;
}

function accountRenewal(plan) {
  if (!plan.active) return "";
  const end = plan.cancel_at || plan.period_end;
  const date = end ? esc(acctDate(end, "Asia/Tokyo")) : "";
  const label = !date ? "" : plan.cancel_at ? tr("解約予定日 {0}（日本時間）", { 0: date }) : tr("次の更新 {0}（日本時間）", { 0: date });
  const warning = plan.status === "past_due" ? `<b class="acct-warn-text">${tr("お支払いを確認できていません")}</b>` : "";
  return label || warning ? `<small class="sub">${[label, warning].filter(Boolean).join(" · ")}</small>` : "";
}

function accountBillingUrl(a, plan) {
  if (!a?.billing_url || !plan) return a?.billing_url;
  const url = new URL(a.billing_url);
  url.searchParams.set("plan", plan);
  return url.href;
}

function accountBillingButton(a) {
  return a.plan?.active && a.billing_url && !a.key_invalid && !ACCT.error ? `<button class="btn sm" data-acct-open="billing" ${ACCT.pending ? "disabled" : ""}>${tr("プラン変更・支払い・解約")} · Stripe ↗</button>` : "";
}

// プランのカード（無料・AI・Cloud・セット）。今のプランは薄い塗りで示す
function accountPlans(a) {
  const plans = a.plans || [];
  const cur = a.linked && !a.key_invalid ? a.plan?.plan : null;
  const canBuy = !ACCT.error && !a.warning && a.billing_url && cur === "free" && a.billing && plans.some((p) => p.id !== "free" && p.price > 0);
  const icons = { free: I.home, ai: I.spark, cloud: I.globe, set: I.board };
  const card = (p) => {
    const on = p.id === cur;
    const name = p.id === "free" ? tr("ローカル（OSS）") : tr(p.name);
    const included = Number.isSafeInteger(p.included_microusd) && p.included_microusd > 0 ? tr("毎月のAI利用枠") : "";
    return `<article class="acct-plan${on ? " on" : ""}" data-plan="${esc(p.id)}"${on ? ' aria-current="true"' : ""}>
      <div class="acct-plan-head"><span class="acct-symbol" aria-hidden="true">${icons[p.id] || I.ticket}</span>
        <h3>${esc(name)}</h3>${on ? `<span class="acct-plan-tag">${I.check}${tr("今のプラン")}</span>` : ""}</div>
      <div class="acct-price">${p.price == null ? `<small>${tr("料金未掲載")}</small>` : acctYen(p.price)}${p.price > 0 ? `<small>${tr(" / 月")}</small>` : ""}</div>
      <ul>${included ? `<li>${I.check}<span>${esc(included)}</span></li>` : ""}${(p.features || []).map((f) => `<li>${I.check}<span>${esc(tr(f))}</span></li>`).join("")}</ul>
      ${canBuy && p.id !== "free" && p.price > 0 ? `<button class="btn sm" data-acct-open="billing" data-buy-plan="${esc(p.id)}" ${ACCT.pending ? "disabled" : ""}>${tr("ブラウザで申し込む")} ↗</button>` : ""}</article>`;
  };
  const fold = a.plan?.active && !a.key_invalid;
  return `<section class="panel reveal acct-catalog" style="--i:1">
    ${fold ? `<details data-detail-key="plan-comparison"><summary>${tr("プランを比較")}</summary>` : ""}
    <div class="panel-head">${fold ? "" : `<h2>${tr("プランを比較")}</h2>`}${a.test ? `<span class="badge st-waiting">${tr("テスト中・請求は発生しません")}</span>` : ""}<span class="memo-spacer"></span>
      ${DSUI.refresh(tr("読み直す"), { data: { acctRefresh: "" }, busy: !!ACCT.busy })}</div>
    ${plans.length ? `<div class="acct-plans">${plans.map(card).join("")}</div>` : `<p class="sub">${tr("料金一覧を取得できませんでした。少し待ってから読み直してください。")}</p>`}
    ${plans.some((p) => p.price > 0) && !a.billing ? `<p class="sub">${tr("現在、新規のお申し込みは受け付けていません。")}</p>` : ""}
    ${canBuy ? `<p class="sub">${tr("申し込み後はこの画面に戻り、プランが変わらなければ少し待って［読み直す］を押してください。")}</p>` : ""}
    ${plans.length && a.billing ? `<div class="acct-catalog-foot"><p class="acct-fine">${I.shield}<span>${tr("支払いは Stripe で手続きします。")}</span></p>
      </div>` : ""}
    ${fold ? "</details>" : ""}
  </section>`;
}

// つなぐのを待つあいだ、結びついたかを数秒おきに聞く
function accountPoll() {
  if (ACCT.pollTimer !== null) return;
  ACCT.pollTimer = setTimeout(async () => {
    try {
      if (ACCT.busy || !ACCT.data?.pairing) return;
      const code = ACCT.data.pairing.code;
      const j = await api("/api/account", { action: "poll" });
      if (ACCT.data?.pairing?.code !== code || ACCT.busy) return;
      rememberAccount(j.account);
      if (j.result === "ok") {
        REMOTE.data = null; REMOTE.error = "";
        ACCT.seen = Date.now(); ACCT.justLinked = true;
        toast(tr("アカウントにつなぎました"), "ok");
        window.dispatchEvent(new CustomEvent("bridge:account-linked"));
      } else if (j.result && j.result !== "pending") {
        ACCT.expired = true;   // カードに［新しい番号を出す］を出す
      }
      if (j.result === "pending" && route() === "start") startAccountTick();
      else if (acctShown()) render(false);
    } catch {
      // 通信が切れたままでも、期限を過ぎたコードを表示し続けない。
      if (ACCT.data?.pairing && ACCT.data.pairing.expires <= Date.now() / 1000) {
        ACCT.data.pairing = null; ACCT.expired = true;
        if (acctShown()) render(false);
      }
    } finally {
      ACCT.pollTimer = null;
      if (ACCT.data?.pairing) accountPoll();
    }
  }, 3000);
}

// win: 押した瞬間に開けておいた窓（自動のやり直しでは null。そのときはカードの［ブラウザで開き直す］から開く）
async function accountConnect(win = window.open("", "_blank"), url, isNew = ACCT.lastNew) {
  ACCT.lastNew = !!isNew; ACCT.expired = false; ACCT.justLinked = false;
  const j = await accountPost({ action: "connect", url, new: ACCT.lastNew });
  if (j?.retry_after) { win?.close(); accountRetry(j.retry_after, url); return; }
  accountOpen(j?.open, win);
}

// 入口が混んでいる（429）: 言われた秒数を数え、0 になったら自動でもう一度出してもらう
function accountRetry(seconds, url) {
  clearInterval(ACCT.retryTimer);
  ACCT.retryAt = Date.now() + seconds * 1000;
  render(false);
  ACCT.retryTimer = setInterval(() => {
    const left = Math.ceil((ACCT.retryAt - Date.now()) / 1000);
    const el = document.querySelector("[data-acct-retry-left]");
    if (left > 0) { if (el) el.textContent = left; return; }
    clearInterval(ACCT.retryTimer); ACCT.retryTimer = null; ACCT.retryAt = 0;
    accountConnect(null, url);
  }, 1000);
}

document.addEventListener("submit", (e) => {
  if (!e.target.matches("[data-acct-endpoint]")) return;
  e.preventDefault();
  accountConnect(undefined, e.target.elements.url.value.trim(), false);
});

document.addEventListener("click", async (e) => {
  if (e.target.closest("[data-acct-stop]")) { ACCT.pending = null; render(false); return; }
  const payment = e.target.closest('[data-acct-topup], [data-acct-open="billing"]');
  if (payment) {
    const a = ACCT.data;
    if (ACCT.pending || ACCT.busy || ACCT.loading || ACCT.error || !a?.linked || !a.plan || a.warning || a.key_invalid) {
      e.preventDefault(); return;
    }
    ACCT.pending = { owner: accountIdentity(a), topup: payment.hasAttribute("data-acct-topup"), balance: a.allowance?.purchased_remaining_microusd,
      target: payment.dataset.buyPlan, plan: a.plan.plan, status: a.plan.status, cancel: a.plan.cancel_at };
    // Let the native link navigate before repainting the tab.
    setTimeout(() => { if (ACCT.pending && acctShown()) render(false); }, 0);
  }
  const connect = e.target.closest("[data-acct-connect]");
  if (connect) { accountConnect(undefined, undefined, connect.dataset.new === "1"); return; }
  if (e.target.closest("[data-acct-retry-cancel]")) { clearInterval(ACCT.retryTimer); ACCT.retryTimer = null; ACCT.retryAt = 0; render(false); return; }
  if (e.target.closest("[data-acct-try]")) ACCT.justLinked = false;
  const connection = ACCT.data?.connection;
  if (e.target.closest("[data-acct-reconnect]")) {
    if (!await askOk(tr("この PC の鍵を外して、もう一度つなぎますか？"), { ok: tr("つなぎ直す") })) return;
    const win = window.open("", "_blank");
    const j = await accountPost({ action: "disconnect", connection });
    if (j) accountConnect(win, undefined, false); else win?.close();
    return;
  }
  if (e.target.closest("[data-acct-cancel]")) { accountPost({ action: "cancel" }); return; }
  if (e.target.closest("[data-acct-refresh]")) { accountPost({ action: "refresh" }); return; }
  if (e.target.closest("[data-acct-disconnect]")) e.target.closest("dialog.acct-dialog")?.close();
  if (e.target.closest("[data-acct-disconnect]") && await askOk(tr("この PC をアカウントから外しますか？（スマホからも開けなくなります。もう一度つなぐにはログインが要ります）"))) {
    accountPost({ action: "disconnect", connection }, tr("外しました")); return;
  }
  const o = e.target.closest("[data-acct-open]");
  if (o && ACCT.data) accountOpen({
    keys: ACCT.data.keys_url, billing: accountBillingUrl(ACCT.data, o.dataset.buyPlan), close: ACCT.data.close_url || ACCT.data.cloud_url + "/account/delete",
  }[o.dataset.acctOpen]);
});

// Stripe や入口から戻ってきたら、プランを読み直す（申し込みの反映をすぐ見せる。30秒に1回まで）
window.addEventListener("focus", () => {
  if (route() !== "settings" || !["account", "usage", "remote", "ai"].includes(setTab()) || !ACCT.data?.linked) return;
  if (!ACCT.pending && Date.now() - ACCT.seen < 30000) return;
  accountPost({ action: "refresh" });
});

// Web-only gateways keep their own authenticated confirmation pages.
function trialConsentControl(info) {
  const label = tr("無料試用のデータ送信を確認する");
  const inline = info.desktop || (route() === "settings" && ACCT.data?.desktop);
  return inline ? `<button class="btn sm" type="button" data-acct-consent data-web="${esc(info.consent_url)}">${label}</button>`
    : `<a class="btn sm" href="${esc(info.consent_url)}" target="_blank" rel="noopener noreferrer">${label} ↗</a>`;
}

const accountIdentity = a => JSON.stringify([a?.cloud_url, a?.connection || a?.key_id || a?.email, !!a?.linked]);
const desktopOp = (op, data = {}) => api("/api/account", { action: "desktop", connection: ACCT.data?.connection, op, ...data });

async function accountDialog(devices, fallback) {
  if (document.querySelector("dialog.acct-dialog")) return;
  const dlg = document.createElement("dialog");
  const title = devices ? tr("接続中のPC") : tr("無料試用のデータ送信を確認する");
  const owner = accountIdentity(ACCT.data);
  dlg.className = "ask acct-dialog";
  dlg.setAttribute("aria-label", title);
  dlg.innerHTML = `<div class="acct-dialog-body"><div class="panel-head"><h2>${title}</h2>
    ${closeBtn("data-close", { escKey: true })}</div>
    <div data-content aria-live="polite">${loadingShape("lines")}</div></div>`;
  document.body.appendChild(dlg);
  dlg.addEventListener("close", () => dlg.remove(), { once: true });
  dlg.querySelector("[data-close]").onclick = () => dlg.close();
  showDismissibleDialog(dlg);
  const box = dlg.querySelector("[data-content]");
  const failed = () => {
    if (owner !== accountIdentity(ACCT.data)) { dlg.close(); return; }
    box.innerHTML = `<p>${tr("確認できませんでした。画面を開き直してください。")}</p>
      <a class="btn sm" href="${esc(fallback)}" target="_blank" rel="noopener noreferrer">${tr("ブラウザで開く")} ↗</a>`;
  };
  async function read() {
    try {
      const data = await desktopOp(devices ? "devices" : "disclosure");
      if (!dlg.open || owner !== accountIdentity(ACCT.data)) { dlg.close(); return; }
      if (devices) {
        box.innerHTML = data.devices.map(pc => `<div class="acct-device">
          <div><b>${pc.current ? tr("この PC") : "PC"} <code>${esc(pc.id.slice(0, 8))}</code></b>
          <small class="sub">${tr("鍵の期限")} ${esc(acctDate(pc.expires, "Asia/Tokyo"))}</small></div>
          ${pc.current ? `<button class="btn sm" data-acct-disconnect>${tr("このPCの接続を解除")}</button>`
            : `<a class="btn sm" href="${esc(fallback)}?revoke=${encodeURIComponent(pc.id)}" target="_blank" rel="noopener noreferrer">${tr("ブラウザで解除を確認")} ↗</a>`}
          </div>`).join("") + `<p class="sub">${tr("解除したPCからは接続できなくなります。契約は続きます。")}</p>`;
        return;
      }
      // Use the same versioned notice as the gateway, without accepting controls or styles from it.
      const content = DOMPurify.sanitize(data.html, { RETURN_DOM_FRAGMENT: true,
        ALLOWED_TAGS: ["h1","section","p","ul","li","strong","details","summary","br","a"],
        ALLOWED_ATTR: ["href"], ALLOW_DATA_ATTR: false });
      if (!content.querySelector("details") || !content.querySelector("li")) throw new Error();
      for (const a of content.querySelectorAll("a")) {
        if (a.protocol !== "https:") a.removeAttribute("href");
        else { a.target = "_blank"; a.rel = "noopener noreferrer"; }
      }
      box.replaceChildren(content);
      const agree = document.createElement("button");
      agree.className = "btn primary";
      agree.textContent = tr("OpenAI への送信に同意して使う");
      box.appendChild(agree);
      agree.onclick = async () => {
        if (agree.disabled || owner !== accountIdentity(ACCT.data)) { dlg.close(); return; }
        agree.disabled = true;
        try {
          const result = await desktopOp("agree", { agree: true, version: data.version, confirm: data.confirm });
          if (!result.agreed) throw new Error();
          dlg.close();
          trialUsageRequest = null;
          if (route() === "start") await checkStartAgent("bridge-ai");
          render(false);
        } catch { failed(); }
      };
    } catch { failed(); }
  }
  if (devices) {
    const refresh = () => { if (dlg.open) read(); };
    window.addEventListener("focus", refresh);
    dlg.addEventListener("close", () => window.removeEventListener("focus", refresh), { once: true });
  }
  await read();
}

document.addEventListener("click", e => {
  const consent = e.target.closest("[data-acct-consent]");
  if (consent) accountDialog(false, consent.dataset.web);
  if (e.target.closest("[data-acct-devices]")) accountDialog(true, ACCT.data.keys_url);
});

// Settings > General > Profile: the person's own picture, shown under the sidebar. Kept in the workspace
// (data/profile_icon.png), apart from the developer icon that packs publish.
function settingsMeIcon() {
  const icon = meIcon();
  return `<label class="acct-dev-pick" data-tip="${esc(tr("アイコン画像を選ぶ|PNG・JPEG・WebP。正方形に切り取ります"))}">
      ${developerPickAvatar(SETTINGS.data?.profile?.name || ME.name, icon)}
      <span class="acct-dev-pick-ic">${I.image}</span>
      <input type="file" data-me-icon-file accept="image/png,image/jpeg,image/webp" aria-label="${esc(tr("アイコン画像"))}">
    </label>
    ${iconBtn(I.trash, tr("画像を外す"), `data-me-icon-remove ${icon ? "" : "hidden"}`)}`;
}

let meIconWrites = Promise.resolve();   // one at a time, so the last choice wins

function saveMeIcon(file) {
  meIconWrites = meIconWrites.then(async () => {
    let icon = "";
    if (file) {
      try {
        const image = await createImageBitmap(file);
        try { icon = developerIcon(image, 128); } finally { image.close(); }
      } catch { toast(tr("アイコンの画像を読み込めません"), "err"); return; }
    }
    try {
      const result = await api("/api/settings", { profile: { icon } });
      hydrate(result.data);
      renderChrome();
      bridgeEmit("data");
      toast(tr("保存しました"), "ok");
    } catch (error) {
      toast(tr("できませんでした: {0}", { 0: tr(error.message) }), "err");
    }
    const box = document.querySelector("[data-me-icon]");   // only this row: the other fields may hold a draft
    if (box) box.innerHTML = settingsMeIcon();
  });
}

document.addEventListener("change", (event) => {
  const input = event.target.closest?.("[data-me-icon-file]");
  if (input?.files[0]) saveMeIcon(input.files[0]);
});
document.addEventListener("click", (event) => {
  if (event.target.closest?.("[data-me-icon-remove]")) saveMeIcon(null);
});
