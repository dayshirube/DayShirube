"""画面のチャットから動かす AI（エージェントの CLI）のつなぎ口。

DayShirube のチャットは、AI の CLI を「1回の依頼 = 1回のコマンド実行」で動かし、出てくる JSON の行を
DayShirube 共通のイベントに直して画面に流す。AI ごとの違い（コマンドの組み立て・出力の読み方）はこのファイルの
アダプタ（Agent の子クラス）に閉じ込める。新しい AI をつなぐときは、クラスを1つ足して AGENTS に登録する
（手順は docs/agents.md）。Claude Code だけは画面の機能（使用量・会話ログの集計など）が多いので tasks.py 側にある。

DayShirube 共通のイベント（画面の chatPoll が読む）:
  {"k": "init", "session": ID, "model": 名前}      会話の ID が決まった（続きを話すときに使う）
  {"k": "delta", "id": 段落ID, "text": 差分}       文章の途中経過（無くてもよい）
  {"k": "text", "id": 段落ID, "text": 全文}        文章の段落が書き終わった
  {"k": "tool", "name": 種類, "text": 要約}        コマンドの実行・ファイルの編集などをした
  {"k": "image", "id": ツール呼び出しID, "blocks": MCP の結果} 画像ブロックを保存して画面へ返す
  {"k": "toolerr", "text": 内容}                   ツールが失敗した
  {"k": "done", "ok": bool, "text": エラー文|None, "usage": {...}}   返事が終わった
"""
from __future__ import annotations

import json
import os
import re
from pathlib import Path

import chat_approve
import chat_steps
import chat_watch
import claude_api_chat

INTERRUPTED_EXIT_CODES = {-15, -2, 130, 143}

_CODEX_COMMAND_ACTIONS = {
    "read": "ファイルの中身を読み取ろうとしています。",
    "listFiles": "フォルダの中にあるファイルやフォルダを一覧で確認しようとしています。",
    "search": "ファイルやその中の記述を検索します。",
}


def codex_command_words(item: dict) -> dict:
    actions = {action.get("type") for action in item.get("commandActions") or []}
    fallback = _CODEX_COMMAND_ACTIONS.get(next(iter(actions))) if len(actions) == 1 else None
    return chat_approve.tool_say("Bash", item, fallback=fallback or "コマンドを実行します。")

CLAUDE_EFFORTS = ("low", "medium", "high", "xhigh", "max")
CLAUDE_MODELS = (("auto", "おまかせ（依頼ごとに選ぶ）"), ("sonnet", "Sonnet"), ("opus", "Opus"), ("haiku", "Haiku（速い）"), ("fable", "Fable"))


def claude_model_id(value: str | None) -> bool:
    return bool(value and (value in dict(CLAUDE_MODELS) or re.fullmatch(r"claude-[a-z0-9][a-z0-9.-]{0,52}", value)))


CLAUDE_CHAT_MODES = (
    ("safe", "許可: 編集と tasks.py だけ"),
    ("auto", "許可: おまかせ（自動判定）"),
    ("auto-deny", "許可: おまかせ（確認が必要な操作は自動で拒否）"),
    # Not Codex's "unrestricted": a mode carried over from another AI must never skip Claude's own confirmation.
    ("allow-all", "許可: 確認なし（制限なし）"),
)
CLAUDE_CONVERSATION_MODES = ("allow-all",)   # picked per conversation, never saved as a default


