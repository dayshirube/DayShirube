/* Bridge — 設定（#/settings）。左の欄（一般・アカウント・通知・AI・自動・連携・スマホ）で切り替える。選んだ欄は #/settings?tab=… に残す。
 * 一般＝表示言語とプロフィール、通知、AI＝DayShirube AI（API キーと代金・使える量の枠）と使える AI。アカウント（プラン）は settings-account.js、連携は settings-integrations.js、スマホは settings-remote.js。サーバーは tools/settings.py。
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。 */
"use strict";

const SETTINGS = { data: null, loading: false, saving: false, previewingSound: false, error: null, checkedAt: 0 };

async function loadSettings(force = false) {
  if (!SERVED || SETTINGS.loading || ((SETTINGS.data || SETTINGS.error) && !force)) return;
  SETTINGS.loading = true; SETTINGS.error = null;
  try { SETTINGS.data = await api("/api/settings"); } catch (e) { SETTINGS.error = e.message || tr("読み込めませんでした"); }
  SETTINGS.checkedAt = Date.now();
  SETTINGS.loading = false; if (route() === "settings") render(false);
}

// 設定の欄（左の並び。狭い画面では上）。選んだ欄は URL に残し、読み直しても同じ欄を開く
const SET_TABS = [["general", "一般", "sliders"], ["look", "見た目", "palette"], ["projects", "プロジェクト", "folder"], ["account", "アカウント", "user"], ["usage", "プランと利用状況", "chart"], ["notify", "通知", "bell"], ["ai", "AI", "spark"], ["auto", "自動", "clock"], ["data", "データ管理", "folder"], ["network", "通信", "globe"], ["integrations", "連携", "link"], ["remote", "スマホ", "phone"], ["developer", "開発者", "code"], ["support", "お問い合わせ", "help"], ["about", "アプリ情報", "info"]];
const setTab = () => { const t = new URLSearchParams(location.hash.split("?")[1] || "").get("tab"); if (t === "account" && location.hash.includes("section=plans")) return "usage"; return SET_TABS.some(([k]) => k === t) ? t : "general"; };

function viewSettings() {   // 画面の題は上の帯に出るので、見出しの行は作らない
  const tab = setTab();
  if (!SERVED && !["look", "about"].includes(tab)) return `<div class="readonly-note reveal">${I.alert}<span><code>python3 tools/tasks.py serve</code> ${tr("経由（http://localhost:8765）で使えます。")}</span></div>`;
  requestAnimationFrame(() => {
    const nav = document.querySelector(".set-nav");
    const active = nav?.querySelector('[aria-selected="true"]');
    if (!active || nav.scrollWidth <= nav.clientWidth) return;
    const box = nav.getBoundingClientRect(), item = active.getBoundingClientRect();
    if (item.left < box.left || item.right > box.right) nav.scrollLeft += (item.left + item.right - box.left - box.right) / 2;
  });
  if (tab === "usage") loadSettingsAccount();
  if (!["account", "remote", "developer", "support", "look", "about", "projects", "data", "network"].includes(tab)) loadSettings(tab === "usage" && Date.now() - SETTINGS.checkedAt > 60000);
  const nav = `<nav class="set-nav" role="tablist" aria-label="${tr("設定")}">${SET_TABS.map(([k, name, icon]) => `<a href="#/settings?tab=${k}" data-set-tab="${k}" role="tab"${k === tab ? ' class="on" aria-selected="true"' : ""}>${I[icon] || ""}<span>${esc(tr(name))}</span>${k === "developer" && D.bridge?.git ? depsBadge() : ""}</a>`).join("")}</nav>`;
  return `<div class="set-layout">${nav}<div class="set-main" data-set-main="${tab}">${settingsBody(tab)}</div></div>`;
}

function settingsBody(tab) {
  if (tab === "data") return settingsPackData();
  if (tab === "network") return settingsNetwork();   // settings-network.js
  if (tab === "projects") return settingsProjects();
  if (tab === "remote") return typeof settingsRemote === "function" ? settingsRemote() : "";   // settings-remote.js
  if (tab === "account") return typeof settingsAccount === "function" ? settingsAccount() : "";   // settings-account.js
  if (tab === "support") return settingsSupport();
  if (tab === "about") return settingsAbout();
  if (tab === "look") return typeof settingsLook === "function" ? settingsLook() : "";   // look.js
  if (tab === "usage") return settingsUsage(SETTINGS.data?.ai);
  if (tab === "developer") return typeof settingsDeveloper === "function" ? settingsDeveloper() : "";   // settings-developer.js
  const lang = tab === "general" ? languageSettings() : "";
  if (SETTINGS.error) return lang + `<div class="readonly-note reveal">${I.alert}<span>${esc(SETTINGS.error)}</span><button class="btn sm" data-settings-reload>${tr("再試行")}</button></div>`;
  const s = SETTINGS.data;
  if (!s?.ai) return lang + loadingShape("form");
  if (tab === "notify") return settingsNotify(s.prefs);
  if (tab === "ai") return settingsAI(s.ai, s.prefs, s.chat);
  if (tab === "auto") return settingsAuto(s.prefs);   // settings-auto.js
  if (tab === "integrations") return typeof settingsIntegrations === "function" ? settingsIntegrations(s.prefs) : "";   // settings-integrations.js
  return lang + settingsProfile(s.profile);
}

