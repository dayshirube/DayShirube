/* A completed reply can point to a local comparison, never authorize a release. */
const groups = { added: "追加", changed: "変更", removed: "削除", unknown: "比較未完了", unchanged: "変更なし" };
const states = { blocked: "公開を停止", incomplete: "検査未完了", review: "要確認", compared: "比較完了", stale: "再検査が必要" };
const list = (label, items) => items.length
  ? `<div class="prc-items"><b>${tr(label)}</b>${items.map(v => `<div>${esc(v)}</div>`).join("")}</div>` : "";
function reviewSummary({ai, rows}) {
  if (!ai) return "";
  const labels = {fix:"要修正", decision:"本人の判断", pending:"未レビュー", explained:"AIが根拠を確認"};
  return `<section class="prc-ai"><b>${tr("AIによる公開前レビュー")}</b>
    <div class="prc-meta">${tr("検査の指摘を分類したものです。公開の承認にはなりません。")}</div>
    ${Object.entries(labels).map(([key,label]) => {
      if (!ai[key]) return "";
      const items = rows.flatMap(p => p.assessments.filter(a => a.verdict === key)
        .map(a => ({...a, name:p.name || p.id})))
        .sort((a,b) => Number(a.unchanged) - Number(b.unchanged))
        .map(a => `<div class="prc-items"><b>${esc(a.name)}</b> · ${esc(a.issue)}
          ${a.target && !a.issue.includes(a.target) ? `<div>${esc(a.target)}</div>` : ""}
          ${a.unchanged ? `<small>${tr("対象ファイルは前版と同じ")}</small>` : ""}
          ${a.reason ? `<div>${esc(a.reason)}</div>` : ""}</div>`);
      return `<details class="prc-group" data-verdict="${key}"><summary>${tr(label)} · ${ai[key]}</summary>
        <div class="prc-info prc-rows">${items.join("")}</div></details>`;
    }).join("")}</section>`;
}
function row(p) {
  const version = [p.old, p.version].filter(Boolean).map(esc).join(" → ");
  const impact = {fix:"修正", feature:"機能追加", breaking:"非互換変更"}[p.impact];
  return `<details class="prc-row">
    <summary><span>${tr(groups[p.group])}</span> <b>${esc(p.name || p.id)}</b> <span>${version}</span>
    ${p.blocked ? `<strong>${tr("停止")}</strong>` : p.review.length ? `<em>${tr("要確認")} ${p.review.length}</em>` : ""}</summary>
    <div class="prc-info">${esc(p.id)}${impact ? " · " + tr(impact) : ""}
      ${p.suggested && p.suggested !== p.version ? " · " + tr("版案") + " " + esc(p.suggested) : ""}
      ${list("停止理由", p.errors)}${list("要確認", p.review)}
      ${list("追加", p.changes.added)}${list("変更", p.changes.modified)}${list("削除", p.changes.removed)}
    </div></details>`;
}

