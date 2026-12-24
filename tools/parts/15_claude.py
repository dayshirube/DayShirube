# tasks.py の一部: AI エージェントタブ（Claude Code・Codex の使用量・セッション・スキル・ハーネス・はじめに）。
#
# 単独では動かない。tasks.py が番号の順に、tasks.py と同じ名前空間に読み込む（どのファイルの関数・定数も、ほかのファイルからそのまま使える）。
# 新しい機能は、合うファイルに足すか、番号を付けた新しいファイルを足す（docs/code-structure.md）。
from __future__ import annotations

import threading
import time

# ---------- Claude Code の管理（使用量・セッション・スキル・ハーネス）。~/.claude の記録をローカルで読むだけ ----------
CLAUDE_HOME = Path.home() / ".claude"
CLAUDE_CACHE = DATA / "claude_cache.json"  # 生成物（.gitignore）。会話ログの集計をファイルの更新時刻ごとにキャッシュ
_CL_SKIP_PROMPT = re.compile(r"^\s*(<|Caveat:|\[Request interrupted)")


def _task_id_re():
    pre = sorted({str(pr.get("prefix")) for pr in load_projects() if pr.get("prefix")}, key=len, reverse=True)
    return re.compile(r"\b(?:%s)-\d+\b" % "|".join(map(re.escape, pre))) if pre else None


def _cl_text(content) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(c.get("text", "") for c in content if isinstance(c, dict) and c.get("type") == "text")
    return ""


def _cl_parse(f: Path, tid_re) -> dict:
    """会話ログ1本（.jsonl）を集計する"""
    import json
    from codex_stats import _jst_day
    s = {"title": None, "first": None, "cwd": None, "start": None, "end": None, "turns": 0, "tok": [0, 0, 0, 0],
         "days": {}, "models": {}, "cost": 0.0, "skills": {}, "skill_days": {}, "tasks": {}, "entry": None, "version": None, "edits": {}}
    seen = set()

    def count_skill(name, ts):
        s["skills"][name] = s["skills"].get(name, 0) + 1
        day = _jst_day(ts)
        if day:
            counts = s["skill_days"].setdefault(day, {})
            counts[name] = counts.get(name, 0) + 1

    with f.open(encoding="utf-8", errors="replace") as fh:
        for line in fh:
            try:
                j = json.loads(line)
            except Exception:
                continue
            t, ts = j.get("type"), j.get("timestamp")
            if ts:
                s["start"] = s["start"] or ts
                s["end"] = ts
            s["cwd"] = s["cwd"] or j.get("cwd")
            s["entry"] = s["entry"] or j.get("entrypoint")
            s["version"] = j.get("version") or s["version"]
            if t in ("custom-title", "agent-name"):
                s["title"] = j.get("customTitle") or j.get("agentName") or s["title"]
            elif t == "cost-state":
                s["cost"] = max(s["cost"], float(j.get("totalCostUSD") or 0))
            elif t == "user" and not j.get("isSidechain") and not j.get("isMeta"):
                txt = _cl_text((j.get("message") or {}).get("content"))
                for cmd in re.findall(r"<command-name>/?([\w:.-]+)</command-name>", txt):
                    count_skill(cmd, ts)
                if txt and not _CL_SKIP_PROMPT.match(txt):
                    s["turns"] += 1
                    s["first"] = s["first"] or re.sub(r"\s+", " ", txt).strip()[:160]
                    for x in (tid_re.findall(txt) if tid_re else []):
                        s["tasks"][x] = s["tasks"].get(x, 0) + 2  # 本人の依頼に出た ID は重く数える
            elif t == "assistant":
                m = j.get("message") or {}
                for c in m.get("content") or []:
                    if isinstance(c, dict) and c.get("type") == "tool_use" and c.get("name") in ("Edit", "Write", "MultiEdit", "NotebookEdit"):
                        p = str((c.get("input") or {}).get("file_path") or (c.get("input") or {}).get("notebook_path") or "")
                        if p:   # この会話で AI が直したファイル（回数。失敗した呼び出しも数える。画面の「AI の編集」の入口）
                            p = p if p.startswith("/") else str(Path(s["cwd"] or "/") / p)
                            s["edits"][p] = s["edits"].get(p, 0) + 1
                    if isinstance(c, dict) and c.get("type") == "tool_use" and c.get("name") == "Skill":
                        k = str((c.get("input") or {}).get("skill") or "")
                        if k:
                            count_skill(k, ts)
                    elif isinstance(c, dict) and c.get("type") == "text" and tid_re:
                        for x in tid_re.findall(c.get("text", "")):
                            s["tasks"][x] = s["tasks"].get(x, 0) + 1
                u = m.get("usage")
                key = (m.get("id"), j.get("requestId"))
                if u and key not in seen:
                    seen.add(key)
                    v = [u.get("input_tokens") or 0, u.get("output_tokens") or 0, u.get("cache_read_input_tokens") or 0, u.get("cache_creation_input_tokens") or 0]
                    s["tok"] = [a + b for a, b in zip(s["tok"], v)]
                    day = (ts or "")[:10]
                    if day:
                        # UTC → 日本時間の日付
                        try:
                            day = (dt.datetime.fromisoformat(ts.replace("Z", "+00:00")) + dt.timedelta(hours=9)).date().isoformat()
                        except Exception:
                            pass
                        d = s["days"].setdefault(day, [0, 0, 0, 0])
                        s["days"][day] = [a + b for a, b in zip(d, v)]
                    mdl = m.get("model") or "?"
                    s["models"][mdl] = s["models"].get(mdl, 0) + v[0] + v[1] + v[3]
    return s


