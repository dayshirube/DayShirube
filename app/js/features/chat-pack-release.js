/* A completed reply can point to a local comparison, never authorize a release. */
const groups = { added: "追加", changed: "変更", removed: "削除", unknown: "比較未完了", unchanged: "変更なし" };
const states = { blocked: "公開を停止", incomplete: "検査未完了", review: "要確認", compared: "比較完了", stale: "再検査が必要" };
const list = (label, items) => items.length
  ? `<div class="prc-items"><b>${tr(label)}</b>${items.map(v => `<div>${esc(v)}</div>`).join("")}</div>` : "";
function evidence(a) {
  return `<div class="prc-items">${esc(a.deferred && a.target ? a.target : a.issue)}
    ${!a.deferred && a.target && !a.issue.includes(a.target) ? `<div>${esc(a.target)}</div>` : ""}
    ${!a.deferred && a.unchanged ? `<small>${tr("対象ファイルは前版と同じ")}</small>` : ""}
    ${a.reason ? `<div>${esc(a.reason)}</div>` : ""}</div>`;
}

// Match the checker's findings only. Free-form AI reasons never determine grouping.
function decisionQuestion(issue) {
  if (issue.startsWith("内容の目視確認が必要です ")) return "見本に個人情報や権利上の問題はないか";
  if (issue === "初回同梱のため既存のパック版を維持します") return "今の版のまま初めて同梱してよいか";
  if (issue === "本体で動く server.py の処理を確認してください") return "本体にどのデータの処理を任せるか";
  if (issue === "AI への指示が変わりました") return "変更後の指示でAIにどこまで任せるか";
  if (/^.+:[1-9]\d* 確認なしで動かす$/.test(issue)) return "毎回の確認を省いてよい操作はどれか";
}

function decisionSummary(rows) {
  const topics = new Map();
  let count = 0;
  for (const p of rows) {
    for (const a of p.assessments) {
      if (a.verdict !== "decision" || a.deferred) continue;
      const question = decisionQuestion(a.issue);
      const key = question || a; // Keep unfamiliar findings separate, even with identical wording.
      if (!topics.has(key)) topics.set(key, {question, packs:new Map(), size:0});
      const topic = topics.get(key);
      if (!topic.packs.has(p)) topic.packs.set(p, []);
      topic.packs.get(p).push(a);
      topic.size++;
      count++;
    }
  }
  if (!count) return "";
  const items = [...topics.values()].sort((a,b) => b.size - a.size).map(({question,packs,size}) => {
    const names = [...packs.keys()].map(p => esc(p.name || p.id)).join(" / ");
    const body = [...packs].map(([p, findings]) =>
      `<div><b>${esc(p.name || p.id)}</b>${findings.map(evidence).join("")}</div>`).join("");
    if (!question) return `<div class="prc-topic">${body}</div>`;
    return `<details class="prc-topic prc-pack"><summary>${tr(question)} · ${size}
      <span>${names}</span></summary>${body}</details>`;
  }).join("");
  return `<details class="prc-group" data-verdict="decision">
    <summary>${tr("本人の判断")} · ${tr("{topics}項目（{count}件）", {topics:topics.size,count})}</summary>
    <div class="prc-info prc-rows">${items}</div></details>`;
}

function reviewSummary({ai, rows}) {
  if (!ai) return "";
  const labels = {fix:"要修正", decision:"本人の判断", pending:"優先して確認", deferred:"前版と同じ画像など（未確認）", explained:"AIが根拠を確認"};
  return `<section class="prc-ai"><b>${tr("AIによる公開前レビュー")}</b>
    <div class="prc-meta">${tr("検査の指摘を分類したものです。公開の承認にはなりません。")}</div>
    ${Object.entries(labels).map(([key,label]) => {
      if (key === "decision") return decisionSummary(rows);
      let count = 0;
      const packs = rows.map(p => {
        const items = p.assessments.filter(a => (a.deferred ? "deferred" : a.verdict) === key)
          .sort((a,b) => Number(a.unchanged) - Number(b.unchanged));
        if (!items.length) return "";
        count += items.length;
        const body = items.map(evidence).join("");
        const title = esc(p.name || p.id);
        if (items.length === 1 || key === "fix") return `<div><b>${title}</b>${body}</div>`;
        return `<details class="prc-pack"><summary>${title} · ${items.length}</summary>${body}</details>`;
      });
      if (!count) return "";
      return `<details class="prc-group" data-verdict="${key}"><summary>${tr(label)} · ${count}</summary>
        <div class="prc-info prc-rows">${packs.join("")}</div></details>`;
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
  const onlyDeferred = card.ai?.pending && rows.every(p => p.assessments.every(a => a.verdict !== "pending" || a.deferred));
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
      : onlyDeferred
        ? "pack-review --auto --all-media で前版と同じ未確認の画像なども調べ、根拠を保存してカードを更新してください。"
        : "pack-review --auto で過去の回答を照合し、優先項目を実物で確認してください。根拠を保存して次の組へ進み、最後に公開判断カードを更新してください。",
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
