/* Save a chat's display name in Bridge. */
"use strict";

const chatRenaming = new Set();

async function chatRename(sid) {
  const session = chatSess(sid);
  if (!session || chatRenaming.has(sid)) return;
  chatRenaming.add(sid);
  try {
    const title = await ask({ title: tr("会話名を変更"), label: tr("会話名"), value: session.title, ok: tr("保存"), required: true, singleLine: true, maxLength: 60,
      fieldAction: { label: tr("名前を提案"), run: (field, button) => chatSuggestTitle(sid, field, button) } });
    if (!title) return;
    const result = await api("/api/chat", { action: "rename", session: sid, title });
    const saved = result.sessions?.find((s) => s.id === sid);
    if (!saved) throw new Error(tr("会話が見つかりません"));
    // 保存前に始まった一覧の取得を待ち、その結果にも新しい名前を反映する。
    await CH.fetching?.catch(() => {});
    const current = chatSess(sid);
    if (current) {
      current.title = saved.title;
      lastSet("chat", { sessions: CH.list, limits: CH.limits, cli: CH.cli, agents: CH.agents });
      if (chatVisible()) render(false);
    } else {
      await loadChat(true);
    }
  } catch (e) {
    toast(tr("会話名を保存できませんでした: {error}", { error: e.message }), "err");
  } finally {
    chatRenaming.delete(sid);
  }
}

document.addEventListener("click", (e) => {
  const button = e.target.closest?.("[data-chat-rename]");
  if (button) chatRename(button.dataset.chatRename);
});
document.addEventListener("dblclick", (e) => {
  const title = e.target.closest?.("[data-chat-rename-dbl]");
  if (title) chatRename(title.dataset.chatRenameDbl);
});
