"""チャットのサブエージェント（Claude の Agent ツール）の動きを、画面に出す知らせにする。

Claude Code の stream-json は、サブエージェントの中の出力に parent_tool_use_id（呼んだ Agent ツールの id）を付けて流す。
それを見て、どのサブエージェントが今なにをしているかを知らせる（メインの返事の文には混ぜない）。

知らせ: {"k": "agent", "id": Agent ツールの id, "s": 状態, "at": 時刻(ms), ...}
  s: run（起動）・think・prep・tool・after・write・bg（裏で作業中）・done
  run のとき type（Explore など）・desc（任せた内容）・parent（入れ子なら親の id）。tool のとき name・text。done のとき ok。
"""
import time

AGENT_TOOLS = ("Agent", "Task")


def _now() -> int:
    return int(time.time() * 1000)


class SubAgents:
    def __init__(self):
        self.known: dict[str, dict] = {}   # Agent ツールの id → {"label", "type", "bg", "done"}

    @staticmethod
    def owner(j: dict) -> str | None:
        """この出力を出したサブエージェント（Agent ツールの id）。メインなら None"""
        return j.get("parent_tool_use_id") or None

    def label(self, pid: str) -> str:
        return (self.known.get(pid) or {}).get("label") or "サブエージェント"

    def started(self, c: dict, parent: str | None) -> dict | None:
        """Agent ツールを呼んだ（tool_use）"""
        if c.get("name") not in AGENT_TOOLS or not c.get("id"):
            return None
        inp = c.get("input") or {}
        typ = str(inp.get("subagent_type") or inp.get("name") or "general-purpose")
        desc = str(inp.get("description") or "")[:80]
        self.known[c["id"]] = {"label": (desc or typ)[:24], "type": typ, "bg": bool(inp.get("run_in_background")), "done": False}
        return {"k": "agent", "id": c["id"], "s": "run", "type": typ, "desc": desc, "parent": parent, "at": _now()}

    def state(self, pid: str, s: str, **kw) -> dict | None:
        x = self.known.get(pid)
        if not x or x["done"]:
            return None
        return {"k": "agent", "id": pid, "s": s, "at": _now(), **kw}

    def result(self, c: dict) -> dict | None:
        """Agent ツールの結果が返った（tool_result）。裏で動かしたものは、まだ終わっていない"""
        pid = c.get("tool_use_id")
        x = self.known.get(pid)
        if not x or x["done"]:
            return None
        if x["bg"] and not c.get("is_error"):
            return self.state(pid, "bg")
        x["done"] = True
        return {"k": "agent", "id": pid, "s": "done", "ok": not c.get("is_error"), "at": _now()}

    def system(self, j: dict) -> dict | None:
        """system の task_progress・task_notification（Claude Code の版によって出る）"""
        pid = j.get("tool_use_id")
        if pid not in self.known:
            return None
        if j.get("subtype") == "task_notification":
            x = self.known[pid]
            if x["done"]:
                return None
            x["done"] = True
            return {"k": "agent", "id": pid, "s": "done", "ok": j.get("status") in (None, "completed"), "at": _now()}
        if j.get("subtype") == "task_progress" and j.get("last_tool_name"):
            return self.state(pid, "tool", name=j["last_tool_name"], text=str(j.get("description") or "")[:160])
        return None


class BackgroundShells:
    """Main-agent Bash commands started with run_in_background.

    In print mode, Claude Code keeps the turn open (no `result`) until every background task ends,
    so a finished reply can look stuck. This tells the screen why the run is still going."""

    def __init__(self):
        self.pending: dict[str, str] = {}
        self.running: dict[str, str] = {}
        self.since: dict[str, int] = {}
        self.tasks: dict[str, str] = {}

    def started(self, c: dict, parent: str | None) -> None:
        inp = c.get("input") or {}
        if not parent and c.get("name") == "Bash" and inp.get("run_in_background") and c.get("id"):
            # Never use the raw command as a visible task name.
            self.pending[c["id"]] = str(inp.get("description") or "").strip()[:160] or "Bash"

    def _launch(self, key: str) -> dict | None:
        # Start the clock on confirmation, excluding time waiting for approval.
        if key in self.pending:
            self.running[key] = self.pending.pop(key)
            self.since[key] = _now()
            return {"k": "shell", "id": key, "s": "run", "desc": self.running[key], "at": self.since[key]}

    def _finish(self, key: str) -> dict | None:
        self.pending.pop(key, None)
        self.since.pop(key, None)
        if self.running.pop(key, None) is not None:
            return {"k": "shell", "id": key, "s": "done"}

    def result(self, c: dict) -> dict | None:
        key = c.get("tool_use_id")
        return self._finish(key) if c.get("is_error") else self._launch(key)

    def system(self, j: dict) -> dict | None:
        key, task = j.get("tool_use_id"), j.get("task_id")
        if j.get("subtype") == "task_started":
            if task and (key in self.pending or key in self.running):
                self.tasks[task] = key
            return self._launch(key)
        if j.get("subtype") == "task_notification":
            return self._finish(self.tasks.pop(task, key))

    def waiting(self, ev: dict, parent: str | None) -> dict | None:
        """Phase event when the reply ended but background commands still hold the turn open."""
        if parent or ev.get("type") != "message_delta" or not self.running:
            return None
        if (ev.get("delta") or {}).get("stop_reason") != "end_turn":
            return None
        return {"k": "phase", "s": "bg", "n": len(self.running), "text": " · ".join(self.running.values())[:160]}
