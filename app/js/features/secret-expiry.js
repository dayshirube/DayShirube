/* The last day of the tokens in the vault: on the calendar, in the vault list and, when it is near, on Today.
 * Only names and days are shown, never values. On this PC only: the phone and other devices cannot read the vault. */
"use strict";

let secretDueAsked = false;
/** The tokens that have a last day. The first call loads the list and draws the screens that show the days again. */
function secretsDated() {
  if (!SEC.list) {
    if (!secretDueAsked && icsAvailable()) {
      secretDueAsked = true;
      apiGet("/api/secrets").then((j) => {
        SEC.list ||= j.secrets; SEC.lock = j.lock || SEC.lock;
        if (SEC.list.some((s) => s.expires) && ["today", "week", "calendar"].includes(route())) render(false);
      }).catch(() => { /* the memo pad reports a vault that cannot be opened */ });
    }
    return [];
  }
  return SEC.list.filter((s) => s.expires);
}
const secretsDue = (day) => secretsDated().filter((s) => s.expires === iso(day));
const SECRET_SOON = 14, SECRET_NEAR = 3;
const secretDaysLeft = (s) => Math.round((pd(s.expires) - TODAY) / 864e5);
const secretDueChips = (day) => secretsDue(day).map((s) => `<div class="cal-chip sec-due" title="${esc(tr("🔒{0} の有効期限", { 0: s.name }))}">${I.key}<span>${esc(s.name)}</span></div>`).join("");
const secretDueRows = (day) => secretsDue(day).map((s) => `<button type="button" class="mtg sec-due" data-sec-renew="${esc(s.name)}" title="${tr("新しい値と期限を入れる")}">${I.key}<span>${esc(s.name)}</span></button>`).join("");

/** The day in the vault list, marked when it is near (SECRET_SOON days) or over. */
function secretExpiryBadge(s) {
  if (!s?.expires) return "";
  const left = secretDaysLeft(s);
  return `<span class="sec-exp${left < 0 ? " over" : left <= SECRET_SOON ? " soon" : ""}">${left < 0 ? tr("期限切れ {0}", { 0: s.expires }) : tr("期限 {0}", { 0: s.expires })}</span>`;
}

// Closing a notice on Today hides it until the next stage: two weeks before, three days before, and after the last day.
// A new last day starts over, because the day is part of the mark.
const SECRET_SEEN_KEY = "focus-secret-expiry-seen";
const secretStage = (left) => left < 0 ? "over" : left <= SECRET_NEAR ? "near" : "soon";
const secretMark = (s) => `${s.expires} ${secretStage(secretDaysLeft(s))}`;
function secretSeen() {
  try { const v = JSON.parse(localStorage.getItem(SECRET_SEEN_KEY) || "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; }
}
/** The notices on Today, the nearest day first. */
function secretDueBanner() {
  const seen = secretSeen();
  const near = secretsDated().filter((s) => secretDaysLeft(s) <= SECRET_SOON && seen[s.name] !== secretMark(s)).sort((a, b) => a.expires.localeCompare(b.expires));
  if (!near.length) return "";
  return `<div class="sec-notices reveal">${near.map((s) => {
    const left = secretDaysLeft(s), v = { name: `<b>🔒${esc(s.name)}</b>`, day: esc(mdw(pd(s.expires))), count: left };
    const text = left < 0 ? tr("{name} の有効期限が切れました（{day}）", v) : left === 0 ? tr("{name} の有効期限は今日までです", v) : tr("{name} の有効期限まであと{count}日（{day}）", v);
    return notice(left <= SECRET_NEAR ? "warn" : "info", `${text}${s.note ? ` <small class="sub">${esc(s.note)}</small>` : ""}`,
      `<button type="button" class="btn sm" data-sec-renew="${esc(s.name)}">${tr("新しい値を入れる")}</button>${xBtn(`data-sec-seen="${esc(s.name)}"`, tr("閉じる"))}`);
  }).join("")}</div>`;
}
document.addEventListener("click", (e) => {
  const b = e.target instanceof Element && e.target.closest("[data-sec-seen]"), s = b && secFind(b.dataset.secSeen);
  if (!s?.expires) return;
  // Names that left the vault are dropped here, so the marks do not pile up
  const seen = Object.fromEntries(Object.entries(secretSeen()).filter(([name]) => secFind(name)));
  try { localStorage.setItem(SECRET_SEEN_KEY, JSON.stringify({ ...seen, [s.name]: secretMark(s) })); } catch { /* shown again next time */ }
  const stage = secretStage(secretDaysLeft(s));
  if (stage !== "over") toast(stage === "soon" ? tr("期限の3日前に、もう一度知らせます") : tr("期限が切れたら、もう一度知らせます"));
  render(false);
});

document.addEventListener("click", async (e) => {
  const b = e.target instanceof Element && e.target.closest("[data-sec-renew]");
  if (!b) return;
  e.preventDefault();
  const s = secFind(b.dataset.secRenew);
  if (s && await secEdit({ name: s.name, note: s.note, expires: s.expires, rename: s.name, title: tr("トークンを更新") })) {
    if (typeof closeDrawer === "function") closeDrawer();
    render(false);
  }
});