// 欄の切り替え: 画面全体の切り替えの動きは出さず、中身だけ描き直して上に戻す（戻るボタンで前の欄へ）
document.addEventListener("click", (e) => {
  const a = e.target.closest?.("[data-set-tab]"); if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  if (a.dataset.setTab === setTab() && a.getAttribute("href") === location.hash && !releaseOpen()) return;   // from an article, the tab leads back to About
  history.pushState(history.state, "", a.getAttribute("href"));
  render(false); window.scrollTo(0, 0);
});

// AI の欄（settingsAI）は settings-ai.js

// 新しい会話の許可（preferences.chat_mode）。会話の中で変えたものはその会話だけ
const SET_CHAT_MODES = [["safe", "データの変更は確認", "ファイルの書き換えやタスクの更新の前に、承認カードで確認します"],
  ["auto", "おまかせ", "AI の判断で進めます（DayShirube AI はデータの変更も確認しません）"]];
function settingsChatMode(x) {
  const title = tr(x.labels.chat_mode), cur = SET_CHAT_MODES.find(([v]) => v === x.values.chat_mode) || SET_CHAT_MODES[0];
  const items = SET_CHAT_MODES.map(([v, name, note]) => ({ attrs: `data-set-chat-mode="${v}"`, name: tr(name), note: tr(note), slideNote: true, on: v === cur[0] }));
  return `<div class="set-agent"><div><label for="set-chat-mode"><b>${esc(title)}</b></label></div><span class="memo-spacer"></span>
    ${pickHtml({ id: "set-chat-mode", label: tr(cur[1]), cap: title, capHidden: true, title, down: true,
      cls: "set-pick set-pick-end", disabled: SETTINGS.saving, groups: [{ items }] })}</div>`;
}

// 画面のボタン（学ぶ・作業開始など）から AI に頼むとき（preferences.ask_mode）
const SET_ASK_MODES = [["draft", "下書きに入れる", "依頼文を確かめ、AI やモデルを選んでから送ります"],
  ["send", "すぐ送る", "ボタンを押すと、そのまま AI に送ります"]];
function settingsAskMode(x) {
  const title = tr(x.labels.ask_mode), cur = SET_ASK_MODES.find(([v]) => v === x.values.ask_mode) || SET_ASK_MODES[0];
  const items = SET_ASK_MODES.map(([v, name, note]) => ({ attrs: `data-set-ask-mode="${v}"`, name: tr(name), note: tr(note), slideNote: true, on: v === cur[0] }));
  return `<div class="set-agent"><div><label for="set-ask-mode"><b>${esc(title)}</b></label></div><span class="memo-spacer"></span>
    ${pickHtml({ id: "set-ask-mode", label: tr(cur[1]), cap: title, capHidden: true, title, down: true,
      cls: "set-pick set-pick-end", disabled: SETTINGS.saving, groups: [{ items }] })}</div>`;
}

function settingsAutoHandoff(prefs, agents, key) {
  const title = tr(prefs.labels[key]);
  const picker = `set-${key}`;
  const codexSource = key === "codex_auto_handoff";
  const targets = [codexSource ? ["claude", "Claude Code"] : ["codex", "Codex"], ["antigravity", "Antigravity"]];
  const value = prefs.values[key];
  const options = [
    { id: "off", name: tr("自動で引き継がない"), ok: true },
    ...targets.map(([id, name]) => ({ id, name, ok: agents.some((a) => a.id === id && a.ok) })),
  ];
  const selected = options.find((o) => o.id === value) || options[0];
  const items = options.map(({ id, name, ok }) => ({
    attrs: `data-set-auto-handoff="${id}" data-set-handoff-key="${key}" ${ok ? "" : "disabled"}`,
    name, note: ok ? id === "antigravity" ? tr("テキストのみ") : "" : tr("未設定"), on: id === selected.id,
  }));
  return `<div class="set-agent"><div><label for="${picker}"><b>${esc(title)}</b></label>
    <small class="sub">${tr("選んだ AI に依頼と引き継ぎメモを送り、同じ会話で一度だけ続けます。")}</small></div>
    ${pickHtml({ id: picker, label: selected.name, cap: title, capHidden: true, title, down: true,
      cls: "set-pick set-pick-end", disabled: SETTINGS.saving, groups: [{ items }] })}</div>`;
}

