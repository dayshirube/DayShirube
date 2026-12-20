"""AI エージェントタブの「Codex」側: Codex CLI の記録（~/.codex）をローカルで集計し、Claude と同じ形で返す。

画面（app/js/features/claude.js）は Claude と Codex で同じ見た目を使う。ここは Codex の記録を
tasks.py の claude_overview() と同じ形（sessions・by_task・limits・skills・scopes）に直すだけ。外には何も送らない。

読むもの:
  ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl（会話ごとの記録。CODEX_HOME があればその下）
    session_meta（会話の ID・開始・フォルダ・版）、turn_context（モデル）、event_msg の user_message（依頼）・
    token_count（トークン数と、プランの使用量 rate_limits）、response_item の function_call（スキルを読んだか）
  ~/.codex/config.toml（既定のモデル・承認・サンドボックス・MCP。値の秘密は返さない）
  AGENTS.md（ルール）と .agents/skills/・~/.agents/skills/・~/.codex/skills/（スキル）

取れないもの（画面の注記に出す）:
  - このPCに記録が無い会話（ChatGPT の Web・別の PC・クラウドのタスク）の使用量
  - スキルの使用回数は、会話の中で SKILL.md を読んだ回数と「$名前」の呼び出しから数えた目安
  - Codex にはフック・記憶（memory）の仕組みが無い
"""
from __future__ import annotations

import datetime as dt
import contextlib
import json
import os
import re
import contextvars
import tempfile
from pathlib import Path

NOTES = [
    "この PC の Codex の記録（~/.codex/sessions）だけを数えています。ChatGPT の Web・別の PC・クラウドで使った分は入りません。",
    "スキルの回数は、会話の中で SKILL.md を読んだ回数と「$名前」での呼び出しから数えた目安です。",
    "Codex には Claude Code のフック・記憶（memory）の仕組みがありません（DayShirube は AGENTS.md の決まりで代わりにしています）。",
]


_HOME = contextvars.ContextVar("codex_home", default=None)   # 集計する設定フォルダを1回の呼び出しの間だけ替える（Bridge AI 用）


def codex_home() -> Path:
    return _HOME.get() or Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex")


def _jst_day(ts: str | None) -> str | None:
    if not ts:
        return None
    try:
        return (dt.datetime.fromisoformat(ts.replace("Z", "+00:00")) + dt.timedelta(hours=9)).date().isoformat()
    except Exception:
        return ts[:10]


def _user_text(p: dict) -> str:
    if p.get("type") == "user_message":
        return str(p.get("message") or "")
    return ""


# Bridge が新しい会話の頭に付ける説明（agents.py の Codex.argv）は依頼の本文から外す
_SYS_SPLIT = re.compile(r"\A.*?\n\n---\n\n", re.S)
_SKIP = re.compile(r"\A\s*(<environment_context>|<user_instructions>|# AGENTS\.md)", re.S)
_SKILL_READ = re.compile(r"skills/([\w.:-]+)/SKILL\.md")


