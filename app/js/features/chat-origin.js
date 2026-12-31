// チャットの会話の出どころ（画面の外で始めた会話の印）と、会話の見出しの道具（変更したファイル・ターミナルで再開）
// 画面の外 = Claude のデスクトップアプリ・ターミナル。画面で始めた会話には印を付けない
function chatOrigin(x) {
  if (!x || x.app) return "";
  return x.entry === "claude-desktop" ? tr("デスクトップ") : x.entry === "cli" ? tr("ターミナル") : "";
}
// 会話の操作を共通メニューにまとめる。
function chatSessMenu(ss) {
  const items = [];
  const windows = !!D.bridge?.native_windows, linux = !!D.bridge?.native_linux;
  if (SERVED && ss && (!ss.agent || ss.agent === "claude")) {
    const sid = ss.active_session || ss.id;
    if (ss.edited) items.push({
      name: tr("変更したファイル {count}件", { count: ss.edited }),
      attrs: `data-aied-session="${esc(sid)}"`,
    });
    const ps = (value) => "'" + value.replace(/['‘’‚‛]/g, c => "'" + c) + "'";
    const resume = windows ? `& { Set-Location -ErrorAction Stop -LiteralPath ${ss.cwd ? ps(ss.cwd) : "$HOME"}; claude --resume ${ps(sid)} }` : `cd "${ss.cwd || "~"}" && claude --resume ${sid}`;
    items.push({
      name: tr("再開コマンドをコピー"),
      attrs: `data-copy="${esc(resume)}" data-copy-msg="${esc(tr("再開コマンドをコピーしました"))}"`,
    });
  }
  if (ss && chatAppOk() && (windows || linux || /^Mac/i.test(navigator.platform))
      && (ss.agent === "codex" || CH.agents?.some(a => a.id === ss.agent && a.account_provider === "codex"))) {
    items.push({
      name: windows ? tr("PowerShell で続けるコマンドをコピー") : linux ? tr("ターミナルで続けるコマンドをコピー") : tr("Mac のターミナルで続けるコマンドをコピー"),
      attrs: `data-codex-resume="${esc(ss.id)}" ${chatLocked() ? "disabled" : ""}`,
    });
  }
  if (ss) items.push({ name: tr("会話名を変更"), attrs: `data-chat-rename="${esc(ss.id)}"` });
  if (ss) items.push({ name: tr("別の相手に頼む"), attrs: "data-chat-ask-bot" });
  if (SERVED && ss && !(CH.task && BY_ID[CH.task])) {
    items.push({ name: tr("タスクに記録"), attrs: chatBusy() ? "data-chat-record disabled" : "data-chat-record" });
  }
  if (SERVED && ss) items.push({ name: tr("スキルに残す"), attrs: chatLocked() ? "data-chat-skill disabled" : "data-chat-skill" });
  const loose = SERVED && ss?.id && looseEnds.menuItem(ss.id);
  if (loose) items.push(loose);
  if (SERVED && ss?.id) items.push({ name: tr("記憶と操作履歴"), attrs: `data-history-chat="${esc(ss.id)}"` });
  items.push({ name: chatDraftModeLabel(CH.panes[CH.ap].draftRaw), attrs: "data-chat-draft-mode" });
  return chatOutsideHtml(ss?.id) + pickHtml({
    label: tr("その他の操作"), icon: "ellipsis", iconOnly: true, down: true, actions: true,
    cls: "chat-sess-menu", groups: [{ items }],
  });
}

function chatDraftModeLabel(raw) {
  return tr(raw ? "書式付き表示に戻す" : "Markdown 原文で編集");
}

// コピーなどが既存のクリック処理に渡る前に閉じ、フォーカスを上部に戻す。
document.addEventListener("click", async (e) => {
  const option = e.target.closest?.(".chat-sess-menu .chat-pick-opt");
  if (!option || option.disabled) return;
  chatPickClose();
  if (!option.hasAttribute("data-chat-draft-mode")) {
    option.closest(".chat-sess-menu").querySelector("[data-chat-pick]").focus({ preventScroll: true });
    if (option.dataset.historyChat) {
      location.hash = "#/ai-history?thread=" + encodeURIComponent(option.dataset.historyChat);
    } else if (option.dataset.codexResume) {
      try {
        const { command } = await api("/api/chat", { action: "codex-resume-command", session: option.dataset.codexResume });
        await copyText(command, tr("コマンドをコピーしました。ターミナルに貼り付けて実行してください"));
      } catch (error) {
        toast(error.message, "warn");
      }
    }
    return;
  }
  const input = option.closest(".chat-main").querySelector("textarea.chat-input");
  const pane = CH.panes[Number(input.dataset.pane)];
  pane.draftRaw = !pane.draftRaw;
  input.closest(".chat-draft").toggleAttribute("data-draft-raw", pane.draftRaw);
  option.querySelector("b").textContent = chatDraftModeLabel(pane.draftRaw);
  input.focus({ preventScroll: true });
  chatDraftSync(input);
}, true);