# A page reload can start a second scan while the first is still building the cache.
_CL_CACHE_LOCKS = {}


def claude_sessions(home: Path | None = None, cache_file: Path | None = None) -> list[dict]:
    """Serialize cache refreshes for the same account, including the initial read."""
    cache_path = cache_file or CLAUDE_CACHE
    with _CL_CACHE_LOCKS.setdefault(cache_path, threading.Lock()):
        return _cl_read_sessions(home or CLAUDE_HOME, cache_path)


class _ClScan:
    """One refresh of the history cache. A list can show what it has read so far."""

    def __init__(self):
        self.done = threading.Event()
        self.files, self.cache = [], {}
        self.unread = False   # true while some transcript has never been read
        self.rows, self.error = [], None


_CL_SCANS = {}
_CL_SCANS_LOCK = threading.Lock()


def claude_sessions_ready(wait: float = 0.3, home: Path | None = None, cache_file: Path | None = None) -> tuple[list[dict], bool]:
    """Sessions for a list that must not keep the screen waiting: (rows, still reading).

    The first read of a long history takes tens of seconds. After `wait` this returns the newest
    conversations read so far, and the rest is read in the background. Once cached, it returns everything."""
    home, cache_path = home or CLAUDE_HOME, cache_file or CLAUDE_CACHE
    deadline = time.monotonic() + wait

    def run(scan):
        try:
            with _CL_CACHE_LOCKS.setdefault(cache_path, threading.Lock()):
                scan.rows = _cl_read_sessions(home, cache_path, scan)
        except Exception as exc:
            scan.error = exc
        finally:
            with _CL_SCANS_LOCK:
                _CL_SCANS.pop(cache_path, None)
            scan.done.set()

    while True:
        with _CL_SCANS_LOCK:
            scan = _CL_SCANS.get(cache_path)
            mine = scan is None
            if mine:
                scan = _CL_SCANS[cache_path] = _ClScan()
                threading.Thread(target=run, args=(scan,), name="claude-history", daemon=True).start()
        while not scan.done.wait(0.05):
            if scan.unread and time.monotonic() >= deadline:
                return _cl_merge(home, scan.files, dict(scan.cache)), True
        if mine:   # a scan that another request started may miss the latest messages, so read again
            if scan.error:
                raise scan.error
            return scan.rows, False


def _cl_read_sessions(home: Path, cache_path: Path, scan: _ClScan | None = None) -> list[dict]:
    """Aggregate conversations across projects, including each session's subagents."""
    import json
    scan = scan or _ClScan()
    try:
        cache = json.loads(cache_path.read_text(encoding="utf-8"))
    except Exception:
        cache = {}
    tid_re = _task_id_re()
    sig = "v3|" + (tid_re.pattern if tid_re else "")
    reset = cache.get("_sig") != sig
    if reset:
        cache = {"_sig": sig}
    scan.cache = cache
    files = [(f, f.stat()) for f in (home / "projects").glob("*/**/*.jsonl")]
    scan.files = [f for f, _ in files]
    stale = [(f, st) for f, st in files if (c := cache.get(str(f))) is None or c.get("m") != st.st_mtime or c.get("z") != st.st_size]
    stale.sort(key=lambda x: x[1].st_mtime, reverse=True)   # the conversations people look for first

    def save():   # replace the file in one step: quitting halfway must not break it
        part = cache_path.with_suffix(".part")
        try:
            part.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")
            part.replace(cache_path)
        except Exception:
            part.unlink(missing_ok=True)

    unread = sum(str(f) not in cache for f, _ in stale)
    saved = time.monotonic()
    scan.unread = unread > 0
    for f, st in stale:
        unread -= str(f) not in cache
        cache[str(f)] = {"m": st.st_mtime, "z": st.st_size, "s": _cl_parse(f, tid_re)}
        scan.unread = unread > 0
        if time.monotonic() - saved >= 3:   # the first read takes long: continue from here after a restart
            save()
            saved = time.monotonic()
    live = {str(f) for f in scan.files}
    removed = [k for k in cache if k != "_sig" and k not in live]
    for k in removed:
        cache.pop(k)
    if reset or stale or removed:
        save()
    return _cl_merge(home, scan.files, cache)


