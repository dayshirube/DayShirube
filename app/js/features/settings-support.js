// 設定内の問い合わせ。会話の見た目はチャットと共通、送受信は運営の受信箱を使う。
"use strict";

const SUPPORT = { scope: "current", identity: "", tickets: null, selected: null, messages: [],
  account: false, canSwitch: false, drafts: new Map(), loading: false, sending: false, error: "", version: 0 };
const supportActive = () => route() === "settings" && setTab() === "support";
const supportCall = (op, fields = {}) => api("/api/account", { action: "support", op, scope: SUPPORT.scope, identity: SUPPORT.identity, ...fields });
function supportPaint() {
  if (!supportActive()) return;
  const picker = document.activeElement?.closest("[data-support-picker]")?.dataset.supportPicker;
  render(false);
  if (picker) document.querySelector(`[data-support-picker="${picker}"] .ds-pick-btn`)?.focus({ preventScroll: true });
}

function supportDraft() {
  const id = SUPPORT.selected || "";
  if (!SUPPORT.drafts.has(id)) SUPPORT.drafts.set(id, { body: "", subject: "", category: "", contact: "", nonce: crypto.randomUUID().replace(/-/g, "") });
  return SUPPORT.drafts.get(id);
}

async function supportRefresh() {
  if (SUPPORT.loading || SUPPORT.sending) return;
  const version = ++SUPPORT.version;
  SUPPORT.loading = true;
  const previous = JSON.stringify([SUPPORT.tickets, SUPPORT.messages, SUPPORT.error, SUPPORT.account, SUPPORT.canSwitch]);
  let changedOwner = false;
  try {
    const list = await supportCall("list");
    if (version !== SUPPORT.version) return;
    if (list.identity !== SUPPORT.identity) {
      changedOwner = true;
      SUPPORT.identity = list.identity; SUPPORT.selected = null; SUPPORT.messages = []; SUPPORT.drafts.clear();
    }
    SUPPORT.tickets = list.tickets; SUPPORT.account = list.account; SUPPORT.canSwitch = list.can_switch;
    if (SUPPORT.selected === null) SUPPORT.selected = list.tickets[0]?.id || "";
    if (SUPPORT.selected) {
      const thread = await supportCall("thread", { ticket: SUPPORT.selected });
      if (version !== SUPPORT.version) return;
      SUPPORT.messages = thread.messages;
    }
    SUPPORT.error = "";
  } catch (e) {
    if (version === SUPPORT.version) {
      SUPPORT.error = e.message;
      if (changedOwner) SUPPORT.messages = [];
    }
  } finally {
    if (version === SUPPORT.version) {
      SUPPORT.loading = false;
      if (changedOwner || previous !== JSON.stringify([SUPPORT.tickets, SUPPORT.messages, SUPPORT.error, SUPPORT.account, SUPPORT.canSwitch])) supportPaint();
    }
  }
}

function supportSelect(id) {
  SUPPORT.version++; SUPPORT.loading = false; SUPPORT.error = ""; SUPPORT.messages = [];
  SUPPORT.selected = id;
  supportRefresh(); supportPaint();
}

function supportMessage(m) {
  const time = new Date(m.at);
  return `<div class="bot-msg ${m.staff ? "from-bot" : "from-me"}"><div class="bot-bubble">
    <div class="bot-msg-head"><strong>${tr(m.staff ? "運営" : "あなた")}</strong><time class="sub">${esc(time.toLocaleString(document.documentElement.lang || "ja", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }))}</time></div>
    <div class="support-text">${esc(m.body)}</div></div></div>`;
}