class Agent:
    id = ""
    label = ""
    cmd = ""                       # PATH で探すコマンド名
    install = ""                   # 見つからないときに出す案内
    models: list[tuple[str, str]] = [("", "モデル: 既定")]
    modes: list[tuple[str, str]] = [("safe", "許可: 編集と tasks.py だけ"), ("auto", "許可: おまかせ")]
    rules_file = ""                # この AI が自動で読むルールのファイル名（AGENTS.md など）
    images = False                 # 画像を渡せるか
    records_usage = False          # 返事ごとの使用量を DayShirube が記録する（AI エージェントタブ用。tools/agy_stats.py）
    hidden = False                 # チャットの選択肢・設定の一覧に出さない（ほかの AI の部品。続きの会話は動く）
    watch_edits = False            # 変更の中身を出さない AI: 作業フォルダの変化から差分を作る（tools/codex_edits.py の Watch）
    efforts: list[tuple[str, str]] | None = None   # 考える深さの選択肢（画面の「深さ」）。選べる AI は argv(..., effort=) を受け取る

    def edit_point(self, j: dict) -> tuple[bool, list[str]] | None:
        """watch_edits の AI 用。この行で作業フォルダを見直すか: None=見ない、(True, 名指しのパス)=差分を出す、
        (False, …)=その間の変化を覚え直すだけ（AI の外での書き換えを数えないため）。"""
        return None

    def bin(self) -> str | None:
        # Windows 側（/mnt/c/...）のコマンドは WSL では動かないことが多い（npm の shim など）ので使わない
        for d in os.environ.get("PATH", "").split(os.pathsep):
            if d and not d.startswith("/mnt/"):
                c = Path(d) / self.cmd
                if c.is_file() and os.access(c, os.X_OK):
                    return str(c)
        for c in sorted(Path.home().glob(f".nvm/versions/node/*/bin/{self.cmd}"), reverse=True):
            return str(c)
        return None

    def available(self, ws: Path | None) -> bool:
        """False hides the connection from the lists for this workspace."""
        return True

    def default_model(self) -> str | None:
        """「モデル: 既定」のときに実際に使われるモデルの名前（分かれば）。"""
        return None

    def env(self) -> dict[str, str]:
        """この AI を起動するときに足す環境変数（設定フォルダを分けるときなど）。"""
        return {}

    def process_env(self, base: dict[str, str]) -> dict[str, str]:
        return {**base, **self.env()}

    def argv(self, exe: str, message: str, session: str | None, model: str | None, mode: str,
             cwd: Path, workspace: Path, images: list[Path], system: str) -> list[str]:
        raise NotImplementedError

    def parse(self, j: dict, st: dict) -> list[dict]:
        """出力の1行（JSON）を DayShirube 共通のイベントに直す。st は1回の実行の間だけ持つ作業用の dict。"""
        raise NotImplementedError

    def workspace_bin(self, ws: Path | None):
        return self.bin()

    def setup(self) -> dict:
        """固有の確認手順がない接続でも CLI の場所と起動方法を示す。"""
        return {"agent": self.id, "name": self.label, "path": self.bin(), "default_model": self.default_model(),
                "login": None, "install": self.install, "login_cmd": self.cmd, "doc": "docs/agents.md"}

    def info(self, ws: Path | None = None) -> dict:
        exe = self.workspace_bin(ws)
        return {"id": self.id, "label": self.label, "ok": bool(exe), "install": self.install, "path": exe,
                "models": self.models, "modes": self.modes, "images": self.images, "default_model": self.default_model(),
                **({"efforts": [list(x) for x in self.efforts]} if self.efforts else {})}