def _cl_merge(home: Path, files: list[Path], cache: dict) -> list[dict]:
    """Session rows from the transcripts read so far."""
    out, root = {}, home / "projects"
    for f in files:
        c = cache.get(str(f))
        if not c:
            continue
        rel = f.relative_to(root).parts
        sid = rel[1].removesuffix(".jsonl")
        x = c["s"]
        o = out.setdefault(sid, {"id": sid, "slug": rel[0], "title": None, "first": None, "cwd": None, "start": None, "end": None, "turns": 0,
                                 "tok": [0, 0, 0, 0], "days": {}, "models": {}, "cost": 0.0, "skills": {}, "skill_days": {}, "tasks": {}, "entry": None, "subagents": 0, "edits": {}})
        sub = len(rel) > 2
        o["subagents"] += 1 if sub else 0
        for key in ("title", "first", "cwd", "entry"):
            if not sub and x.get(key):
                o[key] = x[key]
        o["start"] = min(filter(None, [o["start"], x["start"]]), default=None)
        o["end"] = max(filter(None, [o["end"], x["end"]]), default=None)
        o["turns"] += 0 if sub else x["turns"]
        o["tok"] = [a + b for a, b in zip(o["tok"], x["tok"])]
        o["cost"] += x["cost"] if not sub else 0
        for d, v in x["days"].items():
            o["days"][d] = [a + b for a, b in zip(o["days"].get(d, [0, 0, 0, 0]), v)]
        for dct in ("models", "skills", "tasks", "edits"):
            for kk, vv in x[dct].items():
                o[dct][kk] = o[dct].get(kk, 0) + vv
        for day, counts in x["skill_days"].items():
            merged = o["skill_days"].setdefault(day, {})
            for name, n in counts.items():
                merged[name] = merged.get(name, 0) + n
    for o in out.values():
        o.setdefault("edits", {})
    running = claude_running(home)
    res = []
    for o in out.values():
        if not o["start"]:
            continue
        o["running"] = o["id"] in running
        o["cwd"] = o["cwd"] or (running.get(o["id"]) or {}).get("cwd")
        res.append(o)
    res.sort(key=lambda o: o["end"] or "", reverse=True)
    return res


def claude_running(home: Path | None = None) -> dict[str, dict]:
    """Conversations open in the desktop app or the CLI (sessions/<pid>.json with a live process), by session id."""
    import json
    running = {}
    for f in ((home or CLAUDE_HOME) / "sessions").glob("*.json"):
        try:
            r = json.loads(f.read_text(encoding="utf-8"))
        except Exception:
            continue
        if r.get("pid") and r.get("sessionId") and Path(f"/proc/{r['pid']}").exists():
            running[r["sessionId"]] = r
    return running


def _front(path: Path) -> dict:
    try:
        m = re.match(r"^---\n(.*?)\n---", path.read_text(encoding="utf-8"), re.S)
        return (yaml.safe_load(m.group(1)) or {}) if m else {}
    except Exception:
        return {}


def _claude_json() -> dict:
    import json
    try:
        return json.loads((Path.home() / ".claude.json").read_text(encoding="utf-8"))
    except Exception:
        return {}


def agent_scopes() -> list[tuple[str, Path, str | None]]:
    """ハーネスを見る場所: 作業フォルダ（資料庫は除く）とワークスペース。（名前・フォルダ・大枠）"""
    out = []
    for f in work_folders():
        pth = Path(f["path"])
        if pth.exists():
            out.append((pth.name, pth, f.get("project")))
    if ROOT.resolve() not in [x[1].resolve() for x in out]:
        out.append(("ワークスペース", ROOT, None))
    return out


def installed_skill_path(raw: str) -> Path | None:
    """一覧に使うディレクトリ直下の手順書だけを、資料の読み取り用に解決する。"""
    path = Path(raw)
    if path.name != "SKILL.md" or not path.is_absolute() or ".." in path.parts:
        return None
    import agents, agy_stats, codex_stats
    scopes = agent_scopes()
    dirs = {directory for _, directory, _ in codex_stats.skill_dirs(scopes)}
    dirs.update(base / ".claude" / "skills" for _, base, _ in scopes)
    dirs.update((CLAUDE_HOME / "skills", agents.CodexAPI.home() / "skills",
                 Path.home() / ".gemini" / "skills", agy_stats.agy_home() / "skills"))
    if path.parent.parent not in dirs or not path.is_file():
        return None
    real = path.resolve()
    return real if real.name == "SKILL.md" else None


