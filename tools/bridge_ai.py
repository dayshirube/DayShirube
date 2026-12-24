#!/usr/bin/env python3
"""Route DayShirube AI requests to a single response or the built-in tool loop."""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import subprocess
import sys
import time
import uuid

import yaml
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import ai_priority
import chat_approve
import claude_api
import cloud_link
import bridge_ai_agent
import vault_crypt
import bridge_ai_quota  # noqa: E402
import code_tests  # noqa: E402
import codex_api  # noqa: E402
import decide  # noqa: E402
import oneshot  # noqa: E402

MIN_CONFIDENCE = 0.7          # これより自信が低い振り分けは、本格的な作業（エージェント）に回す
NO_CONNECTION = "秘密の保管庫にある OpenAI の API キーを読み込めず、DayShirube Cloud にも接続されていません。"
ANSWER_MODEL = "gpt-6.1-terra"
PLAN_MODEL = "gpt-6.1-terra"
ROUTE_LABEL = {"morning_plan": "朝の計画", "review": "棚卸", "memo": "メモの整理", "task_update": "タスクの変更",
               "quick_answer": "軽い質問", "agent_work": "本格的な作業"}
ANSWER_INSTRUCTIONS = """あなたは DayShirube（AI 秘書と回す業務コックピット）の秘書です。結論ファースト・簡潔に答えます。
渡されたタスクのサマリと直前のやり取りだけを根拠にし、無いことは推測で埋めません。
あなたはファイルを読めず、編集もできません。調べ物や書き換えが必要なら、そう伝えて「〇〇して」と頼み直してもらいます。"""


def emit(*events: dict) -> None:
    print(json.dumps({"bridge": list(events)}, ensure_ascii=False), flush=True)


def _emit_edits(paths: list[str]) -> None:
    print(json.dumps({"edited_paths": paths}, ensure_ascii=False), flush=True)


def _user_part(text: str) -> str:
    """続きの会話では、チャットが DayShirube の説明を頭に付けて渡す（--- の後ろが本人の依頼）。"""
    return text.rsplit("\n\n---\n\n", 1)[-1].strip()


def _store(ws: Path, sid: str) -> Path:
    return ws / ".bridge" / "bridge_ai" / f"{sid}.json"


