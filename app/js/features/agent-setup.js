/* Bridge — AI の接続の確認（引き出し）。設定 → AI のカード・はじめに・チャットのログイン案内から開く。
 * 上から「つながるまでの3段（CLI・ログイン・試す）」・詳細（モデル・場所）・フォルダごとの確認（Codex）・この接続の操作（追加した接続）。
 * サーバーは /api/agent-setup（tools/parts/15_claude.py の agent_setup）。素の JS（ビルド不要）。 */
"use strict";

const AGENT_MODEL_HINT = {
  "codex-api": "チャットのモデル欄で選べます",
  antigravity: "~/.gemini/antigravity-cli/settings.json の model",
  codex: "~/.codex/config.toml の model",
  claude: "~/.claude/settings.json の model",
};

// 3段の1行: state = ok（済）・todo（まだ）・wait（前の段待ち）
function agentStep(n, state, title, note, extra = "") {
  return `<li class="conn-step ${state}"><span class="conn-step-mark" aria-hidden="true">${state === "ok" ? I.check : n}</span>
    <div class="conn-step-body"><b>${esc(title)}</b>${note ? `<small class="sub">${note}</small>` : ""}${extra}</div></li>`;
}
const agentCmd = (cmd) => `<div class="conn-cmd"><code>${esc(cmd)}</code>${copyBtn(cmd, tr("コマンドをコピーしました"))}</div>`;