def claude_harness(sessions: list[dict]) -> dict:
    """スキルと、ハーネス（CLAUDE.md・設定・許可・フック・MCP・記憶・エージェント）を、場所（スコープ）ごとに集める。秘密の値は返さない"""
    import json
    cj = _claude_json()
    usage = cj.get("skillUsage") or {}
    used = {}
    for o in sessions:
        for k, v in o["skills"].items():
            u = used.setdefault(k.split(":")[-1], {"n": 0, "last": None})
            u["n"] += v
            u["last"] = max(filter(None, [u["last"], o["end"]]), default=None)
    scopes = [("ユーザー共通（全プロジェクト）", CLAUDE_HOME, None)] + agent_scopes()
    skills, out = [], []
    for label, base, pid in scopes:
        user = base == CLAUDE_HOME
        cl = base / "CLAUDE.md"
        cmd = {"path": str(cl), "exists": cl.exists()}
        if cl.exists():
            t = cl.read_text(encoding="utf-8", errors="replace")
            cmd.update(lines=t.count("\n") + 1, mtime=dt.datetime.fromtimestamp(cl.stat().st_mtime).isoformat(timespec="minutes"))
        rdir = (base if user else base / ".claude") / "rules"
        cmd["extra"] = sorted(p.name for p in rdir.glob("*.md")) if rdir.exists() else []  # .claude/rules/ も自動で読まれる
        sett = {}
        for name in ("settings.json", "settings.local.json"):
            sp = (base if user else base / ".claude") / name
            if sp.exists():
                try:
                    sett[name] = json.loads(sp.read_text(encoding="utf-8"))
                except Exception:
                    sett[name] = {"_error": "読めない"}
        perms = {"allow": [], "deny": [], "ask": []}
        hooks, misc = [], {}
        for name, d in sett.items():
            pm = d.get("permissions") or {}
            for k in perms:
                perms[k] += [{"rule": r, "file": name} for r in pm.get(k) or []]
            for ev, arr in (d.get("hooks") or {}).items():
                for h in arr or []:
                    for hh in h.get("hooks") or []:
                        hooks.append({"event": ev, "matcher": h.get("matcher") or "", "command": str(hh.get("command") or hh.get("type"))[:200], "file": name})
            for k in ("model", "effortLevel", "defaultMode"):
                if d.get(k) or pm.get(k):
                    misc[k] = d.get(k) or pm.get(k)
        mcp = []
        if user:
            mcp += [{"name": n, "from": "~/.claude.json"} for n in (cj.get("mcpServers") or {})]
        else:
            pj = (cj.get("projects") or {}).get(str(base)) or {}
            mcp += [{"name": n, "from": "~/.claude.json"} for n in (pj.get("mcpServers") or {})]
            mj = base / ".mcp.json"
            if mj.exists():
                try:
                    mcp += [{"name": n, "from": ".mcp.json"} for n in (json.loads(mj.read_text(encoding="utf-8")).get("mcpServers") or {})]
                except Exception:
                    pass
        slug = re.sub(r"[^\w]", "-", str(base))
        memdir = CLAUDE_HOME / "projects" / slug / "memory"
        mem = sorted(p.name for p in memdir.glob("*.md")) if memdir.exists() and not user else []
        sdir = (base if user else base / ".claude") / "skills"
        agents = sorted(p.stem for p in ((base if user else base / ".claude") / "agents").glob("*.md"))
        nsk = 0
        for sk in sorted(sdir.glob("*/SKILL.md")) if sdir.exists() else []:
            real = str(sk.resolve())  # ワークスペースの .claude/skills は本体へのリンク。同じスキルは1つにまとめ、ワークスペースの側で出す
            dup = next((x for x in skills if x.get("real") == real), None)
            nsk += 1  # 一覧では1つにまとめても、この場所で使える数には入れる
            if dup:
                if base.resolve() == ROOT.resolve():
                    dup.update({"scope": label, "project": pid})
                continue
            fm = _front(sk)
            name = str(fm.get("name") or sk.parent.name)
            u1, u2 = usage.get(name) or {}, used.get(name) or {}
            last = None
            if u1.get("lastUsedAt"):
                last = dt.datetime.fromtimestamp(u1["lastUsedAt"] / 1000).isoformat(timespec="minutes")
            if u2.get("last"):
                l2 = (dt.datetime.fromisoformat(u2["last"].replace("Z", "+00:00")) + dt.timedelta(hours=9)).replace(tzinfo=None).isoformat(timespec="minutes")
                last = max(filter(None, [last, l2]))
            skills.append({"name": name, "description": str(fm.get("description") or "")[:400], "scope": label, "path": str(sk),
                           "count": max(int(u1.get("usageCount") or 0), u2.get("n", 0)), "last": last, "project": pid,
                           "mtime": dt.datetime.fromtimestamp(sk.stat().st_mtime).isoformat(timespec="minutes"), "real": real})
        warn = []
        if not cmd["exists"] and not user:
            warn.append("CLAUDE.md がない（作業ルールが伝わらない）")
        for r in perms["allow"]:
            if re.fullmatch(r"Bash(\(\*\))?|Bash\(\*:?\*?\)", r["rule"]):
                warn.append(f"Bash をすべて許可している（{r['rule']}）")
        out.append({"label": label, "path": str(base), "project": pid, "user": user, "claude_md": cmd, "settings": list(sett),
                    "perms": perms, "hooks": hooks, "misc": misc, "mcp": mcp, "memory": mem, "memory_dir": str(memdir) if mem else None,
                    "agents": agents, "skills": nsk, "warn": warn})
    return {"skills": skills, "scopes": out}


def managed_codex_accounts():
    import codex_accounts
    return [codex_accounts.ManagedCodex(row) for row in codex_accounts.list_accounts(GEN)]


def claude_sessions_all() -> list[dict]:
    """既定（~/.claude）と、追加した Claude Code 接続の会話を合わせて新しい順に。"""
    out = claude_sessions()
    for acc in managed_claude_accounts():
        out += [{**o, "agent": acc.id} for o in claude_sessions(acc.home, GEN / f"{acc.id}_cache.json")]
    return sorted(out, key=lambda o: o["end"] or "", reverse=True)


def activity_accounts() -> list[tuple[str, Path, str]]:
    """実績の列で読む、追加した接続（Claude Code・Codex）の設定フォルダ。"""
    return [*(("claude", a.home, a.id) for a in managed_claude_accounts()),
            *(("codex", a.home, a.id) for a in managed_codex_accounts())]


def managed_claude_accounts():
    import claude_accounts
    return [claude_accounts.ManagedClaude(row) for row in claude_accounts.list_accounts(GEN)]