// Both settings tabs edit the same local budget.
function settingsQuotaControls(a) {
  const q = a.quota, dis = SETTINGS.saving ? "disabled" : "";
  const form = `<form class="set-quota-form" data-set-quota>${tr("月 $")}${DSUI.stepper({ name: "quota", disabled: SETTINGS.saving, value: q ? q.monthly_usd : "", min: 0, max: 1000, placeholder: tr("なし"), label: tr("月の予算（ドル）") })}<button class="btn sm" type="submit" ${dis}>${tr("保存")}</button></form>`;
  if (!q) return form;
  return `<div class="set-quota-actions">${form}<button class="btn sm" data-set-quota-topup ${dis}>${tr("今月の予算目安を +${0}", { 0: a.topup_usd })}</button></div>`;
}

function settingsQuotaAmounts(q) {
  return `<small class="sub">$${q.used_usd.toFixed(2)} / $${q.total_usd.toFixed(0)}${q.extra_usd ? tr("（足した分 ${0}）", { 0: q.extra_usd }) : ""}</small>`;
}

function settingsQuota(a) {
  const q = a.quota, controls = settingsQuotaControls(a);
  if (!q) return `${controls} <small class="sub">${tr("自分のAPIキーで使う月の予算です。")}</small>`;
  const left = q.remaining_pct;
  return `<div class="set-quota"><div class="set-quota-head"><b>${tr("残り")} ${left}%</b>${settingsQuotaAmounts(q)}
      ${q.over ? `<span class="badge st-waiting">${I.alert}${tr("軽いモデルで動作中")}</span>` : ""}</div>
    ${barLine(left, { cls: "set-quota-bar", tone: left <= 20 ? "warn" : "" })}
    ${controls}</div>`;
}
async function settingsSaveQuota(body, done) {
  if (SETTINGS.saving) return;
  SETTINGS.saving = true; render(false);
  try {
    const j = await api("/api/settings", body);
    SETTINGS.data = j.settings; apply(j.data, false); toast(done, "ok");
  } catch (e) { toast(tr("保存できませんでした: {0}", { 0: e.message }), "err"); }
  SETTINGS.saving = false; render(false);
}

// A recurring meeting as one line: { every: "day" | "week" | "biweek", day, time, title } (an older server sends the finished line)
function settingsMeeting(m) {
  if (typeof m === "string") return m;
  const i = SET_WD.findIndex(([k]) => k === m.day), day = i < 0 ? m.day || "" : uiLanguage === "ja" ? SET_WD[i][1] : uiWeekday(new Date(2024, 0, i + 1));
  return [m.every === "day" ? tr("毎日") : tr(m.every === "week" ? "毎週{0}" : "隔週{0}", { 0: day }), m.time, m.title].filter(Boolean).join(" ");
}

const SET_WD = [["mon", "月"], ["tue", "火"], ["wed", "水"], ["thu", "木"], ["fri", "金"], ["sat", "土"], ["sun", "日"]];
// 週の区切り: チャットと同じ選び方。選んだ値もプロフィールとして自動保存する。
const setWdName = (i) => uiWeekday(new Date(2024, 0, i + 1), "long");
function settingsWeekEndPick(cur) {
  const i = Math.max(0, SET_WD.findIndex(([k]) => k === cur));
  return `<input type="hidden" name="week_end" value="${SET_WD[i][0]}">` + pickHtml({ icon: "cal", label: setWdName(i), down: true, cls: "set-pick", title: tr("週の区切り"),
    groups: [{ items: SET_WD.map(([k], j) => ({ attrs: `data-set-weekend="${k}"`, name: setWdName(j), on: j === i })) }] });
}
document.addEventListener("click", (e) => {
  const o = e.target.closest?.("[data-set-weekend]"); if (!o) return;
  const f = o.closest("form"), k = o.dataset.setWeekend, i = SET_WD.findIndex(([x]) => x === k);
  f.elements.week_end.value = k;
  const box = o.closest(".chat-pick");
  box.querySelector(".chat-pick-btn b").textContent = setWdName(i);
  box.querySelectorAll(".chat-pick-opt").forEach((x) => { const on = x === o; x.classList.toggle("on", on); x.setAttribute("aria-selected", on); x.querySelector("svg")?.remove(); if (on) x.insertAdjacentHTML("beforeend", I.check); });
  chatPickClose();
  settingsQueueProfile(f, true);
});

const SET_PROFILE = { draft: null, status: "", failed: false, inFlight: null, timer: 0 };

const SET_PROFILE_PERIODS = [
  ["work", "勤務時間"],
  ["breakfast", "朝食"],
  ["lunch", "昼休み"],
  ["dinner", "夕食"],
];
const SET_PROFILE_TIME = /^(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)$/;

// 24-hour text fields with the app's hours and minutes (js/core/time-menu.js). A native time field cannot hold 24:00.
function settingsClock(attrs, value, label, disabled = false) {
  return `<input type="text" class="set-clock" data-field-menu="time" data-daily ${attrs} value="${esc(value || "")}" aria-label="${esc(label)}" aria-required="true"
    placeholder="--:--" maxlength="5" autocomplete="off" inputmode="${matchMedia("(pointer: coarse)").matches ? "none" : "numeric"}" ${disabled ? "disabled" : ""}>`;
}
function settingsProfileTime(name, value) {
  const [key, edge] = name.split("_");
  const label = `${tr(SET_PROFILE_PERIODS.find(([id]) => id === key)[1])} ${tr(edge === "start" ? "開始" : "終了")}`;
  return settingsClock(`name="${name}" ${edge === "end" ? "data-end" : ""}`, value, label);
}

