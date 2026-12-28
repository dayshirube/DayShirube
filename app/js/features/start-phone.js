/* Optional Cloud registration. Only the wizard decision survives a reload. */
"use strict";

const startPhoneKey = () => "focus-start-phone:" + D.root;
const startPhoneChoice = () => localStorage.getItem(startPhoneKey());
let startPhone = null;

// Cloud comes with a plan or an invitation. A gateway from before cloud_access answers with the plan only.
const startPhoneAllowed = (account) => startBuyChoice() === "invite" || (account.cloud_access ?? account.plan?.cloud) === true;

// Signed in first, with Cloud: another PC is probably the one the phone opens, so staying with it is the first choice.
const startPhoneOther = () => startSigninOn() && startPhone?.stage === "ready";

function startPhoneBody() {
  const p = startPhone || {}, r = p.remote;
  const stage = p.stage || "loading";
  let content;
  if (stage === "success") {
    content = `<div class="start-phone-check" aria-hidden="true">${I.check}</div>
      <strong>${tr("スマホを登録しました")}</strong>
      <p>${esc(p.device)} · ${tr("スマホで「今日」が開きます。")}</p>
      <small>${tr("ホーム画面に追加するには、iPhone は Safari の共有、Android はブラウザのメニューから選びます。再登録が必要な場合があります。")}</small>`;
  } else if (stage === "scan") {
    const url = remotePairUrl(r, p.code);
    content = `<strong>${tr("スマホのアプリで［PC の DayShirube につなぐ］を開くか、カメラで読み取ってください。")}</strong>
      ${remoteApproveHtml(r)}
      ${remotePairQr(url)}
      <small>${tr("読み取れない場合は {url} を開き、下の番号を入力します。", { url: esc(r.cloud_url) })}</small>
      ${pairCode(p.code)}
      <small>${tr("発行から10分間有効です。番号や QR コードは共有しないでください。")}</small>`;
  } else {
    const title = {
      loading: "確認しています…", ready: "スマホでも「今日」を開く", wish: "スマホでも「今日」を開く",
      existing: "スマホは登録済みです", connecting: "DayShirube Cloud につないでいます…",
      expired: "番号が無効になりました。もう一度発行してください。",
      error: "接続を確認できませんでした。時間をおいて再試行してください。",
    }[stage];
    content = `<svg class="start-phone-icon" viewBox="0 0 100 80" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true">
      <rect x="5" y="11" width="66" height="47" rx="6"/><path d="M6 48h48M32 59l-3 9m15-9 3 9M21 68h32"/>
      <rect x="58" y="26" width="34" height="49" rx="6" fill="var(--surface)"/><path d="M71 32h8m-6 37h4"/>
      <path d="M68 50l5 5 10-12" stroke-width="4"/></svg>
      <strong>${tr(title)}</strong>
      ${stage === "existing" ? `<p>${esc(r.devices.map(d => d.name).join(" · "))}</p>` : ""}
      ${["ready", "wish"].includes(stage) ? `<p>${tr("外出先から予定やタスクを確認できます。AI を設定した場合はチャットも使えます。")}</p>
      ${stage === "wish" ? startWishToggle("cloud", "Cloud 機能を追加する", "スマホから使うのに必要です。申し込みは最後にまとめて行います。") :
        `<small>${tr(startPhoneOther() ? "スマホの接続先は PC 1台だけです。この PC に変えるときは、先にほかの PC の［設定 → スマホ］でオフにします。" : "スマホからのアクセスを許可すると、登録用の QR コードが表示されます。")}</small>`}` : ""}
      ${stage === "error" ? `<a href="#/settings?tab=remote">${tr("スマホの設定を開く")}</a>` : ""}`;
  }
  return `<div class="start-phone" data-phone-stage="${stage}" role="status" aria-live="polite">${content}</div>
    <p class="sub start-phone-note">${stage === "scan" ? tr("スマホ連携はオンです。登録を中断すると番号は無効になります。連携は設定の「スマホ」でオフにできます。") :
      tr("任意の設定です。スマホから使えるのは、この PC で DayShirube が起動している間だけです。")}</p>`;
}

function startPhoneActions() {
  const stage = startPhone?.stage;
  const button = (act, label, primary = false) =>
    `<button type="button" class="btn${primary ? " primary" : ""}" data-start-phone="${act}">${tr(label)}</button>`;
  if (stage === "success" || stage === "existing")
    return (stage === "existing" ? button("connect", "端末を追加") : "") + button("registered", "続ける", true);
  if (stage === "wish")
    return button("later", "あとで設定する") + `<button type="button" class="btn primary" data-start-phone="wish" ${startWish().cloud ? "" : "disabled"}>${tr("続ける")}</button>`;
  if (startPhoneOther()) return button("connect", "この PC につなぐ") + button("kept", "今のまま続ける", true);
  const primary = {
    ready: button("connect", "スマホをつなぐ", true),
    error: button("retry", "再試行", true), expired: button("connect", "新しい番号を出す", true),
  };
  return button("later", "あとで設定する") + (primary[stage] || "");
}

