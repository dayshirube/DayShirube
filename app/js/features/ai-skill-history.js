"use strict";

function ahSkillCard(row) {
  const method = row.detected ? tr("変更を検出") : row.direct ? tr("直接編集") : row.automatic ? tr("自動採用") : tr("手動採用");
  const scope = row.detected ? row.location : row.copied ? tr("自分用コピー") : skillGrowScope(row.scope);
  const stamp = at => new Date(at * 1000).toLocaleString(document.documentElement.lang);
  return `<article data-ah-version="${esc(row.id)}" ${row.direct?"data-direct":""}>
    <div class="ah-meta"><b>${method}</b> ${esc(scope)} · ${row.detected ? esc(stamp(row.start))+" – " : ""}${esc(stamp(row.at))}</div>
    <h3>${esc(row.skill)}</h3>${row.summary ? `<p>${esc(row.summary)}</p>` : ""}
    <a class="btn sm" href="#/toolbox?effects=1&version=${encodeURIComponent(row.id)}">${tr("この変更の前後を見る")} →</a>
    ${row.reverted ? `<p class="ah-meta">${tr("戻し済み")} · ${esc(stamp(row.reverted))}</p>` : ""}
    ${row.detected ? `<p class="ah-meta">${tr("この間に変更がありました。以前の本文は保存されていないため復元できません。")}</p>`
      : `<div data-ah-preview aria-live="polite"><span>${tr("読み込み中…")}</span></div>`}</article>`;
}

function ahChangedLines(diff) {
  return diff.split("\n").slice(2).map(line => {
    if (line.startsWith("@@")) return "";
    const style = line[0] === "+" ? "sg-add" : line[0] === "-" ? "sg-del" : "";
    return `<span class="${style}"><i>${esc(line[0])}</i>${esc(line.slice(1)) || " "}</span>`;
  }).join("");
}

function ahSkillPreview(root, reload) {
  for (const card of root.querySelectorAll("[data-ah-version]")) {
    const id = card.dataset.ahVersion;
    const panel = card.querySelector("[data-ah-preview]");
    if (!panel) continue;
    const direct = card.hasAttribute("data-direct");
    api("/api/chat?ai_history=1&skill_version=" + encodeURIComponent(id)).then(result => {
      if (!card.isConnected) return;
      const reasons = {
        missing:tr("復元先の手順書が見つかりません。"),
        changed:tr("変更後に手順書が書き換わったため復元できません。"),
      };
      panel.innerHTML = `<div class="ah-meta">${direct ? tr("直接編集") : tr("採用時の変更")} · <span class="sg-add">${tr("＋ 追加")}</span> / <span class="sg-del">${tr("− 削除")}</span></div>
        <pre class="sg-diff" dir="auto">${ahChangedLines(result.diff)}</pre>
        <div data-ah-restore>${esc(reasons[result.state] || "")}</div>`;
      if (result.state !== "restorable") return;
      const controls = panel.querySelector("[data-ah-restore]");
      function ask() {
        controls.innerHTML = `<button class="btn sm">${direct ? tr("変更前に戻す") : tr("採用前に戻す")}</button>`;
        controls.firstElementChild.onclick = () => {
          controls.innerHTML = `<p>${tr("追加した行を取り除き、削除した行を戻します。対象はこの手順書の本文だけです。")}</p>
            <div class="ah-actions"><button class="btn" data-ah-apply>${tr("復元を確定")}</button>
            <button class="btn" data-ah-back>${tr("キャンセル")}</button></div>`;
          const confirm = controls.querySelector("[data-ah-apply]");
          const cancel = controls.querySelector("[data-ah-back]");
          cancel.onclick = ask;
          cancel.focus();
          confirm.onclick = async () => {
            confirm.disabled = cancel.disabled = true;
            try {
              await api("/api/chat", {action:"history-restore-skill", id, version:result.version});
              toast(tr("元に戻しました"));
              TOOLBOX.started = false;
              await reload();
            } catch (err) {
              controls.textContent = err.message;
            }
          };
        };
      }
      ask();
    }).catch(err => { panel.textContent = err.message; });
  }
}