function settingsTimeRange(key, start, end, clearable = false) {
  return `<div class="set-period">${I.clock}${settingsProfileTime(`${key}_start`, start)}<span aria-hidden="true">–</span>${settingsProfileTime(`${key}_end`, end)}${clearable ? xBtn("data-set-period-clear", tr("時刻を解除")) : ""}</div>`;
}

function settingsProfilePeriod(key, start = "", end = "") {
  return `<dd class="set-work-hours" data-set-profile-period="${key}">${settingsTimeRange(key, start, end, key !== "work")}</dd>`;
}

document.addEventListener("click", (e) => {
  const clear = e.target.closest?.("[data-set-period-clear]");
  if (!clear) return;
  const clocks = clear.closest(".set-period").querySelectorAll(".set-clock");
  for (const el of clocks) el.value = el.defaultValue = "";
  clocks[0].focus();
  settingsQueueProfile(clear.form, true);
});

function settingsProfile(p) {
  if (!p) return "";
  p = { ...p, ...SET_PROFILE.draft };
  return `<form class="panel reveal" style="--i:1" data-set-profile><div class="panel-head"><h2>${I.user}${tr("プロフィール")}</h2></div>
    <dl class="setup-dl set-form">
      <dt>${tr("アイコン")}</dt><dd class="set-me-icon" data-me-icon>${settingsMeIcon()}</dd>
      <dt>${tr("名前")}</dt><dd><input type="text" name="name" value="${esc(p.name)}" maxlength="40" required></dd>
      ${SET_PROFILE_PERIODS.map(([key, label]) => `<dt>${tr(label)}</dt>${settingsProfilePeriod(key, p[`${key}_start`], p[`${key}_end`])}`).join("")}
      <dt>${tr("出社日")}</dt><dd class="set-days">${SET_WD.map(([k, n], i) => `<label><input type="checkbox" name="office_days" value="${k}" ${p.office_days.includes(k) ? "checked" : ""}>${uiLanguage === "ja" ? n : uiWeekday(new Date(2024, 0, i + 1))}</label>`).join("")}</dd>
      <dt>${tr("祝日")}</dt><dd class="set-holidays"><label class="ds-switch"><input type="checkbox" name="public_holidays" ${p.public_holidays ? "checked" : ""}><span class="ds-switch-track" aria-hidden="true"></span>${tr("日本の祝日を休日にする")}</label></dd>
      <dt>${tr("集中したい時間帯")}</dt><dd><input type="text" name="focus_time" value="${esc(tr(p.focus_time))}" maxlength="30" placeholder="${tr("午前")}"></dd>
      <dt>${tr("週の区切り")}</dt><dd>${settingsWeekEndPick(p.week_end)} <small class="sub">${tr("週報を締める日")}</small></dd>
      <dt>${tr("固定の会議")}</dt><dd>${p.meetings.length ? p.meetings.map((m) => `<div>${esc(settingsMeeting(m))}</div>`).join("") : `<span class="sub">${tr("なし")}</span>`}</dd>
    </dl>
    <div class="ask-actions" style="justify-content:flex-end" data-set-profile-feedback ${SET_PROFILE.status ? "" : "hidden"}>
      <small class="sub" role="status">${esc(SET_PROFILE.status)}</small>
      <button class="btn sm" type="submit" data-set-profile-retry ${SET_PROFILE.failed ? "" : "hidden"}>${tr("再試行")}</button>
    </div>
  </form>`;
}

// スイッチ1行（profile.yaml の preferences の1行。切り替えるとすぐ保存）。連携の欄でも使う
function setPrefSwitch(x, k, note = "", dis = false) {
  const label = esc(tr(x.labels[k]));
  return `<div class="set-agent"><div><b>${label}</b>${note ? `<small class="sub">${note}</small>` : ""}</div><span class="memo-spacer"></span>
    <label class="ds-switch"><input type="checkbox" data-set-pref="${k}" aria-label="${label}" ${x.values[k] ? "checked" : ""} ${dis || SETTINGS.saving ? "disabled" : ""}><span class="ds-switch-track" aria-hidden="true"></span></label></div>`;
}

function settingsNotifySound(x, canPreview) {
  const sounds = x.notify_sounds;
  if (!sounds?.length) return "";
  const key = x.notify_sound_key || "notify_sound_name";
  const title = tr(x.labels[key]);
  const current = sounds.includes(x.values[key]) ? x.values[key] : sounds[0];
  const items = sounds.map((name) => ({ attrs: `data-set-notify-sound="${esc(name)}" data-notify-sound-key="${esc(key)}"`, name, on: name === current }));
  return `<div class="set-agent">
    <label for="set-notify-sound"><b>${esc(title)}</b></label><span class="memo-spacer"></span>
    ${pickHtml({ id: "set-notify-sound", label: current, cap: title, capHidden: true, title, down: true,
      cls: "set-pick set-pick-end", disabled: !x.values.notify_sound || SETTINGS.saving, groups: [{ items }] })}
    ${canPreview ? iconBtn(I.play, tr("試聴"), `data-set-notify-preview="${esc(current)}" ${SETTINGS.saving || SETTINGS.previewingSound ? "disabled" : ""}`) : ""}
  </div>`;
}

