// チャットの会話の出どころ（画面の外で始めた会話の印）と、会話の見出しの道具（変更したファイル・ターミナルで再開）
// 画面の外 = Claude のデスクトップアプリ・ターミナル。画面で始めた会話には印を付けない
function chatOrigin(x) {
  if (!x || x.app) return "";
  return x.entry === "claude-desktop" ? tr("デスクトップ") : x.entry === "cli" ? tr("ターミナル") : "";
}
// 会話の見出しに出すボタン（Claude の会話だけ。Codex などは ID が画面のものなので出さない）
function chatSessTools(ss) {
  if (!ss || (ss.agent && ss.agent !== "claude")) return "";
  const sid = ss.active_session || ss.id;
  const editsLabel = tr("変更 {count}ファイル", { count: ss.edited });
  const edits = ss.edited ? `<button type="button" class="icon-btn sm" data-aied-session="${esc(sid)}" aria-label="${esc(editsLabel)}" data-tip="${esc(editsLabel)}|${esc(tr("この会話で AI が直したファイルと差分"))}">${I.edit}</button>` : "";
  const resume = `cd "${ss.cwd || "~"}" && claude --resume ${sid}`;
  return edits + `<button type="button" class="icon-btn sm" data-copy="${esc(resume)}" data-copy-msg="${esc(tr("再開コマンドをコピーしました"))}" aria-label="${esc(tr("再開コマンド"))}" data-tip="${esc(tr("再開コマンド"))}|${esc(tr("ターミナルでこの会話を続けるコマンドをコピーします"))}">${I.copy}</button>`;
}
