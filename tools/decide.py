"""OpenAI の Decisions API で「選ぶだけ」の判断をする（文章は書かせない。速く安い。docs/agents.md）。

- next_task: 今から手を付けるタスクを1つ選ぶ（画面の今日の「今なにする？」）
- rule_pick: 同じことを AI を使わずにルールだけで（外部に何も送らない。profile.yaml の bridge_ai: false のときと、API が使えないとき）
- route: チャットの依頼をどの処理に回すかを選ぶ（tools/bridge_ai.py）
- スキルの選択: チャットの依頼に合うスキルを選ぶ（tools/skill_pick.py）

API: POST https://api.openai.com/v1/decisions（モデルは gpt-6-luna だけ）。出力のトークンは代金がかからない。
キーは秘密の保管庫の OpenAI の API キー（codex_api.openai_key）。使った量は oneshot の記録（.bridge/oneshot_usage.jsonl）に足し、
AI エージェントタブの DayShirube AI に出す。
"""
from __future__ import annotations

import datetime as dt
import json
import time
import urllib.error
import urllib.request
from pathlib import Path

import cloud_link
import codex_api
import oneshot

API_URL = "https://api.openai.com/v1/decisions"
MODEL = "gpt-6-luna"
REST = "休む"
DONE = {"done", "cancelled", "canceled", "dropped"}

# 行き先（チャットの振り分け）。value は bridge_ai.py の処理の名前
ROUTES = [
    {"value": "morning_plan", "description": "朝の計画・今日の予定の確認や組み直し"},
    {"value": "review", "description": "終業時の棚卸・翌日の計画"},
    {"value": "memo", "description": "メモや会議メモの整理・議事録づくり"},
    {"value": "task_update", "description": "タスクの追加・期限や状態の変更・作業ログの記録"},
    {"value": "quick_answer", "description": "短い質問・相談に答えるだけ（ファイルを編集しない）"},
    {"value": "agent_work", "description": "ファイルやコードを調べて直す・資料を書くなど、本格的な作業"},
]


class AuthenticationError(RuntimeError):
    """Decisions API が個人のキーを受け付けなかった。"""


