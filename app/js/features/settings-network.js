/* Settings > Network (#/settings?tab=network): the switch that holds back DayShirube's own connections, and where this PC
 * connects. The server is tools/net_policy.py (/api/network). */
"use strict";

const NETWORK = { data: null, error: "", loading: false, saving: false };
const NETWORK_GROUPS = [["auto", "自動で行う通信", "上のスイッチで止められます"], ["press", "使ったときだけの通信", "画面で使ったときや AI に頼んだときにつなぎます"],
  ["link", "つないだサービスとの通信", "自分でつないだものだけが動きます"]];

async function networkLoad() {
  if (!SERVED || NETWORK.loading) return;
  NETWORK.loading = true;
  try { NETWORK.data = await api("/api/network"); NETWORK.error = ""; } catch (e) { NETWORK.error = e.message || tr("読み込めませんでした"); }
  NETWORK.loading = false;
  if (route() === "settings" && setTab() === "network") render(false);
}

const networkHosts = (x) => [x.site && tr(x.site), ...x.hosts].filter(Boolean);
// Pages with the conditions of a service, named by their host
const networkTerms = (x) => (x.terms || []).filter((u) => /^https:\/\//.test(u)).map((u) =>
  `<a class="net-terms" href="${esc(u)}" data-read-page target="_blank" rel="noopener noreferrer">${esc(tr("サービスの利用条件"))}: ${esc(new URL(u).hostname)}</a>`).join("");
const networkCols = (group) => [tr("機能"), ...(group === "auto" ? [tr("いつ")] : []), tr("通信先"), tr("送る内容")];
const networkCells = (x) => [tr(x.name), ...(x.group === "auto" ? [tr(x.when)] : []), networkHosts(x), x.send ? tr(x.send) : tr("なし")];

// Tab-separated, so it pastes into a spreadsheet or a request form as a table
function networkText(rows) {
  return [[tr("種類"), tr("機能"), tr("いつ"), tr("通信先"), tr("送る内容")], ...NETWORK_GROUPS.flatMap(([group, title]) => rows.filter((x) => x.group === group)
    .map((x) => [tr(title), tr(x.name), x.when ? tr(x.when) : "", networkHosts(x).join(", "), x.send ? tr(x.send) : tr("なし")]))].map((row) => row.join("\t")).join("\n");
}

function settingsNetwork() {
  if (NETWORK.error) return `<div class="readonly-note reveal">${I.alert}<span>${esc(NETWORK.error)}</span><button class="btn sm" data-network-reload>${tr("再試行")}</button></div>`;
  const d = NETWORK.data;
  if (!d) { networkLoad(); return loadingShape("form"); }
  const label = esc(tr("自動の通信を控える"));
  const table = ([group, title, note]) => {
    const rows = d.rows.filter((x) => x.group === group);
    if (!rows.length) return "";
    return `<section class="net-group"><h3>${esc(tr(title))}</h3><p class="sub">${esc(tr(note))}</p>
      <div class="net-scroll"><table class="ds-table net-table net-${group}"><thead><tr>${networkCols(group).map((x) => `<th scope="col">${esc(x)}</th>`).join("")}</tr></thead>
      <tbody>${rows.map((x) => `<tr>${networkCells(x).map((c) => `<td>${Array.isArray(c) ? c.map((h) => `<span class="net-host">${esc(h)}</span>`).join("") + networkTerms(x) : esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div></section>`;
  };
  return `<section class="panel reveal" style="--i:0"><div class="panel-head"><h2>${I.globe}${tr("外部との通信")}</h2></div>
    <div class="set-block"><div class="set-agent"><div><b>${label}</b><small class="sub">${esc(tr("更新の確認など、DayShirube が自分から行う通信を止めます。この PC だけの設定です。"))}</small></div><span class="memo-spacer"></span>
      <label class="ds-switch"><input type="checkbox" id="networkQuiet" data-network-quiet aria-label="${label}" ${d.quiet ? "checked" : ""} ${NETWORK.saving ? "disabled" : ""}><span class="ds-switch-track" aria-hidden="true"></span></label></div>
      ${d.quiet ? `<p class="sub net-note">${I.info}<span>${esc(tr("新しい版が出ても知らせません。ときどき「アプリ情報」で更新を確かめてください。"))}</span></p>` : ""}</div></section>
  <section class="panel reveal" style="--i:1"><div class="panel-head"><h2>${I.list}${tr("通信先の一覧")}</h2>${iconBtn(I.copy, tr("一覧をコピー"), "data-network-copy", { cls: "" })}</div>
    <div class="set-block">${NETWORK_GROUPS.map(table).join("")}
      <p class="sub">${esc(tr("この PC で入れているパックに合わせて出しています。AI が作業中に開くサイトと、自分で足した拡張の通信は含みません。"))}</p></div></section>`;
}

document.addEventListener("click", (e) => {
  if (e.target.closest?.("[data-network-reload]")) { NETWORK.error = ""; NETWORK.data = null; render(false); }
  else if (e.target.closest?.("[data-network-copy]")) copyText(networkText(NETWORK.data.rows), tr("コピーしました"));
});
document.addEventListener("change", async (e) => {
  if (!e.target.matches?.("[data-network-quiet]") || NETWORK.saving) return;
  NETWORK.saving = true;
  try {
    NETWORK.data = await api("/api/network", { quiet: e.target.checked });
    D.quiet_network = NETWORK.data.quiet;
    toast(tr("保存しました"), "ok");
  } catch (err) { toast(err.message, "err"); }
  NETWORK.saving = false;
  if (route() === "settings" && setTab() === "network") render(false);
  document.getElementById("networkQuiet")?.focus({ preventScroll: true });
});