class Codex(Agent):
    """OpenAI Codex CLI。対話チャットは App Server、無人処理は `codex exec --json`。
    ルールは AGENTS.md、スキルは .agents/skills/ と ~/.agents/skills/ を読む（Claude と同じ SKILL.md の形）。"""
    id = "codex"
    label = "Codex"
    cmd = "codex"
    install = "python3 tools/setup.py <ワークスペース> --link --install-codex で入れ（公式の単体版）、codex login でログインしてください"
    # Names change often, so only the default and "auto" (tools/chat_plan.py). More come from profile.yaml agents.codex.models
    models = [("", "モデル: 既定"), ("auto", "おまかせ（依頼ごとに選ぶ）")]
    modes = [("safe", "許可: 範囲外の操作は確認"), ("auto", "許可: ネットも可（範囲外は確認）"), ("unrestricted", "許可: 確認なし（制限なし）")]
    # 考える深さ（model_reasoning_effort）。ultra（自動で分担）は使用量が読めないので出さない。既定は config.toml の値
    efforts = [("", "既定"), ("low", "low"), ("medium", "medium"), ("high", "high"), ("xhigh", "xhigh"), ("max", "max")]
    rules_file = "AGENTS.md"
    images = True
    watch_edits = True
    isolated_state = False

    def edit_point(self, j):
        if j.get("type") not in ("item.started", "item.completed"):
            return None
        it = j.get("item") or {}
        edit = j["type"] == "item.completed" and it.get("type") in ("command_execution", "file_change")
        return edit, [str(c.get("path") or "") for c in it.get("changes") or [] if isinstance(c, dict) and c.get("path")]

    def bin(self):
        import codex_setup
        return codex_setup.find_bin()

    def state_dir(self) -> Path:
        import codex_setup
        return codex_setup.state_dir()

    def process_env(self, base):
        import output_guard
        return output_guard.codex_env(super().process_env(base))

    def default_model(self):
        import codex_setup
        return codex_setup.default_model()

    def argv(self, exe, message, session, model, mode, cwd, workspace, images, system, effort=None):
        # サンドボックス: 書けるのは今のフォルダと、ワークスペース（tasks.py が data/ に書くため）
        a = [exe, "exec", "--json"]
        for p in images:   # -i は値を続けて取るので、別のオプションの前に置く（プロンプトが画像と間違われないように）
            a += ["-i", str(p)]
        a += ["--skip-git-repo-check"]
        if mode == "reply":
            # 自動再開は返事だけ。シェル・連携・検索を起動せず、設定から許可を引き継がない。
            a += ["--sandbox", "read-only", "--ignore-user-config", "--ignore-rules", "--disable", "shell_tool",
                  "--disable", "apps", "--disable", "plugins", "-c", 'approval_policy="never"',
                  "-c", "mcp_servers={}", "-c", 'web_search="disabled"']
        else:
            a += ["--sandbox", "workspace-write", "-c",
                  f"sandbox_workspace_write.writable_roots={json.dumps([str(workspace)])}"]
            if self.id == "codex":   # 本人が見ていない依頼で自動承認を引き継がない
                a += ["-c", 'approvals_reviewer="user"']
        if mode == "auto":
            a += ["-c", "sandbox_workspace_write.network_access=true"]
        import codex_setup
        if self.isolated_state or codex_setup.is_managed(exe):
            self.state_dir().mkdir(parents=True, exist_ok=True)
            a += ["-c", f"sqlite_home={json.dumps(str(self.state_dir()))}"]
        if model:
            a += ["-m", model]
        if effort and effort in dict(self.efforts):
            a += ["-c", f"model_reasoning_effort={json.dumps(effort)}"]
        if session:
            return a + ["resume", session, message]
        # 新しい会話のときだけ、Bridge の画面から呼ばれていることを最初に伝える（Codex には追記用のシステムプロンプトが無い）
        return a + ["-C", str(cwd), f"{system}\n\n---\n\n{message}"]

    def parse(self, j, st):
        t = j.get("type")
        it = j.get("item") or {}
        k = it.get("type") or it.get("item_type")
        if t == "thread.started":
            return [{"k": "init", "session": j.get("thread_id"), "model": None}]
        if t == "item.started" and k in ("agent_message", "assistant_message"):
            if it.get("phase") == "commentary":
                st.setdefault("commentary", set()).add(it.get("id"))
            return []
        if t == "item.delta":
            phase = {"phase": "commentary"} if it.get("id") in st.get("commentary", ()) else {}
            return [{"k": "delta", "id": it.get("id"), "text": it.get("text") or "", **phase}]
        if t == "turn.plan.updated":
            event = chat_steps.snapshot(j.get("plan"))
            return [event] if event else []
        if t in ("item.started", "item.updated", "item.completed") and k == "todo_list":
            event = chat_steps.snapshot(it.get("items"), legacy=True)
            return [event] if event else []
        if t == "item.started" and k == "command_execution":
            command = str(it.get("command") or "")
            return [{"k": "tool", "name": "Bash", "text": command[:160], **codex_command_words(it)}]
        if t == "item.started" and k == "mcp_tool_call" and (it.get("server"), it.get("tool")) == ("cua_repl", "js"):
            if call_id := it.get("id"):
                calls = st.setdefault("browser_calls", set())
                if call_id not in calls:
                    calls.add(call_id)
                    about = chat_watch.describe_app_call(it.get("arguments"), st.setdefault("watch_apps", {}))
                    st.setdefault("watch_calls", {})[call_id] = about
                    return [{"k": "tool", "name": "cua_repl.js", "text": "", **about}]
        if t == "item.completed":
            if k in ("agent_message", "assistant_message"):
                commentary = it.get("phase") == "commentary" or it.get("id") in st.get("commentary", ())
                phase = {"phase": "commentary"} if commentary else {}
                return [{"k": "text", "id": it.get("id"), "text": it.get("text") or "", **phase}]
            if k == "command_execution":
                events = []
                code = it.get("exit_code")
                if code not in (None, 0):
                    interrupted = code in INTERRUPTED_EXIT_CODES
                    fallback = "コマンドが中断されました" if interrupted else "コマンドの実行に失敗しました"
                    output = str(it.get("aggregated_output") or "")[-300:]
                    events.append({"k": "toolerr", "text": output or fallback, "exit_code": code,
                                   "interrupted": interrupted})
                return [*events, {"k": "phase", "s": "after"}]
            if k == "file_change":   # 1ファイルごとに1行。パスを付けると、画面が「この返事で作った・直した資料」のカードにまとめる
                if st.get("watch"):   # 差分は codex_edits.Watch が作る（チャットの reader が呼ぶ）
                    return []
                out = []
                for c in it.get("changes") or []:
                    p = str(c.get("path") or "")
                    if not p:
                        continue
                    if not p.startswith("/") and st.get("cwd"):
                        p = str(Path(st["cwd"]) / p)
                    kind = str(c.get("kind") or "update")
                    name = "Write" if kind == "add" else "Delete" if kind == "delete" else "Edit"
                    out.append({"k": "tool", "name": name, "text": p[:160], "path": p})
                return out
            if k == "mcp_tool_call":
                events = []
                calls = st.get("browser_calls", set())
                if it.get("id") in calls:
                    calls.remove(it["id"])
                else:
                    events.append({"k": "tool", "name": f"{it.get('server')}.{it.get('tool')}", "text": ""})
                blocks = (it.get("result") or {}).get("content")
                if blocks and it.get("status") == "completed":
                    about = st.get("watch_calls", {}).pop(it.get("id"), None)
                    if about is None and it.get("server") != "cua_repl":
                        about = chat_watch.describe_tool(f"mcp__{it.get('server')}__{it.get('tool')}", it.get("arguments"))
                    events.append({"k": "image", "id": it.get("id"), "blocks": blocks, **(about or {})})
                return events
            if k == "web_search":
                return [{"k": "tool", "name": "WebSearch", "text": str(it.get("query") or "")[:160]}]
            if k == "error":
                return [{"k": "toolerr", "text": str(it.get("message") or "")[:300]}]
        if t == "turn.completed":
            return [{"k": "done", "ok": True, "text": None, "usage": j.get("usage")}]
        if t == "turn.failed":
            return [{"k": "done", "ok": False, "text": str((j.get("error") or {}).get("message") or "失敗しました")}]
        if t == "error":
            return [{"k": "toolerr", "text": str(j.get("message") or "")[:300]}]
        return []


