"""Pick a lean Claude Code setup for each chat request with one Decisions API call (docs/agents.md).

Every Claude Code call re-reads the tool definitions and the MCP connector list. Agent and Workflow
alone are about 13k tokens and the claude.ai connectors about 8k, yet most secretary requests use
neither. Before a Claude chat starts, the same Decisions API call that picks skills (tools/skill_pick.py)
also answers two more questions:

- tools: "standard" (files, commands, search, web) or "parallel" (adds Agent and Workflow)
- connectors: "off" (no MCP connectors) or "on" (mail, calendar, Slack, Drive, ...)

A conversation never loses tools or connectors once it had them: the tool list is the start of the
prompt cache, so trimming mid-conversation would rewrite the whole cache. Turning them on later is
allowed (one cache rewrite). Resumed conversations with no saved plan keep everything.
Failures fall back to the full setup, so the chat always continues.
"""
from __future__ import annotations

import datetime as dt
import json
from pathlib import Path

HEAVY_TOOLS = ("Agent", "Workflow")
KEEP = 500

TOOLS_Q = {"type": "choice", "name": "tools", "choices": [
    {"value": "standard", "description": "Read and edit files, run commands, search, use the web. Covers almost every request, "
                                         "including tasks, schedules, memos, documents and ordinary code changes."},
    {"value": "parallel", "description": "A large job that needs sub-agents or multi-agent workflows: investigating many files "
                                         "or sources in parallel, or the user explicitly asks for agents or a workflow."},
], "instructions": "Choose the tool set the assistant needs for this request. Prefer standard unless parallel work is clearly needed."}

CONNECTORS_Q = {"type": "choice", "name": "connectors", "choices": [
    {"value": "off", "description": "Everything inside DayShirube or this computer: tasks and task IDs such as PROJ-123, "
                                    "projects, the daily plan and schedule, notes, minutes, local files, code, web search. Most requests."},
    {"value": "on", "description": "Must read or write the user's external accounts: mail (Gmail, Outlook), Google or Outlook "
                                   "calendar events, Slack, Google Drive/Docs/Sheets, Microsoft 365, Notion, or a ticket in Jira or Linear."},
], "instructions": ("Choose on only when the request names an external service or clearly needs one. "
                     "Task IDs, plans, schedules and notes are kept inside DayShirube, so they mean off.")}

RANK = {"tools": ("standard", "parallel"), "connectors": ("off", "on")}
FULL = {"tools": "parallel", "connectors": "on"}


def _store(ws: Path) -> Path:
    return ws / ".bridge" / "chat_plans.json"


def _load(ws: Path) -> dict:
    try:
        d = json.loads(_store(ws).read_text(encoding="utf-8"))
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def saved(ws: Path, native: str | None) -> dict | None:
    p = _load(ws).get(native) if native else None
    return {k: p[k] for k in RANK if p.get(k) in RANK[k]} if isinstance(p, dict) and all(p.get(k) in RANK[k] for k in RANK) else None


def remember(ws: Path, native: str | None, plan: dict | None) -> None:
    """Keep the setup a conversation started with, so later turns do not trim it."""
    if not native or not plan:
        return
    d = _load(ws)
    d[native] = {**{k: plan[k] for k in RANK}, "at": dt.datetime.now().isoformat(timespec="seconds")}
    if len(d) > KEEP:
        d = dict(sorted(d.items(), key=lambda kv: str((kv[1] or {}).get("at", "")))[-KEEP:])
    try:
        _store(ws).parent.mkdir(parents=True, exist_ok=True)
        _store(ws).write_text(json.dumps(d, ensure_ascii=False), encoding="utf-8")
    except OSError:
        pass


def merge(prev: dict | None, picked: dict | None, resumed: bool) -> dict:
    """Never trim a running conversation. New conversations use the pick; unknown ones stay full."""
    if resumed and prev is None:
        return dict(FULL)
    if picked is None:
        return dict(prev or FULL)
    if prev is None:
        return dict(picked)
    return {k: RANK[k][max(RANK[k].index(prev[k]), RANK[k].index(picked[k]))] for k in RANK}


def read_answers(answers: list[dict]) -> dict | None:
    """The tools/connectors answers of a Decisions API reply (questions 2 and 3), or None."""
    if len(answers) < len(RANK):
        return None
    out = {}
    for key, a in zip(RANK, answers):
        if not isinstance(a, dict) or a.get("type") != "choice" or a.get("choice") not in RANK[key]:
            return None
        out[key] = a["choice"]
    return out


def claude_args(plan: dict) -> tuple[list[str], list[str]]:
    """(extra tools to disallow, extra CLI arguments) for this setup."""
    deny = list(HEAVY_TOOLS) if plan.get("tools") == "standard" else []
    extra = ["--strict-mcp-config"] if plan.get("connectors") == "off" else []
    return deny, extra


def hint(plan: dict, language: str = "ja") -> str:
    """Tell the assistant what was left out, so it can ask instead of guessing."""
    off = []
    if plan.get("tools") == "standard":
        off.append("sub-agents and workflows (Agent, Workflow)" if language == "en" else "サブエージェントとワークフロー（Agent・Workflow）")
    if plan.get("connectors") == "off":
        off.append("connected accounts (MCP: mail, calendar, Slack, Drive, ...)" if language == "en"
                   else "外部の接続（MCP。メール・カレンダー・Slack・Drive など）")
    if not off:
        return ""
    if language == "en":
        return ("To save tokens, DayShirube left these out for this request: " + "; ".join(off)
                + ". If the request really needs them, say so in one line; the user's next message turns them on.")
    return ("DayShirube は無駄を減らすため、この依頼では次を外しています: " + "、".join(off)
            + "。本当に必要なら、そのことを一言伝えてください（次の発言で使えるようになります）。")


def record(ws: Path, native: str | None, cwd: Path, plan: dict, how: str) -> None:
    f = ws / ".bridge" / "chat_plan_log.jsonl"
    try:
        f.parent.mkdir(parents=True, exist_ok=True)
        with f.open("a", encoding="utf-8") as fp:
            fp.write(json.dumps({"at": dt.datetime.now().isoformat(timespec="seconds"), "native": native, "cwd": str(cwd),
                                 "how": how, **{k: plan[k] for k in RANK}}, ensure_ascii=False) + "\n")
    except OSError:
        pass
