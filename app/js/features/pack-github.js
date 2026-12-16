/* Local PC only. Repository approval stays in the trusted parent, outside the pack frame. */
"use strict";
PACK_PERM["github-watch"] = "このPCで承認したリポジトリのDependabotと、追加したCodeQLのアラートを定期取得する";
PACK_BROKER["githubWatch.list"] = ["github-watch", async (_, id) => {
  if (!SERVED || id !== "security-watch") throw Error("unavailable");
  return api("/api/security-github", {action:"list"});
}];
PACK_BROKER["githubWatch.change"] = ["github-watch", async (args, id, frame) => {
  if (!SERVED || id !== "security-watch" || document.activeElement !== frame || !navigator.userActivation.isActive ||
      document.querySelector("dialog[open]")) throw Error(tr("GitHub 連携のボタンから操作してください"));
  const {asset, action, repo, hours, revision} = args;
  if (!["connect","disconnect","refresh","enable-codeql","disable-codeql"].includes(action) || typeof repo !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(repo) ||
      ![24,168].includes(hours)) throw Error(tr("所有者名とリポジトリ名を確認してください"));
  if (action === "enable-codeql" || action === "disable-codeql") {
    const enable = action === "enable-codeql";
    const message = enable ? tr("CodeQL の未解決アラートも取得しますか？") : tr("CodeQL の取得だけを停止しますか？");
    const explanation = enable ?
      tr("この PC の GitHub CLI でルール名・深刻度・ファイル名と行番号を読み取り、セキュリティ確認に保存します。") :
      tr("取り込み済みの指摘と対応記録は残ります。Dependabot の取得は続きます。");
    if (!await askOk(message + "\n" + repo + " · " + tr(hours === 24 ? "毎日" : "毎週") + "\n" + explanation,
      {ok:tr(enable ? "連携する" : "解除する"), danger:!enable})) return false;
  } else if (action !== "refresh") {
    const connect = action === "connect";
    const message = connect ? tr("GitHub の定期チェックを開始しますか？") : tr("GitHub の定期チェックを解除しますか？");
    const explanation = connect ?
      tr("この PC の GitHub CLI で未解決の Dependabot アラートを読み取り、リポジトリ名・部品名・指摘をセキュリティ確認に保存します。") :
      tr("取得を停止します。取り込み済みの指摘と対応記録は残ります。");
    if (!await askOk(message + "\n" + repo + " · " + tr(hours === 24 ? "毎日" : "毎週") + "\n" + explanation,
      {ok:tr(connect ? "連携する" : "解除する"), danger:!connect})) return false;
  }
  if (!frame.isConnected || !packPerm(id,"github-watch")) return false;
  await api("/api/security-github", {action, asset, repo, hours, revision});
  return true;
}];