class Antigravity(Agent):
    """Google Antigravity CLI（`agy -p … --output-format stream-json`）。Gemini CLI の後継。ログインは `agy` を起動して Google アカウントで。
    ルールは AGENTS.md（と GEMINI.md）、スキルは .agents/skills/ を読む（Codex と共通）。
    出力は {"event": "init" | "step_update" | "result"}。step_update は step_type（agent_response・tool など）と state（ACTIVE・DONE・ERROR）。
    非対話では許可を聞けないので、許可の無い操作は止まらずに飛ばされる（result の denied_actions）。許可は --settings の permissions.allow で渡す。"""
    id = "antigravity"
    label = "Antigravity"
    cmd = "agy"
    install = "curl -fsSL https://antigravity.google/cli/install.sh | bash で入れ、agy を一度起動して Google アカウントでログインしてください"
    models = [("", "モデル: 既定")]   # 名前は変わりやすいので既定だけ（一覧は agy models）。使うものは profile.yaml の agents.antigravity.models で足す
    modes = [("safe", "許可: このフォルダとデータの編集・tasks.py だけ"), ("auto", "許可: おまかせ（コマンドも可）")]
    rules_file = "AGENTS.md"
    images = False                 # 非対話で画像を渡す方法が無い（2026-11 時点・1.5.20）
    watch_edits = True             # 編集のツールは変更の中身を出さない
    records_usage = True           # 使用量を読める形で残さないので、DayShirube が返事ごとに記録する（tools/agy_stats.py）
    READ_COMMANDS = ("ls", "cat", "head", "tail", "wc", "grep", "rg", "pwd", "date", "git status", "git diff", "git log", "git show")
    EDIT_TOOLS = {"edit_file", "write_to_file", "write_file", "replace_file_content", "multi_replace_file_content", "sed_file", "notebook_edit"}

    def bin(self):
        import sys
        if sys.platform == "win32":
            from windows_cli import find_executable, user_app_data

            return find_executable(("agy.exe",), user_app_data("LOCALAPPDATA", "Local") / "agy/bin")
        return super().bin() or next((str(c) for c in [Path.home() / ".local" / "bin" / "agy"] if c.is_file() and os.access(c, os.X_OK)), None)

    def default_model(self):
        import agy_stats
        return agy_stats.default_model()

    def session_settings(self) -> dict:
        return {}

    def argv(self, exe, message, session, model, mode, cwd, workspace, images, system):
        roots = list(dict.fromkeys(str(Path(p).resolve()) for p in (cwd, workspace)))
        allow = [f"write_file({r}/)" for r in roots]
        # 規則は前方一致（command(ls) で ls -la も通る。&& でつないだコマンドは1つずつ見る）。安全側は tasks.py と読むだけのコマンド
        # （1つでも断られると、返事の文章が出ないまま終わることがあるため）
        allow += ["command(*)"] if mode == "auto" else [f"command({c})" for c in (
            "python3 tools/tasks.py", f"python3 {Path(workspace).resolve()}/tools/tasks.py",
            f"python3 {Path(__file__).resolve().parent}/tasks.py", f'python3 "{Path(__file__).resolve().parent}/tasks.py"',   # ~/.gemini/GEMINI.md の案内（setup.py）
            *self.READ_COMMANDS)]
        a = [exe, "--output-format", "stream-json", "--mode", "accept-edits", "--settings", json.dumps({**self.session_settings(), "permissions": {"allow": allow}})]
        # ワークスペースを足すと、コマンドは最後に足したフォルダで動く（1.5.20）。今のフォルダを最後にもう一度足して、そこで動かす
        for r in roots[1:] + roots[:1] if len(roots) > 1 else []:
            a += ["--add-dir", r]
        if model:
            a += ["--model", model]
        if session:
            return a + ["--conversation", session, "-p", message]
        # 追記用のシステムプロンプトが無いので、新しい会話のときだけ Bridge の画面から呼ばれていることを最初に伝える
        return a + ["-p", f"{system}\n\n---\n\n{message}"]

    def edit_point(self, j):
        s = j.get("step_update") or {}
        if j.get("event") != "step_update" or s.get("step_type") != "tool":
            return None
        p = ((s.get("tool_info") or {}).get("parameters") or {}).get("Path") or ""
        return s.get("state") != "ACTIVE" and s.get("tool_name") in self.EDIT_TOOLS | {"run_command"}, [str(p)] if p and s.get("tool_name") in self.EDIT_TOOLS else []

    def parse(self, j, st):
        ev = j.get("event")
        if ev == "init":
            i = j.get("init") or {}
            return [{"k": "init", "session": j.get("conversation_id"), "model": i.get("model")}]
        if ev == "step_update":
            s = j.get("step_update") or {}
            kind, state, idx = s.get("step_type"), s.get("state"), s.get("step_index")
            if kind == "agent_response":
                out = []
                buf = st.setdefault("buf", {})
                if s.get("text_delta"):
                    buf[idx] = buf.get(idx, "") + s["text_delta"]
                    out.append({"k": "delta", "id": f"s{idx}", "text": s["text_delta"]})
                if state == "DONE" and buf.get(idx, "").strip():
                    out.append({"k": "text", "id": f"s{idx}", "text": buf.pop(idx).strip()})
                return out
            if kind == "tool":
                name = s.get("tool_name") or ""
                info = s.get("tool_info") or {}
                prm = info.get("parameters") or {}
                if state == "ERROR":
                    err = info.get("error") or {}
                    return [{"k": "toolerr", "text": str(err.get("message") or f"{name} が失敗しました")[:300]}]
                if state != "ACTIVE" or (idx, name) in st.setdefault("seen", set()):
                    return []
                st["seen"].add((idx, name))
                path = str(prm.get("Path") or "")
                if name in self.EDIT_TOOLS:
                    if st.get("watch"):   # 差分は codex_edits.Watch が作る（チャットの reader が呼ぶ）
                        return []
                    return [{"k": "tool", "name": "Write" if name in ("write_to_file", "write_file") else "Edit", "text": path[:160], **({"path": path} if path else {})}]
                if name == "run_command":
                    return [{"k": "tool", "name": "Bash", "text": str(prm.get("CommandLine") or "")[:160]}]
                if name in ("read_file", "view_file", "list_dir"):
                    return [{"k": "tool", "name": "Read", "text": path or str(prm.get("DirectoryPath") or "")[:160]}]
                if name in ("search_web", "read_url_content"):
                    return [{"k": "tool", "name": "WebSearch" if name == "search_web" else "WebFetch", "text": str(prm.get("query") or prm.get("Query") or prm.get("Url") or "")[:160]}]
                return [{"k": "tool", "name": name, "text": ""}]
            return []
        if ev == "result":
            r = j.get("result") or {}
            out = []
            denied = [d.get("display_name") or d.get("action") for d in r.get("denied_actions") or [] if isinstance(d, dict)]
            if denied:
                out.append({"k": "toolerr", "text": f"許可が無いので実行しませんでした: {'、'.join(dict.fromkeys(map(str, denied)))}（許可を「おまかせ」にするか、ターミナルで agy を使ってください）"})
            ok = r.get("status") == "SUCCESS"
            out.append({"k": "done", "ok": ok, "text": None if ok else str(r.get("error") or r.get("status") or "失敗しました")[:300], "usage": r.get("usage")})
            return out
        if ev == "error":
            return [{"k": "toolerr", "text": str(j.get("message") or j.get("error") or "")[:300]}]
        return []