async function openAgentSetup(a = CL.agent, { onboarding = false } = {}) {
  const A = clA(a);
  const top = `<div class="task-top"><span class="task-id">${tr("AI の接続")}</span></div>`;
  openDrawer(`${top}<h2 class="d-title">${esc(A.name)}</h2>
    <p class="sub conn-login-status is-checking" role="status" data-agent-setup-loading>${tr("接続を確認しています…")}</p>`);
  const loading = drawer.querySelector("[data-agent-setup-loading]");
  let s;
  try { s = await apiGet("/api/agent-setup?agent=" + encodeURIComponent(a)); }
  catch (e) {
    if (loading.isConnected && drawer.classList.contains("open")) {
      loading.classList.remove("is-checking");
      loading.textContent = e.message;
    }
    return;
  }
  if (!loading.isConnected || !drawer.classList.contains("open")) return;
  const managed = Boolean(s.account);   // 追加した接続
  const name = s.name || (a === "claude" ? "Claude Code" : A.name);
  const auth = s.auth_state || (!s.login || /不明/.test(s.login) ? "unknown"
    : /未ログイン|not logged/i.test(s.login) ? "signed_out" : "signed_in");
  const loginOk = auth === "signed_in";
  const loginUnknown = auth === "unknown";
  const ready = Boolean(s.path) && loginOk;
  if (onboarding) startRecordConnection(a, name, ready ? "ready" : s.path && loginUnknown ? "error" : "setup");
  if (onboarding && ready) {
    openDrawer(`${top}<h2 class="d-title">${esc(name)}</h2><div class="conn-setup-next">
      <span class="badge st-done" role="status">${I.check}${tr("接続済み")}</span>
      ${startButton("next", "セットアップを続ける", true)}
    </div>`);
    return;
  }

  const canTest = ready || (Boolean(s.path) && !managed && loginUnknown);
  let cliNote = tr("DayShirube から実行できる CLI が見つかりませんでした。");
  if (s.path) {
    const parts = [tr("CLI を検出しました")];
    if (!onboarding) {
      parts.push(s.source, s.version && tr("版 {0}", { 0: s.version }),
        a === "codex" && tr(s.managed ? "DayShirube が入れた単体版" : "DayShirube 管理外"));
    }
    cliNote = parts.filter(Boolean).map(esc).join(" · ");
  }
  const context = onboarding ? "data-agent-onboarding" : "";
  const retry = (label) => `<button class="btn sm" type="button" data-agent-setup-refresh="${esc(a)}" ${context}>${I.refresh}${tr(label)}</button>`;
  const missing = s.path ? "" : `${s.verify_cmd
    ? `<small class="sub">${tr(s.terminal === "powershell"
      ? "すでに入れている場合は、Windows PowerShell で版を確認してください。必要なら DayShirube を開き直してください。"
      : "すでに入れている場合は、DayShirube と同じ環境のターミナルで版を確認してください。")}</small>${agentCmd(s.verify_cmd)}`
    : ""}
    ${!s.install_url && s.install ? agentCmd(s.install) : ""}
    <div class="conn-acts">${retry("CLI を探し直す")}
      ${s.install_url ? `<a class="btn sm" href="${esc(s.install_url)}" target="_blank" rel="noopener noreferrer">${tr("公式のインストール手順")}</a>` : ""}</div>`;
  const launchLogin = onboarding && s.login_launch;
  const loginCommand = s.login_cmd ? agentCmd(s.login_cmd) : "";
  const loginExtra = s.path && !loginOk ? `
    <div class="conn-acts">
      ${launchLogin ? `<button class="btn primary" type="button" data-agent-login="${esc(a)}">${tr("ログインを開く")}</button>` : ""}
      ${retry("ログインを確かめる")}
    </div>
    ${launchLogin ? `<p class="sub conn-login-status" role="status" data-agent-login-status hidden></p>
      <details class="conn-more"><summary>${tr("ターミナルでログインする")}</summary>${loginCommand}</details>` : loginCommand}` : "";
  const testDis = canTest ? "" : "disabled";
  const loginNote = !s.path ? tr("CLI を検出したあとに確認します。")
    : loginOk ? esc(tr(s.auth_state ? "ログイン済み" : s.login))
      : loginUnknown ? tr("ログイン状態を確認できませんでした。ログイン済みなら、もう一度確認できます。")
        : tr(launchLogin ? "ログイン画面を開き、そこでアカウントを選んでください。"
          : s.terminal === "powershell" ? "Windows PowerShell でこのコマンドを実行してログインします。"
          : "ターミナルで次のコマンドを実行します。");
  const steps = `<ol class="conn-steps">
    ${agentStep(1, s.path ? "ok" : "todo", tr("CLI"), cliNote, missing)}
    ${agentStep(2, !s.path ? "wait" : loginOk ? "ok" : "todo", tr("ログイン"), loginNote, loginExtra)}
    ${!onboarding ? agentStep(3, canTest ? "todo" : "wait", tr("試す"), tr("チャットで新しい会話を始めて確かめます（使用量はわずか）。"),
      `<div class="conn-acts"><button class="btn sm" data-agent-test="text" data-agent="${esc(a)}" ${testDis}>${tr("返事のテスト")}</button><button class="btn sm" data-agent-test="tool" data-agent="${esc(a)}" ${testDis}>${tr("ツールのテスト")}</button></div>`) : ""}
  </ol>`;

  const details = [
    [tr("既定のモデル"), s.default_model ? `<code>${esc(s.default_model)}</code>` : `<span class="muted">${tr("CLI の既定")}${AGENT_MODEL_HINT[a] ? `<br><small>${esc(tr(AGENT_MODEL_HINT[a]))}</small>` : ""}</span>`],
    ...(s.path ? [[tr("場所"), `<code class="conn-path">${esc(s.path)}</code>`]] : []),
    ...(managed && s.state_dir && !clIsCodex(a) ? [[tr("設定フォルダ"), `<code class="conn-path">${esc(s.state_dir)}</code>`]] : []),
    ...(a === "codex" || (managed && clIsCodex(a)) ? [[tr("状態 DB"), s.state_dir ? `<code class="conn-path">${esc(s.state_dir)}</code>` : `<span class="muted">${tr("デスクトップアプリと共有")}</span>`]] : []),
  ];
  const folder = a === "codex" && s.path ? `<div class="d-sec" data-codex-folder-setup><h4>${tr("フォルダごとの確認")}</h4>
      <div class="conn-folder"><select class="conn-select" data-codex-project aria-label="${tr("確認するフォルダ")}">
        <option value="">${tr("ワークスペース")}</option>
        ${chatFolders().map((f) => `<option value="${esc(f.pid)}">${esc(f.p.name)}</option>`).join("")}
      </select><button class="btn sm" type="button" data-codex-folder-test disabled>${tr("会話を保存せず試す")}</button></div>
      <p class="sub conn-folder-status" role="status" data-codex-folder-status></p>
      <button type="button" class="btn sm" data-codex-restart data-srv-restart hidden>${tr("サーバーを再起動")}</button></div>` : "";
  const own = managed ? `<div class="d-sec"><h4>${tr("この接続")}</h4><div class="conn-acts">
      <button type="button" class="btn sm" data-ai-acct-rename="${esc(a)}" data-name="${esc(s.account || name)}">${I.edit}${tr("名前を変える")}</button>
      <button type="button" class="btn sm danger" data-ai-acct-remove="${esc(a)}" data-name="${esc(s.account || name)}" data-note="${esc(s.removal_note || "")}">${I.trash}${tr("外す")}</button></div></div>` : "";

  const waiting = !s.path ? "CLI が未検出" : loginUnknown ? "ログインの確認が必要" : "ログインが必要";
  const info = `<div class="d-sec"><h4>${tr("詳細")}</h4><dl class="setup-dl">${details.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl>
    ${clIsClaude(a) ? `<p class="sub">${tr("Claude Code の回答に含まれる事実は、使う前に元の資料などで確認してください。")}</p>` : ""}
    <p class="sub">${tr("入れ方・つなぎ方は本体の")} <code>${esc(s.doc)}</code></p></div>${folder}${own}`;
  openDrawer(`${top}<h2 class="d-title">${esc(name)}</h2>
    <div class="conn-state">${ready ? `<span class="badge st-done">${I.check}${tr("使えます")}</span>` : `<span class="badge st-waiting">${I.alert}${tr(waiting)}</span>`}
      ${!onboarding && route() !== "settings" ? `<a class="btn sm" href="#/settings?tab=ai">${tr("設定 → AI")}</a>` : ""}</div>
    ${steps}${onboarding ? "" : info}`);
  if (!onboarding) bindCodexFolder($("[data-codex-folder-setup]", drawer));
  if (managed) CH.stale = true;
}