def claude_account(agent):
    """追加した Claude Code 接続（tools/claude_accounts.py）。既定の claude や他の AI なら None。"""
    import claude_accounts
    return claude_accounts.find(GEN, agent)


def is_claude_agent(agent) -> bool:
    """既定の Claude Code か、追加した Claude Code 接続（登録済み）か。"""
    return agent == "claude" or claude_account(agent) is not None


def claude_home_of(agent) -> Path:
    account = claude_account(agent)
    return account.home if account else CLAUDE_HOME


def chat_account_adapters():
    """登録された接続のうち、共通チャットの実行インターフェースを持つもの。"""
    import agents
    from agent_accounts import stores
    return [account for store in stores().values() if store.kind != "claude"
            for account in store.accounts(GEN) if isinstance(account, agents.Agent)]


def chat_agent_adapter(agent):
    import agents
    from agent_accounts import stores
    if not isinstance(agent, str):
        return None
    if agent in agents.AGENTS:
        return agents.AGENTS[agent]
    for store in stores().values():
        if store.kind != "claude" and store.owns(agent):
            return store.find(GEN, agent)
    return None


def agent_tabs() -> list[dict]:
    """AI エージェントタブで切り替えられる AI（記録か CLI がある AI）。"""
    import agents, agy_stats, codex_setup, codex_stats
    from antigravity_accounts import STORE
    from bridge_ai import personal_key
    return [{"id": "claude", "label": "Claude Code", "ok": CLAUDE_HOME.exists() or bool(_claude_bin())},
            *({"id": a.id, "label": a.label, "ok": True, "claude_account": a.name} for a in managed_claude_accounts()),
            {"id": "codex", "label": "Codex", "ok": codex_stats.codex_home().exists() or bool(codex_setup.find_bin())},
            *({"id": a.id, "label": a.label, "ok": True, "codex_account": a.name} for a in managed_codex_accounts()),
            {"id": "codex-api", "label": "DayShirube AI", "ok": bridge_ai_enabled() and (bool(personal_key(ROOT)) or (agents.CodexAPI.home() / "auth.json").exists()
                                                                                      or (GEN / "oneshot_usage.jsonl").is_file())},
            {"id": "antigravity", "label": "Antigravity", "ok": agy_stats.agy_home().exists() or bool(agy_stats.find_bin())},
            *({"id": account.id, "label": account.label, "ok": True, "account": account.name, "account_provider": STORE.kind}
              for account in STORE.accounts(GEN))]


def settings_overview() -> dict:
    """設定画面の「AI とデータ」（tools/settings.py）。今月の代金は DayShirube AI の記録から（使っているときだけ）。"""
    import settings, bridge_ai_quota
    prof = load_profile() if (DATA / "profile.yaml").exists() else {}
    usage = None
    if bridge_ai_enabled(prof):
        prices = ((prof.get("agents") or {}).get("codex-api") or {}).get("prices")
        try:
            usage = bridge_ai_quota.monthly_usage(ROOT, prices)
        except (OSError, ValueError):
            pass
    try:
        import google_calendar
        gcal_on = google_calendar.credentials_path(GEN).is_file()   # 認証情報があれば設定の「連携」に表示する
        gcal = google_calendar.write_status(GEN) if gcal_on else []
    except Exception as ex:   # 認証が無い・つながらないときも画面は出す
        gcal_on, gcal = True, [{"writable": False, "error": str(ex)}]
    prefs = settings.prefs_overview(prof, notify_status(), gcal, gcal_on)
    try:
        gcal_target = int((prof.get("preferences") or {}).get("gcal_push_account", 1))
    except (TypeError, ValueError):
        gcal_target = None
    prefs.update(gcal_accounts=[row for row in gcal if row.get("index", 0) > 0], gcal_target=gcal_target)
    rows = chat_agents()
    return {"profile": {**settings.profile_overview(prof, load_people_doc().get("me") or {}), "public_holidays": public_holidays_on(prof)},
            "prefs": prefs,
            "ai": settings.ai_overview(ROOT, prof, rows[0], usage),
            "chat": {"agents": rows, "max_running_options": settings.CHAT_RUNNING_CHOICES}}


def bridge_api_overview() -> dict:
    """DayShirube AI（OpenAI の API キーで動かす Codex）の集計。会話ごとに、モデル別の単価で代金の目安を出す。"""
    import agents, codex_api, codex_stats
    titles = {x["id"]: x.get("title") for x in _json_load(CHAT_SESSIONS, []) if x.get("agent") == "codex-api" and x.get("title")}
    GEN.mkdir(exist_ok=True)
    o = codex_stats.overview(agent_scopes(), ROOT, GEN / "codex_api_cache.json", _task_id_re(), titles, home=agents.CodexAPI.home())
    prices = ((load_profile().get("agents") or {}).get("codex-api") or {}).get("prices") if (DATA / "profile.yaml").exists() else None
    import oneshot
    o["sessions"] = sorted(o["sessions"] + oneshot.sessions(GEN, ROOT), key=lambda x: x.get("end") or "", reverse=True)   # 1回で済ませる試作も混ぜて比べる
    unknown = set()
    for s in o["sessions"]:
        if "oneshot" in s:
            continue
        s["turns"] = s["turns"] or 1   # 画面からの1回の実行（codex exec）は発言の数え方に乗らない
        s["cost"], u = codex_api.cost(s.get("mtok") or {}, prices)
        unknown |= set(u)
    notes = ["この PC の個人 API キーで動いた会話と、1回で済む AI 処理を集計します。"]
    if unknown:
        notes.append(f"単価の分からないモデルは代金に入れていません: {', '.join(sorted(unknown))}（profile.yaml の agents.codex-api.prices で足せます）")
    return {**o, "agent": "codex-api", "limits": None, "notes": notes, "tabs": agent_tabs()}


