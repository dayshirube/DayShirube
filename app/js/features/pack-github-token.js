/* GitHub pulse reads GitHub with the person's own token (tools/pack_github_token.py). Local PC only.
   The token is typed here, in the trusted parent, and goes straight to the secrets vault: the pack frame never gets it. */
"use strict";
PACK_PERM["github-token"] = "秘密の保管庫に入れた GitHub のトークンで、公開リポジトリの検索・版・話題を読む（トークンはパックに渡さない）";
const GITHUB_TOKEN_PACK = "github-pulse";
const githubTokenUsable = (id) => SERVED && id === GITHUB_TOKEN_PACK && packPerm(id, "github-token") && packPerm(id, "network") &&
  (D.packs || []).some(p => p.id === id && Array.isArray(p.network) && p.network.some(origin => origin === "https://api.github.com"));
const githubTokenApi = (id, body) => {
  if (!githubTokenUsable(id)) throw Error("unavailable");
  return api("/api/pack-github", {id, ...body});
};
PACK_BROKER["github.status"] = ["github-token", (_args, id) => githubTokenApi(id, {action: "status"})];
PACK_BROKER["github.get"] = ["github-token", async (args, id) => {
  if (typeof args?.path !== "string" || args.path.length > 1500) throw Error(tr("読めない宛先です"));
  return githubTokenApi(id, {action: "get", path: args.path});
}];
// Typing and removing the token happen in a dialog of the parent, after a press in the pack's own screen.
PACK_BROKER["github.setToken"] = ["github-token", async (_args, id, frame) => {
  if (document.activeElement !== frame || !navigator.userActivation.isActive || document.querySelector("dialog[open]"))
    throw Error(tr("GitHub のトークンのボタンから操作してください"));
  if (!githubTokenUsable(id)) throw Error("unavailable");
  const value = await githubTokenAsk();
  if (!value || !frame.isConnected || !githubTokenUsable(id)) return false;
  await githubTokenApi(id, {action: "set", value});
  toast(tr("トークンを秘密の保管庫に入れました"), "ok");
  return true;
}];
PACK_BROKER["github.clearToken"] = ["github-token", async (_args, id, frame) => {
  if (document.activeElement !== frame || !navigator.userActivation.isActive || document.querySelector("dialog[open]"))
    throw Error(tr("GitHub のトークンのボタンから操作してください"));
  if (!await askOk(tr("GitHub のトークンを秘密の保管庫から削除しますか？") + "\n" +
    tr("取得はログインなしの上限（1時間に60回・検索は1分に10回）に戻ります。"), {ok: tr("削除する"), danger: true})) return false;
  if (!frame.isConnected) return false;
  await githubTokenApi(id, {action: "delete"});
  return true;
}];

function githubTokenAsk() {
  return new Promise((resolve) => {
    const dlg = document.createElement("dialog");
    dlg.className = "ask";
    dlg.innerHTML = `<form method="dialog"><h3>${esc(tr("GitHub のトークンを入れる"))}</h3>
      <label>${esc(tr("GitHub のトークン"))}<input type="password" autocomplete="off" spellcheck="false" maxlength="255" required></label>
      <p class="ask-hint">${esc(tr("GitHub の設定の Fine-grained tokens で、公開リポジトリを読むだけ（Public repositories・権限なし）のトークンを作って貼ってください。トークンは秘密の保管庫に入り、パックには渡しません。"))}</p>
      ${askActions(tr("保管庫に入れる"))}</form>`;
    document.body.appendChild(dlg);
    const field = dlg.querySelector("input");
    dlg.addEventListener("close", () => {
      const v = dlg.returnValue === "ok" ? field.value.trim() : "";
      field.value = "";
      dlg.remove();
      resolve(v);
    });
    dlg.showModal();
    field.focus();
  });
}