class CodexAPI(Codex):
    """Codex を OpenAI の API キー（従量課金）で動かす。ChatGPT のプランの Codex（~/.codex）とは設定フォルダを分ける
    （CODEX_HOME=~/.local/share/bridge/codex-api。会話の記録・ログイン・設定はここ）。ログインは tools/codex_api.py login。
    有料プラン（こちらで AI の代金を払う形）の原価を測るための口。"""
    id = "codex-api"
    hidden = True                  # DayShirube AI の部品（本格的な作業を回す先）なので、単独では選ばせない
    label = "Codex（API キー）"   # DayShirube AI（BridgeAI）が本格的な作業を回す先。AI エージェントタブでは「DayShirube AI」としてまとめて出す
    install = "python3 tools/codex_api.py login で、秘密の保管庫の API キーでログインしてください（docs/agents.md）"
    modes = [("safe", "許可: このフォルダとデータの編集だけ"), ("auto", "許可: おまかせ（ネットも可）")]

    @staticmethod
    def home() -> Path:
        return Path.home() / ".local" / "share" / "bridge" / "codex-api"

    def env(self):
        return {"CODEX_HOME": str(self.home())}

    def state_dir(self):
        return self.home() / "state"

    def default_model(self):
        try:
            import tomllib
            return tomllib.loads((self.home() / "config.toml").read_text(encoding="utf-8")).get("model")
        except (OSError, ValueError, ImportError):
            return None

    def bin(self):   # ログインするまでは選べないようにする
        exe = super().bin()
        return exe if exe and (self.home() / "auth.json").exists() else None


