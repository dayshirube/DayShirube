#!/usr/bin/env python3
"""DayShirube AI: 依頼ごとに行き先を選び、安く済むものは1回の呼び出しで、本格的な作業だけエージェントで動かす（docs/agents.md）。

画面のチャットが「1回の依頼 = 1回のコマンド」で呼ぶ（agents.BridgeAI のアダプタ）。
  python3 tools/bridge_ai.py --cwd <フォルダ> --workspace <ワークスペース> --mode safe|auto [--model M] [--session ID] [--system 文] -- <依頼>

流れ:
  1. OpenAI の Decisions API で行き先を選ぶ（decide.route。朝の計画・棚卸・メモ・タスクの変更・軽い質問・本格的な作業）
  2. 朝の計画 → oneshot.run（DayShirube がデータを集めて1回で計画の下書き。日誌には書かない）
     軽い質問 → 1回の呼び出しで答える（タスクのサマリと直前のやり取りを添える）
     それ以外・自信が低いとき → API キーの Codex（agents.CodexAPI）をエージェントとして動かす
     今月の枠（profile.yaml の bridge_ai_quota）を使い切っていたら、どれも軽いモデル（bridge_ai_quota.LIGHT_MODEL）で動かす
  3. 会話は <ワークスペース>/.bridge/bridge_ai/<ID>.json に残す（やり取り・Codex のスレッド ID）

出力は1行1つの JSON。DayShirube 共通のイベントは {"bridge": [...]}、Codex に回したときは Codex の行をそのまま流す
（アダプタが Codex と同じように読み、作った・直した資料の差分も Codex と同じ仕組みで出る）。
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import subprocess
import sys
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import chat_approve
import cloud_link
import agents  # noqa: E402
import bridge_ai_quota  # noqa: E402
import codex_api  # noqa: E402
import decide  # noqa: E402
import oneshot  # noqa: E402

MIN_CONFIDENCE = 0.7          # これより自信が低い振り分けは、本格的な作業（エージェント）に回す
ANSWER_MODEL = "gpt-6.1-terra"
PLAN_MODEL = "gpt-6.1-terra"
ROUTE_LABEL = {"morning_plan": "朝の計画", "review": "棚卸", "memo": "メモの整理", "task_update": "タスクの変更",
               "quick_answer": "軽い質問", "agent_work": "本格的な作業"}
ANSWER_INSTRUCTIONS = """あなたは DayShirube（AI 秘書と回す業務コックピット）の秘書です。結論ファースト・簡潔に答えます。
渡されたタスクのサマリと直前のやり取りだけを根拠にし、無いことは推測で埋めません。
あなたはファイルを読めず、編集もできません。調べ物や書き換えが必要なら、そう伝えて「〇〇して」と頼み直してもらいます。"""


def emit(*events: dict) -> None:
    print(json.dumps({"bridge": list(events)}, ensure_ascii=False), flush=True)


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
    return {"id": sid or str(uuid.uuid4()), "created": dt.datetime.now().isoformat(timespec="seconds"), "history": [], "codex": None}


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


def agent(ws: Path, cwd: Path, s: dict, message: str, mode: str, model: str | None, system: str) -> None:
    """API キーの Codex に回す。Codex の行はそのまま流し、スレッド ID は覚えるだけ（会話の ID は DayShirube AI のまま）。"""
    ag = agents.AGENTS["codex-api"]
    exe = ag.bin()
    if not exe:
        emit({"k": "done", "ok": False, "text": "Codex（API キー）にログインしていません（python3 tools/codex_api.py login）"})
        return
    # 新しいスレッドなら Codex のアダプタが Bridge の説明を頭に付ける。初めてエージェントに回すときは、それまでのやり取りも添える
    if s.get("codex") or len(s["history"]) <= 1:
        text = message
    else:
        text = f"（ここまでのやり取り）\n{_recap(s['history'][:-1])}\n\n（今回の依頼）\n{message}"
    if s.get("codex") and system:
        text = f"{system}\n\n---\n\n{text}"
    env = {**os.environ, **ag.env(), "BRIDGE_HOME": str(ws)}
    said = []
    if mode == "safe":   # 確認モード: 読むだけの枠で動かし、書き換え・コマンドの許可はチャットの承認カードで聞く
        approvals = _CardApprovals() if chat_approve.ask_via_env("", {}, probe=True) else None
        if not s.get("codex"):
            text = f"{system}\n\n---\n\n{text}" if system else text
        import codex_chat, codex_setup
        argv = [exe, "app-server", *(["-c", f"sqlite_home={json.dumps(str(ag.state_dir()))}"] if codex_setup.is_managed(exe) else []),
                "-c", f"sandbox_workspace_write.writable_roots={json.dumps([str(ws)])}"]
        if codex_setup.is_managed(exe):
            ag.state_dir().mkdir(parents=True, exist_ok=True)
        p = subprocess.Popen(argv, cwd=cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
                             env=env, start_new_session=True)
        lines = codex_chat.events(p, approvals, cwd=cwd, session=s.get("codex"), model=model, effort=None, message=text,
                                  images=[], sandbox="read-only")
        err = ""
    else:
        argv = ag.argv(exe, text, s.get("codex"), model, mode, cwd, ws, [], system)
        p = subprocess.Popen(argv, cwd=cwd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=env)
        lines = _json_lines(p.stdout)
    for j in lines:
        if j.get("type") == "thread.started":
            s["codex"] = j.get("thread_id")
            continue
        it = j.get("item") or {}
        if j.get("type") == "item.completed" and it.get("type") in ("agent_message", "assistant_message"):
            said.append(it.get("text") or "")
        print(json.dumps(j, ensure_ascii=False), flush=True)
    if p.stderr:
        err = p.stderr.read()
    p.wait()
    if p.returncode and not said:
        emit({"k": "done", "ok": False, "text": (err or "")[-500:], "exit_code": p.returncode})
    s["history"].append({"role": "assistant", "text": "\n\n".join(said)})


def _json_lines(stream):
    for line in stream:
        try:
            yield json.loads(line)
        except ValueError:
            continue


class _CardApprovals:
    """Codex App Server の許可の問い合わせを、チャットの承認カード（親の serve の chat_approve）に回す。"""
    remember_scope = None

    def request(self, name: str, inp: dict, *, identity=None) -> dict:
        try:
            return chat_approve.ask_via_env(name, inp) or {"behavior": "deny"}
        except (OSError, ValueError, KeyError):
            return {"behavior": "deny"}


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
    """AI を持っていない人: DayShirube Cloud の入口でモデルを呼び、道具（読む・書く・tasks.py）はこの PC で動かす（bridge_ai_agent）。"""
    import bridge_ai_agent
    before = list(s.get("agent_items") or [])
    sess = {"items": list(before)}
    approve = None
    if mode != "auto":   # 確認モード: データを変える前に、チャットの承認カードで本人に聞く（tools/chat_approve.py）
        approve = chat_approve.ask_via_env
    try:
        r = bridge_ai_agent.run_turn(ws, cwd, sess, message, system=system, key="", relay=conf, approve=approve,
                                     language=os.environ.get("DAYSHIRUBE_REPLY_LANGUAGE", "ja"), speed=speed)
    except cloud_link.Unsupported:
        raise
    except (RuntimeError, OSError, ValueError) as exc:
        s["agent_items"] = before   # 途中で止まった歩（答えの無い道具の呼び出し）は残さない
        _save(ws, s)
        emit({"k": "done", "ok": False, "text": str(exc) if isinstance(exc, RuntimeError) else
              "DayShirube AIの入口から返答を受け取れませんでした。"})
        return 1
    s["agent_items"] = sess["items"]
    s["history"].extend([{"role": "user", "text": message}, {"role": "assistant", "text": r["text"]}])
    _save(ws, s)
    u = r["usage"]
    emit({"k": "text", "id": f"b{len(s['history'])}", "text": r["text"]},
         {"k": "done", "ok": True, "text": None, "usage": {"input_tokens": u["input_tokens"], "output_tokens": u["output_tokens"],
                                                          "cost_usd": round(u["cost_usd"], 6)}})
    return 0


def _cloud_turn(ws, cwd, conf, session, message, system, mode, legacy_message) -> int:
    try:
        return cloud_agent(ws, cwd, conf, session, message, system, mode,
                           speed=os.environ.get("DAYSHIRUBE_AI_SPEED", "default"))
    except cloud_link.Unsupported:   # 古い入口は、1回の呼び出しで答える
        return cloud_chat(ws, conf, session, legacy_message)


def quota(ws: Path) -> dict | None:
    """今月の枠（tools/bridge_ai_quota.py）。数えられないときは枠なしとして続ける。"""
    try:
        import yaml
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
    if not agents.CodexAPI().bin():
        conf = cloud_link.load(ws)
        if conf:
            return _cloud_turn(ws, cwd, conf, s, msg, a.system, a.mode, legacy_message)
    q = quota(ws)
    light = bool(q and q["over"])   # 枠を使い切ったら、止めずに軽いモデルで続ける
    if light:
        emit({"k": "tool", "name": "使える量の枠", "text": f"このPCの予算目安（${q['total_usd']:g}）に達したので、軽いモデル（{q['light_model']}）で続けます。予算目安は設定の「AI」で変更できます"})
    one_model = bridge_ai_quota.LIGHT_MODEL if light else None
    work_model = bridge_ai_quota.LIGHT_MODEL if light else a.model
    try:
        r = decide.route(ws, msg, _recap(s["history"], 4, 300))
    except RuntimeError as ex:   # 振り分けられないときは、エージェントで続ける
        if isinstance(ex, decide.AuthenticationError) and (conf := cloud_link.load(ws)):
            return _cloud_turn(ws, cwd, conf, s, msg, a.system, a.mode, legacy_message)
        r = {"route": "agent_work", "confidence": 0, "cost": 0, "sec": None, "error": str(ex)}
    conf = r.get("confidence") or 0
    route = r["route"] if conf >= MIN_CONFIDENCE else "agent_work"
    how = f"1回で済ませる（{'Luna' if light else 'Terra'}）" if route in ("morning_plan", "quick_answer") else "エージェント（Codex・API キー）"
    note = f"{ROUTE_LABEL.get(r['route'], r['route'])}（確信 {conf:.2f}）→ {how}" + ("・自信が低いのでエージェントへ" if route != r["route"] else "")
    emit({"k": "tool", "name": "振り分け", "text": note})
    s["history"].append({"role": "user", "text": msg})
    try:
        if route == "morning_plan":
            text, usage = morning(ws, one_model or PLAN_MODEL, language=language)
        elif route == "quick_answer":
            text, usage = answer(ws, msg, s["history"][:-1], one_model or ANSWER_MODEL, language=language)
        else:
            agent(ws, cwd, s, msg, a.mode, work_model, a.system)
            _save(ws, s)
            return 0
    except (RuntimeError, OSError, ValueError) as ex:
        emit({"k": "toolerr", "text": f"1回で済ませる処理に失敗したので、エージェントで続けます: {ex}"[:300]})
        agent(ws, cwd, s, msg, a.mode, work_model, a.system)
        _save(ws, s)
        return 0
    s["history"].append({"role": "assistant", "text": text})
    _save(ws, s)
    emit({"k": "text", "id": f"b{len(s['history'])}", "text": text},
         {"k": "done", "ok": True, "text": None, "usage": {**usage, "route_cost_usd": round(r.get("cost") or 0, 7)}})
    return 0


if __name__ == "__main__":
    sys.exit(main())