def parse(f: Path, tid_re, skill_names: set[str]) -> dict:
    """会話の記録1本（rollout-*.jsonl）を集計する。形は tasks.py の _cl_parse と同じ。"""
    s = {"id": None, "title": None, "first": None, "cwd": None, "start": None, "end": None, "turns": 0, "tok": [0, 0, 0, 0], "mtok": {},
         "days": {}, "models": {}, "cost": 0.0, "skills": {}, "skill_days": {}, "tasks": {}, "entry": None, "version": None, "limits": None}
    model, prev_total, reads = None, None, {}
    reads_by_day = {}
    with f.open(encoding="utf-8", errors="replace") as fh:
        for line in fh:
            try:
                j = json.loads(line)
            except Exception:
                continue
            ts = j.get("timestamp")
            t, p = j.get("type"), j.get("payload")
            if not isinstance(p, dict):          # 古い形式（1行目が会話の情報、以降は項目そのもの）
                p, t = j, ("session_meta" if "instructions" in j and "id" in j else j.get("type"))
            if ts:
                s["start"] = s["start"] or ts
                s["end"] = ts
            if t == "session_meta":
                s["id"] = s["id"] or p.get("id")
                s["cwd"] = s["cwd"] or p.get("cwd")
                s["version"] = p.get("cli_version") or s["version"]
                s["entry"] = s["entry"] or p.get("originator") or p.get("source")
                s["start"] = s["start"] or p.get("timestamp")
            elif t == "turn_context":
                model = p.get("model") or model
                s["cwd"] = s["cwd"] or p.get("cwd")
            elif t == "event_msg" and p.get("type") == "user_message":
                txt = _SYS_SPLIT.sub("", _user_text(p)) if s["turns"] == 0 else _user_text(p)
                if not txt.strip() or _SKIP.match(txt):
                    continue
                s["turns"] += 1
                s["first"] = s["first"] or re.sub(r"\s+", " ", txt).strip()[:160]
                for name in re.findall(r"(?<![\w$])\$([\w:.-]+)", txt):
                    if name in skill_names:
                        s["skills"][name] = s["skills"].get(name, 0) + 1
                        day = _jst_day(ts)
                        if day:
                            counts = s["skill_days"].setdefault(day, {})
                            counts[name] = counts.get(name, 0) + 1
                for x in (tid_re.findall(txt) if tid_re else []):
                    s["tasks"][x] = s["tasks"].get(x, 0) + 2
            elif t == "event_msg" and p.get("type") == "agent_message" and tid_re:
                for x in tid_re.findall(str(p.get("message") or "")):
                    s["tasks"][x] = s["tasks"].get(x, 0) + 1
            elif t == "event_msg" and p.get("type") == "token_count":
                info = p.get("info") or {}
                u = info.get("last_token_usage")
                tot = info.get("total_token_usage")
                if not u and tot:            # 差分が無い版: 累計の差をとる
                    u = {k: (tot.get(k) or 0) - ((prev_total or {}).get(k) or 0) for k in tot}
                if tot:
                    if tot == prev_total:    # 同じ累計が続けて出ることがある（数え直さない）
                        u = None
                    prev_total = tot
                if u:
                    inp, cached, out = u.get("input_tokens") or 0, u.get("cached_input_tokens") or 0, u.get("output_tokens") or 0
                    wrote = u.get("cache_write_input_tokens") or 0   # API キーで動かすと出る（入力の内訳）
                    v = [max(inp - cached - wrote, 0), out, cached, wrote]   # Claude と同じ並び: 入力（キャッシュ以外）・出力・キャッシュ読み込み・書き込み
                    s["tok"] = [a + b for a, b in zip(s["tok"], v)]
                    day = _jst_day(ts)
                    if day:
                        s["days"][day] = [a + b for a, b in zip(s["days"].get(day, [0, 0, 0, 0]), v)]
                    m = model or "?"
                    s["models"][m] = s["models"].get(m, 0) + v[0] + v[1]
                    s["mtok"][m] = [a + b for a, b in zip(s["mtok"].get(m, [0, 0, 0, 0]), v)]   # 代金の計算用（モデルごとに単価が違う）
                rl = p.get("rate_limits")
                if isinstance(rl, dict) and (rl.get("primary") or rl.get("secondary")):
                    s["limits"] = {"at": ts, **rl}
            elif t == "response_item" and p.get("type") in ("function_call", "local_shell_call", "custom_tool_call"):
                arg = json.dumps(p.get("arguments") or p.get("action") or p.get("input") or "", ensure_ascii=False)
                for name in set(_SKILL_READ.findall(arg)):
                    reads[name] = reads.get(name, 0) + 1
                    day = _jst_day(ts)
                    if day:
                        counts = reads_by_day.setdefault(day, {})
                        counts[name] = counts.get(name, 0) + 1
    for name, n in reads.items():   # 「$名前」で呼んでから SKILL.md を読むことが多いので、足さずに多いほうをとる
        s["skills"][name] = max(s["skills"].get(name, 0), n)
    for day, daily_reads in reads_by_day.items():
        counts = s["skill_days"].setdefault(day, {})
        for name, n in daily_reads.items():
            counts[name] = max(counts.get(name, 0), n)
    if not s["id"]:
        m = re.search(r"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})", f.name)
        s["id"] = m.group(1) if m else f.stem
    return s