class BridgeAI(Agent):
    """DayShirube AI（tools/bridge_ai.py）: 依頼ごとに Decisions API で行き先を選び、朝の計画・軽い質問は1回の呼び出しで、
    それ以外は API キーの Codex をエージェントとして動かす。有料プラン（こちらで払う形）の試作。
    出力は {"bridge": [共通のイベント]} の行と、Codex に回したときの Codex の行（Codex と同じに読む）。"""
    id = "bridge-ai"
    label = "DayShirube AI"
    cmd = "python3"
    install = "設定のアカウントで招待済みのPCをつなぐか、Codex（API キー）にログインしてください。"
    models = [("", "作業のモデル: 既定")]   # 本格的な作業（Codex）に回したときのモデル。1回で済ませる分は Terra
    # 許可。safe は Cloud 経由なら書き換えの前に、Codex（API キー）に回したときは読むだけの枠で動かして、承認カードで聞く（tools/bridge_ai.py）
    modes = [("safe", "許可: データの変更は確認"), ("auto", "許可: おまかせ（データの変更も自動）")]
    rules_file = "AGENTS.md"
    images = False
    watch_edits = True
    edit_point = Codex.edit_point

    def bin(self):
        import sys
        return sys.executable if CodexAPI().bin() else None

    def workspace_bin(self, ws):
        import cloud_link
        import vault_crypt
        import sys
        exe = self.bin()
        if exe or ws is None:
            return exe
        try:
            return sys.executable if cloud_link.load(ws) else None
        except (vault_crypt.Unavailable, OSError, ValueError):
            return None

    def argv(self, exe, message, session, model, mode, cwd, workspace, images, system):
        a = [exe, str(Path(__file__).resolve().parent / "bridge_ai.py"), "--cwd", str(cwd), "--workspace", str(workspace), "--mode", mode]
        if model:
            a += ["--model", model]
        if session:
            a += ["--session", session]
        if system:
            a += ["--system", system]
        return a + ["--", message]

    def parse(self, j, st):
        if "bridge" in j:
            return [e for e in j["bridge"] if isinstance(e, dict) and e.get("k")]
        return Codex.parse(self, j, st)


