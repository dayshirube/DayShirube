"""Pick a lean Claude Code setup for each chat request with one Decisions API call (docs/agents.md).

Every Claude Code call re-reads the tool definitions and the MCP connector list. Agent and Workflow
alone are about 13k tokens and the claude.ai connectors about 8k, yet most secretary requests use
neither. Before a Claude chat starts, the same Decisions API call that picks skills (tools/skill_pick.py)
also answers two more questions:

- tools: "standard" (files, commands, search, web) or "parallel" (adds Agent and Workflow)
- connectors: "off" (no claude.ai connectors) or "on" (mail, calendar, Slack, Drive, ...).
  MCP servers set up on this computer stay in both cases: the user added them on purpose and they cost little.
- depth: "light" / "standard" / "deep". Used only when the chat model is "auto" (おまかせ):
  light and standard = Sonnet at medium effort (low effort scored clearly lower in testing),
  deep = Opus at high effort. Codex reserves Terra for light requests and uses Sol for workflows.

A conversation never loses tools or connectors, or goes to a lighter model, once it had them: the tool list is the start of the
prompt cache, so trimming mid-conversation would rewrite the whole cache. Turning them on later is
allowed (one cache rewrite). Resumed conversations with no saved plan keep everything.
Failures fall back to the full setup, so the chat always continues.
"""
from __future__ import annotations

import datetime as dt
import json
import re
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

DEPTH_Q = {"type": "choice", "name": "depth", "choices": [
    {"value": "light", "description": "Quick and routine: a short answer, a status check, one small edit, adding or updating a task, "
                                      "greetings, simple lookups."},
    {"value": "standard", "description": "Ordinary work: planning the day, organizing notes, writing a document or message, "
                                         "a normal bug fix or feature, research with a few sources."},
    {"value": "deep", "description": "Hard reasoning: design or architecture decisions, tricky bugs whose cause is unclear, "
                                     "large refactors, security, careful review, long multi-step investigations, or the user asks for the best quality."},
], "instructions": "Choose how much reasoning this request needs. Do not under-rate hard requests; quality matters more than cost there."}

QUESTIONS = [TOOLS_Q, CONNECTORS_Q, DEPTH_Q]
CODEX_QUESTIONS = [TOOLS_Q, CONNECTORS_Q, {
    **DEPTH_Q,
    "instructions": ("Reserve light for a single simple operation or question. Judge the full work implied by "
                     "the request and the relevant skill, even for short prompts. Choose at least standard for "
                     "multiple stages (e.g. research, writing and verification), batches, or continuing such work. "
                     "Use deep for difficult investigations."),
}]
RANK = {"tools": ("standard", "parallel"), "connectors": ("off", "on"), "depth": ("light", "standard", "deep")}
FULL = {"tools": "parallel", "connectors": "on", "depth": "standard"}
DEPTH_MODEL = {"light": ("sonnet", "medium"), "standard": ("sonnet", "medium"), "deep": ("opus", "high")}


# Codex "auto" (2026-12-11 evaluation): Terra is best and cheapest for quick requests; Sol at medium beat high elsewhere.
# Model names change, so profile.yaml agents.codex.auto can override each depth: {light: {model, effort}} or a model name.
CODEX_DEPTH_MODEL = {"light": ("gpt-6.1-terra", "medium"), "standard": ("gpt-6.2-sol", "medium"),
                     "deep": ("gpt-6.2-sol", "medium")}


def _depth(plan: dict | None) -> str:
    d = (plan or {}).get("depth")
    return d if d in RANK["depth"] else "standard"


def model_for(plan: dict | None) -> tuple[str, str]:
    """(model, effort) for the "auto" model choice."""
    return DEPTH_MODEL[_depth(plan)]