function settingsNotify(x) {
  if (!x) return "";
  const canTest = x.notify_available && ["localhost", "127.0.0.1"].includes(location.hostname);
  return `<section class="panel reveal" style="--i:0"><div class="panel-head"><h2>${I.bell}${tr("通知")}</h2>
    ${canTest ? `<button class="btn sm" type="button" data-set-notify-test ${SETTINGS.saving ? "disabled" : ""}>${tr("テスト通知を送る")}</button>` : ""}</div>
    <div class="set-block">
      ${setPrefSwitch(x, "notify_os", x.notify_available ? "" : tr("この PC では使えません"), !x.notify_available)}
      ${x.labels.notify_chat ? setPrefSwitch(x, "notify_chat", "", !x.notify_available) : ""}
      ${x.labels.notify_ai_allowance ? setPrefSwitch(x, "notify_ai_allowance") : ""}
      ${setPrefSwitch(x, "notify_sound", "", !x.notify_available)}
      ${settingsNotifySound(x, canTest && x.notify_os_name === "mac")}
      ${setPrefSwitch(x, "notify_meetings")}
      <div class="set-agent"><div><b>${esc(tr(x.labels.notify_minutes))}</b></div><span class="memo-spacer"></span>${DSUI.stepper({ value: x.values.notify_minutes, min: 1, max: 120, unit: tr("分前"), label: tr(x.labels.notify_minutes), data: { setPrefNum: "notify_minutes" } })}</div>
      ${x.labels.notify_review ? `${setPrefSwitch(x, "notify_review")}${settingsReviewWhen(x)}` : ""}
    </div></section>`;
}

// 終業前の棚卸: 「終業の前（何分前）」か「時刻で指定（12:00〜23:59）」を選ぶ
function settingsReviewWhen(x) {
  const at = x.values.review_notify_at || "", dis = SETTINGS.saving || !x.values.notify_review;
  const mode = pickHtml({ cap: tr("棚卸を知らせるとき"), capHidden: true, label: at ? tr("時刻で指定") : tr("終業の前"), disabled: dis, cls: "set-pick set-pick-end",
    groups: [{ items: [{ attrs: 'data-set-review-mode="end"', name: tr("終業の前"), note: tr("勤務の終わりに合わせる"), on: !at }, { attrs: 'data-set-review-mode="at"', name: tr("時刻で指定"), note: tr("夜の作業のあとなど、決まった時刻に"), on: !!at }] }] });
  const value = at
    ? settingsClock('data-set-review-at min="12:00" max="23:59"', at, tr("棚卸を知らせるとき"), dis)
    : DSUI.stepper({ value: x.values.review_notify_minutes, min: 1, max: 120, unit: tr("分前"), label: tr(x.labels.review_notify_minutes), data: { setPrefNum: "review_notify_minutes" } });
  // 狭い幅では、説明を細く折り返さずに、選ぶ欄を下の行へ回す
  return `<div class="set-agent" style="flex-wrap:wrap"><div style="min-width:12em"><b>${esc(tr("棚卸を知らせるとき"))}</b><small class="sub">${tr("勤務日だけ。棚卸が済んだ日は知らせません")}</small></div><span class="set-agent-act" style="margin-left:auto">${mode}${value}</span></div>`;
}
document.addEventListener("click", (e) => {
  const m = e.target.closest?.("[data-set-review-mode]");
  if (!m) return;
  const cur = SETTINGS.data?.prefs?.values?.review_notify_at || "";
  chatPickClose();
  const want = m.dataset.setReviewMode === "at" ? (cur || "22:00") : "";
  if (want !== cur) settingsSavePref("review_notify_at", want);
});
document.addEventListener("change", (e) => {
  if (!e.target.matches?.("[data-set-review-at]")) return;
  if (e.target.value !== (SETTINGS.data?.prefs?.values?.review_notify_at || "")) settingsSavePref("review_notify_at", e.target.value);
});

async function settingsSavePref(key, value) {
  return settingsSaveChange({ pref: key, value });
}

async function settingsSaveChange(body) {
  if (SETTINGS.saving) return;
  SETTINGS.saving = true;
  try {
    const j = await api("/api/settings", body);
    SETTINGS.data = j.settings;
    if (body.chat_default && j.settings.chat) CH.agents = j.settings.chat.agents;
    apply(j.data, false); toast(tr("保存しました"), "ok");
  } catch (e) { toast(tr("保存できませんでした: {0}", { 0: e.message }), "err"); }
  SETTINGS.saving = false; render(false);
}
document.addEventListener("change", (e) => {
  const c = e.target.closest?.("[data-set-pref]"); if (c) { settingsSavePref(c.dataset.setPref, c.checked); return; }
  const n = e.target.closest?.("[data-set-pref-num]"); if (n) settingsSavePref(n.dataset.setPrefNum, +n.value);
});