function show(el, card) {
  const {counts, current, rows} = card;
  const state = current !== true && card.state !== "blocked" ? "stale" : card.state;
  const stats = Object.keys(groups).filter(k => counts[k] || k === "changed" || k === "added" || k === "unchanged");
  const checks = [
    card.built === true ? "同梱内容は一致" : card.built === false ? "同梱内容が不一致" : "同梱内容は未照合",
    card.book_status === "passed" ? "帳簿の模擬試験 {count} 件合格" : card.book_status === "failed" ? "帳簿の模擬試験に失敗" : "帳簿の模擬試験は未実施",
    card.delivery ? "模擬配布 {count}/4 件合格" : "模擬配布の合格記録なし",
  ];
  const prompts = {
    blocked: "停止理由を調べ、修正案と再検査の範囲をまとめてください。",
    incomplete: "未実施の検査を特定し、試験用データで検査を進めてください。",
    stale: "今の同梱内容で再検査し、公開判断カードを更新してください。",
    review: card.ai && !card.ai.pending
      ? "本人の判断が残る項目と利用者への影響をまとめてください。"
      : "pack-review で未レビューの指摘と実物を確認し、根拠を添えて --from で新しい公開判断カードにまとめてください。",
    compared: "この候補を次の本体に含める方向で、公開先、利用者への影響、復旧方法を最終確認してください。",
  };
  el.dataset.state = state;
  el.innerHTML = `<div class="prc-head">${I.checks}<b>${tr("パックの公開判断")}</b><span>${tr(states[state])}</span></div>
    <div class="prc-meta">${tr("比較元")}　${esc(card.previous || "—")}　·　${tr("本体候補")}　${esc(card.candidate || "—")}</div>
    <div class="prc-counts">${stats.map(k => `<div><b>${counts[k]}</b>${tr(groups[k])}</div>`).join("")}</div>
    ${current === true ? "" : `<div class="prc-alert">${tr(current === false ? "検査後に内容が変わりました。以下は検査時点の記録です。" : "現在の内容を照合できません。再検査してください。")}</div>`}
    ${list("停止理由", card.errors)}
    <div class="prc-title">${tr("停止 {blocked} パック · 要確認 {review} パック", {blocked:card.blocked, review:card.reviews})}</div>
    ${card.visual || card.host || card.other ? `<div class="prc-meta">${tr("目視 {visual} 点 · 本体処理 {host} 件 · その他 {other} 件", {visual:card.visual, host:card.host, other:card.other})}</div>` : ""}
    <div class="prc-checks">${checks.map((k,i) => tr(k,{count:i === 1 ? card.books.length : card.delivery})).join("　·　")}</div>
    ${reviewSummary(card)}
    ${rows.length ? `<details class="prc-details"><summary>${tr("差分と確認項目")} · ${rows.length}</summary>
    <div class="prc-rows">${rows.map(row).join("")}</div></details>` : ""}
    <details class="prc-details"><summary>${tr("検査の記録")}</summary><div class="prc-info">${esc(el.dataset.report)}
    <div>SHA-256　${esc(card.sha256)}</div>${card.ai ? list("元の検査結果", [card.ai.source, card.ai.sha256]) : ""}
    ${list("帳簿の模擬試験", card.books)}</div></details>
    <div class="prc-actions">
      <button type="button" class="ds-btn sm primary">${tr(state === "compared" ? "同梱の意向を下書き" : state === "blocked" ? "修正依頼を下書き" : state === "stale" || state === "incomplete" ? "再検査の依頼を下書き" : card.ai && !card.ai.pending ? "確認依頼を下書き" : "AIレビュー依頼を下書き")}</button>
      <button type="button" class="ds-btn sm ghost">${tr("保留の返事を下書き")}</button>
    </div><div class="prc-meta">${tr("下書きのみ。送信・承認・公開は行いません。")}</div>`;
  el.querySelectorAll("button").forEach((button, i) => {
    button.onclick = () => {
      const main = el.closest(".chat-main");
      const pane = main && CH.panes[+main.dataset.pane];
      if (!pane || route() !== "chat" || !el.isConnected || main.closest("[data-compact-chat]")) return;
      const request = i ? "この候補の公開は保留します。再開に必要な確認事項をまとめてください。" : prompts[state];
      chatTools.append(pane, tr("同梱パックの検査結果（{id}）", {id:card.sha256}) + " dist/pack-reports/" + el.dataset.report + " " + tr(request) + " " + tr("承認・公開はしないでください。"));
    };
  });
}

// Chat history can be repainted while a comparison is still loading.
const pending = new Map();
function read({report, sha256}) {
  const key = new URLSearchParams({report, sha256}).toString();
  if (!pending.has(key)) {
    pending.set(key, fetch("/api/pack-release-card?" + key, {headers: {"X-Focus":"1"}, cache:"no-store"})
      .then(async res => {
        if (!res.ok) throw Error();
        const card = await res.json();
        if (card.sha256 !== sha256) throw Error();
        return card;
      }).finally(() => pending.delete(key)));
  }
  return pending.get(key);
}
class PackRelease extends HTMLElement {
  async connectedCallback() {
    if (!chatReview.validReport(this.dataset) || !this.closest(".chat-msg.ai:not(.live) .chat-md")) return;
    const loading = this.loading = read(this.dataset);
    try {
      const card = await loading;
      if (this.isConnected && this.loading === loading) show(this, card);
    } catch {
      if (this.isConnected && this.loading === loading) this.textContent = tr("保存した検査結果と照合できません。公開判断カードを作り直してください。");
    }
  }
}
customElements.define("ds-pack-release", PackRelease);