def _load(ws: Path, sid: str | None) -> dict:
    if sid:
        try:
            return json.loads(_store(ws, sid).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            pass
    return {"id": sid or str(uuid.uuid4()), "created": dt.datetime.now().isoformat(timespec="seconds"), "history": []}


def _save(ws: Path, s: dict) -> None:
    f = _store(ws, s["id"])
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(json.dumps(s, ensure_ascii=False, indent=1), encoding="utf-8")


def _recap(history: list[dict], n: int = 6, cut: int = 600) -> str:
    return "\n".join(f"{'本人' if h['role'] == 'user' else 'DayShirube AI'}: {h['text'][:cut]}" for h in history[-n:])


def _summary(ws: Path) -> str:
    env = {**os.environ, "BRIDGE_HOME": str(ws)}
    return subprocess.run([sys.executable, str(HERE / "tasks.py"), "summary"], capture_output=True, text=True, env=env, cwd=ws, timeout=120).stdout.strip()


def answer(ws: Path, message: str, history: list[dict], model: str = ANSWER_MODEL, *, language: str = "ja") -> tuple[str, dict]:
    key, _ = codex_api.openai_key(ws=ws)
    user = f"## タスクのサマリ\n{_summary(ws)}\n\n## 直前のやり取り\n{_recap(history) or '（なし）'}\n\n## 今回の質問\n{message}"
    reply_language = ("Reply in English by default. Follow an explicit request to use another language."
                      if language == "en" else "日本語で答えます。本人が別の言語を指定したら、その言語で答えます。")
    if language not in ("ja", "en"):
        import ui_languages
        reply_language = ui_languages.reply_instruction(language)
    resp = oneshot.call(model, f"{ANSWER_INSTRUCTIONS}\n{reply_language}", user, key)
    tok = oneshot._tok(resp.get("usage") or {})
    cost, _ = codex_api.cost({model: tok})
    oneshot.record(ws / ".bridge", {"job": "answer", "model": model, "u": tok, "cost": round(cost, 6), "sec": None})
    return oneshot._text(resp), {"input_tokens": tok[0] + tok[2] + tok[3], "output_tokens": tok[1], "cost_usd": round(cost, 6)}


def morning(ws: Path, model: str = PLAN_MODEL, *, language: str = "ja") -> tuple[str, dict]:
    r = oneshot.run("morning", dt.date.today(), model, language=language)
    text = Path(r["file"]).read_text(encoding="utf-8").strip()
    text += ("\n\n> This is a draft. Ask me to save it to your daily log when it is ready."
             if language == "en" else
             "\n\n> 下書きです（日誌にはまだ保存していません）。このままでよければ「この計画で日誌に保存して」と頼んでください。")
    v = r["u"]
    return text, {"input_tokens": v[0] + v[2] + v[3], "output_tokens": v[1], "cost_usd": r["cost"]}


def cloud_chat(ws, conf, session, message):
    history = _recap(session["history"])
    prompt = f"{history}\n\n本人: {message}" if history else message
    operation = "first_chat"
    if message.strip() in {"/morning", "おはよう。朝の確認をお願いします（/morning）。今日の計画を見せて、変更点を確認してください。"}:
        operation = "morning_plan"
        prompt = oneshot.morning_context(ws, dt.date.today())[:32000]
    if len(prompt) > 32000:
        emit({"k": "done", "ok": False, "text": "メッセージを短くしてもう一度送ってください。"})
        return 1
    try:
        response = cloud_link.ask_ai(conf, operation, prompt, request_id=os.environ.get("DAYSHIRUBE_AI_REQUEST_ID"))
        reply = response.get("text")
        if not isinstance(reply, str) or not reply.strip():
            raise ValueError("empty reply")
    except (OSError, ValueError, RuntimeError) as exc:
        emit({"k": "done", "ok": False, "text": str(exc) if isinstance(exc, RuntimeError) else
              "DayShirube AIの入口から返答を受け取れませんでした。"})
        return 1
    session["history"].extend([{"role": "user", "text": message}, {"role": "assistant", "text": reply}])
    _save(ws, session)
    emit({"k": "text", "id": f"b{len(session['history'])}", "text": reply}, {"k": "done", "ok": True})
    return 0


def cloud_agent(ws: Path, cwd: Path, conf: dict, s: dict, message: str, system: str, mode: str = "safe", *, speed: str = "default") -> int:
    return agent(ws, cwd, s, message, mode, None, system, relay=conf, speed=speed)


def agent(ws: Path, cwd: Path, s: dict, message: str, mode: str, model: str | None, system: str, *,
          key: str = "", relay: dict | None = None, speed: str = "default", fallback: str | None = None,
          extra: dict | None = None, prompt: str | None = None) -> int:
    """fallback: another model to start over with when this one fails before changing anything.
    extra: usage already spent on this request, added to the reported total.
    prompt: what the AI is asked, when it differs from the message kept in the conversation."""
    items = list(s.get("agent_items") or [])
    sess = {"items": items}
    prompt = request = prompt or message
    history_start = s.get("agent_history_length", len(s["history"])) if items else 0
    if history := _recap(s["history"][history_start:]):
        prompt = f"Recent conversation:\n{history}\n\nCurrent request:\n{request}"
    approve = None if mode == "auto" else chat_approve.ask_via_env
    model = model or bridge_ai_agent.MODEL
    usage = {}
    started = time.monotonic()
    result = None
    error = None
    detail = None
    edited = []

    def on_edit(paths: list[str]) -> None:
        edited.extend(paths)
        _emit_edits(paths)

    if relay is None:
        emit({"k": "init", "session": s["id"], "model": model})
    try:
        result = bridge_ai_agent.run_turn(ws, cwd, sess, prompt, system=system, key=key, model=model,
                                          relay=relay, approve=approve, usage=usage, speed=speed,
                                          on_edit=on_edit if relay is None else None,
                                          tests=code_tests.from_env() if relay is None else None,
                                          language=os.environ.get("DAYSHIRUBE_REPLY_LANGUAGE", "ja"))
    except cloud_link.Unsupported:
        raise
    except (RuntimeError, OSError, ValueError) as exc:
        error = str(exc) if relay and isinstance(exc, RuntimeError) else "DayShirube AIの入口から返答を受け取れませんでした。"
        if relay is None and isinstance(exc, RuntimeError):
            # The API error body can quote part of the key, so show only the status code.
            code = re.search(r"（(\d{3})）", str(exc))
            provider = "Claude API" if claude_api.is_claude(model) else "OpenAI API"
            detail = f"{provider} {code[1]}" if code else f"{provider} connection error"

    cost = round(usage.get("cost_usd", 0), 6)
    if relay is None:
        tokens = [max(usage.get("input_tokens", 0) - usage.get("cached_tokens", 0) - usage.get("cache_write_tokens", 0), 0),
                  usage.get("output_tokens", 0), usage.get("cached_tokens", 0), usage.get("cache_write_tokens", 0)]
        amount, unknown = codex_api.cost({model: tokens}, bridge_ai_quota.profile_prices(ws))
        cost = None if unknown else round(amount, 6)
        oneshot.record(ws / ".bridge", {"job": "agent", "model": model, "u": tokens, "cost": cost,
                                        "sec": round(time.monotonic() - started, 1), "ok": result is not None})
    reported = _add_usage({"input_tokens": usage.get("input_tokens", 0), "output_tokens": usage.get("output_tokens", 0),
                           "cost_usd": cost}, extra)
    if result is None and fallback and not edited:
        emit({"k": "tool", "name": "振り分け", "text": f"{model} が答えられなかったので {fallback} で続けます"})
        return agent(ws, cwd, s, message, mode, fallback, system, key=key, speed=speed, extra=reported)
    if result is None:
        emit({"k": "done", "ok": False, "exit_code": 1, "text": error, "usage": reported,
              **({"detail": detail} if detail else {})})
        return 1

    s["agent_items"] = sess["items"]
    s["history"].extend([{"role": "user", "text": message}, {"role": "assistant", "text": result["text"]}])
    s["agent_history_length"] = len(s["history"])
    _save(ws, s)
    emit({"k": "text", "id": f"b{len(s['history'])}", "text": result["text"]},
         {"k": "done", "ok": True, "text": None, "usage": reported})
    return 0


def _add_usage(a: dict, b: dict | None) -> dict:
    if not b:
        return a
    costs = (a["cost_usd"], b["cost_usd"])
    return {"input_tokens": a["input_tokens"] + b["input_tokens"], "output_tokens": a["output_tokens"] + b["output_tokens"],
            "cost_usd": None if None in costs else round(sum(costs), 6)}


def pair(ws: Path, cwd: Path, s: dict, message: str, mode: str, plan: dict, system: str, *, key: str) -> int:
    """Two light AIs look into it separately and plan["model"] checks where they differ. Without both answers, plan["fallback"] does it alone."""
    history = _recap(s["history"])
    prompt = f"Recent conversation:\n{history}\n\nCurrent request:\n{message}" if history else message
    rows = ai_priority.drafts(ws, cwd, prompt, system=system, key=key, emit=emit,
                              language=os.environ.get("DAYSHIRUBE_REPLY_LANGUAGE", "ja"))
    spent = None
    for row in rows:
        u = row["usage"]
        cached, written = u.get("cached_tokens", 0), u.get("cache_write_tokens", 0)
        tokens = [max(u.get("input_tokens", 0) - cached - written, 0), u.get("output_tokens", 0), cached, written]
        amount, unknown = codex_api.cost({row["model"]: tokens}, bridge_ai_quota.profile_prices(ws))
        cost = None if unknown else round(amount, 6)
        oneshot.record(ws / ".bridge", {"job": "agent", "model": row["model"], "u": tokens, "cost": cost,
                                        "sec": row["sec"], "ok": row["text"] is not None})
        spent = _add_usage({"input_tokens": u.get("input_tokens", 0), "output_tokens": u.get("output_tokens", 0), "cost_usd": cost}, spent)
    if not all(row["text"] for row in rows):
        emit({"k": "tool", "name": "振り分け", "text": f"2人の答えがそろわなかったので {plan['fallback']} で続けます"})
        return agent(ws, cwd, s, message, mode, plan["fallback"], system, key=key, extra=spent)
    emit({"k": "tool", "name": "振り分け", "text": f"2人の答えを比べ、食い違う所を {plan['model']} が確かめます"})
    return agent(ws, cwd, s, message, mode, plan["model"], system, key=key, extra=spent,
                 prompt=ai_priority.settle_prompt(message, rows))


def _cloud_turn(ws, cwd, conf, session, message, system, mode, legacy_message) -> int:
    try:
        return cloud_agent(ws, cwd, conf, session, message, system, mode,
                           speed=os.environ.get("DAYSHIRUBE_AI_SPEED", "default"))
    except cloud_link.Unsupported:   # 古い入口は、1回の呼び出しで答える
        return cloud_chat(ws, conf, session, legacy_message)


def personal_key(ws: Path) -> str | None:
    try:
        return codex_api.openai_key(ws=ws)[0]
    except (vault_crypt.Unavailable, OSError, ValueError, yaml.YAMLError):
        return None


def cloud_connection(ws: Path) -> dict | None:
    try:
        return cloud_link.load(ws)
    except (vault_crypt.Unavailable, OSError, ValueError, yaml.YAMLError):
        return None


def quota(ws: Path) -> dict | None:
    """今月の枠（tools/bridge_ai_quota.py）。数えられないときは枠なしとして続ける。"""
    try:
        prof = yaml.safe_load((ws / "data" / "profile.yaml").read_text(encoding="utf-8")) or {}
        if not (prof.get("bridge_ai_quota") or {}).get("monthly_usd"):
            return None
        prices = ((prof.get("agents") or {}).get("codex-api") or {}).get("prices")
        return bridge_ai_quota.status(prof, bridge_ai_quota.spent(ws, prices))
    except Exception:
        return None


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--cwd", required=True)
    ap.add_argument("--workspace", required=True)
    ap.add_argument("--mode", default="safe")
    ap.add_argument("--model")
    ap.add_argument("--session")
    ap.add_argument("--system", default="")
    ap.add_argument("message", nargs=argparse.REMAINDER)
    a = ap.parse_args()
    ws, cwd = Path(a.workspace), Path(a.cwd)
    language = os.environ.get("DAYSHIRUBE_REPLY_LANGUAGE", "ja")
    raw = " ".join(a.message[1:] if a.message[:1] == ["--"] else a.message)
    msg = _user_part(raw)
    s = _load(ws, a.session)
    emit({"k": "init", "session": s["id"], "model": "DayShirube AI"})
    legacy_message = msg if a.session else raw.strip()
    key = personal_key(ws)
    if not key:
        if conf := cloud_connection(ws):
            return _cloud_turn(ws, cwd, conf, s, msg, a.system, a.mode, legacy_message)
        emit({"k": "done", "ok": False, "exit_code": 1, "text": NO_CONNECTION})
        return 1
    q = quota(ws)
    light = bool(q and q["over"])   # 枠を使い切ったら、止めずに軽いモデルで続ける
    if light:
        emit({"k": "tool", "name": "使える量の枠", "text": f"このPCの予算目安（${q['total_usd']:g}）に達したので、軽いモデル（{q['light_model']}）で続けます。予算目安は設定の「AI」で変更できます"})
    # A model picked by name does the work as is. Otherwise what the user puts first decides, by the kind of work.
    priority = None if light else (a.model or ai_priority.DEFAULT)
    if not ai_priority.is_priority(priority):
        priority = None
    one_model = bridge_ai_quota.LIGHT_MODEL if light or priority == ai_priority.SAVE else None
    try:
        r = decide.route(ws, msg, _recap(s["history"], 4, 300), kinds=ai_priority.KINDS if priority else None)
    except (RuntimeError, OSError, ValueError, vault_crypt.Unavailable, yaml.YAMLError) as ex:
        if isinstance(ex, decide.AuthenticationError) and (conf := cloud_connection(ws)):
            return _cloud_turn(ws, cwd, conf, s, msg, a.system, a.mode, legacy_message)
        r = {"route": "agent_work", "confidence": 0, "cost": 0, "sec": None, "error": str(ex)}
    conf = r.get("confidence") or 0
    route = r["route"] if conf >= MIN_CONFIDENCE else "agent_work"
    kind = r.get("kind") if (r.get("kind_confidence") or 0) >= ai_priority.MIN_CONFIDENCE else ai_priority.OTHER
    if priority:
        plan = ai_priority.choose(priority, kind, bridge_ai_agent.MODEL, ai_priority.haiku_ready(ws))
    else:
        plan = {"model": bridge_ai_quota.LIGHT_MODEL if light else a.model, "pair": False, "fallback": None}
    work_model = "Luna と Haiku の2人" if plan["pair"] else plan["model"]
    how = f"1回で済ませる（{'Luna' if one_model else 'Terra'}）" if route in ("morning_plan", "quick_answer") else work_model
    note = f"{ROUTE_LABEL.get(r['route'], r['route'])}（確信 {conf:.2f}）→ {how}" + ("・自信が低いのでエージェントへ" if route != r["route"] else "")
    if priority:
        topic = f"・{ai_priority.KIND_LABEL[kind]}" if kind in ai_priority.KIND_LABEL and route not in ("morning_plan", "quick_answer") else ""
        note = f"{ai_priority.label(priority)}{topic}・{note}"
    emit({"k": "tool", "name": "振り分け", "text": note})

    def work() -> int:
        if plan["pair"]:
            return pair(ws, cwd, s, msg, a.mode, plan, a.system, key=key)
        return agent(ws, cwd, s, msg, a.mode, plan["model"], a.system, key=key, fallback=plan["fallback"])

    if route not in ("morning_plan", "quick_answer"):
        return work()
    try:
        if route == "morning_plan":
            text, usage = morning(ws, one_model or PLAN_MODEL, language=language)
        else:
            text, usage = answer(ws, msg, s["history"], one_model or ANSWER_MODEL, language=language)
    except (RuntimeError, OSError, ValueError, vault_crypt.Unavailable, yaml.YAMLError):
        return work()
    s["history"].extend([{"role": "user", "text": msg}, {"role": "assistant", "text": text}])
    _save(ws, s)
    emit({"k": "text", "id": f"b{len(s['history'])}", "text": text},
         {"k": "done", "ok": True, "text": None, "usage": {**usage, "route_cost_usd": round(r.get("cost") or 0, 7)}})
    return 0


if __name__ == "__main__":
    sys.exit(main())