def sessions(cache_file: Path, tid_re, skill_names: set[str], titles: dict[str, str]) -> tuple[list[dict], dict | None]:
    """全部の会話（新しい順）と、最後に見えたプランの使用量。集計はファイルの更新時刻ごとにキャッシュする。"""
    try:
        cache = json.loads(cache_file.read_text(encoding="utf-8"))
    except Exception:
        cache = {}
    sig = (tid_re.pattern if tid_re else "") + "|" + ",".join(sorted(skill_names)) + "|v3"
    if cache.get("_sig") != sig:
        cache = {"_sig": sig}
    root, live, out, limits = codex_home() / "sessions", set(), [], None
    files = list(root.glob("**/rollout-*.jsonl")) + list((codex_home() / "archived_sessions").glob("**/rollout-*.jsonl"))
    for f in files:
        try:
            st = f.stat()
        except OSError:
            continue
        k = str(f)
        live.add(k)
        c = cache.get(k)
        if not c or c.get("m") != st.st_mtime or c.get("z") != st.st_size:
            c = {"m": st.st_mtime, "z": st.st_size, "s": parse(f, tid_re, skill_names)}
            cache[k] = c
        x = dict(c["s"])
        if not x.get("start"):
            continue
        lim = x.pop("limits", None)
        if lim and (not limits or (lim.get("at") or "") > (limits.get("at") or "")):
            limits = lim
        x["title"] = titles.get(x["id"]) or x.get("title")
        x["running"] = False
        x["subagents"] = 0
        out.append(x)
    for k in [k for k in cache if k != "_sig" and k not in live]:
        cache.pop(k)
    if cache_file != Path(os.devnull):
        # AI エージェント画面とチャットが同時に読んでも、途中までの JSON を見せない。
        temp_path = None
        try:
            with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=cache_file.parent, delete=False) as temp:
                temp_path = Path(temp.name)
                json.dump(cache, temp, ensure_ascii=False)
            temp_path.replace(cache_file)
        except OSError:
            if temp_path:
                with contextlib.suppress(OSError):
                    temp_path.unlink(missing_ok=True)
    out.sort(key=lambda o: o["end"] or "", reverse=True)
    return out, limits


def _toml(f: Path) -> dict:
    try:
        import tomllib
        return tomllib.loads(f.read_text(encoding="utf-8")) if f.exists() else {}
    except Exception:
        return {"_error": "読めない"}


def _front(path: Path) -> dict:
    try:
        import yaml
        m = re.match(r"^---\n(.*?)\n---", path.read_text(encoding="utf-8"), re.S)
        return (yaml.safe_load(m.group(1)) or {}) if m else {}
    except Exception:
        return {}


def skill_dirs(scopes: list[tuple[str, Path, str | None]]) -> list[tuple[str, Path, str | None]]:
    """スキルを探す場所（場所の名前・フォルダ・大枠）。"""
    home = Path.home()
    out = [("ユーザー共通（全プロジェクト）", home / ".agents" / "skills", None), ("ユーザー共通（全プロジェクト）", codex_home() / "skills", None)]
    out += [(label, base / ".agents" / "skills", pid) for label, base, pid in scopes]
    return out


