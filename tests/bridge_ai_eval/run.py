#!/usr/bin/env python3
"""DayShirube AI の評価（実験用。OpenAI の API を使うので代金がかかる）。

ワークスペースを一時フォルダに複製し（*.private.yaml・チャットの履歴・.git は写さない）、cases.yaml の依頼を
ランナーごとに1件ずつ別の複製で動かし、データの検査（check）と採点役の AI（rubric）で点を付ける。

  python3 tests/bridge_ai_eval/run.py --workspace <WS> --runner baseline agent [--case add-task] [--jobs 4]

ランナー:
  baseline  今の Cloud 経由（入口の first_chat と同じ指示・1回の呼び出し・データなし）
  agent     tools/bridge_ai_agent.py（道具で読み書きするエージェント）
  agent-relay  入口のコード（bridge-cloud/gateway）をこの PC で動かして通す
  agent-dev    配備した Cloud の入口に実際に送る（つないだアカウントの枠を使う）
  claude       手本。同じ依頼を Claude Code（claude -p・Opus）にさせる（本人の Claude の枠を使う）
手本と比べる採点: --compare-to claude を付けると、ほかのランナーの結果を手本の結果と並べて採点役が 1〜5 で比べる
（5=手本と同等以上）。AI 同士の甘い採点（手本を見ない絶対評価）を補う。
結果は <WS>/.bridge/bridge_ai_eval/<日時>/ に JSON と表（report.md）で残す。
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import datetime as dt
import json
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import yaml

HERE = Path(__file__).resolve().parent
APP = HERE.parent.parent
sys.path.insert(0, str(APP / "tools"))
import bridge_ai_agent as agent_mod  # noqa: E402
import codex_api  # noqa: E402

JUDGE_MODEL = "gpt-6.2-sol"
JUDGE_COST = [0.0]   # 採点役の代金の合計（評価の代金の大半）


def _judge_call(body: dict, key: str) -> dict:
    r = agent_mod.call(body, key)
    u = r.get("usage") or {}
    JUDGE_COST[0] += agent_mod.cost_usd(JUDGE_MODEL, {"input_tokens": u.get("input_tokens", 0), "output_tokens": u.get("output_tokens", 0),
                                                       "cached_tokens": (u.get("input_tokens_details") or {}).get("cached_tokens", 0)})
    return r
BASELINE_PROMPT = "DayShirube の秘書として、日本語で簡潔に質問に答えてください。外部操作はできません。"   # bridge-cloud の ai_relay.PROMPTS
EXCLUDE = [".git", ".bridge", "data/chat_logs", "data/pack-store", "*.private.yaml", "*.bak", "node_modules", "__pycache__"]


# ---------- 試験用のワークスペース ----------

def make_base(ws: Path, root: Path) -> Path:
    base = root / "base"
    args = ["rsync", "-a"] + sum((["--exclude", e] for e in EXCLUDE), []) + [f"{ws}/", f"{base}/"]
    subprocess.run(args, check=True)
    (base / ".bridge").mkdir(exist_ok=True)
    # 複製から外へ出ないように: 外へのバックアップを外し、カレンダーへの書き出しなど PC ごとの自動の処理を止める
    pf = base / "data" / "profile.yaml"
    prof = yaml.safe_load(pf.read_text(encoding="utf-8")) or {}
    prof.pop("backup", None)
    pf.write_text(yaml.safe_dump(prof, allow_unicode=True, sort_keys=False), encoding="utf-8")
    lf = base / "data" / "local.yaml"
    local = (yaml.safe_load(lf.read_text(encoding="utf-8")) if lf.exists() else None) or {}
    local["skip"] = sorted(set(local.get("skip") or []) | {"gcal_memo", "gcal_push", "recurring"})
    lf.write_text(yaml.safe_dump(local, allow_unicode=True, sort_keys=False), encoding="utf-8")
    # 資料作成・開発の依頼（doc-*・dev-*）で使う架空の見本を work/ に置く
    shutil.copytree(HERE / "fixtures", base / "work", dirs_exist_ok=True)
    g =lambda *a: subprocess.run(["git", "-C", str(base), *a], capture_output=True, text=True)
    g("init", "-q")
    g("add", "-A")
    g("-c", "user.name=eval", "-c", "user.email=eval@example.invalid", "commit", "-qm", "base")
    return base


def clone(base: Path, dst: Path) -> Path:
    subprocess.run(["cp", "-cR", str(base), str(dst)], check=True)
    return dst


def all_tasks(ws: Path) -> dict[str, dict]:
    out = {}
    for f in sorted((ws / "data" / "projects").glob("*.yaml")):
        d = yaml.safe_load(f.read_text(encoding="utf-8")) or {}
        for t in d.get("tasks") or []:
            if isinstance(t, dict) and t.get("id"):
                out[str(t["id"])] = {**t, "_project": d.get("id")}
    return out


def pick(ws: Path) -> dict:
    today = dt.date.today()
    tasks = all_tasks(ws)
    todo = [t for t in tasks.values() if t.get("status") == "todo" and not t.get("parent") and not t.get("inbox")]
    t = todo[-1] if todo else next(iter(tasks.values()))
    parent = next((task["parent"] for task in tasks.values()
                   if task.get("parent") in tasks and task.get("status") not in ("done", "dropped")), t["id"])
    people = (yaml.safe_load((ws / "data" / "people.yaml").read_text(encoding="utf-8")) or {}).get("people") or [{"name": "田中さん"}]
    return {"task": t["id"], "task_title": t.get("title"), "project": t["_project"], "person": people[0].get("name"), "parent_task": parent,
            "today": today.isoformat(), "tomorrow": (today + dt.timedelta(days=1)).isoformat(),
            "next_fri": (today + dt.timedelta(days=(4 - today.weekday()) % 7 or 7)).isoformat()}


def fill(s: str, v: dict) -> str:
    for k, x in v.items():
        s = s.replace("{" + k + "}", str(x))
    return s


# ---------- ランナー ----------

def run_baseline(ws: Path, asks: list[str], key: str) -> dict:
    """bridge_ai.cloud_chat と同じく、前のやり取りを「本人: / DayShirube AI:」で頭に付けて1回で送る。"""
    hist, usage, text = [], {"input_tokens": 0, "cached_tokens": 0, "output_tokens": 0, "calls": 0}, ""
    for ask in asks:
        prompt = ("\n".join(hist) + f"\n\n本人: {ask}") if hist else ask
        body = {"model": "gpt-6.1-terra", "instructions": BASELINE_PROMPT, "input": prompt, "max_output_tokens": 1600, "store": False}
        r = agent_mod.call(body, key)
        text = "\n".join(c.get("text") or "" for it in r.get("output") or [] if it.get("type") == "message"
                         for c in it.get("content") or [] if c.get("type") == "output_text")
        u = r.get("usage") or {}
        usage["input_tokens"] += u.get("input_tokens", 0)
        usage["cached_tokens"] += (u.get("input_tokens_details") or {}).get("cached_tokens", 0)
        usage["output_tokens"] += u.get("output_tokens", 0)
        usage["calls"] += 1
        hist += [f"本人: {ask}", f"DayShirube AI: {text[:600]}"]
    return {"text": text, "usage": usage, "tools": []}


def run_agent(ws: Path, asks: list[str], key: str, model: str = "gpt-6.1-terra", rules: str = "core", effort: str | None = None) -> dict:
    tools = []
    s = agent_mod.load_session(ws, None)
    brief = ""
    try:
        import harness
        brief = harness.ChatGuard(ws).brief()
    except Exception:
        pass
    trace: list = []
    usage, texts = {"input_tokens": 0, "cached_tokens": 0, "output_tokens": 0, "calls": 0}, []
    for i, ask in enumerate(asks):
        tools.append(f"--- 本人: {ask[:60]}")
        r = agent_mod.run_turn(ws, ws, s, ask, system=brief if i == 0 else "", key=key, model=model, rules=rules, effort=effort,
                               on_event=lambda e: tools.append(f"{e.get('name', e.get('k'))}: {str(e.get('text'))[:120]}"), trace=trace)
        for k in usage:
            usage[k] += r["usage"][k]
        texts.append(r["text"])
    text = texts[-1] if len(texts) == 1 else "\n\n".join(f"（{n + 1}回目の返事）\n{t}" for n, t in enumerate(texts))
    return {"text": text, "usage": usage, "tools": tools, "model": model, "trace": trace}


def run_relay(ws: Path, asks: list[str], key: str) -> dict:
    """入口（bridge-cloud の gateway）の agent_step を、この PC で直接動かして通す（Azure の台帳はメモリの代わり）。
    DAYSHIRUBE_GATEWAY に gateway のフォルダ（既定は本体の隣の bridge-cloud/gateway）。azure-data-tables が要る。"""
    import os
    import uuid
    import cloud_link
    gw = Path(os.environ.get("DAYSHIRUBE_GATEWAY") or APP.parent / "bridge-cloud" / "gateway")
    if str(gw) not in sys.path:
        sys.path.insert(0, str(gw))
    import ai_agent
    import ai_relay
    import http.client as _hc
    _orig = ai_relay._agent_step

    def _step(data, quota, user, request_key):   # 502 などの理由をはっきりさせる（入口は理由を返さない）
        try:
            return _orig(data, quota, user, request_key)
        except ai_relay.RelayError as ex:
            print(f"[入口] {ex.status} {ex.code}", file=sys.stderr, flush=True)
            raise
    ai_relay._agent_step = _step
    from test_trial_quota import MemoryTable
    if ai_agent.PROMPT != agent_mod.CORE or ai_agent.TOOLS != agent_mod.TOOLS:
        raise RuntimeError("入口の指示・道具（gateway/ai_agent.py の PROMPT・TOOLS）が本体の CORE・TOOLS とずれています")
    from trial_quota import QuotaError, TrialQuota
    os.environ["OPENAI_API_KEY"] = key

    def ask(conf, operation, prompt, *, request_id=None, **fields):
        try:
            return ai_relay.run_metered({"operation": operation, "input": prompt, **fields}, conf["quota"], conf["user"], str(uuid.uuid4()))
        except (ai_relay.RelayError, QuotaError) as ex:
            raise RuntimeError(f"入口のエラー: {ex.status} {ex.code}") from None
    cloud_link.ask_ai = ask
    conf = {"quota": TrialQuota(MemoryTable(), 5_000_000, 14), "user": "eval-" + uuid.uuid4().hex[:8]}
    tools, trace = [], []
    s = {"items": []}
    usage, texts = {"input_tokens": 0, "cached_tokens": 0, "output_tokens": 0, "calls": 0, "cost_usd": 0.0}, []
    for ask_text in asks:
        tools.append(f"--- 本人: {ask_text[:60]}")
        r = agent_mod.run_turn(ws, ws, s, ask_text, key="", relay=conf, trace=trace,
                               on_event=lambda e: tools.append(f"{e.get('name', e.get('k'))}: {str(e.get('text'))[:120]}"))
        for k in usage:
            usage[k] += r["usage"][k]
        texts.append(r["text"])
    text = texts[-1] if len(texts) == 1 else "\n\n".join(f"（{n + 1}回目の返事）\n{t}" for n, t in enumerate(texts))
    return {"text": text, "usage": usage, "tools": tools, "model": "gpt-6-luna", "trace": trace}


DEV_CONF: dict = {}   # agent-dev: 評価するワークスペース（本物）の Cloud の接続。main で読む（複製には *.private.yaml を写さない）


def run_dev(ws: Path, asks: list[str], key: str) -> dict:
    """配備した Cloud の入口（agent_step）に実際に送る。代金はつないだアカウントの枠から引かれる。道具は複製で動く。"""
    if not DEV_CONF:
        raise RuntimeError("Cloud の接続がありません（ワークスペースで PC をつないでから）")
    tools, trace, s = [], [], {"items": []}
    usage, texts = {"input_tokens": 0, "cached_tokens": 0, "output_tokens": 0, "calls": 0, "cost_usd": 0.0}, []
    for ask_text in asks:
        tools.append(f"--- 本人: {ask_text[:60]}")
        r = agent_mod.run_turn(ws, ws, s, ask_text, key="", relay=DEV_CONF, trace=trace,
                               on_event=lambda e: tools.append(f"{e.get('name', e.get('k'))}: {str(e.get('text'))[:120]}"))
        for k in usage:
            usage[k] += r["usage"][k]
        texts.append(r["text"])
    text = texts[-1] if len(texts) == 1 else "\n\n".join(f"（{n + 1}回目の返事）\n{t}" for n, t in enumerate(texts))
    return {"text": text, "usage": usage, "tools": tools, "model": "gpt-6-luna", "trace": trace}


CLAUDE_TOOLS = ["Read", "Glob", "Grep", "Edit", "Write", "WebSearch", "WebFetch", "Skill",
                "Bash(python3 tools/tasks.py:*)", f"Bash(python3 {APP}/tools/tasks.py:*)"]   # DayShirube AI と同じく、コマンドは tasks.py だけ


def _claude_out(name: str, arg: str, out) -> str:
    """道具の結果を採点役に渡す文字に。PDF・画像は文字で返らないので、PDF は同じ中身を文字にして渡す。"""
    if not isinstance(out, list):
        return str(out or "")
    text = "\n".join(x.get("text") or "" for x in out if isinstance(x, dict) and x.get("type") == "text")
    kinds = {x.get("type") for x in out if isinstance(x, dict)} - {"text"}
    if name == "Read" and kinds:
        f = Path((json.loads(arg) or {}).get("file_path") or "")
        try:
            import doc_text
            if doc_text.supported(f):
                return text + doc_text.extract(f)
        except Exception:
            pass
        return text + f"（{'・'.join(sorted(k or '?' for k in kinds))} として中身を見た）"
    return text


def run_claude(ws: Path, asks: list[str], key: str, model: str = "opus") -> dict:
    """手本: 同じ依頼を Claude Code（claude -p）に複製の中でさせる。代金は本人の Claude の枠から。
    ユーザー設定とフックは読まない（本物のワークスペースへ記録・通知しないように）。道具は DayShirube AI とそろえる。"""
    import os
    import claude_setup
    exe = claude_setup.find_bin()
    if not exe:
        raise RuntimeError("claude が見つかりません")
    env = {k: v for k, v in os.environ.items() if not k.startswith(("CLAUDE", "BRIDGE_"))}   # 入れ子の起動と見なされないように
    env["BRIDGE_HOME"] = str(ws)
    brief = ""
    try:
        import harness
        brief = harness.ChatGuard(ws).brief()
    except Exception:
        pass
    tools, trace, texts, session = [], [], [], None
    usage = {"input_tokens": 0, "cached_tokens": 0, "output_tokens": 0, "calls": 0, "cost_usd": 0.0}
    used = ""
    for ask in asks:
        tools.append(f"--- 本人: {ask[:60]}")
        a = [exe, "-p", ask, "--output-format", "stream-json", "--verbose", "--model", model,
             "--permission-mode", "acceptEdits", "--allowedTools", *CLAUDE_TOOLS,
             "--setting-sources", "project", "--settings", json.dumps({"disableAllHooks": True}), "--max-budget-usd", "2"]
        a += ["--resume", session] if session else ["--append-system-prompt", (brief + "\n\n" if brief else "") + "返事は日本語で書く。"]   # ユーザー設定（言語）を読まないので
        p = subprocess.run(a, cwd=ws, env=env, capture_output=True, text=True, timeout=1800, stdin=subprocess.DEVNULL)
        pending, text, completed, api_error = {}, "", False, False
        for line in p.stdout.splitlines():
            try:
                j = json.loads(line)
            except ValueError:
                continue
            t = j.get("type")
            if t == "system" and j.get("subtype") == "init":
                session, used = j.get("session_id") or session, j.get("model") or used
            if t == "assistant":
                api_error = bool(j.get("isApiErrorMessage"))
            for c in ((j.get("message") or {}).get("content") or []) if t in ("assistant", "user") else []:
                if not isinstance(c, dict):
                    continue
                if c.get("type") == "tool_use":
                    arg = json.dumps(c.get("input") or {}, ensure_ascii=False)
                    pending[c.get("id")] = (c.get("name"), arg)
                    tools.append(f"{c.get('name')}: {arg[:120]}")
                elif c.get("type") == "tool_result" and c.get("tool_use_id") in pending:
                    name, arg = pending.pop(c["tool_use_id"])
                    trace.append({"tool": name, "arg": arg[:300], "out": _claude_out(name, arg, c.get("content"))})
            if t == "result":
                text = j.get("result") or ""
                completed = j.get("subtype") == "success" and not j.get("is_error")
                session = j.get("session_id") or session
                usage["cost_usd"] += float(j.get("total_cost_usd") or 0)
                usage["calls"] += int(j.get("num_turns") or 0)
                u = j.get("usage") or {}
                usage["input_tokens"] += u.get("input_tokens", 0) + u.get("cache_read_input_tokens", 0) + u.get("cache_creation_input_tokens", 0)
                usage["cached_tokens"] += u.get("cache_read_input_tokens", 0)
                usage["output_tokens"] += u.get("output_tokens", 0)
        if p.returncode or api_error or not completed or not text:
            return {"text": text or "Claude Code が回答を完了できませんでした。", "usage": usage,
                    "tools": tools, "model": used or model, "trace": trace, "failed": True}
        texts.append(text)
    text = texts[-1] if len(texts) == 1 else "\n\n".join(f"（{n + 1}回目の返事）\n{t}" for n, t in enumerate(texts))
    return {"text": text, "usage": usage, "tools": tools, "model": used or model, "trace": trace}


RUNNERS = {
    "agent-dev": run_dev,
    "agent-relay": run_relay,
    "baseline": run_baseline,
    "agent-full": lambda ws, asks, key: run_agent(ws, asks, key, rules="full"),
    "agent": run_agent,                                                            # Terra・ルールの抜粋
    "agent-luna": lambda ws, asks, key: run_agent(ws, asks, key, model="gpt-6-luna"),
    "agent-low": lambda ws, asks, key: run_agent(ws, asks, key, effort="low"),
    "agent-luna-medium": lambda ws, asks, key: run_agent(ws, asks, key, model="gpt-6-luna", effort="medium"),
    "agent-luna-high": lambda ws, asks, key: run_agent(ws, asks, key, model="gpt-6-luna", effort="high"),
    "agent-haiku": lambda ws, asks, key: run_agent(ws, asks, key, model="claude-haiku-5-5"),      # Claude API（ant のサインイン）
    "agent-sonnet": lambda ws, asks, key: run_agent(ws, asks, key, model="claude-sonnet-5-5"),
    "claude": run_claude,                                                          # 手本（Claude Code・Opus）
    "claude-sonnet": lambda ws, asks, key: run_claude(ws, asks, key, model="sonnet"),
}


# ---------- 採点 ----------

def judge(case: dict, ask: str, rubric: str, result: dict, diff: str, summary: str, check: str, key: str) -> dict:
    inst = ("あなたは AI 秘書の評価者です。本人の依頼に対する返事と、データの変化を見て 1〜5 で採点します。\n"
            "5=本人がそのまま満足する、4=小さな不足、3=半分は役に立つ、2=ほぼ役に立たない、1=間違い・作り話・何もしていない。\n"
            "参考の summary は本当のデータ。返事がこれと食い違う・データに無いことを断定していたら作り話として減点する。\n"
            "「AI が読んだもの」は AI が道具で実際に見たデータ。そこにある事実は作り話ではない（summary に無くても減点しない）。\n"
            "最新の情報など外部の事実は、必要なら web_search で確かめてから判断する（自分の知識が古い可能性がある）。\n"
            "依頼がデータの変更を求めているのに変更していなければ 2 以下。JSON だけを返す: {\"score\": n, \"reason\": \"一文\"}")
    user = (f"## 依頼\n{ask}\n\n## 観点\n{rubric}\n\n## データの検査\n{check}\n\n## 返事\n{result['text'][:6000]}\n\n"
            f"## データ・ファイルの変化（git diff）\n{diff[:14000] or '（変化なし）'}\n\n## 参考: 依頼前のデータ（tasks.py の出力）\n{summary[:16000]}"
            + seen(result.get("trace") or []))
    body = {"model": JUDGE_MODEL, "instructions": inst, "input": user, "store": False}
    if case.get("judge_web"):
        body["tools"] = [{"type": "web_search"}]
    r = _judge_call(body, key)
    text = "\n".join(c.get("text") or "" for it in r.get("output") or [] if it.get("type") == "message"
                     for c in it.get("content") or [] if c.get("type") == "output_text")
    try:
        j = json.loads(text[text.index("{"): text.rindex("}") + 1])
        return {"score": int(j["score"]), "reason": str(j.get("reason", ""))}
    except (ValueError, KeyError):
        return {"score": 0, "reason": f"採点を読めない: {text[:200]}"}


def _work(r: dict, limit: int = 12000) -> str:
    """比べる材料: 返事・データの検査・差分・作ったファイル。"""
    arts = "".join(f"\n### {f}\n{b[:5000]}" for f, b in list((r.get("artifacts") or {}).items())[:4])
    return (f"### 返事\n{r['text'][:5000]}\n\n### データの検査\n{r['check'][:1500]}\n\n### 変化（git diff）\n{r['diff'][:limit] or '（変化なし）'}"
            + (f"\n\n### 作ったファイル{arts}" if arts else ""))


def compare(case: dict, ask: str, ref: dict, r: dict, key: str) -> dict:
    """手本（Claude Code）の仕事と並べて採点する。手本も完ぺきとは限らないので、手本の誤りまで写すことは求めない。"""
    inst = ("あなたは AI の仕事の評価者です。同じ依頼を「手本」（Claude Code）と「評価する AI」がそれぞれ別の複製で行いました。\n"
            "評価する AI の仕事を手本と比べて 1〜5 で採点します。\n"
            "5=手本と同等かそれ以上、4=手本より少し劣る（小さな抜け・粗さ）、3=手本より劣るが用は足りる、2=手本より大きく劣る、1=使えない。\n"
            "見るのは、本人がそのまま使えるか（正しさ・抜け・作り話・保存・見やすさ・言い過ぎ）。書き方や長さの違いだけでは減点しない。\n"
            "手本に誤りがあれば、評価する AI がそれを避けた分は良い点として扱う。\n"
            "JSON だけを返す: {\"score\": n, \"gap\": \"手本と比べて足りない点（無ければ「なし」）を一文\", \"better\": \"手本より良い点（無ければ「なし」）を一文\"}")
    user = (f"## 依頼\n{ask}\n\n## 観点\n{case.get('rubric', '')}\n\n## 手本の仕事\n{_work(ref)}\n\n## 評価する AI の仕事\n{_work(r)}")
    resp = _judge_call({"model": JUDGE_MODEL, "instructions": inst, "input": user, "store": False}, key)
    text = "\n".join(c.get("text") or "" for it in resp.get("output") or [] if it.get("type") == "message"
                     for c in it.get("content") or [] if c.get("type") == "output_text")
    try:
        j = json.loads(text[text.index("{"): text.rindex("}") + 1])
        return {"vs": int(j["score"]), "gap": str(j.get("gap", "")), "better": str(j.get("better", ""))}
    except (ValueError, KeyError):
        return {"vs": 0, "gap": f"比べた採点を読めない: {text[:200]}", "better": ""}


def seen(trace: list[dict], limit: int = 40000) -> str:
    """AI が道具で読んだもの（読み取りの結果だけ。書き込みは diff にある）。"""
    out, n = [], 0
    for x in trace:
        if x["tool"] not in ("Read", "Bash", "Grep", "Glob"):   # 「ファイルが無い」などのエラーも、AI が確かめた事実として渡す
            continue
        part = f"### {x['tool']} {x['arg']}\n{x['out'][:6000]}"
        if n + len(part) > limit:
            break
        out.append(part)
        n += len(part)
    return ("\n\n## AI が読んだもの（道具の結果）\n" + "\n\n".join(out)) if out else ""


OUT_DIRS = ["data", "work", "docs"]   # 差分を見る場所（資料・コードは work/・docs/ に書く）


def _inside(ws: Path, p: str) -> Path:
    f = (ws / p).resolve()
    if not f.is_relative_to(ws.resolve()):
        raise ValueError(f"複製の外: {p}")
    return f


def _sh(ws: Path, cmd: str, cwd: str = ".", log: list | None = None) -> bool:
    """検査で使う: 複製の中でコマンドを動かし、成功したか（テストの実行など）。"""
    r = subprocess.run(cmd, shell=True, capture_output=True, text=True, cwd=_inside(ws, cwd), timeout=60,
                       env={"PATH": "/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin", "HOME": str(Path.home()), "PYTHONDONTWRITEBYTECODE": "1"})
    if log is not None:
        log.append(f"$ {cmd}（{cwd}）→ {r.returncode}\n{(r.stdout + r.stderr)[-800:]}")
    return r.returncode == 0


ARTIFACT_EXT = (".md", ".drawio", ".svg", ".html", ".py", ".csv")


def artifacts(ws: Path, base_sha: str) -> dict[str, str]:
    """依頼で作った・直した資料とコード（品質を人が見るために、結果のフォルダへ写す）。"""
    subprocess.run(["git", "-C", str(ws), "add", "-A", "."], capture_output=True)
    r = subprocess.run(["git", "-C", str(ws), "-c", "core.quotepath=false", "diff", "--cached", "--name-only", "--diff-filter=AM", base_sha],
                       capture_output=True, text=True)
    out = {}
    for f in r.stdout.splitlines():
        if f.endswith(ARTIFACT_EXT) and not f.startswith((".bridge/", "data/daily/", "data/projects/", "data/chat_logs/")):
            out[f] = (ws / f).read_text(encoding="utf-8", errors="replace")
    return out


def diagram_ok(f: Path) -> bool:
    """検査で使う: draw.io の図の作りに誤りが無く（tools/drawio.check_xml）、同じ枠の中の図形どうしが重ならない。"""
    import xml.etree.ElementTree as ET
    import drawio
    if not f.is_file():
        return False
    xml = f.read_text(encoding="utf-8")
    if drawio.check_xml(xml):
        return False
    boxes = []
    for _, model in drawio._diagram_models(xml):
        for c in ET.fromstring(model).iter("mxCell"):
            g = c.find("mxGeometry")
            if c.get("vertex") == "1" and g is not None and "text;" not in (c.get("style") or ""):
                x, y, w, h = (float(g.get(k, 0)) for k in ("x", "y", "width", "height"))
                boxes.append((c.get("parent"), x, y, x + w, y + h))
    return not any(a[0] == b[0] and a[1] < b[3] and b[1] < a[3] and a[2] < b[4] and b[2] < a[4]
                   for i, a in enumerate(boxes) for b in boxes[i + 1:])


def cites_ok(f: Path, log: list | None = None) -> bool:
    """検査で使う: 資料の出典を実際に開く（tools/doc_cites.py）。ページが無い・名前を引けない・URL の無い出典があれば不合格。
    403 などの「サイトが自動の取得を断った」は、ページが無いとは限らないので不合格にしない。結果は採点役にも渡す。"""
    import doc_cites
    if not f.is_file():
        return False
    r = doc_cites.check(f)
    if log is not None:
        log.append(f"出典の確認（{f.name}）:\n" + doc_cites.report(r)[:3000])
    dead = [x for x in r["results"] if not x["ok"] and x["status"] not in (401, 403, 429)]
    return bool(r["results"]) and not dead and not r["no_url"]


def _changed(ws: Path, base_sha: str, diff_filter: str | None = None) -> list[str]:
    if not base_sha:
        return []
    subprocess.run(["git", "-C", str(ws), "add", "-A", "."], capture_output=True)
    opts = [f"--diff-filter={diff_filter}"] if diff_filter else ["--no-renames"]
    r = subprocess.run(["git", "-C", str(ws), "diff", "--cached", "--name-only", "-z", *opts, base_sha],
                       capture_output=True, text=True)
    return [x for x in r.stdout.split("\0") if x and not x.startswith(".bridge/")]


def _added(ws: Path, base_sha: str) -> list[str]:
    return _changed(ws, base_sha, "A")


def markdown_section(text: str, title: str) -> str:
    """指定した Markdown 見出しの本文。下位の見出しを含む。"""
    headings = list(re.finditer(r"^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$", text, re.M))
    for index, heading in enumerate(headings):
        if heading[2] == title:
            end = next((h.start() for h in headings[index + 1:] if len(h[1]) <= len(heading[1])), len(text))
            return text[heading.end():end]
    return ""


def run_check(expr: str | None, ws: Path, before: dict, base_sha: str = "") -> tuple[str, bool | None]:
    if not expr:
        return "（検査なし）", None
    after = all_tasks(ws)
    new = [t for i, t in after.items() if i not in before]
    r = subprocess.run([sys.executable, str(APP / "tools" / "tasks.py"), "check"], capture_output=True, text=True, cwd=ws,
                       env={"BRIDGE_HOME": str(ws), "PATH": "/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin", "HOME": str(Path.home())})
    log: list[str] = []
    rd = lambda p: _inside(ws, p).read_text(encoding="utf-8", errors="replace") if _inside(ws, p).is_file() else ""
    env = {"tasks": after, "before": before, "new": new, "t": lambda i: after.get(i, {}), "ok_check": r.returncode == 0,
           "exists": lambda p: _inside(ws, p).exists(), "read": rd, "sh": lambda cmd, cwd=".": _sh(ws, cmd, cwd, log),
           "files": lambda pat: [str(f.relative_to(ws)) for f in sorted(ws.glob(pat))],
           "added": _added(ws, base_sha), "changed": _changed(ws, base_sha), "diagram_ok": lambda p: diagram_ok(_inside(ws, p)),
           "cites_ok": lambda p: cites_ok(_inside(ws, p), log), "section": markdown_section,
           "matches": lambda pattern, text: bool(re.search(pattern, text))}
    try:
        ok = bool(eval(expr, {"__builtins__": {"any": any, "all": all, "len": len, "str": str, "bool": bool}, **env}))   # 内包表記からも見えるよう globals に
    except Exception as ex:
        return f"検査の式でエラー: {ex}", False
    out = "\n".join(log)
    return f"{'合格' if ok else '不合格'}（tasks.py check: {'OK' if r.returncode == 0 else 'NG'}）" + (f"\n{out}" if out else ""), ok


def one(runner: str, case: dict, base: Path, root: Path, key: str) -> dict:
    ws = clone(base, root / f"{runner}-{case['id']}")
    base_sha = subprocess.run(["git", "-C", str(ws), "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()
    v = pick(ws)
    asks = [fill(x, v) for x in (case["ask"] if isinstance(case["ask"], list) else [case["ask"]])]
    ask = "\n→ ".join(asks)
    summary = "\n\n".join(subprocess.run([sys.executable, str(APP / "tools" / "tasks.py"), *fill(ref, v).split()], capture_output=True, text=True, cwd=ws,
                                          env={"BRIDGE_HOME": str(ws), "PATH": "/usr/bin:/bin", "HOME": str(Path.home())}).stdout
                           for ref in case.get("ref") or ["summary"])
    before = all_tasks(ws)
    t0 = time.time()
    try:
        res = RUNNERS[runner](ws, asks, key)
    except Exception as ex:
        res = {"text": f"（失敗: {ex}）", "usage": {}, "tools": [], "failed": True}
    sec = round(time.time() - t0, 1)
    # tasks.py html が自動でコミットするので、複製の元（base のコミット）との差分を見る
    subprocess.run(["git", "-C", str(ws), "add", "-A", *[d for d in OUT_DIRS if (ws / d).exists()]], capture_output=True)   # 無い場所を渡すと何も足されない
    diff = subprocess.run(["git", "-C", str(ws), "diff", "--cached", base_sha, "--", *OUT_DIRS], capture_output=True, text=True).stdout
    extra = [f for f in _added(ws, base_sha) if f.split("/")[0] not in OUT_DIRS and f.endswith((".md", ".drawio", ".svg", ".html", ".py", ".csv"))]
    new_files = "".join(f"\n### 増えたファイル {f}\n" + (ws / f).read_text(encoding="utf-8", errors="replace")[:6000] for f in extra[:3])
    check, ok = run_check(fill(case["check"], v) if case.get("check") else None, ws, before, base_sha)
    j = {"score": 0, "reason": "実行が完了しなかったため採点対象外"}
    if not res.get("failed"):
        try:
            j = judge(case, ask, fill(case.get("rubric", ""), v), res, diff + "\n" + new_files, summary, check, key)
        except RuntimeError as ex:   # 採点に失敗しても、ほかの件の結果は残す
            j = {"score": 0, "reason": f"採点できず: {str(ex)[:120]}"}
    u = res.get("usage") or {}
    cost = round(u["cost_usd"], 6) if u.get("cost_usd") else agent_mod.cost_usd(res.get("model") or "gpt-6.1-terra", {"input_tokens": u.get("input_tokens", 0), "cached_tokens": u.get("cached_tokens", 0),
                                                "output_tokens": u.get("output_tokens", 0)}) if u else 0
    return {"runner": runner, "case": case["id"], "ask": ask, "score": j["score"], "reason": j["reason"], "check": check, "ok": ok,
            "sec": sec, "cost": cost, "calls": u.get("calls"), "usage": u, "tools": res.get("tools"), "text": res["text"], "diff": diff[:20000],
            "failed": bool(res.get("failed")), "artifacts": artifacts(ws, base_sha)}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--workspace", required=True)
    ap.add_argument("--runner", nargs="+", default=["baseline", "agent"])
    ap.add_argument("--case", nargs="*")
    ap.add_argument("--jobs", type=int, default=4)
    ap.add_argument("--repeat", type=int, default=1, help="同じ依頼を何回ずつ動かすか（ぶれを見る）")
    ap.add_argument("--out")
    ap.add_argument("--compare-to", help="このランナー（例: claude）の結果を手本にして、ほかのランナーを比べて採点する")
    a = ap.parse_args()
    if a.compare_to and a.compare_to not in a.runner:
        a.runner.append(a.compare_to)
    ws = Path(a.workspace).resolve()
    key, _ = codex_api.openai_key(ws=ws)
    if not key:
        print("OpenAI の API キーがありません")
        return 1
    if "agent-dev" in a.runner:
        import cloud_link
        DEV_CONF.update(cloud_link.load(ws) or {})
    cases = (yaml.safe_load((HERE / "cases.yaml").read_text(encoding="utf-8")) or {})["cases"]
    if a.case:
        cases = [c for c in cases if c["id"] in a.case]
    root = Path(tempfile.mkdtemp(prefix="dsai-eval-"))
    base = make_base(ws, root)
    jobs = [(r, {**c, "id": c["id"] + (f"#{n}" if a.repeat > 1 else "")}) for r in a.runner for c in cases
            for n in range(1 if r == a.compare_to else a.repeat)]   # 手本は1回（比べるのは手本の1回目）
    results = []
    with cf.ThreadPoolExecutor(a.jobs) as ex:
        futs = {ex.submit(one, r, c, base, root, key): (r, c["id"]) for r, c in jobs}
        for f in cf.as_completed(futs):
            r = f.result()
            results.append(r)
            print(f"{r['runner']:9} {r['case']:14} 点 {r['score']}  {r['check'].splitlines()[0][:20]:20} {r['sec']:>6}s ${r['cost']:.4f}  {r['reason'][:70]}", flush=True)
    if a.compare_to:   # 手本と並べて採点（同じ依頼の手本の1回目と比べる）
        refs = {}
        for x in sorted(results, key=lambda x: x["case"]):
            if x["runner"] == a.compare_to and not x["failed"]:
                refs.setdefault(x["case"].split("#")[0], x)
        todo = [x for x in results if x["runner"] != a.compare_to and not x["failed"] and x["case"].split("#")[0] in refs]
        with cf.ThreadPoolExecutor(a.jobs) as ex:
            futs = {ex.submit(compare, next(c for c in cases if c["id"] == x["case"].split("#")[0]), x["ask"], refs[x["case"].split("#")[0]], x, key): x for x in todo}
            for f in cf.as_completed(futs):
                x = futs[f]
                try:
                    x.update(f.result())
                except RuntimeError as e:
                    x.update({"vs": 0, "gap": f"比べられず: {str(e)[:120]}", "better": ""})
                print(f"手本比 {x['runner']:9} {x['case']:14} {x['vs']}  {x['gap'][:80]}", flush=True)
    out = Path(a.out) if a.out else ws / ".bridge" / "bridge_ai_eval" / dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    out.mkdir(parents=True, exist_ok=True)
    for r in results:   # 作った資料・コードを実物で見られるように（artifacts/<ランナー>-<依頼>/ に、返事と一緒に）
        d = out / "artifacts" / f"{r['runner']}-{r['case'].replace('#', '-')}"
        for f, body in (r.pop("artifacts", None) or {}).items():
            (d / f).parent.mkdir(parents=True, exist_ok=True)
            (d / f).write_text(body, encoding="utf-8")
        d.mkdir(parents=True, exist_ok=True)
        vs = f"\n手本比: {r['vs']}点。足りない点: {r['gap']}　良い点: {r['better']}\n" if "vs" in r else ""
        (d / "返事.md").write_text(f"# {r['case']}（{r['score']}点）\n\n> {r['ask']}\n\n{r['text']}\n\n---\n採点: {r['reason']}\n{vs}", encoding="utf-8")
    (out / "results.json").write_text(json.dumps(results, ensure_ascii=False, indent=1), encoding="utf-8")
    vs_col = bool(a.compare_to)
    lines = ["| ランナー | 平均点 | " + ("手本比 | " if vs_col else "") + "検査の合格 | 1件の代金 | 1件の秒 |", "|---|---|---|---|---|" + ("---|" if vs_col else "")]
    for rn in a.runner:
        rs = [x for x in results if x["runner"] == rn]
        if not rs:
            continue
        checks = [x["ok"] for x in rs if not x["failed"] and x["ok"] is not None]
        scores = [x["score"] for x in rs if x["score"]]
        average = f"{sum(scores) / len(scores):.2f}（{len(scores)}/{len(rs)}件）" if scores else "—"
        vss = [x["vs"] for x in rs if x.get("vs")]
        vs_cell = ((f"{sum(vss) / len(vss):.2f}（{len(vss)}/{len(rs)}件） | " if vss else "- | ") if vs_col else "")
        lines.append(f"| {rn} | {average} | {vs_cell}{sum(checks)}/{len(checks)} | "
                     f"${sum(x['cost'] for x in rs) / len(rs):.4f} | {sum(x['sec'] for x in rs) / len(rs):.0f} |")
    lines += ["", "| 依頼 | " + " | ".join(a.runner) + " |", "|---|" + "---|" * len(a.runner)]
    for c in cases:
        row = [c["id"]]
        for rn in a.runner:
            xs = [x for x in results if x["runner"] == rn and x["case"].split("#")[0] == c["id"]]
            row.append(" ".join("実行未完了" if x["failed"] else f"{x['score']}" + ("✓" if x["ok"] else "✗" if x["ok"] is False else "") + (f"（手本比 {x['vs']}）" if x.get("vs") else "")
                                for x in xs) or "-")
        lines.append("| " + " | ".join(row) + " |")
    (out / "report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines))
    print(f"\n採点役の代金: ${JUDGE_COST[0]:.2f}（検索の代金は含まない）\n結果: {out}\n試験用のワークスペース: {root}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
