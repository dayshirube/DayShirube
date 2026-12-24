#!/usr/bin/env python3
"""Collect token usage from the local Claude Code / Codex transcripts for the token-coach pack.

  python3 collect.py [--workspace DIR] [--days 60]     refresh the numbers
  python3 collect.py --report                          refresh, then print a short summary for the AI

Reads only. Writes data/pack-store/token-coach/{group-usage,group-traces}/ in the workspace and a parse cache
under .bridge/. No command line, tool output or AI answer is stored: only counts, kinds of work, conversation
titles, folder names and the first words of each request (keys and addresses masked). Nothing is sent anywhere.
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import actions  # noqa: E402

VERSION = 13
PACK = "token-coach"
LONG = 150_000      # context above this is counted as "long conversation"
BIG = 8_000         # one step that adds at least this many tokens is a "big output"
REBUILD = 10_000    # cached tokens written again
SMALL_OUT, SMALL_ADD, SMALL_RUN = 400, 1_500, 4
KEEP_DAYS = 400
TRACES = 80          # conversations whose steps are kept
SHORT = 600          # a step with less output than this only ran or fetched something
LIGHT_MODEL, LIGHT_STEPS = "gpt-6-luna", 24   # DayShirube AI: its model and its step limit per request

# USD per million tokens: input, cache read, cache write (5 min), cache write (1 h), output.
# Claude: official price list as of 2026-12-10. GPT: official price list as of 2026-12-22.
PRICES = {
    "claude-fable-5-2": (8, .20, 10, 16, 40), "claude-fable-5-1": (10, .25, 12.5, 20, 50), "claude-fable-5": (10, 1, 12.5, 20, 50),
    "claude-opus-5-6": (4, .20, 5, 8, 20), "claude-opus-5-5": (4, .20, 5, 8, 20), "claude-opus-5": (5, .5, 6.25, 10, 25),
    "claude-opus-4": (5, .5, 6.25, 10, 25),
    "claude-sonnet-5-6": (2, .10, 2.5, 4, 10), "claude-sonnet-5-5": (2, .10, 2.5, 4, 10), "claude-sonnet-5": (2, .2, 2.5, 4, 10),
    "claude-sonnet-4": (3, .3, 3.75, 6, 15),
    "claude-haiku-5-5": (.10, .01, .125, .2, .5), "claude-haiku-4-5": (1, .1, 1.25, 2, 5),
    "gpt-6.3-astra": (8, .40, 10, 20, 40), "gpt-6.2-astra": (8, .40, 10, 20, 40), "gpt-6-astra": (10, 1, 12.5, 25, 50),
    "gpt-6-luna": (.10, .01, .125, .125, .5), "gpt-6.1-terra": (1, .05, 1.25, 1.25, 5),
    "gpt-6.2-sol": (2, .10, 2.5, 2.5, 10), "gpt-6.1-sol": (2, .10, 2.5, 2.5, 10), "gpt-6-sol": (2, .20, 2.5, 2.5, 10),
    "gpt-5.6-luna": (.2, .02, .25, .25, 1.2), "gpt-5.6-terra": (2, .2, 2.5, 2.5, 12),
}
GPT_LONG = 272_000   # GPT-6: above this, the whole request costs 2x input and 1.5x output
HEAVY = re.compile(r"fable|opus|-sol|astra")
SKIP_PROMPT = re.compile(r"^\s*(<|Caveat:|\[Request interrupted)")
SKIP_CODEX = re.compile(r"\A\s*(<environment_context>|<user_instructions>|# AGENTS\.md)")


def price(model: str):
    """Longest known prefix wins, so dated or suffixed names still get a price."""
    hit = max((k for k in PRICES if model.startswith(k)), key=len, default=None)
    return PRICES[hit] if hit else None


def epoch(ts):
    try:
        return dt.datetime.fromisoformat(str(ts).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def day_of(t: float) -> str:
    return dt.datetime.fromtimestamp(t).date().isoformat()


def one_line(text: str, n: int = 60) -> str:
    return re.sub(r"\s+", " ", text).strip()[:n]


def text_of(content) -> str:
    if isinstance(content, str):
        return content
    return "\n".join(c.get("text", "") for c in content or [] if isinstance(c, dict) and c.get("type") in ("text", "input_text"))


def shell_name(command: str) -> str:
    """First program name only. Arguments can hold private values, so they are never kept."""
    for word in re.split(r"[\s;&|()]+", re.sub(r"^\s*(cd\s+\S+\s*(&&|;)\s*)+", "", command or "")):
        if word and "=" not in word and re.fullmatch(r"[\w./-]{1,60}", word):
            return word.rsplit("/", 1)[-1][:20]
    return "?"


def parse_claude(path: str) -> dict:
    out = {"title": None, "first": None, "cwd": None, "turns": [], "calls": []}
    calls: dict[str, dict] = {}
    with open(path, encoding="utf-8", errors="replace") as fh:
        for line in fh:
            try:
                j = json.loads(line)
            except ValueError:
                continue
            kind = j.get("type")
            out["cwd"] = out["cwd"] or j.get("cwd")
            if kind in ("custom-title", "agent-name"):
                out["title"] = j.get("customTitle") or j.get("agentName") or out["title"]
            elif kind == "user" and not j.get("isSidechain") and not j.get("isMeta") and not j.get("isCompactSummary"):
                txt = text_of((j.get("message") or {}).get("content"))
                t = epoch(j.get("timestamp"))
                if txt.strip() and t and not SKIP_PROMPT.match(txt):
                    out["turns"].append([int(t), actions.request(txt)])
                    out["first"] = out["first"] or actions.request(txt)
            elif kind == "assistant":
                m = j.get("message") or {}
                u, t = m.get("usage"), epoch(j.get("timestamp"))
                if not u or not t or m.get("model") == "<synthetic>":
                    continue
                key = f"{m.get('id')}|{j.get('requestId')}"
                c = calls.setdefault(key, {"t": t, "tools": [], "acts": []})
                split = u.get("cache_creation") or {}
                wrote = u.get("cache_creation_input_tokens") or 0
                hour = min(split.get("ephemeral_1h_input_tokens") or 0, wrote)
                c.update(m=m.get("model") or "?", u=[u.get("input_tokens") or 0, u.get("cache_read_input_tokens") or 0, wrote - hour, hour,
                                                    max(u.get("output_tokens") or 0, (c.get("u") or [0] * 5)[4])])
                for b in m.get("content") or []:
                    if isinstance(b, dict) and b.get("type") == "tool_use":
                        name = str(b.get("name") or "?")
                        c["acts"].append(actions.tool(name, b.get("input")))
                        c["tools"].append("Bash: " + shell_name((b.get("input") or {}).get("command")) if name == "Bash" else name)
    for key, c in calls.items():
        out["calls"].append([c["t"], c["m"], *c["u"], c["tools"], hashlib.sha1(key.encode()).hexdigest()[:12], *actions.merge(c["acts"])])
    return out


def parse_codex(path: str) -> dict:
    out = {"title": None, "first": None, "cwd": None, "turns": [], "calls": [], "sub": False}
    model, prev, tools, sid, items, acts, late = "?", None, [], None, [], [], []

    def asked(txt, stamp, into):
        t = epoch(stamp)
        if not into:   # DayShirube puts its own instructions before the first request
            txt = re.sub(r"\A.*?\n\n---\n\n", "", txt, count=1, flags=re.S)
        if txt.strip() and t and not SKIP_CODEX.match(txt):
            into.append([int(t), actions.request(txt)])

    old = []
    with open(path, encoding="utf-8", errors="replace") as fh:
        for line in fh:
            try:
                j = json.loads(line)
            except ValueError:
                continue
            p, kind = j.get("payload"), j.get("type")
            if not isinstance(p, dict):
                continue
            sub = p.get("type")
            if kind == "session_meta":
                sid = sid or p.get("id")
                out["cwd"] = out["cwd"] or p.get("cwd")
                out["sub"] = out["sub"] or (isinstance(p.get("source"), dict) and "subagent" in p["source"])
            elif kind == "turn_context":
                model = p.get("model") or model
                out["cwd"] = out["cwd"] or p.get("cwd")
            elif kind == "event_msg" and sub == "user_message":
                asked(str(p.get("message") or ""), j.get("timestamp"), old)
            elif kind == "event_msg" and sub == "item_completed" and (p.get("item") or {}).get("type") == "UserMessage":
                asked(text_of(p["item"].get("content")), j.get("timestamp"), items)
            elif kind == "response_item" and sub in ("function_call", "custom_tool_call", "local_shell_call"):
                name = str(p.get("name") or sub)[:40]
                tools.append(name)
                if name not in ("exec", "shell", "exec_command", "local_shell_call"):   # those report each command separately, below
                    acts.append(actions.tool(name, {}))
            elif kind == "event_msg" and sub == "item_completed" and (p.get("item") or {}).get("type") in ("CommandExecution", "FileChange", "McpToolCall", "ImageView", "Extension"):
                item = p["item"]
                what = item["type"]
                act = (actions.command(" ".join(map(str, item.get("command") or []))) if what == "CommandExecution" else ("edit", "ファイルを書く") if what == "FileChange"
                       else ("look", "画像を見る") if what == "ImageView" else ("web", "Web で調べる") if what == "Extension" else actions.tool(str(item.get("tool") or ""), {}))
                (acts if tools or not late else late[-1]).append(act)   # a slow command can finish after its step was counted
            elif kind == "event_msg" and sub == "token_count":
                info = p.get("info") or {}
                u, tot = info.get("last_token_usage"), info.get("total_token_usage")
                t = epoch(j.get("timestamp"))
                if not u or not t or (tot and tot == prev):
                    continue
                prev = tot
                inp, cached, wrote = u.get("input_tokens") or 0, u.get("cached_input_tokens") or 0, u.get("cache_write_input_tokens") or 0
                key = f"{sid}|{t}|{json.dumps(tot, sort_keys=True)}"
                out["calls"].append([t, model, max(inp - cached - wrote, 0), cached, wrote, 0, u.get("output_tokens") or 0, tools,
                                     hashlib.sha1(key.encode()).hexdigest()[:12]])
                late.append(acts)
                tools, acts = [], []
    for c, a in zip(out["calls"], late):
        c.extend(actions.merge(a or ([("script", "スクリプトを動かす")] if c[7] else [])))
    said = max(old, items, key=len)   # versions differ in which of the two they write; some write both
    out["turns"], out["first"] = said, said[0][1] if said else None
    return out


def parse_all(jobs) -> dict:
    out = {}
    for kind, path in jobs:
        try:
            out[path] = (parse_claude if kind == "claude" else parse_codex)(path)
        except OSError:
            pass
    return out


def history_allowed(ws: Path) -> bool:
    """Missing, malformed and legacy settings must never imply permission."""
    try:
        import yaml
    except ImportError:
        return False
    try:
        profile = yaml.safe_load((ws / "data/profile.yaml").read_text(encoding="utf-8"))
        return (profile.get("preferences") or {}).get("token_coach_history") is True
    except (OSError, AttributeError, ValueError, yaml.YAMLError):
        return False


def parse_parallel(ws: Path, jobs, workers: int) -> dict:
    """jobs: (size, kind, path), largest first. Child processes, because process pools need semaphores that sandboxes refuse."""
    if workers < 2 or len(jobs) < 2:
        return parse_all([j[1:] for j in jobs])
    buckets = [[0, []] for _ in range(min(workers, len(jobs)))]
    for size, kind, path in jobs:
        b = min(buckets, key=lambda x: x[0])
        b[0] += size
        b[1].append([kind, path])

    def run(bucket):
        p = subprocess.run([sys.executable, "-B", __file__, "--worker", "--workspace", str(ws)], input=json.dumps(bucket[1]), capture_output=True, text=True, encoding="utf-8",
                           env={**os.environ, "PYTHONIOENCODING": "utf-8"})
        if p.returncode:
            raise RuntimeError(p.stderr[-500:])
        return json.loads(p.stdout)

    out = {}
    with ThreadPoolExecutor(len(buckets)) as pool:
        for part in pool.map(run, buckets):
            out.update(part)
    return out


def sources():
    """(ai, kind, folder, glob). Only the transcript folders; sign-in files are never opened."""
    home, extra = Path.home(), Path.home() / ".local/share/bridge"
    yield "Claude Code", "claude", home / ".claude/projects", "*/**/*.jsonl"
    for d in sorted((extra / "claude-accounts").glob("*/projects")):
        yield "Claude Code", "claude", d, "*/**/*.jsonl"
    codex = Path(os.environ.get("CODEX_HOME") or home / ".codex")
    for d in (codex / "sessions", codex / "archived_sessions", *sorted((extra / "codex-accounts").glob("*/sessions"))):
        yield "Codex", "codex", d, "**/rollout-*.jsonl"
    yield "Codex（API）", "codex", extra / "codex-api/sessions", "**/rollout-*.jsonl"


def write_json(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, delete=False, suffix=".part") as fh:
        json.dump(value, fh, ensure_ascii=False, separators=(",", ":"))
    os.replace(fh.name, path)


def read_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def load(ws: Path, days: int, workers: int):
    cache_file = ws / ".bridge" / f"{PACK}-cache.json"
    cache = read_json(cache_file, {})
    if cache.get("_v") != VERSION:
        cache = {"_v": VERSION}
    since, found, stale = dt.datetime.now().timestamp() - days * 86400, [], []
    for ai, kind, root, pattern in sources():
        for f in root.glob(pattern) if root.is_dir() else []:
            try:
                st = f.stat()
            except OSError:
                continue
            if st.st_mtime < since:
                continue
            key, sig = str(f), [st.st_mtime, st.st_size]
            found.append((ai, kind, root, key))
            if (cache.get(key) or {}).get("sig") != sig:
                stale.append((st.st_size, kind, key, sig))
    stale.sort(reverse=True)
    if stale:
        sigs = {k: sig for _, _, k, sig in stale}
        for path, data in parse_parallel(ws, [j[:3] for j in stale], workers).items():
            cache[path] = {"sig": sigs[path], "data": data}
        live = {k for *_, k in found}
        write_json(cache_file, {k: v for k, v in cache.items() if k == "_v" or k in live})
    threads, seen = [], set()
    for ai, kind, root, key in found:
        d = (cache.get(key) or {}).get("data")
        if not d:
            continue
        # A resumed or forked conversation copies the earlier replies into a new file: count each reply once.
        calls = [c for c in sorted(d["calls"]) if not (c[8] in seen or seen.add(c[8]))]
        if not calls:
            continue
        rel = Path(key).relative_to(root).parts
        sub = len(rel) > 2 if kind == "claude" else bool(d.get("sub"))
        sid = rel[1].removesuffix(".jsonl") if kind == "claude" else Path(key).stem[-36:]
        threads.append({**d, "ai": ai, "kind": kind, "sub": sub, "sid": sid, "calls": calls})
    return threads


# Daily numbers kept for every AI. The screen divides them to get each measure, before and after a change.
FIELDS = ("cost", "calls", "turns", "ctx", "inp", "read", "write", "out", "sub", "long", "rebuild", "rebuild_n", "idle", "big", "big_n",
          "small", "small_n", "run", "gather", "start", "starts", "start_ctx", "light", "light_n")


def analyse(threads):
    daily = defaultdict(lambda: defaultdict(float))
    models, tools, folders = (defaultdict(lambda: defaultdict(float)) for _ in range(3))
    sessions: dict[str, dict] = {}
    unknown = defaultdict(int)
    chores: dict[tuple, dict] = {}
    for th in threads:
        ai, sub = th["ai"], th["sub"]
        s = sessions.setdefault(ai + th["sid"], {"id": th["sid"], "ai": ai, "title": None, "cwd": None, "end": 0, "start": 9e12, "cost": 0.0, "calls": 0, "turns": 0,
                                                 "max": 0, "models": defaultdict(float), "run": 0.0, "gather": 0.0, "light": 0.0, "kinds": set(), "skills": set(), "trace": None, "long": 0.0, "rebuild": 0.0, "rebuild_n": 0, "big": 0.0, "sub": 0.0, "out": 0})
        if not sub:
            s["title"], s["cwd"] = th["title"] or th["first"] or s["title"], th["cwd"] or s["cwd"]
            for t, _ in th["turns"]:
                daily[day_of(t), ai]["turns"] += 1
            s["turns"] += len(th["turns"])
        s["cwd"] = s["cwd"] or th["cwd"]
        folder = Path(s["cwd"]).name if s["cwd"] else "?"
        calls, n = th["calls"], len(th["calls"])
        ctx = [c[2] + c[3] + c[4] + c[5] for c in calls]
        # Where the context shrinks (compaction), earlier outputs stop being carried.
        end_of, last = [0] * n, n
        for i in range(n - 1, -1, -1):
            end_of[i] = last
            if i and ctx[i] < ctx[i - 1] * .7:
                last = i
        run: list[tuple[str, float]] = []

        def flush():
            if len(run) >= SMALL_RUN:
                for d_, v_ in run:
                    daily[d_, ai]["small"] += v_
                    daily[d_, ai]["small_n"] += 1
            run.clear()

        steps, asked = [], [t for t, _ in th["turns"]]
        thread_cost, day0 = 0.0, day_of(calls[0][0])
        for i, (t, model, inp, read, w5, w1, out, used, _, act, label) in enumerate(calls):
            mark = ""
            p = price(model)
            if not p:
                unknown[model] += 1
                p = (0, 0, 0, 0, 0)
            if model.startswith("gpt-6") and ctx[i] > GPT_LONG:
                p = (*(x * 2 for x in p[:4]), p[4] * 1.5)
            d, day = daily[day_of(t), ai], day_of(t)
            cost = (inp * p[0] + read * p[1] + w5 * p[2] + w1 * p[3] + out * p[4]) / 1e6
            thread_cost += cost
            for k, v in (("cost", cost), ("calls", 1), ("ctx", ctx[i]), ("inp", inp), ("read", read), ("write", w5 + w1), ("out", out), ("sub", cost if sub else 0)):
                d[k] += v
            bucket = "run" if act in actions.RUN and out < SHORT else "gather" if act in actions.GATHER and out < SHORT else ""
            if bucket:
                d[bucket] += cost
                s[bucket] += cost
            if bucket == "run":
                c = chores.setdefault((day, ai, label), {"n": 0, "cost": 0.0, "in": set()})
                c["n"], c["cost"] = c["n"] + 1, c["cost"] + cost
                c["in"].add(ai + th["sid"])
            q = PRICES[LIGHT_MODEL]
            s["light"] += (inp * q[0] + read * q[1] + (w5 + w1) * q[2] + out * q[4]) / 1e6
            s["kinds"].add(act)
            if act == "skill":
                s["skills"].update(label.split("＋"))
            row = models[day, ai, model]
            row["cost"] += cost
            row["calls"] += 1
            folders[day, folder]["cost"] += cost
            s["cost"] += cost
            s["calls"] += 1
            s["out"] += out
            s["max"] = max(s["max"], ctx[i])
            s["models"][model] += cost
            s["sub"] += cost if sub else 0
            s["start"], s["end"] = min(s["start"], t), max(s["end"], t)
            if ctx[i] > LONG:
                over = min(read, ctx[i] - LONG) * p[1] / 1e6
                d["long"] += over
                s["long"] += over
            fresh = p[3] if w1 > w5 else p[2] if w5 else p[0]
            if i and ctx[i] >= ctx[i - 1] * .7:
                again = min(ctx[i], ctx[i - 1]) - read
                if again >= REBUILD:
                    extra = again * (fresh - p[1]) / 1e6
                    before = calls[i - 1]
                    ttl = 1800 if th["kind"] == "codex" else 3600 if before[5] or w1 else 300
                    mark = "r"
                    d["rebuild"] += extra
                    d["rebuild_n"] += 1
                    d["idle"] += extra if t - before[0] > ttl and before[1] == model else 0
                    s["rebuild"] += extra
                    s["rebuild_n"] += 1
            if i and ctx[i] < ctx[i - 1] * .7:
                mark = "c"
            if not i:
                d["starts"] += not sub
                d["start_ctx"] += 0 if sub else ctx[0]
                d["start"] += ctx[0] * fresh / 1e6
            else:
                d["start"] += min(ctx[0], read) * p[1] / 1e6
            added = max(ctx[i + 1] - ctx[i] - out, 0) if i + 1 < n and ctx[i + 1] >= ctx[i] * .7 else 0
            if used and added:
                carried = added * (fresh + p[1] * max(end_of[i] - i - 2, 0)) / 1e6
                for name in set(used):
                    r = tools[day, ai, name]
                    r["n"] += used.count(name)
                    r["tok"] += added / len(set(used))
                    r["cost"] += carried / len(set(used))
                    r["big"] += added >= BIG
                if added >= BIG:
                    mark = mark or "b"
                    d["big"] += carried
                    d["big_n"] += 1
                    s["big"] += carried
            if len(used) == 1 and out < SMALL_OUT and added < SMALL_ADD:
                run.append((day, cost))
            else:
                flush()
            steps.append([int(t), actions.KINDS.index(act), ctx[i], added, out, round(cost * 1e4), label, (bucket[:1] or "-") + mark])
        flush()
        if not sub:
            s["trace"] = {"turns": th["turns"], "steps": steps}
            s["per_turn"] = max((sum(a <= c[0] < b for c in calls) for a, b in zip(asked, [*asked[1:], 9e12])), default=n)
        if not sub and th["turns"] and len(th["turns"]) <= 2 and n <= 5 and HEAVY.search(calls[0][1]):
            daily[day0, ai]["light"] += thread_cost
            daily[day0, ai]["light_n"] += 1
    return daily, models, tools, folders, sessions, unknown, chores


# Each measure is numerator / denominator over days. Lower is better for all of them.
MEASURES = {
    "turn": ("1往復の代金", "cost", "turns", 1, "${:.2f}"), "ctx": ("1回に読む量", "ctx", "calls", 1, "{:,.0f}"),
    "steps": ("1往復の手数", "calls", "turns", 1, "{:.1f}"), "long": ("長い会話の読み直し", "long", "cost", 100, "{:.1f}%"),
    "rebuild": ("キャッシュの作り直し", "rebuild", "cost", 100, "{:.1f}%"), "big": ("大きな出力（100手あたり）", "big_n", "calls", 100, "{:.1f}回"),
    "start": ("会話の始めの量", "start_ctx", "starts", 1, "{:,.0f}"), "gather": ("読む・探すだけの手", "gather", "cost", 100, "{:.1f}%"), "run": ("決まった実行の手", "run", "cost", 100, "{:.1f}%"),
    "small": ("1手ずつの小さい確認", "small", "cost", 100, "{:.1f}%"),
}
WINDOW, MIN_DAYS, MIN_TURNS, MIN_CHANGE = 14, 3, 30, .10


def span(days, ai, lo, hi):
    """Totals per day for one AI (or all), only days that were used."""
    by = defaultdict(lambda: defaultdict(float))
    for r in days:
        if lo <= r["d"] <= hi and (not ai or r["ai"] == ai):
            for k in FIELDS:
                by[r["d"]][k] += r.get(k, 0)
    return [v for v in by.values() if v["calls"]]


def ratio(rows, measure):
    _, top, bottom, scale, _ = MEASURES[measure]
    below = sum(r[bottom] for r in rows)
    return sum(r[top] for r in rows) / below * scale if below else None


def judge(plan, days, today):
    """Compare the 14 days before a change with the days after it. Says 'unclear' unless the gap stands out from the daily spread."""
    start = dt.date.fromisoformat(plan["start"])
    end = dt.date.fromisoformat(plan["end"]) if plan.get("end") else today
    last = min(end, start + dt.timedelta(days=WINDOW), today - dt.timedelta(days=1))   # today is still running
    m, ai = plan["measure"], plan.get("ai") or ""
    before = span(days, ai, (start - dt.timedelta(days=WINDOW)).isoformat(), (start - dt.timedelta(days=1)).isoformat())
    after = span(days, ai, (start + dt.timedelta(days=1)).isoformat(), last.isoformat())
    b, a = ratio(before, m), ratio(after, m)
    out = {"before": b, "after": a, "days": len(after), "turns": int(sum(r["turns"] for r in after)), "verdict": "wait"}
    if len(before) < MIN_DAYS or not b:
        return {**out, "verdict": "nobase"}
    if len(after) < MIN_DAYS or out["turns"] < MIN_TURNS or a is None:
        return out
    each = [[x for x in (ratio([r], m) for r in rows) if x is not None] for rows in (before, after)]
    if min(map(len, each)) < MIN_DAYS:
        return out

    def err(xs):
        mean = sum(xs) / len(xs)
        return sum((x - mean) ** 2 for x in xs) / (len(xs) - 1) / len(xs)

    change, noise = (a - b) / b, (err(each[0]) + err(each[1])) ** .5
    clear = abs(change) >= MIN_CHANGE and abs(a - b) >= 2 * noise
    return {**out, "change": round(change, 4), "verdict": ("better" if change < 0 else "worse") if clear else "same"}


def load_plans(ws):
    found = read_json(ws / "data/pack-store" / f"{PACK}.json", {})
    return {p["id"]: p for p in (found.get("plans") if isinstance(found, dict) else None) or []
            if isinstance(p, dict) and p.get("id") and p.get("title") and p.get("measure") in MEASURES}


def chat_titles(ws):
    """Names the user sees in DayShirube, which say more than the first words of a request."""
    out = {}
    for s in read_json(ws / "data/chat_sessions.json", []):
        name = s.get("custom_title") or s.get("title")
        for sid in (s.get("id"), *(x.get("id") for x in s.get("segments") or [] if isinstance(x, dict))):
            if sid and name:
                out[sid] = name
    return out


def judge_all(plans, days, today):
    out = {}
    for key, p in plans.items():
        try:
            if p.get("start") and p.get("state") != "idea":
                out[key] = judge(p, days, today)
                out[key]["also"] = [q["title"] for k, q in plans.items() if k != key and q.get("start") and q.get("state") != "idea"
                                    and (not p.get("ai") or not q.get("ai") or p["ai"] == q["ai"])
                                    and abs((dt.date.fromisoformat(q["start"]) - dt.date.fromisoformat(p["start"])).days) < WINDOW]
        except (ValueError, TypeError):   # a date typed wrongly must not stop the refresh
            continue
    return out


def report(days, latest, work, plans, today):
    def shown(measure, v):
        return "-" if v is None else MEASURES[measure][4].format(v)

    iso = lambda back: (today - dt.timedelta(days=back)).isoformat()   # noqa: E731
    print(f"# {iso(14)}〜{iso(1)}（前の14日と比較。代金は API 換算で、請求額ではない）")
    for ai in sorted({r["ai"] for r in days if r["d"] >= iso(28)}):
        now, prev = span(days, ai, iso(14), iso(1)), span(days, ai, iso(28), iso(15))
        cost = sum(r["cost"] for r in now)
        print(f"\n## {ai}: ${cost:,.0f}（前 ${sum(r['cost'] for r in prev):,.0f}）・{int(sum(r['turns'] for r in now))} 往復")
        print("  " + " / ".join(f"{v[0]} {shown(k, ratio(now, k))}（前 {shown(k, ratio(prev, k))}）" for k, v in MEASURES.items()))
        parts = sorted(((sum(r[k] for r in now), k) for k in ("long", "rebuild", "big", "small", "start", "light", "sub")), reverse=True)
        print("  関わる代金（重なりあり）: " + " / ".join(f"{k} ${v:,.0f}" for v, k in parts if v >= .5))
        run, gather = (sum(r[k] for r in now) for k in ("run", "gather"))
        print(f"  手の種類: 決まった実行 ${run:,.0f} / 集める ${gather:,.0f} / 考える・書く ${cost - run - gather:,.0f}")
    again = defaultdict(lambda: [0, 0.0, set()])
    for r in work["chores"]:
        if r["d"] >= iso(14):
            v = again[r["ai"], r["l"]]
            v[0], v[1] = v[0] + r["n"], v[1] + r["cost"]
            v[2].update(r["in"])
    print("\n## くり返している決まった実行（回数・会話の数・代金）")
    for (ai, name), v in sorted(again.items(), key=lambda x: -x[1][1])[:10]:
        print(f"  {ai} {name}: {v[0]}回 {len(v[2])}会話 ${v[1]:,.1f}")
    fit = [s for s in work["light"] if s["to"] >= iso(14)]
    print(f"\n## DayShirube AI の道具で足りる会話: {len(fit)}件 ${sum(s['cost'] for s in fit):,.0f}（同じ量を {LIGHT_MODEL} なら ${sum(s['light'] for s in fit):,.1f}）")
    for s in fit[:6]:
        print(f"  ${s['cost']:.1f}→${s['light']:.2f} {s['ai']}「{s['title'][:32]}」 {s['turns']}往復 {s['calls']}手")
    tools = defaultdict(lambda: [0, 0, 0, 0.0])
    for r in latest["tools"]:
        if r["d"] >= iso(14):
            for i, k in enumerate(("n", "tok", "big", "cost")):
                tools[r["ai"], r["t"]][i] += r.get(k, 0)
    print("\n## 読み込みが多い道具（回数・足した量・大きな出力の回数・持ち運び込みの代金）")
    for (ai, t), v in sorted(tools.items(), key=lambda x: -x[1][3])[:10]:
        print(f"  {ai} {t}: {int(v[0])}回 {v[1] / 1e6:.1f}M {int(v[2])}回 ${v[3]:,.0f}")
    print("\n## 代金の大きい会話（直近34日）")
    for s in latest["sessions"][:8]:
        print(f"  ${s['cost']:.0f} {s['to']} {s['ai']} {s['folder']}「{s['title'][:32]}」 {s['turns']}往復 {s['calls']}手 最大{s['max'] // 1000}K 実行${s['run']:.0f} 集める${s['gather']:.0f} 長さ${s['long']:.0f} 作り直し${s['rebuild']:.0f} 大きな出力${s['big']:.0f} id={s['id']}")
    print("\n## 見直し")
    for k, p in plans.items():
        j = latest["plans"].get(k, {})
        print(f"  [{p.get('state')}] {k}: {p['title']}（{MEASURES[p['measure']][0]}）" + (f" 開始 {p['start']} 前 {shown(p['measure'], j['before'])} → 後 {shown(p['measure'], j['after'])} {j['days']}日 {j['turns']}往復 判定={j['verdict']}" if j else ""))
    if latest["unknown"]:
        print("\n単価が分からず 0 で数えたモデル:", latest["unknown"])


def trace_of(s):
    """Steps of one conversation in a compact form the screen can draw."""
    labels = list(dict.fromkeys(x[6] for x in s["trace"]["steps"]))
    at = {name: i for i, name in enumerate(labels)}
    t0 = s["trace"]["steps"][0][0]
    return {"v": 1, "id": s["id"], "ai": s["ai"], "t0": t0, "kinds": list(actions.KINDS), "labels": labels, "turns": [[t - t0, text] for t, text in s["trace"]["turns"]],
            "steps": [[x[0] - t0, *x[1:6], at[x[6]], x[7]] for x in s["trace"]["steps"]]}


def write_traces(folder, top):
    keep = set()
    for s in top:
        if not s["trace"] or not re.fullmatch(r"[a-z0-9_-]{1,40}", s["id"]):
            continue
        value, f = trace_of(s), folder / f"{s['id']}.json"
        if len(json.dumps(value, ensure_ascii=False).encode()) > 250_000:   # the last part of a very long conversation
            cut = len(value["steps"]) - 3000
            value["steps"], value["cut"] = value["steps"][cut:], cut
        keep.add(f.name)
        s["steps"] = 1
        if read_json(f, None) != json.loads(json.dumps(value)):
            write_json(f, value)
    for f in folder.glob("*.json"):
        if f.name not in keep:
            f.unlink()


def chore_rows(chores, recent):
    """Work that comes back in several conversations. `in` numbers the conversations, so any period can count them."""
    seen, total, number = defaultdict(set), defaultdict(float), {}
    for (day, ai, label), c in chores.items():
        if day >= recent:
            seen[ai, label] |= c["in"]
            total[ai, label] += c["cost"]
    top = set(sorted((k for k in seen if len(seen[k]) >= 3), key=total.get, reverse=True)[:40])
    return [{"d": day, "ai": ai, "l": label, "n": c["n"], "cost": rounded(c["cost"]), "in": sorted(number.setdefault(x, len(number)) for x in c["in"])}
            for (day, ai, label), c in sorted(chores.items()) if (ai, label) in top]


def suits_light(s):
    """Only work DayShirube AI has tools for (read, search, write, tasks, web), within its step limit."""
    return (s["ai"] != "Codex（API）" and s["turns"] and not s["sub"] and s["kinds"] <= {"think", "read", "web", "edit", "log", "skill"} and s["per_turn"] <= LIGHT_STEPS and s["cost"] >= .05)


def rounded(v):
    return round(v, 4) if isinstance(v, float) and v != int(v) else int(v)


def default_workspace() -> str:
    """The bundled copy lives in the app, so its own location says nothing about the workspace."""
    try:
        chosen = (Path.home() / ".config/bridge/home").read_text(encoding="utf-8").strip()
    except OSError:
        chosen = ""
    return os.environ.get("BRIDGE_HOME") or chosen or str(Path(__file__).resolve().parents[4])


def main() -> int:
    ap = argparse.ArgumentParser(allow_abbrev=False)
    ap.add_argument("--worker", action="store_true", help=argparse.SUPPRESS)
    ap.add_argument("--workspace", default=default_workspace())
    ap.add_argument("--days", type=int, default=60)
    ap.add_argument("--workers", type=int, default=max(1, min(6, (os.cpu_count() or 2) - 2)))
    ap.add_argument("--report", action="store_true")
    a = ap.parse_args()
    ws = Path(a.workspace).expanduser()
    if not (ws / "data").is_dir():
        print("workspace not found:", ws, file=sys.stderr)
        return 2
    if not history_allowed(ws):
        print("会話履歴は読みませんでした。「設定 → AI」で「トークンの見直しに会話履歴を使う」を確認してください。", file=sys.stderr)
        return 2
    if a.worker:
        json.dump(parse_all(json.load(sys.stdin)), sys.stdout, ensure_ascii=False)
        return 0
    threads = load(ws, a.days, a.workers)
    daily, models, tools, folders, sessions, unknown, chores = analyse(threads)
    store = ws / "data/pack-store" / PACK / "group-usage"
    rows = [{"d": d, "ai": ai, **{k: rounded(v[k]) for k in FIELDS if v.get(k)}} for (d, ai), v in sorted(daily.items())]
    # The AI tools delete old transcripts; keep the days that can no longer be read.
    old = [r for r in read_json(store / "history.json", {}).get("days", []) if isinstance(r, dict)]
    first = rows[0]["d"] if rows else "9999"
    limit = (dt.date.today() - dt.timedelta(days=KEEP_DAYS)).isoformat()
    # The oldest readable day may be cut in half, so an earlier complete reading of it wins.
    kept = {(r["d"], r["ai"]): r for r in rows}
    for r in old:
        k = (r.get("d", ""), r.get("ai"))
        if k[0] >= limit and (k[0] < first or r.get("calls", 0) > kept.get(k, {}).get("calls", 0)):
            kept[k] = r
    recent = (dt.date.today() - dt.timedelta(days=34)).isoformat()

    def flat(table, names):
        return [{**dict(zip(names, k)), **{f: rounded(x) for f, x in v.items()}} for k, v in sorted(table.items()) if k[0] >= recent]

    def tail(table, names, n):
        """Keep the n costliest names; the rest become one line per day."""
        total = defaultdict(float)
        for k, v in table.items():
            total[k[1:]] += v["cost"]
        top = set(sorted(total, key=total.get, reverse=True)[:n])
        out = defaultdict(lambda: defaultdict(float))
        for k, v in table.items():
            key = k if k[1:] in top else (*k[:-1], "その他")
            for f, x in v.items():
                out[key][f] += x
        return flat(out, names)

    top = sorted((s for s in sessions.values() if day_of(s["end"]) >= recent), key=lambda s: s["cost"], reverse=True)[:TRACES]
    light = sorted((s for s in sessions.values() if day_of(s["end"]) >= recent and suits_light(s)), key=lambda s: s["cost"], reverse=True)[:60]
    names = chat_titles(ws)
    write_traces(ws / "data/pack-store" / PACK / "group-traces", top)
    for s in {id(x): x for x in (*top, *light)}.values():
        s["title"] = names.get(s["id"]) or s["title"]
    now = dt.datetime.now()
    latest = {"v": 1, "at": now.isoformat(timespec="seconds"),
              "models": tail(models, ("d", "ai", "m"), 14), "tools": tail(tools, ("d", "ai", "t"), 16), "folders": tail(folders, ("d", "f"), 10),
              "sessions": [{**{k: rounded(v) if isinstance(v, (int, float)) else v for k, v in s.items() if k not in ("models", "cwd", "start", "end", "kinds", "skills", "trace", "per_turn")},
                            "folder": Path(s["cwd"]).name if s["cwd"] else "?", "model": max(s["models"], key=s["models"].get), "title": one_line(s["title"] or "", 60),
                            "skills": sorted(s["skills"])[:8], "from": day_of(s["start"]), "to": day_of(s["end"])} for s in top],
              "unknown": dict(unknown)}
    work = {"v": 1, "at": latest["at"], "chores": chore_rows(chores, recent),
              "light": [{"id": s["id"], "ai": s["ai"], "title": one_line(s["title"] or "", 60), "to": day_of(s["end"]), "cost": rounded(s["cost"]), "light": rounded(s["light"]),
                         "turns": s["turns"], "calls": s["calls"], "model": max(s["models"], key=s["models"].get)} for s in light]}
    history = {"v": 1, "at": latest["at"], "days": [kept[k] for k in sorted(kept)]}
    plans, today = load_plans(ws), dt.date.today()
    latest["plans"] = judge_all(plans, history["days"], today)
    for name, value in (("latest", latest), ("work", work), ("history", history)):
        size = len(json.dumps(value, ensure_ascii=False).encode())
        if size > 250_000:
            print(f"{name} is too large: {size} bytes", file=sys.stderr)
            return 1
        write_json(store / f"{name}.json", value)
    if a.report:
        report(history["days"], latest, work, plans, today)
    else:
        print(f"{len(threads)} 会話・{sum(len(t['calls']) for t in threads)} 手を集計しました")
    return 0


if __name__ == "__main__":
    sys.exit(main())