# A short instruction can hide a full workflow. The picker sees skill summaries,
# not their procedures, and may skip a brief continuation altogether.
_WORKFLOW_SKILLS = {"trend", "morning", "review", "weekly", "meeting", "make-pack", "slide-deck", "schedule-import"}
_SKILL_COMMAND = re.compile(r"(?<!\S)[/$]([\w.-]+)")
_WORKFLOW = re.compile(
    r"(?:トレンド|号|記事|資料|報告書|レポート|スライド|週報)[」』】]?[をの]?(?:作|書|仕上|生成)|"
    r"(?:して|したら|調べて|直して|作って|書いて|読んで|集めて|比べて|まとめて|見て|決めて)"
    r"[、,。\s]*(?!ください|下さい|ほしい|欲しい|くれる|もらえ|ね[。！!]*$)\w|"
    r"(?:と|から|・|、)(?:実装|修正|検査|確認|検証|テスト|保存|公開|配布|コミット)|"
    r"その後|それから|順番に|一通り|両方|どちらも|複数工程|続けて|つづけて|続きから|"
    r"\b(?:then|afterwards|do both|multi[- ]?step|continue|resume|end[- ]to[- ]end)\b|"
    r"\b(?:and|also)\s+(?:\w+ly\s+)?(?:check|verify|test|write|save|fix|run|build|publish|push|commit|review|compare|summarize)\b",
    re.IGNORECASE,
)
_LIST_ITEM = re.compile(r"^[ \t]*(?:[-*] +|\d+[.)、])", re.MULTILINE)


def codex_plan(plan: dict, message: str, skills: list[str]) -> dict:
    """Apply the floor after merging so the saved depth and launch model agree."""
    if plan["depth"] != "light":
        return plan
    # Do not assume that every skill (e.g. a task lookup) is a workflow.
    names = set(skills).union(_SKILL_COMMAND.findall(message))
    if (plan["tools"] == "parallel" or len(names) > 1 or _WORKFLOW_SKILLS.intersection(names)
            or _WORKFLOW.search(message) or len(_LIST_ITEM.findall(message)) > 1):
        return {**plan, "depth": "standard"}
    return plan


def codex_model_for(plan: dict | None, prof: dict | None = None) -> tuple[str, str]:
    """(model, effort) for the Codex "auto" model choice."""
    depth = _depth(plan)
    model, effort = CODEX_DEPTH_MODEL[depth]
    own = ((((prof or {}).get("agents") or {}).get("codex") or {}).get("auto") or {})
    own = own.get(depth) if isinstance(own, dict) else None
    if isinstance(own, str):
        own = {"model": own}
    if isinstance(own, dict):
        model = str(own.get("model") or model)
        effort = str(own.get("effort") or effort)
    return model, effort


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
    if not isinstance(p, dict) or any(p.get(k) not in RANK[k] for k in ("tools", "connectors")):
        return None
    return {**{k: p[k] for k in ("tools", "connectors")}, "depth": p.get("depth") if p.get("depth") in RANK["depth"] else "standard"}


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
    """The setup answers of a Decisions API reply (after the skill question), or None.
    tools and connectors are required; depth falls back to standard (an entrance that does not ask it)."""
    out = {}
    for i, key in enumerate(RANK):
        a = answers[i] if i < len(answers) else None
        ok = isinstance(a, dict) and a.get("type") == "choice" and a.get("choice") in RANK[key]
        if not ok and key != "depth":
            return None
        out[key] = a["choice"] if ok else "standard"
    return out


def claude_setup(plan: dict) -> tuple[list[str], dict[str, str]]:
    """(extra tools to disallow, extra environment variables) for this setup."""
    deny = list(HEAVY_TOOLS) if plan.get("tools") == "standard" else []
    # Not --strict-mcp-config: it would also drop the MCP servers set up on this computer.
    env = {"ENABLE_CLAUDEAI_MCP_SERVERS": "false"} if plan.get("connectors") == "off" else {}
    return deny, env


def hint(plan: dict, language: str = "ja") -> str:
    """Tell the assistant what was left out, so it can ask instead of guessing."""
    off = []
    if plan.get("tools") == "standard":
        off.append("sub-agents and workflows (Agent, Workflow)" if language == "en" else "サブエージェントとワークフロー（Agent・Workflow）")
    if plan.get("connectors") == "off":
        off.append("accounts connected through claude.ai (mail, calendar, Slack, Drive, ...; MCP servers set up on this computer still work)"
                   if language == "en"
                   else "claude.ai につないだ外部の接続（メール・カレンダー・Slack・Drive など。このコンピューターに登録した MCP は使えます）")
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
                                 "how": how, **{k: plan.get(k) for k in (*RANK, "model", "effort")}}, ensure_ascii=False) + "\n")
    except OSError:
        pass
