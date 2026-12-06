/* Bridge — 設定 › 連携の Slack のカード（settingsSlack）。bot の結果を DM に送り、DM で話しかけられるようにする。
 * サーバーは tools/slack_link.py（/api/slack。parts/27_bots.py の slack_api）。手順は docs/bots.md の「Slack」。 */
"use strict";

const SLACK = { data: null, loading: false, busy: false, error: "" };

async function loadSlack() {
  if (!SERVED || SLACK.loading || SLACK.data || SLACK.error) return;
  SLACK.loading = true;
  try { SLACK.data = await api("/api/slack"); SLACK.error = ""; } catch (e) { SLACK.error = e.message; }
  SLACK.loading = false; render(false);
}
async function slackAction(body, done) {
  if (SLACK.busy) return;
  SLACK.busy = true; render(false);
  try { SLACK.data = await api("/api/slack", body); if (done) toast(done); } catch (e) { toast(e.message, "err"); }
  SLACK.busy = false; render(false);
}

function settingsSlack(showSetup = false) {
  if (!SERVED) return "";
  loadSlack();
  const s = SLACK.data, dis = SLACK.busy ? "disabled" : "";
  if (!s?.ready && !showSetup) return "";
  const base = { id: "slack", icon: I.chat, name: "Slack", desc: tr("bot の結果を DM で受け取り、DM から話しかける") };
  if (!s) return settingsIntCard({ ...base, status: SLACK.error || tr("読み込み中…") });
  if (s.ready) return settingsIntCard({ ...base, on: true, warn: !s.connected, status: s.connected ? "" : s.error ? tr("つなぎ直し中") : tr("つないでいます"),
    actions: `<button class="btn sm" data-slack-test ${dis}>${tr("試しに送る")}</button><button class="btn sm" data-slack-forget ${dis}>${tr("外す")}</button>`,
    body: (s.team ? `<small class="sub">${esc(s.team)}</small>` : "") + (s.error ? `<p class="tb-bad">${esc(s.error)}</p>` : "") });
  return settingsIntCard({ ...base, body: `<details class="slack-setup"><summary>${tr("つなぐ")}</summary>
      <ol class="bot-steps">
        <li>${tr("api.slack.com/apps で Create New App → From a manifest、自分のワークスペースを選んで manifest を貼る")} <button class="btn sm" data-copy="${esc(s.manifest)}" data-copy-msg="${tr("manifest をコピーしました")}">${I.copy}${tr("manifest をコピー")}</button></li>
        <li>${tr("Basic Information › App-Level Tokens で connections:write のトークン（xapp-…）を作る")}</li>
        <li>${tr("Install App で入れて、Bot User OAuth Token（xoxb-…）をコピー")}</li>
        <li>${tr("自分のプロフィール › ︙ › メンバー ID をコピー（U…）")}</li>
      </ol>
      <form class="bot-slack-form" data-slack-save>
        <input name="app_token" placeholder="xapp-…" autocomplete="off" required><input name="bot_token" placeholder="xoxb-…" autocomplete="off" required><input name="user" placeholder="U…" autocomplete="off" required>
        <button class="btn primary" ${dis}>${tr("つなぐ")}</button></form>
      <p class="ask-hint">${tr("自分のワークスペースだけのアプリなので審査は要りません。鍵は秘密の保管庫に入ります。")}</p>
    </details>` });
}

document.addEventListener("click", (e) => {
  const el = e.target; if (!(el instanceof Element)) return;
  if (el.closest("[data-slack-test]")) { slackAction({ action: "test" }, tr("Slack に送りました")); return; }
  if (el.closest("[data-slack-forget]")) { askOk(tr("Slack を外しますか？\n鍵を秘密の保管庫から消します。Slack 側のアプリは残ります。")).then((y) => y && slackAction({ action: "forget" }, tr("外しました"))); }
});
document.addEventListener("submit", (e) => {
  const f = e.target.closest?.("[data-slack-save]"); if (!f) return;
  e.preventDefault();
  slackAction({ action: "save", ...Object.fromEntries(new FormData(f)) }, tr("Slack につなぎました"));
});