function settingsProfileStatus(status, failed = false) {
  SET_PROFILE.status = status;
  SET_PROFILE.failed = failed;
  const feedback = document.querySelector("[data-set-profile-feedback]");
  if (!feedback) return;
  feedback.hidden = !status;
  feedback.querySelector('[role="status"]').textContent = status;
  feedback.querySelector("[data-set-profile-retry]").hidden = !failed;
}

function settingsQueueProfile(form, immediate) {
  clearTimeout(SET_PROFILE.timer);
  const fields = new FormData(form);
  const draft = Object.fromEntries(fields);
  draft.office_days = fields.getAll("office_days");
  draft.public_holidays = fields.has("public_holidays");
  // The two usual answers are shown translated and saved as the planner and the start screen know them
  draft.focus_time = ["午前", "午後"].find((x) => x === draft.focus_time || tr(x) === draft.focus_time) || draft.focus_time;
  const saved = SETTINGS.data.profile;
  if (!SET_PROFILE.inFlight && Object.keys(draft).every((key) => JSON.stringify(draft[key]) === JSON.stringify(saved[key]))) {
    SET_PROFILE.draft = null;
    if (SET_PROFILE.status !== tr("保存しました")) settingsProfileStatus("");
    return;
  }
  if (SET_PROFILE.inFlight && JSON.stringify(draft) === JSON.stringify(SET_PROFILE.inFlight)) {
    SET_PROFILE.draft = SET_PROFILE.inFlight;
    settingsProfileStatus(tr("保存中…"));
    return;
  }
  SET_PROFILE.draft = draft;

  const invalid = [...form.elements].some((el) => !el.validity.valid)
    || !draft.name.trim()
    || SET_PROFILE_PERIODS.some(([key]) => {
      const start = draft[`${key}_start`], end = draft[`${key}_end`];
      if (key !== "work" && !start && !end) return false;
      return !SET_PROFILE_TIME.test(start) || !SET_PROFILE_TIME.test(end)
        || (["breakfast", "dinner"].includes(key) && start >= end);
    });
  settingsProfileStatus(invalid ? tr("名前と時刻を確認してください") : tr("保存中…"));
  if (invalid) return;
  SET_PROFILE.timer = setTimeout(() => settingsSaveProfile(draft), immediate ? 0 : 500);
}

async function settingsSaveProfile(draft) {
  if (draft !== SET_PROFILE.draft) return;
  if (SET_PROFILE.inFlight || SETTINGS.saving) {
    SET_PROFILE.timer = setTimeout(() => settingsSaveProfile(draft), 150);
    return;
  }
  SET_PROFILE.inFlight = draft;
  try {
    const j = await api("/api/settings", { profile: draft });
    SETTINGS.data.profile = j.settings.profile;
    if (draft === SET_PROFILE.draft) {
      SET_PROFILE.draft = null;
      settingsProfileStatus(tr("保存しました"));
    }
    // 入力欄を描き直さず、入力中のフォーカスと取り消し履歴を保つ。
    if (route() === "settings" && setTab() === "general") {
      hydrate(j.data);
      renderChrome();
      bridgeEmit("data");
    } else {
      apply(j.data, false);
    }
  } catch (e) {
    if (draft === SET_PROFILE.draft) settingsProfileStatus(tr("保存できませんでした: {0}", { 0: e.message }), true);
  } finally {
    SET_PROFILE.inFlight = null;
  }
}
document.addEventListener("input", (e) => {
  const form = e.target.closest?.("[data-set-profile]");
  if (!form) return;
  // A time is judged when it is complete or left, not at its first digit
  if (e.isComposing || (e.target.matches(".set-clock") && !SET_PROFILE_TIME.test(e.target.value))) clearTimeout(SET_PROFILE.timer);
  else settingsQueueProfile(form, false);
});
document.addEventListener("change", (e) => {
  const form = e.target.closest?.("[data-set-profile]");
  if (form) settingsQueueProfile(form, true);
});
document.addEventListener("submit", (e) => {
  const f = e.target.closest?.("[data-set-profile]"); if (f) { e.preventDefault(); settingsQueueProfile(f, true); return; }
  const q = e.target.closest?.("[data-set-quota]");
  if (q) { e.preventDefault(); const v = Number(q.elements.quota.value.trim() || 0); settingsSaveQuota({ quota: v }, v ? tr("月の枠を ${0} にしました", { 0: v }) : tr("枠をなくしました")); }
});

