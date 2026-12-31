/* DayShirube — パックの置き場（一覧から写す・新しい版に更新する。tools/pack_catalog.py・docs/packs.md）
 * 素の JS（ビルド不要）。index.html の順に読み込み、ファイルの直下の const / function は全ファイルで共有する。
 * 画面は「パック」の「見つける」に表示する（features/packs.js）。 */
"use strict";

const PACK_CAT = { loaded: false, pending: null, data: null, error: "", sourcesOpen: false };

// asked: the person pressed the button, so the list is read even while this PC holds back its own connections
function packCatalogLoad(refresh = true, asked = false) {
  if (!SERVED || PACK_CAT.pending) return PACK_CAT.pending;
  PACK_CAT.pending = api("/api/pack-catalog" + (asked ? "?asked=1" : refresh ? "" : "?cached=1"))
    .then((data) => {
      PACK_CAT.data = data; PACK_CAT.error = "";
      if (data?.revoke?.changed) location.reload();   // a withdrawn pack was stopped: load the new state (tools/pack_revoke.py)
    })
    .catch((error) => { PACK_CAT.error = error.message; })
    .finally(() => {
      PACK_CAT.pending = null;
      PACK_CAT.loaded = true;
      if (route() === "packs" && !packManageOpen()) render(false);
      if (typeof packLineageRefresh === "function") packLineageRefresh();   // 開いている説明の派生（pack-lineage.js）
    });
  return PACK_CAT.pending;
}

function packCatalogSection() {
  if (!SERVED) return "";
  const d = PACK_CAT.data;
  const titleControls = `<button class="pk-action" type="button" data-pkcat-sources aria-controls="pk-catalog-sources"
    aria-expanded="${PACK_CAT.sourcesOpen}" ${d ? "" : "disabled"}>${tr("配布元")}</button>`;
  const urls = d?.urls || [];
  const messages = d?.held && !PACK_CAT.error ? `<p class="sub">${esc(tr("通信を控えているため、前に読んだ一覧を出しています。"))}</p>` : (PACK_CAT.error ? `<p class="pk-err">${esc(PACK_CAT.error)}</p>` : "")
    + (d?.catalogs || []).map((c) => c.error ? `<p class="pk-err">${esc(c.name)} · ${esc(c.error)}</p>`
      : c.notice ? `<p class="sub">${esc(tr(c.notice))}</p>` : "").join("");
  const feedback = messages ? `<div class="pk-catalog-feedback">
    <div role="status">${messages}</div>
    <button class="pk-action" type="button" data-pkcat-retry ${PACK_CAT.pending ? "disabled" : ""}>${tr(d?.held ? "最新の一覧を読み込む" : "再試行")}</button>
  </div>` : "";
  const cards = (d?.packs || []).filter((item) => !item.official).map(packCatalogCard);
  const status = messages ? ""
    : !d ? loadingShape("list")
    : `<p class="sub">${tr("配布元を登録すると、ほかの人が作ったパックがここに並びます。")}</p>`;
  const panel = `<div class="pk-urls" id="pk-catalog-sources" ${PACK_CAT.sourcesOpen ? "" : "hidden"}>
    ${urls.map((u) => `<div class="pk-url"><code>${esc(u)}</code>${iconBtn(I.trash, tr("外す"), `data-pkcat-rm="${esc(u)}"`)}</div>`).join("")}
    <form class="pk-url" data-pkcat-form>
      <input name="url" aria-label="${tr("カタログの URL")}" placeholder="https://…/catalog.json" required>
      <button class="pk-action" type="submit">${tr("足す")}</button>
    </form></div>`;
  return packSection("みんなのパック", cards, { titleControls, panel: panel + feedback, empty: status });
}