async function agentOpenLogin(button) {
  const agent = button.dataset.agentLogin;
  const status = drawer.querySelector("[data-agent-login-status]");
  const visible = () => button.isConnected && drawer.classList.contains("open");
  button.disabled = true;
  status.hidden = false;
  status.classList.add("is-checking");
  status.textContent = tr("ログインを開いています…");
  try {
    await api("/api/agent-setup", { action: "open-login", agent });
    if (!visible()) return;
    status.textContent = tr("開いたウィンドウでログインしてください。完了すると、自動で確認します。");
    const deadline = Date.now() + 120000;
    const check = async () => {
      if (!visible()) return;
      let ready = false;
      try {
        if (!document.hidden) {
          const result = await apiGet("/api/start?agent=" + encodeURIComponent(agent));
          ready = result.state === "ready";
        }
      } catch { /* Retry while this setup drawer is open. */ }
      if (!visible()) return;
      if (ready) { openAgentSetup(agent, { onboarding: true }); return; }
      if (Date.now() < deadline) { setTimeout(check, 5000); return; }
      button.disabled = false;
      status.classList.remove("is-checking");
      status.textContent = tr("ログインが終わったら［ログインを確かめる］を押してください。");
    };
    setTimeout(check, 3500);
  } catch (e) {
    if (!visible()) return;
    status.classList.remove("is-checking");
    const manual = button.closest(".conn-step-body")?.querySelector("details");
    if (manual) {
      manual.open = true;
      status.textContent = tr("ログイン画面を開けませんでした。下のコマンドをターミナルで実行してください。");
    } else status.textContent = e.message;
    button.disabled = false;
  }
}

document.addEventListener("click", (e) => {
  const refresh = e.target.closest?.("[data-agent-setup-refresh]");
  if (refresh) {
    openAgentSetup(refresh.dataset.agentSetupRefresh, { onboarding: refresh.hasAttribute("data-agent-onboarding") });
    return;
  }
  const login = e.target.closest?.("[data-agent-login]");
  if (login) agentOpenLogin(login);
});

async function refreshCodexFolder(section) {
  const project = $("[data-codex-project]", section);
  const status = $("[data-codex-folder-status]", section);
  const button = $("[data-codex-folder-test]", section);
  $("[data-codex-restart]", section).hidden = true;
  const selected = project.value;
  button.disabled = true;
  status.textContent = tr("確認中…");
  try {
    const result = await apiGet("/api/codex/folder?" + new URLSearchParams({ project: selected }));
    if (!section.isConnected || project.value !== selected) return;
    status.textContent = result.folder_error || [
      result.cwd, result.auth === "signed_out" ? tr("未ログイン") : "",
      result.model ? tr("既定モデル {0}", { 0: result.model }) : tr("既定モデルを確認できませんでした"),
    ].filter(Boolean).join(" ／ ");
    button.disabled = Boolean(result.folder_error) || result.auth === "signed_out";
  } catch (e) {
    if (section.isConnected && project.value === selected) status.textContent = e.message;
  }
}

function bindCodexFolder(section) {
  if (!section) return;
  const project = $("[data-codex-project]", section);
  const status = $("[data-codex-folder-status]", section);
  const button = $("[data-codex-folder-test]", section);
  const restart = $("[data-codex-restart]", section);
  project.addEventListener("change", () => refreshCodexFolder(section));
  button.addEventListener("click", async () => {
    button.disabled = project.disabled = true;
    restart.hidden = true;
    status.textContent = tr("Codex の応答を待っています…");
    try {
      const result = await api("/api/codex/test", { project: project.value });
      status.textContent = tr("接続できました ／ {0}", { 0: result.cwd });
    } catch (e) {
      const syncFailed = codexManagedPreferencesError(e.message);
      status.textContent = syncFailed ? tr("Codex が Mac の管理設定を読み込めませんでした") : e.message;
      restart.hidden = !syncFailed || !canRestartDayShirube();
    } finally {
      button.disabled = project.disabled = false;
    }
  });
  refreshCodexFolder(section);
}

const AGENT_TEST = {
  text: { text: "接続テストです。「OK」とだけ返してください。", title: "接続テスト（返事）" },
  tool: { text: "接続テストです。このフォルダの AGENTS.md（無ければ CLAUDE.md）を読み、最初の見出しをそのまま1行で返してください。ファイルは変えないでください。", title: "接続テスト（ツール）" },
};
function agentTest(a, k) {
  const x = AGENT_TEST[k]; if (!x) return;
  closeDrawer(); CH.agent = a; chatOpenNew({ proj: "" }, x.text, `${x.title}・${clA(a).name}`);
}