async function settingsSetBridgeAI(on) {
  if (SETTINGS.saving) return;
  if (!on && !(await askOk(tr("DayShirube AI を使わない設定にしますか？（外部に送らなくなります）"), { ok: tr("使わない") }))) { render(false); return; }
  SETTINGS.saving = true; render(false);
  try {
    const j = await api("/api/settings", { bridge_ai: on });
    SETTINGS.data = j.settings; apply(j.data, false);
    toast(on ? tr("DayShirube AI を使います") : tr("DayShirube AI を止めました"), "ok");
  } catch (e) { toast(tr("保存できませんでした: {0}", { 0: e.message }), "err"); }
  SETTINGS.saving = false; render(false);
}

document.addEventListener("change", (e) => {
  const c = e.target.closest?.("[data-set-bridge-ai]"); if (c) settingsSetBridgeAI(c.checked);
});
document.addEventListener("click", async (e) => {
  if (e.target.closest("[data-settings-reload]")) {
    if (setTab() === "support") supportRefresh();
    else if (["account", "developer"].includes(setTab())) loadAccount(true);
    else loadSettings(true);
    return;
  }
  const chatMode = e.target.closest("[data-set-chat-mode]");
  if (chatMode) {
    chatPickClose();
    if (SETTINGS.saving || chatMode.getAttribute("aria-selected") === "true") return;
    await settingsSavePref("chat_mode", chatMode.dataset.setChatMode);
    if (typeof CH !== "undefined") CH.defaultMode = SETTINGS.data?.prefs?.values?.chat_mode || CH.defaultMode;
    return;
  }
  const askMode = e.target.closest("[data-set-ask-mode]");
  if (askMode) {
    chatPickClose();
    if (SETTINGS.saving || askMode.getAttribute("aria-selected") === "true") return;
    await settingsSavePref("ask_mode", askMode.dataset.setAskMode);
    if (typeof CH !== "undefined") CH.askMode = SETTINGS.data?.prefs?.values?.ask_mode || CH.askMode;
    return;
  }
  const handoff = e.target.closest("[data-set-auto-handoff]");
  if (handoff) {
    chatPickClose();
    const key = handoff.dataset.setHandoffKey;
    if (!handoff.disabled && handoff.getAttribute("aria-selected") !== "true") {
      await settingsSavePref(key, handoff.dataset.setAutoHandoff);
    }
    document.getElementById(`set-${key}`)?.focus();
    return;
  }
  const sound = e.target.closest("[data-set-notify-sound]");
  if (sound) {
    const picker = sound.closest(".chat-pick").querySelector("[data-chat-pick]");
    chatPickClose();
    if (picker.disabled || SETTINGS.saving) return;
    if (sound.getAttribute("aria-selected") === "true") { picker.focus(); return; }
    picker.disabled = true;
    sound.closest("section").querySelectorAll("[data-set-notify-test], [data-set-notify-preview]").forEach((button) => { button.disabled = true; });
    await settingsSavePref(sound.dataset.notifySoundKey, sound.dataset.setNotifySound);
    if (document.activeElement === document.body) $("#set-notify-sound")?.focus({ preventScroll: true });
    return;
  }
  const preview = e.target.closest("[data-set-notify-preview]");
  if (preview) {
    if (SETTINGS.saving || SETTINGS.previewingSound) return;
    SETTINGS.previewingSound = true;
    preview.disabled = true;
    const audio = new Audio("/api/notify/preview-sound?name=" + encodeURIComponent(preview.dataset.setNotifyPreview));
    try {
      await new Promise((resolve, reject) => {
        audio.addEventListener("ended", resolve, { once: true });
        audio.addEventListener("error", reject, { once: true });
        audio.play().catch(reject);
      });
    } catch {
      toast(tr("通知音を再生できませんでした"), "err");
    } finally {
      SETTINGS.previewingSound = false;
      const button = $("[data-set-notify-preview]");
      if (button) button.disabled = SETTINGS.saving;
    }
    return;
  }
  const test = e.target.closest("[data-set-notify-test]");
  if (test) {
    if (SETTINGS.saving) return;
    test.disabled = true;
    api("/api/notify/test", {}).then((r) => {
      if (r.shown) toast(tr("テスト通知を送信しました"), "ok");
      else toast(tr("テスト通知を送信できませんでした"), "err");
    }).catch(() => toast(tr("テスト通知を送信できませんでした"), "err"))
      .finally(() => { test.disabled = false; });
    return;
  }
  const forget = e.target.closest("[data-set-forget-approvals]");
  if (forget) {
    forget.disabled = true;
    api("/api/chat", { action: "forget-approvals" }).then(() => toast(tr("承認の記憶を消しました"), "ok"))
      .catch((err) => toast(err.message, "err")).finally(() => { forget.disabled = false; });
    return;
  }
  if (e.target.closest("[data-set-quota-topup]")) { settingsSaveQuota({ quota_topup: true }, tr("このPCの今月の予算目安を ${0} 増やしました", { 0: SETTINGS.data?.ai?.topup_usd })); return; }
  if (e.target.closest("[data-set-open-usage]")) { CL.agent = "codex-api"; CL.data = CL.cache["codex-api"] || null; try { localStorage.setItem("focus-cl-agent", "codex-api"); } catch {} }
});