// One card of a catalog pack (みんなのパック, and the new-packs strip in pack-new.js)
function packCatalogCard(item) {
  let actions = `<button type="button" class="pk-action primary" data-pkcat-add="${esc(item.id)}">${I.plus}${tr("追加")}</button>`;
  if (item.update) actions = `<button type="button" class="pk-action primary" data-pkcat-update="${esc(item.id)}">${tr("更新（{0} → {1}）", { 0: esc(item.installed_version || "?"), 1: esc(item.version) })}</button>`;
  else if (item.installed) actions = `<a class="pk-action" href="${PACK_MANAGE_URL}">${tr("追加済み")}${I.right}</a>`;
  else if (item.revoked) actions = `<span class="pk-status is-conflict" title="${esc(item.revoked.note || "")}">${tr("置き場が取り下げ")}</span>`;
  else if (item.id_in_use) {   // usually the author's own copy; another pack that happens to share the ID says so
    const same = (D.packs || []).some((p) => p.id === item.id && p.name === item.name);
    actions = `<span class="pk-status is-here" title="${esc(tr("手元に同じ ID のパックがあるため、追加できません"))}">${tr(same ? "手元にあります" : "手元に同じ ID あり")}</span>`;
  }
  return packCard({
    item, icon: item.id, controls: actions,
    meta: [typeof packIsFresh === "function" && packIsFresh(item) && tr("新着"), item.version && "v" + item.version, item.catalog, item.based_on?.mode === "remix" && packBasedOnText(item.based_on)]
      .filter(Boolean).map(esc).join(" · "),
    kind: "catalog",
  });
}

async function packCatalogPost(body, msg) {
  const res = await api("/api/pack-catalog", body);
  if (res.packs) D.packs = res.packs;
  if (msg) toast(msg);
  await PACK_CAT.pending;
  await packCatalogLoad(body.action === "catalogs");
  return res;
}

async function packCatalogPreview(id) {
  const candidate = await api("/api/pack-catalog", { action: "publish-preview", id });
  const lines = [tr("配布候補 {0}（v{1}）", { 0: candidate.id, 1: candidate.version }), "", candidate.path,
    "SHA-256: " + candidate.sha256, "", tr("配布するファイル"), ...candidate.files];
  if (candidate.excluded.length) lines.push("", tr("対象外のファイル"), ...candidate.excluded);
  const dialog = document.createElement("dialog");
  dialog.className = "ask pk-fork-review";
  dialog.innerHTML = `<form method="dialog"><h3>${esc(lines[0])}</h3><div class="pk-fork-diffs"><pre>${esc(lines.slice(2).join("\n"))}</pre></div>
    ${askActions(null, { cancel: tr("閉じる") })}</form>`;
  document.body.appendChild(dialog);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  dialog.showModal();
}