def antigravity_overview(agent="antigravity") -> dict:
    import agy_stats
    from antigravity_accounts import STORE
    rows = _json_load(CHAT_SESSIONS, [])
    owners = {row["id"]: row.get("agent") for row in rows if STORE.owns(row.get("agent"))}
    if agent != "antigravity" and not STORE.find(GEN, agent):
        raise ValueError("Antigravity 接続が見つかりません")
    titles = {row["id"]: row["title"] for row in rows if row.get("agent") == agent and row.get("title")}
    GEN.mkdir(exist_ok=True)
    overview = agy_stats.overview(agent_scopes(), ROOT, GEN, _task_id_re(), titles,
                                  include=lambda sid: owners.get(sid, "antigravity") == agent)
    return {**overview, "agent": agent, "tabs": agent_tabs()}


_CODEX_BILLING = {}


def codex_billing(agent: str = "codex") -> str | None:
    """Codex のログインが ChatGPT のプラン（subscription）か API キー（api）か。codex login status を10分だけ覚えておく。"""
    import time
    cached = _CODEX_BILLING.get(agent)
    if cached and time.monotonic() - cached[0] < 600:
        return cached[1]
    import codex_accounts, codex_connection, codex_setup
    exe = codex_setup.find_bin()
    account = chat_agent_adapter(agent)
    if isinstance(account, codex_accounts.ManagedCodex):
        v = codex_connection.billing(exe, Path.home(), env=account.process_env(), options=codex_accounts.AUTH_FILE) if exe else None
    else:
        v = codex_connection.billing(exe, Path.home()) if exe else None
    if v:
        _CODEX_BILLING[agent] = (time.monotonic(), v)
    return v


def codex_overview(agent: str = "codex") -> dict:
    import codex_stats
    account = chat_agent_adapter(agent) if agent != "codex" else None
    titles = {x["id"]: x.get("title") for x in _json_load(CHAT_SESSIONS, []) if x.get("agent") == agent and x.get("title")}
    GEN.mkdir(exist_ok=True)
    cache = GEN / ("codex_cache.json" if account is None else f"{account.id}_cache.json")
    o = codex_stats.overview(agent_scopes(), ROOT, cache, _task_id_re(), titles, home=account.home if account else None)
    o["agent"] = agent
    o["billing"] = codex_billing(agent)
    if account:
        o["notes"] = o["notes"][1:]
    if o["billing"] == "api":   # API キー（従量課金）: プランの枠は無いので、単価で代金の目安を出す
        import codex_api
        prices = ((load_profile().get("agents") or {}).get("codex-api") or {}).get("prices") if (DATA / "profile.yaml").exists() else None
        for s in o["sessions"]:
            s["cost"], _ = codex_api.cost(s.get("mtok") or {}, prices)
        o["limits"] = None
    return {**o, "tabs": agent_tabs()}


def codex_usage_limits(agent: str = "codex") -> dict | None:
    import codex_accounts, codex_stats
    account = chat_agent_adapter(agent) if agent != "codex" else None
    if agent != "codex" and not isinstance(account, codex_accounts.ManagedCodex):
        raise ValueError("Codex 接続が見つかりません")
    if codex_billing(agent) == "api":
        return {"billing": "api"}
    GEN.mkdir(exist_ok=True)
    cache = GEN / ("codex_cache.json" if account is None else f"{account.id}_cache.json")
    _, limits = codex_stats.read_usage(agent_scopes(), cache, _task_id_re(), {}, home=account.home if account else None)
    return limits


def codex_plan(agent: str) -> dict:
    billing = codex_billing(agent)
    limits = codex_usage_limits(agent) if billing == "subscription" else None
    return {"billing": billing, "plan_type": (limits or {}).get("plan_type")}


def registered_chat_folder(project: str, folder: str) -> Path:
    if not any(f.get("project") == project and f.get("path") == folder for f in work_folders()):
        raise ValueError("作業先が見つかりません。選び直してください。")
    return chat_place_dir(folder)


def codex_folder_settings(project: str, session: str | None = None, folder: str = "") -> dict:
    import codex_connection
    import codex_setup
    try:
        cwd = registered_chat_folder(project, folder) if folder and not session else _chat_cwd(project, session)
    except ValueError as ex:
        return {"folder_error": str(ex), "models": []}
    executable = codex_setup.find_bin()
    auth = codex_connection.login_state(executable, cwd) if executable else "unavailable"
    model, choices = None, []
    if executable and auth != "signed_out":
        model, choices = codex_connection.model_settings(executable, cwd)
    return {"cwd": str(cwd), "auth": auth, "model": model, "models": choices}