// Local inventory only. Keep filenames out of the normal screen payload.
const PACK_DATA = { items: null, busy: false, error: false, selected: "", paths: [], confirm: "" };

function settingsPackData() {
  const s = PACK_DATA;
  if (!s.items && !s.busy && !s.error) packDataAction("list");
  const disabled = s.busy ? "disabled" : "";
  const title = `<div><div class="panel-head"><h2>${tr("データ管理")}</h2>${iconBtn(I.refresh, tr("再読み込み"), `data-record-action="list" ${disabled}`)}</div>`;
  const note = `<p class="sub">${tr("パックを停止したり、外したりしても記録は残ります。")}</p>`;
  if (s.error) return title + `<p role="alert">${tr("記録を確認できません。再読み込みしてください")}</p></div>`;
  if (!s.items) return title + loadingShape("rows") + "</div>";
  const labels = { active: tr("利用中"), paused: tr("停止中"), removed: tr("未インストール"), blocked: tr("確認できません") };
  const rows = s.items.map(r => {
    const open = s.selected === r.id;
    const button = (action, label, danger = false) => `<button type="button" class="btn sm${danger ? " danger" : ""}" data-record-action="${action}" data-record-id="${esc(r.id)}" ${disabled}>${esc(label)}</button>`;
    const actions = r.protected || r.state === "blocked" ? "" : button(open ? "close" : "preview", open ? tr("閉じる") : tr("詳細"));
    const size = r.size < 1024 ? r.size + " B" : r.size < 1048576 ? (r.size / 1024).toFixed(1) + " KB" : (r.size / 1048576).toFixed(1) + " MB";
    let body = r.protected ? `<small class="sub">${tr("保護された記録です")}</small>` : "";
    if (open) {
      const warning = tr("このパックの専用記録をすべて削除します。バックアップの履歴には残ります。");
      body = `<div style="overflow-wrap:anywhere">${r.name === r.id ? "" : `<small class="sub">${esc(r.id)}</small>`}
        <ul style="max-height:12rem;overflow:auto">${s.paths.map(p => `<li>${esc(p)}</li>`).join("")}</ul>
        ${r.count > s.paths.length ? `<p class="sub">${tr("先頭100件を表示")}</p>` : ""}
        ${s.confirm === r.id ? `<p role="alert">${warning}</p>${button("cancel", tr("キャンセル"))} ${button("delete", tr("すべて削除"), true)}`
        : `${button("export", tr("書き出す") + " (ZIP)")} ${r.state === "active" ? `<small class="sub">${tr("削除するにはパックを停止してください")}</small>` : button("confirm", tr("記録を削除"), true)}`}</div>`;
    }
    return settingsIntCard({ name: tr(r.name || r.id), icon: I.folder, status: labels[r.state],
      desc: r.count ? `${size} · ${tr("{0} ファイル", { 0: r.count })}` : "", on: r.state === "active", warn: r.state === "blocked", actions, body });
  }).join("");
  return title + note + `</div><section class="int-list" aria-busy="${s.busy}">${rows || `<p>${tr("記録はありません")}</p>`}</section>`;
}

async function packDataAction(action, id = "") {
  const s = PACK_DATA;
  if (s.busy) return;
  const row = s.items?.find(r => r.id === id);
  const path = "/api/pack-data", body = { action, id, version: row?.version };
  const paint = () => { if (route() === "settings" && setTab() === "data") render(false); };
  s.busy = true;
  if (s.items) {
    for (const btn of document.querySelectorAll("[data-set-main=data] [data-record-action]")) btn.disabled = true;
  }
  try {
    if (action === "export") {
      const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Focus": "1", ...window.screenAuthor?.headers() }, body: JSON.stringify(body) });
      if (!response.ok || response.headers.get("Content-Type") !== "application/zip") throw Error();
      const link = document.createElement("a");
      link.href = URL.createObjectURL(await response.blob());
      link.download = id + ".zip";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    } else if (action === "preview") {
      s.paths = (await api(path, body)).paths;
      s.selected = id;
    } else if (action === "close") {
      s.selected = "";
      s.paths = [];
    } else if (action === "list" || action === "delete") {
      if (action === "delete") {
        if (!id || s.confirm !== id || id !== s.selected) return;
        await api(path, { ...body, confirm: id });
        toast(tr("削除しました"));
      }
      s.selected = "";
      s.paths = [];
      s.items = (await api(path, { action: "list" })).items;
      s.error = false;
    }
    s.confirm = action === "confirm" ? id : "";
  } catch {
    Object.assign(s, { error: true, confirm: "", selected: "", paths: [], items: null });
  } finally {
    s.busy = false;
    paint();
  }
}

document.addEventListener("click", e => {
  const btn = e.target.closest("[data-set-main=data] [data-record-action]");
  if (btn && e.isTrusted) packDataAction(btn.dataset.recordAction, btn.dataset.recordId);
});
addEventListener("hashchange", () => {
  if (setTab() !== "data" || route() !== "settings") {
    Object.assign(PACK_DATA, { items: null, selected: "", paths: [], confirm: "", error: false });
  }
});
