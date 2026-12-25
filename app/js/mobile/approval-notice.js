// Each opaque link opens one card or one read-only result. Never answer on navigation.
"use strict";
(() => {
  const route = /^#pc-(approval|result)=([0-9a-f]{32})$/;
  let active;
  function openNotice(hash) {
    const [, kind, notice] = route.exec(hash) || [];
    if (!notice) return;
    if (active?.open) active.close();
    const dialog = document.createElement("dialog");
    active = dialog;
    dialog.className = "m-notice";
    dialog.setAttribute("aria-labelledby", "m-notice-title");
    dialog.innerHTML = '<header><b id="m-notice-title"></b><button autofocus></button></header><section aria-live="polite"></section>';
    $("b", dialog).textContent = kind === "result" ? tr("PC の作業結果") : tr("PC の操作を確認");
    if (kind === "approval") $("b", dialog).insertAdjacentHTML("beforebegin", aiOrb(true));
    const close = $("button", dialog);
    close.textContent = tr("閉じる");
    close.onclick = () => dialog.close();
    const panel = $("section", dialog);
    document.body.appendChild(dialog);
    dialog.showModal();

    let timer, version = 0, showing = false, answering = false;
    function reset(text) {
      showing = false;
      panel.replaceChildren();
      const p = document.createElement("p");
      p.textContent = text;
      panel.appendChild(p);
    }
    function action(label, callback) {
      let row = $(".m-approve-btns", panel);
      if (!row) {
        row = document.createElement("div");
        row.className = "m-approve-btns";
        panel.appendChild(row);
      }
      const button = document.createElement("button");
      button.textContent = tr(label);
      button.onclick = callback;
      button.disabled = true;
      row.appendChild(button);
      setTimeout(() => { if (button.isConnected) button.disabled = false; }, 500);
    }
    async function check(allow) {
      if (!dialog.open || answering) return;
      const seq = ++version;
      clearTimeout(timer);
      const answer = kind === "approval" && typeof allow === "boolean";
      answering = answer;
      if (answer || !showing) reset(tr("確認中…"));
      try {
        const result = await api("api/phone-ai", answer
          ? { kind: "ai_notice_answer", notice, allow }
          : { kind: kind === "result" ? "ai_result" : "ai_notice", notice });
        if (!dialog.open || seq !== version) return;
        if (kind === "result") {
          if (!["done", "failed", "stopped"].includes(result.state)) {
            reset(tr("この結果は開けません。PC のチャットで確認してください。"));
            return;
          }
          reset(result.state === "done" ? tr("作業が完了しました。")
            : result.state === "failed" ? tr("作業を完了できませんでした。") : tr("作業を停止しました。"));
          if (result.title) {
            const title = document.createElement("strong");
            title.dir = "auto";
            title.textContent = result.title;
            panel.prepend(title);
          }
          const body = document.createElement("div");
          body.className = "m-notice-result";
          body.textContent = (result.truncated ? tr("末尾の2万文字を表示しています。") + "\n" : "")
            + (result.text || tr("返答はありません。PC のチャットで確認してください。"));
          panel.append(body);
          return;
        }
        if (result.state !== "approval" || !result.approval) {
          reset(result.state === "allowed" ? tr("許可しました") : result.state === "denied"
            ? tr("拒否しました") : tr("この承認の受付は終了しました。"));
          return;
        }
        if (!showing) {
          const card = { ...result.approval, keyFiles: result.approval.key_files };
          reset(tr("許可しますか？"));
          if (approvalHasWords(card)) {
            const words = document.createElement("div");
            words.innerHTML = approvalAgentHtml(card) + approvalWordsHtml(card);
            panel.append(words);
          }
          const preview = document.createElement("pre");
          preview.textContent = [toolLabel(card.name), approvalPreview(card)].filter(Boolean).join(" · ");
          const note = document.createElement("small");
          note.textContent = tr("許可はこの操作の1回限りです。");
          if (approvalPreview(card)) panel.append(preview);
          if (!["画面の操作", "試験の実行", "Web"].includes(card.name)) panel.append(note);
          action(approvalAllowKey(card), () => check(true));
          action("拒否", () => check(false));
          showing = true;
        }
        timer = setTimeout(() => check(), 3000);
      } catch {
        if (!dialog.open || seq !== version) return;
        reset(answer ? tr("回答が届いたか確認できません。再試行すると状態だけを確認します。")
          : tr("現在の状態を確認できません。PC と通信の状態を確認してください。"));
        action("再試行", () => check());
      } finally {
        if (seq === version) answering = false;
      }
    }
    dialog.onclose = () => {
      clearTimeout(timer);
      dialog.remove();
      if (active === dialog) active = null;
    };
    check();
  }

  function fromLocation() {
    if (!route.test(location.hash)) return;
    const hash = location.hash;
    history.replaceState(history.state, "", location.pathname + location.search);
    openNotice(hash);
  }
  window.addEventListener("hashchange", fromLocation);
  navigator.serviceWorker?.addEventListener("message", event => {
    if (["pc-approval", "pc-result"].includes(event.data?.type)) openNotice(event.data.hash);
  });
  fromLocation();
})();