def codex_test_folder(project: str, folder: str = "") -> dict:
    import codex_connection
    import codex_setup
    cwd = registered_chat_folder(project, folder) if folder else _chat_cwd(project, None)
    executable = codex_setup.find_bin()
    if not executable:
        raise ValueError("先に Codex CLI をセットアップしてください。")
    codex_connection.test_connection(executable, cwd, workspace=ROOT if sys.platform == "darwin" else None)
    return {"cwd": str(cwd)}


def _cli_setup_details(command: str, exe: str | None, install_url: str, *login_args: str) -> dict:
    import shlex

    from agent_login import terminal_kind

    terminal = terminal_kind()
    # Use the same executable as DayShirube, even if the terminal has a different PATH.
    shell_command = shlex.quote(exe or command)
    if terminal == "powershell" and exe:
        shell_command = "& '" + exe.replace("'", "''") + "'"
    return {"verify_cmd": f"{shell_command} --version", "terminal": terminal,
            "install_url": install_url, "login_cmd": " ".join([shell_command, *login_args])}


def agent_setup(agent: str) -> dict:
    """AI の接続の確認（設定 → AI の引き出し。app/js/features/agent-setup.js）: CLI の場所・版・ログイン・既定のモデル・入れ方。"""
    if agent == "codex-api":
        import codex_api
        return {"agent": "codex-api", **codex_api.status_dict(), "managed": False, "doc": "docs/agents.md",
                "install": "API キーをメモ帳に貼って保管し、python3 tools/codex_api.py login", "login_cmd": "python3 tools/codex_api.py login"}
    if agent == "antigravity":
        import agy_stats
        s = agy_stats.status()
        return {"agent": "antigravity", **s, "managed": False, "doc": "docs/agents.md",
                **_cli_setup_details("agy", s["path"], "https://antigravity.google/docs/cli/tutorial")}
    if agent == "codex":
        import codex_setup
        import shlex

        s = codex_setup.status()
        details = _cli_setup_details("codex", s["path"], "https://learn.chatgpt.com/docs/codex/cli", "login")
        if sys.platform == "linux":
            details["install"] = shlex.join(["python3", str(APP / "tools/setup.py"), str(ROOT), "--link", "--install-codex"])
        return {"agent": "codex", **s, "doc": "docs/agents.md", **details}
    if agent.startswith("codex-"):
        account = chat_agent_adapter(agent)
        if account is None:
            raise ValueError("Codex 接続が見つかりません")
        _CODEX_BILLING.pop(agent, None)
        exe = account.bin()
        return {"agent": agent, "name": account.label, "account": account.name, "account_provider": account.provider, "path": exe, "default_model": account.default_model(),
                "login": "ログイン済み" if exe and codex_billing(agent) else "未ログイン",
                "login_cmd": account.login_command(exe or "codex"), "state_dir": str(account.state_dir()),
                "install": account.install, "doc": "docs/agents.md"}
    adapter = chat_agent_adapter(agent)
    if adapter:
        return adapter.setup()
    import claude_setup
    account = claude_account(agent)
    if agent != "claude" and account is None:
        raise ValueError("Claude Code 接続が見つかりません")
    if account:
        exe = _claude_bin()
        ok = claude_setup.auth_status(exe, env=account.process_env()) if exe else None
        return {"agent": agent, "name": account.label, "account": account.name, "account_provider": "claude", "path": exe, "default_model": account.default_model(),
                "login": "ログイン済み" if ok else "未ログイン" if ok is False else "不明", "managed": False,
                "login_cmd": account.login_command(exe or "claude"), "state_dir": str(account.home),
                "install": "Claude Code を入れてください（https://claude.com/claude-code）", "doc": "docs/agents.md"}
    import claude_billing
    from secrets_vault import agent_env
    cs = claude_setup.status()
    exe, ver, login = cs["path"], cs["version"], None
    ok = None
    if exe:
        ok = claude_setup.auth_status(exe)
        login = "ログイン済み" if ok else "未ログイン（期限切れ）" if ok is False else "不明"
    model = None
    try:
        import json
        model = json.loads((CLAUDE_HOME / "settings.json").read_text(encoding="utf-8")).get("model")
    except Exception:
        pass
    return {"agent": "claude", "path": exe, "version": ver, "login": login, "default_model": model, "managed": False,
            "auth_state": {True: "signed_in", False: "signed_out"}.get(ok, "unknown"),
            "billing": claude_billing.detect(None, exe, agent_env()) if ok else None,
            "source": cs["source_label"],
            "doc": "docs/agents.md",
            **_cli_setup_details("claude", exe, "https://code.claude.com/docs/en/setup#install-claude-code", "auth", "login")}


def agent_setup_status(agent: str, local: bool) -> dict:
    from agent_login import can_launch

    import cli_updates

    status = agent_setup(agent)
    return {**status, "login_launch": local and can_launch(agent, status.get("path")),
            "update": cli_updates.status(GEN, agent), "update_allowed": local}