def harness(scopes: list[tuple[str, Path, str | None]], sess: list[dict], ws: Path) -> dict:
    """スキルと、ハーネス（AGENTS.md・config.toml の承認とサンドボックス・MCP）を場所ごとに。秘密の値は返さない。"""
    used = {}
    for o in sess:
        for k, v in o["skills"].items():
            u = used.setdefault(k, {"n": 0, "last": None})
            u["n"] += v
            u["last"] = max(filter(None, [u["last"], o["end"]]), default=None)
    skills, seen = [], {}
    for label, d, pid in skill_dirs(scopes):
        for sk in sorted(d.glob("*/SKILL.md")) if d.exists() else []:
            real = str(sk.resolve())
            if real in seen:          # ワークスペースの .agents/skills は本体へのリンク。同じものは1つに（ワークスペース側で出す）
                if d.parent.parent.resolve() == ws.resolve():
                    seen[real].update({"scope": label, "project": pid})
                continue
            fm = _front(sk)
            name = str(fm.get("name") or sk.parent.name)
            u = used.get(name) or used.get(sk.parent.name) or {}
            last = None
            if u.get("last"):
                last = (dt.datetime.fromisoformat(u["last"].replace("Z", "+00:00")) + dt.timedelta(hours=9)).replace(tzinfo=None).isoformat(timespec="minutes")
            x = {"name": name, "description": str(fm.get("description") or "")[:400], "scope": label, "path": str(sk), "count": u.get("n", 0),
                 "last": last, "project": pid, "mtime": dt.datetime.fromtimestamp(sk.stat().st_mtime).isoformat(timespec="minutes"), "real": real}
            seen[real] = x
            skills.append(x)
    out = []
    user_conf = _toml(codex_home() / "config.toml")
    for label, base, pid in [("ユーザー共通（全プロジェクト）", codex_home(), None)] + scopes:
        user = base == codex_home()
        rf = base / "AGENTS.md"
        rules = {"path": str(rf), "exists": rf.exists()}
        if rf.exists():
            t = rf.read_text(encoding="utf-8", errors="replace")
            rules.update(lines=t.count("\n") + 1, mtime=dt.datetime.fromtimestamp(rf.stat().st_mtime).isoformat(timespec="minutes"))
            rules["private_rule"] = "private.yaml" in t  # 自分用・秘密のファイルを扱わない指示が文にあるか（設定では止められない）
        conf = user_conf if user else _toml(base / ".codex" / "config.toml")
        if not user:   # config.toml の [projects."<パス>"] に書いた設定（信頼レベルなど）
            conf = {**((user_conf.get("projects") or {}).get(str(base)) or {}), **conf}
        misc = {k: conf[k] for k in ("model", "model_reasoning_effort", "approval_policy", "sandbox_mode", "trust_level", "profile") if isinstance(conf.get(k), (str, int, float, bool))}
        mcp = [{"name": n, "from": "config.toml"} for n in (conf.get("mcp_servers") or {})]
        n_sk = sum(1 for x in skills if x["scope"] == label)
        warn = []
        if not rules["exists"] and not user:
            warn.append("AGENTS.md がない（作業ルールが Codex に伝わらない。setup.py --link で作れます）")
        if conf.get("sandbox_mode") == "danger-full-access":
            warn.append("サンドボックスを外している（sandbox_mode = danger-full-access）")
        if conf.get("_error"):
            warn.append("config.toml を読めない")
        out.append({"label": label, "path": str(base), "project": pid, "user": user, "claude_md": rules, "settings": ["config.toml"] if conf else [],
                    "perms": {"allow": [], "deny": [], "ask": []}, "hooks": [], "misc": misc, "mcp": mcp, "memory": [], "memory_dir": None,
                    "agents": [], "skills": n_sk, "warn": warn})
    return {"skills": skills, "scopes": out}


def read_usage(scopes: list[tuple[str, Path, str | None]], cache_file: Path, tid_re, titles: dict[str, str],
               home: Path | None = None) -> tuple[list[dict], dict | None]:
    token = _HOME.set(home) if home is not None else None
    try:
        names = set()
        for _, d, _ in skill_dirs(scopes):
            names |= {p.parent.name for p in d.glob("*/SKILL.md")} if d.exists() else set()
        return sessions(cache_file, tid_re, names, titles)
    finally:
        if token is not None:
            _HOME.reset(token)


def overview(scopes: list[tuple[str, Path, str | None]], ws: Path, cache_file: Path, tid_re, titles: dict[str, str], home: Path | None = None) -> dict:
    """home を渡すと、その設定フォルダ（Bridge AI の ~/.local/share/bridge/codex-api など）を集計する。"""
    tok = _HOME.set(home) if home else None
    try:
        return _overview(scopes, ws, cache_file, tid_re, titles)
    finally:
        if tok:
            _HOME.reset(tok)


def _overview(scopes: list[tuple[str, Path, str | None]], ws: Path, cache_file: Path, tid_re, titles: dict[str, str]) -> dict:
    ss, limits = read_usage(scopes, cache_file, tid_re, titles)
    by_task = {}
    for o in ss:
        for k, v in o["tasks"].items():
            if v >= 2:
                by_task.setdefault(k, []).append(o["id"])
    return {"agent": "codex", "generated_at": dt.datetime.now().isoformat(timespec="seconds"), "sessions": ss, "by_task": by_task,
            "limits": limits, "notes": NOTES, "home": str(codex_home()), **harness(scopes, ss, ws)}


if __name__ == "__main__":
    import sys
    o = overview([], Path.cwd(), Path(os.devnull), None, {})
    print(f"会話 {len(o['sessions'])}件・スキル {len(o['skills'])}個・使用量 {'あり' if o['limits'] else 'なし'}", file=sys.stderr)
