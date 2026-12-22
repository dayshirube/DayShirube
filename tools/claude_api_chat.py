#!/usr/bin/env python3
"""The "Claude API" chat connection, offered only in DayShirube Dev.

Runs the DayShirube AI tool loop (tools/bridge_ai_agent.py) on the user's own Anthropic API account
(tools/claude_api.py: ANTHROPIC_API_KEY, or the `ant auth login` sign-in). Billed per request.

Each request is routed first so that easy ones send fewer tokens:
  quick_answer  one call with the task summary only (Haiku unless a model was chosen)
  task_update   the tool loop with only the basic and data chapters of the rules
  others        the tool loop with the usual rules
The route comes from OpenAI's Decisions API (tools/decide.py), or from Haiku when no working OpenAI key exists.

  python3 tools/claude_api_chat.py --cwd <folder> --workspace <ws> --mode safe|auto [--model M] [--effort E]
                                   [--session ID] [--system TEXT] -- <request>
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

DEFAULT_MODEL = "claude-opus-5-5"
LIGHT_MODEL = "claude-haiku-5-5"
MODELS = ((DEFAULT_MODEL, "Opus 5.5"), ("claude-sonnet-5-5", "Sonnet 5.5"), (LIGHT_MODEL, "Haiku 5.5"))
MIN_CONFIDENCE = 0.7   # same bar as tools/bridge_ai.py: an unsure choice gets the full agent


def enabled(ws: Path | None) -> bool:
    """True only for the sample workspace of DayShirube Dev (tools/dev_app.py marks its parent folder)."""
    return ws is not None and (Path(ws).resolve().parent / ".dayshirube-dev").is_file()


def _text(items: list[dict]) -> list[dict]:
    """The spoken turns of a tool-loop history, in the shape bridge_ai uses for recaps."""
    out = []
    for it in items:
        if it.get("role") == "user" and isinstance(it.get("content"), str):
            out.append({"role": "user", "text": it["content"]})
        elif it.get("type") == "message":
            out.append({"role": "assistant", "text": "".join(c.get("text") or "" for c in it.get("content") or [])})
    return out


def loop_recap(session: dict) -> str:
    import bridge_ai
    return bridge_ai._recap(_text(session["items"]), 4, 300)


def route(ws: Path, message: str, context: str) -> tuple[str, str]:
    """(route name, who decided). Falls back to the full agent when neither judge answers."""
    import claude_api
    import decide
    try:
        r = decide.route(ws, message, context)
        return (r["route"] if r["confidence"] >= MIN_CONFIDENCE else "agent_work"), "Decisions"
    except (RuntimeError, OSError, ValueError):
        pass
    choices = "\n".join(f"- {c['value']}: {c['description']}" for c in decide.ROUTES)
    schema = {"type": "object", "additionalProperties": False, "required": ["route"],
              "properties": {"route": {"type": "string", "enum": [c["value"] for c in decide.ROUTES]}}}
    try:
        r = claude_api._post({"model": LIGHT_MODEL, "max_tokens": 2000,
                              "system": f"依頼をどの処理に回すかを選びます。迷ったら agent_work。\n{choices}",
                              "messages": [{"role": "user", "content": f"直前のやり取り:\n{context or '（なし）'}\n\n今回の依頼:\n{message}"}],
                              "output_config": {"effort": "low", "format": {"type": "json_schema", "schema": schema}}})
        return json.loads(next(b["text"] for b in r["content"] if b.get("type") == "text"))["route"], "Haiku"
    except (RuntimeError, OSError, ValueError, KeyError, StopIteration):
        return "agent_work", ""


def quick_answer(ws: Path, session: dict, message: str, model: str, language: str) -> tuple[str, dict]:
    """One call without tools; the turn joins the same history so the agent can continue from it."""
    import bridge_ai
    import claude_api
    user = (f"## タスクのサマリ\n{bridge_ai._summary(ws)}\n\n## 直前のやり取り\n{bridge_ai._recap(_text(session['items'])) or '（なし）'}"
            f"\n\n## 今回の質問\n{message}")
    reply = "Reply in English by default." if language == "en" else "日本語で答えます。"
    r = claude_api.call({"model": model, "instructions": f"{bridge_ai.ANSWER_INSTRUCTIONS}\n{reply}",
                         "input": [{"role": "user", "content": user}], "tools": [], "reasoning": {"effort": "low"}})
    text = "\n".join(c.get("text") or "" for it in r["output"] if it.get("type") == "message" for c in it["content"]).strip()
    session["items"] += [{"role": "user", "content": message},
                         {"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": text}]}]
    u = r["usage"]
    return text, {"input_tokens": u["input_tokens"], "cached_tokens": u["input_tokens_details"]["cached_tokens"],
                  "output_tokens": u["output_tokens"]}


def main() -> int:
    import bridge_ai_agent as loop
    import chat_approve
    ap = argparse.ArgumentParser()
    ap.add_argument("--cwd", required=True)
    ap.add_argument("--workspace", required=True)
    ap.add_argument("--mode", default="safe")
    ap.add_argument("--model")
    ap.add_argument("--effort")
    ap.add_argument("--session")
    ap.add_argument("--system", default="")
    ap.add_argument("message", nargs=argparse.REMAINDER)
    a = ap.parse_args()
    ws = Path(a.workspace)

    def emit(*events: dict) -> None:
        print(json.dumps({"bridge": list(events)}, ensure_ascii=False), flush=True)

    if not enabled(ws):
        emit({"k": "done", "ok": False, "text": "Claude API は開発版（DayShirube Dev）でのみ使えます。"})
        return 1
    raw = " ".join(a.message[1:] if a.message[:1] == ["--"] else a.message).strip()
    message = raw.rsplit("\n\n---\n\n", 1)[-1].strip() if a.session else raw
    s = loop.load_session(ws, a.session)
    emit({"k": "init", "session": s["id"], "model": a.model or "Claude API"})
    language = os.environ.get("DAYSHIRUBE_REPLY_LANGUAGE", "ja")
    where, judge = route(ws, message.rsplit("\n\n---\n\n", 1)[-1], loop_recap(s))
    model = a.model or (LIGHT_MODEL if where == "quick_answer" else DEFAULT_MODEL)
    # Once a conversation used the usual rules, keep them: its cached prefix is cheaper than a new short one.
    rules = "records" if where == "task_update" and s.get("rules") != "core" else "core"
    if judge:
        how = {"quick_answer": "1回で答える", "task_update": "記録のルールだけで作業"}.get(where, "通常の作業")
        emit({"k": "tool", "name": "振り分け", "text": f"{how}（{dict(MODELS).get(model, model)}・判定 {judge}）"})
    try:
        if where == "quick_answer":
            text, u = quick_answer(ws, s, message, model, language)
        else:
            s["rules"] = rules
            r = loop.run_turn(ws, Path(a.cwd), s, message, system=a.system, key="", model=model, effort=a.effort,
                              rules=rules, language=language, on_event=emit,
                              approve=None if a.mode == "auto" else chat_approve.ask_via_env)
            text, u = r["text"], r["usage"]
    except (RuntimeError, OSError, ValueError) as ex:
        # The session is not saved, so a half-finished tool call never stays in the history.
        emit({"k": "done", "ok": False, "text": str(ex)[:500]})
        return 1
    loop.save_session(ws, s)
    emit({"k": "text", "id": f"a{len(s['items'])}", "text": text},
         {"k": "done", "ok": True, "text": None, "usage": {"input_tokens": u["input_tokens"], "output_tokens": u["output_tokens"],
                                                          "cost_usd": loop.cost_usd(model, u)}})
    return 0


if __name__ == "__main__":
    sys.exit(main())