def start_ai_status(agent: str) -> dict:
    """初回設定用の読み取り確認。CLI の有無だけでは利用可能としない。"""
    import onboarding
    import subprocess
    if agent == "bridge-ai":
        return onboarding.cloud_ai_check(ROOT)
    item = next((a for a in chat_agents([agent]) if a["ok"]), None)
    if not item:
        return {"state": "setup"}
    try:
        if agent == "codex":
            import codex_connection
            state = codex_connection.login_state(item["path"], ROOT)
            return {"state": {"signed_in": "ready", "signed_out": "setup"}.get(state, "error")}
        if agent == "claude":
            import claude_setup
            logged_in = claude_setup.auth_status(item["path"])
        else:
            status = agent_setup(agent)
            logged_in = status.get("logged_in")
            if logged_in is None:
                login = (status.get("login") or "").lower()
                if login.startswith(("ログイン済み", "logged in")):
                    logged_in = True
                elif login.startswith(("未ログイン", "not logged in")):
                    logged_in = False
        return {"state": {True: "ready", False: "setup"}.get(logged_in, "error")}
    except (OSError, ValueError, subprocess.SubprocessError, KeyError):
        return {"state": "error"}


def start_overview() -> dict:
    """画面の「はじめに」: 初回の設定の手順と、済んだかどうか（tools/onboarding.py）。"""
    import onboarding
    prof = load_profile() if (DATA / "profile.yaml").exists() else {}
    try:
        n_priv = sum(len(g.get("items") or []) for g in load_launcher_private().get("groups") or [])
    except Exception:
        n_priv = 0
    ctx = {"profile": prof, "projects": load_projects(), "work_folders": work_folders(), "doc_folders": [f for f in load_folders() if is_doc_folder(f)],
           "launcher_private_items": n_priv,
           "ws": str(ROOT), "core": str(APP)}
    import install_channel
    ctx["channel"] = install_channel.get(ROOT)["channel"]   # where this install came from (app / github)
    try:
        pdoc = load_people_doc()
        ctx["me_name"] = str((pdoc.get("me") or {}).get("name") or "")
        ctx["people"] = [str(p.get("name")) for p in pdoc.get("people") or [] if isinstance(p, dict) and p.get("name")]
    except Exception:
        pass
    days = sorted((DATA / "daily").glob("*.md"))
    ctx |= {"n_daily": len(days), "n_tasks": sum(len(p["tasks"]) for p in ctx["projects"]),
            "n_memos": sum(1 for _ in (DATA / "memos").glob("*.md")) if (DATA / "memos").is_dir() else 0,
            "reviewed": any("\n## 棚卸" in f.read_text(encoding="utf-8", errors="replace") for f in days[-14:])}
    ui = load_ui()
    language = ui["language"]
    state = start_state()
    selected = {x["project"] for x in state.get("items", [])}
    ctx.update(deferred=state.get("deferred"), hours_deferred=state.get("hours_deferred"),
               project_selected=any(p["id"] in selected for p in ctx["projects"]))
    st = onboarding.steps(ctx, language=language)
    available = [f["path"] for f in ctx["work_folders"] if Path(f["path"]).is_dir() and under_home(f["path"])]
    registered = {(f.get("project"), f["path"]) for f in ctx["work_folders"]}
    for item in state.get("items", []):
        item["docs"] = {d: {n: str(Path(d) / n) for n in ENTRY_FILES
                            if not (Path(d) / n).is_symlink() and (Path(d) / n).is_file()}
                        for d in item.get("folders", []) if (item["project"], d) in registered}
    return {"steps": st, "routine": start_routine(prof), "handoff": state, "available": available, "palettes": onboarding.palettes(APP, ROOT, ui["skin"]),
            "sync_ready": pcsync_on(), "existing": bool(ctx.get("me_name") or ctx["n_tasks"] or st[2]["projects"]),
            "first_steps": onboarding.first_steps(ctx, language=language), "channel": ctx["channel"], **onboarding.summary(st)}


def claude_overview(agent: str = "claude") -> dict:
    account = claude_account(agent)
    if agent != "claude" and account is None:
        raise ValueError("Claude Code 接続が見つかりません")
    ss = claude_sessions(account.home, GEN / f"{account.id}_cache.json") if account else claude_sessions()
    by_task = {}
    for o in ss:
        for k, v in o["tasks"].items():
            if v >= 2:
                by_task.setdefault(k, []).append(o["id"])
    slim = [{k: o[k] for k in ("id", "title", "first", "cwd", "start", "end", "turns", "tok", "days", "models", "cost", "skills", "tasks", "running", "subagents", "entry")} | {
        "edited": len(o.get("edits") or {}), "skill_days": o.get("skill_days", {}),
    } for o in ss]
    return {"agent": agent, "generated_at": dt.datetime.now().isoformat(timespec="seconds"), "sessions": slim, "by_task": by_task,
            "limits": _json_load(claude_limits_file(agent), None), "tabs": agent_tabs(), **claude_harness(ss),
            **({"home": str(account.home)} if account else {})}


def day_activity_blocks(day: dt.date) -> list[dict]:
    """今日タブの実績の列: Claude Code・Codex の会話のやりとりの時刻から、作業していた時間帯（tools/activity.py）。"""
    import json
    import activity
    import codex_stats
    try:
        titles = {x["id"]: x.get("custom_title") or x.get("title") for x in json.loads((DATA / "chat_sessions.json").read_text(encoding="utf-8"))}
    except Exception:
        titles = {}
    return activity.day_activity(day, CLAUDE_HOME, codex_stats.codex_home(), titles, work_folders(), activity_accounts())
