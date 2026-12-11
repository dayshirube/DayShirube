"""Antigravity CLI（agy）の状態と、AI エージェントタブの集計（docs/agents.md）。

  python3 tools/agy_stats.py status     場所・版・ログイン・既定のモデル

読むもの（どれも読むだけ。書き換えない）:
  - 会話の一覧: ~/.gemini/antigravity-cli/conversation_summaries.db（会話 ID・最初の発言・ステップ数・時刻・フォルダ）
  - トークン: 会話ごとの DB ~/.gemini/antigravity-cli/conversations/<ID>.db の gen_metadata（返事1回ごとの使用量・モデル。
    protobuf を項目番号で読む。1.5.x で確認。ターミナルで直接使った分も入る）。DB が読めない会話だけ、
    Bridge のチャットが記録した <ワークスペース>/.bridge/agy_usage.jsonl（record_usage）を使う
  - ハーネス: AGENTS.md・GEMINI.md（ルール）、.agents/skills/ ほか（スキル）、settings.json（許可・モデル）、mcp_config.json（MCP）
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import sqlite3
import subprocess
from pathlib import Path

NOTES = [
    "トークンは agy の会話の記録（~/.gemini/antigravity-cli/conversations）から読んだ目安です。ターミナルで直接使った分も入ります（この PC の分だけ）。",
    "プランの使用量（週の枠など）は CLI から読めません。ターミナルで agy を起動して確かめてください。",
    "Antigravity には Claude Code のフック・記憶（memory）の仕組みがありません（Bridge は AGENTS.md の決まりで代わりにしています）。",
]
AGY_SPLIT = re.compile(r"\A.*?\n---\n\n", re.S)   # Bridge のチャットが新しい会話の頭に付ける説明（agents.Antigravity.argv）


def agy_home() -> Path:
    return Path.home() / ".gemini" / "antigravity-cli"


def find_bin() -> str | None:
    import agents
    return agents.AGENTS["antigravity"].bin()


def _run(argv: list[str], timeout: int = 30, *, env=None) -> tuple[int, str]:
    try:
        p = subprocess.run(argv, capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL, env=env)
        return p.returncode, (p.stdout or "") + (p.stderr or "")
    except (OSError, subprocess.TimeoutExpired) as ex:
        return 1, str(ex)


def _settings() -> dict:
    try:
        return json.loads((agy_home() / "settings.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def default_model() -> str | None:
    m = _settings().get("model")
    return m if isinstance(m, str) else None


def status(*, env=None, check_login=True) -> dict:
    """接続設定の画面用。ログインは `agy models` が通るかで見る（数秒かかる）。"""
    exe = find_bin()
    out = {"path": exe, "version": None, "login": None, "logged_in": False, "default_model": default_model(), "models": []}
    if exe:
        code, txt = _run([exe, "--version"], 15)
        m = re.search(r"\b(\d+\.\d+\.\d+)\b", txt)
        out["version"] = m.group(1) if code == 0 and m else None
        if not check_login:
            return {**out, "login": "未ログイン"}
        code, txt = _run([exe, "models"], 40, env=env)
        if code == 0:
            for line in txt.splitlines():
                model, sep, label = line.partition("\t")
                if sep and re.fullmatch(r"[\w.:-]{1,60}", model):
                    out["models"].append([model, label.strip() or model])
        ok = bool(out["models"])
        out["logged_in"] = ok
        out["auth_state"] = "signed_in" if ok else "unknown"
        out["login"] = "ログイン済み" if ok else "未ログイン（または確認できない）"
    return out


# ================= トークンの記録（Bridge のチャットで使った分） =================

def record_usage(gen: Path, conversation: str | None, model: str | None, usage: dict | None) -> None:
    """チャットの返事が終わったとき（result の usage）に1行足す。usage は1回の実行ぶん。"""
    if not conversation or not isinstance(usage, dict):
        return
    v = [int(usage.get("input_tokens") or 0), int(usage.get("output_tokens") or 0) + int(usage.get("thinking_tokens") or 0),
         int(usage.get("cache_read_tokens") or 0), 0]
    if not any(v):
        return
    gen.mkdir(parents=True, exist_ok=True)
    line = {"id": conversation, "at": dt.datetime.now().isoformat(timespec="seconds"), "model": model or "", "u": v}
    with open(gen / "agy_usage.jsonl", "a", encoding="utf-8") as f:
        f.write(json.dumps(line, ensure_ascii=False) + "\n")


def _usage(gen: Path) -> dict[str, dict]:
    out: dict[str, dict] = {}
    try:
        lines = (gen / "agy_usage.jsonl").read_text(encoding="utf-8").splitlines()
    except OSError:
        return out
    for l in lines:
        try:
            x = json.loads(l)
            v = [int(n) for n in x["u"]][:4]
        except (ValueError, KeyError, TypeError):
            continue
        s = out.setdefault(x.get("id") or "", {"tok": [0, 0, 0, 0], "days": {}, "models": {}})
        day = str(x.get("at") or "")[:10]
        s["tok"] = [a + b for a, b in zip(s["tok"], v)]
        s["days"][day] = [a + b for a, b in zip(s["days"].get(day, [0, 0, 0, 0]), v)]
        m = x.get("model") or "既定"
        s["models"][m] = s["models"].get(m, 0) + v[0] + v[1]
    return out


# ================= トークンの読み取り（agy の会話ごとの DB） =================
# gen_metadata.data（protobuf）の項目番号。1.5.x の実物で確かめた（版が上がって形が変わったら直す）。
#   1.4 使用量: 2=入力（キャッシュ以外）・3=出力（考えた分を含む）・5=キャッシュから読んだ入力
#   1.21 モデルの表示名（無ければ 1.19 のモデル名）・1.20 の key/value の last_step_index → steps.metadata の 1.1（秒）が時刻

_DB_CACHE: dict[str, tuple[tuple, dict | None]] = {}


def _pb(b: bytes) -> dict[int, list]:
    """protobuf を1段だけ読む（項目番号 → 値の一覧。可変長整数は int、長さ付きは bytes）。"""
    out: dict[int, list] = {}
    i, n = 0, len(b)

    def varint():
        nonlocal i
        r = s = 0
        while True:
            x = b[i]
            i += 1
            r |= (x & 0x7F) << s
            s += 7
            if x < 0x80:
                return r
    while i < n:
        key = varint()
        f, t = key >> 3, key & 7
        if t == 0:
            v = varint()
        elif t == 2:
            ln = varint()
            v = b[i:i + ln]
            i += ln
        elif t == 1:
            v, i = None, i + 8
        elif t == 5:
            v, i = None, i + 4
        else:
            raise ValueError("protobuf の形が想定と違う")
        out.setdefault(f, []).append(v)
    return out


def _first(d: dict, k: int, kind=int):
    v = (d.get(k) or [None])[0]
    return v if isinstance(v, kind) else None


def _db_usage(path: Path) -> dict | None:
    """1つの会話の DB から {"tok", "days", "models"} を作る。読めなければ None（そのときは agy_usage.jsonl を使う）。"""
    try:
        st = path.stat()
    except OSError:
        return None
    key = (st.st_mtime_ns, st.st_size)
    hit = _DB_CACHE.get(str(path))
    if hit and hit[0] == key:
        return hit[1]
    res = None
    for uri in (f"file:{path}?mode=ro", f"file:{path}?immutable=1"):
        try:
            con = sqlite3.connect(uri, uri=True, timeout=2)
            try:
                gens = con.execute("select data from gen_metadata order by idx").fetchall()
                steps = dict(con.execute("select idx, metadata from steps").fetchall())
            finally:
                con.close()
            break
        except sqlite3.Error:
            gens = None
    if gens is not None:
        fallback = dt.datetime.fromtimestamp(st.st_mtime).date().isoformat()
        res = {"tok": [0, 0, 0, 0], "days": {}, "models": {}}
        for (data,) in gens:
            try:
                g = _pb((_pb(data or b"").get(1) or [b""])[0] or b"")
                u = _pb(_first(g, 4, bytes) or b"")
                v = [_first(u, 2) or 0, _first(u, 3) or 0, _first(u, 5) or 0, 0]
                model = (_first(g, 21, bytes) or _first(g, 19, bytes) or b"").decode("utf-8", "replace") or "既定"
                day = fallback
                for kv in g.get(20) or []:
                    kv = _pb(kv)
                    if _first(kv, 1, bytes) == b"last_step_index":
                        sec = _first(_pb((_pb(steps.get(int(_first(kv, 2, bytes) or b"-1")) or b"").get(1) or [b""])[0] or b""), 1)
                        if sec:
                            day = dt.datetime.fromtimestamp(sec).date().isoformat()
            except (ValueError, IndexError):
                continue
            if not any(v):
                continue
            res["tok"] = [a + b for a, b in zip(res["tok"], v)]
            res["days"][day] = [a + b for a, b in zip(res["days"].get(day, [0, 0, 0, 0]), v)]
            res["models"][model] = res["models"].get(model, 0) + v[0] + v[1]
    _DB_CACHE[str(path)] = (key, res)
    return res


def _merge(a: dict, b: dict) -> dict:
    out = {"tok": [x + y for x, y in zip(a["tok"], b["tok"])], "days": dict(a["days"]), "models": dict(a["models"])}
    for d, v in b["days"].items():
        out["days"][d] = [x + y for x, y in zip(out["days"].get(d, [0, 0, 0, 0]), v)]
    for m, n in b["models"].items():
        out["models"][m] = out["models"].get(m, 0) + n
    return out


# ================= 会話の一覧 =================

def _local(t: str | None) -> str | None:
    """DB の時刻（UTC）を、この PC の時刻の ISO 文字列に。"""
    if not t:
        return None
    try:
        d = dt.datetime.fromisoformat(re.sub(r"(\.\d{6})\d*", r"\1", t.replace(" ", "T")))
        return d.astimezone().replace(tzinfo=None).isoformat(timespec="seconds")
    except ValueError:
        return None


def sessions(gen: Path, tid_re, titles: dict[str, str], *, include=None) -> list[dict]:
    db = agy_home() / "conversation_summaries.db"
    if not db.exists():
        return []
    use = _usage(gen)
    rows = []
    try:
        con = sqlite3.connect(f"file:{db}?mode=ro", uri=True, timeout=2)
        try:
            rows = con.execute("select conversation_id, title, preview, step_count, last_modified_time, workspace_uris, status, "
                               "last_user_input_time, parent_conversation_id from conversation_summaries").fetchall()
        finally:
            con.close()
    except sqlite3.Error:
        return []
    empty = {"tok": [0, 0, 0, 0], "days": {}, "models": {}}

    def tokens(cid: str) -> dict:
        return _db_usage(agy_home() / "conversations" / f"{cid}.db") or use.get(cid) or empty
    child: dict[str, dict] = {}
    for cid, *_rest, parent in rows:
        if parent:   # サブエージェントの会話のトークンは親に足す
            child[parent] = _merge(child.get(parent, empty), tokens(cid))
    out = []
    for cid, title, preview, steps, mtime, uris, status, last_in, parent in rows:
        if parent or (include is not None and not include(cid)):
            continue
        try:
            cwd = re.sub(r"^file://", "", (json.loads(uris or "[]") or [""])[0]) or None
        except ValueError:
            cwd = None
        first = AGY_SPLIT.sub("", preview or "")
        first = None if first.startswith(("あなたは DayShirube", "あなたは Bridge")) else re.sub(r"\s+", " ", first).strip()[:160] or None
        u = _merge(tokens(cid), child.get(cid, empty))
        tasks = {}
        if tid_re is not None:
            for x in tid_re.findall(" ".join(filter(None, [titles.get(cid), first]))):
                tasks[x] = tasks.get(x, 0) + 2
        out.append({"id": cid, "title": titles.get(cid) or title or None, "first": first, "cwd": cwd,
                    "start": _local(last_in), "end": _local(mtime), "turns": int(steps or 0), "tok": u["tok"], "days": u["days"],
                    "models": u["models"], "cost": 0.0, "skills": {}, "tasks": tasks, "entry": None,
                    "running": "RUNNING" in str(status or ""), "subagents": 0, "edited": 0})
    out.sort(key=lambda o: o["end"] or "", reverse=True)
    return out


# ================= ハーネス（ルール・スキル・許可・MCP） =================

def _front(path: Path) -> dict:
    try:
        import yaml
        m = re.match(r"^---\n(.*?)\n---", path.read_text(encoding="utf-8"), re.S)
        return (yaml.safe_load(m.group(1)) or {}) if m else {}
    except Exception:
        return {}


def _mcp(f: Path) -> list[dict]:
    try:
        d = json.loads(f.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return [{"name": n, "from": f.name} for n in (d.get("mcpServers") or {})]


def harness(scopes: list[tuple[str, Path, str | None]], ws: Path) -> dict:
    """秘密の値（API キーなど）は返さない。"""
    home = Path.home()
    dirs = [("ユーザー共通（全プロジェクト）", home / ".gemini" / "skills", None), ("ユーザー共通（全プロジェクト）", agy_home() / "skills", None)]
    dirs += [(label, base / ".agents" / "skills", pid) for label, base, pid in scopes]
    skills, seen = [], {}
    for label, d, pid in dirs:
        for sk in sorted(d.glob("*/SKILL.md")) if d.exists() else []:
            real = str(sk.resolve())
            if real in seen:
                if d.parent.parent.resolve() == ws.resolve():
                    seen[real].update({"scope": label, "project": pid})
                continue
            fm = _front(sk)
            x = {"name": str(fm.get("name") or sk.parent.name), "description": str(fm.get("description") or "")[:400], "scope": label,
                 "path": str(sk), "count": 0, "last": None, "project": pid,
                 "mtime": dt.datetime.fromtimestamp(sk.stat().st_mtime).isoformat(timespec="minutes"), "real": real}
            seen[real] = x
            skills.append(x)
    conf = _settings()
    allow = [str(r) for r in ((conf.get("permissions") or {}).get("allow") or [])]
    out = []
    for label, base, pid in [("ユーザー共通（全プロジェクト）", home / ".gemini", None)] + scopes:
        user = base == home / ".gemini"
        rf = next((base / n for n in (("GEMINI.md",) if user else ("AGENTS.md", "GEMINI.md")) if (base / n).exists()), base / ("GEMINI.md" if user else "AGENTS.md"))
        rules = {"path": str(rf), "exists": rf.exists()}
        if rf.exists():
            t = rf.read_text(encoding="utf-8", errors="replace")
            rules.update(lines=t.count("\n") + 1, mtime=dt.datetime.fromtimestamp(rf.stat().st_mtime).isoformat(timespec="minutes"))
            rules["private_rule"] = "private.yaml" in t  # 自分用・秘密のファイルを扱わない指示が文にあるか（設定では止められない）
        misc = {k: conf[k] for k in ("model", "agentMode", "toolPermission") if user and isinstance(conf.get(k), (str, int, float, bool))}
        mcp = _mcp(home / ".gemini" / "config" / "mcp_config.json") if user else _mcp(base / ".agents" / "mcp_config.json")
        warn = [] if rules["exists"] or user else ["AGENTS.md がない（作業ルールが Antigravity に伝わらない。setup.py --link で作れます）"]
        out.append({"label": label, "path": str(base), "project": pid, "user": user, "claude_md": rules, "settings": ["settings.json"] if user and conf else [],
                    "perms": {"allow": [{"rule": r} for r in allow] if user else [], "deny": [], "ask": []}, "hooks": [], "misc": misc,
                    "mcp": mcp, "memory": [], "memory_dir": None, "agents": [], "skills": sum(1 for x in skills if x["scope"] == label), "warn": warn})
    return {"skills": skills, "scopes": out}


def overview(scopes: list[tuple[str, Path, str | None]], ws: Path, gen: Path, tid_re, titles: dict[str, str], *, include=None) -> dict:
    ss = sessions(gen, tid_re, titles, include=include)
    by_task = {}
    for o in ss:
        for k, v in o["tasks"].items():
            if v >= 2:
                by_task.setdefault(k, []).append(o["id"])
    return {"agent": "antigravity", "generated_at": dt.datetime.now().isoformat(timespec="seconds"), "sessions": ss, "by_task": by_task,
            "limits": None, "notes": NOTES, "home": str(agy_home()), **harness(scopes, ws)}


if __name__ == "__main__":
    import sys
    s = status()
    if not s["path"]:
        print("agy が見つかりません。curl -fsSL https://antigravity.google/cli/install.sh | bash で入れてください")
        sys.exit(1)
    print(f"agy: {s['path']}（版 {s['version'] or '不明'}）\nログイン: {s['login']}\n既定のモデル: {s['default_model'] or '（CLI の既定）'}")