// 更新: 先に変わるところを見せてから置き換える（権限・宛先が増えた／AI への指示が変わったら、外した状態になる）
async function packCatalogUpdate(id) {
  try {
    const ch = (await api("/api/pack-catalog", { action: "check", id })).change;
    if (ch.error) throw new Error(ch.error);
    if (ch.same) { toast(tr("新しい版はありません")); return; }
    if (ch.edited) {   // edited here: carry the edits over instead of replacing them
      const p = D.packs.find((x) => x.id === id);
      if (await packCodeForkUpdate(p, { ...ch.merge, kept: true })) location.reload();
      return;
    }
    const lines = [tr("{0} を更新しますか？（{1} → {2}）", { 0: id, 1: ch.from || "?", 2: ch.to || "?" }), ""];
    for (const [k, label] of [["added", "足されるファイル"], ["removed", "消えるファイル"], ["changed", "変わるファイル"]]) if (ch[k]?.length) lines.push(tr(label) + ": " + ch[k].join("・"));
    const nameOf = (x) => PACK_CAT.data?.packs?.find((p) => p.id === x)?.name || x;
    const bases = (ch.dependencies || []).filter((x) => !ch.more_features?.includes(x));
    if (bases.length) lines.push(tr("一緒に追加する元のパック") + ": " + bases.map(nameOf).join("・"));
    if (ch.more_features?.length) lines.push(tr("一緒に増えるパック") + ": " + ch.more_features.map(nameOf).join("・"));
    if (ch.more_permissions?.length) lines.push(tr("増える権限") + ": " + ch.more_permissions.map((p) => tr(PACK_PERM[p] || p)).join("・"));
    if (ch.more_network?.length) lines.push(tr("増える通信の宛先") + ": " + ch.more_network.join("・"));
    if (ch.ai_text_changed) lines.push(tr("AI への指示（スキル・ルール）が変わります"));
    if (ch.edited === null) lines.push("", tr("手元で変えたかどうかは確かめられません。今の版は控えに残し、「前の版に切り替える」で戻せます。"));
    if (ch.needs_confirm) lines.push("", tr("更新すると外れます。中身を確かめてから入れ直してください。"));
    if (!(await askOk(lines.join("\n"), { ok: tr("更新する") }))) return;
    const r = (await packCatalogPost({ action: "update", id, token: ch.token })).change;
    if (D.packs.some(p => p.id === id && p.kind === "skin")) {
      LOOK_REV = r.token;
      lookApply();
    }
    applyNav(); render(false);
    toast(r.disabled ? tr("更新しました。外したので、確かめてから入れ直してください") : tr("更新しました。画面は開き直すと反映されます"));
  } catch (ex) { toast(tr("更新できませんでした: {error}", { error: ex.message }), "err"); }
}

document.addEventListener("click", async (e) => {
  const t = e.target.closest?.("[data-pkcat-sources],[data-pkcat-retry],[data-pkcat-add],[data-pkcat-update],[data-pkcat-publish],[data-pkcat-rm]"); if (!t) return;
  e.preventDefault();
  if (t.hasAttribute("data-pkcat-sources")) {
    PACK_CAT.sourcesOpen = !PACK_CAT.sourcesOpen;
    t.setAttribute("aria-expanded", String(PACK_CAT.sourcesOpen));
    $("#pk-catalog-sources").hidden = !PACK_CAT.sourcesOpen;
    return;
  }
  try {
    if (t.dataset.pkcatRetry !== undefined) { t.disabled = true; await packCatalogLoad(true, true); }
    else if (t.dataset.pkcatAdd) {
      t.disabled = true;
      const id = t.dataset.pkcatAdd;
      const res = await packCatalogPost({ action: "add", id, catalog: t.closest("[data-pk-catalog]")?.dataset.pkCatalog });
      const parts = (res.packs?.find((p) => p.id === id)?.linked_features || []).map((p) => p.name);
      toast(tr("写しました。「マイパック」で確かめてから入れてください")
        + (parts.length ? " " + tr("（一緒に追加: {0}）", { 0: parts.join("・") }) : ""));
    }
    else if (t.dataset.pkcatUpdate) await packCatalogUpdate(t.dataset.pkcatUpdate);
    else if (t.dataset.pkcatPublish) {
      t.disabled = true;
      try { await packCatalogPreview(t.dataset.pkcatPublish); }
      finally { t.disabled = false; }
    }
    else if (t.dataset.pkcatRm) await packCatalogPost({ action: "catalogs", urls: (PACK_CAT.data?.urls || []).filter((u) => u !== t.dataset.pkcatRm) });
  } catch (ex) { t.disabled = false; toast(tr("できませんでした: {error}", { error: ex.message }), "err"); }
});
document.addEventListener("submit", async (e) => {
  const f = e.target.closest?.("[data-pkcat-form]"); if (!f) return;
  e.preventDefault();
  const url = f.url.value.trim();
  try { await packCatalogPost({ action: "catalogs", urls: [...(PACK_CAT.data?.urls || []), url] }, tr("置き場を足しました")); }
  catch (ex) { toast(tr("足せませんでした: {error}", { error: ex.message }), "err"); }
});