def call(inp, questions: list[dict], key: str, timeout: float = 60) -> tuple[dict, float]:
    body = {"model": MODEL, "input": inp, "questions": questions}
    req = urllib.request.Request(API_URL, data=json.dumps(body).encode(), method="POST",
                                 headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"})
    t0 = time.monotonic()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            d = json.load(r)
    except urllib.error.HTTPError as ex:
        if ex.code == 401:
            raise AuthenticationError("Decisions API が個人の API キーを受け付けませんでした（401）") from None
        raise RuntimeError(f"Decisions API がエラーを返しました（{ex.code}）: {ex.read().decode('utf-8', 'replace')[:300]}") from None
    except urllib.error.URLError as ex:
        raise RuntimeError(f"Decisions API につながりません: {ex.reason}") from None
    return d, round(time.monotonic() - t0, 2)


def _key(ws: Path) -> str:
    key, _ = codex_api.openai_key(ws=ws)
    if not key:
        raise RuntimeError("秘密の保管庫に OpenAI の API キーがありません（docs/agents.md の DayShirube AI）")
    return key


def _record(ws: Path, job: str, d: dict, sec: float) -> float:
    tok = oneshot._tok(d.get("usage") or {})
    tok[1] = 0   # 出力は代金がかからない
    cost, _ = codex_api.cost({MODEL: tok})
    oneshot.record(ws / ".bridge", {"job": job, "model": "decisions", "u": tok, "cost": round(cost, 7), "sec": sec})
    return cost


def candidates(projects: list[dict]) -> list[dict]:
    out = []
    for p in projects:
        for t in p.get("tasks") or []:
            if str(t.get("status") or "") in DONE or not t.get("id"):
                continue
            out.append({"id": str(t["id"]), "title": str(t.get("title") or ""), "next_action": str(t.get("next_action") or ""),
                        "status": str(t.get("status") or ""), "due": str(t.get("due") or ""), "project": str(p.get("short") or p.get("name") or "")})
    return out[:250]   # 選択肢は 255 まで


def next_task(ws: Path, projects: list[dict], summary_text: str, *, request_id: str | None = None) -> dict:
    """今から手を付けるタスクを1つ。休日・夜などで「休む」が選ばれることもある。"""
    cands = candidates(projects)
    if not cands:
        return {"choice": None, "message": "終わっていないタスクがありません"}
    now = dt.datetime.now()
    choices = [{"value": c["id"], "description": f"{c['title']}（{c['project']}・{c['status']}{'・期限 ' + c['due'] if c['due'] and c['due'] != 'None' else ''}）一手: {c['next_action'][:120]}"} for c in cands]
    choices.append({"value": REST, "description": "今は仕事をせず休む（休日の夜・遅い時間など）"})
    inp = f"今: {now.strftime('%Y-%m-%d %H:%M')}（{'月火水木金土日'[now.weekday()]}曜）\n\n{summary_text}"
    key, _ = codex_api.openai_key(ws=ws)
    if not key:
        conf = cloud_link.load(ws)
        if not conf:
            raise RuntimeError("アカウントをつなぐか、個人のAPIキーを設定してください")
        start = time.monotonic()
        for choice in choices:
            choice["description"] = choice["description"][:512]
        result = cloud_link.ask_ai(conf, "next_task", inp[:32000], request_id=request_id, choices=choices)
        pick = result.get("choice")
        task = next((c for c in cands if c["id"] == pick), {})
        if not task and pick != REST:
            raise RuntimeError("DayShirube AIから候補にない回答が返りました")
        return {"choice": pick, "rest": pick == REST, "how": "cloud", "title": task.get("title"),
                "next_action": task.get("next_action"), "project": task.get("project"),
                "sec": round(time.monotonic() - start, 2)}
    d, sec = call(inp, [{"type": "choice", "name": "next", "choices": choices,
                         "instructions": "今から次の1時間で手を付けるべきものを1つ選ぶ。期限超過・期限が近いもの・進行中の続きを優先し、"
                                         "長期のタスクは週1回30分のルールを踏まえる。休日や夜遅くなら休むも選んでよい。"}], key)
    cost = _record(ws, "next", d, sec)
    a = (d.get("answers") or [{}])[0]
    if a.get("type") == "refusal":
        raise RuntimeError("判断できませんでした（Decisions API が答えを控えました）")
    by = {c["id"]: c for c in cands}
    pick = a.get("choice")
    probs = sorted(a.get("probabilities") or [], key=lambda x: -(x.get("probability") or 0))
    alts = [{"id": x["value"], "title": by[x["value"]]["title"] if x["value"] in by else "休む", "probability": round(x.get("probability") or 0, 2)}
            for x in probs if x.get("value") != pick and (x.get("probability") or 0) >= 0.05][:3]
    t = by.get(pick) or {}
    return {"choice": pick, "rest": pick == REST, "how": "decisions", "title": t.get("title"), "next_action": t.get("next_action"), "project": t.get("project"),
            "probability": round(next((x.get("probability") or 0 for x in probs if x.get("value") == pick), 0), 2),
            "confidence": a.get("confidence"), "alternatives": alts, "cost": cost, "sec": sec}


PRI = {"high": 0, "mid": 1, "low": 2}


def rank_tasks(projects: list[dict], today: dt.date, is_bg, near_days: int = 5) -> list[tuple]:
    """Rank workable tasks by the shared timetable rules (rules/BRIDGE.md):
    overdue -> due soon and high priority -> in progress -> others -> long-term (weekly 30 min).
    Waiting and finished tasks are skipped. Returns [(sort_key, why, task, project)] sorted best first.
    is_bg(t) tells whether a task is long-term background work (tasks.py is_background)."""
    rows = []
    for p in projects:
        for t in p.get("tasks") or []:
            st = str(t.get("status") or "")
            if st in DONE or st == "waiting" or not t.get("id"):
                continue
            try:
                due = dt.date.fromisoformat(str(t.get("due"))[:10]) if t.get("due") else None
            except ValueError:
                due = None
            pri = PRI.get(str(t.get("priority") or "mid"), 1)
            target = str(t.get("due_type") or "") == "target"   # a self-set aim, not a promise (tools/overdue.py)
            if due and due < today and not target:
                rank, why = 0, "期限超過"
            elif due and (due - today).days <= near_days and pri == 0:
                rank, why = 1, "期限が近く優先度が高い"
            elif due and due < today:
                rank, why = 3, "目安を過ぎた"
            elif is_bg(t):
                rank, why = 4, "長期のタスク（週1回30分）"
            elif st == "doing":
                rank, why = 2, "進行中の続き"
            else:
                rank, why = 3, "期限と優先度の順"
            rows.append(((rank, due or dt.date.max, pri), why, t, p))
    rows.sort(key=lambda x: x[0])
    return rows


def rule_pick(projects: list[dict], today: dt.date, is_bg, near_days: int = 5) -> dict:
    """共通ルールの「時間割の組み方」の優先順で1つ選ぶ（rank_tasks の先頭）。外部には何も送らない。"""
    t0 = dt.datetime.now()
    rows = rank_tasks(projects, today, is_bg, near_days)
    if not rows:
        return {"choice": None, "how": "rule", "message": "手を付けられるタスクがありません（待ちのものを除く）"}
    _, why, t, p = rows[0]
    proj = lambda p: str(p.get("short") or p.get("name") or "")
    return {"choice": str(t["id"]), "rest": False, "title": t.get("title"), "next_action": t.get("next_action"), "project": proj(p),
            "how": "rule", "why": why, "probability": None, "confidence": None,
            "alternatives": [{"id": str(x[2]["id"]), "title": x[2].get("title"), "why": x[1]} for x in rows[1:4]],
            "cost": 0.0, "sec": round((dt.datetime.now() - t0).total_seconds(), 2)}


def route(ws: Path, message: str, context: str = "", *, kinds: list[dict] | None = None) -> dict:
    """Where a chat request goes. The caller sends an unsure answer to the full agent.
    With kinds, the same call also judges the kind of work (kind and kind_confidence)."""
    inp = (f"直前のやり取り:\n{context}\n\n" if context else "") + f"今回の依頼:\n{message}"
    questions = [{"type": "choice", "name": "route", "instructions": "この依頼をどの処理に回すか", "choices": ROUTES}]
    if kinds:
        questions.append({"type": "choice", "name": "kind", "instructions": "この依頼はどの種類の仕事か", "choices": kinds})
    d, sec = call(inp, questions, _key(ws))
    cost = _record(ws, "route", d, sec)
    answers = d.get("answers") or [{}]
    a = answers[0]
    out = {"route": a.get("choice") if a.get("type") == "choice" else "agent_work", "confidence": a.get("confidence") or 0, "cost": cost, "sec": sec}
    if kinds:
        k = answers[1] if len(answers) > 1 else {}
        out.update(kind=k.get("choice") if k.get("type") == "choice" else None, kind_confidence=k.get("confidence") or 0)
    return out