function settingsSupport() {
  // 設定を離れている間に PC の接続先・アカウントが変わった場合に備える。
  if (!document.querySelector('[data-set-main="support"]') && !SUPPORT.loading && !SUPPORT.sending) {
    SUPPORT.tickets = null; SUPPORT.error = "";
  }
  if (!SUPPORT.tickets && !SUPPORT.loading && !SUPPORT.error) supportRefresh();
  const err = SUPPORT.error ? notice("warn", esc(tr(SUPPORT.error)), `<button class="btn sm" data-settings-reload>${tr("再試行")}</button>`) : "";
  if (!SUPPORT.tickets) return err || `<p class="sub">${tr("読み込み中…")}</p>`;
  const draft = supportDraft(), selected = SUPPORT.selected, disabled = SUPPORT.sending ? " disabled" : "";
  return `<section class="panel support-panel"><header class="support-head"><div><h2>${tr("お問い合わせ")}</h2>
    <span class="sub">${tr(SUPPORT.account ? "アカウントの問い合わせ履歴" : "このPCのゲスト履歴")}</span></div>
    ${SUPPORT.canSwitch ? `<button class="btn sm" data-support-scope${disabled}>${tr(SUPPORT.account ? "ゲスト履歴を開く" : "アカウントの履歴を開く")}</button>` : ""}</header>
    ${SUPPORT.tickets.length ? `<div class="support-history"><div data-support-picker="history"></div>${selected ? `<button type="button" class="btn sm" data-support-new${disabled}>${tr("新しく問い合わせる")}</button>` : ""}</div>` : ""}
    ${selected ? `<div class="support-log" role="log" aria-label="${tr("会話履歴")}">${SUPPORT.messages.map(supportMessage).join("") || tr("読み込み中…")}</div>` : ""}
    ${err}<form data-support-form><fieldset${disabled}><label>${tr(selected ? "返信" : "問い合わせ内容")}<textarea id="support-body" name="body" rows="3" maxlength="3000" required>${esc(draft.body)}</textarea></label>
    ${selected ? "" : `<details><summary>${tr("補足情報（任意）")}</summary><div class="support-fields">
      <div data-support-picker="category"></div>
      <label>${tr("件名")}<input id="support-subject" name="subject" maxlength="80" value="${esc(draft.subject)}"></label>
      <label>${tr("連絡先メールアドレス")}<input id="support-contact" name="contact" type="email" maxlength="254" value="${esc(draft.contact)}"></label>
      <small class="sub">${tr("連絡先は運営だけが確認できます。")}</small></div></details>`}
    <div class="support-send"><span class="sub">${tr("運営からの返信はこの会話に届きます。")}</span><button type="submit" class="btn primary">${tr(SUPPORT.sending ? "送信中…" : "送信")}</button></div>
    </fieldset></form></section>`;
}

function settingsSupportAfter(el) {
  const history = el.querySelector('[data-support-picker="history"]');
  if (history) {
    const locale = document.documentElement.lang || "ja";
    DSUI.pick(history, {
      cap: tr("問い合わせ履歴"), value: SUPPORT.selected || "",
      items: [{ value: "", name: tr("新しく問い合わせる") }, ...SUPPORT.tickets.map(t => ({
        value: t.id, name: `${t.subject} · ${new Date(t.updated).toLocaleDateString(locale)}`,
      }))],
      onChange: supportSelect,
    });
    history.querySelector(".ds-pick-btn").disabled = SUPPORT.sending;
  }
  const category = el.querySelector('[data-support-picker="category"]');
  if (category) DSUI.pick(category, {
    cap: tr("種類"), value: supportDraft().category,
    items: [["", "選択してください"], ["usage", "使い方"], ["issue", "不具合"], ["billing", "契約・支払い"], ["cancel", "解約・退会"], ["security", "セキュリティ"], ["other", "その他"]]
      .map(([value, name]) => ({ value, name: tr(name) })),
    onChange: value => { supportDraft().category = value; },
  });
}

document.addEventListener("input", e => {
  if (e.target.closest("[data-support-form]") && ["body", "subject", "contact"].includes(e.target.name)) supportDraft()[e.target.name] = e.target.value;
});
document.addEventListener("click", e => {
  if (SUPPORT.sending) return;
  if (e.target.closest("[data-support-new]")) { supportSelect(""); return; }
  if (!e.target.closest("[data-support-scope]")) return;
  SUPPORT.scope = SUPPORT.account ? "guest" : "current"; SUPPORT.tickets = null;
  SUPPORT.identity = ""; SUPPORT.drafts.clear(); supportSelect(null);
});
document.addEventListener("submit", async e => {
  if (!e.target.matches("[data-support-form]")) return;
  e.preventDefault();
  const draft = supportDraft();
  if (!draft.body.trim() || SUPPORT.sending) return;
  SUPPORT.version++; SUPPORT.loading = false; SUPPORT.sending = true;
  const selected = SUPPORT.selected, ticket = selected || draft.nonce;
  supportPaint();
  try {
    await supportCall(selected ? "reply" : "create", { ...draft, ticket });
    SUPPORT.drafts.delete(selected || ""); SUPPORT.selected = ticket; SUPPORT.error = "";
  } catch (ex) {
    SUPPORT.error = ex.message; SUPPORT.sending = false; supportPaint(); return;
  }
  SUPPORT.sending = false;
  await supportRefresh(); supportPaint();
});
setInterval(() => { if (!document.hidden && supportActive()) supportRefresh(); }, 15000);
window.addEventListener("focus", () => { if (supportActive()) supportRefresh(); });