class ClaudeAPI(Agent):
    """The user's Anthropic API account, DayShirube Dev only (tools/claude_api_chat.py)."""
    id = "claude-api"
    label = "Claude API"
    cmd = "python3"
    install = "Claude API は開発版（DayShirube Dev）でのみ使えます。"
    models = [("", "モデル: 既定"), *claude_api_chat.MODELS]
    modes = [("safe", "許可: データの変更は確認"), ("auto", "許可: おまかせ（データの変更も自動）")]
    efforts = [("", "既定"), ("low", "low"), ("medium", "medium"), ("high", "high"), ("xhigh", "xhigh"), ("max", "max")]
    rules_file = "AGENTS.md"
    watch_edits = True
    edit_point = Codex.edit_point

    def available(self, ws):
        return claude_api_chat.enabled(ws)

    def bin(self):
        import sys
        return sys.executable

    def workspace_bin(self, ws):
        return self.bin() if self.available(ws) else None

    def default_model(self):
        return claude_api_chat.DEFAULT_MODEL

    def argv(self, exe, message, session, model, mode, cwd, workspace, images, system, effort=None):
        a = [exe, str(Path(__file__).resolve().parent / "claude_api_chat.py"), "--cwd", str(cwd), "--workspace", str(workspace), "--mode", mode]
        for flag, value in (("--model", model), ("--effort", effort), ("--session", session), ("--system", system)):
            if value:
                a += [flag, value]
        return a + ["--", message]

    def parse(self, j, st):
        return [e for e in j.get("bridge") or [] if isinstance(e, dict) and e.get("k")]


AGENTS: dict[str, Agent] = {a.id: a for a in (BridgeAI(), Codex(), CodexAPI(), Antigravity(), ClaudeAPI())}   # Claude は tasks.py 側（id: claude）