function startPhoneSet(p, stage) {
  if (p !== startPhone) return;
  p.stage = stage;
  render(false);
  if (stage === "success") {
    document.querySelector('[data-start-phone="registered"]')?.focus({ preventScroll: true });
  }
}

function startPhoneCancel(p) {
  if (!p.deviceId) return;
  const id = p.deviceId;
  p.deviceId = p.code = null;
  // The server only cancels this wizard's code, never a more recent one.
  api("/api/remote", { action: "cancel_setup_pair", device_id: id }).catch(() => {});
}

function startPhoneMount(name) {
  if (name === "start" && document.querySelector('#view [data-start-page="phone"]')) {
    if (!startPhone) {
      startPhone = { stage: "loading" };
      startPhoneRead(startPhone);
    }
  } else if (startPhone) {
    const p = startPhone;
    startPhone = null;
    clearTimeout(p.timer);
    startPhoneCancel(p);
  }
}

function startPhoneNeedsLink(r) {
  return !r.cloud_ready || r.cloud_key_rejected || (r.cloud_key_expires && r.cloud_key_expires <= Date.now() / 1000);
}

async function startPhoneRead(p, connect = false) {
  try {
    let r = await api("/api/remote");
    if (p !== startPhone) return;
    const asked = remoteApproveKey(p.remote) !== remoteApproveKey(r);
    p.remote = r;
    if (p.deviceId) {
      const device = r.devices.find(d => d.id === p.deviceId);
      if (device) {
        p.device = device.name;
        p.deviceId = p.code = null;
        localStorage.setItem(startPhoneKey(), "registered");
        REMOTE.data = null;
        return startPhoneSet(p, "success");
      }
      if (!r.pair_expires || r.pair_expires !== p.expires || r.pair_expires <= Date.now() / 1000) {
        startPhoneCancel(p);
        return startPhoneSet(p, "expired");
      }
      if (!r.cloud_connected || !r.remote || !r.remote_cloud) throw new Error("Disconnected");
      if (asked) render(false);   // a phone asked to be registered (remote-approve.js)
    } else {
      // Without Cloud on the account, the phone is only picked here and subscribed in the last step.
      if (startPhoneNeedsLink(r)) return startPhoneSet(p, "wish");
      if (!connect && p.stage !== "connecting") {
        const account = await api("/api/account");
        if (p !== startPhone) return;
        rememberAccount(account);
        if (!startPhoneAllowed(account)) return startPhoneSet(p, "wish");
        const active = r.remote && r.remote_cloud && r.cloud_connected;
        return startPhoneSet(p, active && r.devices.length ? "existing" : "ready");
      }
      if (connect) {
        const account = await api("/api/account");
        if (p !== startPhone) return;
        rememberAccount(account);
        if (account.key_invalid || !account.linked || !startPhoneAllowed(account)) return startPhoneSet(p, "wish");
        for (const pref of ["remote", "remote_cloud"]) {
          if (r[pref]) continue;
          r = (await api("/api/remote", { pref, value: true })).remote;
          REMOTE.data = ACCT.data = null;
          if (p !== startPhone) return;
        }
      }
      if (!r.remote || !r.remote_cloud || r.error || Date.now() > p.deadline) throw new Error("Cloud unavailable");
      if (r.cloud_connected && r.cloud_url) {
        if (!p.adding && r.devices.length) {
          p.remote = r;
          return startPhoneSet(p, "existing");
        }
        const j = await api("/api/remote", { action: "pair", setup: true });
        p.deviceId = j.device_id;
        if (p !== startPhone) return startPhoneCancel(p);
        if (!p.deviceId || !j.remote.pair_expires || !remotePairUrl(j.remote, j.code)) throw new Error("Registration unavailable");
        REMOTE.code = null;
        p.remote = j.remote;
        p.code = j.code;
        p.expires = j.remote.pair_expires;
        startPhoneSet(p, "scan");
      }
    }
    p.timer = setTimeout(() => startPhoneRead(p), 1500);
  } catch {
    startPhoneCancel(p);
    startPhoneSet(p, "error");
  }
}

document.addEventListener("click", e => {
  const act = e.target.closest("[data-start-phone]")?.dataset.startPhone;
  const p = startPhone;
  if (!act || !p) return;
  if (["later", "registered", "wish", "kept"].includes(act)) {
    if (act === "later") setStartWish({ cloud: false });
    localStorage.setItem(startPhoneKey(), act);
    startGo("next");
    return;
  }
  p.adding = p.stage === "existing";
  p.deadline = Date.now() + 30000;
  startPhoneSet(p, act === "retry" ? "loading" : "connecting");
  startPhoneRead(p, act !== "retry");
});
